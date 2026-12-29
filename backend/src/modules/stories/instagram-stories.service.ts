import { createHmac, timingSafeEqual } from "node:crypto";
import { getEnv } from "../../config/env.js";
import { queryOne, runWithTenantContext } from "../../db/client.js";
import { ValidationError } from "../../plugins/errorHandler.js";
import { decryptSecret, encryptSecret, isEncrypted } from "../../services/credentials-cipher.js";
import type {
  StoryDeletePayload,
  StoryDeleteResult,
  StoryPublishPayload,
  StoryPublishResult,
} from "../channels/outbound-registry.js";

// ---------------------------------------------------------------------------
// Коннектор Instagram Graph API OAuth & Stories (Content Publishing API).
//
// Токены шифруются через `encryptSecret()` (AES-256-GCM) и никогда не
// отдаются на клиент. OAuth-state подписывается HMAC-SHA256 с проверкой срока.
// ---------------------------------------------------------------------------

const META_GRAPH_VERSION = "v21.0";
const META_GRAPH_BASE = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
const META_AUTH_BASE = `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`;
const STATE_TTL_MS = 15 * 60 * 1000;

interface SignedOAuthState {
  tenantId: string;
  provider: "instagram";
  returnUrl: string;
  exp: number;
}

interface InstagramCredentials {
  igUserId?: string;
  username?: string;
  pageId?: string;
  pageName?: string;
  accessTokenEnc?: string;
  tokenExpiresAt?: string | null;
}

function getStateSecret(): string {
  return getEnv().META_APP_SECRET || getEnv().JWT_SECRET;
}

export function signInstagramOAuthState(tenantId: string, returnUrl: string): string {
  const payload: SignedOAuthState = {
    tenantId,
    provider: "instagram",
    returnUrl,
    exp: Date.now() + STATE_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", getStateSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyInstagramOAuthState(state: string): SignedOAuthState {
  const [encoded, sig] = state.split(".");
  if (!encoded || !sig) {
    throw new ValidationError("Некорректный параметр OAuth state", {});
  }
  const expected = createHmac("sha256", getStateSecret()).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new ValidationError("Подпись OAuth state не прошла проверку", {});
  }
  let parsed: SignedOAuthState;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SignedOAuthState;
  } catch {
    throw new ValidationError("Повреждённый OAuth state", {});
  }
  if (parsed.provider !== "instagram" || !parsed.tenantId || Date.now() > parsed.exp) {
    throw new ValidationError("Срок действия OAuth state истёк", {});
  }
  return parsed;
}

function safeDecrypt(value: string | undefined): string | null {
  if (!value) return null;
  if (!isEncrypted(value)) return value;
  try {
    return decryptSecret(value);
  } catch {
    return null;
  }
}

function resolvePublicMediaUrl(rawUrl: string): string {
  if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
    return rawUrl;
  }
  const base = (getEnv().PUBLIC_API_URL || "https://api.getvoxly.ru").replace(/\/+$/, "");
  return rawUrl.startsWith("/") ? `${base}${rawUrl}` : `${base}/${rawUrl}`;
}

export class InstagramStoriesService {
  get isOAuthConfigured(): boolean {
    const env = getEnv();
    return Boolean(env.META_APP_ID && env.META_APP_SECRET);
  }

  private get redirectUri(): string {
    const env = getEnv();
    if (env.META_OAUTH_REDIRECT_URI) return env.META_OAUTH_REDIRECT_URI;
    const base = (env.PUBLIC_API_URL || "https://api.getvoxly.ru").replace(/\/+$/, "");
    return `${base}/api/v1/stories/oauth/instagram/callback`;
  }

  buildAuthorizeUrl(tenantId: string, returnUrl: string): string {
    const env = getEnv();
    if (!env.META_APP_ID || !env.META_APP_SECRET) {
      throw new ValidationError(
        "OAuth Meta/Instagram не настроен (укажите META_APP_ID и META_APP_SECRET)",
        {},
      );
    }
    const state = signInstagramOAuthState(tenantId, returnUrl);
    const params = new URLSearchParams({
      client_id: env.META_APP_ID,
      redirect_uri: this.redirectUri,
      state,
      response_type: "code",
      scope: [
        "instagram_basic",
        "instagram_content_publish",
        "instagram_manage_contents",
        "pages_show_list",
        "pages_read_engagement",
      ].join(","),
    });
    return `${META_AUTH_BASE}?${params.toString()}`;
  }

