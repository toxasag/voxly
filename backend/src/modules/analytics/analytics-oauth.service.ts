import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { withTenant } from "../../db/client.js";
import { getRedisClient } from "../../infrastructure/redis.js";
import { ValidationError } from "../../plugins/errorHandler.js";
import { analyticsIntegrationsService } from "./analytics-integrations.service.js";
import type { AnalyticsIntegrationDTO } from "./analytics.types.js";

export type AnalyticsOAuthProvider = "google" | "yandex";

export interface OAuthSessionData {
  tenantId: string;
  provider: AnalyticsOAuthProvider;
  accessToken: string;
  refreshToken?: string;
  createdAt: number;
}

export interface GoogleGa4StreamOption {
  propertyId: string;
  propertyName: string;
  streamId: string;
  streamName: string;
  measurementId: string;
  defaultUri: string | null;
}

export interface YandexCounterOption {
  counterId: string;
  name: string;
  site: string;
  codeStatus: string;
}

interface SignedStatePayload {
  tenantId: string;
  provider: AnalyticsOAuthProvider;
  returnUrl: string;
  exp: number;
}

interface SignedFeedTokenPayload {
  tenantId: string;
  conversionName: string;
}

const OAUTH_SESSION_TTL_SEC = 600;
const memorySessionStore = new Map<string, { data: OAuthSessionData; expiresAt: number }>();

const GA4_KEY_EVENTS = [
  "generate_lead",
  "purchase",
  "Chat",
  "Telegram",
  "WhatsApp",
  "VK",
  "MAX",
] as const;

const YANDEX_DEFAULT_GOALS = [
  { name: "Лид (CRM)", identifier: "lead" },
  { name: "Продажа (CRM)", identifier: "purchase" },
  { name: "Чат на сайте", identifier: "chat" },
  { name: "Telegram", identifier: "telegram" },
  { name: "WhatsApp", identifier: "whatsapp" },
  { name: "VK", identifier: "vk" },
  { name: "MAX", identifier: "max" },
] as const;

function getHmacSecret(): string {
  return (
    process.env.CREDENTIALS_ENCRYPTION_KEY ||
    process.env.JWT_SECRET ||
    "getvoxly-analytics-oauth-fallback-secret"
  );
}

function getPublicApiBase(): string {
  return (process.env.PUBLIC_API_URL || "https://api.getvoxly.ru").replace(/\/+$/, "");
}

function getPublicAppBase(): string {
  return (process.env.PUBLIC_APP_URL || "https://getvoxly.ru").replace(/\/+$/, "");
}

function signBase64Payload(payload: object): string {
  const raw = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", getHmacSecret()).update(raw).digest("base64url");
  return `${raw}.${sig}`;
}

function verifyBase64Payload<T>(token: string): T | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [raw, sig] = parts;
  if (!raw || !sig) return null;

  const expectedSig = createHmac("sha256", getHmacSecret()).update(raw).digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }

  try {
    return JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

function sanitizeReturnUrl(raw?: string | null): string {
  const fallback = `${getPublicAppBase()}/analytics`;
  if (!raw) return fallback;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return fallback;
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return fallback;
  }
}

function formatGoogleAdsCsvTime(dateInput: Date | string): string {
  const d = new Date(dateInput);
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  return valid.toISOString();
}

