// ---------------------------------------------------------------------------
// Сервис интеграции с Битрикс24 (исходящие лиды / crm.lead.add).
//
// Выполняет нормализацию webhook URL, защиту от SSRF, формирование структуры полей,
// асинхронную отправку лидов с жесткими параметрами (SOURCE_ID, UF_CRM_YA_CID)
// и фиксацию статуса синхронизации в tenant_bitrix24_configs под RLS.
// ---------------------------------------------------------------------------

import { query, queryOne, runWithPlatformScope } from "../../../db/client.js";
import { AppError } from "../../../plugins/errorHandler.js";
import {
  type Bitrix24ConfigDTO,
  type Bitrix24ConfigRow,
  type Bitrix24ChannelStats,
  type Bitrix24DeliveryStatus,
  type Bitrix24LeadAddRequest,
  type Bitrix24LeadAddResponse,
  type Bitrix24SyncLogDTO,
  type Bitrix24SyncLogFilter,
  type Bitrix24SyncLogSortKey,
  type Bitrix24SyncLogsSummary,
  type Bitrix24SyncStatus,
  type Bitrix24TestResult,
  type LeadSource,
  type SimpleWidgetDTO,
  type UpdateBitrix24ConfigPayload,
} from "./bitrix24.types.js";

export const BITRIX24_SOURCE_ID = "UC_VWN1ZK";
const DEFAULT_TIMEOUT_MS = 30_000;
export const BITRIX24_SEND_LEAD_TIMEOUT_MS = 60_000;

/** Минимальный и максимальный интервал автоповтора неотправленных сделок. */
export const RETRY_BASE_INTERVAL_MS = 5 * 60_000;
export const RETRY_MAX_INTERVAL_MS = 60 * 60_000;
/** Если `skipped` появился позже последней ошибки больше чем на это время, повтор отменён настройками канала. */
const RETRY_ABANDON_SKIP_GAP_MS = 150_000;
/**
 * Таймаут ответа Б24 неоднозначен: портал мог создать лид уже после обрыва. Поэтому после таймаута
 * автоповтор идёт реже и не более чем MAX_TIMEOUT_AUTO_ATTEMPTS раз — дальше только вручную.
 */
export const RETRY_TIMEOUT_MIN_INTERVAL_MS = 30 * 60_000;
export const MAX_TIMEOUT_AUTO_ATTEMPTS = 3;

/** Сделки, по которым сейчас идёт повторная отправка (защита от дублей в одном процессе). */
const retryInFlight = new Set<string>();

function extractWebhookDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * Белый список выражений сортировки журнала: пользовательский ввод никогда не попадает в SQL напрямую.
 * Выражения применяются к CTE `entries`.
 */
const SYNC_LOG_SORT_SQL: Record<Bitrix24SyncLogSortKey, string> = {
  created_at: "created_at",
  deal: "LOWER(COALESCE(deal_title, ''))",
  client: "LOWER(COALESCE(contact_name, contact_phone, ''))",
  source: "LOWER(COALESCE(widget_name, source_id, ''))",
  status:
    "CASE status WHEN 'error' THEN 0 WHEN 'pending' THEN 1 WHEN 'success' THEN 2 ELSE 3 END",
};

function mapDeliveryStatus(status: string): Bitrix24DeliveryStatus {
  if (status === "success") return "sent";
  if (status === "error") return "failed";
  if (status === "skipped") return "skipped";
  return "pending";
}

/**
 * Нормализация строкового идентификатора источника к каноническому LeadSource.
 */
export function normalizeLeadSource(raw?: string | null): LeadSource | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (s === "whatsapp" || s === "wa") return "whatsapp";
  if (s === "max" || s === "rumax") return "max";
  if (s === "telegram_bot" || s === "tg_bot" || s === "bot") return "telegram_bot";
  if (s === "telegram_personal" || s === "telegram_user" || s === "tg_personal") return "telegram_personal";
  if (s === "telegram" || s === "tg") return "telegram_personal";
  if (s === "site_widget" || s === "webchat" || s === "widget" || s === "site") return "site_widget";
  if (s === "manual" || s === "direct" || s === "manager" || s === "crm") return "manual";
  return null;
}

/**
 * Определение источника заявки по метаданным сделки и контакта.
 */
export function resolveLeadSource(data: {
  source?: string | null;
  sourceMetadata?: Record<string, unknown> | null;
  sourceWidgetId?: string | null;
  contactChannel?: string | null;
  customFields?: Record<string, unknown> | null;
}): LeadSource {
  // 1. Явно переданный источник
  const explicit = normalizeLeadSource(data.source);
  if (explicit) return explicit;

  // 2. Метаданные источника
  const meta = data.sourceMetadata || {};
  const cf = data.customFields || {};

  const metaChannel = String(meta.channel || meta.channel_type || cf.channel || cf.source || "").toLowerCase();
  const isBot = Boolean(meta.is_bot || meta.isBot || meta.type === "bot" || meta.sender_type === "bot");

  if (metaChannel === "telegram_bot" || (metaChannel === "telegram" && isBot)) {
    return "telegram_bot";
  }
  if (metaChannel === "telegram" || metaChannel === "telegram_personal") {
    return "telegram_personal";
  }
  if (metaChannel === "whatsapp" || metaChannel === "wa") {
    return "whatsapp";
  }
  if (metaChannel === "max" || metaChannel === "rumax") {
    return "max";
  }
  if (
    metaChannel === "webchat" ||
    metaChannel === "site_widget" ||
    metaChannel === "widget" ||
    metaChannel === "site" ||
    metaChannel === "web_form"
  ) {
    return "site_widget";
  }

  // 3. Наличие виджета на сайте
  if (data.sourceWidgetId || meta.widget_id || meta.site_url || meta.page_url) {
    return "site_widget";
  }

  // 4. Канал контакта
  const ch = String(data.contactChannel || "").toLowerCase();
  if (ch === "whatsapp") return "whatsapp";
  if (ch === "rumax" || ch === "max") return "max";
  if (ch === "webchat" || ch === "web_form" || ch === "site") return "site_widget";
  if (ch === "telegram") {
    return isBot ? "telegram_bot" : "telegram_personal";
  }

  // 5. Дефолт: ручное создание
  return "manual";
}

/**
 * Валидация и нормализация входящего вебхука Битрикс24.
 * Поддерживает форматы:
 * - https://domain.bitrix24.ru/rest/1/token/
 * - https://domain.bitrix24.ru/rest/1/token
 * - https://domain.bitrix24.ru/rest/1/token/crm.lead.add.json
 */
export function normalizeBitrixWebhookUrl(rawUrl: string, method = "crm.lead.add.json"): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new AppError(400, "INVALID_URL", "URL вебхука Битрикс24 не может быть пустым");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError(400, "INVALID_URL", "Некорректный формат URL вебхука");
  }

  // 1. Протокол строго HTTPS
  if (parsed.protocol !== "https:") {
    throw new AppError(400, "INSECURE_PROTOCOL", "Вебхук Битрикс24 обязан использовать безопасный протокол HTTPS");
  }

  // 2. Защита от SSRF (запрет localhost и приватных IP)
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "0.0.0.0" ||
    hostname.startsWith("10.") ||
    hostname.startsWith("192.168.") ||
    hostname.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)
  ) {
    throw new AppError(400, "SSRF_FORBIDDEN", "Указание внутренних адресов и localhost запрещено политикой безопасности");
  }

  let cleanPath = parsed.pathname.replace(/\/+$/, "");
  // Убираем уже указанный метод, если пользователь вставил полную ссылку с методом
  cleanPath = cleanPath.replace(/\/(crm\.lead\.(add|fields)(\.json)?|profile(\.json)?)$/i, "");

  // Проверка структуры REST пути Битрикс24: /rest/<userId>/<token>
  const restIdx = cleanPath.toLowerCase().indexOf("/rest/");
  if (restIdx === -1) {
    throw new AppError(
      400,
      "INVALID_REST_PATH",
      "URL вебхука должен содержать путь /rest/<ID_пользователя>/<код_вебхука>/ (скопируйте ссылку из Битрикс24: Разработчикам → Другое → Входящий вебхук)",
    );
  }

  const subPath = cleanPath.slice(restIdx + 6).split("/").filter(Boolean);
  if (subPath.length < 2) {
    throw new AppError(
      400,
      "INVALID_REST_PATH",
      "Неполный URL вебхука: в адресе пропущен ID пользователя или секретный код. Ожидается: https://домен/rest/<ID_пользователя>/<код_вебхука>/ (например: https://bankirromsk.ru/rest/261/x8ci14yw7f8xzi39/)",
    );
  }

  return `${parsed.origin}${cleanPath}/${method}`;
}

function safeUuidOrNull(val?: string | null): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(trimmed) ? trimmed : null;
}

