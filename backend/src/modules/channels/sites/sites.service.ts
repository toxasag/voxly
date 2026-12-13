import crypto from "node:crypto";
import { query, queryOne, withTenant, runWithPlatformScope, type SqlParam } from "../../../db/client.js";
import { NotFoundError, ValidationError, AppError } from "../../../plugins/errorHandler.js";
import { quotaService } from "../../quotas/quota.service.js";
import { normalizePhoneToE164 } from "../../crm/contacts/dedupe.service.js";
import { leadNotificationQueue, isFirstContactStage } from "../../crm/leads/lead-notification.queue.js";
import { isPlaceholderName } from "../../crm/identity-resolution.js";
import { chatEventBus } from "../../crm/chat/chat-events.js";
import { notifyDealStageChanged } from "../../crm/deals/deals.service.js";
import { notificationQueue } from "../../notifications/notification.queue.js";
import { conversionDispatcher } from "../../analytics/conversion-dispatcher.service.js";
import { CrmEnrichmentService } from "../../crm/enrichment.service.js";
import type { ContactRow } from "../../crm/contacts/contacts.types.js";
import type { DealRow } from "../../crm/deals/deals.types.js";
import type {
  CreateSitePayload,
  SiteIntegrationDTO,
  SiteIntegrationRow,
  UpdateSitePayload,
} from "./sites.types.js";

const DEFAULT_API_BASE = process.env.API_BASE_URL || "https://api.getvoxly.ru";

const REAL_LEAD_PAYLOAD_KEYS = [
  "Phone", "phone", "tel", "telephone", "Телефон", "телефон", "Номер", "client_phone",
  "Email", "email", "E-mail", "e-mail", "mail", "Почта", "почта",
  "Name", "name", "FIO", "fio", "first_name", "ФИО", "Имя", "имя", "client_name",
  "COMMENT", "comment", "comments", "message", "msg", "Комментарий", "комментарий", "Сообщение",
  "lead_stage", "leadStage",
];

export interface SiteWebhookRequestMeta {
  clientIp?: string;
  userAgent?: string;
  referer?: string;
}

const SITE_UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
] as const;

const SITE_CLICK_KEYS = [
  "yclid",
  "gclid",
  "fbclid",
  "vkclid",
  "ttclid",
  "msclkid",
  "gbraid",
  "wbraid",
  "openstat",
  "_openstat",
] as const;

function extractSiteUrlAttribution(urlStr?: string | null): {
  utmTags: Record<string, string>;
  clickIds: Record<string, string>;
} {
  const utmTags: Record<string, string> = {};
  const clickIds: Record<string, string> = {};
  if (!urlStr || typeof urlStr !== "string") return { utmTags, clickIds };

  try {
    const normalized = /^https?:\/\//i.test(urlStr) ? urlStr : `https://${urlStr}`;
    const url = new URL(normalized);
    const paramsList: URLSearchParams[] = [url.searchParams];
    if (url.hash && url.hash.includes("?")) {
      paramsList.push(new URLSearchParams(url.hash.substring(url.hash.indexOf("?"))));
    }

    for (const sp of paramsList) {
      for (const key of SITE_UTM_KEYS) {
        if (!utmTags[key]) {
          const val = sp.get(key) || sp.get(key.toUpperCase());
          if (val && val.trim()) utmTags[key] = val.trim();
        }
      }
      for (const key of SITE_CLICK_KEYS) {
        const targetKey = key === "_openstat" ? "openstat" : key;
        if (!clickIds[targetKey]) {
          const val = sp.get(key) || sp.get(key.toUpperCase());
          if (val && val.trim()) clickIds[targetKey] = val.trim();
        }
      }
    }
  } catch {
    // ignore malformed URL
  }

  return { utmTags, clickIds };
}

function parseSiteUserAgent(ua: string): {
  os: string;
  browser: string;
  deviceType: "desktop" | "mobile" | "tablet";
} {
  let os = "Неизвестно";
  if (/windows/i.test(ua)) os = "Windows";
  else if (/android/i.test(ua)) os = "Android";
  else if (/iphone|ipad|ipod/i.test(ua)) os = "iOS";
  else if (/mac os x|macintosh/i.test(ua)) os = "macOS";
  else if (/linux/i.test(ua)) os = "Linux";

  let browser = "Неизвестно";
  if (/yabrowser/i.test(ua)) browser = "Яндекс Браузер";
  else if (/edg\//i.test(ua)) browser = "Edge";
  else if (/opr\/|opera/i.test(ua)) browser = "Opera";
  else if (/chrome|crios/i.test(ua)) browser = "Chrome";
  else if (/firefox|fxios/i.test(ua)) browser = "Firefox";
  else if (/safari/i.test(ua)) browser = "Safari";

  let deviceType: "desktop" | "mobile" | "tablet" = "desktop";
  if (/mobile|iphone|ipod|android.*mobile/i.test(ua)) deviceType = "mobile";
  else if (/ipad|tablet|android(?!.*mobile)/i.test(ua)) deviceType = "tablet";

  return { os, browser, deviceType };
}

export interface ParsedWebhookCookies {
  ymClientId: string;
  gaClientId: string;
  yandexuid: string;
  fbId: string;
  tmrLvid: string;
  visitorId: string;
  utmTags: Record<string, string>;
  clickIds: Record<string, string>;
}

function safeDecodeCookieValue(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function normalizeGaClientId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const match = trimmed.match(/^GA\d+\.\d+\.(.+)$/i);
  return (match?.[1] || trimmed).trim();
}

function extractGclCookieClickId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const parts = trimmed.split(".");
  if (parts.length >= 3 && parts[0]?.toUpperCase() === "GCL") {
    return parts.slice(2).join(".").trim();
  }
  return "";
}

function isSameSiteHost(urlA?: string | null, urlB?: string | null): boolean {
  if (!urlA || !urlB) return false;
  try {
    const a = new URL(/^https?:\/\//i.test(urlA) ? urlA : `https://${urlA}`);
    const b = new URL(/^https?:\/\//i.test(urlB) ? urlB : `https://${urlB}`);
    return (
      a.hostname.replace(/^www\./i, "").toLowerCase() ===
      b.hostname.replace(/^www\./i, "").toLowerCase()
    );
  } catch {
    return false;
  }
}

/**
 * Разбирает строку cookie (например, поле `COOKIES` из вебхука Tilda) и извлекает
 * идентификаторы счётчиков, visitor_id виджета GetVoxly, а также UTM/ClickID.
 */
export function parseWebhookCookies(rawCookieStr?: string | null): ParsedWebhookCookies {
  const result: ParsedWebhookCookies = {
    ymClientId: "",
    gaClientId: "",
    yandexuid: "",
    fbId: "",
    tmrLvid: "",
    visitorId: "",
    utmTags: {},
    clickIds: {},
  };
  if (!rawCookieStr || typeof rawCookieStr !== "string") return result;

  let fbp = "";
  let fbc = "";
  let gclAwId = "";
  let gclGbId = "";

  for (const part of rawCookieStr.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;

    const name = trimmed.slice(0, eqIdx).trim();
    const val = safeDecodeCookieValue(trimmed.slice(eqIdx + 1).trim());
    if (!val) continue;

    if (name === "_ym_uid" && !result.ymClientId) {
      result.ymClientId = val;
    } else if (name === "_ga" && !result.gaClientId) {
      result.gaClientId = normalizeGaClientId(val);
    } else if (name === "yandexuid" && !result.yandexuid) {
      result.yandexuid = val;
    } else if (name === "_fbp" && !fbp) {
      fbp = val;
    } else if (name === "_fbc" && !fbc) {
      fbc = val;
    } else if (name === "_gcl_aw" && !gclAwId) {
      gclAwId = extractGclCookieClickId(val);
    } else if (name === "_gcl_gb" && !gclGbId) {
      gclGbId = extractGclCookieClickId(val);
    } else if (name === "tmr_lvid" && !result.tmrLvid) {
      result.tmrLvid = val;
    } else if (
      (name.startsWith("getvoxly_vid_") || name === "getvoxly_visitor_id") &&
      !result.visitorId
    ) {
      result.visitorId = val;
    } else if (name === "getvoxly_utm") {
      try {
        const parsed = JSON.parse(val) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof v === "string" && v.trim() && !result.utmTags[k]) {
              result.utmTags[k] = v.trim();
            }
          }
        }
      } catch {
        // ignore invalid JSON cookie
      }
    } else if (name === "getvoxly_clicks") {
      try {
        const parsed = JSON.parse(val) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof v === "string" && v.trim()) {
              const normKey = k === "_openstat" ? "openstat" : k;
              if (!result.clickIds[normKey]) result.clickIds[normKey] = v.trim();
            }
          }
        }
      } catch {
        // ignore invalid JSON cookie
      }
    } else if (name === "TILDAUTM") {
      for (const seg of val.split("|||")) {
        const segIdx = seg.indexOf("=");
        if (segIdx <= 0) continue;
        const k = seg.slice(0, segIdx).trim();
        const v = safeDecodeCookieValue(seg.slice(segIdx + 1).trim());
        if (!v) continue;
        const lower = k.toLowerCase();
        if ((SITE_UTM_KEYS as readonly string[]).includes(lower) && !result.utmTags[lower]) {
          result.utmTags[lower] = v;
        } else if ((SITE_CLICK_KEYS as readonly string[]).includes(lower)) {
          const normKey = lower === "_openstat" ? "openstat" : lower;
          if (!result.clickIds[normKey]) result.clickIds[normKey] = v;
        }
      }
    }
  }

  if (gclAwId && !result.clickIds.gclid) {
    result.clickIds.gclid = gclAwId;
  }
  if (gclGbId && !result.clickIds.gbraid) {
    result.clickIds.gbraid = gclGbId;
  }

  result.fbId = fbp || fbc;
  return result;
}