  async handleOAuthCallback(input: {
    code: string;
    state: string;
  }): Promise<{ returnUrl: string; connectedCount: number }> {
    const env = getEnv();
    if (!env.META_APP_ID || !env.META_APP_SECRET) {
      throw new ValidationError("OAuth Meta/Instagram не настроен", {});
    }
    const verified = verifyInstagramOAuthState(input.state);

    // 1. Обмен code -> short-lived user token
    const tokenParams = new URLSearchParams({
      client_id: env.META_APP_ID,
      client_secret: env.META_APP_SECRET,
      redirect_uri: this.redirectUri,
      code: input.code,
    });
    const tokenRes = await fetch(`${META_GRAPH_BASE}/oauth/access_token?${tokenParams.toString()}`, {
      signal: AbortSignal.timeout(20_000),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      error?: { message?: string };
    };
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new ValidationError(
        `Meta OAuth ошибка обмена кода: ${tokenJson.error?.message ?? `HTTP ${tokenRes.status}`}`,
        {},
      );
    }

    // 2. Обмен на long-lived token (60 дней)
    const longParams = new URLSearchParams({
      grant_type: "fb_exchange_token",
      client_id: env.META_APP_ID,
      client_secret: env.META_APP_SECRET,
      fb_exchange_token: tokenJson.access_token,
    });
    const longRes = await fetch(`${META_GRAPH_BASE}/oauth/access_token?${longParams.toString()}`, {
      signal: AbortSignal.timeout(20_000),
    });
    const longJson = (await longRes.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
    };
    const userToken = longJson.access_token ?? tokenJson.access_token;
    const tokenExpiresAt =
      typeof longJson.expires_in === "number"
        ? new Date(Date.now() + longJson.expires_in * 1000).toISOString()
        : null;

    // 3. Получаем Facebook Pages с привязанными Instagram Business/Creator аккаунтами
    const pagesRes = await fetch(
      `${META_GRAPH_BASE}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name}&access_token=${encodeURIComponent(userToken)}`,
      { signal: AbortSignal.timeout(20_000) },
    );
    const pagesJson = (await pagesRes.json().catch(() => ({}))) as {
      data?: Array<{
        id: string;
        name: string;
        access_token?: string;
        instagram_business_account?: { id: string; username?: string; name?: string };
      }>;
      error?: { message?: string };
    };
    if (!pagesRes.ok) {
      throw new ValidationError(
        `Meta Graph API /me/accounts ошибка: ${pagesJson.error?.message ?? `HTTP ${pagesRes.status}`}`,
        {},
      );
    }

    let connectedCount = 0;
    const pages = Array.isArray(pagesJson.data) ? pagesJson.data : [];

    await runWithTenantContext(verified.tenantId, async () => {
      for (const page of pages) {
        const ig = page.instagram_business_account;
        if (!ig?.id) continue;
        const creds: InstagramCredentials = {
          igUserId: ig.id,
          username: ig.username ?? ig.id,
          pageId: page.id,
          pageName: page.name,
          accessTokenEnc: encryptSecret(page.access_token ?? userToken),
          tokenExpiresAt,
        };
        const label = ig.username ? `@${ig.username}` : ig.name || page.name || `IG ${ig.id}`;
        const existing = await queryOne<{ id: string }>(
          `SELECT id FROM channel_accounts
           WHERE tenant_id = $1 AND channel = 'instagram' AND remote_user_id = $2 AND deleted_at IS NULL`,
          [verified.tenantId, ig.id],
        );
        if (existing) {
          await queryOne(
            `UPDATE channel_accounts
             SET label = $3, external_id = $4, status = 'connected', status_message = '',
                 credentials = $5::jsonb, connected_at = now(), updated_at = now()
             WHERE tenant_id = $1 AND id = $2`,
            [verified.tenantId, existing.id, label, `@${creds.username}`, JSON.stringify(creds)],
          );
        } else {
          await queryOne(
            `INSERT INTO channel_accounts
               (tenant_id, channel, label, external_id, remote_user_id, status, status_message, credentials, connected_at)
             VALUES ($1, 'instagram', $2, $3, $4, 'connected', '', $5::jsonb, now())`,
            [verified.tenantId, label, `@${creds.username}`, ig.id, JSON.stringify(creds)],
          );
        }
        connectedCount += 1;
      }
    });

    return { returnUrl: verified.returnUrl, connectedCount };
  }