export class Bitrix24Service {
  /**
   * Получение списка всех доступных виджетов тенанта.
   */
  async getTenantWidgets(tenantId: string): Promise<SimpleWidgetDTO[]> {
    const rows = await query<{
      id: string;
      label: string;
      external_id: string;
      status: string;
      created_at: Date | string;
      site_name: string | null;
      site_url: string | null;
    }>(
      `SELECT 
         ca.id, 
         ca.label, 
         ca.external_id, 
         ca.status, 
         ca.created_at,
         si.name AS site_name,
         si.site_url AS site_url
       FROM channel_accounts ca
       LEFT JOIN site_integrations si ON si.tenant_id = ca.tenant_id 
         AND (
           ca.external_id ILIKE '%' || replace(replace(replace(si.site_url, 'https://', ''), 'http://', ''), '/', '') || '%'
           OR si.site_url ILIKE '%' || replace(replace(replace(ca.external_id, 'https://', ''), 'http://', ''), '/', '') || '%'
         )
       WHERE ca.tenant_id = $1 AND ca.channel = 'webchat' AND ca.deleted_at IS NULL
       ORDER BY ca.label ASC, ca.created_at DESC`,
      [tenantId],
    );

    return rows.map((r) => {
      let domain = r.external_id || "";
      if (domain.startsWith("http://") || domain.startsWith("https://")) {
        try {
          const parsed = new URL(domain);
          domain = parsed.hostname;
        } catch {
          domain = domain.replace(/^https?:\/\//i, "").split("/")[0] ?? "";
        }
      }
      return {
        id: r.id,
        name: r.label || "Онлайн-чат",
        site_domain: domain,
        site_name: r.site_name ?? null,
        site_url: r.site_url ?? (r.external_id.startsWith("http") ? r.external_id : `https://${r.external_id}`),
        status: r.status,
        created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      };
    });
  }

  /**
   * Получение текущей конфигурации Битрикс24 для арендатора.
   */
  async getConfig(tenantId: string): Promise<Bitrix24ConfigDTO> {
    const row = await queryOne<Bitrix24ConfigRow>(
      `SELECT tenant_id, webhook_url, is_enabled, allowed_sources, selected_widget_ids,
              custom_source_id, send_utm_marks, send_geo_data,
              last_lead_id, last_sync_at, last_error, created_at, updated_at
       FROM tenant_bitrix24_configs
       WHERE tenant_id = $1`,
      [tenantId],
    );

    if (!row) {
      return {
        webhook_url: "",
        is_enabled: false,
        allowed_sources: [],
        selected_widget_ids: [],
        custom_source_id: BITRIX24_SOURCE_ID,
        send_utm_marks: true,
        send_geo_data: true,
        last_lead_id: null,
        last_sync_at: null,
        last_error: null,
      };
    }

    const allowed = Array.isArray(row.allowed_sources)
      ? (row.allowed_sources as LeadSource[])
      : [];

    const selectedWidgets = Array.isArray(row.selected_widget_ids)
      ? row.selected_widget_ids
      : [];

    return {
      webhook_url: row.webhook_url,
      is_enabled: row.is_enabled,
      allowed_sources: allowed,
      selected_widget_ids: selectedWidgets,
      custom_source_id: (row.custom_source_id && row.custom_source_id.trim()) || BITRIX24_SOURCE_ID,
      send_utm_marks: row.send_utm_marks ?? true,
      send_geo_data: row.send_geo_data ?? true,
      last_lead_id: row.last_lead_id,
      last_sync_at:
        row.last_sync_at instanceof Date
          ? row.last_sync_at.toISOString()
          : row.last_sync_at
            ? String(row.last_sync_at)
            : null,
      last_error: row.last_error,
    };
  }

  /**
   * Сохранение конфигурации вебхука Битрикс24.
   */
  async saveConfig(
    tenantId: string,
    payload: UpdateBitrix24ConfigPayload,
    options?: { syncNotificationChannels?: boolean; channelId?: string },
  ): Promise<Bitrix24ConfigDTO> {
    const current = await this.getConfig(tenantId);

    const rawUrl = payload.webhook_url !== undefined ? payload.webhook_url.trim() : current.webhook_url;
    const isEnabled = payload.is_enabled !== undefined ? payload.is_enabled : current.is_enabled;

    let cleanAllowedSources: string[] = current.allowed_sources ?? [];
    if (payload.allowed_sources !== undefined) {
      const set = new Set<string>();
      for (const s of payload.allowed_sources) {
        const clean = String(s).trim().toLowerCase();
        if (clean) set.add(clean);
      }
      cleanAllowedSources = Array.from(set);
    }

    let cleanSelectedWidgetIds: string[] = current.selected_widget_ids ?? [];
    if (payload.selected_widget_ids !== undefined) {
      const set = new Set<string>();
      for (const w of payload.selected_widget_ids) {
        const clean = String(w).trim();
        if (clean) set.add(clean);
      }
      cleanSelectedWidgetIds = Array.from(set);
    }

    const customSourceId = payload.custom_source_id !== undefined
      ? (payload.custom_source_id.trim() || BITRIX24_SOURCE_ID)
      : (current.custom_source_id || BITRIX24_SOURCE_ID);

    const sendUtmMarks = payload.send_utm_marks !== undefined
      ? Boolean(payload.send_utm_marks)
      : current.send_utm_marks;

    const sendGeoData = payload.send_geo_data !== undefined
      ? Boolean(payload.send_geo_data)
      : current.send_geo_data;

    // Если включено, URL обязан быть валидным
    if (isEnabled && !rawUrl) {
      throw new AppError(400, "VALIDATION_ERROR", "Для активации интеграции укажите URL вебхука Битрикс24");
    }

    if (rawUrl) {
      // Валидируем базовый URL
      normalizeBitrixWebhookUrl(rawUrl);
    }

    const row = await queryOne<Bitrix24ConfigRow>(
      `INSERT INTO tenant_bitrix24_configs (
         tenant_id, webhook_url, is_enabled, allowed_sources, selected_widget_ids,
         custom_source_id, send_utm_marks, send_geo_data, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
       ON CONFLICT (tenant_id) DO UPDATE
       SET webhook_url = EXCLUDED.webhook_url,
           is_enabled = EXCLUDED.is_enabled,
           allowed_sources = EXCLUDED.allowed_sources,
           selected_widget_ids = EXCLUDED.selected_widget_ids,
           custom_source_id = EXCLUDED.custom_source_id,
           send_utm_marks = EXCLUDED.send_utm_marks,
           send_geo_data = EXCLUDED.send_geo_data,
           updated_at = NOW()
       RETURNING *`,
      [
        tenantId,
        rawUrl,
        isEnabled,
        cleanAllowedSources,
        cleanSelectedWidgetIds,
        customSourceId,
        sendUtmMarks,
        sendGeoData,
      ],
    );

    if (!row) {
      throw new AppError(500, "DB_ERROR", "Не удалось сохранить конфигурацию Битрикс24");
    }

    // Синхронизируем tenant_notification_channels только когда это явно запрошено (например, при вызове legacy API)
    // и НИКОГДА не перезаписываем каналы вслепую, если у тенанта настроено несколько каналов Битрикс24.
    const shouldSync = options?.syncNotificationChannels ?? true;
    if (shouldSync && rawUrl) {
      try {
        const extraMeta = {
          custom_source_id: customSourceId,
          allowed_sources: cleanAllowedSources,
          selected_widget_ids: cleanSelectedWidgetIds,
          send_utm_marks: sendUtmMarks,
          send_geo_data: sendGeoData,
        };

        if (options?.channelId) {
          // Если передан конкретный channelId, обновляем строго его
          await query(
            `UPDATE tenant_notification_channels
             SET extra_meta = tenant_notification_channels.extra_meta || $3,
                 destination = $4,
                 is_active = $5,
                 updated_at = NOW()
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, options.channelId, JSON.stringify(extraMeta), rawUrl, isEnabled],
          );
        } else {
          // Вызов из legacy API: проверяем существующие каналы
          const bitrixChannels = await query<{ id: string }>(
            `SELECT id FROM tenant_notification_channels
             WHERE tenant_id = $1 AND channel_type = 'bitrix24'`,
            [tenantId],
          );

          if (bitrixChannels.length === 1 && bitrixChannels[0]) {
            // Ровно один канал — безопасно синхронизировать его
            await query(
              `UPDATE tenant_notification_channels
               SET extra_meta = tenant_notification_channels.extra_meta || $3,
                   destination = $4,
                   is_active = $5,
                   updated_at = NOW()
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, bitrixChannels[0].id, JSON.stringify(extraMeta), rawUrl, isEnabled],
            );
          } else if (bitrixChannels.length === 0) {
            // Каналов ещё нет — создаём первичный канал
            await query(
              `INSERT INTO tenant_notification_channels (
                 tenant_id, channel_type, destination, extra_meta, is_active, is_verified
               )
               VALUES ($1, 'bitrix24', $2, $3, $4, true)`,
              [tenantId, rawUrl, JSON.stringify(extraMeta), isEnabled],
            );
          }
          // При bitrixChannels.length > 1 НЕ перезаписываем каналы по destination!
        }
      } catch (syncErr) {
        console.warn(`[Bitrix24Service] Sync to tenant_notification_channels warning:`, syncErr);
      }
    }

