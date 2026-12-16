import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { withTenant } from "../../db/client.js";
import { getRedisClient } from "../../infrastructure/redis.js";
import { ValidationError } from "../../plugins/errorHandler.js";
import { analyticsIntegrationsService } from "./analytics-integrations.service.js";
import type { AnalyticsIntegrationDTO } from "./analytics.types.js";
import {
  deleteAgencyYandexConnection,
  getAgencyYandexStatus,
  getAgencyYandexToken,
  upsertAgencyYandexConnection,
  type PlatformOAuthStatus,
} from "./platform-oauth.store.js";
import { ensureYandexDefaultGoals } from "./yandex-goals.utils.js";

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
  permission?: string;
  canWrite?: boolean;
}

export interface YandexAgencyCounterVerifyResult {
  counterId: string;
  name: string;
  site: string;
  permission: string;
  canWrite: boolean;
  createdGoals: string[];
  warning: string | null;
}

interface SignedStatePayload {
  tenantId: string;
  provider: AnalyticsOAuthProvider;
  returnUrl: string;
  exp: number;
  mode?: "tenant" | "agency";
  userId?: string;
}

export type GoogleAdsFeedEventType = "chat" | "lead" | "purchase";

export interface GoogleAdsFeedOptions {
  site?: string;
  tz?: string;
  timezone?: string;
  currency?: string;
  days?: number;
  chatName?: string;
  leadName?: string;
  purchaseName?: string;
  events?: GoogleAdsFeedEventType[];
  includeBraid?: boolean;
  sample?: boolean;
}

export interface ResolvedGoogleAdsFeedOptions {
  site: string;
  timeZone: string;
  currency?: string;
  days: number;
  chatName: string;
  leadName: string;
  purchaseName: string;
  events: Set<GoogleAdsFeedEventType>;
  includeBraid: boolean;
  sample: boolean;
}

export interface GoogleAdsDealCandidateRow {
  deal_id: string;
  gclid: string | null;
  gbraid?: string | null;
  wbraid?: string | null;
  budget: string | number | null;
  currency: string | null;
  is_won: boolean;
  stage_name: string;
  created_at: Date | string;
  updated_at?: Date | string | null;
  closed_at?: Date | string | null;
  has_widget?: boolean | null;
  contact_channel?: string | null;
  source_channel?: string | null;
  has_contact?: boolean | null;
  webchat_inbound_count?: number | string | null;
  first_webchat_msg_at?: Date | string | null;
  first_lead_stage_at?: Date | string | null;
  won_stage_at?: Date | string | null;
  site_url?: string | null;
  page_url?: string | null;
  meta_url?: string | null;
  page_domain?: string | null;
  page_meta_url?: string | null;
  deal_page_url?: string | null;
  contact_page_url?: string | null;
  click_ts_ms?: number | string | null;
}

export interface GoogleAdsCsvConversionRow {
  orderId: string;
  gclid: string;
  gbraid: string;
  wbraid: string;
  conversionName: string;
  conversionTime: string;
  conversionValue: string;
  currency: string;
}

interface SignedFeedTokenPayload {
  tenantId: string;
  conversionName?: string;
  site?: string;
  tz?: string;
  currency?: string;
  days?: number;
  chatName?: string;
  leadName?: string;
  purchaseName?: string;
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

export function normalizeFeedSiteHost(raw?: string | null): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    return parsed.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    const withoutProto = trimmed.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
    const hostPart = (withoutProto.split(/[/?#]/)[0] || "").split(":")[0] || "";
    return hostPart.trim().toLowerCase();
  }
}

export function resolveValidTimeZone(raw?: string | null): string {
  const candidate = (raw || "").trim();
  if (!candidate) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return "UTC";
  }
}

export function normalizeCurrencyCode(raw?: string | null): string | undefined {
  const trimmed = (raw || "").trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

export function formatGoogleAdsCsvTimeInZone(dateInput: Date | string, timeZone: string): string {
  const validZone = resolveValidTimeZone(timeZone);
  const d = new Date(dateInput);
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;

  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: validZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  });

  const parts = formatter.formatToParts(valid);
  const lookup = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value || "";