function nonEmptyString(val: unknown): string {
  return typeof val === "string" ? val.trim() : typeof val === "number" ? String(val) : "";
}

/**
 * Определяет чистый handshake-пинг (например, проверку Tilda `test=test`),
 * но никогда не проглатывает реальную заявку с контактными или заявочными полями.
 */
export function isSiteWebhookHandshake(rawPayload: Record<string, unknown>): boolean {
  const hasRealLeadField = REAL_LEAD_PAYLOAD_KEYS.some((key) => nonEmptyString(rawPayload[key]).length > 0);
  if (hasRealLeadField) {
    return false;
  }

  return (
    rawPayload.test === "test" ||
    rawPayload.test === "1" ||
    rawPayload.test === 1 ||
    rawPayload.test === true ||
    (typeof rawPayload.test === "string" &&
      rawPayload.test.trim().length > 0 &&
      Object.keys(rawPayload).length <= 2)
  );
}

export function normalizeLeadStage(rawPayload: Record<string, unknown> | null | undefined): "abandoned" | "submitted" | null {
  if (!rawPayload) return null;
  const raw = nonEmptyString(rawPayload.lead_stage ?? rawPayload.leadStage).toLowerCase();
  if (raw === "abandoned") return "abandoned";
  if (raw === "submitted") return "submitted";
  return null;
}

export function extractIdempotencyKey(rawPayload: Record<string, unknown> | null | undefined): string | null {
  if (!rawPayload) return null;
  const candidates = [
    rawPayload.idempotency_key,
    rawPayload.idempotencyKey,
    rawPayload.lead_session_id,
    rawPayload.leadSessionId,
    rawPayload.lead_id,
    rawPayload.leadId,
  ];
  for (const cand of candidates) {
    const clean = nonEmptyString(cand);
    if (clean.length > 0) {
      return clean.slice(0, 128);
    }
  }
  return null;
}

export function buildCleanDealTitle(
  siteName: string,
  rawFormName: string,
  leadStage: "abandoned" | "submitted" | null,
): string {
  const cleanFormName =
    leadStage === "submitted"
      ? rawFormName.replace(/\s*\(незавершённая заявка\)\s*/gi, "").trim()
      : rawFormName.trim();
  return cleanFormName ? `Заявка с сайта (${siteName}): ${cleanFormName}` : `Заявка с сайта: ${siteName}`;
}

export class SitesService {
  private toDTO(row: SiteIntegrationRow, apiBase: string = DEFAULT_API_BASE): SiteIntegrationDTO {
    const base = apiBase.replace(/\/+$/, "");
    return {
      id: row.id,
      tenant_id: row.tenant_id,
      name: row.name,
      site_url: row.site_url,
      webhook_token: row.webhook_token,
      webhook_url: `${base}/api/v1/webhooks/sites/${row.webhook_token}`,
      target_pipeline_id: row.target_pipeline_id,
      target_stage_id: row.target_stage_id,
      target_pipeline_name: row.target_pipeline_name ?? null,
      target_stage_name: row.target_stage_name ?? null,
      field_mapping: row.field_mapping ?? {},
      is_active: Boolean(row.is_active),
      leads_count: Number(row.leads_count ?? 0),
      last_lead_at: row.last_lead_at ? new Date(row.last_lead_at).toISOString() : null,
      created_at: new Date(row.created_at).toISOString(),
      updated_at: new Date(row.updated_at).toISOString(),
    };
  }

  async listSites(tenantId: string, apiBase?: string): Promise<SiteIntegrationDTO[]> {
    const rows = await query<SiteIntegrationRow>(
      `SELECT s.*,
              p.name AS target_pipeline_name,
              st.name AS target_stage_name
       FROM site_integrations s
       LEFT JOIN pipelines p ON p.id = s.target_pipeline_id AND p.tenant_id = s.tenant_id
       LEFT JOIN stages st ON st.id = s.target_stage_id AND st.pipeline_id = p.id
       WHERE s.tenant_id = $1
       ORDER BY s.created_at DESC`,
      [tenantId],
    );

    return rows.map((r) => this.toDTO(r, apiBase));
  }

  async getSite(tenantId: string, id: string, apiBase?: string): Promise<SiteIntegrationDTO> {
    const row = await queryOne<SiteIntegrationRow>(
      `SELECT s.*,
              p.name AS target_pipeline_name,
              st.name AS target_stage_name
       FROM site_integrations s
       LEFT JOIN pipelines p ON p.id = s.target_pipeline_id AND p.tenant_id = s.tenant_id
       LEFT JOIN stages st ON st.id = s.target_stage_id AND st.pipeline_id = p.id
       WHERE s.tenant_id = $1 AND s.id = $2`,
      [tenantId, id],
    );

    if (!row) {
      throw new NotFoundError("Интеграция сайта не найдена");
    }

    return this.toDTO(row, apiBase);
  }

  async createSite(
    tenantId: string,
    payload: CreateSitePayload,
    apiBase?: string,
  ): Promise<SiteIntegrationDTO> {
    await quotaService.assertQuota(tenantId, "site_integrations", "сайтов");

    const token = crypto.randomBytes(24).toString("hex");

    let targetPipelineId = payload.target_pipeline_id || null;
    let targetStageId = payload.target_stage_id || null;

    if (targetPipelineId) {
      const p = await queryOne<{ id: string }>(
        `SELECT id FROM pipelines WHERE tenant_id = $1 AND id = $2`,
        [tenantId, targetPipelineId],
      );
      if (!p) {
        throw new ValidationError("Указанная воронка не найдена");
      }
    }

    if (targetPipelineId && targetStageId) {
      const s = await queryOne<{ id: string }>(
        `SELECT id FROM stages WHERE pipeline_id = $1 AND id = $2`,
        [targetPipelineId, targetStageId],
      );
      if (!s) {
        throw new ValidationError("Указанный этап не принадлежит воронке");
      }
    }

    const row = await queryOne<SiteIntegrationRow>(
      `INSERT INTO site_integrations
         (tenant_id, name, site_url, webhook_token, target_pipeline_id, target_stage_id, field_mapping, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       RETURNING *`,
      [
        tenantId,
        payload.name.trim(),
        payload.site_url?.trim() || null,
        token,
        targetPipelineId,
        targetStageId,
        JSON.stringify(payload.field_mapping || {}),
        payload.is_active ?? true,
      ],
    );

    if (!row) {
      throw new AppError(500, "SITE_CREATE_FAILED", "Не удалось создать интеграцию сайта");
    }

    return this.toDTO(row, apiBase);
  }

