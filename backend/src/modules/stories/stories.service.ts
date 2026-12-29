import { toIsoOrNull as toIso } from "../../lib/date.utils.js";
import { query, queryOne } from "../../db/client.js";
import { NotFoundError, ValidationError } from "../../plugins/errorHandler.js";
import { queueManager } from "../../infrastructure/queue.js";
import { getRedisClient } from "../../infrastructure/redis.js";
import { getEnv } from "../../config/env.js";
import {
  resolveStoryDeleter,
  resolveStoryPublisher,
  type StoryStyling,
} from "../channels/outbound-registry.js";
import {
  DEFAULT_STORY_DAILY_LIMIT,
  DEFAULT_STORY_JITTER_MINUTES,
  STORY_CHANNEL_CAPABILITIES,
  type CreateStoryBatchPayload,
  type CreateStoryPayload,
  type StoryAccountCapabilityDTO,
  type StoryBatchPreviewDTO,
  type StoryBatchPreviewSlotDTO,
  type StoryCapabilitiesResponseDTO,
  type StoryChannel,
  type StoryMediaType,
  type StoryPostDTO,
  type StoryRotationMode,
  type StoryScheduleBatchDTO,
  type StoryStatus,
  type UpdateStoryPayload,
} from "./stories.types.js";

// ---------------------------------------------------------------------------
// StoriesService v2 — движок публикации, расписаний (1–10/день), автоудаления
// и мягкой антиспам-защиты для Telegram MTProto, Telegram Business, WhatsApp,
// Instagram (Graph API) и VK.
// ---------------------------------------------------------------------------

interface StoryRow {
  id: string;
  tenant_id: string;
  channel_account_id: string | null;
  channel_account_label?: string | null;
  channel: string;
  media_url: string;
  burned_media_url?: string | null;
  media_type: string;
  text: string;
  link_url: string | null;
  link_text: string | null;
  styling?: StoryStyling | null;
  ttl_seconds?: number | null;
  auto_delete_after_minutes?: number | null;
  delete_at?: Date | string | null;
  deleted_at?: Date | string | null;
  external_story_id?: string | null;
  external_meta?: Record<string, unknown> | null;
  error_message?: string | null;
  batch_id?: string | null;
  slot_index?: number | null;
  timezone?: string | null;
  views_count: number;
  reactions_count: number;
  status: string;
  scheduled_at: Date | string | null;
  posted_at: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface BatchRow {
  id: string;
  tenant_id: string;
  name: string;
  start_date: string | Date;
  end_date: string | Date;
  posts_per_day: number;
  slot_times: string[];
  channel_account_ids: string[];
  rotation_mode: StoryRotationMode;
  ttl_seconds: number;
  auto_delete_after_minutes: number | null;
  daily_limit_override: number | null;
  min_interval_minutes: number | null;
  jitter_minutes: number;
  timezone: string;
  status: "active" | "paused" | "completed" | "cancelled";
  posts_count?: string | number;
  created_at: Date | string;
  updated_at: Date | string;
}

function toDateOnly(v: string | Date): string {
  if (typeof v === "string") return v.slice(0, 10);
  return v.toISOString().slice(0, 10);
}

function toStoryDTO(row: StoryRow): StoryPostDTO {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    channelAccountId: row.channel_account_id,
    channelAccountLabel: row.channel_account_label ?? null,
    channel: row.channel as StoryChannel,
    mediaUrl: row.media_url,
    burnedMediaUrl: row.burned_media_url ?? null,
    mediaType: row.media_type as StoryMediaType,
    text: row.text,
    linkUrl: row.link_url,
    linkText: row.link_text,
    styling: row.styling && typeof row.styling === "object" ? row.styling : {},
    ttlSeconds: row.ttl_seconds ?? 86400,
    autoDeleteAfterMinutes: row.auto_delete_after_minutes ?? null,
    deleteAt: toIso(row.delete_at ?? null),
    deletedAt: toIso(row.deleted_at ?? null),
    externalStoryId: row.external_story_id ?? null,
    externalMeta:
      row.external_meta && typeof row.external_meta === "object" ? row.external_meta : {},
    errorMessage: row.error_message ?? null,
    batchId: row.batch_id ?? null,
    slotIndex: row.slot_index ?? null,
    timezone: row.timezone || "Europe/Moscow",
    viewsCount: row.views_count,
    reactionsCount: row.reactions_count,
    status: row.status as StoryStatus,
    scheduledAt: toIso(row.scheduled_at),
    postedAt: toIso(row.posted_at) ?? new Date().toISOString(),
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date().toISOString(),
  };
}

