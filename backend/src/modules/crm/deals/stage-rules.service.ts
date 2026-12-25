import { toIsoOrNull as toIso } from "../../../lib/date.utils.js";
import { query, queryOne } from "../../../db/client.js";
import { NotFoundError, ValidationError } from "../../../plugins/errorHandler.js";
import { resolveOutboundSender } from "../../channels/outbound-registry.js";
import { queueManager } from "../../../infrastructure/queue.js";
import { getRedisClient } from "../../../infrastructure/redis.js";
import {
  MessageRefinerService,
  getChannelLimit,
  normalizeChannelType,
} from "../../ai/message-refiner.service.js";
import {
  ContactChannelResolver,
  type AutoMessageChannelMode,
  type ResolvedAutoMessageTarget,
} from "./contact-channel-resolver.js";
import {
  AutoMessageContextService,
  type AutoMessageContextDepth,
} from "./auto-message-context.service.js";
import {
  AutoMessageGeneratorService,
  AutoMessageGenerationError,
} from "./auto-message-generator.service.js";

// ---------------------------------------------------------------------------
// Универсальный движок модуля «Маркетинг → Авто сообщение» (эволюция StageRules).
//
// Поддерживает:
//  - множественные правила двух типов: stage_change (событийные по этапу)
//    и retention_inactive (отложенные по давности закрытия без новых сделок);
//  - генерацию текста по фиксированному шаблону либо через AI с контекстом
//    сделки / позиций / ремонтов / истории контакта и внешней ссылкой;
//  - омниканальную доставку (all_connected / selected / last_active);
//  - durable-очередь BullMQ, тихие часы, rate-limit в Redis и таблицу
//    идемпотентности auto_message_deliveries.
// ---------------------------------------------------------------------------

export type AutoMessageTriggerType = "stage_change" | "retention_inactive";
export type RetentionStageFilter = "won" | "specific_stage" | "any_closed";
export type AutoMessageGenerationMode = "template" | "ai";
export type AutoMessageLanguageMode = "auto" | "ru" | "en";
export type AutoMessageDeliveryStatus =
  | "scheduled"
  | "processing"
  | "sent"
  | "skipped"
  | "failed"
  | "cancelled";

export interface StageRuleDTO {
  id: string;
  tenantId: string;
  pipelineId: string | null;
  stageId: string | null;
  channelAccountId: string | null;
  channel: string;
  name: string;
  delaySeconds: number;
  templateText: string;
  mediaUrl: string | null;
  mediaType: string | null;
  isActive: boolean;
  triggerType: AutoMessageTriggerType;
  retentionDays: number | null;
  retentionStageFilter: RetentionStageFilter;
  retentionCooldownDays: number | null;
  generationMode: AutoMessageGenerationMode;
  aiPromptFormat: string;
  externalLinkUrl: string | null;
  externalLinkLabel: string | null;
  contextDepth: AutoMessageContextDepth;
  languageMode: AutoMessageLanguageMode;
  channelMode: AutoMessageChannelMode;
  targetChannels: string[];
  channelAccountOverrides: Record<string, string>;
  quietHoursStart: number | null;
  quietHoursEnd: number | null;
  timezone: string;
  sentCount: number;
  failedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AutoMessageDeliveryDTO {
  id: string;
  ruleId: string;
  ruleName: string | null;
  dealId: string;
  dealTitle: string | null;
  contactId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactIdentifier: string | null;
  contactOptOut: boolean;
  dealClosedAt: string | null;
  daysSinceClosed: number | null;
  triggerType: AutoMessageTriggerType;
  idempotencyKey: string;
  channel: string;
  channelAccountId: string | null;
  recipient: string | null;
  dealMessageId: string | null;
  generatedText: string;
  generationSource: "template" | "ai" | "ai_fallback_template";
  aiModel: string | null;
  status: AutoMessageDeliveryStatus;
  skipReason: string | null;
  errorMessage: string | null;
  isFallback: boolean;
  fallbackFromDeliveryId: string | null;
  fallbackSentChannels: string[];
  fallbackCount: number;
  scheduledFor: string;
  sentAt: string | null;
  createdAt: string;
}

export interface AutoMessagePreviewDTO {
  dealId: string;
  dealTitle: string;
  contactName: string | null;
  contactBlocked: boolean;
  blockReason?: string;
  resolvedTargets: ResolvedAutoMessageTarget[];
  contextSummary: {
    depth: AutoMessageContextDepth;
    messagesCount: number;
    notesCount: number;
    itemsCount: number;
    repairsCount: number;
    pastDealsCount: number;
    customFieldKeys: string[];
  };
  generatedText: string;
  generationSource: "template" | "ai" | "ai_fallback_template";
  detectedLang: string;
  aiModel: string | null;
  warning?: string;
}

export interface StageRuleRow {
  id: string;
  tenant_id: string;
  pipeline_id: string | null;
  stage_id: string | null;
  channel_account_id: string | null;
  channel: string;
  name: string;
  delay_seconds: number;
  template_text: string;
  media_url: string | null;
  media_type: string | null;
  is_active: boolean;
  trigger_type?: AutoMessageTriggerType;
  retention_days?: number | null;
  retention_stage_filter?: RetentionStageFilter;
  retention_cooldown_days?: number | null;
  generation_mode?: AutoMessageGenerationMode;
  ai_prompt_format?: string;
  external_link_url?: string | null;
  external_link_label?: string | null;
  context_depth?: AutoMessageContextDepth;
  language_mode?: AutoMessageLanguageMode;
  channel_mode?: AutoMessageChannelMode;
  target_channels?: string[] | null;
  channel_account_overrides?: Record<string, string> | null;
  quiet_hours_start?: number | null;
  quiet_hours_end?: number | null;
  timezone?: string;
  deleted_at?: Date | string | null;
  sent_count?: string | number;
  failed_count?: string | number;
  created_at: Date | string;
  updated_at: Date | string;
}

interface DeliveryRow {
  id: string;
  tenant_id: string;
  rule_id: string;
  deal_id: string;
  contact_id: string | null;
  trigger_type: AutoMessageTriggerType;
  idempotency_key: string;
  channel: string;
  channel_account_id: string | null;
  recipient: string | null;
  deal_message_id: string | null;
  generated_text: string;
  generation_source: "template" | "ai" | "ai_fallback_template";
  ai_model: string | null;
  status: AutoMessageDeliveryStatus;
  skip_reason: string | null;
  error_message: string | null;
  is_fallback?: boolean | null;
  fallback_from_delivery_id?: string | null;
  fallback_sent_channels?: string[] | null;
  fallback_count?: number | string | null;
  scheduled_for: Date | string;
  sent_at: Date | string | null;
  created_at: Date | string;
  rule_name?: string | null;
  deal_title?: string | null;
  deal_closed_at?: Date | string | null;
  resolved_contact_id?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  contact_phone?: string | null;
  contact_telegram_username?: string | null;
  contact_email?: string | null;
  contact_auto_messages_opt_out?: boolean | null;
}

export interface CreateStageRulePayload {
  pipelineId?: string | null;
  stageId?: string | null;
  channelAccountId?: string | null;
  channel?: string;
  name: string;
  delaySeconds?: number;
  templateText?: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
  isActive?: boolean;
  triggerType?: AutoMessageTriggerType;
  retentionDays?: number | null;
  retentionStageFilter?: RetentionStageFilter;
  retentionCooldownDays?: number | null;
  generationMode?: AutoMessageGenerationMode;
  aiPromptFormat?: string;
  externalLinkUrl?: string | null;
  externalLinkLabel?: string | null;
  contextDepth?: AutoMessageContextDepth;
  languageMode?: AutoMessageLanguageMode;
  channelMode?: AutoMessageChannelMode;
  targetChannels?: string[];
  channelAccountOverrides?: Record<string, string>;
  quietHoursStart?: number | null;
  quietHoursEnd?: number | null;
  timezone?: string;
}

export type UpdateStageRulePayload = Partial<CreateStageRulePayload>;

const ACCOUNT_RATE_LIMIT_MS = 4_000;
const ACCOUNT_DAILY_LIMIT = 100;

function toRuleDTO(row: StageRuleRow): StageRuleDTO {
  const targetChannels =
    Array.isArray(row.target_channels) && row.target_channels.length > 0
      ? row.target_channels
      : [row.channel || "telegram"];

  return {
    id: row.id,
    tenantId: row.tenant_id,
    pipelineId: row.pipeline_id,
    stageId: row.stage_id,
    channelAccountId: row.channel_account_id,
    channel: row.channel,
    name: row.name,
    delaySeconds: row.delay_seconds,
    templateText: row.template_text,
    mediaUrl: row.media_url,
    mediaType: row.media_type,
    isActive: row.is_active,
    triggerType: row.trigger_type ?? "stage_change",
    retentionDays: row.retention_days ?? null,
    retentionStageFilter: row.retention_stage_filter ?? "won",
    retentionCooldownDays: row.retention_cooldown_days ?? null,
    generationMode: row.generation_mode ?? "template",
    aiPromptFormat: row.ai_prompt_format ?? "",
    externalLinkUrl: row.external_link_url ?? null,
    externalLinkLabel: row.external_link_label ?? null,
    contextDepth: row.context_depth ?? "last_deal_with_items",
    languageMode: row.language_mode ?? "auto",
    channelMode: row.channel_mode ?? "selected",
    targetChannels,
    channelAccountOverrides:
      row.channel_account_overrides && typeof row.channel_account_overrides === "object"
        ? row.channel_account_overrides
        : {},
    quietHoursStart: row.quiet_hours_start ?? null,
    quietHoursEnd: row.quiet_hours_end ?? null,
    timezone: row.timezone || "Europe/Moscow",
    sentCount: Number(row.sent_count ?? 0),
    failedCount: Number(row.failed_count ?? 0),
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date().toISOString(),
  };
}

function toDeliveryDTO(row: DeliveryRow): AutoMessageDeliveryDTO {
  const contactName = [row.first_name, row.last_name]
    .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    .join(" ")
    .trim();
  const contactPhone =
    row.contact_phone && row.contact_phone.trim().length > 0
      ? row.contact_phone.trim()
      : null;
  const tgUsername =
    row.contact_telegram_username && row.contact_telegram_username.trim().length > 0
      ? `@${row.contact_telegram_username.trim().replace(/^@/, "")}`
      : null;
  const contactEmail =
    row.contact_email && row.contact_email.trim().length > 0
      ? row.contact_email.trim()
      : null;
  const dealClosedAt = toIso(row.deal_closed_at ?? null);
  const daysSinceClosed =
    dealClosedAt !== null
      ? Math.max(0, Math.floor((Date.now() - new Date(dealClosedAt).getTime()) / 86_400_000))
      : null;

  return {
    id: row.id,
    ruleId: row.rule_id,
    ruleName: row.rule_name ?? null,
    dealId: row.deal_id,
    dealTitle: row.deal_title ?? null,
    contactId: row.contact_id ?? row.resolved_contact_id ?? null,
    contactName: contactName || null,
    contactPhone,
    contactIdentifier: contactPhone ?? tgUsername ?? contactEmail,
    contactOptOut: Boolean(row.contact_auto_messages_opt_out),
    dealClosedAt,
    daysSinceClosed,
    triggerType: row.trigger_type,
    idempotencyKey: row.idempotency_key,
    channel: row.channel,
    channelAccountId: row.channel_account_id,
    recipient: row.recipient,
    dealMessageId: row.deal_message_id,
    generatedText: row.generated_text,
    generationSource: row.generation_source,
    aiModel: row.ai_model,
    status: row.status,
    skipReason: row.skip_reason,
    errorMessage: row.error_message,
    isFallback: Boolean(row.is_fallback),
    fallbackFromDeliveryId: row.fallback_from_delivery_id ?? null,
    fallbackSentChannels: Array.isArray(row.fallback_sent_channels)
      ? row.fallback_sent_channels
      : [],
    fallbackCount: Number(row.fallback_count ?? 0),
    scheduledFor: toIso(row.scheduled_for) ?? new Date().toISOString(),
    sentAt: toIso(row.sent_at),
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
  };
}

/**
 * Вычисляет локальный час (0..23) в указанном часовом поясе без внешних библиотек.
 */
function getHourInTimezone(date: Date, timezone: string): number {
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "numeric",
      hour12: false,
    }).format(date);
    const parsed = parseInt(formatted, 10);
    return Number.isFinite(parsed) ? parsed % 24 : date.getUTCHours();
  } catch {
    return date.getUTCHours();
  }
}

