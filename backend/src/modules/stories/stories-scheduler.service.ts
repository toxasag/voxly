import type { FastifyBaseLogger } from "fastify";
import { query, runWithPlatformScope } from "../../db/client.js";
import { queueManager } from "../../infrastructure/queue.js";

// ---------------------------------------------------------------------------
// Страховочный sweep-планировщик сторис.
//
// Раз в 60 секунд подбирает:
//  1) запланированные сторис, у которых `scheduled_at <= now()` (на случай
//     рестарта Redis или потери delayed-задачи в BullMQ);
//  2) опубликованные сторис, у которых наступило `delete_at <= now()`.
//
// Все фактические вызовы транспортов выполняются воркером очереди `stories`
// внутри `runWithTenantContext`.
// ---------------------------------------------------------------------------

const SWEEP_INTERVAL_MS = 60_000;

export async function sweepDueStories(log?: FastifyBaseLogger): Promise<{
  publishQueued: number;
  deleteQueued: number;
}> {
  return runWithPlatformScope(async () => {
    let publishQueued = 0;
    let deleteQueued = 0;

    const duePublish = await query<{ id: string; tenant_id: string }>(
      `SELECT id, tenant_id
       FROM story_posts
       WHERE status = 'scheduled'
         AND scheduled_at IS NOT NULL
         AND scheduled_at <= now()
       ORDER BY scheduled_at ASC
       LIMIT 50`,
    );

    for (const row of duePublish) {
      try {
        await queueManager.enqueue<{ tenantId: string; storyId: string }>({
          queue: "stories",
          tenantId: row.tenant_id,
          name: "publish-story",
          data: { tenantId: row.tenant_id, storyId: row.id },
        });
        publishQueued += 1;
      } catch (err) {
        log?.warn({ err, storyId: row.id }, "Failed to enqueue due story publish job");
      }
    }

    const dueDelete = await query<{ id: string; tenant_id: string }>(
      `SELECT id, tenant_id
       FROM story_posts
       WHERE status = 'published'
         AND delete_at IS NOT NULL
         AND delete_at <= now()
       ORDER BY delete_at ASC
       LIMIT 50`,
    );

    for (const row of dueDelete) {
      try {
        await queueManager.enqueue<{ tenantId: string; storyId: string }>({
          queue: "stories",
          tenantId: row.tenant_id,
          name: "delete-story",
          data: { tenantId: row.tenant_id, storyId: row.id },
        });
        deleteQueued += 1;
      } catch (err) {
        log?.warn({ err, storyId: row.id }, "Failed to enqueue due story delete job");
      }
    }

    return { publishQueued, deleteQueued };
  });
}

export function scheduleStoriesSweep(log: FastifyBaseLogger): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const report = await sweepDueStories(log);
      if (report.publishQueued > 0 || report.deleteQueued > 0) {
        log.info(report, "Stories sweep enqueued due jobs");
      }
    } catch (err) {
      log.warn({ err }, "Stories sweep tick failed");
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, SWEEP_INTERVAL_MS);
  timer.unref?.();

  return () => {
    clearInterval(timer);
  };
}