function toBatchDTO(row: BatchRow): StoryScheduleBatchDTO {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    name: row.name,
    startDate: toDateOnly(row.start_date),
    endDate: toDateOnly(row.end_date),
    postsPerDay: row.posts_per_day,
    slotTimes: Array.isArray(row.slot_times) ? row.slot_times : [],
    channelAccountIds: Array.isArray(row.channel_account_ids) ? row.channel_account_ids : [],
    rotationMode: row.rotation_mode,
    ttlSeconds: row.ttl_seconds,
    autoDeleteAfterMinutes: row.auto_delete_after_minutes ?? null,
    dailyLimitOverride: row.daily_limit_override ?? null,
    minIntervalMinutes: row.min_interval_minutes ?? null,
    jitterMinutes: row.jitter_minutes,
    timezone: row.timezone,
    status: row.status,
    postsCount: row.posts_count !== undefined ? Number(row.posts_count) : undefined,
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date().toISOString(),
  };
}

/**
 * Вычисляет UTC Date для локальных даты/времени `YYYY-MM-DD` и `HH:mm` в IANA timezone.
 */
export function zonedDateTimeToUtc(
  dateStr: string,
  timeStr: string,
  timezone: string,
): Date {
  const [y = 2026, m = 1, d = 1] = dateStr.split("-").map(Number);
  const [hh = 9, mm = 0] = timeStr.split(":").map(Number);
  const approxUtc = new Date(Date.UTC(y, m - 1, d, hh, mm, 0, 0));

  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone || "Europe/Moscow",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(approxUtc);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const hourVal = get("hour") === 24 ? 0 : get("hour");
    const asLocalUtc = Date.UTC(get("year"), get("month") - 1, get("day"), hourVal, get("minute"), 0, 0);
    const offsetMs = asLocalUtc - approxUtc.getTime();
    return new Date(approxUtc.getTime() - offsetMs);
  } catch {
    return approxUtc;
  }
}

export function enumerateDates(startDate: string, endDate: string, maxDays = 90): string[] {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return [];
  }
  const result: string[] = [];
  const cur = new Date(start.getTime());
  while (cur <= end && result.length < maxDays) {
    result.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return result;
}

export class StoriesService {
  async list(
    tenantId: string,
    options?: {
      channel?: string;
      channelAccountId?: string;
      status?: string;
      from?: string;
      to?: string;
      limit?: number;
      offset?: number;
    },
  ): Promise<{ items: StoryPostDTO[]; total: number }> {
    const conditions: string[] = ["sp.tenant_id = $1"];
    const params: (string | number)[] = [tenantId];

    if (options?.channel) {
      params.push(options.channel);
      conditions.push(`sp.channel = $${params.length}`);
    }
    if (options?.channelAccountId) {
      params.push(options.channelAccountId);
      conditions.push(`sp.channel_account_id = $${params.length}`);
    }
    if (options?.status) {
      params.push(options.status);
      conditions.push(`sp.status = $${params.length}`);
    }
    if (options?.from) {
      params.push(options.from);
      conditions.push(`COALESCE(sp.scheduled_at, sp.posted_at) >= $${params.length}::timestamptz`);
    }
    if (options?.to) {
      params.push(options.to);
      conditions.push(`COALESCE(sp.scheduled_at, sp.posted_at) <= $${params.length}::timestamptz`);
    }

    const where = conditions.join(" AND ");
    const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);
    const offset = Math.max(options?.offset ?? 0, 0);

    const countRow = await queryOne<{ total: string }>(
      `SELECT count(*)::text AS total FROM story_posts sp WHERE ${where}`,
      params,
    );
    const total = Number(countRow?.total ?? 0);

    params.push(limit);
    const limitIdx = params.length;
    params.push(offset);
    const offsetIdx = params.length;