/**
 * Сдвигает время отправки за пределы «тихих часов» (например, 21:00–09:00).
 */
export function adjustForQuietHours(
  targetDate: Date,
  quietStart: number | null | undefined,
  quietEnd: number | null | undefined,
  timezone = "Europe/Moscow",
  jitterMs = 0,
): Date {
  if (
    quietStart === null ||
    quietStart === undefined ||
    quietEnd === null ||
    quietEnd === undefined ||
    quietStart === quietEnd
  ) {
    return targetDate;
  }

  const candidate = new Date(targetDate.getTime());
  for (let i = 0; i < 24; i++) {
    const hour = getHourInTimezone(candidate, timezone);
    const isQuiet =
      quietStart < quietEnd
        ? hour >= quietStart && hour < quietEnd
        : hour >= quietStart || hour < quietEnd;
    if (!isQuiet) {
      return i === 0 ? candidate : new Date(candidate.getTime() + jitterMs);
    }
    candidate.setUTCHours(candidate.getUTCHours() + 1, 0, 0, 0);
  }
  return new Date(targetDate.getTime() + jitterMs);
}

export class StageRulesService {
  constructor(
    private readonly channelResolver: ContactChannelResolver = new ContactChannelResolver(),
    private readonly contextService: AutoMessageContextService = new AutoMessageContextService(),
    private readonly generator: AutoMessageGeneratorService = new AutoMessageGeneratorService(),
    private readonly refiner: MessageRefinerService = new MessageRefinerService(),
  ) {}

  async list(
    tenantId: string,
    filters?: string | { stageId?: string; triggerType?: string },
  ): Promise<StageRuleDTO[]> {
    const stageId = typeof filters === "string" ? filters : filters?.stageId;
    const triggerType = typeof filters === "object" ? filters?.triggerType : undefined;

    const conditions = ["r.tenant_id = $1", "r.deleted_at IS NULL"];
    const params: (string | number)[] = [tenantId];

    if (stageId) {
      params.push(stageId);
      conditions.push(`r.stage_id = $${params.length}`);
    }

    if (triggerType && (triggerType === "stage_change" || triggerType === "retention_inactive")) {
      params.push(triggerType);
      conditions.push(`r.trigger_type = $${params.length}`);
    }

    const rows = await query<StageRuleRow>(
      `SELECT r.*,
              (SELECT count(*)::int FROM auto_message_deliveries d
               WHERE d.tenant_id = r.tenant_id AND d.rule_id = r.id AND d.status = 'sent') AS sent_count,
              (SELECT count(*)::int FROM auto_message_deliveries d
               WHERE d.tenant_id = r.tenant_id AND d.rule_id = r.id AND d.status = 'failed') AS failed_count
       FROM mailing_stage_rules r
       WHERE ${conditions.join(" AND ")}
       ORDER BY r.created_at DESC`,
      params,
    );

    return rows.map(toRuleDTO);
  }