    return {
      webhook_url: row.webhook_url,
      is_enabled: row.is_enabled,
      allowed_sources: (row.allowed_sources ?? []) as LeadSource[],
      selected_widget_ids: row.selected_widget_ids ?? [],
      custom_source_id: (row.custom_source_id && row.custom_source_id.trim()) || BITRIX24_SOURCE_ID,
      send_utm_marks: row.send_utm_marks ?? true,
      send_geo_data: row.send_geo_data ?? true,
      last_lead_id: row.last_lead_id,
      last_sync_at:
        row.last_sync_at instanceof Date
          ? row.last_sync_at.toISOString()
          : row.last_sync_at
            ? String(row.last_sync_at)
            : null,
      last_error: row.last_error,
    };
  }

  /**
   * Тестовая проверка соединения с Битрикс24 через вызов crm.lead.fields.json.
   * Безопасна: не создает фиктивных лидов и проверяет наличие прав на CRM-модуль.
   */
  async testConnection(tenantId: string, customWebhookUrl?: string): Promise<Bitrix24TestResult> {
    let webhookUrl = customWebhookUrl ? customWebhookUrl.trim() : "";
    if (!webhookUrl) {
      const cfg = await this.getConfig(tenantId);
      webhookUrl = cfg.webhook_url;
    }

    if (!webhookUrl) {
      return {
        success: false,
        message: "Не указан URL входящего вебхука Битрикс24",
      };
    }

    let targetUrl: string;
    try {
      targetUrl = normalizeBitrixWebhookUrl(webhookUrl, "crm.lead.fields.json");
    } catch (normErr: unknown) {
      const msg = normErr instanceof AppError ? normErr.message : "Некорректный URL входящего вебхука";
      return { success: false, message: msg, error: msg };
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

      const response = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      const rawText = await response.text();
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        const errorText = `Сервер Битрикс24 вернул не-JSON ответ (HTTP ${response.status}): ${rawText.slice(0, 150)}`;
        await this.updateSyncStatus(tenantId, null, errorText);
        return { success: false, message: errorText, error: errorText };
      }

      if (!response.ok || data.error) {
        const errCode = String(data.error || "");
        const errDesc = String(data.error_description || "");
        let errorText: string;

        if (errCode === "ACCESS_DENIED" || response.status === 403) {
          errorText = "Доступ запрещен: вебхук не имеет прав на модуль CRM в Битрикс24 (отметьте CRM в правах вебхука)";
        } else if (errCode === "NO_AUTH_FOUND" || response.status === 401) {
          errorText = "Ошибка авторизации: неверный ключ вебхука или пользователь удален в Битрикс24";
        } else if (errCode === "ERROR_METHOD_NOT_FOUND") {
          errorText = "Ошибка Битрикс24: метод не найден. Проверьте формат URL: в адресе обязательно должен быть указан ID пользователя и секретный ключ вебхука (например: /rest/1/код/)";
        } else if (errDesc) {
          errorText = `Ошибка Битрикс24 (${errCode || response.status}): ${errDesc}`;
        } else if (errCode) {
          errorText = `Ошибка Битрикс24: ${errCode}`;
        } else {
          errorText = `Ошибка HTTP ${response.status} от сервера Битрикс24`;
        }

        await this.updateSyncStatus(tenantId, null, errorText);
        return {
          success: false,
          message: errorText,
          error: errorText,
        };
      }

      if (data.result) {
        // Успешная проверка: сбрасываем предыдущую ошибку синхронизации
        await query(
          `UPDATE tenant_bitrix24_configs
           SET last_error = NULL, updated_at = NOW()
           WHERE tenant_id = $1`,
          [tenantId],
        );

        return {
          success: true,
          message: "Подключение к Битрикс24 успешно установлено! Доступ к CRM подтверждён.",
        };
      }

      const unexpectedMsg = "Неожиданный формат ответа от Битрикс24 (поле result отсутствует)";
      await this.updateSyncStatus(tenantId, null, unexpectedMsg);
      return {
        success: false,
        message: unexpectedMsg,
      };
    } catch (err: unknown) {
      let errorMsg: string;
      if (err instanceof Error) {
        if (err.name === "AbortError") {
          errorMsg = "Таймаут соединения: сервер Битрикс24 не ответил за 30 секунд";
        } else {
          const cause = (err as { cause?: { code?: string; message?: string } }).cause;
          const causeCode = cause?.code || "";
          const causeMsg = cause?.message || "";

          if (causeCode === "ENOTFOUND") {
            errorMsg = "Не удалось разрешить домен Битрикс24 (проверьте адрес портала)";
          } else if (causeCode === "ECONNREFUSED") {
            errorMsg = "Сервер Битрикс24 отклонил соединение (порт закрыт)";
          } else if (
            causeCode === "UND_ERR_CONNECT_TIMEOUT" ||
            causeCode === "ETIMEDOUT" ||
            causeMsg.includes("Connect Timeout")
          ) {
            errorMsg = "Таймаут подключения (10 с): сервер Битрикс24 не ответил на попытку соединения. Проверьте доступность портала и адрес вебхука";
          } else if (
            causeCode === "CERT_HAS_EXPIRED" ||
            causeCode === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
            causeCode === "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
          ) {
            errorMsg = `Ошибка SSL-сертификата сервера Битрикс24: ${causeMsg || causeCode}`;
          } else if (err.message === "fetch failed") {
            errorMsg = causeMsg
              ? `Ошибка сетевого подключения к Битрикс24: ${causeMsg}`
              : "Сбой сетевого соединения с Битрикс24 (проверьте доступность портала)";
          } else {
            errorMsg = err.message;
          }
        }
      } else {
        errorMsg = String(err);
      }

      await this.updateSyncStatus(tenantId, null, errorMsg);

      return {
        success: false,
        message:
          errorMsg.startsWith("Сбой") || errorMsg.startsWith("Ошибка") || errorMsg.startsWith("Некорректный") || errorMsg.startsWith("Таймаут")
            ? errorMsg
            : `Сбой проверки вебхука: ${errorMsg}`,
        error: errorMsg,
      };
    }
  }

  /**
   * Запись события исходящей синхронизации в bitrix24_sync_logs (наблюдаемость интеграции).
   * Отказоустойчива: ошибки записи в лог не ломают бизнес-логику отправки лида.
   */
  private async recordSyncLog(params: {
    tenantId: string;
    dealId?: string | null;
    status: Bitrix24SyncStatus;
    bitrixLeadId?: string | null;
    webhookUrl?: string | null;
    requestPayload?: Record<string, unknown> | null;
    responseStatus?: number | null;
    responseBody?: Record<string, unknown> | null;
    errorMessage?: string | null;
    leadSource?: string | null;
    widgetId?: string | null;
  }): Promise<string | null> {
    try {
      const res = await queryOne<{ id: string }>(
        `INSERT INTO bitrix24_sync_logs (
           tenant_id, deal_id, entity_type, direction, status,
           bitrix_lead_id, webhook_url, request_payload, response_status,
           response_body, error_message, lead_source, widget_id, created_at
         )
         VALUES ($1, $2, 'deal', 'outbound', $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
         RETURNING id`,
        [
          params.tenantId,
          safeUuidOrNull(params.dealId),
          params.status,
          params.bitrixLeadId ? String(params.bitrixLeadId) : null,
          params.webhookUrl || null,
          params.requestPayload ? JSON.stringify(params.requestPayload) : null,
          params.responseStatus || null,
          params.responseBody ? JSON.stringify(params.responseBody) : null,
          params.errorMessage || null,
          params.leadSource || null,
          safeUuidOrNull(params.widgetId),
        ],
      );
      return res?.id || null;
    } catch (err) {
      console.warn("[Bitrix24] Failed to record sync log:", err);
      return null;
    }
  }

  /**
   * Отправка реального лида в Битрикс24 при поступлении заявки.
   * Отказоустойчива: никогда не выбрасывает наружу необработанные исключения.
   * Фиксирует подробный аудит-лог в bitrix24_sync_logs на каждом этапе.
   */
  async sendLead(
    tenantId: string,
    leadData: {
      leadId: string;
      title: string;
      contactName?: string | null;
      phone?: string | null;
      email?: string | null;
      yaClientId?: string | null;
      comments?: string | null;
      budget?: number | null;
      currency?: string | null;
      utmTags?: Record<string, string> | null;
      tenantIdentifier?: string;
      source?: string | null;
      sourceMetadata?: Record<string, unknown> | null;
      sourceWidgetId?: string | null;
      contactChannel?: string | null;
      customFields?: Record<string, unknown> | null;
    },
    overrideConfig?: Partial<Bitrix24ConfigDTO>,
  ): Promise<{ success: boolean; leadId?: number | string; skipped?: boolean; error?: string; reason?: string }> {
    let targetUrl: string | null = null;
    let payload: Bitrix24LeadAddRequest | null = null;
    let resolvedSource: LeadSource | "manual" = "manual";
    let effectiveWidgetId: string | null = null;
    let contactId: string | null = null;

    try {
      effectiveWidgetId = leadData.sourceWidgetId ||
        (leadData.sourceMetadata?.widget_id as string | undefined) ||
        (leadData.customFields?.widget_id as string | undefined) ||
        null;

      resolvedSource = resolveLeadSource({
        source: leadData.source,
        sourceMetadata: leadData.sourceMetadata,
        sourceWidgetId: leadData.sourceWidgetId,
        contactChannel: leadData.contactChannel,
        customFields: leadData.customFields,
      });

      let cfg: Bitrix24ConfigDTO;
      if (overrideConfig) {
        const baseCfg = await this.getConfig(tenantId);
        cfg = {
          ...baseCfg,
          ...overrideConfig,
          allowed_sources: (overrideConfig.allowed_sources ?? baseCfg.allowed_sources) as LeadSource[],
          selected_widget_ids: overrideConfig.selected_widget_ids ?? baseCfg.selected_widget_ids,
        };
      } else {
        // Проверяем наличие активных каналов Битрикс24 в tenant_notification_channels
        const channels = await query<{
          id: string;
          destination: string;
          extra_meta: Record<string, unknown>;
        }>(
          `SELECT id, destination, extra_meta
           FROM tenant_notification_channels
           WHERE tenant_id = $1 AND channel_type = 'bitrix24' AND is_active = true
           ORDER BY created_at ASC`,
          [tenantId],
        );

        let matchedChannel = channels.find((c) => {
          const meta = c.extra_meta || {};
          const selWidgets = Array.isArray(meta.selected_widget_ids)
            ? (meta.selected_widget_ids as string[])
            : [];
          if (effectiveWidgetId && selWidgets.length > 0) {
            return selWidgets.includes(effectiveWidgetId);
          }
          return false;
        });

        if (!matchedChannel && channels.length > 0) {
          // Если под конкретный виджет нет отдельного канала, ищем канал со всеми виджетами
          matchedChannel = channels.find((c) => {
            const meta = c.extra_meta || {};
            const selWidgets = Array.isArray(meta.selected_widget_ids)
              ? (meta.selected_widget_ids as string[])
              : [];
            return selWidgets.length === 0;
          }) || channels[0];
        }

        if (matchedChannel) {
          const meta = matchedChannel.extra_meta || {};
          cfg = {
            webhook_url: matchedChannel.destination,
            is_enabled: true,
            allowed_sources: (meta.allowed_sources as LeadSource[]) || ["site_widget"],
            selected_widget_ids: (meta.selected_widget_ids as string[]) || [],
            custom_source_id: (meta.custom_source_id as string) || BITRIX24_SOURCE_ID,
            send_utm_marks: meta.send_utm_marks !== false,
            send_geo_data: meta.send_geo_data !== false,
            last_lead_id: (meta.last_lead_id as string) || null,
            last_sync_at: (meta.last_sync_at as string) || null,
            last_error: (meta.last_error as string) || null,
          };
        } else {
          cfg = await this.getConfig(tenantId);
        }
      }

      if (!cfg.is_enabled || !cfg.webhook_url) {
        return { success: false, skipped: true, reason: "INTEGRATION_DISABLED" };
      }

      if (cfg.allowed_sources && cfg.allowed_sources.length > 0) {
        if (!cfg.allowed_sources.includes(resolvedSource)) {
          const skipReason = `SOURCE_NOT_ALLOWED: ${resolvedSource}`;
          console.log(
            `[Bitrix24] Skipping lead ${leadData.leadId} (tenant: ${tenantId}): source "${resolvedSource}" not in allowed_sources [${cfg.allowed_sources.join(", ")}]`,
          );
          await this.recordSyncLog({
            tenantId,
            dealId: leadData.leadId,
            status: "skipped",
            webhookUrl: cfg.webhook_url,
            errorMessage: skipReason,
            leadSource: resolvedSource,
            widgetId: effectiveWidgetId,
          });
          try {
            await query(
              `INSERT INTO tenant_audit_log (tenant_id, action, entity_type, entity_id, details)
               VALUES ($1, $2, $3, $4, $5)`,
              [
                tenantId,
                "integration.bitrix24.lead_skipped",
                "deal",
                leadData.leadId,
                JSON.stringify({
                  reason: "SOURCE_NOT_ALLOWED",
                  lead_source: resolvedSource,
                  allowed_sources: cfg.allowed_sources,
                }),
              ],
            );
          } catch (auditErr) {
            console.warn("[Bitrix24] Failed to record skip audit log:", auditErr);
          }
          return {
            success: false,
            skipped: true,
            reason: skipReason,
          };
        }
      }

      // 2. Проверка фильтрации по конкретным виджетам тенанта (selected_widget_ids)
      if (resolvedSource === "site_widget" && cfg.selected_widget_ids && cfg.selected_widget_ids.length > 0) {
        if (!effectiveWidgetId || !cfg.selected_widget_ids.includes(effectiveWidgetId)) {
          const skipReason = `WIDGET_NOT_ALLOWED: ${effectiveWidgetId || "none"}`;
          console.log(
            `[Bitrix24] Skipping lead ${leadData.leadId} (tenant: ${tenantId}): widget "${effectiveWidgetId}" not in selected_widget_ids [${cfg.selected_widget_ids.join(", ")}]`,
          );
          await this.recordSyncLog({
            tenantId,
            dealId: leadData.leadId,
            status: "skipped",
            webhookUrl: cfg.webhook_url,
            errorMessage: skipReason,
            leadSource: resolvedSource,
            widgetId: effectiveWidgetId,
          });
          try {
            await query(
              `INSERT INTO tenant_audit_log (tenant_id, action, entity_type, entity_id, details)
               VALUES ($1, $2, $3, $4, $5)`,
              [
                tenantId,
                "integration.bitrix24.lead_skipped",
                "deal",
                leadData.leadId,
                JSON.stringify({
                  reason: "WIDGET_NOT_ALLOWED",
                  widget_id: effectiveWidgetId,
                  selected_widget_ids: cfg.selected_widget_ids,
                }),
              ],
            );
          } catch (auditErr) {
            console.warn("[Bitrix24] Failed to record skip audit log:", auditErr);
          }
          return {
            success: false,
            skipped: true,
            reason: skipReason,
          };
        }
      }

      // 3. Получение названия, домена виджета и contact_id из базы
      let widgetLabel: string | null = null;
      let widgetDomain: string | null = null;
      contactId = null;

      try {
        const dRow = await queryOne<{ contact_id: string }>(
          `SELECT contact_id FROM deals WHERE id = $1 AND tenant_id = $2`,
          [leadData.leadId, tenantId],
        );
        if (dRow?.contact_id) {
          contactId = dRow.contact_id;
        }
      } catch {
        // non-blocking
      }

      if (effectiveWidgetId) {
        try {
          const wRow = await queryOne<{ label: string; external_id: string }>(
            `SELECT label, external_id FROM channel_accounts
             WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
            [effectiveWidgetId, tenantId],
          );
          if (wRow) {
            widgetLabel = wRow.label;
            widgetDomain = wRow.external_id;
          }
        } catch {
          // non-blocking
        }
      }

      // 4. Определение SOURCE_ID (кастомный из настроек тенанта или fallback UC_VWN1ZK)
      const effectiveSourceId = (cfg.custom_source_id && cfg.custom_source_id.trim())
        ? cfg.custom_source_id.trim()
        : BITRIX24_SOURCE_ID;

      // 5. Метаданные страницы и источника
      const meta = leadData.sourceMetadata || {};
      const cf = leadData.customFields || {};

      const pageObj = (meta.page as { url?: string; title?: string; domain?: string } | undefined) || {};
      const pageUrl = pageObj.url || (cf.page_url as string | undefined) || "";
      const referrer = (meta.referrer as string | undefined) || "";

      const sourceDescParts: string[] = [];
      if (widgetLabel) sourceDescParts.push(`Виджет: ${widgetLabel}`);
      if (widgetDomain) sourceDescParts.push(`Сайт: ${widgetDomain}`);
      if (pageUrl) sourceDescParts.push(`URL: ${pageUrl}`);
      if (referrer) sourceDescParts.push(`Referrer: ${referrer}`);
      const sourceDescription = sourceDescParts.length > 0 ? sourceDescParts.join(" | ") : undefined;

      // 6. UTM-метки
      const utmObj = (meta.utm as Record<string, string> | undefined) ||
                     leadData.utmTags ||
                     (cf.utm as Record<string, string> | undefined) ||
                     (cf.utm_tags as Record<string, string> | undefined) ||
                     {};

      const utmSource = cfg.send_utm_marks ? (utmObj.utm_source || utmObj.source) : undefined;
      const utmMedium = cfg.send_utm_marks ? (utmObj.utm_medium || utmObj.medium) : undefined;
      const utmCampaign = cfg.send_utm_marks ? (utmObj.utm_campaign || utmObj.campaign) : undefined;
      const utmContent = cfg.send_utm_marks ? (utmObj.utm_content || utmObj.content) : undefined;
      const utmTerm = cfg.send_utm_marks ? (utmObj.utm_term || utmObj.term) : undefined;

      // 7. Гео-данные и технические метки
      const geoObj = (meta.geo as Record<string, unknown> | undefined) ||
                     (cf.geo as Record<string, unknown> | undefined) ||
                     {};
      const networkObj = (meta.network as Record<string, unknown> | undefined) || {};
      const deviceObj = (meta.device as Record<string, unknown> | undefined) ||
                        (cf.device_info as Record<string, unknown> | undefined) ||
                        {};

      const ip = String(geoObj.ip || networkObj.ip || deviceObj.ip || cf.client_ip || "").trim();
      const city = String(geoObj.city || networkObj.city || "").trim();
      const country = String(geoObj.country || networkObj.country || "").trim();
      const region = String(geoObj.region || networkObj.region || "").trim();
      const isp = String(geoObj.isp || networkObj.isp || "").trim();
      const browser = String(deviceObj.browser || "").trim();
      const os = String(deviceObj.os || "").trim();
      const deviceType = String(deviceObj.deviceType || "").trim();
      const visitCount = meta.visitCount || cf.visit_count;

      // 8. Формирование комментариев со структурированным блоком
      let enrichedComments = leadData.comments ? leadData.comments.trim() : "";

      if (cfg.send_geo_data) {
        const visitDetails: string[] = [];
        if (widgetLabel) visitDetails.push(`Виджет: ${widgetLabel}${widgetDomain ? ` (${widgetDomain})` : ""}`);
        if (pageUrl) visitDetails.push(`Страница заявки: ${pageUrl}`);
        if (referrer) visitDetails.push(`Источник перехода (Referrer): ${referrer}`);

        const locParts: string[] = [];
        if (city) locParts.push(city);
        if (region) locParts.push(region);
        if (country) locParts.push(country);
        if (locParts.length > 0) {
          visitDetails.push(`Геолокация: ${locParts.join(", ")}${isp ? ` (Провайдер: ${isp})` : ""}`);
        }

        if (ip) visitDetails.push(`IP-адрес: ${ip}`);

        const devParts: string[] = [];
        if (deviceType) devParts.push(deviceType);
        if (browser && browser !== "Неизвестно") devParts.push(browser);
        if (os && os !== "Неизвестно") devParts.push(os);
        if (devParts.length > 0) {
          visitDetails.push(`Устройство: ${devParts.join(" / ")}`);
        }

        if (visitCount) visitDetails.push(`Визитов на сайте: ${visitCount}`);
        if (leadData.yaClientId) visitDetails.push(`Яндекс Client ID (CID): ${leadData.yaClientId}`);

        const utmSummaryParts: string[] = [];
        if (utmSource) utmSummaryParts.push(`source=${utmSource}`);
        if (utmMedium) utmSummaryParts.push(`medium=${utmMedium}`);
        if (utmCampaign) utmSummaryParts.push(`campaign=${utmCampaign}`);
        if (utmContent) utmSummaryParts.push(`content=${utmContent}`);
        if (utmTerm) utmSummaryParts.push(`term=${utmTerm}`);
        if (utmSummaryParts.length > 0) {
          visitDetails.push(`UTM-метки: ${utmSummaryParts.join(", ")}`);
        }

        if (visitDetails.length > 0) {
          enrichedComments = (enrichedComments ? `${enrichedComments}\n\n` : "") +
            "--- Данные визита и источник (GetVoxly) ---\n" +
            visitDetails.join("\n");
        }
      }

      // 9. Название лида с указанием виджета
      const widgetPart = widgetLabel ? ` [Виджет: ${widgetLabel}]` : "";
      const leadTitle = `Заявка с сайта [${leadData.tenantIdentifier || "getvoxly"}]${widgetPart} — ${leadData.contactName || "Клиент"}`;

      const phoneList = leadData.phone && leadData.phone.trim()
        ? [{ VALUE: leadData.phone.trim(), VALUE_TYPE: "WORK" as const }]
        : undefined;

      const emailList = leadData.email && leadData.email.trim()
        ? [{ VALUE: leadData.email.trim(), VALUE_TYPE: "WORK" as const }]
        : undefined;

      payload = {
        fields: {
          TITLE: leadTitle,
          NAME: leadData.contactName || "Клиент",
          PHONE: phoneList,
          EMAIL: emailList,
          SOURCE_ID: effectiveSourceId,
          SOURCE_DESCRIPTION: sourceDescription,
          UF_CRM_YA_CID: leadData.yaClientId ? String(leadData.yaClientId).trim() : undefined,
          COMMENTS: enrichedComments || undefined,
          STATUS_ID: "NEW",
          OPPORTUNITY: leadData.budget ?? undefined,
          CURRENCY_ID: leadData.currency ?? "RUB",
          UTM_SOURCE: utmSource,
          UTM_MEDIUM: utmMedium,
          UTM_CAMPAIGN: utmCampaign,
          UTM_CONTENT: utmContent,
          UTM_TERM: utmTerm,
        },
        params: {
          REGISTER_SONET_EVENT: "Y",
        },
      };

      targetUrl = normalizeBitrixWebhookUrl(cfg.webhook_url, "crm.lead.add.json");

      // Проверка идемпотентности: если лид уже был успешно отправлен на этот URL
      const existingSuccess = await queryOne<{ id: string; bitrix_lead_id: string }>(
        `SELECT id, bitrix_lead_id FROM bitrix24_sync_logs
         WHERE tenant_id = $1 AND deal_id = $2 AND webhook_url = $3 AND status = 'success'
         ORDER BY created_at DESC LIMIT 1`,
        [tenantId, leadData.leadId, targetUrl],
      );
      if (existingSuccess?.bitrix_lead_id) {
        console.log(
          `[Bitrix24] Lead ${leadData.leadId} was already exported to ${targetUrl} (Bitrix ID: ${existingSuccess.bitrix_lead_id})`,
        );
        return { success: true, leadId: existingSuccess.bitrix_lead_id };
      }

      // Отказоустойчивая отправка с повторными попытками (до 3 попыток с exponential backoff)
      const MAX_RETRIES = 3;
      let lastError: Error | null = null;
      let response: Response | null = null;
      let rawText = "";
      let data: Bitrix24LeadAddResponse | null = null;

      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), BITRIX24_SEND_LEAD_TIMEOUT_MS);

        try {
          response = await fetch(targetUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "User-Agent": "GetVoxly-CRM/1.0",
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
          });

          clearTimeout(timeoutId);

          rawText = await response.text();
          try {
            data = JSON.parse(rawText) as Bitrix24LeadAddResponse;
          } catch {
            data = null;
          }

          if (response.status < 500) {
            lastError = null;
            break;
          } else {
            lastError = new Error(`Сервер Битрикс24 вернул ошибку HTTP ${response.status}: ${rawText.slice(0, 150)}`);
          }
        } catch (fetchErr: unknown) {
          clearTimeout(timeoutId);
          lastError = fetchErr instanceof Error ? fetchErr : new Error(String(fetchErr));
          console.warn(
            `[Bitrix24] Attempt ${attempt}/${MAX_RETRIES} to send lead ${leadData.leadId} to ${targetUrl} failed: ${lastError.message}`,
          );
          if (lastError.name === "AbortError") {
            // При таймауте не повторяем crm.lead.add в том же цикле, чтобы не создать дубль лида в Битрикс24
            break;
          }
          if (attempt < MAX_RETRIES) {
            await new Promise((resolve) => setTimeout(resolve, attempt * 1000 + Math.floor(Math.random() * 500)));
          }
        }
      }

      if (lastError || !response || !data) {
        let errorMsg = lastError ? lastError.message : "Не удалось связаться с сервером Битрикс24";
        if (lastError && lastError.name === "AbortError") {
          errorMsg = "Таймаут соединения с Битрикс24 (60 с)";
        } else if (errorMsg === "fetch failed") {
          const cause = (lastError as { cause?: { message?: string } })?.cause?.message;
          errorMsg = cause ? `Ошибка сетевого подключения к Битрикс24: ${cause}` : "Сбой сетевого соединения с Битрикс24";
        }
        throw new Error(errorMsg);
      }

      if (!response.ok || data.error) {
        const errorText = data.error_description || data.error || `HTTP ${response.status}`;
        console.warn(`[Bitrix24] Failed to send lead ${leadData.leadId}: ${errorText}`);
        await this.updateSyncStatus(tenantId, null, errorText);
        await this.recordSyncLog({
          tenantId,
          dealId: leadData.leadId,
          status: "error",
          webhookUrl: targetUrl,
          requestPayload: payload as unknown as Record<string, unknown>,
          responseStatus: response.status,
          responseBody: data as unknown as Record<string, unknown>,
          errorMessage: errorText,
          leadSource: resolvedSource,
          widgetId: effectiveWidgetId,
        });

        // Запись ошибки в timeline активности сделки
        if (contactId) {
          try {
            await query(
              `INSERT INTO contact_activities (
                 tenant_id, contact_id, deal_id, activity_channel, activity_kind, direction, title, payload
               )
               VALUES ($1, $2, $3, 'bitrix24', 'crm_export', 'outbound', $4, $5)`,
              [
                tenantId,
                contactId,
                leadData.leadId,
                "Ошибка экспорта в Битрикс24",
                JSON.stringify({
                  status: "error",
                  error: errorText,
                  webhook_url: targetUrl,
                  widget_id: effectiveWidgetId,
                }),
              ],
            );
          } catch {}
        }

        return { success: false, error: errorText };
      }

      if (data.result) {
        console.log(`[Bitrix24] Lead ${leadData.leadId} successfully exported to Bitrix24 with ID: ${data.result}`);
        await this.updateSyncStatus(tenantId, String(data.result), null);
        await this.recordSyncLog({
          tenantId,
          dealId: leadData.leadId,
          status: "success",
          bitrixLeadId: String(data.result),
          webhookUrl: targetUrl,
          requestPayload: payload as unknown as Record<string, unknown>,
          responseStatus: response.status,
          responseBody: data as unknown as Record<string, unknown>,
          leadSource: resolvedSource,
          widgetId: effectiveWidgetId,
        });

        // Запись успешной синхронизации в timeline активности сделки
        if (contactId) {
          try {
            await query(
              `INSERT INTO contact_activities (
                 tenant_id, contact_id, deal_id, activity_channel, activity_kind, direction, title, payload
               )
               VALUES ($1, $2, $3, 'bitrix24', 'crm_export', 'outbound', $4, $5)`,
              [
                tenantId,
                contactId,
                leadData.leadId,
                `Экспорт в Битрикс24 (Лид #${data.result})`,
                JSON.stringify({
                  status: "success",
                  bitrix_lead_id: String(data.result),
                  webhook_url: targetUrl,
                  custom_source_id: effectiveSourceId,
                  widget_id: effectiveWidgetId,
                }),
              ],
            );
          } catch {}
        }

        // Сохранение внешнего ID лида в custom_fields сделки
        try {
          await query(
            `UPDATE deals
             SET custom_fields = jsonb_set(
               jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{bitrix24_lead_id}', $2::jsonb),
               '{bitrix24_synced_at}', $3::jsonb
             ),
             updated_at = NOW()
             WHERE tenant_id = $1 AND id = $4`,
            [
              tenantId,
              JSON.stringify(String(data.result)),
              JSON.stringify(new Date().toISOString()),
              leadData.leadId,
            ],
          );
        } catch {}

        return { success: true, leadId: data.result };
      }

      await this.recordSyncLog({
        tenantId,
        dealId: leadData.leadId,
        status: "error",
        webhookUrl: targetUrl,
        requestPayload: payload as unknown as Record<string, unknown>,
        responseStatus: response.status,
        responseBody: data as unknown as Record<string, unknown>,
        errorMessage: "Ответ без ID лида",
        leadSource: resolvedSource,
        widgetId: effectiveWidgetId,
      });
      return { success: false, error: "Ответ без ID лида" };
    } catch (err: unknown) {
      let errorMsg: string;
      if (err instanceof Error) {
        if (err.name === "AbortError") {
          errorMsg = "Таймаут соединения с Битрикс24 (60 с)";
        } else {
          const cause = (err as { cause?: { code?: string; message?: string } }).cause;
          const causeMsg = cause?.message || "";
          if (err.message === "fetch failed") {
            errorMsg = causeMsg
              ? `Ошибка сетевого подключения к Битрикс24: ${causeMsg}`
              : "Сбой сетевого соединения с Битрикс24 (проверьте доступность портала)";
          } else {
            errorMsg = err.message;
          }
        }
      } else {
        errorMsg = String(err);
      }

      console.warn(`[Bitrix24] Exception dispatching lead ${leadData.leadId}: ${errorMsg}`);
      await this.updateSyncStatus(tenantId, null, errorMsg);
      await this.recordSyncLog({
        tenantId,
        dealId: leadData.leadId,
        status: "error",
        webhookUrl: targetUrl,
        requestPayload: payload as unknown as Record<string, unknown>,
        errorMessage: errorMsg,
        leadSource: resolvedSource,
        widgetId: effectiveWidgetId,
      });

      // Запись сбоя в timeline активности сделки
      if (contactId) {
        try {
          await query(
            `INSERT INTO contact_activities (
               tenant_id, contact_id, deal_id, activity_channel, activity_kind, direction, title, payload
             )
             VALUES ($1, $2, $3, 'bitrix24', 'crm_export', 'outbound', $4, $5)`,
            [
              tenantId,
              contactId,
              leadData.leadId,
              "Сбой отправки в Битрикс24",
              JSON.stringify({
                status: "error",
                error: errorMsg,
                webhook_url: targetUrl,
                widget_id: effectiveWidgetId,
              }),
            ],
          );
        } catch {}
      }

      return { success: false, error: errorMsg };
    }
  }

  /**
   * Получение журнала синхронизации сделок с Битрикс24 для тенанта
   * с фильтрами статуса, поиском и сводными счётчиками.
   */
  async getSyncLogs(
    tenantId: string,
    limit = 50,
    offset = 0,
    options?: {
      status?: Bitrix24SyncLogFilter;
      search?: string;
      sourceId?: string;
      sortBy?: Bitrix24SyncLogSortKey;
      sortDir?: "asc" | "desc";
    },
  ): Promise<{ logs: Bitrix24SyncLogDTO[]; total: number; summary: Bitrix24SyncLogsSummary }> {
    const safeLimit = Math.min(Math.max(1, Number.isFinite(limit) ? limit : 50), 100);
    const safeOffset = Math.max(0, Number.isFinite(offset) ? offset : 0);
    const filterStatus: Bitrix24SyncLogFilter = options?.status ?? "all";
    const search = options?.search?.trim() || "";
    const sourceId = options?.sourceId?.trim() || "";
    const sortDirection = options?.sortDir === "asc" ? "ASC" : "DESC";
    const sortExpression = SYNC_LOG_SORT_SQL[options?.sortBy ?? "created_at"] ?? SYNC_LOG_SORT_SQL.created_at;

    const summaryRow = await queryOne<{
      sent_count: string;
      failed_count: string;
      pending_count: string;
      skipped_count: string;
    }>(
      `SELECT
         (SELECT COUNT(DISTINCT COALESCE(deal_id::text, id::text))
          FROM bitrix24_sync_logs
          WHERE tenant_id = $1 AND status = 'success')::text AS sent_count,
         (SELECT COUNT(DISTINCT COALESCE(l.deal_id::text, l.id::text))
          FROM bitrix24_sync_logs l
          WHERE l.tenant_id = $1
            AND l.status = 'error'
            AND (
              l.deal_id IS NULL OR NOT EXISTS (
                SELECT 1 FROM bitrix24_sync_logs ok
                WHERE ok.tenant_id = $1 AND ok.deal_id = l.deal_id AND ok.status = 'success'
              )
            ))::text AS failed_count,
         (SELECT COUNT(DISTINCT p.deal_key)
          FROM (
            SELECT COALESCE(deal_id::text, id::text) AS deal_key
            FROM bitrix24_sync_logs
            WHERE tenant_id = $1 AND status = 'pending'
            UNION
            SELECT nd.deal_id::text AS deal_key
            FROM lead_notification_deliveries nd
            WHERE nd.tenant_id = $1
              AND nd.status = 'pending'
              AND NOT EXISTS (
                SELECT 1 FROM bitrix24_sync_logs ok
                WHERE ok.tenant_id = $1 AND ok.deal_id = nd.deal_id AND ok.status IN ('success', 'error')
              )
          ) p)::text AS pending_count,
         (SELECT COUNT(*)
          FROM bitrix24_sync_logs
          WHERE tenant_id = $1 AND status = 'skipped')::text AS skipped_count`,
      [tenantId],
    );

    const summary: Bitrix24SyncLogsSummary = {
      sent: parseInt(summaryRow?.sent_count || "0", 10) || 0,
      failed: parseInt(summaryRow?.failed_count || "0", 10) || 0,
      pending: parseInt(summaryRow?.pending_count || "0", 10) || 0,
      skipped: parseInt(summaryRow?.skipped_count || "0", 10) || 0,
      total: 0,
    };
    summary.total = summary.sent + summary.failed + summary.pending;

    const logsColumns = `
         l.id::text AS id,
         l.deal_id,
         d.title AS deal_title,
         NULLIF(TRIM(CONCAT_WS(' ', c.first_name, c.last_name)), '') AS contact_name,
         COALESCE(NULLIF(TRIM(c.phone), ''), d.custom_fields->>'phone') AS contact_phone,
         s.name AS stage_name,
         l.status,
         l.bitrix_lead_id,
         l.response_status,
         l.error_message,
         l.lead_source,
         ca.label AS widget_name,
         l.request_payload->'fields'->>'SOURCE_ID' AS source_id,
         l.webhook_url,
         l.request_payload,
         l.response_body,
         l.created_at,
         CASE WHEN l.status = 'error' THEN (
           SELECT ok.bitrix_lead_id FROM bitrix24_sync_logs ok
           WHERE ok.tenant_id = l.tenant_id AND ok.deal_id = l.deal_id AND ok.status = 'success'
           ORDER BY ok.created_at DESC LIMIT 1
         ) END AS resolved_lead_id`;

    const logsJoins = `
       FROM bitrix24_sync_logs l
       LEFT JOIN deals d ON d.id = l.deal_id AND d.tenant_id = l.tenant_id
       LEFT JOIN contacts c ON c.id = d.contact_id AND c.tenant_id = l.tenant_id
       LEFT JOIN stages s ON s.id = d.stage_id
       LEFT JOIN channel_accounts ca ON ca.id = l.widget_id AND ca.tenant_id = l.tenant_id`;

    const pendingDeliveriesSelect = `
       SELECT
         nd.id::text AS id,
         nd.deal_id,
         d.title AS deal_title,
         NULLIF(TRIM(CONCAT_WS(' ', c.first_name, c.last_name)), '') AS contact_name,
         COALESCE(NULLIF(TRIM(c.phone), ''), d.custom_fields->>'phone') AS contact_phone,
         s.name AS stage_name,
         'pending'::varchar(32) AS status,
         NULL::varchar(64) AS bitrix_lead_id,
         NULL::integer AS response_status,
         COALESCE(nd.last_error, 'Ожидает отправки в очереди доставки') AS error_message,
         COALESCE(d.source_metadata->>'source', c.channel, 'site_widget')::varchar(64) AS lead_source,
         ca.label AS widget_name,
         NULL::text AS source_id,
         NULL::text AS webhook_url,
         NULL::jsonb AS request_payload,
         NULL::jsonb AS response_body,
         nd.created_at,
         NULL::varchar(64) AS resolved_lead_id
       FROM lead_notification_deliveries nd
       LEFT JOIN deals d ON d.id = nd.deal_id AND d.tenant_id = nd.tenant_id
       LEFT JOIN contacts c ON c.id = d.contact_id AND c.tenant_id = nd.tenant_id
       LEFT JOIN stages s ON s.id = d.stage_id
       LEFT JOIN channel_accounts ca ON ca.id = d.source_widget_id AND ca.tenant_id = nd.tenant_id
       WHERE nd.tenant_id = $1
         AND nd.status = 'pending'
         AND NOT EXISTS (
           SELECT 1 FROM bitrix24_sync_logs ok
           WHERE ok.tenant_id = $1 AND ok.deal_id = nd.deal_id AND ok.status IN ('success', 'error', 'pending')
         )`;

    let baseSql: string;
    if (filterStatus === "sent") {
      baseSql = `SELECT ${logsColumns} ${logsJoins} WHERE l.tenant_id = $1 AND l.status = 'success'`;
    } else if (filterStatus === "failed") {
      baseSql = `
        SELECT * FROM (
          SELECT DISTINCT ON (COALESCE(l.deal_id::text, l.id::text))
            ${logsColumns}
          ${logsJoins}
          WHERE l.tenant_id = $1
            AND l.status = 'error'
            AND (
              l.deal_id IS NULL OR NOT EXISTS (
                SELECT 1 FROM bitrix24_sync_logs ok
                WHERE ok.tenant_id = $1 AND ok.deal_id = l.deal_id AND ok.status = 'success'
              )
            )
          ORDER BY COALESCE(l.deal_id::text, l.id::text), l.created_at DESC
        ) failed_rows`;
    } else if (filterStatus === "pending") {
      baseSql = `
        SELECT ${logsColumns} ${logsJoins} WHERE l.tenant_id = $1 AND l.status = 'pending'
        UNION ALL
        ${pendingDeliveriesSelect}`;
    } else if (filterStatus === "skipped") {
      baseSql = `SELECT ${logsColumns} ${logsJoins} WHERE l.tenant_id = $1 AND l.status = 'skipped'`;
    } else {
      baseSql = `
        SELECT ${logsColumns} ${logsJoins} WHERE l.tenant_id = $1 AND l.status IN ('success', 'error', 'pending')
        UNION ALL
        ${pendingDeliveriesSelect}`;
    }

    const filterConditions: string[] = [];
    const filterParams: Array<string | number> = [tenantId];

    if (sourceId) {
      filterParams.push(sourceId);
      filterConditions.push(`entries.source_id = $${filterParams.length}`);
    }
    if (search) {
      filterParams.push(`%${search}%`);
      const pIdx = filterParams.length;
      filterConditions.push(
        `(COALESCE(entries.deal_title, '') ILIKE $${pIdx}
          OR COALESCE(entries.contact_name, '') ILIKE $${pIdx}
          OR COALESCE(entries.contact_phone, '') ILIKE $${pIdx}
          OR COALESCE(entries.bitrix_lead_id, '') ILIKE $${pIdx}
          OR COALESCE(entries.error_message, '') ILIKE $${pIdx}
          OR COALESCE(entries.source_id, '') ILIKE $${pIdx})`,
      );
    }

    const whereClause = filterConditions.length > 0 ? `WHERE ${filterConditions.join(" AND ")}` : "";

    const countRow = await queryOne<{ count: string }>(
      `WITH entries AS (${baseSql})
       SELECT COUNT(*)::text AS count FROM entries ${whereClause}`,
      filterParams,
    );
    const total = parseInt(countRow?.count || "0", 10) || 0;

    const limitIdx = filterParams.length + 1;
    const offsetIdx = filterParams.length + 2;

    const rows = await query<{
      id: string;
      deal_id: string | null;
      deal_title: string | null;
      contact_name: string | null;
      contact_phone: string | null;
      stage_name: string | null;
      status: string;
      bitrix_lead_id: string | null;
      response_status: number | null;
      error_message: string | null;
      lead_source: string | null;
      widget_name: string | null;
      source_id: string | null;
      webhook_url: string | null;
      request_payload: Record<string, unknown> | null;
      response_body: Record<string, unknown> | null;
      created_at: Date | string;
      resolved_lead_id: string | null;
    }>(
      `WITH entries AS (${baseSql})
       SELECT * FROM entries
       ${whereClause}
       ORDER BY ${sortExpression} ${sortDirection} NULLS LAST, created_at DESC, id DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      [...filterParams, safeLimit, safeOffset],
    );

    const safeRows = Array.isArray(rows) ? rows : [];
    const logs: Bitrix24SyncLogDTO[] = safeRows.map((r) => {
      const normalizedStatus = (r.status || "pending") as Bitrix24SyncStatus;
      const fieldsObj =
        r.request_payload &&
        typeof r.request_payload === "object" &&
        "fields" in r.request_payload &&
        r.request_payload.fields &&
        typeof r.request_payload.fields === "object"
          ? (r.request_payload.fields as Record<string, unknown>)
          : null;
      const fallbackSourceId =
        fieldsObj && typeof fieldsObj.SOURCE_ID === "string" ? fieldsObj.SOURCE_ID : null;

      return {
        id: r.id,
        deal_id: r.deal_id,
        deal_title: r.deal_title,
        contact_name: r.contact_name,
        contact_phone: r.contact_phone,
        status: normalizedStatus,
        delivery_status: mapDeliveryStatus(normalizedStatus),
        stage_name: r.stage_name ?? null,
        source_id: r.source_id ?? fallbackSourceId,
        channel_domain: extractWebhookDomain(r.webhook_url),
        resolved_lead_id: r.resolved_lead_id ?? null,
        bitrix_lead_id: r.bitrix_lead_id,
        response_status: r.response_status,
        error_message: r.error_message,
        lead_source: r.lead_source,
        widget_name: r.widget_name,
        request_payload: r.request_payload,
        response_body: r.response_body,
        created_at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      };
    });

    return { logs, total, summary };
  }

  /**
   * Статистика доставки по каналам Битрикс24 (группировка по SOURCE_ID из payload лога).
   * `sent` — уникальные сделки с успешной отправкой, `failed` — сделки с ошибкой и без единого успеха
   * (они автоматически повторяются фоновым процессом).
   */
  async getChannelStats(tenantId: string): Promise<Bitrix24ChannelStats[]> {
    const sentRows = await query<{ source_id: string | null; sent: string; last_sent_at: Date | string | null }>(
      `SELECT COALESCE(request_payload->'fields'->>'SOURCE_ID', '') AS source_id,
              COUNT(DISTINCT deal_id)::text AS sent,
              MAX(created_at) AS last_sent_at
       FROM bitrix24_sync_logs
       WHERE tenant_id = $1 AND status = 'success' AND deal_id IS NOT NULL
       GROUP BY 1`,
      [tenantId],
    );

    const failedRows = await query<{ source_id: string | null; failed: string; last_error_at: Date | string | null }>(
      `SELECT source_id, COUNT(*)::text AS failed, MAX(created_at) AS last_error_at
       FROM (
         SELECT DISTINCT ON (l.deal_id)
                COALESCE(l.request_payload->'fields'->>'SOURCE_ID', '') AS source_id,
                l.created_at
         FROM bitrix24_sync_logs l
         WHERE l.tenant_id = $1
           AND l.status = 'error'
           AND l.deal_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM bitrix24_sync_logs ok
             WHERE ok.tenant_id = $1 AND ok.deal_id = l.deal_id AND ok.status = 'success'
           )
         ORDER BY l.deal_id, l.created_at DESC
       ) latest_errors
       GROUP BY source_id`,
      [tenantId],
    );

    const toIso = (value: Date | string | null): string | null => {
      if (!value) return null;
      return value instanceof Date ? value.toISOString() : String(value);
    };

    const bySource = new Map<string, Bitrix24ChannelStats>();
    const ensure = (sourceId: string): Bitrix24ChannelStats => {
      let entry = bySource.get(sourceId);
      if (!entry) {
        entry = { source_id: sourceId, sent: 0, failed: 0, last_sent_at: null, last_error_at: null };
        bySource.set(sourceId, entry);
      }
      return entry;
    };

    for (const r of Array.isArray(sentRows) ? sentRows : []) {
      const entry = ensure(r.source_id ?? "");
      entry.sent = parseInt(r.sent, 10) || 0;
      entry.last_sent_at = toIso(r.last_sent_at);
    }
    for (const r of Array.isArray(failedRows) ? failedRows : []) {
      const entry = ensure(r.source_id ?? "");
      entry.failed = parseInt(r.failed, 10) || 0;
      entry.last_error_at = toIso(r.last_error_at);
    }

    return Array.from(bySource.values());
  }

  /**
   * Сделки во всех тенантах, которые не удалось отправить в Битрикс24 и пора повторить.
   *
   * Интервал между попытками растёт экспоненциально (5, 10, 20, 40 минут) и ограничен 60 минутами:
   * повторы продолжаются, пока сделка не уйдёт. Сделка исключается, если после последней
   * ошибки появилась запись `skipped` (повтор отфильтрован настройками канала) — тогда отправка
   * больше не требуется.
   */
  async findDueFailedLeads(
    limit = 8,
    now: Date = new Date(),
  ): Promise<Array<{ tenantId: string; dealId: string; attempts: number }>> {
    const rows = await runWithPlatformScope(() =>
      query<{
        tenant_id: string;
        deal_id: string;
        attempts: string;
        last_error_at: Date | string;
        last_skipped_at: Date | string | null;
        timeout_attempts: string;
        last_error_message: string | null;
      }>(
        `SELECT l.tenant_id,
                l.deal_id,
                COUNT(*) FILTER (WHERE l.status = 'error')::text AS attempts,
                MAX(l.created_at) FILTER (WHERE l.status = 'error') AS last_error_at,
                MAX(l.created_at) FILTER (WHERE l.status = 'skipped') AS last_skipped_at,
                COUNT(*) FILTER (WHERE l.status = 'error' AND l.error_message ILIKE 'Таймаут соединения%')::text AS timeout_attempts,
                (array_agg(l.error_message ORDER BY l.created_at DESC) FILTER (WHERE l.status = 'error'))[1] AS last_error_message
         FROM bitrix24_sync_logs l
         JOIN deals d ON d.id = l.deal_id AND d.tenant_id = l.tenant_id AND d.deleted_at IS NULL
         WHERE l.deal_id IS NOT NULL
         GROUP BY l.tenant_id, l.deal_id
         HAVING COUNT(*) FILTER (WHERE l.status = 'success') = 0
            AND COUNT(*) FILTER (WHERE l.status = 'error') > 0
         ORDER BY MAX(l.created_at) FILTER (WHERE l.status = 'error') ASC
         LIMIT 200`,
      ),
    );

    const due: Array<{ tenantId: string; dealId: string; attempts: number }> = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      const attempts = parseInt(row.attempts, 10) || 1;
      const lastErrorMs = new Date(row.last_error_at).getTime();
      if (!Number.isFinite(lastErrorMs)) continue;

      if (row.last_skipped_at) {
        const skippedMs = new Date(row.last_skipped_at).getTime();
        if (Number.isFinite(skippedMs) && skippedMs - lastErrorMs > RETRY_ABANDON_SKIP_GAP_MS) {
          continue;
        }
      }

      const lastWasTimeout = (row.last_error_message ?? "").startsWith("Таймаут соединения");
      const timeoutAttempts = parseInt(row.timeout_attempts, 10) || 0;
      if (lastWasTimeout && timeoutAttempts > MAX_TIMEOUT_AUTO_ATTEMPTS) continue;

      let intervalMs = Math.min(
        RETRY_MAX_INTERVAL_MS,
        RETRY_BASE_INTERVAL_MS * 2 ** Math.min(Math.max(attempts - 1, 0), 10),
      );
      if (lastWasTimeout) intervalMs = Math.max(intervalMs, RETRY_TIMEOUT_MIN_INTERVAL_MS);
      if (now.getTime() - lastErrorMs < intervalMs) continue;

      due.push({ tenantId: row.tenant_id, dealId: row.deal_id, attempts });
      if (due.length >= limit) break;
    }
    return due;
  }

  /**
   * Повторная отправка сделки в Битрикс24 по ID лога или сделки.
   * Одновременный повтор той же сделки (кнопка + фоновый процесс) пропускается, чтобы не создать дубль лида.
   */
  async retryLeadSync(
    tenantId: string,
    logOrDealId: string,
    preferredChannelId?: string,
  ): Promise<{ success: boolean; leadId?: number | string; error?: string; skipped?: boolean }> {
    const lockKey = `${tenantId}:${logOrDealId}`;
    if (retryInFlight.has(lockKey)) {
      return { success: false, skipped: true, error: "Повторная отправка этой сделки уже выполняется" };
    }
    retryInFlight.add(lockKey);
    try {
      return await this.executeRetryLeadSync(tenantId, logOrDealId, preferredChannelId);
    } finally {
      retryInFlight.delete(lockKey);
    }
  }

  private async executeRetryLeadSync(
    tenantId: string,
    logOrDealId: string,
    preferredChannelId?: string,
  ): Promise<{ success: boolean; leadId?: number | string; error?: string; skipped?: boolean }> {
    let targetDealId = logOrDealId;
    let fallbackWidgetId: string | null = null;
    const logRow = await queryOne<{ deal_id: string; widget_id: string | null }>(
      `SELECT deal_id, widget_id FROM bitrix24_sync_logs WHERE id = $1 AND tenant_id = $2`,
      [logOrDealId, tenantId],
    );
    if (logRow?.deal_id) {
      targetDealId = logRow.deal_id;
      fallbackWidgetId = logRow.widget_id;
    }

    const deal = await queryOne<{
      id: string;
      tenant_id: string;
      title: string;
      description: string | null;
      budget: number | string | null;
      currency: string | null;
      custom_fields: Record<string, unknown> | null;
      source_metadata: Record<string, unknown> | null;
      source_widget_id: string | null;
      contact_id: string | null;
      contact_first_name: string | null;
      contact_last_name: string | null;
      contact_phone: string | null;
      contact_email: string | null;
      contact_channel: string | null;
      tenant_name: string;
      tenant_slug: string;
    }>(
      `SELECT d.id, d.tenant_id, d.title, d.description, d.budget, d.currency,
              d.custom_fields, d.source_metadata, d.source_widget_id,
              c.id AS contact_id, c.first_name AS contact_first_name, c.last_name AS contact_last_name,
              c.phone AS contact_phone, c.email AS contact_email, c.channel AS contact_channel,
              t.name AS tenant_name, t.slug AS tenant_slug
       FROM deals d
       JOIN tenants t ON t.id = d.tenant_id
       LEFT JOIN contacts c ON c.id = d.contact_id AND c.tenant_id = d.tenant_id
       WHERE d.tenant_id = $1 AND d.id = $2 AND d.deleted_at IS NULL`,
      [tenantId, targetDealId],
    );

    if (!deal) {
      throw new AppError(404, "DEAL_NOT_FOUND", "Сделка не найдена для повторной отправки в Битрикс24");
    }

    const contactNameParts = [deal.contact_first_name, deal.contact_last_name].filter(Boolean);
    const contactName = contactNameParts.length > 0 ? contactNameParts.join(" ") : null;
    const customFields = deal.custom_fields || {};
    const phone = deal.contact_phone || (customFields.phone as string | undefined) || null;
    const email = deal.contact_email || (customFields.email as string | undefined) || null;
    const yaClientId =
      (customFields.ym_uid as string) ||
      (customFields.ym_client_id as string) ||
      (customFields.ya_client_id as string) ||
      (customFields.yandex_client_id as string) ||
      (customFields.ya_cid as string) ||
      null;

    const effectiveWidgetId = deal.source_widget_id || fallbackWidgetId;

    const leadPayload = {
      leadId: deal.id,
      title: deal.title,
      contactName,
      phone,
      email,
      yaClientId,
      comments: deal.description || null,
      budget: deal.budget ? Number(deal.budget) : null,
      currency: deal.currency || "RUB",
      utmTags: (customFields.utm_tags as Record<string, string>) || null,
      tenantIdentifier: deal.tenant_slug || deal.tenant_name || "getvoxly",
      sourceMetadata: deal.source_metadata,
      sourceWidgetId: effectiveWidgetId,
      contactChannel: deal.contact_channel,
      customFields,
    };

    // Проверяем каналы Битрикс24 в tenant_notification_channels для выбора правильного вебхука и SOURCE_ID
    const configuredChannels = await query<{
      id: string;
      destination: string;
      extra_meta: Record<string, unknown>;
    }>(
      `SELECT id, destination, extra_meta
       FROM tenant_notification_channels
       WHERE tenant_id = $1 AND channel_type = 'bitrix24' AND is_active = true
       ORDER BY created_at ASC`,
      [tenantId],
    );

    if (configuredChannels.length > 0) {
      let targetChannel = preferredChannelId
        ? configuredChannels.find((c) => c.id === preferredChannelId)
        : undefined;

      if (!targetChannel) {
        targetChannel = configuredChannels.find((c) => {
          const meta = c.extra_meta || {};
          const wids = Array.isArray(meta.selected_widget_ids)
            ? (meta.selected_widget_ids as string[])
            : [];
          return effectiveWidgetId && wids.includes(effectiveWidgetId);
        });
      }

      if (!targetChannel) {
        targetChannel = configuredChannels.find((c) => {
          const meta = c.extra_meta || {};
          const wids = Array.isArray(meta.selected_widget_ids)
            ? (meta.selected_widget_ids as string[])
            : [];
          return wids.length === 0;
        });
      }

      if (!targetChannel) {
        targetChannel = configuredChannels[0];
      }

      if (targetChannel) {
        const meta = targetChannel.extra_meta || {};
        const allowedSources = Array.isArray(meta.allowed_sources)
          ? (meta.allowed_sources as LeadSource[])
          : [];
        const selectedWidgets = Array.isArray(meta.selected_widget_ids)
          ? (meta.selected_widget_ids as string[])
          : [];
        const customSourceId =
          typeof meta.custom_source_id === "string" && meta.custom_source_id.trim()
            ? meta.custom_source_id.trim()
            : BITRIX24_SOURCE_ID;

        const res = await this.sendLead(tenantId, leadPayload, {
          webhook_url: targetChannel.destination,
          is_enabled: true,
          allowed_sources: allowedSources,
          selected_widget_ids: selectedWidgets,
          custom_source_id: customSourceId,
          send_utm_marks: meta.send_utm_marks !== false,
          send_geo_data: meta.send_geo_data !== false,
        });

        if (res.success && res.leadId) {
          try {
            await query(
              `UPDATE tenant_notification_channels
               SET extra_meta = extra_meta || $3::jsonb, updated_at = NOW()
               WHERE tenant_id = $1 AND id = $2`,
              [
                tenantId,
                targetChannel.id,
                JSON.stringify({
                  last_lead_id: String(res.leadId),
                  last_sync_at: new Date().toISOString(),
                  last_error: null,
                }),
              ],
            );
          } catch {}
        } else if (!res.success && !res.skipped) {
          try {
            await query(
              `UPDATE tenant_notification_channels
               SET extra_meta = extra_meta || $3::jsonb, updated_at = NOW()
               WHERE tenant_id = $1 AND id = $2`,
              [
                tenantId,
                targetChannel.id,
                JSON.stringify({
                  last_error: res.error || "Ошибка экспорта в Битрикс24",
                }),
              ],
            );
          } catch {}
        }
        return res;
      }
    }

    return this.sendLead(tenantId, leadPayload);
  }

  /**
   * Повторная отправка всех неотправленных сделок в Битрикс24 (Replay Failed Syncs).
   */
  async replayFailedSyncs(tenantId: string): Promise<{
    processed: number;
    success: number;
    failed: number;
    results: Array<{ dealId: string; success: boolean; leadId?: string | number; error?: string }>;
  }> {
    const failedDeals = await query<{ deal_id: string }>(
      `SELECT DISTINCT l.deal_id
       FROM bitrix24_sync_logs l
       WHERE l.tenant_id = $1
         AND l.deal_id IS NOT NULL
         AND l.status = 'error'
         AND NOT EXISTS (
           SELECT 1 FROM bitrix24_sync_logs s
           WHERE s.tenant_id = l.tenant_id
             AND s.deal_id = l.deal_id
             AND s.status = 'success'
         )
       ORDER BY l.deal_id
       LIMIT 50`,
      [tenantId],
    );

    const results: Array<{ dealId: string; success: boolean; leadId?: string | number; error?: string }> = [];
    let successCount = 0;
    let failedCount = 0;

    for (const row of failedDeals) {
      try {
        const res = await this.retryLeadSync(tenantId, row.deal_id);
        if (res.success) {
          successCount++;
          results.push({ dealId: row.deal_id, success: true, leadId: res.leadId });
        } else {
          failedCount++;
          results.push({ dealId: row.deal_id, success: false, error: res.error });
        }
      } catch (err: unknown) {
        failedCount++;
        const msg = err instanceof Error ? err.message : String(err);
        results.push({ dealId: row.deal_id, success: false, error: msg });
      }
    }

    return {
      processed: failedDeals.length,
      success: successCount,
      failed: failedCount,
      results,
    };
  }

  private async updateSyncStatus(
    tenantId: string,
    lastLeadId: string | null,
    lastError: string | null,
  ): Promise<void> {
    try {
      if (lastLeadId) {
        await query(
          `UPDATE tenant_bitrix24_configs
           SET last_lead_id = $2,
               last_sync_at = NOW(),
               last_error = NULL,
               updated_at = NOW()
           WHERE tenant_id = $1`,
          [tenantId, lastLeadId],
        );
      } else if (lastError) {
        await query(
          `UPDATE tenant_bitrix24_configs
           SET last_error = $2,
               last_sync_at = NOW(),
               updated_at = NOW()
           WHERE tenant_id = $1`,
          [tenantId, lastError],
        );
      }
    } catch (err) {
      console.warn(`[Bitrix24] Failed to update sync status:`, err);
    }
  }
}

export const bitrix24Service = new Bitrix24Service();