    const rows = await query<StoryRow>(
      `SELECT sp.*, ca.label AS channel_account_label
       FROM story_posts sp
       LEFT JOIN channel_accounts ca
         ON ca.id = sp.channel_account_id
        AND ca.tenant_id = sp.tenant_id
       WHERE ${where}
       ORDER BY COALESCE(sp.scheduled_at, sp.posted_at) DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      params,
    );

    return { items: rows.map(toStoryDTO), total };
  }

  async getById(tenantId: string, id: string): Promise<StoryPostDTO> {
    const row = await queryOne<StoryRow>(
      `SELECT sp.*, ca.label AS channel_account_label
       FROM story_posts sp
       LEFT JOIN channel_accounts ca
         ON ca.id = sp.channel_account_id
        AND ca.tenant_id = sp.tenant_id
       WHERE sp.tenant_id = $1 AND sp.id = $2`,
      [tenantId, id],
    );
    if (row === null) {
      throw new NotFoundError("Сторис не найдена");
    }
    return toStoryDTO(row);
  }

  async listCapabilities(tenantId: string): Promise<StoryCapabilitiesResponseDTO> {
    const accounts = await query<{
      id: string;
      channel: string;
      label: string;
      external_id: string;
      status: string;
      credentials: { business_connection_id?: string } | null;
    }>(
      `SELECT id, channel, label, external_id, status, credentials
       FROM channel_accounts
       WHERE tenant_id = $1
         AND deleted_at IS NULL
         AND channel IN ('telegram', 'telegram_bot', 'whatsapp', 'instagram', 'vk', 'max')
       ORDER BY channel ASC, created_at ASC`,
      [tenantId],
    );

    const counts = await query<{
      channel_account_id: string;
      used_today: string;
      scheduled_today: string;
    }>(
      `SELECT channel_account_id,
              COUNT(*) FILTER (WHERE status = 'published' AND posted_at >= date_trunc('day', now()))::text AS used_today,
              COUNT(*) FILTER (WHERE status = 'scheduled' AND scheduled_at >= date_trunc('day', now()) AND scheduled_at < date_trunc('day', now()) + INTERVAL '1 day')::text AS scheduled_today
       FROM story_posts
       WHERE tenant_id = $1 AND channel_account_id IS NOT NULL
       GROUP BY channel_account_id`,
      [tenantId],
    );

    const countMap = new Map(counts.map((c) => [c.channel_account_id, c]));
    const env = getEnv();

    const accountDTOs: StoryAccountCapabilityDTO[] = accounts.map((acc) => {
      const ch = acc.channel as StoryChannel;
      const cap = STORY_CHANNEL_CAPABILITIES[ch] ?? STORY_CHANNEL_CAPABILITIES.max;
      const stat = countMap.get(acc.id);
      const businessConnId = acc.credentials?.business_connection_id ?? null;

      return {
        accountId: acc.id,
        channel: ch,
        label: acc.label,
        externalId: acc.external_id,
        status: acc.status,
        capabilities: cap,
        usedToday: Number(stat?.used_today ?? 0),
        scheduledToday: Number(stat?.scheduled_today ?? 0),
        dailyLimit: cap.defaultDailyLimit,
        hasBusinessConnection: ch === "telegram_bot" ? Boolean(businessConnId) : undefined,
        businessConnectionId: ch === "telegram_bot" ? businessConnId : undefined,
      };
    });

    return {
      accounts: accountDTOs,
      channels: Object.values(STORY_CHANNEL_CAPABILITIES),
      oauthConfigured: {
        instagram: Boolean(env.META_APP_ID && env.META_APP_SECRET),
        vk: Boolean(env.VK_APP_ID && env.VK_APP_SECRET),
      },
      defaults: {
        dailyLimit: DEFAULT_STORY_DAILY_LIMIT,
        minIntervalMinutesDefault: 10,
        minIntervalMinutesWhatsapp: 15,
        jitterMinutes: DEFAULT_STORY_JITTER_MINUTES,
      },
    };
  }

  private async checkAntiSpamLimit(input: {
    channelAccountId: string | null;
    channel: StoryChannel;
    dailyLimitOverride?: number | null;
    minIntervalMinutes?: number | null;
  }): Promise<"ok" | "daily_exceeded" | "too_soon"> {
    if (!input.channelAccountId) return "ok";
    const redis = getRedisClient();
    if (!redis) return "ok";

    const cap = STORY_CHANNEL_CAPABILITIES[input.channel];
    const dailyLimit = input.dailyLimitOverride ?? cap.defaultDailyLimit;
    const minIntervalMs = (input.minIntervalMinutes ?? cap.defaultMinIntervalMinutes) * 60_000;

    try {
      const today = new Date().toISOString().slice(0, 10);
      const dailyKey = `stories:daily:${input.channelAccountId}:${today}`;
      const current = await redis.get(dailyKey);
      if (dailyLimit > 0 && current && Number(current) >= dailyLimit) {
        return "daily_exceeded";
      }

      if (minIntervalMs > 0) {
        const paceKey = `stories:rl:${input.channelAccountId}`;
        const acquired = await redis.set(paceKey, "1", "PX", minIntervalMs, "NX");
        if (acquired !== "OK") {
          return "too_soon";
        }
      }

      const nextCount = await redis.incr(dailyKey);
      if (nextCount === 1) {
        await redis.expire(dailyKey, 86_400);
      }
      return "ok";
    } catch {
      return "ok";
    }
  }

  async create(tenantId: string, payload: CreateStoryPayload): Promise<StoryPostDTO> {
    const channel: StoryChannel = payload.channel ?? "telegram";
    const mediaType: StoryMediaType = payload.mediaType ?? "photo";
    const scheduledIso = payload.scheduledAt ?? null;
    const explicitDeleteIso = payload.deleteAt ?? null;
    const ttlSeconds = payload.ttlSeconds ?? payload.styling?.ttlSeconds ?? 86400;
    const autoDeleteAfterMinutes = payload.autoDeleteAfterMinutes ?? null;

    if (scheduledIso && explicitDeleteIso && new Date(explicitDeleteIso) <= new Date(scheduledIso)) {
      throw new ValidationError("Время автоудаления должно быть позже времени публикации", {});
    }

    const isDraft = Boolean(payload.saveAsDraft);
    const initialStatus: StoryStatus = isDraft ? "draft" : "scheduled";
    const deleteAtValue =
      explicitDeleteIso ??
      (scheduledIso && autoDeleteAfterMinutes && autoDeleteAfterMinutes > 0
        ? new Date(new Date(scheduledIso).getTime() + autoDeleteAfterMinutes * 60_000).toISOString()
        : null);

    const styling: StoryStyling = {
      ...(payload.styling ?? {}),
      ttlSeconds,
    };

    const row = await queryOne<StoryRow>(
      `INSERT INTO story_posts
         (tenant_id, channel_account_id, channel, media_url, burned_media_url, media_type, text,
          link_url, link_text, styling, ttl_seconds, auto_delete_after_minutes,
          delete_at, timezone, status, scheduled_at, posted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15, $16, now())
       RETURNING *`,
      [
        tenantId,
        payload.channelAccountId ?? null,
        channel,
        payload.mediaUrl,
        payload.burnedMediaUrl ?? null,
        mediaType,
        payload.text ?? "",
        payload.linkUrl ?? null,
        payload.linkText ?? null,
        JSON.stringify(styling),
        ttlSeconds,
        autoDeleteAfterMinutes,
        deleteAtValue,
        payload.timezone || "Europe/Moscow",
        initialStatus,
        scheduledIso,
      ],
    );

    if (row === null) {
      throw new Error("Не удалось создать сторис");
    }

    // Отложенная публикация — ставим задачу в BullMQ
    if (!isDraft && scheduledIso) {
      const delayMs = Math.max(0, new Date(scheduledIso).getTime() - Date.now());
      try {
        await queueManager.enqueue<{ tenantId: string; storyId: string }>({
          queue: "stories",
          tenantId,
          name: "publish-story",
          data: { tenantId, storyId: row.id },
          delayMs: delayMs > 0 ? delayMs : undefined,
        });
      } catch {
        // Страховочный sweep подберёт задачу при следующем тике
      }
      return toStoryDTO(row);
    }

    // Немедленная публикация — реально отправляем через адаптер площадки (никакого ложного published!)
    if (!isDraft && !scheduledIso) {
      return this.publish(tenantId, row.id, {
        overrideAntiSpam: payload.overrideAntiSpam,
        dailyLimitOverride: payload.dailyLimitOverride,
        minIntervalMinutes: payload.minIntervalMinutes,
      });
    }

    return toStoryDTO(row);
  }

  async update(
    tenantId: string,
    id: string,
    payload: UpdateStoryPayload,
  ): Promise<StoryPostDTO> {
    const existing = await this.getById(tenantId, id);
    if (existing.status === "published" || existing.status === "deleted") {
      throw new ValidationError("Опубликованную или удалённую сторис нельзя редактировать", {});
    }

    const nextScheduled =
      payload.scheduledAt !== undefined ? payload.scheduledAt : existing.scheduledAt;
    const nextDelete = payload.deleteAt !== undefined ? payload.deleteAt : existing.deleteAt;

    if (nextScheduled && nextDelete && new Date(nextDelete) <= new Date(nextScheduled)) {
      throw new ValidationError("Время автоудаления должно быть позже времени публикации", {});
    }

    const updated = await queryOne<StoryRow>(
      `UPDATE story_posts
       SET channel_account_id = COALESCE($3, channel_account_id),
           media_url = COALESCE($4, media_url),
           burned_media_url = CASE WHEN $5::boolean THEN $6 ELSE burned_media_url END,
           media_type = COALESCE($7, media_type),
           text = COALESCE($8, text),
           link_url = CASE WHEN $9::boolean THEN $10 ELSE link_url END,
           link_text = CASE WHEN $11::boolean THEN $12 ELSE link_text END,
           styling = COALESCE($13::jsonb, styling),
           ttl_seconds = COALESCE($14, ttl_seconds),
           auto_delete_after_minutes = CASE WHEN $15::boolean THEN $16 ELSE auto_delete_after_minutes END,
           scheduled_at = CASE WHEN $17::boolean THEN $18::timestamptz ELSE scheduled_at END,
           delete_at = CASE WHEN $19::boolean THEN $20::timestamptz ELSE delete_at END,
           timezone = COALESCE($21, timezone),
           status = COALESCE($22, status),
           updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING *`,
      [
        tenantId,
        id,
        payload.channelAccountId ?? null,
        payload.mediaUrl ?? null,
        payload.burnedMediaUrl !== undefined,
        payload.burnedMediaUrl ?? null,
        payload.mediaType ?? null,
        payload.text ?? null,
        payload.linkUrl !== undefined,
        payload.linkUrl ?? null,
        payload.linkText !== undefined,
        payload.linkText ?? null,
        payload.styling ? JSON.stringify(payload.styling) : null,
        payload.ttlSeconds ?? null,
        payload.autoDeleteAfterMinutes !== undefined,
        payload.autoDeleteAfterMinutes ?? null,
        payload.scheduledAt !== undefined,
        payload.scheduledAt ?? null,
        payload.deleteAt !== undefined,
        payload.deleteAt ?? null,
        payload.timezone ?? null,
        payload.status ?? null,
      ],
    );

    if (!updated) {
      throw new NotFoundError("Сторис не найдена");
    }

    if (payload.scheduledAt !== undefined && payload.scheduledAt && updated.status === "scheduled") {
      const delayMs = Math.max(0, new Date(payload.scheduledAt).getTime() - Date.now());
      try {
        await queueManager.enqueue<{ tenantId: string; storyId: string }>({
          queue: "stories",
          tenantId,
          name: "publish-story",
          data: { tenantId, storyId: updated.id },
          delayMs: delayMs > 0 ? delayMs : undefined,
        });
      } catch {
        // sweep подберёт задачу
      }
    }

    return toStoryDTO(updated);
  }

  async publish(
    tenantId: string,
    id: string,
    options?: {
      overrideAntiSpam?: boolean;
      dailyLimitOverride?: number | null;
      minIntervalMinutes?: number | null;
    },
  ): Promise<StoryPostDTO> {
    const existing = await this.getById(tenantId, id);
    const publisher = resolveStoryPublisher(existing.channel);

    if (publisher === null) {
      const cap = STORY_CHANNEL_CAPABILITIES[existing.channel];
      const reason =
        cap?.unsupportedReason ??
        `Площадка ${existing.channel} пока не поддерживает публикацию сторис через API`;
      await queryOne<StoryRow>(
        `UPDATE story_posts
         SET status = 'failed', error_message = $3, updated_at = now()
         WHERE tenant_id = $1 AND id = $2
         RETURNING *`,
        [tenantId, existing.id, reason],
      );
      throw new Error(reason);
    }

    if (!options?.overrideAntiSpam) {
      const rl = await this.checkAntiSpamLimit({
        channelAccountId: existing.channelAccountId,
        channel: existing.channel,
        dailyLimitOverride: options?.dailyLimitOverride,
        minIntervalMinutes: options?.minIntervalMinutes,
      });
      if (rl === "daily_exceeded") {
        const msg = "Достигнут мягкий суточный лимит сторис для этого аккаунта (по умолчанию 10/день)";
        await queryOne<StoryRow>(
          `UPDATE story_posts
           SET status = 'failed', error_message = $3, updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, existing.id, msg],
        );
        throw new Error(msg);
      }
      if (rl === "too_soon") {
        const retryMinutes = options?.minIntervalMinutes ?? STORY_CHANNEL_CAPABILITIES[existing.channel].defaultMinIntervalMinutes;
        await queueManager.enqueue<{ tenantId: string; storyId: string }>({
          queue: "stories",
          tenantId,
          name: "publish-story",
          data: { tenantId, storyId: existing.id },
          delayMs: retryMinutes * 60_000,
        });
        return existing;
      }
    }

    const result = await publisher({
      tenantId,
      channelAccountId: existing.channelAccountId,
      mediaUrl: existing.mediaUrl,
      burnedMediaUrl: existing.burnedMediaUrl,
      mediaType: existing.mediaType,
      caption: existing.text,
      linkUrl: existing.linkUrl,
      linkText: existing.linkText,
      styling: existing.styling,
    });

    if (!result.ok) {
      await queryOne<StoryRow>(
        `UPDATE story_posts
         SET status = 'failed', error_message = $3, updated_at = now()
         WHERE tenant_id = $1 AND id = $2
         RETURNING *`,
        [tenantId, existing.id, result.reason],
      );
      throw new Error(`Ошибка публикации сторис в ${existing.channel}: ${result.reason}`);
    }

    const effectiveDeleteAt =
      existing.deleteAt ??
      (existing.autoDeleteAfterMinutes && existing.autoDeleteAfterMinutes > 0
        ? new Date(Date.now() + existing.autoDeleteAfterMinutes * 60_000).toISOString()
        : null);

    const row = await queryOne<StoryRow>(
      `UPDATE story_posts
       SET status = 'published',
           posted_at = now(),
           external_story_id = $3,
           external_meta = $4::jsonb,
           delete_at = COALESCE($5::timestamptz, delete_at),
           error_message = NULL,
           updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING *`,
      [
        tenantId,
        existing.id,
        result.externalId ?? null,
        JSON.stringify(result.externalMeta ?? {}),
        effectiveDeleteAt,
      ],
    );

    if (row === null) {
      throw new NotFoundError("Сторис не найдена");
    }

    // Планируем досрочное автоудаление сторис на площадке, если задано
    if (effectiveDeleteAt && result.externalId) {
      const deleteDelayMs = Math.max(0, new Date(effectiveDeleteAt).getTime() - Date.now());
      try {
        await queueManager.enqueue<{ tenantId: string; storyId: string }>({
          queue: "stories",
          tenantId,
          name: "delete-story",
          data: { tenantId, storyId: row.id },
          delayMs: deleteDelayMs > 0 ? deleteDelayMs : undefined,
        });
      } catch {
        // sweep подберёт задачу при наступлении delete_at
      }
    }

    return toStoryDTO(row);
  }

  async processPublishJob(tenantId: string, storyId: string): Promise<void> {
    const claimed = await queryOne<StoryRow>(
      `UPDATE story_posts
       SET status = 'publishing', updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND status = 'scheduled'
       RETURNING *`,
      [tenantId, storyId],
    );
    if (!claimed) return;

    try {
      await this.publish(tenantId, storyId);
    } catch {
      // Статус failed и error_message уже сохранены внутри publish()
    }
  }

  async deleteFromPlatform(tenantId: string, id: string): Promise<StoryPostDTO> {
    const existing = await this.getById(tenantId, id);
    if (!existing.externalStoryId) {
      const cancelled = await queryOne<StoryRow>(
        `UPDATE story_posts
         SET status = 'deleted', deleted_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND id = $2
         RETURNING *`,
        [tenantId, id],
      );
      if (!cancelled) throw new NotFoundError("Сторис не найдена");
      return toStoryDTO(cancelled);
    }

    const deleter = resolveStoryDeleter(existing.channel);
    if (!deleter) {
      const msg = `Площадка ${existing.channel} не поддерживает удаление сторис через API`;
      await queryOne(
        `UPDATE story_posts SET error_message = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id, msg],
      );
      throw new Error(msg);
    }

    const res = await deleter({
      tenantId,
      channelAccountId: existing.channelAccountId,
      externalStoryId: existing.externalStoryId,
      externalMeta: existing.externalMeta,
    });

    if (!res.ok) {
      await queryOne(
        `UPDATE story_posts SET status = 'published', error_message = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id, res.reason],
      );
      throw new Error(res.reason);
    }

    const updated = await queryOne<StoryRow>(
      `UPDATE story_posts
       SET status = 'deleted', deleted_at = now(), error_message = NULL, updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING *`,
      [tenantId, id],
    );
    if (!updated) throw new NotFoundError("Сторис не найдена");
    return toStoryDTO(updated);
  }

  async processDeleteJob(tenantId: string, storyId: string): Promise<void> {
    const claimed = await queryOne<StoryRow>(
      `UPDATE story_posts
       SET status = 'deleting', updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND status = 'published'
       RETURNING *`,
      [tenantId, storyId],
    );
    if (!claimed) return;

    try {
      await this.deleteFromPlatform(tenantId, storyId);
    } catch {
      // Ошибка сохранена в error_message
    }
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const existing = await queryOne<{
      id: string;
      status: string;
      external_story_id: string | null;
    }>(
      `SELECT id, status, external_story_id FROM story_posts WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id],
    );
    if (!existing) return false;

    if (existing.status === "published" && existing.external_story_id) {
      await this.deleteFromPlatform(tenantId, id).catch(() => undefined);
    }

    const row = await queryOne<{ id: string }>(
      `DELETE FROM story_posts WHERE tenant_id = $1 AND id = $2 RETURNING id`,
      [tenantId, id],
    );
    return row !== null;
  }

  async previewBatch(
    tenantId: string,
    payload: CreateStoryBatchPayload,
  ): Promise<StoryBatchPreviewDTO> {
    const dates = enumerateDates(payload.startDate, payload.endDate, 90);
    if (dates.length === 0) {
      return {
        totalSlots: 0,
        daysCount: 0,
        warnings: [],
        blockedReasons: ["Укажите корректный диапазон дат (не более 90 дней)"],
        slots: [],
      };
    }

    if (payload.channelAccountIds.length === 0) {
      return {
        totalSlots: 0,
        daysCount: dates.length,
        warnings: [],
        blockedReasons: ["Выберите хотя бы один подключённый аккаунт"],
        slots: [],
      };
    }

    if (payload.creatives.length === 0) {
      return {
        totalSlots: 0,
        daysCount: dates.length,
        warnings: [],
        blockedReasons: ["Добавьте хотя бы один креатив (фото или видео)"],
        slots: [],
      };
    }

    const accounts = await query<{ id: string; channel: string; label: string }>(
      `SELECT id, channel, label
       FROM channel_accounts
       WHERE tenant_id = $1
         AND id = ANY($2::uuid[])
         AND deleted_at IS NULL`,
      [tenantId, payload.channelAccountIds],
    );
    if (accounts.length === 0) {
      return {
        totalSlots: 0,
        daysCount: dates.length,
        warnings: [],
        blockedReasons: ["Выбранные аккаунты не найдены"],
        slots: [],
      };
    }

    const postsPerDay = Math.min(Math.max(payload.postsPerDay, 1), 10);
    const slotTimes = payload.slotTimes.slice(0, postsPerDay);
    if (slotTimes.length === 0) {
      return {
        totalSlots: 0,
        daysCount: dates.length,
        warnings: [],
        blockedReasons: ["Укажите хотя бы одно время публикации (HH:mm)"],
        slots: [],
      };
    }

    const timezone = payload.timezone || "Europe/Moscow";
    const rotationMode: StoryRotationMode = payload.rotationMode ?? "all_accounts";
    const jitterMinutes = Math.max(0, Math.min(payload.jitterMinutes ?? DEFAULT_STORY_JITTER_MINUTES, 15));
    const warnings: string[] = [];
    const blockedReasons: string[] = [];

    const maxPerAccountDay = payload.dailyLimitOverride ?? DEFAULT_STORY_DAILY_LIMIT;
    if (postsPerDay > maxPerAccountDay && !payload.overrideAntiSpam) {
      warnings.push(
        `Выбрано ${postsPerDay} сторис/день при мягком лимите ${maxPerAccountDay}/день. Включите «Переопределить антиспам», если это намеренно.`,
      );
    }

    // Проверка минимальной паузы между слотами дня
    const sortedMinutes = slotTimes
      .map((t) => {
        const [h = 0, m = 0] = t.split(":").map(Number);
        return h * 60 + m;
      })
      .sort((a, b) => a - b);
    const hasWhatsapp = accounts.some((a) => a.channel === "whatsapp");
    const recommendedMinPause = payload.minIntervalMinutes ?? (hasWhatsapp ? 15 : 10);
    for (let i = 1; i < sortedMinutes.length; i++) {
      const gap = sortedMinutes[i]! - sortedMinutes[i - 1]!;
      if (gap < recommendedMinPause) {
        warnings.push(
          `Пауза между слотами ${gap} мин меньше рекомендуемых ${recommendedMinPause} мин (риск спам-фильтра).`,
        );
        break;
      }
    }

    for (const acc of accounts) {
      const cap = STORY_CHANNEL_CAPABILITIES[acc.channel as StoryChannel];
      if (!cap?.supported) {
        warnings.push(
          `Аккаунт «${acc.label}» (${acc.channel}) пока не поддерживает автопубликацию через API.`,
        );
      }
    }

    const slots: StoryBatchPreviewSlotDTO[] = [];
    let creativeCursor = 0;

    for (const dateStr of dates) {
      for (let slotIdx = 0; slotIdx < slotTimes.length; slotIdx++) {
        const timeStr = slotTimes[slotIdx]!;
        const baseUtc = zonedDateTimeToUtc(dateStr, timeStr, timezone);
        const jitterOffsetMs =
          jitterMinutes > 0
            ? Math.round(((Math.sin(slots.length + 1) + 1) / 2 * 2 - 1) * jitterMinutes * 60_000)
            : 0;
        const scheduledAtDate = new Date(baseUtc.getTime() + jitterOffsetMs);
        const deleteAt =
          payload.autoDeleteAfterMinutes && payload.autoDeleteAfterMinutes > 0
            ? new Date(scheduledAtDate.getTime() + payload.autoDeleteAfterMinutes * 60_000).toISOString()
            : null;

        const targetAccounts =
          rotationMode === "all_accounts"
            ? accounts
            : rotationMode === "round_robin"
              ? [accounts[slots.length % accounts.length]!]
              : [accounts[Math.floor(slots.length / Math.max(1, slotTimes.length)) % accounts.length]!];

        const creativeIndex = creativeCursor % payload.creatives.length;
        const creative = payload.creatives[creativeIndex]!;
        creativeCursor += 1;

        for (const acc of targetAccounts) {
          if (slots.length >= 300) break;
          const ch = acc.channel as StoryChannel;
          const cap = STORY_CHANNEL_CAPABILITIES[ch];
          slots.push({
            date: dateStr,
            slotTime: timeStr,
            scheduledAt: scheduledAtDate.toISOString(),
            deleteAt,
            channelAccountId: acc.id,
            channelAccountLabel: acc.label,
            channel: ch,
            creativeIndex,
            mediaUrl: creative.mediaUrl,
            mediaType: creative.mediaType ?? "photo",
            text: creative.text ?? "",
            supported: Boolean(cap?.supported),
            warning: !cap?.supported ? cap?.unsupportedReason : undefined,
          });
        }
      }
    }

    return {
      totalSlots: slots.length,
      daysCount: dates.length,
      warnings,
      blockedReasons,
      slots,
    };
  }

  async createBatch(
    tenantId: string,
    payload: CreateStoryBatchPayload,
  ): Promise<{ batch: StoryScheduleBatchDTO; createdCount: number; warnings: string[] }> {
    const preview = await this.previewBatch(tenantId, payload);
    if (preview.blockedReasons.length > 0) {
      throw new ValidationError(preview.blockedReasons.join("; "), {});
    }

    const timezone = payload.timezone || "Europe/Moscow";
    const batchRow = await queryOne<BatchRow>(
      `INSERT INTO story_schedule_batches
         (tenant_id, name, start_date, end_date, posts_per_day, slot_times,
          channel_account_ids, rotation_mode, ttl_seconds, auto_delete_after_minutes,
          daily_limit_override, min_interval_minutes, jitter_minutes, timezone, status)
       VALUES ($1, $2, $3::date, $4::date, $5, $6::text[], $7::uuid[], $8, $9, $10, $11, $12, $13, $14, 'active')
       RETURNING *`,
      [
        tenantId,
        payload.name,
        payload.startDate,
        payload.endDate,
        Math.min(Math.max(payload.postsPerDay, 1), 10),
        payload.slotTimes.slice(0, Math.min(Math.max(payload.postsPerDay, 1), 10)),
        payload.channelAccountIds,
        payload.rotationMode ?? "all_accounts",
        payload.ttlSeconds ?? 86400,
        payload.autoDeleteAfterMinutes ?? null,
        payload.dailyLimitOverride ?? null,
        payload.minIntervalMinutes ?? null,
        payload.jitterMinutes ?? DEFAULT_STORY_JITTER_MINUTES,
        timezone,
      ],
    );

    if (!batchRow) {
      throw new Error("Не удалось создать пакет расписания сторис");
    }

    let createdCount = 0;
    for (let i = 0; i < preview.slots.length; i++) {
      const slot = preview.slots[i]!;
      const creative = payload.creatives[slot.creativeIndex]!;
      const idempotencyKey = `batch:${batchRow.id}:${slot.channelAccountId}:${slot.date}:${slot.slotTime}:${i}`;
      const inserted = await queryOne<{ id: string }>(
        `INSERT INTO story_posts
           (tenant_id, batch_id, slot_index, channel_account_id, channel, media_url,
            burned_media_url, media_type, text, link_url, link_text, styling,
            ttl_seconds, auto_delete_after_minutes, delete_at, timezone,
            idempotency_key, status, scheduled_at, posted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16, $17, 'scheduled', $18, now())
         ON CONFLICT (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
         RETURNING id`,
        [
          tenantId,
          batchRow.id,
          i,
          slot.channelAccountId,
          slot.channel,
          creative.mediaUrl,
          creative.burnedMediaUrl ?? null,
          creative.mediaType ?? "photo",
          creative.text ?? "",
          creative.linkUrl ?? null,
          creative.linkText ?? null,
          JSON.stringify({ ...(creative.styling ?? {}), ttlSeconds: payload.ttlSeconds ?? 86400 }),
          payload.ttlSeconds ?? 86400,
          payload.autoDeleteAfterMinutes ?? null,
          slot.deleteAt,
          timezone,
          idempotencyKey,
          slot.scheduledAt,
        ],
      );

      if (!inserted) continue;
      createdCount += 1;

      const delayMs = Math.max(0, new Date(slot.scheduledAt).getTime() - Date.now());
      try {
        await queueManager.enqueue<{ tenantId: string; storyId: string }>({
          queue: "stories",
          tenantId,
          name: "publish-story",
          data: { tenantId, storyId: inserted.id },
          delayMs: delayMs > 0 ? delayMs : undefined,
        });
      } catch {
        // sweep подберёт задачу
      }
    }

    return {
      batch: toBatchDTO({ ...batchRow, posts_count: createdCount }),
      createdCount,
      warnings: preview.warnings,
    };
  }

  async listBatches(tenantId: string): Promise<StoryScheduleBatchDTO[]> {
    const rows = await query<BatchRow>(
      `SELECT b.*,
              (SELECT count(*)::int FROM story_posts sp WHERE sp.tenant_id = b.tenant_id AND sp.batch_id = b.id) AS posts_count
       FROM story_schedule_batches b
       WHERE b.tenant_id = $1
       ORDER BY b.created_at DESC
       LIMIT 50`,
      [tenantId],
    );
    return rows.map(toBatchDTO);
  }

  async cancelBatch(tenantId: string, batchId: string): Promise<boolean> {
    const updated = await queryOne<{ id: string }>(
      `UPDATE story_schedule_batches
       SET status = 'cancelled', updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING id`,
      [tenantId, batchId],
    );
    if (!updated) return false;

    await query(
      `UPDATE story_posts
       SET status = 'cancelled', updated_at = now()
       WHERE tenant_id = $1 AND batch_id = $2 AND status = 'scheduled'`,
      [tenantId, batchId],
    );
    return true;
  }
}