  async getById(tenantId: string, id: string): Promise<StageRuleDTO> {
    const row = await queryOne<StageRuleRow>(
      `SELECT r.*,
              (SELECT count(*)::int FROM auto_message_deliveries d
               WHERE d.tenant_id = r.tenant_id AND d.rule_id = r.id AND d.status = 'sent') AS sent_count,
              (SELECT count(*)::int FROM auto_message_deliveries d
               WHERE d.tenant_id = r.tenant_id AND d.rule_id = r.id AND d.status = 'failed') AS failed_count
       FROM mailing_stage_rules r
       WHERE r.tenant_id = $1 AND r.id = $2 AND r.deleted_at IS NULL`,
      [tenantId, id],
    );

    if (row === null) throw new NotFoundError("Правило автосообщения не найдено");
    return toRuleDTO(row);
  }

  async create(tenantId: string, payload: CreateStageRulePayload): Promise<StageRuleDTO> {
    const triggerType = payload.triggerType ?? "stage_change";
    const generationMode = payload.generationMode ?? "template";
    const channelMode = payload.channelMode ?? "selected";
    const targetChannels =
      Array.isArray(payload.targetChannels) && payload.targetChannels.length > 0
        ? payload.targetChannels
        : [payload.channel ?? "telegram"];
    const legacyChannel = targetChannels[0] ?? payload.channel ?? "telegram";

    const row = await queryOne<StageRuleRow>(
      `INSERT INTO mailing_stage_rules
         (tenant_id, pipeline_id, stage_id, channel_account_id, channel, name,
          delay_seconds, template_text, media_url, media_type, is_active,
          trigger_type, retention_days, retention_stage_filter, retention_cooldown_days,
          generation_mode, ai_prompt_format, external_link_url, external_link_label,
          context_depth, language_mode, channel_mode, target_channels,
          channel_account_overrides, quiet_hours_start, quiet_hours_end, timezone)
       VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10, $11,
         $12, $13, $14, $15,
         $16, $17, $18, $19,
         $20, $21, $22, $23::text[],
         $24::jsonb, $25, $26, $27
       )
       RETURNING *`,
      [
        tenantId,
        payload.pipelineId ?? null,
        payload.stageId ?? null,
        payload.channelAccountId ?? null,
        legacyChannel,
        payload.name,
        payload.delaySeconds ?? 0,
        payload.templateText ?? "",
        payload.mediaUrl ?? null,
        payload.mediaType ?? null,
        payload.isActive ?? true,
        triggerType,
        payload.retentionDays ?? null,
        payload.retentionStageFilter ?? "won",
        payload.retentionCooldownDays ?? null,
        generationMode,
        payload.aiPromptFormat ?? "",
        payload.externalLinkUrl ?? null,
        payload.externalLinkLabel ?? null,
        payload.contextDepth ?? "last_deal_with_items",
        payload.languageMode ?? "auto",
        channelMode,
        targetChannels,
        JSON.stringify(payload.channelAccountOverrides ?? {}),
        payload.quietHoursStart ?? null,
        payload.quietHoursEnd ?? null,
        payload.timezone ?? "Europe/Moscow",
      ],
    );

    if (row === null) throw new Error("Не удалось создать правило автосообщения");
    return toRuleDTO(row);
  }

  async update(
    tenantId: string,
    id: string,
    payload: UpdateStageRulePayload,
  ): Promise<StageRuleDTO> {
    const existing = await this.getById(tenantId, id);

    const nextTriggerType = payload.triggerType ?? existing.triggerType;
    const nextGenerationMode = payload.generationMode ?? existing.generationMode;
    const nextTargetChannels =
      payload.targetChannels && payload.targetChannels.length > 0
        ? payload.targetChannels
        : payload.channel
          ? [payload.channel]
          : existing.targetChannels;
    const nextLegacyChannel = nextTargetChannels[0] ?? existing.channel;

    const row = await queryOne<StageRuleRow>(
      `UPDATE mailing_stage_rules
       SET pipeline_id = $3,
           stage_id = $4,
           channel_account_id = $5,
           channel = $6,
           name = $7,
           delay_seconds = $8,
           template_text = $9,
           media_url = $10,
           media_type = $11,
           is_active = $12,
           trigger_type = $13,
           retention_days = $14,
           retention_stage_filter = $15,
           retention_cooldown_days = $16,
           generation_mode = $17,
           ai_prompt_format = $18,
           external_link_url = $19,
           external_link_label = $20,
           context_depth = $21,
           language_mode = $22,
           channel_mode = $23,
           target_channels = $24::text[],
           channel_account_overrides = $25::jsonb,
           quiet_hours_start = $26,
           quiet_hours_end = $27,
           timezone = $28,
           updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
       RETURNING *`,
      [
        tenantId,
        id,
        payload.pipelineId !== undefined ? payload.pipelineId : existing.pipelineId,
        payload.stageId !== undefined ? payload.stageId : existing.stageId,
        payload.channelAccountId !== undefined ? payload.channelAccountId : existing.channelAccountId,
        nextLegacyChannel,
        payload.name ?? existing.name,
        payload.delaySeconds ?? existing.delaySeconds,
        payload.templateText ?? existing.templateText,
        payload.mediaUrl !== undefined ? payload.mediaUrl : existing.mediaUrl,
        payload.mediaType !== undefined ? payload.mediaType : existing.mediaType,
        payload.isActive ?? existing.isActive,
        nextTriggerType,
        payload.retentionDays !== undefined ? payload.retentionDays : existing.retentionDays,
        payload.retentionStageFilter ?? existing.retentionStageFilter,
        payload.retentionCooldownDays !== undefined
          ? payload.retentionCooldownDays
          : existing.retentionCooldownDays,
        nextGenerationMode,
        payload.aiPromptFormat ?? existing.aiPromptFormat,
        payload.externalLinkUrl !== undefined ? payload.externalLinkUrl : existing.externalLinkUrl,
        payload.externalLinkLabel !== undefined ? payload.externalLinkLabel : existing.externalLinkLabel,
        payload.contextDepth ?? existing.contextDepth,
        payload.languageMode ?? existing.languageMode,
        payload.channelMode ?? existing.channelMode,
        nextTargetChannels,
        JSON.stringify(payload.channelAccountOverrides ?? existing.channelAccountOverrides),
        payload.quietHoursStart !== undefined ? payload.quietHoursStart : existing.quietHoursStart,
        payload.quietHoursEnd !== undefined ? payload.quietHoursEnd : existing.quietHoursEnd,
        payload.timezone ?? existing.timezone,
      ],
    );

    if (row === null) throw new NotFoundError("Правило автосообщения не найдено");
    return toRuleDTO(row);
  }

