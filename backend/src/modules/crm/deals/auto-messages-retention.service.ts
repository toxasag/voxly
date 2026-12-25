import { query, runWithPlatformScope, runWithTenantContext } from "../../../db/client.js";
import { StageRulesService, type StageRuleDTO } from "./stage-rules.service.js";

// ---------------------------------------------------------------------------
// Фоновый планировщик retention-правил («Маркетинг → Авто сообщение»).
//
// Находит закрытые сделки клиентов, по которым прошло >= retention_days дней
// и нет более новых/открытых сделок у контакта, и ставит доставки в BullMQ
// очередь auto-messages с джиттером и учётом «тихих часов».
// ---------------------------------------------------------------------------

interface ActiveRetentionRuleRef {
  id: string;
  tenant_id: string;
}

interface CandidateDealRow {
  deal_id: string;
  contact_id: string;
  days_since_close: string | number;
}

const DEFAULT_INTERVAL_MS = 30 * 60_000; // раз в 30 минут
const INITIAL_DELAY_MS = 20_000; // через 20 сек после старта
const MAX_CANDIDATES_PER_RULE = 50;

export async function scanAndEnqueueRetentionMessages(
  service: StageRulesService = new StageRulesService(),
): Promise<{ rulesChecked: number; deliveriesQueued: number }> {
  const activeRuleRefs = await runWithPlatformScope(() =>
    query<ActiveRetentionRuleRef>(
      `SELECT id, tenant_id
       FROM mailing_stage_rules
       WHERE trigger_type = 'retention_inactive'
         AND is_active = true
         AND deleted_at IS NULL
         AND retention_days IS NOT NULL`,
    ),
  );

  if (activeRuleRefs.length === 0) {
    return { rulesChecked: 0, deliveriesQueued: 0 };
  }

  // Группируем правила по тенанту для строгого tenant-контекста RLS
  const byTenant = new Map<string, string[]>();
  for (const ref of activeRuleRefs) {
    const list = byTenant.get(ref.tenant_id) ?? [];
    list.push(ref.id);
    byTenant.set(ref.tenant_id, list);
  }

  let deliveriesQueued = 0;

  for (const [tenantId, ruleIds] of byTenant.entries()) {
    await runWithTenantContext(tenantId, async () => {
      for (const ruleId of ruleIds) {
        let rule: StageRuleDTO;
        try {
          rule = await service.getById(tenantId, ruleId);
        } catch {
          continue;
        }

        if (!rule.isActive || rule.retentionDays === null || rule.retentionDays < 1) {
          continue;
        }

        const params: (string | number | null)[] = [tenantId, rule.retentionDays];
        const stageCondition = (() => {
          if (rule.retentionStageFilter === "specific_stage" && rule.stageId) {
            params.push(rule.stageId);
            return `d.stage_id = $${params.length}`;
          }
          if (rule.retentionStageFilter === "any_closed") {
            return `(s.is_won = true OR s.is_lost = true)`;
          }
          return `s.is_won = true`;
        })();

        const pipelineCondition = (() => {
          if (!rule.pipelineId) return "";
          params.push(rule.pipelineId);
          return `AND d.pipeline_id = $${params.length}`;
        })();

        const cooldownCycleExpr =
          rule.retentionCooldownDays && rule.retentionCooldownDays >= 1
            ? `GREATEST(1, FLOOR(EXTRACT(EPOCH FROM (now() - d.closed_at)) / 86400.0 / ${Math.floor(rule.retentionCooldownDays)})::int)`
            : `1`;

        params.push(rule.id);
        const ruleIdParam = params.length;

        const candidates = await query<CandidateDealRow>(
          `WITH latest_closed AS (
             SELECT DISTINCT ON (d.contact_id)
                    d.id AS deal_id,
                    d.contact_id,
                    d.closed_at,
                    FLOOR(EXTRACT(EPOCH FROM (now() - d.closed_at)) / 86400.0)::int AS days_since_close
             FROM deals d
             JOIN stages s ON s.id = d.stage_id
             JOIN contacts c
               ON c.id = d.contact_id
              AND c.tenant_id = d.tenant_id
              AND c.deleted_at IS NULL
             WHERE d.tenant_id = $1
               AND d.deleted_at IS NULL
               AND d.contact_id IS NOT NULL
               AND d.closed_at IS NOT NULL
               AND d.closed_at <= now() - make_interval(days => $2::int)
               AND ${stageCondition}
               ${pipelineCondition}
               AND c.is_personal = false
               AND c.suppress_deal_creation = false
               AND c.auto_messages_opt_out = false
               AND NOT EXISTS (
                 SELECT 1
                 FROM deals d2
                 JOIN stages s2 ON s2.id = d2.stage_id
                 WHERE d2.tenant_id = d.tenant_id
                   AND d2.contact_id = d.contact_id
                   AND d2.id <> d.id
                   AND d2.deleted_at IS NULL
                   AND (
                     d2.created_at > d.closed_at
                     OR (s2.is_won = false AND s2.is_lost = false)
                   )
               )
             ORDER BY d.contact_id, d.closed_at DESC
           )
           SELECT lc.deal_id, lc.contact_id, lc.days_since_close
           FROM latest_closed lc
           WHERE NOT EXISTS (
             SELECT 1
             FROM auto_message_deliveries ad
             JOIN deals d ON d.id = lc.deal_id AND d.tenant_id = $1
             WHERE ad.tenant_id = $1
               AND ad.rule_id = $${ruleIdParam}::uuid
               AND ad.deal_id = lc.deal_id
               AND ad.idempotency_key LIKE 'retention:' || $${ruleIdParam}::text || ':' || lc.deal_id::text || ':%:' || (${cooldownCycleExpr})::text
           )
           ORDER BY lc.closed_at ASC
           LIMIT ${MAX_CANDIDATES_PER_RULE}`,
          params,
        );

        let idx = 0;
        for (const candidate of candidates) {
          const daysSinceClose = Number(candidate.days_since_close);
          const cycle =
            rule.retentionCooldownDays && rule.retentionCooldownDays >= 1
              ? Math.max(1, Math.floor(daysSinceClose / rule.retentionCooldownDays))
              : 1;

          const queued = await service.enqueueRetentionDelivery({
            tenantId,
            rule,
            dealId: candidate.deal_id,
            contactId: candidate.contact_id,
            cycle,
            // Разносим постановку в очередь по 5 секунд, чтобы избежать пиковых залпов
            extraDelayMs: idx * 5_000,
          });
          deliveriesQueued += queued;
          idx += 1;
        }
      }
    });
  }

  return { rulesChecked: activeRuleRefs.length, deliveriesQueued };
}

export function scheduleAutoMessagesRetention(
  log: {
    info: (obj: object, message: string) => void;
    error: (obj: object, message: string) => void;
  },
  intervalMs = DEFAULT_INTERVAL_MS,
): () => void {
  let stopped = false;
  let interval: NodeJS.Timeout | null = null;
  const service = new StageRulesService();

  const tick = async (): Promise<void> => {
    if (stopped) return;
    try {
      const report = await scanAndEnqueueRetentionMessages(service);
      if (report.deliveriesQueued > 0) {
        log.info(report, "Auto-messages retention scan completed");
      }
    } catch (error) {
      log.error({ error }, "Auto-messages retention scan failed");
    }
  };

  const initial = setTimeout(() => {
    void tick();
    interval = setInterval(() => void tick(), intervalMs);
    interval.unref();
  }, INITIAL_DELAY_MS);
  initial.unref();

  return () => {
    stopped = true;
    clearTimeout(initial);
    if (interval !== null) clearInterval(interval);
  };
}