  async updateSite(
    tenantId: string,
    id: string,
    payload: UpdateSitePayload,
    apiBase?: string,
  ): Promise<SiteIntegrationDTO> {
    const existing = await queryOne<SiteIntegrationRow>(
      `SELECT * FROM site_integrations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, id],
    );

    if (!existing) {
      throw new NotFoundError("Интеграция сайта не найдена");
    }

    let targetPipelineId =
      payload.target_pipeline_id !== undefined
        ? payload.target_pipeline_id || null
        : existing.target_pipeline_id;
    let targetStageId =
      payload.target_stage_id !== undefined
        ? payload.target_stage_id || null
        : existing.target_stage_id;

    if (targetPipelineId) {
      const p = await queryOne<{ id: string }>(
        `SELECT id FROM pipelines WHERE tenant_id = $1 AND id = $2`,
        [tenantId, targetPipelineId],
      );
      if (!p) {
        throw new ValidationError("Указанная воронка не найдена");
      }
    }

    if (targetPipelineId && targetStageId) {
      const s = await queryOne<{ id: string }>(
        `SELECT id FROM stages WHERE pipeline_id = $1 AND id = $2`,
        [targetPipelineId, targetStageId],
      );
      if (!s) {
        throw new ValidationError("Указанный этап не принадлежит воронке");
      }
    }

    const updated = await queryOne<SiteIntegrationRow>(
      `UPDATE site_integrations
       SET name = COALESCE($3, name),
           site_url = CASE WHEN $4::text IS NOT NULL THEN NULLIF($4, '') ELSE site_url END,
           target_pipeline_id = $5,
           target_stage_id = $6,
           field_mapping = CASE WHEN $7::text IS NOT NULL THEN $7::jsonb ELSE field_mapping END,
           is_active = COALESCE($8, is_active),
           updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING *`,
      [
        tenantId,
        id,
        payload.name?.trim() ?? null,
        payload.site_url !== undefined ? payload.site_url.trim() : null,
        targetPipelineId,
        targetStageId,
        payload.field_mapping ? JSON.stringify(payload.field_mapping) : null,
        payload.is_active ?? null,
      ],
    );

    if (!updated) {
      throw new NotFoundError("Интеграция сайта не найдена");
    }

    return this.toDTO(updated, apiBase);
  }

  async deleteSite(tenantId: string, id: string): Promise<void> {
    const deleted = await queryOne<{ id: string }>(
      `DELETE FROM site_integrations WHERE tenant_id = $1 AND id = $2 RETURNING id`,
      [tenantId, id],
    );

    if (!deleted) {
      throw new NotFoundError("Интеграция сайта не найдена");
    }
  }

  async regenerateToken(tenantId: string, id: string, apiBase?: string): Promise<SiteIntegrationDTO> {
    const newToken = crypto.randomBytes(24).toString("hex");

    const updated = await queryOne<SiteIntegrationRow>(
      `UPDATE site_integrations
       SET webhook_token = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2
       RETURNING *`,
      [tenantId, id, newToken],
    );

    if (!updated) {
      throw new NotFoundError("Интеграция сайта не найдена");
    }

    return this.toDTO(updated, apiBase);
  }

  /**
   * Обработка входящего вебхука с внешнего сайта (Tilda, WordPress, Webflow, HTML-формы).
   * Поддерживает:
   * 1. Tilda handshake (test=test) без создания лишних сделок
   * 2. Извлечение стандартных и кастомных полей
   * 3. Дедупликацию контакта по номеру телефона (E.164) и Email
   * 4. Создание сделки на этапе «Новый лид» с источником «Сайт: <Название сайта>»
   * 5. Фиксацию события в сквозном таймлайне активности клиента
   * 6. Оповещения (Telegram/Push) и отправку конверсий
   */
  async processWebhook(
    token: string,
    rawPayload: Record<string, unknown>,
    requestMeta?: SiteWebhookRequestMeta,
  ): Promise<{ status: "ok"; message?: string; deal_id?: string; contact_id?: string; is_test?: boolean; deduplicated?: boolean }> {
    // 1. Проверка существования и активности сайта по токену (в platform scope до RLS-транзакции)
    const site = await runWithPlatformScope(() =>
      queryOne<SiteIntegrationRow>(
        `SELECT * FROM site_integrations WHERE webhook_token = $1 AND is_active = true`,
        [token],
      ),
    );

    // Проверка тестового пинга (Tilda Handshake / Webhook Verification) без проглатывания реальных заявок
    if (isSiteWebhookHandshake(rawPayload)) {
      if (!site) {
        throw new NotFoundError("Интеграция сайта не найдена или отключена");
      }
      return { status: "ok", message: "Handshake successful", is_test: true };
    }

    if (!site) {
      throw new NotFoundError("Интеграция сайта не найдена или отключена");
    }

    const leadStage = normalizeLeadStage(rawPayload);
    const idempotencyKey = extractIdempotencyKey(rawPayload);
    const leadSessionId = nonEmptyString(rawPayload.lead_session_id ?? rawPayload.leadSessionId) || null;
    const cookieData = parseWebhookCookies(nonEmptyString(rawPayload.COOKIES ?? rawPayload.cookies));
    const rawVisitorId = nonEmptyString(rawPayload.visitor_id ?? rawPayload.visitorId) || cookieData.visitorId || null;

    // 2. Выполнение логики в RLS-контексте владельца сайта
    const txOutcome = await withTenant(site.tenant_id, async (tx) => {
      // Поиск пользователя арендатора для created_by (владелец либо первый активный сотрудник)
      const fallbackUser = await tx.queryOne<{ id: string }>(
        `SELECT id FROM users
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY (role = 'owner') DESC, created_at ASC
         LIMIT 1`,
        [site.tenant_id],
      );

      if (!fallbackUser) {
        throw new AppError(500, "TENANT_USER_NOT_FOUND", "В организации нет активных пользователей для создания сделки");
      }
      const systemUserId = fallbackUser.id;

      // Поддержка кастомного маппинга полей
      const mapping = site.field_mapping || {};
      const mapField = (canonical: string): unknown => {
        const mappedKey = mapping[canonical];
        return mappedKey && rawPayload[mappedKey] !== undefined ? rawPayload[mappedKey] : undefined;
      };

      // Извлечение имени
      const rawName = (mapField("name") ||
        rawPayload.Name ||
        rawPayload.name ||
        rawPayload.FIO ||
        rawPayload.fio ||
        rawPayload.first_name ||
        rawPayload["ФИО"] ||
        rawPayload["Имя"] ||
        rawPayload["имя"] ||
        rawPayload.client_name ||
        "") as string;

      // Извлечение телефона
      const rawPhone = (mapField("phone") ||
        rawPayload.Phone ||
        rawPayload.phone ||
        rawPayload.tel ||
        rawPayload.telephone ||
        rawPayload["Телефон"] ||
        rawPayload["телефон"] ||
        rawPayload["Номер"] ||
        rawPayload.client_phone ||
        "") as string;

      // Извлечение email
      const rawEmail = (mapField("email") ||
        rawPayload.Email ||
        rawPayload.email ||
        rawPayload["E-mail"] ||
        rawPayload["e-mail"] ||
        rawPayload.mail ||
        rawPayload["Почта"] ||
        rawPayload["почта"] ||
        "") as string;

      // Извлечение комментария / сообщения
      const rawComment = (mapField("comment") ||
        rawPayload.COMMENT ||
        rawPayload.comment ||
        rawPayload.comments ||
        rawPayload.message ||
        rawPayload.msg ||
        rawPayload["Комментарий"] ||
        rawPayload["комментарий"] ||
        rawPayload["Сообщение"] ||
        "") as string;

      // Извлечение названия формы
      const rawFormName = (rawPayload.formname ||
        rawPayload.form_name ||
        rawPayload.formid ||
        rawPayload.form_id ||
        rawPayload["Форма"] ||
        rawPayload["форма"] ||
        "") as string;

      // Извлечение URL страницы, точки входа и реферера (для Tilda same-domain Referer — это URL страницы формы)
      const explicitPageUrl = nonEmptyString(
        rawPayload.page_url ?? rawPayload.pageUrl ?? rawPayload.url ?? rawPayload.landing_page_url,
      );
      const landingPageUrl = nonEmptyString(rawPayload.landing_page_url ?? rawPayload.landingPageUrl);
      const payloadReferrer = nonEmptyString(rawPayload.referrer ?? rawPayload.referer);
      const httpReferer = nonEmptyString(requestMeta?.referer);
      const sameSiteHttpReferer = Boolean(
        !explicitPageUrl && httpReferer && site.site_url && isSameSiteHost(httpReferer, site.site_url),
      );

      let pageUrl = sameSiteHttpReferer ? httpReferer : explicitPageUrl || site.site_url || "";
      const rawReferrer = sameSiteHttpReferer
        ? (payloadReferrer && !isSameSiteHost(payloadReferrer, site.site_url) ? payloadReferrer : "")
        : payloadReferrer || httpReferer;
      let referrer = rawReferrer && rawReferrer !== pageUrl ? rawReferrer : "";

      // Извлечение UTM-меток и ClickID (COOKIES -> landing_page_url -> page_url -> плоские поля payload)
      const fromLanding = extractSiteUrlAttribution(landingPageUrl);
      const fromPage = extractSiteUrlAttribution(pageUrl);

      const utmTags: Record<string, string> = {
        ...cookieData.utmTags,
        ...fromLanding.utmTags,
        ...fromPage.utmTags,
      };
      const payloadUtmPairs: Array<[string, unknown]> = [
        ["utm_source", rawPayload.utm_source ?? rawPayload.utmSource],
        ["utm_medium", rawPayload.utm_medium ?? rawPayload.utmMedium],
        ["utm_campaign", rawPayload.utm_campaign ?? rawPayload.utmCampaign],
        ["utm_content", rawPayload.utm_content ?? rawPayload.utmContent],
        ["utm_term", rawPayload.utm_term ?? rawPayload.utmTerm],
        ["utm_id", rawPayload.utm_id ?? rawPayload.utmId],
      ];
      for (const [key, rawVal] of payloadUtmPairs) {
        const val = nonEmptyString(rawVal);
        if (val) utmTags[key] = val;
      }

      const clickIds: Record<string, string> = {
        ...cookieData.clickIds,
        ...fromLanding.clickIds,
        ...fromPage.clickIds,
      };
      for (const key of SITE_CLICK_KEYS) {
        const val = nonEmptyString(rawPayload[key]);
        if (val) {
          clickIds[key === "_openstat" ? "openstat" : key] = val;
        }
      }

      // Извлечение идентификаторов счетчиков аналитики (payload -> COOKIES)
      const ymClientId =
        nonEmptyString(
          rawPayload.ym_client_id ?? rawPayload.ymClientId ?? rawPayload._ym_uid ?? rawPayload.yandex_client_id,
        ) || cookieData.ymClientId;
      const rawGaId = nonEmptyString(
        rawPayload.ga_client_id ?? rawPayload.gaClientId ?? rawPayload._ga ?? rawPayload.google_client_id,
      );
      const gaClientId = (rawGaId ? normalizeGaClientId(rawGaId) : "") || cookieData.gaClientId;
      const yandexuid = nonEmptyString(rawPayload.yandexuid ?? rawPayload.yandex_uid) || cookieData.yandexuid;
      const fbId = nonEmptyString(rawPayload.fb_id ?? rawPayload._fbp ?? rawPayload._fbc) || cookieData.fbId;
      const tmrLvid = nonEmptyString(rawPayload.tmr_lvid) || cookieData.tmrLvid;

      // Обогащение гео, экрана, визитов и рекламных меток из последнего визита виджета (через tx.query, не меняя порядок tx.queryOne)
      let widgetGeo: Record<string, unknown> | null = null;
      let widgetScreen = "";
      let widgetVisitCount: number | undefined;
      const visitorCandidates = [
        rawVisitorId,
        ymClientId ? `ym_${ymClientId}` : null,
        ymClientId || null,
      ].filter((v): v is string => Boolean(v));

      if (visitorCandidates.length > 0) {
        try {
          const visitRows = await tx.query<{ metadata: Record<string, unknown> | null }>(
            `SELECT metadata FROM widget_analytics_events
             WHERE tenant_id = $1 AND event_type = 'VISIT' AND visitor_id = ANY($2::text[])
             ORDER BY created_at DESC
             LIMIT 1`,
            [site.tenant_id, visitorCandidates],
          );
          const visitMeta = visitRows[0]?.metadata;
          if (visitMeta && typeof visitMeta === "object") {
            if (visitMeta.geo && typeof visitMeta.geo === "object") {
              widgetGeo = visitMeta.geo as Record<string, unknown>;
            }
            if (typeof visitMeta.screen === "string" && visitMeta.screen.trim()) {
              widgetScreen = visitMeta.screen.trim();
            }
            if (typeof visitMeta.visitCount === "number" && Number.isFinite(visitMeta.visitCount)) {
              widgetVisitCount = visitMeta.visitCount;
            }
            if (typeof visitMeta.pageUrl === "string" && visitMeta.pageUrl.trim()) {
              const visitPageAttr = extractSiteUrlAttribution(visitMeta.pageUrl);
              for (const [k, v] of Object.entries(visitPageAttr.utmTags)) {
                if (!utmTags[k]) utmTags[k] = v;
              }
              for (const [k, v] of Object.entries(visitPageAttr.clickIds)) {
                if (!clickIds[k]) clickIds[k] = v;
              }
              if (!explicitPageUrl && !sameSiteHttpReferer) {
                pageUrl = visitMeta.pageUrl.trim();
                if (referrer === pageUrl) referrer = "";
              }
            }
            if (visitMeta.utm && typeof visitMeta.utm === "object") {
              for (const [k, v] of Object.entries(visitMeta.utm as Record<string, unknown>)) {
                if (typeof v === "string" && v.trim() && !utmTags[k]) {
                  utmTags[k] = v.trim();
                }
              }
            }
            if (visitMeta.clickIds && typeof visitMeta.clickIds === "object") {
              for (const [k, v] of Object.entries(visitMeta.clickIds as Record<string, unknown>)) {
                if (typeof v === "string" && v.trim() && !clickIds[k]) {
                  clickIds[k] = v.trim();
                }
              }
            }
          }
        } catch {
          // non-blocking enrichment
        }
      }

      const utmSource = utmTags.utm_source || "";
      const utmMedium = utmTags.utm_medium || "";
      const utmCampaign = utmTags.utm_campaign || "";
      const utmContent = utmTags.utm_content || "";
      const utmTerm = utmTags.utm_term || "";

      const parsedUa = requestMeta?.userAgent ? parseSiteUserAgent(requestMeta.userAgent) : null;
      const widgetGeoIp =
        widgetGeo && typeof widgetGeo.ip === "string" && widgetGeo.ip.trim() ? widgetGeo.ip.trim() : "";
      const effectiveIp = widgetGeoIp || requestMeta?.clientIp || "";
      const widgetTimezone =
        widgetGeo && typeof widgetGeo.timezone === "string" && widgetGeo.timezone.trim()
          ? widgetGeo.timezone.trim()
          : "";
      const deviceInfo: Record<string, unknown> = {
        ...(parsedUa ? { os: parsedUa.os, browser: parsedUa.browser, deviceType: parsedUa.deviceType } : {}),
        ...(effectiveIp ? { ip: effectiveIp } : {}),
        ...(widgetScreen ? { screen: widgetScreen } : {}),
        ...(widgetTimezone ? { timezone: widgetTimezone } : {}),
      };
      const hasDeviceInfo = Object.keys(deviceInfo).length > 0;
      const hasUtmTags = Object.keys(utmTags).length > 0;
      const hasClickIds = Object.keys(clickIds).length > 0;

      // Сумма платежа / заказа, если форма платёжная
      const rawAmount = rawPayload.amount || rawPayload.sum || rawPayload.payment_amount;
      const budget =
        typeof rawAmount === "number"
          ? rawAmount
          : rawAmount && !isNaN(Number(rawAmount))
            ? Number(rawAmount)
            : 0;

      // Нормализация контактных данных
      const canonicalPhone = normalizePhoneToE164(String(rawPhone || "").trim());
      const trimmedEmail = String(rawEmail || "").trim().toLowerCase();
      const canonicalEmail = trimmedEmail.includes("@") ? trimmedEmail : null;

      // 4. Дедупликация контакта (телефон -> email -> веб-аналитика/visitor_id без конфликта контактов)
      let contactId: string | null = null;
      let existingContact: ContactRow | null = null;

      if (canonicalPhone) {
        const last10 = canonicalPhone.slice(-10);
        const duplicate = await tx.queryOne<ContactRow>(
          `SELECT * FROM contacts
           WHERE tenant_id = $1
             AND deleted_at IS NULL
             AND (
               phone = $2
               OR phone LIKE '%' || $3
               OR right(regexp_replace(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $3
               OR whatsapp = $2
               OR whatsapp LIKE '%' || $3
               OR (
                 jsonb_typeof(additional_phones) = 'array'
                 AND EXISTS (
                   SELECT 1 FROM jsonb_array_elements(additional_phones) AS p
                   WHERE (p->>'number') LIKE '%' || $3
                 )
               )
             )
           ORDER BY created_at ASC
           LIMIT 1`,
          [site.tenant_id, canonicalPhone, last10],
        );
        if (duplicate) {
          existingContact = duplicate;
          contactId = duplicate.id;
        }
      }

      if (!contactId && canonicalEmail) {
        const byEmail = await tx.queryOne<ContactRow>(
          `SELECT * FROM contacts WHERE tenant_id = $1 AND email ILIKE $2 AND deleted_at IS NULL LIMIT 1`,
          [site.tenant_id, canonicalEmail],
        );
        if (byEmail) {
          existingContact = byEmail;
          contactId = byEmail.id;
        }
      }

      if (!contactId && (ymClientId || gaClientId || rawVisitorId)) {
        const webMatch = await tx.queryOne<ContactRow>(
          `SELECT * FROM contacts
           WHERE tenant_id = $1
             AND deleted_at IS NULL
             AND (
               ($2::text IS NOT NULL AND (
                 custom_fields->>'ym_uid' = $2
                 OR custom_fields->>'webchat_visitor_id' = $2
                 OR custom_fields->>'webchat_visitor_id' = ('ym_' || $2)
                 OR (
                   jsonb_typeof(custom_fields->'visitor_ids') = 'array'
                   AND (
                     custom_fields->'visitor_ids' @> $3::jsonb
                     OR custom_fields->'visitor_ids' @> $4::jsonb
                   )
                 )
               ))
               OR ($5::text IS NOT NULL AND custom_fields->>'ga_id' = $5)
               OR ($6::text IS NOT NULL AND (
                 custom_fields->>'webchat_visitor_id' = $6
                 OR (
                   jsonb_typeof(custom_fields->'visitor_ids') = 'array'
                   AND custom_fields->'visitor_ids' @> $7::jsonb
                 )
               ))
             )
           ORDER BY created_at ASC
           LIMIT 1`,
          [
            site.tenant_id,
            ymClientId || null,
            JSON.stringify(ymClientId ? [ymClientId] : []),
            JSON.stringify(ymClientId ? [`ym_${ymClientId}`] : []),
            gaClientId || null,
            rawVisitorId,
            JSON.stringify(rawVisitorId ? [rawVisitorId] : []),
          ],
        );

        if (webMatch) {
          const existingPhoneCanonical = webMatch.phone ? normalizePhoneToE164(webMatch.phone) : null;
          const existingEmailLower = webMatch.email ? webMatch.email.trim().toLowerCase() : null;
          const phoneConflicts = Boolean(
            canonicalPhone &&
            existingPhoneCanonical &&
            existingPhoneCanonical.slice(-10) !== canonicalPhone.slice(-10),
          );
          const emailConflicts = Boolean(
            canonicalEmail &&
            existingEmailLower &&
            existingEmailLower !== canonicalEmail,
          );
          if (!phoneConflicts && !emailConflicts) {
            existingContact = webMatch;
            contactId = webMatch.id;
          }
        }
      }

      const trimmedRawName = typeof rawName === "string" ? rawName.trim() : "";
      let parsedFirstName = "";
      let parsedLastName = "";
      if (trimmedRawName) {
        const parts = trimmedRawName.split(/\s+/);
        parsedFirstName = parts[0] || "";
        parsedLastName = parts.slice(1).join(" ");
      }

      let pendingContactUpdate: { sql: string; params: SqlParam[] } | null = null;

      if (existingContact) {
        // Обогащаем недостающие поля контакта (телефон, email, имя вместо заглушки, метки веб-аналитики)
        const updates: string[] = [];
        const params: SqlParam[] = [site.tenant_id, existingContact.id];

        if ((!existingContact.email || existingContact.email.trim().length === 0) && canonicalEmail) {
          params.push(canonicalEmail);
          updates.push(`email = $${params.length}`);
        }
        if ((!existingContact.phone || existingContact.phone.trim().length === 0) && canonicalPhone) {
          params.push(canonicalPhone);
          updates.push(`phone = $${params.length}`);
        }
        if (
          parsedFirstName &&
          !isPlaceholderName(parsedFirstName, parsedLastName) &&
          isPlaceholderName(existingContact.first_name, existingContact.last_name)
        ) {
          params.push(parsedFirstName);
          updates.push(`first_name = $${params.length}`);
          params.push(parsedLastName);
          updates.push(`last_name = $${params.length}`);
        }

        const analyticsPatch: Record<string, unknown> = {};
        const currentCf = existingContact.custom_fields ?? {};
        if (ymClientId && !currentCf.ym_uid) analyticsPatch.ym_uid = ymClientId;
        if (gaClientId && !currentCf.ga_id) analyticsPatch.ga_id = gaClientId;
        if (yandexuid && !currentCf.yandexuid) analyticsPatch.yandexuid = yandexuid;
        if (fbId && !currentCf.fb_id) analyticsPatch.fb_id = fbId;
        if (tmrLvid && !currentCf.tmr_lvid) analyticsPatch.tmr_lvid = tmrLvid;
        if (rawVisitorId && !currentCf.webchat_visitor_id) analyticsPatch.webchat_visitor_id = rawVisitorId;
        if (pageUrl && !currentCf.page_url) analyticsPatch.page_url = pageUrl;
        if (referrer && !currentCf.referrer) analyticsPatch.referrer = referrer;
        if (widgetVisitCount !== undefined && !currentCf.visit_count) analyticsPatch.visit_count = widgetVisitCount;
        if (
          hasUtmTags &&
          (!currentCf.utm_tags || Object.keys(currentCf.utm_tags as Record<string, unknown>).length === 0)
        ) {
          analyticsPatch.utm_tags = utmTags;
        }
        if (
          hasClickIds &&
          (!currentCf.click_ids || Object.keys(currentCf.click_ids as Record<string, unknown>).length === 0)
        ) {
          analyticsPatch.click_ids = clickIds;
        }
        if (widgetGeo && !currentCf.geo) analyticsPatch.geo = widgetGeo;
        if (hasDeviceInfo && !currentCf.device_info) analyticsPatch.device_info = deviceInfo;
        if (Object.keys(analyticsPatch).length > 0) {
          params.push(JSON.stringify(analyticsPatch));
          updates.push(`custom_fields = COALESCE(custom_fields, '{}'::jsonb) || $${params.length}::jsonb`);
        }

        if (updates.length > 0) {
          pendingContactUpdate = {
            sql: `UPDATE contacts SET ${updates.join(", ")}, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
            params,
          };
        }
      } else {
        // Создание нового контакта
        let firstName = parsedFirstName;
        let lastName = parsedLastName;

        if (!firstName) {
          firstName = canonicalPhone
            ? `Клиент ${canonicalPhone}`
            : canonicalEmail
              ? canonicalEmail.split("@")[0] || "Клиент"
              : `Лид с сайта ${site.name}`;
        }

        const sourceMetadata = {
          channel: "site",
          site_id: site.id,
          site_name: site.name,
          site_url: site.site_url,
          form_name: rawFormName || null,
          utm_source: utmSource || null,
          utm_medium: utmMedium || null,
          utm_campaign: utmCampaign || null,
          utm_content: utmContent || null,
          utm_term: utmTerm || null,
          yclid: clickIds.yclid || null,
          gclid: clickIds.gclid || null,
          fbclid: clickIds.fbclid || null,
          vkclid: clickIds.vkclid || null,
          gbraid: clickIds.gbraid || null,
          wbraid: clickIds.wbraid || null,
          ym_client_id: ymClientId || null,
          ga_client_id: gaClientId || null,
          yandexuid: yandexuid || null,
          page_url: pageUrl || null,
          referrer: referrer || null,
          ...(hasUtmTags ? { utm: utmTags } : {}),
          ...(hasClickIds ? { clickIds } : {}),
          ...(widgetGeo ? { geo: widgetGeo } : {}),
        };

        const contactCustomFields: Record<string, unknown> = {};
        if (ymClientId) contactCustomFields.ym_uid = ymClientId;
        if (gaClientId) contactCustomFields.ga_id = gaClientId;
        if (yandexuid) contactCustomFields.yandexuid = yandexuid;
        if (fbId) contactCustomFields.fb_id = fbId;
        if (tmrLvid) contactCustomFields.tmr_lvid = tmrLvid;
        if (pageUrl) contactCustomFields.page_url = pageUrl;
        if (referrer) contactCustomFields.referrer = referrer;
        if (widgetVisitCount !== undefined) contactCustomFields.visit_count = widgetVisitCount;
        if (hasUtmTags) contactCustomFields.utm_tags = utmTags;
        if (hasClickIds) contactCustomFields.click_ids = clickIds;
        if (widgetGeo) contactCustomFields.geo = widgetGeo;
        if (hasDeviceInfo) contactCustomFields.device_info = deviceInfo;
        if (rawVisitorId) {
          contactCustomFields.webchat_visitor_id = rawVisitorId;
          contactCustomFields.visitor_ids = [rawVisitorId];
        }

        const newContact = await tx.queryOneOrThrow<{ id: string }>(
          `INSERT INTO contacts
             (tenant_id, first_name, last_name, phone, email, channel, custom_fields, source_metadata, notes, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10)
           RETURNING id`,
          [
            site.tenant_id,
            firstName,
            lastName || "",
            canonicalPhone || "",
            canonicalEmail || null,
            "web_form",
            JSON.stringify(contactCustomFields),
            JSON.stringify(sourceMetadata),
            rawComment ? `Комментарий: ${rawComment}` : "",
            systemUserId,
          ],
        );
        contactId = newContact.id;
      }

      // 5. Определение воронки и этапа сделки
      let pipelineId = site.target_pipeline_id;
      let stageId = site.target_stage_id;

      if (pipelineId) {
        const pCheck = await tx.queryOne<{ id: string }>(
          `SELECT id FROM pipelines WHERE tenant_id = $1 AND id = $2`,
          [site.tenant_id, pipelineId],
        );
        if (!pCheck) pipelineId = null;
      }

      if (!pipelineId) {
        const defaultP = await tx.queryOne<{ id: string }>(
          `SELECT id FROM pipelines WHERE tenant_id = $1 ORDER BY sort_order ASC, created_at ASC LIMIT 1`,
          [site.tenant_id],
        );
        if (defaultP) pipelineId = defaultP.id;
      }

      if (!pipelineId) {
        throw new AppError(500, "PIPELINE_NOT_FOUND", "В системе нет активных воронок для создания сделки");
      }

      if (stageId) {
        const sCheck = await tx.queryOne<{ id: string }>(
          `SELECT id FROM stages WHERE pipeline_id = $1 AND id = $2`,
          [pipelineId, stageId],
        );
        if (!sCheck) stageId = null;
      }

      if (!stageId) {
        const leadStage = await tx.queryOne<{ id: string }>(
          `SELECT id FROM stages
           WHERE pipeline_id = $1
           ORDER BY
             CASE
               WHEN name ILIKE '%новый лид%' THEN 1
               WHEN name ILIKE '%новый%' THEN 2
               WHEN name ILIKE '%лид%' THEN 3
               ELSE 4
             END,
             sort_order ASC
           LIMIT 1`,
          [pipelineId],
        );
        if (leadStage) stageId = leadStage.id;
      }

      if (!stageId) {
        throw new AppError(500, "STAGE_NOT_FOUND", "В воронке нет этапа для размещения нового лида");
      }

      // 6. Подготовка описания и дополнительных полей
      const standardKeys = new Set([
        "name", "Name", "fio", "FIO", "first_name", "last_name", "ФИО", "Имя", "имя",
        "phone", "Phone", "tel", "telephone", "Телефон", "телефон", "Номер",
        "email", "Email", "e-mail", "E-mail", "mail", "Почта", "почта",
        "comment", "COMMENT", "comments", "message", "msg", "Комментарий", "комментарий", "Сообщение",
        "formname", "form_name", "formid", "form_id", "Форма", "форма",
        "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id",
        "utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm", "utmId",
        "yclid", "gclid", "fbclid", "vkclid", "ttclid", "msclkid", "gbraid", "wbraid", "openstat", "_openstat",
        "ym_client_id", "ymClientId", "_ym_uid", "yandex_client_id", "yandexuid", "yandex_uid",
        "ga_client_id", "gaClientId", "_ga", "google_client_id",
        "fb_id", "_fbp", "_fbc", "tmr_lvid",
        "page_url", "pageUrl", "url", "landing_page_url", "landingPageUrl", "referer", "referrer",
        "visitor_id", "visitorId",
        "COOKIES", "cookies", "tranid", "tildauid",
        "test", "amount", "sum", "payment_amount",
      ]);

      const extraFields: Record<string, unknown> = {};
      const extraLines: string[] = [];

      for (const [key, val] of Object.entries(rawPayload)) {
        if (!standardKeys.has(key) && val !== undefined && val !== null && val !== "") {
          extraFields[key] = val;
          extraLines.push(`• ${key}: ${String(val)}`);
        }
      }

      const descriptionParts: string[] = [];
      if (rawComment) descriptionParts.push(`Комментарий: ${rawComment}`);
      if (rawFormName) descriptionParts.push(`Форма: ${rawFormName}`);
      if (pageUrl) descriptionParts.push(`Страница заявки: ${pageUrl}`);
      if (extraLines.length > 0) {
        descriptionParts.push(`Дополнительные поля:\n${extraLines.join("\n")}`);
      }
      const description = descriptionParts.join("\n\n");

      const dealTitle = buildCleanDealTitle(site.name, String(rawFormName || ""), leadStage);
      if (leadStage) extraFields.lead_stage = leadStage;
      if (leadSessionId) extraFields.lead_session_id = leadSessionId;
      if (idempotencyKey) extraFields.idempotency_key = idempotencyKey;
      if (ymClientId) extraFields.ym_uid = ymClientId;
      if (gaClientId) extraFields.ga_id = gaClientId;
      if (yandexuid) extraFields.yandexuid = yandexuid;
      if (fbId) extraFields.fb_id = fbId;
      if (tmrLvid) extraFields.tmr_lvid = tmrLvid;
      if (rawVisitorId) extraFields.webchat_visitor_id = rawVisitorId;
      if (pageUrl) extraFields.page_url = pageUrl;
      if (referrer) extraFields.referrer = referrer;
      if (widgetVisitCount !== undefined) extraFields.visit_count = widgetVisitCount;
      if (hasUtmTags) extraFields.utm_tags = utmTags;
      if (hasClickIds) extraFields.click_ids = clickIds;
      if (widgetGeo) extraFields.geo = widgetGeo;
      if (hasDeviceInfo) extraFields.device_info = deviceInfo;

      const dealSourceMetadata = {
        channel: "site",
        site_id: site.id,
        site_name: site.name,
        site_url: site.site_url,
        form_name: rawFormName || null,
        utm_source: utmSource || null,
        utm_medium: utmMedium || null,
        utm_campaign: utmCampaign || null,
        utm_content: utmContent || null,
        utm_term: utmTerm || null,
        yclid: clickIds.yclid || null,
        gclid: clickIds.gclid || null,
        fbclid: clickIds.fbclid || null,
        vkclid: clickIds.vkclid || null,
        gbraid: clickIds.gbraid || null,
        wbraid: clickIds.wbraid || null,
        ym_client_id: ymClientId || null,
        ga_client_id: gaClientId || null,
        yandexuid: yandexuid || null,
        page_url: pageUrl || null,
        referrer: referrer || null,
        ...(hasUtmTags ? { utm: utmTags } : {}),
        ...(hasClickIds ? { clickIds } : {}),
        ...(widgetGeo ? { geo: widgetGeo } : {}),
        form_data: rawPayload,
      };

      // 7. Идемпотентность по idempotency_key и поиск открытой сделки контакта
      type DealWithStageRow = DealRow & {
        stage_name: string | null;
        is_won: boolean;
        is_lost: boolean;
      };

      let deal: DealRow | null = null;
      let existingStageName: string | null = null;
      let isNewDeal = false;
      let isAbandonedUpgrade = false;
      let escalatedFromFirstContact = false;

      if (idempotencyKey) {
        const sessionDeal = await tx.queryOne<DealWithStageRow>(
          `SELECT d.*, s.name AS stage_name, s.is_won, s.is_lost
           FROM deals d
           JOIN stages s ON s.id = d.stage_id
           WHERE d.tenant_id = $1
             AND d.deleted_at IS NULL
             AND (
               d.custom_fields->>'idempotency_key' = $2
               OR d.custom_fields->>'lead_session_id' = $2
             )
           ORDER BY d.created_at DESC
           LIMIT 1`,
          [site.tenant_id, idempotencyKey],
        );

        if (sessionDeal) {
          const prevStage = normalizeLeadStage(sessionDeal.custom_fields);
          const isSessionClosed = Boolean(sessionDeal.closed_at || sessionDeal.is_won || sessionDeal.is_lost);

          // Повтор того же этапа (или уже отправленной заявки) отдаём идемпотентно без дублирования
          if (!isSessionClosed && (prevStage === "submitted" || (leadStage !== null && prevStage === leadStage))) {
            return {
              status: "ok" as const,
              deal: sessionDeal,
              contactId: sessionDeal.contact_id ?? contactId,
              isNewDeal: false,
              isAbandonedUpgrade: false,
              escalatedFromFirstContact: false,
              inboundMessage: null as { id: string; content: string; createdAt: string } | null,
              canonicalPhone,
              deduplicated: true,
            };
          }

          if (!isSessionClosed) {
            deal = sessionDeal;
            existingStageName = sessionDeal.stage_name;
            if (prevStage === "abandoned" && leadStage === "submitted") {
              isAbandonedUpgrade = true;
            }
          }
        }
      }

      if (pendingContactUpdate) {
        await tx.query(pendingContactUpdate.sql, pendingContactUpdate.params);
      }

      if (!deal && contactId) {
        const activeDeal = await tx.queryOne<DealWithStageRow>(
          `SELECT d.*, s.name AS stage_name, s.is_won, s.is_lost
           FROM deals d
           JOIN stages s ON s.id = d.stage_id
           WHERE d.tenant_id = $1
             AND d.contact_id = $2
             AND (d.status IS NULL OR d.status != 'duplicate')
             AND d.deleted_at IS NULL
             AND d.closed_at IS NULL
             AND s.is_won = false
             AND s.is_lost = false
           ORDER BY (CASE WHEN d.pipeline_id = $3 THEN 0 ELSE 1 END), d.created_at DESC
           LIMIT 1`,
          [site.tenant_id, contactId, pipelineId],
        );

        if (activeDeal) {
          deal = activeDeal;
          existingStageName = activeDeal.stage_name;
        }
      }

      let inboundMessage: { id: string; content: string; createdAt: string } | null = null;

      if (deal) {
        const wasFirstContact = isFirstContactStage(existingStageName);
        if (wasFirstContact) {
          escalatedFromFirstContact = true;
        }

        const shouldPromoteTitle =
          isAbandonedUpgrade ||
          (leadStage !== "abandoned" &&
            (/незавершённая заявка/i.test(deal.title) ||
              /^Заявка от (Посетитель|Клиент|Лид с сайта|\+)/i.test(deal.title)));

        const messagePrefix = isAbandonedUpgrade
          ? `Заявка завершена и отправлена с формы «${rawFormName || "Форма"}»`
          : wasFirstContact
            ? `Заявка с формы «${rawFormName || "Форма"}»`
            : `Повторная заявка с формы «${rawFormName || "Форма"}»`;

        const appendedDescription = deal.description && deal.description.trim()
          ? `${deal.description.trim()}\n\n---\n${messagePrefix}:\n${description}`
          : description;

        if (wasFirstContact) {
          const firstPos = await tx.queryOne<{ position: number | null }>(
            `SELECT MIN(position) AS position FROM deals
             WHERE tenant_id = $1 AND stage_id = $2 AND deleted_at IS NULL`,
            [site.tenant_id, stageId],
          );

          await tx.query(
            `UPDATE deals
             SET pipeline_id = $1,
                 stage_id = $2,
                 position = $3,
                 title = CASE WHEN $4::boolean THEN $5 ELSE title END,
                 description = $6,
                 source_metadata = COALESCE(source_metadata, '{}'::jsonb) || $7::jsonb,
                 custom_fields = COALESCE(custom_fields, '{}'::jsonb) || $8::jsonb,
                 budget = CASE WHEN $9::numeric > 0 AND (budget IS NULL OR budget = 0) THEN $9::numeric ELSE budget END,
                 lead_notified_at = CASE WHEN $10::boolean THEN NULL ELSE lead_notified_at END,
                 updated_at = now()
             WHERE id = $11 AND tenant_id = $12`,
            [
              pipelineId,
              stageId,
              (firstPos?.position ?? 1) - 1,
              shouldPromoteTitle,
              dealTitle,
              appendedDescription,
              JSON.stringify(dealSourceMetadata),
              JSON.stringify(extraFields),
              budget,
              isAbandonedUpgrade,
              deal.id,
              site.tenant_id,
            ],
          );

          await tx.query(
            `INSERT INTO deal_stage_history (tenant_id, deal_id, from_stage_id, to_stage_id, changed_by)
             VALUES ($1, $2, $3, $4, NULL)`,
            [site.tenant_id, deal.id, deal.stage_id, stageId],
          );

          deal.pipeline_id = pipelineId;
          deal.stage_id = stageId;
        } else {
          await tx.query(
            `UPDATE deals
             SET title = CASE WHEN $1::boolean THEN $2 ELSE title END,
                 description = $3,
                 source_metadata = COALESCE(source_metadata, '{}'::jsonb) || $4::jsonb,
                 custom_fields = COALESCE(custom_fields, '{}'::jsonb) || $5::jsonb,
                 budget = CASE WHEN $6::numeric > 0 AND (budget IS NULL OR budget = 0) THEN $6::numeric ELSE budget END,
                 lead_notified_at = CASE WHEN $7::boolean THEN NULL ELSE lead_notified_at END,
                 updated_at = now()
             WHERE id = $8 AND tenant_id = $9`,
            [
              shouldPromoteTitle,
              dealTitle,
              appendedDescription,
              JSON.stringify(dealSourceMetadata),
              JSON.stringify(extraFields),
              budget,
              isAbandonedUpgrade,
              deal.id,
              site.tenant_id,
            ],
          );
        }

        const msgContent = `${messagePrefix}:\n${description}`;
        const insertedMsg = await tx.queryOne<{ id: string; created_at: Date | string }>(
          `INSERT INTO deal_messages (
            tenant_id, deal_id, source, direction, sender_name, content, channel,
            delivery_status, created_at, metadata
          ) VALUES ($1, $2, 'system', 'inbound', $3, $4, 'site', 'delivered', now(), $5::jsonb)
          RETURNING id, created_at`,
          [
            site.tenant_id,
            deal.id,
            site.name || "Сайт",
            msgContent,
            JSON.stringify({
              site_id: site.id,
              form_name: rawFormName,
              page_url: pageUrl,
              form_data: rawPayload,
              lead_stage: leadStage,
            }),
          ],
        );
        if (insertedMsg) {
          inboundMessage = {
            id: insertedMsg.id,
            content: msgContent,
            createdAt:
              insertedMsg.created_at instanceof Date
                ? insertedMsg.created_at.toISOString()
                : String(insertedMsg.created_at),
          };
        }
      } else {
        const isSuppressed = existingContact?.suppress_deal_creation ?? false;
        if (isSuppressed) {
          if (contactId) {
            await tx.query(
              `INSERT INTO contact_activities (
                tenant_id, contact_id, deal_id, activity_channel, activity_kind,
                direction, title, author_id, author_name, occurred_at, payload
              ) VALUES ($1, $2, NULL, $3, $4, $5, $6, $7, $8, now(), $9::jsonb)`,
              [
                site.tenant_id,
                contactId,
                "web_form",
                "form_submission",
                "inbound",
                rawFormName ? `Заявка с формы «${rawFormName}»` : `Заявка с сайта «${site.name}»`,
                systemUserId,
                "Интеграция сайта",
                JSON.stringify({
                  domain: site.site_url || "",
                  pageUrl: pageUrl || "",
                  formName: rawFormName || "Заявка с сайта",
                  formFields: rawPayload,
                  touchpoints: {
                    referrer: pageUrl || undefined,
                    utmSource: utmSource || undefined,
                    utmMedium: utmMedium || undefined,
                    utmCampaign: utmCampaign || undefined,
                    utmContent: utmContent || undefined,
                    utmTerm: utmTerm || undefined,
                  },
                }),
              ],
            );
          }

          await tx.query(
            `UPDATE site_integrations
             SET leads_count = leads_count + 1,
                 last_lead_at = now(),
                 updated_at = now()
             WHERE id = $1`,
            [site.id],
          );

          return {
            status: "ok" as const,
            deal: null as DealRow | null,
            contactId,
            isNewDeal: false,
            isAbandonedUpgrade: false,
            escalatedFromFirstContact: false,
            inboundMessage: null as { id: string; content: string; createdAt: string } | null,
            canonicalPhone,
            deduplicated: false,
          };
        }

        isNewDeal = true;
        const first = await tx.queryOne<{ position: number | null }>(
          `SELECT MIN(position) AS position FROM deals
           WHERE tenant_id = $1 AND stage_id = $2 AND deleted_at IS NULL`,
          [site.tenant_id, stageId],
        );

        deal = await tx.queryOneOrThrow<DealRow>(
          `INSERT INTO deals
             (tenant_id, pipeline_id, stage_id, contact_id, title, description,
              budget, currency, custom_fields, source_metadata, position, created_by, owner_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12, $12)
           RETURNING *`,
          [
            site.tenant_id,
            pipelineId,
            stageId,
            contactId,
            dealTitle,
            description,
            budget,
            "RUB",
            JSON.stringify(extraFields),
            JSON.stringify(dealSourceMetadata),
            (first?.position ?? 1) - 1,
            systemUserId,
          ],
        );

        await tx.query(
          `INSERT INTO deal_stage_history (tenant_id, deal_id, from_stage_id, to_stage_id, changed_by)
           VALUES ($1, $2, NULL, $3, $4)`,
          [site.tenant_id, deal.id, stageId, systemUserId],
        );
      }

      // 8. Фиксация события в таймлайне активности клиента
      if (contactId && deal) {
        await tx.query(
          `INSERT INTO contact_activities (
            tenant_id, contact_id, deal_id, activity_channel, activity_kind,
            direction, title, author_id, author_name, occurred_at, payload
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10::jsonb)`,
          [
            site.tenant_id,
            contactId,
            deal.id,
            "web_form",
            "form_submission",
            "inbound",
            rawFormName ? `Заявка с формы «${rawFormName}»` : `Заявка с сайта «${site.name}»`,
            systemUserId,
            "Интеграция сайта",
            JSON.stringify({
              domain: site.site_url || "",
              pageUrl: pageUrl || "",
              formName: rawFormName || "Заявка с сайта",
              formFields: rawPayload,
              touchpoints: {
                referrer: pageUrl || undefined,
                utmSource: utmSource || undefined,
                utmMedium: utmMedium || undefined,
                utmCampaign: utmCampaign || undefined,
                utmContent: utmContent || undefined,
                utmTerm: utmTerm || undefined,
              },
            }),
          ],
        );
      }

      // 9. Обновление счетчика сайта (не накручиваем дубль при апгрейде abandoned -> submitted)
      await tx.query(
        `UPDATE site_integrations
         SET leads_count = leads_count + $2,
             last_lead_at = now(),
             updated_at = now()
         WHERE id = $1`,
        [site.id, isAbandonedUpgrade ? 0 : 1],
      );

      return {
        status: "ok" as const,
        deal,
        contactId,
        isNewDeal,
        isAbandonedUpgrade,
        escalatedFromFirstContact,
        inboundMessage,
        canonicalPhone,
        deduplicated: false,
      };
    });

    if (txOutcome.deduplicated) {
      return {
        status: "ok",
        deal_id: txOutcome.deal ? txOutcome.deal.id : undefined,
        contact_id: txOutcome.contactId ?? undefined,
        deduplicated: true,
      };
    }

    const savedDeal = txOutcome.deal;

    // 10. Пост-транзакционные события: SSE-шина, оповещения и конверсии (после COMMIT)
    if (savedDeal && txOutcome.inboundMessage) {
      chatEventBus.emitChatEvent({
        type: "message_created",
        tenantId: site.tenant_id,
        dealId: savedDeal.id,
        data: {
          id: txOutcome.inboundMessage.id,
          deal_id: savedDeal.id,
          dealId: savedDeal.id,
          channel_account_id: null,
          source: "system",
          direction: "inbound",
          sender_name: site.name || "Сайт",
          senderName: site.name || "Сайт",
          content: txOutcome.inboundMessage.content,
          channel: "site",
          attachment: null,
          attachmentType: null,
          delivery_status: "delivered",
          created_at: txOutcome.inboundMessage.createdAt,
          createdAt: txOutcome.inboundMessage.createdAt,
        },
        timestamp: txOutcome.inboundMessage.createdAt,
      });
    }

    if (savedDeal) {
      if (txOutcome.escalatedFromFirstContact) {
        notifyDealStageChanged({
          tenantId: site.tenant_id,
          dealId: savedDeal.id,
          stageId: savedDeal.stage_id,
        });
      }
      void leadNotificationQueue.checkAndTriggerNotification(site.tenant_id, savedDeal.id);
      if (txOutcome.isNewDeal || txOutcome.isAbandonedUpgrade || txOutcome.escalatedFromFirstContact) {
        void notificationQueue.dispatchLeadCreated({ tenantId: site.tenant_id, dealId: savedDeal.id });
      }
      if (txOutcome.isNewDeal) {
        void conversionDispatcher.handleDealCreated({ tenantId: site.tenant_id, dealId: savedDeal.id });
      }
    }

    // 11. Автоматическое кросс-канальное обогащение контакта по номеру (Telegram, WhatsApp, MAX)
    const enrichmentPhone = txOutcome.canonicalPhone;
    if (txOutcome.contactId && enrichmentPhone && enrichmentPhone.replace(/\D/g, "").length >= 10) {
      const enrichment = new CrmEnrichmentService();
      void enrichment
        .enrichContact(site.tenant_id, txOutcome.contactId, {
          phoneOverride: enrichmentPhone,
          channels: ["telegram", "max", "whatsapp"],
          dealId: savedDeal?.id,
          skipIfAlreadyChecked: true,
        })
        .catch(() => {});
    }

    return {
      status: "ok",
      deal_id: savedDeal ? savedDeal.id : undefined,
      contact_id: txOutcome.contactId ?? undefined,
    };
  }
}