function escapeCsvCell(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export class AnalyticsOAuthService {
  getStatus(): { googleConfigured: boolean; yandexConfigured: boolean } {
    return {
      googleConfigured: Boolean(
        process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() &&
          process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim(),
      ),
      yandexConfigured: Boolean(
        process.env.YANDEX_OAUTH_CLIENT_ID?.trim() &&
          process.env.YANDEX_OAUTH_CLIENT_SECRET?.trim(),
      ),
    };
  }

  private async saveOAuthSession(data: OAuthSessionData): Promise<string> {
    const sessionId = randomBytes(18).toString("hex");
    const redis = getRedisClient();
    const key = `analytics_oauth:${sessionId}`;

    if (redis) {
      try {
        await redis.set(key, JSON.stringify(data), "EX", OAUTH_SESSION_TTL_SEC);
        return sessionId;
      } catch {
        // Fallback to in-memory store
      }
    }

    memorySessionStore.set(sessionId, {
      data,
      expiresAt: Date.now() + OAUTH_SESSION_TTL_SEC * 1000,
    });
    return sessionId;
  }

  private async loadOAuthSession(
    tenantId: string,
    provider: AnalyticsOAuthProvider,
    sessionId: string,
  ): Promise<OAuthSessionData> {
    const redis = getRedisClient();
    const key = `analytics_oauth:${sessionId}`;
    let parsed: OAuthSessionData | null = null;

    if (redis) {
      try {
        const raw = await redis.get(key);
        if (raw) parsed = JSON.parse(raw) as OAuthSessionData;
      } catch {
        // Fallback to in-memory store
      }
    }

    if (!parsed) {
      const mem = memorySessionStore.get(sessionId);
      if (mem && mem.expiresAt > Date.now()) {
        parsed = mem.data;
      } else if (mem) {
        memorySessionStore.delete(sessionId);
      }
    }

    if (!parsed || parsed.tenantId !== tenantId || parsed.provider !== provider) {
      throw new ValidationError("Сессия OAuth не найдена или истекла. Повторите авторизацию.");
    }

    return parsed;
  }

  getAuthUrl(
    tenantId: string,
    provider: AnalyticsOAuthProvider,
    returnUrl?: string,
  ): string {
    const safeReturnUrl = sanitizeReturnUrl(returnUrl);
    const state = signBase64Payload({
      tenantId,
      provider,
      returnUrl: safeReturnUrl,
      exp: Date.now() + 10 * 60 * 1000,
    } satisfies SignedStatePayload);

    if (provider === "google") {
      const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
      if (!clientId) {
        throw new ValidationError(
          "Google OAuth не настроен на сервере (отсутствует GOOGLE_OAUTH_CLIENT_ID).",
        );
      }
      const redirectUri = `${getPublicApiBase()}/api/v1/analytics/oauth/google/callback`;
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "https://www.googleapis.com/auth/analytics.edit",
        access_type: "offline",
        prompt: "consent",
        state,
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    }

    const clientId = process.env.YANDEX_OAUTH_CLIENT_ID?.trim();
    if (!clientId) {
      throw new ValidationError(
        "Яндекс OAuth не настроен на сервере (отсутствует YANDEX_OAUTH_CLIENT_ID).",
      );
    }
    const redirectUri = `${getPublicApiBase()}/api/v1/analytics/oauth/yandex/callback`;
    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: "metrika:read metrika:write",
      state,
    });
    return `https://oauth.yandex.ru/authorize?${params.toString()}`;
  }

  async handleCallback(
    provider: AnalyticsOAuthProvider,
    code: string | undefined,
    state: string | undefined,
    oauthError?: string,
  ): Promise<string> {
    const decodedState = state ? verifyBase64Payload<SignedStatePayload>(state) : null;
    const baseReturn = sanitizeReturnUrl(decodedState?.returnUrl);

    const buildRedirect = (params: Record<string, string>) => {
      const url = new URL(baseReturn);
      url.searchParams.set("tab", "conversions");
      for (const [k, v] of Object.entries(params)) {
        url.searchParams.set(k, v);
      }
      return url.toString();
    };

    if (oauthError) {
      return buildRedirect({ oauth_error: oauthError, oauth_provider: provider });
    }
    if (!decodedState || decodedState.provider !== provider || decodedState.exp < Date.now()) {
      return buildRedirect({
        oauth_error: "Недействительный или истекший state OAuth",
        oauth_provider: provider,
      });
    }
    if (!code) {
      return buildRedirect({
        oauth_error: "Не получен код авторизации OAuth",
        oauth_provider: provider,
      });
    }

    try {
      if (provider === "google") {
        const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() || "";
        const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || "";
        const redirectUri = `${getPublicApiBase()}/api/v1/analytics/oauth/google/callback`;

        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            grant_type: "authorization_code",
          }),
          signal: AbortSignal.timeout(8000),
        });

        const tokenJson = (await tokenRes.json()) as {
          access_token?: string;
          refresh_token?: string;
          error_description?: string;
          error?: string;
        };

        if (!tokenRes.ok || !tokenJson.access_token) {
          return buildRedirect({
            oauth_error: tokenJson.error_description || tokenJson.error || "Ошибка обмена токена Google",
            oauth_provider: "google",
          });
        }

        const sessionId = await this.saveOAuthSession({
          tenantId: decodedState.tenantId,
          provider: "google",
          accessToken: tokenJson.access_token,
          refreshToken: tokenJson.refresh_token,
          createdAt: Date.now(),
        });

        return buildRedirect({ oauth_provider: "google", oauth_session: sessionId });
      }

      const clientId = process.env.YANDEX_OAUTH_CLIENT_ID?.trim() || "";
      const clientSecret = process.env.YANDEX_OAUTH_CLIENT_SECRET?.trim() || "";
      const tokenRes = await fetch("https://oauth.yandex.ru/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: clientId,
          client_secret: clientSecret,
        }),
        signal: AbortSignal.timeout(8000),
      });

      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        error_description?: string;
        error?: string;
      };

      if (!tokenRes.ok || !tokenJson.access_token) {
        return buildRedirect({
          oauth_error: tokenJson.error_description || tokenJson.error || "Ошибка обмена токена Яндекс",
          oauth_provider: "yandex",
        });
      }

      const sessionId = await this.saveOAuthSession({
        tenantId: decodedState.tenantId,
        provider: "yandex",
        accessToken: tokenJson.access_token,
        createdAt: Date.now(),
      });

      return buildRedirect({ oauth_provider: "yandex", oauth_session: sessionId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Ошибка OAuth";
      return buildRedirect({ oauth_error: msg, oauth_provider: provider });
    }
  }

  async listGoogleStreams(tenantId: string, sessionId: string): Promise<GoogleGa4StreamOption[]> {
    const session = await this.loadOAuthSession(tenantId, "google", sessionId);
    const headers = { Authorization: `Bearer ${session.accessToken}` };

    const sumRes = await fetch(
      "https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=50",
      { headers, signal: AbortSignal.timeout(8000) },
    );
    if (!sumRes.ok) {
      const txt = await sumRes.text();
      throw new ValidationError(`Google Analytics Admin API: ${sumRes.status} ${txt.slice(0, 150)}`);
    }

    const sumData = (await sumRes.json()) as {
      accountSummaries?: Array<{
        propertySummaries?: Array<{
          property?: string;
          displayName?: string;
        }>;
      }>;
    };

    const properties: Array<{ propertyId: string; propertyName: string }> = [];
    for (const acc of sumData.accountSummaries || []) {
      for (const prop of acc.propertySummaries || []) {
        if (prop.property) {
          properties.push({
            propertyId: prop.property,
            propertyName: prop.displayName || prop.property,
          });
        }
      }
    }

    const streams: GoogleGa4StreamOption[] = [];
    for (const prop of properties.slice(0, 20)) {
      const dsRes = await fetch(
        `https://analyticsadmin.googleapis.com/v1beta/${prop.propertyId}/dataStreams`,
        { headers, signal: AbortSignal.timeout(6000) },
      );
      if (!dsRes.ok) continue;

      const dsData = (await dsRes.json()) as {
        dataStreams?: Array<{
          name?: string;
          displayName?: string;
          type?: string;
          webStreamData?: {
            measurementId?: string;
            defaultUri?: string;
          };
        }>;
      };

      for (const ds of dsData.dataStreams || []) {
        const measurementId = ds.webStreamData?.measurementId;
        if (ds.name && measurementId) {
          streams.push({
            propertyId: prop.propertyId,
            propertyName: prop.propertyName,
            streamId: ds.name,
            streamName: ds.displayName || prop.propertyName,
            measurementId,
            defaultUri: ds.webStreamData?.defaultUri || null,
          });
        }
      }
    }

    return streams;
  }

  async connectGoogleStream(
    tenantId: string,
    sessionId: string,
    input: {
      propertyId: string;
      streamId: string;
      measurementId: string;
      siteName: string;
      siteUrl?: string | null;
      createKeyEvents?: boolean;
    },
  ): Promise<{
    integration: AnalyticsIntegrationDTO;
    createdKeyEvents: string[];
  }> {
    const session = await this.loadOAuthSession(tenantId, "google", sessionId);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      "Content-Type": "application/json",
    };

    // 1. Получаем или создаём Measurement Protocol API Secret
    let apiSecret = "";
    const listSecretsRes = await fetch(
      `https://analyticsadmin.googleapis.com/v1beta/${input.streamId}/measurementProtocolSecrets`,
      { headers, signal: AbortSignal.timeout(6000) },
    );
    if (listSecretsRes.ok) {
      const listJson = (await listSecretsRes.json()) as {
        measurementProtocolSecrets?: Array<{ displayName?: string; secretValue?: string }>;
      };
      const existing = (listJson.measurementProtocolSecrets || []).find(
        (s) => s.displayName === "GetVoxly Server Conversions" && s.secretValue,
      );
      if (existing?.secretValue) {
        apiSecret = existing.secretValue;
      }
    }

    if (!apiSecret) {
      const createSecretRes = await fetch(
        `https://analyticsadmin.googleapis.com/v1beta/${input.streamId}/measurementProtocolSecrets`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ displayName: "GetVoxly Server Conversions" }),
          signal: AbortSignal.timeout(6000),
        },
      );
      if (!createSecretRes.ok) {
        const txt = await createSecretRes.text();
        throw new ValidationError(
          `Не удалось создать API Secret в GA4 (${createSecretRes.status}): ${txt.slice(0, 150)}`,
        );
      }
      const createdJson = (await createSecretRes.json()) as { secretValue?: string };
      if (!createdJson.secretValue) {
        throw new ValidationError("Google Analytics API не вернул secretValue");
      }
      apiSecret = createdJson.secretValue;
    }

    // 2. Автоматически отмечаем ключевые события (Key Events) в ресурсе GA4
    const createdKeyEvents: string[] = [];
    if (input.createKeyEvents !== false) {
      for (const eventName of GA4_KEY_EVENTS) {
        try {
          const keRes = await fetch(
            `https://analyticsadmin.googleapis.com/v1beta/${input.propertyId}/keyEvents`,
            {
              method: "POST",
              headers,
              body: JSON.stringify({ eventName, countingMethod: "ONCE_PER_EVENT" }),
              signal: AbortSignal.timeout(4000),
            },
          );
          if (keRes.ok) {
            createdKeyEvents.push(eventName);
          }
        } catch {
          // Игнорируем конфликт, если событие уже отмечено как Key Event
        }
      }
    }

    // 3. Сохраняем интеграцию GA4 в GetVoxly
    const integration = await analyticsIntegrationsService.createIntegration(tenantId, {
      provider: "ga4",
      name: input.siteName,
      siteName: input.siteName,
      siteUrl: input.siteUrl || null,
      counterId: input.measurementId,
      isActive: true,
      credentials: { apiSecret },
      config: { measurementId: input.measurementId },
      eventRules: { onLeadCreated: true, onDealWon: true, onFirstMessage: true },
    });

    return { integration, createdKeyEvents };
  }

  async listYandexCounters(tenantId: string, sessionId: string): Promise<YandexCounterOption[]> {
    const session = await this.loadOAuthSession(tenantId, "yandex", sessionId);
    const res = await fetch("https://api-metrika.yandex.net/management/v1/counters?per_page=100", {
      headers: { Authorization: `OAuth ${session.accessToken}` },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      const txt = await res.text();
      throw new ValidationError(`Яндекс Метрика API: ${res.status} ${txt.slice(0, 150)}`);
    }

    const data = (await res.json()) as {
      counters?: Array<{
        id: number;
        name?: string;
        site?: string;
        code_status?: string;
      }>;
    };

    return (data.counters || []).map((c) => ({
      counterId: String(c.id),
      name: c.name || `Счётчик ${c.id}`,
      site: c.site || "",
      codeStatus: c.code_status || "",
    }));
  }

  async connectYandexCounter(
    tenantId: string,
    sessionId: string,
    input: {
      counterId: string;
      siteName: string;
      siteUrl?: string | null;
      createGoals?: boolean;
    },
  ): Promise<{
    integration: AnalyticsIntegrationDTO;
    createdGoals: string[];
  }> {
    const session = await this.loadOAuthSession(tenantId, "yandex", sessionId);
    const headers = {
      Authorization: `OAuth ${session.accessToken}`,
      "Content-Type": "application/json",
    };

    const createdGoals: string[] = [];
    if (input.createGoals !== false) {
      const existingIdentifiers = new Set<string>();
      try {
        const goalsRes = await fetch(
          `https://api-metrika.yandex.net/management/v1/counter/${encodeURIComponent(input.counterId)}/goals`,
          { headers, signal: AbortSignal.timeout(6000) },
        );
        if (goalsRes.ok) {
          const goalsJson = (await goalsRes.json()) as {
            goals?: Array<{ conditions?: Array<{ url?: string }> }>;
          };
          for (const g of goalsJson.goals || []) {
            for (const cond of g.conditions || []) {
              if (cond.url) existingIdentifiers.add(cond.url);
            }
          }
        }
      } catch {
        // Продолжаем создание целей
      }

      for (const goal of YANDEX_DEFAULT_GOALS) {
        if (existingIdentifiers.has(goal.identifier)) continue;
        try {
          const createRes = await fetch(
            `https://api-metrika.yandex.net/management/v1/counter/${encodeURIComponent(input.counterId)}/goals`,
            {
              method: "POST",
              headers,
              body: JSON.stringify({
                goal: {
                  name: goal.name,
                  type: "action",
                  conditions: [{ type: "exact", url: goal.identifier }],
                },
              }),
              signal: AbortSignal.timeout(5000),
            },
          );
          if (createRes.ok) {
            createdGoals.push(goal.identifier);
          }
        } catch {
          // Игнорируем ошибку отдельной цели
        }
      }
    }

    const integration = await analyticsIntegrationsService.createIntegration(tenantId, {
      provider: "yandex",
      name: input.siteName,
      siteName: input.siteName,
      siteUrl: input.siteUrl || null,
      counterId: input.counterId,
      isActive: true,
      credentials: { oauthToken: session.accessToken },
      config: { counterId: input.counterId },
      eventRules: { onLeadCreated: true, onDealWon: true, onFirstMessage: true },
    });

    return { integration, createdGoals };
  }

  getGoogleAdsFeedUrl(tenantId: string, conversionName = "GetVoxly Lead"): {
    feedUrl: string;
    conversionName: string;
  } {
    const cleanName = conversionName.trim() || "GetVoxly Lead";
    const token = signBase64Payload({
      tenantId,
      conversionName: cleanName,
    } satisfies SignedFeedTokenPayload);

    return {
      feedUrl: `${getPublicApiBase()}/api/v1/analytics/google-ads-feed/${token}.csv`,
      conversionName: cleanName,
    };
  }

  async generateGoogleAdsCsv(rawToken: string): Promise<string> {
    const cleanToken = rawToken.replace(/\.csv$/i, "");
    const payload = verifyBase64Payload<SignedFeedTokenPayload>(cleanToken);
    if (!payload || !payload.tenantId) {
      throw new ValidationError("Недействительная ссылка CSV-фида Google Ads");
    }

    const rows = await withTenant(payload.tenantId, async (tx) => {
      const candidates = await tx.query<{
        deal_id: string;
        gclid: string;
        budget: string;
        currency: string;
        is_won: boolean;
        stage_name: string;
        created_at: Date | string;
      }>(
        `SELECT d.id AS deal_id,
                COALESCE(
                  NULLIF(d.custom_fields->>'gclid', ''),
                  NULLIF(d.source_metadata->>'gclid', ''),
                  NULLIF(d.source_metadata->'analytics'->>'gclid', ''),
                  NULLIF(c.custom_fields->>'gclid', '')
                ) AS gclid,
                d.budget::text AS budget,
                COALESCE(NULLIF(d.currency, ''), 'USD') AS currency,
                s.is_won,
                s.name AS stage_name,
                d.created_at
         FROM deals d
         JOIN stages s ON s.id = d.stage_id
         LEFT JOIN contacts c ON c.id = d.contact_id AND c.deleted_at IS NULL
         WHERE d.tenant_id = $1
           AND d.deleted_at IS NULL
           AND COALESCE(
                 NULLIF(d.custom_fields->>'gclid', ''),
                 NULLIF(d.source_metadata->>'gclid', ''),
                 NULLIF(d.source_metadata->'analytics'->>'gclid', ''),
                 NULLIF(c.custom_fields->>'gclid', '')
               ) IS NOT NULL
           AND (
             s.is_won = true
             OR (
               (s.name ILIKE '%лид%' OR s.name ILIKE '%lead%' OR s.name ILIKE '%квалифиц%')
               AND (NULLIF(TRIM(COALESCE(c.phone, '')), '') IS NOT NULL OR NULLIF(TRIM(COALESCE(c.email, '')), '') IS NOT NULL)
             )
           )
         ORDER BY d.created_at DESC
         LIMIT 500`,
        [payload.tenantId],
      );

      const exported: Array<{
        dealId: string;
        gclid: string;
        conversionName: string;
        conversionTime: string;
        conversionValue: string;
        currency: string;
      }> = [];

      for (const row of candidates) {
        const eventName = row.is_won ? "Purchase" : "Lead";
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO google_ads_feed_exports (tenant_id, deal_id, event_name, conversion_name)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, deal_id, event_name) DO NOTHING
           RETURNING id`,
          [payload.tenantId, row.deal_id, eventName, payload.conversionName],
        );

        if (inserted.length > 0) {
          exported.push({
            dealId: row.deal_id,
            gclid: row.gclid,
            conversionName: payload.conversionName,
            conversionTime: formatGoogleAdsCsvTime(row.created_at),
            conversionValue: String(Math.max(0, Math.round(parseFloat(row.budget) || 0))),
            currency: row.currency || "USD",
          });
        }
      }

      return exported;
    });

    // Менеджер данных Google Рекламы требует хотя бы 1 строку данных для определения схемы и типов колонок.
    const effectiveRows =
      rows.length > 0
        ? rows
        : [
            {
              dealId: "schema-sample-0001",
              gclid: "EAIaIQobChMI00000000000000000000000000",
              conversionName: payload.conversionName,
              conversionTime: new Date().toISOString(),
              conversionValue: "0",
              currency: "USD",
            },
          ];

    const lines = [
      "Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Transaction ID",
      ...effectiveRows.map((r) =>
        [
          escapeCsvCell(r.gclid),
          escapeCsvCell(r.conversionName),
          escapeCsvCell(r.conversionTime),
          escapeCsvCell(r.conversionValue),
          escapeCsvCell(r.currency),
          escapeCsvCell(r.dealId),
        ].join(","),
      ),
    ];

    return lines.join("\n");
  }
}

export const analyticsOAuthService = new AnalyticsOAuthService();