  const year = lookup("year") || "1970";
  const month = lookup("month") || "01";
  const day = lookup("day") || "01";
  const rawHour = lookup("hour") || "00";
  const hour = rawHour === "24" ? "00" : rawHour.padStart(2, "0");
  const minute = (lookup("minute") || "00").padStart(2, "0");
  const second = (lookup("second") || "00").padStart(2, "0");

  const tzPart = lookup("timeZoneName").trim();
  let offset = "+0000";
  if (tzPart && tzPart !== "GMT" && tzPart !== "UTC") {
    const match = tzPart.match(/([+-])(\d{1,2})(?::?(\d{2}))?/);
    if (match && match[1] && match[2]) {
      const sign = match[1];
      const offHours = match[2].padStart(2, "0");
      const offMins = (match[3] || "00").padStart(2, "0");
      offset = `${sign}${offHours}${offMins}`;
    }
  }

  return `${year}-${month}-${day} ${hour}:${minute}:${second}${offset}`;
}

export function formatGoogleAdsValue(rawBudget: string | number | null | undefined): string {
  if (rawBudget === null || rawBudget === undefined) return "0";
  const num = typeof rawBudget === "number" ? rawBudget : Number.parseFloat(String(rawBudget));
  if (!Number.isFinite(num) || num <= 0) return "0";
  const rounded = Math.round(num * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function isFirstContactStageName(stageName?: string | null): boolean {
  const lower = (stageName || "").trim().toLowerCase();
  return lower.includes("первый контакт") || lower === "first_contact";
}

function parseTimestampMs(raw?: Date | string | number | null): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  const d = new Date(raw);
  const ms = d.getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function resolveGoogleAdsFeedOptions(
  payload: Partial<SignedFeedTokenPayload>,
  options?: GoogleAdsFeedOptions,
): ResolvedGoogleAdsFeedOptions {
  const legacyLeadName =
    payload.conversionName && payload.conversionName !== "GetVoxly Lead"
      ? payload.conversionName
      : undefined;

  const rawDays = options?.days ?? payload.days ?? 30;
  const days = Math.min(90, Math.max(1, Math.round(Number(rawDays) || 30)));

  const allowedEvents = new Set<GoogleAdsFeedEventType>(
    options?.events && options.events.length > 0
      ? options.events
      : ["chat", "lead", "purchase"],
  );

  return {
    site: normalizeFeedSiteHost(options?.site ?? payload.site),
    timeZone: resolveValidTimeZone(options?.tz ?? options?.timezone ?? payload.tz),
    currency: normalizeCurrencyCode(options?.currency ?? payload.currency),
    days,
    chatName: (options?.chatName || payload.chatName || "CRM Chat").trim() || "CRM Chat",
    leadName:
      (options?.leadName || payload.leadName || legacyLeadName || "CRM Lead").trim() ||
      "CRM Lead",
    purchaseName:
      (options?.purchaseName || payload.purchaseName || "CRM Purchase").trim() || "CRM Purchase",
    events: allowedEvents,
    includeBraid: Boolean(options?.includeBraid),
    sample: Boolean(options?.sample),
  };
}

export function buildGoogleAdsConversionRows(
  candidates: GoogleAdsDealCandidateRow[],
  options: ResolvedGoogleAdsFeedOptions,
  nowMs: number = Date.now(),
): GoogleAdsCsvConversionRow[] {
  const windowStartMs = nowMs - options.days * 24 * 60 * 60 * 1000;
  const exported: GoogleAdsCsvConversionRow[] = [];

  for (const row of candidates) {
    if (options.site) {
      const candidateHosts = [
        row.site_url,
        row.page_url,
        row.meta_url,
        row.page_domain,
        row.page_meta_url,
        row.deal_page_url,
        row.contact_page_url,
      ]
        .map((url) => normalizeFeedSiteHost(url))
        .filter((host) => host.length > 0);

      if (!candidateHosts.includes(options.site)) {
        continue;
      }
    }

    const gclid = (row.gclid || "").trim();
    const gbraid = gclid ? "" : (row.gbraid || "").trim();
    const wbraid = gclid || gbraid ? "" : (row.wbraid || "").trim();

    if (!options.includeBraid && !gclid) {
      continue;
    }
    if (options.includeBraid && !gclid && !gbraid && !wbraid) {
      continue;
    }

    const createdMs = parseTimestampMs(row.created_at) ?? nowMs;
    const clickTsRaw = parseTimestampMs(row.click_ts_ms);
    const validClickMs =
      clickTsRaw !== null && clickTsRaw > 0 && clickTsRaw <= nowMs ? clickTsRaw + 1000 : 0;
    const anchorMs = Math.max(createdMs, validClickMs);

    const webchatCount = Number(row.webchat_inbound_count || 0);
    const isChatDeal = Boolean(
      row.has_widget ||
        row.contact_channel === "webchat" ||
        row.source_channel === "webchat" ||
        webchatCount > 0,
    );

    const currency = options.currency || normalizeCurrencyCode(row.currency) || "USD";
    let chatMs: number | null = null;
    let leadMs: number | null = null;

    if (isChatDeal) {
      const firstMsgMs = parseTimestampMs(row.first_webchat_msg_at);
      chatMs = Math.max(firstMsgMs ?? createdMs, anchorMs);
      if (options.events.has("chat") && chatMs >= windowStartMs) {
        exported.push({
          orderId: `${row.deal_id}_chat`,
          gclid,
          gbraid,
          wbraid,
          conversionName: options.chatName,
          conversionTime: formatGoogleAdsCsvTimeInZone(new Date(chatMs), options.timeZone),
          conversionValue: "0",
          currency,
        });
      }
    }

    const leadStageMs = parseTimestampMs(row.first_lead_stage_at);
    const qualifiedLead =
      Boolean(row.has_contact) &&
      (!isChatDeal ||
        !isFirstContactStageName(row.stage_name) ||
        leadStageMs !== null ||
        Boolean(row.is_won));

    if (qualifiedLead) {
      const updatedMs = parseTimestampMs(row.updated_at);
      const rawLeadMs = leadStageMs ?? (isChatDeal ? (updatedMs ?? createdMs) : createdMs);
      leadMs = Math.max(rawLeadMs, chatMs ?? anchorMs);
      if (options.events.has("lead") && leadMs >= windowStartMs) {
        exported.push({
          orderId: `${row.deal_id}_lead`,
          gclid,
          gbraid,
          wbraid,
          conversionName: options.leadName,
          conversionTime: formatGoogleAdsCsvTimeInZone(new Date(leadMs), options.timeZone),
          conversionValue: "0",
          currency,
        });
      }
    }

    if (row.is_won) {
      const wonMsRaw =
        parseTimestampMs(row.closed_at) ??
        parseTimestampMs(row.won_stage_at) ??
        parseTimestampMs(row.updated_at) ??
        createdMs;
      const purchaseMs = Math.max(wonMsRaw, leadMs ?? chatMs ?? anchorMs);
      if (options.events.has("purchase") && purchaseMs >= windowStartMs) {
        exported.push({
          orderId: `${row.deal_id}_purchase`,
          gclid,
          gbraid,
          wbraid,
          conversionName: options.purchaseName,
          conversionTime: formatGoogleAdsCsvTimeInZone(new Date(purchaseMs), options.timeZone),
          conversionValue: formatGoogleAdsValue(row.budget),
          currency,
        });
      }
    }
  }

  return exported;
}

export function renderGoogleAdsCsv(
  rows: GoogleAdsCsvConversionRow[],
  options: ResolvedGoogleAdsFeedOptions,
  nowMs: number = Date.now(),
): string {
  const sampleCurrency = options.currency || "USD";
  const effectiveRows: GoogleAdsCsvConversionRow[] =
    rows.length > 0
      ? rows
      : options.sample
        ? [
            {
              orderId: "sample-deal-0001_lead",
              gclid: "EAIaIQobChMI00000000000000000000000000",
              gbraid: "",
              wbraid: "",
              conversionName: options.leadName,
              conversionTime: formatGoogleAdsCsvTimeInZone(new Date(nowMs), options.timeZone),
              conversionValue: "0",
              currency: sampleCurrency,
            },
          ]
        : [];

  const header = options.includeBraid
    ? "Google Click ID,GBRAID,WBRAID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID"
    : "Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID";

  const lines = [
    `Parameters:TimeZone=${options.timeZone}`,
    header,
    ...effectiveRows.map((r) => {
      const cols = options.includeBraid
        ? [
            r.gclid,
            r.gbraid,
            r.wbraid,
            r.conversionName,
            r.conversionTime,
            r.conversionValue,
            r.currency,
            r.orderId,
          ]
        : [
            r.gclid,
            r.conversionName,
            r.conversionTime,
            r.conversionValue,
            r.currency,
            r.orderId,
          ];
      return cols.map((cell) => escapeCsvCell(cell)).join(",");
    }),
  ];

  return lines.join("\n");
}

function escapeCsvCell(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export class AnalyticsOAuthService {
  async getStatus(): Promise<{
    googleConfigured: boolean;
    yandexConfigured: boolean;
    yandexAgencyConnected: boolean;
    yandexAgencyLogin: string | null;
    yandexAgencyUpdatedAt: string | null;
  }> {
    const agencyStatus = await getAgencyYandexStatus();
    return {
      googleConfigured: Boolean(
        process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() &&
          process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim(),
      ),
      yandexConfigured: Boolean(
        process.env.YANDEX_OAUTH_CLIENT_ID?.trim() &&
          process.env.YANDEX_OAUTH_CLIENT_SECRET?.trim(),
      ),
      yandexAgencyConnected: agencyStatus.connected,
      yandexAgencyLogin: agencyStatus.accountLogin,
      yandexAgencyUpdatedAt: agencyStatus.updatedAt,
    };
  }

  async getAgencyYandexStatus(): Promise<PlatformOAuthStatus> {
    return getAgencyYandexStatus();
  }

  async getAgencyYandexToken(): Promise<string | null> {
    return getAgencyYandexToken();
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

  private buildYandexAuthorizeUrl(state: string): string {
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
      mode: "tenant",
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

    return this.buildYandexAuthorizeUrl(state);
  }

  getAgencyAuthUrl(userId: string, provider: "yandex", returnUrl?: string): string {
    const safeReturnUrl = sanitizeReturnUrl(returnUrl);
    const state = signBase64Payload({
      tenantId: "platform",
      provider,
      returnUrl: safeReturnUrl,
      exp: Date.now() + 10 * 60 * 1000,
      mode: "agency",
      userId,
    } satisfies SignedStatePayload);

    return this.buildYandexAuthorizeUrl(state);
  }

  private async fetchYandexAccountProfile(
    accessToken: string,
  ): Promise<{ login: string | null; name: string | null }> {
    try {
      const res = await fetch("https://login.yandex.ru/info?format=json", {
        headers: { Authorization: `OAuth ${accessToken}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return { login: null, name: null };
      const profile = (await res.json()) as {
        default_email?: string;
        login?: string;
        real_name?: string;
        display_name?: string;
      };
      return {
        login: profile.default_email || profile.login || null,
        name: profile.real_name || profile.display_name || null,
      };
    } catch {
      return { login: null, name: null };
    }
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
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
        error_description?: string;
        error?: string;
      };

      if (!tokenRes.ok || !tokenJson.access_token) {
        return buildRedirect({
          oauth_error: tokenJson.error_description || tokenJson.error || "Ошибка обмена токена Яндекс",
          oauth_provider: "yandex",
        });
      }

      if (decodedState.mode === "agency") {
        const profile = await this.fetchYandexAccountProfile(tokenJson.access_token);
        const expiresAt =
          typeof tokenJson.expires_in === "number" && tokenJson.expires_in > 0
            ? new Date(Date.now() + tokenJson.expires_in * 1000)
            : null;
        await upsertAgencyYandexConnection({
          accessToken: tokenJson.access_token,
          refreshToken: tokenJson.refresh_token ?? null,
          scope: tokenJson.scope ?? "metrika:read metrika:write",
          expiresAt,
          accountLogin: profile.login,
          accountName: profile.name,
          connectedByUserId: decodedState.userId ?? null,
        });
        return buildRedirect({ oauth_agency_connected: "yandex" });
      }

      const sessionId = await this.saveOAuthSession({
        tenantId: decodedState.tenantId,
        provider: "yandex",
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token,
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

  private async fetchYandexCountersByToken(
    oauthToken: string,
    perPage = 100,
  ): Promise<{ counters: YandexCounterOption[]; rowsTotal: number }> {
    const res = await fetch(
      `https://api-metrika.yandex.net/management/v1/counters?per_page=${perPage}`,
      {
        headers: { Authorization: `OAuth ${oauthToken}` },
        signal: AbortSignal.timeout(8000),
      },
    );

    if (!res.ok) {
      const txt = await res.text();
      if (res.status === 401 || res.status === 403) {
        throw new ValidationError(
          "Неверный OAuth-токен Яндекс Метрики или отсутствуют права metrika:read",
        );
      }
      throw new ValidationError(`Яндекс Метрика API: ${res.status} ${txt.slice(0, 150)}`);
    }

    const data = (await res.json()) as {
      rows?: number;
      counters?: Array<{
        id: number;
        name?: string;
        site?: string;
        code_status?: string;
        permission?: string;
      }>;
    };

    const counters = (data.counters || []).map((c) => {
      const permission = c.permission || "";
      return {
        counterId: String(c.id),
        name: c.name || `Счётчик ${c.id}`,
        site: c.site || "",
        codeStatus: c.code_status || "",
        permission,
        canWrite: permission === "own" || permission === "edit",
      };
    });

    return {
      counters,
      rowsTotal: typeof data.rows === "number" ? data.rows : counters.length,
    };
  }

  async saveAgencyYandexToken(input: {
    oauthToken: string;
    accountLogin?: string | null;
    userId?: string | null;
  }): Promise<PlatformOAuthStatus & { countersTotal: number }> {
    const cleanToken = input.oauthToken.trim();
    if (!cleanToken) {
      throw new ValidationError("Укажите OAuth-токен Яндекс Метрики");
    }

    const { rowsTotal } = await this.fetchYandexCountersByToken(cleanToken, 1);
    const trimmedLogin = input.accountLogin?.trim() || null;
    const profile = await this.fetchYandexAccountProfile(cleanToken);

    const status = await upsertAgencyYandexConnection({
      accessToken: cleanToken,
      scope: "metrika:read metrika:write",
      accountLogin: trimmedLogin || profile.login,
      accountName: profile.name,
      connectedByUserId: input.userId ?? null,
    });

    return {
      ...status,
      countersTotal: rowsTotal,
    };
  }

  async disconnectAgencyYandex(): Promise<void> {
    await deleteAgencyYandexConnection();
  }

  async listAgencyYandexCounters(): Promise<YandexCounterOption[]> {
    const token = await this.getAgencyYandexToken();
    if (!token) {
      throw new ValidationError("Агентский аккаунт Яндекс Метрики не подключён на уровне платформы");
    }
    const { counters } = await this.fetchYandexCountersByToken(token, 100);
    return counters;
  }

  async verifyAgencyCounterAccess(
    counterId: string,
    createGoals = false,
  ): Promise<YandexAgencyCounterVerifyResult> {
    const cleanCounterId = counterId.trim();
    if (!cleanCounterId) {
      throw new ValidationError("Укажите номер счётчика Яндекс Метрики");
    }

    const token = await this.getAgencyYandexToken();
    if (!token) {
      throw new ValidationError(
        "Агентский аккаунт Яндекс Метрики не подключён в настройках платформы",
      );
    }

    const statusInfo = await this.getAgencyYandexStatus();
    const loginHint = statusInfo.accountLogin
      ? `аккаунту ${statusInfo.accountLogin}`
      : "агентскому аккаунту GETVOXLY";

    const res = await fetch(
      `https://api-metrika.yandex.net/management/v1/counter/${encodeURIComponent(cleanCounterId)}`,
      {
        headers: { Authorization: `OAuth ${token}` },
        signal: AbortSignal.timeout(8000),
      },
    );

    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        throw new ValidationError(
          `Нет доступа к счётчику №${cleanCounterId}. Выдайте гостевой доступ с правами «Редактирование» ${loginHint} в настройках Яндекс Метрики.`,
        );
      }
      const txt = await res.text();
      throw new ValidationError(`Яндекс Метрика API (${res.status}): ${txt.slice(0, 150)}`);
    }

    const json = (await res.json()) as {
      counter?: {
        id?: number;
        name?: string;
        site?: string;
        permission?: string;
      };
    };

    const counter = json.counter;
    const permission = counter?.permission || "view";
    const canWrite = permission === "own" || permission === "edit";

    let createdGoals: string[] = [];
    if (canWrite && createGoals) {
      createdGoals = await ensureYandexDefaultGoals(cleanCounterId, token);
    }

    return {
      counterId: String(counter?.id ?? cleanCounterId),
      name: counter?.name || `Счётчик ${cleanCounterId}`,
      site: counter?.site || "",
      permission,
      canWrite,
      createdGoals,
      warning: canWrite
        ? null
        : `Выдан доступ «Только просмотр» (${permission}). Для загрузки офлайн-конверсий и создания целей нужны права «Редактирование» для ${loginHint}.`,
    };
  }

  async listYandexCounters(tenantId: string, sessionId: string): Promise<YandexCounterOption[]> {
    const session = await this.loadOAuthSession(tenantId, "yandex", sessionId);
    const { counters } = await this.fetchYandexCountersByToken(session.accessToken, 100);
    return counters;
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
    const createdGoals =
      input.createGoals !== false
        ? await ensureYandexDefaultGoals(input.counterId, session.accessToken)
        : [];

    const integration = await analyticsIntegrationsService.createIntegration(tenantId, {
      provider: "yandex",
      name: input.siteName,
      siteName: input.siteName,
      siteUrl: input.siteUrl || null,
      counterId: input.counterId,
      authMode: "custom_token",
      isActive: true,
      credentials: { oauthToken: session.accessToken },
      config: { counterId: input.counterId },
      eventRules: { onLeadCreated: true, onDealWon: true, onFirstMessage: true },
    });

    return { integration, createdGoals };
  }

  getGoogleAdsFeedUrl(
    tenantId: string,
    optionsOrConversionName: string | GoogleAdsFeedOptions = {},
  ): {
    feedUrl: string;
    conversionName: string;
  } {
    const opts: GoogleAdsFeedOptions =
      typeof optionsOrConversionName === "string"
        ? {
            leadName:
              optionsOrConversionName.trim() && optionsOrConversionName.trim() !== "GetVoxly Lead"
                ? optionsOrConversionName.trim()
                : undefined,
          }
        : optionsOrConversionName;

    const cleanName = (opts.leadName || "CRM Lead").trim() || "CRM Lead";
    const token = signBase64Payload({
      tenantId,
      conversionName: cleanName,
    } satisfies SignedFeedTokenPayload);

    const url = new URL(`${getPublicApiBase()}/api/v1/analytics/google-ads-feed/${token}.csv`);
    const cleanSite = normalizeFeedSiteHost(opts.site);
    if (cleanSite) url.searchParams.set("site", cleanSite);
    if (opts.tz?.trim()) url.searchParams.set("tz", resolveValidTimeZone(opts.tz));
    const cleanCurrency = normalizeCurrencyCode(opts.currency);
    if (cleanCurrency) url.searchParams.set("currency", cleanCurrency);
    if (opts.days && Number.isFinite(opts.days)) {
      url.searchParams.set("days", String(Math.min(90, Math.max(1, Math.round(opts.days)))));
    }
    if (opts.chatName?.trim()) url.searchParams.set("chatName", opts.chatName.trim());
    if (opts.leadName?.trim()) url.searchParams.set("leadName", opts.leadName.trim());
    if (opts.purchaseName?.trim()) url.searchParams.set("purchaseName", opts.purchaseName.trim());
    if (opts.events && opts.events.length > 0 && opts.events.length < 3) {
      url.searchParams.set("events", opts.events.join(","));
    }
    if (opts.includeBraid) url.searchParams.set("includeBraid", "1");

    return {
      feedUrl: url.toString(),
      conversionName: cleanName,
    };
  }

  async generateGoogleAdsCsv(
    rawToken: string,
    options: GoogleAdsFeedOptions = {},
  ): Promise<string> {
    const cleanToken = rawToken.replace(/\.csv$/i, "");
    const payload = verifyBase64Payload<SignedFeedTokenPayload>(cleanToken);
    if (!payload || !payload.tenantId) {
      throw new ValidationError("Недействительная ссылка CSV-фида Google Ads");
    }

    const resolved = resolveGoogleAdsFeedOptions(payload, options);

    const candidates = await withTenant(payload.tenantId, async (tx) => {
      return tx.query<GoogleAdsDealCandidateRow>(
        `SELECT d.id AS deal_id,
                COALESCE(
                  NULLIF(TRIM(d.custom_fields->>'gclid'), ''),
                  NULLIF(TRIM(d.custom_fields->'click_ids'->>'gclid'), ''),
                  NULLIF(TRIM(d.source_metadata->>'gclid'), ''),
                  NULLIF(TRIM(d.source_metadata->'clickIds'->>'gclid'), ''),
                  NULLIF(TRIM(d.source_metadata->'click_ids'->>'gclid'), ''),
                  NULLIF(TRIM(d.source_metadata->'analytics'->>'gclid'), ''),
                  NULLIF(TRIM(d.source_metadata->'form_data'->>'gclid'), ''),
                  NULLIF(TRIM(c.custom_fields->>'gclid'), ''),
                  NULLIF(TRIM(c.custom_fields->'click_ids'->>'gclid'), '')
                ) AS gclid,
                COALESCE(
                  NULLIF(TRIM(d.custom_fields->>'gbraid'), ''),
                  NULLIF(TRIM(d.custom_fields->'click_ids'->>'gbraid'), ''),
                  NULLIF(TRIM(d.source_metadata->>'gbraid'), ''),
                  NULLIF(TRIM(d.source_metadata->'clickIds'->>'gbraid'), ''),
                  NULLIF(TRIM(d.source_metadata->'click_ids'->>'gbraid'), ''),
                  NULLIF(TRIM(d.source_metadata->'analytics'->>'gbraid'), ''),
                  NULLIF(TRIM(d.source_metadata->'form_data'->>'gbraid'), ''),
                  NULLIF(TRIM(c.custom_fields->>'gbraid'), ''),
                  NULLIF(TRIM(c.custom_fields->'click_ids'->>'gbraid'), '')
                ) AS gbraid,
                COALESCE(
                  NULLIF(TRIM(d.custom_fields->>'wbraid'), ''),
                  NULLIF(TRIM(d.custom_fields->'click_ids'->>'wbraid'), ''),
                  NULLIF(TRIM(d.source_metadata->>'wbraid'), ''),
                  NULLIF(TRIM(d.source_metadata->'clickIds'->>'wbraid'), ''),
                  NULLIF(TRIM(d.source_metadata->'click_ids'->>'wbraid'), ''),
                  NULLIF(TRIM(d.source_metadata->'analytics'->>'wbraid'), ''),
                  NULLIF(TRIM(d.source_metadata->'form_data'->>'wbraid'), ''),
                  NULLIF(TRIM(c.custom_fields->>'wbraid'), ''),
                  NULLIF(TRIM(c.custom_fields->'click_ids'->>'wbraid'), '')
                ) AS wbraid,
                d.budget::text AS budget,
                COALESCE(NULLIF(d.currency, ''), 'USD') AS currency,
                s.is_won,
                s.name AS stage_name,
                d.created_at,
                d.updated_at,
                d.closed_at,
                (d.source_widget_id IS NOT NULL) AS has_widget,
                c.channel AS contact_channel,
                d.source_metadata->>'channel' AS source_channel,
                (NULLIF(TRIM(COALESCE(c.phone, '')), '') IS NOT NULL
                  OR NULLIF(TRIM(COALESCE(c.email, '')), '') IS NOT NULL) AS has_contact,
                (
                  SELECT COUNT(*)::int
                  FROM deal_messages m
                  WHERE m.tenant_id = $1
                    AND m.deal_id = d.id
                    AND m.channel = 'webchat'
                    AND m.direction = 'inbound'
                ) AS webchat_inbound_count,
                (
                  SELECT MIN(m.created_at)
                  FROM deal_messages m
                  WHERE m.tenant_id = $1
                    AND m.deal_id = d.id
                    AND m.channel = 'webchat'
                    AND m.direction = 'inbound'
                ) AS first_webchat_msg_at,
                (
                  SELECT MIN(h.created_at)
                  FROM deal_stage_history h
                  JOIN stages hs ON hs.id = h.to_stage_id
                  WHERE h.tenant_id = $1
                    AND h.deal_id = d.id
                    AND (hs.name ILIKE '%лид%' OR hs.name ILIKE '%lead%' OR hs.name ILIKE '%квалифиц%')
                ) AS first_lead_stage_at,
                (
                  SELECT MAX(h.created_at)
                  FROM deal_stage_history h
                  JOIN stages hs ON hs.id = h.to_stage_id
                  WHERE h.tenant_id = $1
                    AND h.deal_id = d.id
                    AND hs.is_won = true
                ) AS won_stage_at,
                d.source_metadata->>'site_url' AS site_url,
                d.source_metadata->>'page_url' AS page_url,
                d.source_metadata->>'url' AS meta_url,
                d.source_metadata->'page'->>'domain' AS page_domain,
                d.source_metadata->'page'->>'url' AS page_meta_url,
                d.custom_fields->>'page_url' AS deal_page_url,
                c.custom_fields->>'page_url' AS contact_page_url
         FROM deals d
         JOIN stages s ON s.id = d.stage_id
         LEFT JOIN contacts c ON c.id = d.contact_id AND c.deleted_at IS NULL
         WHERE d.tenant_id = $1
           AND d.deleted_at IS NULL
           AND GREATEST(d.created_at, d.updated_at, COALESCE(d.closed_at, d.created_at)) >= now() - make_interval(days => $2)
           AND (
             COALESCE(
               NULLIF(TRIM(d.custom_fields->>'gclid'), ''),
               NULLIF(TRIM(d.custom_fields->'click_ids'->>'gclid'), ''),
               NULLIF(TRIM(d.source_metadata->>'gclid'), ''),
               NULLIF(TRIM(d.source_metadata->'clickIds'->>'gclid'), ''),
               NULLIF(TRIM(d.source_metadata->'click_ids'->>'gclid'), ''),
               NULLIF(TRIM(d.source_metadata->'analytics'->>'gclid'), ''),
               NULLIF(TRIM(d.source_metadata->'form_data'->>'gclid'), ''),
               NULLIF(TRIM(c.custom_fields->>'gclid'), ''),
               NULLIF(TRIM(c.custom_fields->'click_ids'->>'gclid'), '')
             ) IS NOT NULL
             OR (
               $3::boolean = true
               AND COALESCE(
                 NULLIF(TRIM(d.custom_fields->>'gbraid'), ''),
                 NULLIF(TRIM(d.custom_fields->'click_ids'->>'gbraid'), ''),
                 NULLIF(TRIM(d.source_metadata->>'gbraid'), ''),
                 NULLIF(TRIM(d.source_metadata->'clickIds'->>'gbraid'), ''),
                 NULLIF(TRIM(d.source_metadata->'click_ids'->>'gbraid'), ''),
                 NULLIF(TRIM(d.source_metadata->'analytics'->>'gbraid'), ''),
                 NULLIF(TRIM(d.source_metadata->'form_data'->>'gbraid'), ''),
                 NULLIF(TRIM(c.custom_fields->>'gbraid'), ''),
                 NULLIF(TRIM(c.custom_fields->'click_ids'->>'gbraid'), ''),
                 NULLIF(TRIM(d.custom_fields->>'wbraid'), ''),
                 NULLIF(TRIM(d.custom_fields->'click_ids'->>'wbraid'), ''),
                 NULLIF(TRIM(d.source_metadata->>'wbraid'), ''),
                 NULLIF(TRIM(d.source_metadata->'clickIds'->>'wbraid'), ''),
                 NULLIF(TRIM(d.source_metadata->'click_ids'->>'wbraid'), ''),
                 NULLIF(TRIM(d.source_metadata->'analytics'->>'wbraid'), ''),
                 NULLIF(TRIM(d.source_metadata->'form_data'->>'wbraid'), ''),
                 NULLIF(TRIM(c.custom_fields->>'wbraid'), ''),
                 NULLIF(TRIM(c.custom_fields->'click_ids'->>'wbraid'), '')
               ) IS NOT NULL
             )
           )
         ORDER BY d.created_at DESC
         LIMIT 2000`,
        [payload.tenantId, resolved.days, resolved.includeBraid],
      );
    });

    const rows = buildGoogleAdsConversionRows(candidates, resolved);
    return renderGoogleAdsCsv(rows, resolved);
  }
}

export const analyticsOAuthService = new AnalyticsOAuthService();