  /**
   * Ручное подключение Instagram Business/Creator по User ID и long-lived token.
   */
  async connectManual(
    tenantId: string,
    input: { label?: string; igUserId: string; accessToken: string },
  ): Promise<{ id: string; label: string; username: string }> {
    const cleanId = input.igUserId.trim();
    const cleanToken = input.accessToken.trim();
    if (!/^\d+$/.test(cleanId)) {
      throw new ValidationError("Instagram User ID должен содержать только цифры", {});
    }

    const checkRes = await fetch(
      `${META_GRAPH_BASE}/${encodeURIComponent(cleanId)}?fields=id,username,name&access_token=${encodeURIComponent(cleanToken)}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    const checkJson = (await checkRes.json().catch(() => ({}))) as {
      id?: string;
      username?: string;
      name?: string;
      error?: { message?: string };
    };
    if (!checkRes.ok || !checkJson.id) {
      throw new ValidationError(
        `Не удалось проверить токен Instagram: ${checkJson.error?.message ?? `HTTP ${checkRes.status}`}`,
        {},
      );
    }

    const username = checkJson.username ?? cleanId;
    const label = input.label?.trim() || (checkJson.username ? `@${checkJson.username}` : `IG ${cleanId}`);
    const creds: InstagramCredentials = {
      igUserId: cleanId,
      username,
      accessTokenEnc: encryptSecret(cleanToken),
      tokenExpiresAt: null,
    };

    const existing = await queryOne<{ id: string }>(
      `SELECT id FROM channel_accounts
       WHERE tenant_id = $1 AND channel = 'instagram' AND remote_user_id = $2 AND deleted_at IS NULL`,
      [tenantId, cleanId],
    );
    if (existing) {
      await queryOne(
        `UPDATE channel_accounts
         SET label = $3, external_id = $4, status = 'connected', status_message = '',
             credentials = $5::jsonb, connected_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, existing.id, label, `@${username}`, JSON.stringify(creds)],
      );
      return { id: existing.id, label, username };
    }

    const created = await queryOne<{ id: string }>(
      `INSERT INTO channel_accounts
         (tenant_id, channel, label, external_id, remote_user_id, status, status_message, credentials, connected_at)
       VALUES ($1, 'instagram', $2, $3, $4, 'connected', '', $5::jsonb, now())
       RETURNING id`,
      [tenantId, label, `@${username}`, cleanId, JSON.stringify(creds)],
    );
    if (!created) throw new Error("Не удалось сохранить аккаунт Instagram");
    return { id: created.id, label, username };
  }

  /**
   * 2-шаговая публикация сторис в Instagram Graph API: create container -> poll -> publish.
   * Интерактивные стикеры IG API не поддерживает: используйте `burnedMediaUrl` с Canvas burn-in.
   */
  async publishStory(payload: StoryPublishPayload): Promise<StoryPublishResult> {
    if (!payload.channelAccountId) {
      return { ok: false, reason: "Не указан аккаунт Instagram" };
    }
    const acc = await queryOne<{ credentials: InstagramCredentials | null }>(
      `SELECT credentials FROM channel_accounts
       WHERE tenant_id = $1 AND id = $2 AND channel = 'instagram' AND deleted_at IS NULL`,
      [payload.tenantId, payload.channelAccountId],
    );
    const igUserId = acc?.credentials?.igUserId;
    const accessToken = safeDecrypt(acc?.credentials?.accessTokenEnc);
    if (!igUserId || !accessToken) {
      return { ok: false, reason: "Аккаунт Instagram не авторизован (нет igUserId или токена)" };
    }

    const publicUrl = resolvePublicMediaUrl(payload.burnedMediaUrl || payload.mediaUrl);
    const createParams = new URLSearchParams({
      media_type: "STORIES",
      access_token: accessToken,
    });
    if (payload.mediaType === "video") {
      createParams.set("video_url", publicUrl);
    } else {
      createParams.set("image_url", publicUrl);
    }

    try {
      const containerRes = await fetch(
        `${META_GRAPH_BASE}/${encodeURIComponent(igUserId)}/media`,
        {
          method: "POST",
          body: createParams,
          signal: AbortSignal.timeout(30_000),
        },
      );
      const containerJson = (await containerRes.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };
      if (!containerRes.ok || !containerJson.id) {
        return {
          ok: false,
          reason: `Instagram media container ошибка: ${containerJson.error?.message ?? `HTTP ${containerRes.status}`}`,
        };
      }

      const creationId = containerJson.id;

      // Polling готовности контейнера (особенно важно для видео)
      for (let attempt = 0; attempt < 8; attempt++) {
        const statusRes = await fetch(
          `${META_GRAPH_BASE}/${encodeURIComponent(creationId)}?fields=status_code&access_token=${encodeURIComponent(accessToken)}`,
          { signal: AbortSignal.timeout(15_000) },
        );
        const statusJson = (await statusRes.json().catch(() => ({}))) as { status_code?: string };
        if (statusJson.status_code === "FINISHED" || payload.mediaType === "photo") {
          break;
        }
        if (statusJson.status_code === "ERROR") {
          return { ok: false, reason: "Instagram не смог обработать медиафайл сторис" };
        }
        await new Promise((resolve) => setTimeout(resolve, 2500));
      }

      const publishParams = new URLSearchParams({
        creation_id: creationId,
        access_token: accessToken,
      });
      const publishRes = await fetch(
        `${META_GRAPH_BASE}/${encodeURIComponent(igUserId)}/media_publish`,
        {
          method: "POST",
          body: publishParams,
          signal: AbortSignal.timeout(30_000),
        },
      );
      const publishJson = (await publishRes.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };
      if (!publishRes.ok || !publishJson.id) {
        return {
          ok: false,
          reason: `Instagram media_publish ошибка: ${publishJson.error?.message ?? `HTTP ${publishRes.status}`}`,
        };
      }

      return { ok: true, externalId: publishJson.id, externalMeta: { igUserId } };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : "Ошибка запроса к Instagram Graph API",
      };
    }
  }

  /**
   * Удаление опубликованной сторис Instagram (`DELETE /{media-id}`).
   */
  async deleteStory(payload: StoryDeletePayload): Promise<StoryDeleteResult> {
    if (!payload.channelAccountId) {
      return { ok: false, reason: "Не указан аккаунт Instagram" };
    }
    const acc = await queryOne<{ credentials: InstagramCredentials | null }>(
      `SELECT credentials FROM channel_accounts
       WHERE tenant_id = $1 AND id = $2 AND channel = 'instagram' AND deleted_at IS NULL`,
      [payload.tenantId, payload.channelAccountId],
    );
    const accessToken = safeDecrypt(acc?.credentials?.accessTokenEnc);
    if (!accessToken) {
      return { ok: false, reason: "Токен Instagram не найден" };
    }

    try {
      const res = await fetch(
        `${META_GRAPH_BASE}/${encodeURIComponent(payload.externalStoryId)}?access_token=${encodeURIComponent(accessToken)}`,
        { method: "DELETE", signal: AbortSignal.timeout(20_000) },
      );
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: { message?: string };
      };
      if (!res.ok || json.success === false) {
        return {
          ok: false,
          reason: `Instagram deleteStory ошибка: ${json.error?.message ?? `HTTP ${res.status}`}`,
        };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : "Ошибка удаления сторис в Instagram",
      };
    }
  }
}