  async toggleActive(tenantId: string, id: string, isActive: boolean): Promise<StageRuleDTO> {
    const row = await queryOne<StageRuleRow>(
      `UPDATE mailing_stage_rules
       SET is_active = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
       RETURNING *`,
      [tenantId, id, isActive],
    );
    if (row === null) throw new NotFoundError("Правило автосообщения не найдено");
    return toRuleDTO(row);
  }

  async delete(tenantId: string, id: string): Promise<boolean> {
    const row = await queryOne<{ id: string }>(
      `UPDATE mailing_stage_rules
       SET deleted_at = now(), is_active = false, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
       RETURNING id`,
      [tenantId, id],
    );
    return row !== null;
  }

  async listDeliveries(
    tenantId: string,
    filters?: { ruleId?: string; status?: string; limit?: number; offset?: number },
  ): Promise<{ items: AutoMessageDeliveryDTO[]; total: number }> {
    const conditions = ["ad.tenant_id = $1"];
    const params: (string | number)[] = [tenantId];

    if (filters?.ruleId) {
      params.push(filters.ruleId);
      conditions.push(`ad.rule_id = $${params.length}`);
    }
    if (
      filters?.status &&
      ["scheduled", "processing", "sent", "skipped", "failed", "cancelled"].includes(filters.status)
    ) {
      params.push(filters.status);
      conditions.push(`ad.status = $${params.length}`);
    }

    const whereClause = conditions.join(" AND ");
    const limit = Math.min(Math.max(filters?.limit ?? 50, 1), 200);
    const offset = Math.max(filters?.offset ?? 0, 0);

    const countRow = await queryOne<{ cnt: string }>(
      `SELECT count(*)::text AS cnt FROM auto_message_deliveries ad WHERE ${whereClause}`,
      params,
    );

    const listParams = [...params, limit, offset];
    const rows = await query<DeliveryRow>(
      `SELECT ad.*,
              r.name AS rule_name,
              d.title AS deal_title,
              d.closed_at AS deal_closed_at,
              COALESCE(ad.contact_id, d.contact_id) AS resolved_contact_id,
              c.first_name,
              c.last_name,
              c.phone AS contact_phone,
              c.telegram_username AS contact_telegram_username,
              c.email AS contact_email,
              c.auto_messages_opt_out AS contact_auto_messages_opt_out,
              COALESCE(
                (SELECT array_agg(DISTINCT fb.channel ORDER BY fb.channel)
                 FROM auto_message_deliveries fb
                 WHERE fb.tenant_id = ad.tenant_id
                   AND fb.fallback_from_delivery_id = ad.id
                   AND fb.status = 'sent'),
                ARRAY[]::text[]
              ) AS fallback_sent_channels,
              (SELECT count(*)::int
               FROM auto_message_deliveries fb
               WHERE fb.tenant_id = ad.tenant_id
                 AND fb.fallback_from_delivery_id = ad.id) AS fallback_count
       FROM auto_message_deliveries ad
       LEFT JOIN mailing_stage_rules r ON r.id = ad.rule_id AND r.tenant_id = ad.tenant_id
       LEFT JOIN deals d ON d.id = ad.deal_id AND d.tenant_id = ad.tenant_id
       LEFT JOIN contacts c
         ON c.id = COALESCE(ad.contact_id, d.contact_id)
        AND c.tenant_id = ad.tenant_id
       WHERE ${whereClause}
       ORDER BY ad.created_at DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams,
    );

    return {
      items: rows.map(toDeliveryDTO),
      total: Number(countRow?.cnt ?? rows.length),
    };
  }

  /**
   * Включает или снимает запрет на отправку автосообщений для контакта (opt-out).
   * При включении отменяет все запланированные, но ещё не отправленные доставки.
   */
  async setContactOptOut(
    tenantId: string,
    contactId: string,
    optOut: boolean,
  ): Promise<{ contactId: string; optOut: boolean; cancelledDeliveries: number }> {
    const updated = await queryOne<{ id: string; auto_messages_opt_out: boolean }>(
      `UPDATE contacts
       SET auto_messages_opt_out = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
       RETURNING id, auto_messages_opt_out`,
      [tenantId, contactId, optOut],
    );

    if (updated === null) {
      throw new NotFoundError("Контакт не найден");
    }

    let cancelledDeliveries = 0;
    if (optOut) {
      const cancelledRows = await query<{ id: string }>(
        `UPDATE auto_message_deliveries
         SET status = 'cancelled',
             skip_reason = 'contact_auto_messages_opt_out',
             updated_at = now()
         WHERE tenant_id = $1
           AND status = 'scheduled'
           AND (
             contact_id = $2
             OR deal_id IN (SELECT id FROM deals WHERE tenant_id = $1 AND contact_id = $2)
           )
         RETURNING id`,
        [tenantId, contactId],
      );
      cancelledDeliveries = cancelledRows.length;
    }

    return {
      contactId: updated.id,
      optOut: updated.auto_messages_opt_out,
      cancelledDeliveries,
    };
  }

  /**
   * Dry-run предпросмотр работы правила на реальной сделке без отправки.
   */
  async preview(
    tenantId: string,
    input: { ruleId?: string; draftRule?: CreateStageRulePayload; dealId: string },
  ): Promise<AutoMessagePreviewDTO> {
    let rule: StageRuleDTO;
    if (input.draftRule) {
      const targetChannels =
        input.draftRule.targetChannels && input.draftRule.targetChannels.length > 0
          ? input.draftRule.targetChannels
          : [input.draftRule.channel ?? "telegram"];
      rule = {
        id: input.ruleId ?? "preview",
        tenantId,
        pipelineId: input.draftRule.pipelineId ?? null,
        stageId: input.draftRule.stageId ?? null,
        channelAccountId: input.draftRule.channelAccountId ?? null,
        channel: targetChannels[0] ?? "telegram",
        name: input.draftRule.name || "Предпросмотр правила",
        delaySeconds: input.draftRule.delaySeconds ?? 0,
        templateText: input.draftRule.templateText ?? "",
        mediaUrl: input.draftRule.mediaUrl ?? null,
        mediaType: input.draftRule.mediaType ?? null,
        isActive: input.draftRule.isActive ?? true,
        triggerType: input.draftRule.triggerType ?? "stage_change",
        retentionDays: input.draftRule.retentionDays ?? null,
        retentionStageFilter: input.draftRule.retentionStageFilter ?? "won",
        retentionCooldownDays: input.draftRule.retentionCooldownDays ?? null,
        generationMode: input.draftRule.generationMode ?? "template",
        aiPromptFormat: input.draftRule.aiPromptFormat ?? "",
        externalLinkUrl: input.draftRule.externalLinkUrl ?? null,
        externalLinkLabel: input.draftRule.externalLinkLabel ?? null,
        contextDepth: input.draftRule.contextDepth ?? "last_deal_with_items",
        languageMode: input.draftRule.languageMode ?? "auto",
        channelMode: input.draftRule.channelMode ?? "selected",
        targetChannels,
        channelAccountOverrides: input.draftRule.channelAccountOverrides ?? {},
        quietHoursStart: input.draftRule.quietHoursStart ?? null,
        quietHoursEnd: input.draftRule.quietHoursEnd ?? null,
        timezone: input.draftRule.timezone ?? "Europe/Moscow",
        sentCount: 0,
        failedCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    } else if (input.ruleId) {
      rule = await this.getById(tenantId, input.ruleId);
    } else {
      throw new ValidationError("Укажите правило или параметры черновика для предпросмотра", {});
    }

    const context = await this.contextService.buildContext(
      tenantId,
      input.dealId,
      rule.contextDepth,
    );
    if (!context) {
      throw new NotFoundError("Сделка не найдена");
    }

    const resolved = await this.channelResolver.resolveChannelsForDeal({
      tenantId,
      dealId: input.dealId,
      channelMode: rule.channelMode,
      targetChannels: rule.targetChannels,
      channelAccountOverrides: rule.channelAccountOverrides,
      legacyChannelAccountId: rule.channelAccountId,
    });

    const primaryChannel =
      resolved.targets.find((t) => t.available)?.channel ?? rule.targetChannels[0] ?? "telegram";

    const generated = await this.generator.generate({
      tenantId,
      rule: {
        id: rule.id,
        name: rule.name,
        triggerType: rule.triggerType,
        generationMode: rule.generationMode,
        templateText: rule.templateText,
        aiPromptFormat: rule.aiPromptFormat,
        externalLinkUrl: rule.externalLinkUrl,
        externalLinkLabel: rule.externalLinkLabel,
        languageMode: rule.languageMode,
      },
      context,
      channelType: primaryChannel,
      dryRun: true,
    });

    return {
      dealId: context.deal.id,
      dealTitle: context.deal.title,
      contactName: context.contact.displayName,
      contactBlocked: resolved.contactBlocked,
      blockReason: resolved.blockReason,
      resolvedTargets: resolved.targets,
      contextSummary: {
        depth: context.depth,
        messagesCount: context.recentMessages.length,
        notesCount: context.notes.length,
        itemsCount: context.items.length,
        repairsCount: context.repairs.length,
        pastDealsCount: context.pastDeals.length,
        customFieldKeys: Object.keys(context.deal.customFields),
      },
      generatedText: generated.text,
      generationSource: generated.source,
      detectedLang: generated.detectedLang,
      aiModel: generated.model,
      warning: generated.warning,
    };
  }

  /**
   * Срабатывание событийных правил (trigger_type = 'stage_change') при смене этапа сделки.
   */
  async fireStageRules(input: {
    tenantId: string;
    dealId: string;
    stageId: string;
  }): Promise<{ fired: number; rules: string[] }> {
    const rules = await query<StageRuleRow>(
      `SELECT * FROM mailing_stage_rules
       WHERE tenant_id = $1
         AND stage_id = $2
         AND is_active = true
         AND deleted_at IS NULL
         AND (trigger_type = 'stage_change' OR trigger_type IS NULL)`,
      [input.tenantId, input.stageId],
    );

    if (rules.length === 0) {
      return { fired: 0, rules: [] };
    }

    const dealMeta = await queryOne<{ contact_id: string | null }>(
      `SELECT contact_id FROM deals
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [input.tenantId, input.dealId],
    );
    if (!dealMeta) {
      return { fired: 0, rules: [] };
    }

    const firedNames: string[] = [];

    for (const ruleRow of rules) {
      const rule = toRuleDTO(ruleRow);

      const resolved = await this.channelResolver.resolveChannelsForDeal({
        tenantId: input.tenantId,
        dealId: input.dealId,
        channelMode: rule.channelMode,
        targetChannels: rule.targetChannels,
        channelAccountOverrides: rule.channelAccountOverrides,
        legacyChannelAccountId: rule.channelAccountId,
      });

      const deliverableTargets = resolved.contactBlocked
        ? []
        : resolved.targets.filter((t) => t.available);

      if (deliverableTargets.length === 0) {
        // Фиксируем пропуск с причиной для прозрачной диагностики в журнале
        const skipReason = resolved.contactBlocked
          ? resolved.blockReason ?? "contact_blocked"
          : resolved.targets.map((t) => `${t.channel}: ${t.skipReason ?? "unavailable"}`).join("; ") ||
            "no_connected_channels";
        await query(
          `INSERT INTO auto_message_deliveries
             (tenant_id, rule_id, deal_id, contact_id, trigger_type, idempotency_key,
              channel, status, skip_reason, scheduled_for)
           VALUES ($1, $2, $3, $4, 'stage_change', $5, $6, 'skipped', $7, now())
           ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
          [
            input.tenantId,
            rule.id,
            input.dealId,
            dealMeta.contact_id,
            `stage:${rule.id}:${input.dealId}:skipped`,
            rule.targetChannels[0] ?? rule.channel,
            skipReason,
          ],
        );
        continue;
      }

      const baseDate = new Date(Date.now() + Math.max(0, rule.delaySeconds) * 1000);
      const jitterMs = Math.floor(Math.random() * 60_000);
      const scheduledFor = adjustForQuietHours(
        baseDate,
        rule.quietHoursStart,
        rule.quietHoursEnd,
        rule.timezone,
        jitterMs,
      );
      const delayMs = Math.max(0, scheduledFor.getTime() - Date.now());

      let ruleQueued = false;
      for (const target of deliverableTargets) {
        const idempotencyKey = `stage:${rule.id}:${input.dealId}:${target.channel}`;
        const inserted = await queryOne<{ id: string }>(
          `INSERT INTO auto_message_deliveries
             (tenant_id, rule_id, deal_id, contact_id, trigger_type, idempotency_key,
              channel, channel_account_id, recipient, status, scheduled_for)
           VALUES ($1, $2, $3, $4, 'stage_change', $5, $6, $7, $8, 'scheduled', $9)
           ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
           RETURNING id`,
          [
            input.tenantId,
            rule.id,
            input.dealId,
            dealMeta.contact_id,
            idempotencyKey,
            target.channel,
            target.channelAccountId,
            target.recipient,
            scheduledFor.toISOString(),
          ],
        );

        if (!inserted) continue;
        ruleQueued = true;

        await queueManager.enqueue<{ tenantId: string; deliveryId: string }>({
          queue: "auto-messages",
          tenantId: input.tenantId,
          name: "deliver-auto-message",
          data: { tenantId: input.tenantId, deliveryId: inserted.id },
          delayMs: delayMs > 0 ? delayMs : undefined,
        });
      }

      if (ruleQueued) {
        firedNames.push(rule.name);
      }
    }

    return { fired: firedNames.length, rules: firedNames };
  }

  /**
   * Постановка в очередь одного retention-кандидата с защитой от дублей.
   */
  async enqueueRetentionDelivery(input: {
    tenantId: string;
    rule: StageRuleDTO;
    dealId: string;
    contactId: string;
    cycle: number;
    extraDelayMs?: number;
  }): Promise<number> {
    const { tenantId, rule, dealId, contactId, cycle, extraDelayMs = 0 } = input;

    const resolved = await this.channelResolver.resolveChannelsForDeal({
      tenantId,
      dealId,
      channelMode: rule.channelMode,
      targetChannels: rule.targetChannels,
      channelAccountOverrides: rule.channelAccountOverrides,
      legacyChannelAccountId: rule.channelAccountId,
    });

    const deliverableTargets = resolved.contactBlocked
      ? []
      : resolved.targets.filter((t) => t.available);

    if (deliverableTargets.length === 0) {
      const skipReason = resolved.contactBlocked
        ? resolved.blockReason ?? "contact_blocked"
        : resolved.targets.map((t) => `${t.channel}: ${t.skipReason ?? "unavailable"}`).join("; ") ||
          "no_connected_channels";
      await query(
        `INSERT INTO auto_message_deliveries
           (tenant_id, rule_id, deal_id, contact_id, trigger_type, idempotency_key,
            channel, status, skip_reason, scheduled_for)
         VALUES ($1, $2, $3, $4, 'retention_inactive', $5, $6, 'skipped', $7, now())
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
        [
          tenantId,
          rule.id,
          dealId,
          contactId,
          `retention:${rule.id}:${dealId}:skipped:${cycle}`,
          rule.targetChannels[0] ?? rule.channel,
          skipReason,
        ],
      );
      return 0;
    }

    const baseDate = new Date(Date.now() + extraDelayMs);
    const jitterMs = Math.floor(Math.random() * 60_000);
    const scheduledFor = adjustForQuietHours(
      baseDate,
      rule.quietHoursStart,
      rule.quietHoursEnd,
      rule.timezone,
      jitterMs,
    );
    const delayMs = Math.max(0, scheduledFor.getTime() - Date.now());

    let queued = 0;
    for (const target of deliverableTargets) {
      const idempotencyKey = `retention:${rule.id}:${dealId}:${target.channel}:${cycle}`;
      const inserted = await queryOne<{ id: string }>(
        `INSERT INTO auto_message_deliveries
           (tenant_id, rule_id, deal_id, contact_id, trigger_type, idempotency_key,
            channel, channel_account_id, recipient, status, scheduled_for)
         VALUES ($1, $2, $3, $4, 'retention_inactive', $5, $6, $7, $8, 'scheduled', $9)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [
          tenantId,
          rule.id,
          dealId,
          contactId,
          idempotencyKey,
          target.channel,
          target.channelAccountId,
          target.recipient,
          scheduledFor.toISOString(),
        ],
      );

      if (!inserted) continue;
      queued += 1;

      await queueManager.enqueue<{ tenantId: string; deliveryId: string }>({
        queue: "auto-messages",
        tenantId,
        name: "deliver-auto-message",
        data: { tenantId, deliveryId: inserted.id },
        delayMs: delayMs > 0 ? delayMs : undefined,
      });
    }

    return queued;
  }

  private async checkAccountRateLimit(
    channelAccountId: string,
  ): Promise<"ok" | "retry_later" | "daily_exceeded"> {
    const redis = getRedisClient();
    if (!redis) return "ok";

    try {
      const today = new Date().toISOString().slice(0, 10);
      const dailyKey = `automessage:daily:${channelAccountId}:${today}`;
      const currentDaily = await redis.get(dailyKey);
      if (currentDaily && Number(currentDaily) >= ACCOUNT_DAILY_LIMIT) {
        return "daily_exceeded";
      }

      const paceKey = `automessage:rl:account:${channelAccountId}`;
      const acquired = await redis.set(paceKey, "1", "PX", ACCOUNT_RATE_LIMIT_MS, "NX");
      if (acquired !== "OK") {
        return "retry_later";
      }

      const newCount = await redis.incr(dailyKey);
      if (newCount === 1) {
        await redis.expire(dailyKey, 86_400);
      }
      return "ok";
    } catch {
      return "ok";
    }
  }

  /**
   * Резервная веерная отправка при сбое первичного канала.
   * Запускается строго один раз (только для первичной доставки с is_fallback = false),
   * исключает уже использованные/успешные каналы того же запуска и уважает opt-out контакта.
   */
  private async triggerFallbackFanOut(input: {
    tenantId: string;
    failedDelivery: DeliveryRow;
    rule: StageRuleDTO;
    contactId: string | null;
    generatedText: string;
    generationSource: "template" | "ai" | "ai_fallback_template";
    aiModel: string | null;
  }): Promise<number> {
    const {
      tenantId,
      failedDelivery,
      rule,
      contactId,
      generatedText,
      generationSource,
      aiModel,
    } = input;

    if (Boolean(failedDelivery.is_fallback)) {
      return 0;
    }

    const retentionCycleMatch = /^retention:[^:]+:[^:]+:[^:]+:(\d+)$/.exec(
      failedDelivery.idempotency_key,
    );
    const retentionCycle = retentionCycleMatch ? retentionCycleMatch[1] : null;

    const existingChannelsRows =
      failedDelivery.trigger_type === "retention_inactive" && retentionCycle
        ? await query<{ channel: string }>(
            `SELECT DISTINCT channel
             FROM auto_message_deliveries
             WHERE tenant_id = $1
               AND rule_id = $2
               AND deal_id = $3
               AND status IN ('sent', 'scheduled', 'processing', 'failed')
               AND (
                 fallback_from_delivery_id = $4
                 OR idempotency_key LIKE $5
               )`,
            [
              tenantId,
              failedDelivery.rule_id,
              failedDelivery.deal_id,
              failedDelivery.id,
              `retention:${rule.id}:${failedDelivery.deal_id}:%:${retentionCycle}`,
            ],
          )
        : failedDelivery.trigger_type === "stage_change"
          ? await query<{ channel: string }>(
              `SELECT DISTINCT channel
               FROM auto_message_deliveries
               WHERE tenant_id = $1
                 AND rule_id = $2
                 AND deal_id = $3
                 AND status IN ('sent', 'scheduled', 'processing', 'failed')
                 AND (
                   fallback_from_delivery_id = $4
                   OR idempotency_key LIKE $5
                 )`,
              [
                tenantId,
                failedDelivery.rule_id,
                failedDelivery.deal_id,
                failedDelivery.id,
                `stage:${rule.id}:${failedDelivery.deal_id}:%`,
              ],
            )
          : await query<{ channel: string }>(
              `SELECT DISTINCT channel
               FROM auto_message_deliveries
               WHERE tenant_id = $1
                 AND rule_id = $2
                 AND deal_id = $3
                 AND status IN ('sent', 'scheduled', 'processing', 'failed')
                 AND fallback_from_delivery_id = $4`,
              [tenantId, failedDelivery.rule_id, failedDelivery.deal_id, failedDelivery.id],
            );

    const excludeChannels = new Set<string>([
      failedDelivery.channel.trim().toLowerCase(),
      ...existingChannelsRows.map((row) => row.channel.trim().toLowerCase()),
    ]);

    const resolved = await this.channelResolver.resolveAllAvailableChannelsForDeal({
      tenantId,
      dealId: failedDelivery.deal_id,
      excludeChannels: Array.from(excludeChannels),
      channelAccountOverrides: rule.channelAccountOverrides,
      legacyChannelAccountId: rule.channelAccountId,
    });

    if (resolved.contactBlocked) {
      return 0;
    }

    const availableTargets = resolved.targets.filter((t) => t.available);
    if (availableTargets.length === 0) {
      return 0;
    }

    let queued = 0;
    for (let idx = 0; idx < availableTargets.length; idx++) {
      const target = availableTargets[idx]!;
      const idempotencyKey =
        failedDelivery.trigger_type === "stage_change"
          ? `stage:${rule.id}:${failedDelivery.deal_id}:${target.channel}`
          : failedDelivery.trigger_type === "retention_inactive" && retentionCycle
            ? `retention:${rule.id}:${failedDelivery.deal_id}:${target.channel}:${retentionCycle}`
            : `fallback:${failedDelivery.id}:${target.channel}`;

      const inserted = await queryOne<{ id: string }>(
        `INSERT INTO auto_message_deliveries
           (tenant_id, rule_id, deal_id, contact_id, trigger_type, idempotency_key,
            channel, channel_account_id, recipient, generated_text, generation_source,
            ai_model, is_fallback, fallback_from_delivery_id, status, scheduled_for)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true, $13, 'scheduled', now())
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
         RETURNING id`,
        [
          tenantId,
          rule.id,
          failedDelivery.deal_id,
          contactId,
          failedDelivery.trigger_type,
          idempotencyKey,
          target.channel,
          target.channelAccountId,
          target.recipient,
          generatedText,
          generationSource,
          aiModel,
          failedDelivery.id,
        ],
      );

      if (!inserted) continue;
      queued += 1;

      await queueManager.enqueue<{ tenantId: string; deliveryId: string }>({
        queue: "auto-messages",
        tenantId,
        name: "deliver-auto-message",
        data: { tenantId, deliveryId: inserted.id },
        delayMs: idx > 0 ? idx * 2000 : undefined,
      });
    }

    return queued;
  }

  /**
   * Исполнение одной запланированной доставки из очереди auto-messages.
   * Гарантирует идемпотентность, проверку актуальности сделки/правила,
   * rate-limit аккаунта и не ставит AI-автопилот сделки на паузу.
   */
  async processDeliveryJob(input: {
    tenantId: string;
    deliveryId: string;
  }): Promise<{ status: AutoMessageDeliveryStatus; reason?: string; fallbackQueued?: number }> {
    const delivery = await queryOne<DeliveryRow>(
      `UPDATE auto_message_deliveries
       SET status = 'processing', updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND status = 'scheduled'
       RETURNING *`,
      [input.tenantId, input.deliveryId],
    );

    if (!delivery) {
      return { status: "skipped", reason: "already_processed_or_missing" };
    }

    const markTerminal = async (
      status: "skipped" | "cancelled" | "failed",
      reason: string,
      errorMessage?: string,
    ): Promise<{ status: AutoMessageDeliveryStatus; reason: string }> => {
      await query(
        `UPDATE auto_message_deliveries
         SET status = $3,
             skip_reason = $4,
             error_message = $5,
             updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [
          input.tenantId,
          delivery.id,
          status,
          status === "failed" ? null : reason,
          errorMessage ?? (status === "failed" ? reason : null),
        ],
      );
      return { status, reason };
    };

    // 1. Проверяем актуальность правила
    const ruleRow = await queryOne<StageRuleRow>(
      `SELECT * FROM mailing_stage_rules
       WHERE tenant_id = $1 AND id = $2 AND is_active = true AND deleted_at IS NULL`,
      [input.tenantId, delivery.rule_id],
    );
    if (!ruleRow) {
      return markTerminal("cancelled", "rule_inactive_or_deleted");
    }
    const rule = toRuleDTO(ruleRow);

    // 2. Проверяем актуальность сделки и контакта
    const dealCheck = await queryOne<{
      id: string;
      stage_id: string;
      contact_id: string | null;
      closed_at: Date | string | null;
      is_personal: boolean | null;
      suppress_deal_creation: boolean | null;
      auto_messages_opt_out?: boolean | null;
      telegram_username?: string | null;
      contact_phone?: string | null;
    }>(
      `SELECT d.id, d.stage_id, d.contact_id, d.closed_at,
              c.is_personal, c.suppress_deal_creation, c.auto_messages_opt_out,
              c.telegram_username, c.phone AS contact_phone
       FROM deals d
       LEFT JOIN contacts c
         ON c.id = d.contact_id AND c.tenant_id = d.tenant_id AND c.deleted_at IS NULL
       WHERE d.tenant_id = $1 AND d.id = $2 AND d.deleted_at IS NULL`,
      [input.tenantId, delivery.deal_id],
    );

    if (!dealCheck) {
      return markTerminal("cancelled", "deal_deleted");
    }

    if (dealCheck.auto_messages_opt_out) {
      return markTerminal("skipped", "contact_auto_messages_opt_out");
    }

    if (dealCheck.is_personal || dealCheck.suppress_deal_creation) {
      return markTerminal("skipped", "contact_personal_or_suppressed");
    }

    // 3. Для событийного правила с задержкой — сделка всё ещё должна быть на целевом этапе
    if (
      delivery.trigger_type === "stage_change" &&
      rule.stageId &&
      rule.delaySeconds > 0 &&
      dealCheck.stage_id !== rule.stageId
    ) {
      return markTerminal("cancelled", "stage_changed_before_send");
    }

    // 4. Для retention-правила — у контакта не должно появиться новой или открытой сделки
    if (delivery.trigger_type === "retention_inactive" && dealCheck.contact_id) {
      const newerDeal = await queryOne<{ id: string }>(
        `SELECT d2.id
         FROM deals d2
         JOIN stages s2 ON s2.id = d2.stage_id
         WHERE d2.tenant_id = $1
           AND d2.contact_id = $2
           AND d2.id <> $3
           AND d2.deleted_at IS NULL
           AND (
             ($4::timestamptz IS NOT NULL AND d2.created_at > $4::timestamptz)
             OR (s2.is_won = false AND s2.is_lost = false)
           )
         LIMIT 1`,
        [
          input.tenantId,
          dealCheck.contact_id,
          dealCheck.id,
          dealCheck.closed_at ? toIso(dealCheck.closed_at) : null,
        ],
      );
      if (newerDeal) {
        return markTerminal("cancelled", "new_deal_exists");
      }
    }

    // 5. Rate-limit по аккаунту канала в Redis
    if (delivery.channel_account_id) {
      const rl = await this.checkAccountRateLimit(delivery.channel_account_id);
      if (rl === "daily_exceeded") {
        return markTerminal("skipped", "daily_rate_limit_exceeded");
      }
      if (rl === "retry_later") {
        await query(
          `UPDATE auto_message_deliveries
           SET status = 'scheduled', updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [input.tenantId, delivery.id],
        );
        await queueManager.enqueue<{ tenantId: string; deliveryId: string }>({
          queue: "auto-messages",
          tenantId: input.tenantId,
          name: "deliver-auto-message",
          data: { tenantId: input.tenantId, deliveryId: delivery.id },
          delayMs: ACCOUNT_RATE_LIMIT_MS + 1000,
        });
        return { status: "scheduled", reason: "rate_limited_requeued" };
      }
    }

    // 6. Проверяем транспорт канала
    const sender = resolveOutboundSender(delivery.channel);
    if (!sender) {
      const reason = `Канал ${delivery.channel} не отправляет сообщения: подключение не активно`;
      await markTerminal("failed", reason);
      let fallbackQueued = 0;
      try {
        fallbackQueued = await this.triggerFallbackFanOut({
          tenantId: input.tenantId,
          failedDelivery: delivery,
          rule,
          contactId: dealCheck.contact_id,
          generatedText: delivery.generated_text || "",
          generationSource: delivery.generation_source ?? "template",
          aiModel: delivery.ai_model ?? null,
        });
      } catch {
        // Ошибка постановки fallback не должна скрывать статус первичной доставки
      }
      return { status: "failed", reason, fallbackQueued };
    }

    if (!delivery.channel_account_id || !delivery.recipient) {
      return markTerminal("skipped", "missing_channel_account_or_recipient");
    }

    // 7. Генерация текста (сначала переиспользуем предзаполненный текст fallback-доставки,
    //    затем соседнюю доставку той же пары rule+deal, иначе вызываем генератор)
    let generatedText = "";
    let generationSource: "template" | "ai" | "ai_fallback_template" = "template";
    let aiModel: string | null = null;

    if (delivery.generated_text && delivery.generated_text.trim().length > 0) {
      const normalizedChannel = normalizeChannelType(delivery.channel);
      const refined = await this.refiner.refineMessage({
        originalMessage: delivery.generated_text,
        channelLimit: getChannelLimit(normalizedChannel),
        channelType: normalizedChannel,
        tenantId: input.tenantId,
      });
      generatedText = refined.refinedMessage;
      generationSource = delivery.generation_source ?? "template";
      aiModel = delivery.ai_model ?? null;
    } else {
      const sibling = await queryOne<{
        generated_text: string;
        generation_source: "template" | "ai" | "ai_fallback_template";
        ai_model: string | null;
      }>(
        `SELECT generated_text, generation_source, ai_model
         FROM auto_message_deliveries
         WHERE tenant_id = $1
           AND rule_id = $2
           AND deal_id = $3
           AND id <> $4
           AND generated_text <> ''
           AND created_at > now() - INTERVAL '1 hour'
         ORDER BY created_at DESC
         LIMIT 1`,
        [input.tenantId, delivery.rule_id, delivery.deal_id, delivery.id],
      );

      if (sibling && sibling.generated_text.trim().length > 0) {
        const normalizedChannel = normalizeChannelType(delivery.channel);
        const refined = await this.refiner.refineMessage({
          originalMessage: sibling.generated_text,
          channelLimit: getChannelLimit(normalizedChannel),
          channelType: normalizedChannel,
          tenantId: input.tenantId,
        });
        generatedText = refined.refinedMessage;
        generationSource = sibling.generation_source;
        aiModel = sibling.ai_model;
      } else {
        const context = await this.contextService.buildContext(
          input.tenantId,
          delivery.deal_id,
          rule.contextDepth,
        );
        if (!context) {
          return markTerminal("cancelled", "deal_deleted");
        }

        try {
          const result = await this.generator.generate({
            tenantId: input.tenantId,
            rule: {
              id: rule.id,
              name: rule.name,
              triggerType: rule.triggerType,
              generationMode: rule.generationMode,
              templateText: rule.templateText,
              aiPromptFormat: rule.aiPromptFormat,
              externalLinkUrl: rule.externalLinkUrl,
              externalLinkLabel: rule.externalLinkLabel,
              languageMode: rule.languageMode,
            },
            context,
            channelType: delivery.channel,
            dryRun: false,
          });
          generatedText = result.text;
          generationSource = result.source;
          aiModel = result.model;
        } catch (err) {
          const message =
            err instanceof AutoMessageGenerationError
              ? `${err.code}: ${err.message}`
              : err instanceof Error
                ? err.message
                : "Ошибка генерации текста";
          return markTerminal("failed", message, message);
        }
      }
    }

    if (!generatedText.trim()) {
      return markTerminal("failed", "Пустой текст сообщения после генерации");
    }

    // 8. Сохраняем сообщение в таймлайн сделки (НЕ трогаем deals.ai_paused_until!)
    const msgRow = await queryOne<{ id: string }>(
      `INSERT INTO deal_messages
         (tenant_id, deal_id, channel_account_id, source, direction, sender_name,
          content, channel, delivery_status, attachment, attachment_type, metadata)
       VALUES ($1, $2, $3, 'manager', 'outbound', $4, $5, $6, 'pending', $7, $8, $9::jsonb)
       RETURNING id`,
      [
        input.tenantId,
        delivery.deal_id,
        delivery.channel_account_id,
        `Авто сообщение: ${rule.name}`,
        generatedText,
        delivery.channel,
        rule.mediaUrl,
        rule.mediaType,
        JSON.stringify({
          auto_message_rule_id: rule.id,
          auto_message_delivery_id: delivery.id,
          generation_source: generationSource,
          trigger_type: delivery.trigger_type,
        }),
      ],
    );

    const dealMessageId = msgRow?.id ?? null;

    // 9. Фактическая отправка в транспорт канала
    try {
      const sendResult = await sender({
        tenantId: input.tenantId,
        channelAccountId: delivery.channel_account_id,
        recipient: delivery.recipient,
        text: generatedText,
        username: dealCheck.telegram_username ?? undefined,
        phone: dealCheck.contact_phone ?? undefined,
        attachment: rule.mediaUrl ?? undefined,
        attachmentType: rule.mediaType ?? undefined,
        dealId: delivery.deal_id,
      });

      if (sendResult.ok) {
        if (dealMessageId) {
          await query(
            `UPDATE deal_messages
             SET delivery_status = 'sent',
                 delivery_error = NULL,
                 metadata = CASE
                   WHEN $3::text IS NOT NULL
                     THEN jsonb_set(COALESCE(metadata, '{}'::jsonb), '{external_message_id}', to_jsonb($3::text), true)
                   ELSE metadata
                 END
             WHERE tenant_id = $1 AND id = $2`,
            [input.tenantId, dealMessageId, sendResult.externalMessageId ?? null],
          );
        }

        await query(
          `UPDATE auto_message_deliveries
           SET status = 'sent',
               deal_message_id = $3,
               generated_text = $4,
               generation_source = $5,
               ai_model = $6,
               sent_at = now(),
               error_message = NULL,
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [
            input.tenantId,
            delivery.id,
            dealMessageId,
            generatedText,
            generationSource,
            aiModel,
          ],
        );

        return { status: "sent" };
      }

      if (dealMessageId) {
        await query(
          `UPDATE deal_messages
           SET delivery_status = 'failed', delivery_error = $3
           WHERE tenant_id = $1 AND id = $2`,
          [input.tenantId, dealMessageId, sendResult.reason],
        );
      }

      await query(
        `UPDATE auto_message_deliveries
         SET status = 'failed',
             deal_message_id = $3,
             generated_text = $4,
             generation_source = $5,
             ai_model = $6,
             error_message = $7,
             updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [
          input.tenantId,
          delivery.id,
          dealMessageId,
          generatedText,
          generationSource,
          aiModel,
          sendResult.reason,
        ],
      );

      let fallbackQueued = 0;
      try {
        fallbackQueued = await this.triggerFallbackFanOut({
          tenantId: input.tenantId,
          failedDelivery: delivery,
          rule,
          contactId: dealCheck.contact_id,
          generatedText,
          generationSource,
          aiModel,
        });
      } catch {
        // Ошибка постановки fallback не должна скрывать статус первичной доставки
      }

      return { status: "failed", reason: sendResult.reason, fallbackQueued };
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Неизвестная ошибка транспорта канала";
      if (dealMessageId) {
        await query(
          `UPDATE deal_messages
           SET delivery_status = 'failed', delivery_error = $3
           WHERE tenant_id = $1 AND id = $2`,
          [input.tenantId, dealMessageId, reason],
        );
      }

      await query(
        `UPDATE auto_message_deliveries
         SET status = 'failed',
             deal_message_id = $3,
             generated_text = $4,
             generation_source = $5,
             ai_model = $6,
             error_message = $7,
             updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [
          input.tenantId,
          delivery.id,
          dealMessageId,
          generatedText,
          generationSource,
          aiModel,
          reason,
        ],
      );

      let fallbackQueued = 0;
      try {
        fallbackQueued = await this.triggerFallbackFanOut({
          tenantId: input.tenantId,
          failedDelivery: delivery,
          rule,
          contactId: dealCheck.contact_id,
          generatedText,
          generationSource,
          aiModel,
        });
      } catch {
        // Ошибка постановки fallback не должна скрывать статус первичной доставки
      }

      return { status: "failed", reason, fallbackQueued };
    }
  }
}
