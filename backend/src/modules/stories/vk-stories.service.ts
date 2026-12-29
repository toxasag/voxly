import { createHmac, timingSafeEqual } from "node:crypto";
import { getEnv } from "../../config/env.js";
import { queryOne, runWithTenantContext } from "../../db/client.js";
import { ValidationError } from "../../plugins/errorHandler.js";
import { decryptSecret, encryptSecret, isEncrypted } from "../../services/credentials-cipher.js";
import { resolveOutboundMedia } from "../channels/media-resolver.js";
import type {
  StoryDeletePayload,
  StoryDeleteResult,
  StoryPublishPayload,
  StoryPublishResult,
} from "../channels/outbound-registry.js";

// ---------------------------------------------------------------------------
// Коннектор VK API OAuth & Stories (`stories.getPhotoUploadServer` /
// `stories.getVideoUploadServer` -> upload -> `stories.save` / `stories.delete`).
//
// Токены шифруются через `encryptSecret()` (AES-256-GCM). OAuth-state
// подписывается HMAC-SHA256 с проверкой срока действия.
// ---------------------------------------------------------------------------

const VK_API_VERSION = "5.199";
const VK_API_BASE = "https://api.vk.com/method";
const VK_OAUTH_AUTHORIZE = "https://oauth.vk.com/authorize";
const VK_OAUTH_TOKEN = "https://oauth.vk.com/access_token";
const STATE_TTL_MS = 15 * 60 * 1000;

interface SignedVkState {
  tenantId: string;
  provider: "vk";
  returnUrl: string;
  exp: number;
}

interface VkCredentials {
  ownerId?: string;
  groupId?: string | null;
  screenName?: string;
  accessTokenEnc?: string;
}

function getStateSecret(): string {
  return getEnv().VK_APP_SECRET || getEnv().JWT_SECRET;
}

export function signVkOAuthState(tenantId: string, returnUrl: string): string {
  const payload: SignedVkState = {
    tenantId,
    provider: "vk",
    returnUrl,
    exp: Date.now() + STATE_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", getStateSecret()).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyVkOAuthState(state: string): SignedVkState {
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
  let parsed: SignedVkState;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SignedVkState;
  } catch {
    throw new ValidationError("Повреждённый OAuth state", {});
  }
  if (parsed.provider !== "vk" || !parsed.tenantId || Date.now() > parsed.exp) {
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

export class VkStoriesService {
  get isOAuthConfigured(): boolean {
    const env = getEnv();
    return Boolean(env.VK_APP_ID && env.VK_APP_SECRET);
  }

  private get redirectUri(): string {
    const env = getEnv();
    if (env.VK_OAUTH_REDIRECT_URI) return env.VK_OAUTH_REDIRECT_URI;
    const base = (env.PUBLIC_API_URL || "https://api.getvoxly.ru").replace(/\/+$/, "");
    return `${base}/api/v1/stories/oauth/vk/callback`;
  }

  buildAuthorizeUrl(tenantId: string, returnUrl: string): string {
    const env = getEnv();
    if (!env.VK_APP_ID || !env.VK_APP_SECRET) {
      throw new ValidationError(
        "OAuth VK не настроен (укажите VK_APP_ID и VK_APP_SECRET)",
        {},
      );
    }
    const state = signVkOAuthState(tenantId, returnUrl);
    const params = new URLSearchParams({
      client_id: env.VK_APP_ID,
      redirect_uri: this.redirectUri,
      display: "page",
      scope: "stories,offline,groups,photos,video",
      response_type: "code",
      v: VK_API_VERSION,
      state,
    });
    return `${VK_OAUTH_AUTHORIZE}?${params.toString()}`;
  }

  async handleOAuthCallback(input: {
    code: string;
    state: string;
  }): Promise<{ returnUrl: string; connectedCount: number }> {
    const env = getEnv();
    if (!env.VK_APP_ID || !env.VK_APP_SECRET) {
      throw new ValidationError("OAuth VK не настроен", {});
    }
    const verified = verifyVkOAuthState(input.state);

    const tokenParams = new URLSearchParams({
      client_id: env.VK_APP_ID,
      client_secret: env.VK_APP_SECRET,
      redirect_uri: this.redirectUri,
      code: input.code,
    });
    const tokenRes = await fetch(`${VK_OAUTH_TOKEN}?${tokenParams.toString()}`, {
      signal: AbortSignal.timeout(20_000),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      user_id?: number;
      error_description?: string;
    };
    if (!tokenRes.ok || !tokenJson.access_token || !tokenJson.user_id) {
      throw new ValidationError(
        `VK OAuth ошибка обмена кода: ${tokenJson.error_description ?? `HTTP ${tokenRes.status}`}`,
        {},
      );
    }

    const userId = String(tokenJson.user_id);
    const accessToken = tokenJson.access_token;

    // Получаем имя профиля
    const userRes = await fetch(
      `${VK_API_BASE}/users.get?user_ids=${encodeURIComponent(userId)}&fields=screen_name&access_token=${encodeURIComponent(accessToken)}&v=${VK_API_VERSION}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    const userJson = (await userRes.json().catch(() => ({}))) as {
      response?: Array<{ first_name?: string; last_name?: string; screen_name?: string }>;
    };
    const profile = userJson.response?.[0];
    const displayName =
      [profile?.first_name, profile?.last_name].filter(Boolean).join(" ").trim() || `VK ${userId}`;
    const screenName = profile?.screen_name || `id${userId}`;

    const creds: VkCredentials = {
      ownerId: userId,
      groupId: null,
      screenName,
      accessTokenEnc: encryptSecret(accessToken),
    };

    await runWithTenantContext(verified.tenantId, async () => {
      const existing = await queryOne<{ id: string }>(
        `SELECT id FROM channel_accounts
         WHERE tenant_id = $1 AND channel = 'vk' AND remote_user_id = $2 AND deleted_at IS NULL`,
        [verified.tenantId, userId],
      );
      if (existing) {
        await queryOne(
          `UPDATE channel_accounts
           SET label = $3, external_id = $4, status = 'connected', status_message = '',
               credentials = $5::jsonb, connected_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [verified.tenantId, existing.id, displayName, screenName, JSON.stringify(creds)],
        );
      } else {
        await queryOne(
          `INSERT INTO channel_accounts
             (tenant_id, channel, label, external_id, remote_user_id, status, status_message, credentials, connected_at)
           VALUES ($1, 'vk', $2, $3, $4, 'connected', '', $5::jsonb, now())`,
          [verified.tenantId, displayName, screenName, userId, JSON.stringify(creds)],
        );
      }
    });

    return { returnUrl: verified.returnUrl, connectedCount: 1 };
  }

  /**
   * Ручное подключение VK-профиля или сообщества по access_token с правом `stories`.
   */
  async connectManual(
    tenantId: string,
    input: { label?: string; accessToken: string; groupId?: string },
  ): Promise<{ id: string; label: string; externalId: string }> {
    const cleanToken = input.accessToken.trim();
    const cleanGroupId = input.groupId?.replace(/\D/g, "").trim() || null;

    let remoteId: string;
    let label = input.label?.trim() || "";
    let externalId: string;

    if (cleanGroupId) {
      const grpRes = await fetch(
        `${VK_API_BASE}/groups.getById?group_id=${encodeURIComponent(cleanGroupId)}&access_token=${encodeURIComponent(cleanToken)}&v=${VK_API_VERSION}`,
        { signal: AbortSignal.timeout(15_000) },
      );
      const grpJson = (await grpRes.json().catch(() => ({}))) as {
        response?: { groups?: Array<{ id?: number; name?: string; screen_name?: string }> };
        error?: { error_msg?: string };
      };
      const grp = grpJson.response?.groups?.[0];
      if (!grpRes.ok || grpJson.error) {
        throw new ValidationError(
          `Не удалось проверить сообщество VK: ${grpJson.error?.error_msg ?? `HTTP ${grpRes.status}`}`,
          {},
        );
      }
      remoteId = `-${cleanGroupId}`;
      externalId = grp?.screen_name || `club${cleanGroupId}`;
      if (!label) label = grp?.name || `VK ${externalId}`;
    } else {
      const usrRes = await fetch(
        `${VK_API_BASE}/users.get?fields=screen_name&access_token=${encodeURIComponent(cleanToken)}&v=${VK_API_VERSION}`,
        { signal: AbortSignal.timeout(15_000) },
      );
      const usrJson = (await usrRes.json().catch(() => ({}))) as {
        response?: Array<{ id?: number; first_name?: string; last_name?: string; screen_name?: string }>;
        error?: { error_msg?: string };
      };
      const usr = usrJson.response?.[0];
      if (!usrRes.ok || !usr?.id) {
        throw new ValidationError(
          `Не удалось проверить токен VK: ${usrJson.error?.error_msg ?? `HTTP ${usrRes.status}`}`,
          {},
        );
      }
      remoteId = String(usr.id);
      externalId = usr.screen_name || `id${usr.id}`;
      if (!label) {
        label = [usr.first_name, usr.last_name].filter(Boolean).join(" ").trim() || `VK ${externalId}`;
      }
    }

    const creds: VkCredentials = {
      ownerId: remoteId,
      groupId: cleanGroupId,
      screenName: externalId,
      accessTokenEnc: encryptSecret(cleanToken),
    };

    const existing = await queryOne<{ id: string }>(
      `SELECT id FROM channel_accounts
       WHERE tenant_id = $1 AND channel = 'vk' AND remote_user_id = $2 AND deleted_at IS NULL`,
      [tenantId, remoteId],
    );
    if (existing) {
      await queryOne(
        `UPDATE channel_accounts
         SET label = $3, external_id = $4, status = 'connected', status_message = '',
             credentials = $5::jsonb, connected_at = now(), updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, existing.id, label, externalId, JSON.stringify(creds)],
      );
      return { id: existing.id, label, externalId };
    }

    const created = await queryOne<{ id: string }>(
      `INSERT INTO channel_accounts
         (tenant_id, channel, label, external_id, remote_user_id, status, status_message, credentials, connected_at)
       VALUES ($1, 'vk', $2, $3, $4, 'connected', '', $5::jsonb, now())
       RETURNING id`,
      [tenantId, label, externalId, remoteId, JSON.stringify(creds)],
    );
    if (!created) throw new Error("Не удалось сохранить аккаунт VK");
    return { id: created.id, label, externalId };
  }

  /**
   * Публикация сторис в VK API с поддержкой `link_url`/`link_text` и `clickable_stickers`.
   */
  async publishStory(payload: StoryPublishPayload): Promise<StoryPublishResult> {
    if (!payload.channelAccountId) {
      return { ok: false, reason: "Не указан аккаунт VK" };
    }
    const acc = await queryOne<{ credentials: VkCredentials | null }>(
      `SELECT credentials FROM channel_accounts
       WHERE tenant_id = $1 AND id = $2 AND channel = 'vk' AND deleted_at IS NULL`,
      [payload.tenantId, payload.channelAccountId],
    );
    const accessToken = safeDecrypt(acc?.credentials?.accessTokenEnc);
    if (!accessToken) {
      return { ok: false, reason: "Токен VK не найден или повреждён" };
    }

    const groupId = payload.styling?.vkOptions?.groupId ?? acc?.credentials?.groupId ?? undefined;
    const linkUrl = payload.styling?.vkOptions?.linkUrl ?? payload.linkUrl ?? undefined;
    const linkText = payload.styling?.vkOptions?.linkText ?? payload.linkText ?? "open";
    const addToNews = payload.styling?.vkOptions?.addToNews ?? true;

    const method =
      payload.mediaType === "video"
        ? "stories.getVideoUploadServer"
        : "stories.getPhotoUploadServer";

    const serverParams = new URLSearchParams({
      access_token: accessToken,
      v: VK_API_VERSION,
      add_to_news: addToNews ? "1" : "0",
    });
    if (groupId) serverParams.set("group_id", groupId);
    if (linkUrl) {
      serverParams.set("link_url", linkUrl);
      serverParams.set("link_text", linkText);
    }

    const clickableStickers: Array<Record<string, unknown>> = [];
    for (const area of payload.styling?.mediaAreas ?? []) {
      const x = Math.round(((area.coordinates?.x ?? 50) / 100) * 1080);
      const y = Math.round(((area.coordinates?.y ?? 75) / 100) * 1920);
      const clickableArea = [
        { x: Math.max(0, x - 200), y: Math.max(0, y - 60) },
        { x: Math.min(1080, x + 200), y: Math.max(0, y - 60) },
        { x: Math.min(1080, x + 200), y: Math.min(1920, y + 60) },
        { x: Math.max(0, x - 200), y: Math.min(1920, y + 60) },
      ];
      if (area.type === "url") {
        clickableStickers.push({
          type: "link",
          clickable_area: clickableArea,
          link: area.url,
          tooltip_text_key: "tooltip_open_default",
        });
      } else if (area.type === "hashtag") {
        clickableStickers.push({
          type: "hashtag",
          clickable_area: clickableArea,
          hashtag: area.hashtag.startsWith("#") ? area.hashtag : `#${area.hashtag}`,
        });
      } else if (area.type === "mention") {
        clickableStickers.push({
          type: "mention",
          clickable_area: clickableArea,
          mention: area.mention,
        });
      }
    }
    if (clickableStickers.length > 0) {
      serverParams.set(
        "clickable_stickers",
        JSON.stringify({
          original_width: 1080,
          original_height: 1920,
          clickable_stickers: clickableStickers,
        }),
      );
    }

    try {
      const uploadServerRes = await fetch(`${VK_API_BASE}/${method}?${serverParams.toString()}`, {
        signal: AbortSignal.timeout(20_000),
      });
      const uploadServerJson = (await uploadServerRes.json().catch(() => ({}))) as {
        response?: { upload_url?: string };
        error?: { error_msg?: string };
      };
      const uploadUrl = uploadServerJson.response?.upload_url;
      if (!uploadServerRes.ok || !uploadUrl) {
        return {
          ok: false,
          reason: `VK ${method} ошибка: ${uploadServerJson.error?.error_msg ?? `HTTP ${uploadServerRes.status}`}`,
        };
      }

      const effectiveUrl = payload.burnedMediaUrl || payload.mediaUrl;
      const media = await resolveOutboundMedia(effectiveUrl, payload.tenantId, payload.mediaType);
      if (!media) {
        return { ok: false, reason: `Не удалось загрузить медиафайл для VK: ${effectiveUrl}` };
      }

      const form = new FormData();
      const fieldName = payload.mediaType === "video" ? "video_file" : "file";
      const blob = new Blob([new Uint8Array(media.buffer)], { type: media.mimeType });
      form.append(fieldName, blob, media.filename);

      const uploadRes = await fetch(uploadUrl, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(60_000),
      });
      const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
        response?: { upload_result?: string };
        error?: { error_msg?: string };
      };
      const uploadResult = uploadJson.response?.upload_result;
      if (!uploadRes.ok || !uploadResult) {
        return {
          ok: false,
          reason: `VK upload ошибка: ${uploadJson.error?.error_msg ?? `HTTP ${uploadRes.status}`}`,
        };
      }

      const saveParams = new URLSearchParams({
        upload_results: uploadResult,
        access_token: accessToken,
        v: VK_API_VERSION,
      });
      const saveRes = await fetch(`${VK_API_BASE}/stories.save`, {
        method: "POST",
        body: saveParams,
        signal: AbortSignal.timeout(20_000),
      });
      const saveJson = (await saveRes.json().catch(() => ({}))) as {
        response?: { items?: Array<{ id?: number; owner_id?: number }> };
        error?: { error_msg?: string };
      };
      const item = saveJson.response?.items?.[0];
      if (!saveRes.ok || !item?.id || item.owner_id === undefined) {
        return {
          ok: false,
          reason: `VK stories.save ошибка: ${saveJson.error?.error_msg ?? `HTTP ${saveRes.status}`}`,
        };
      }

      return {
        ok: true,
        externalId: `${item.owner_id}_${item.id}`,
        externalMeta: { ownerId: item.owner_id, storyId: item.id },
      };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : "Ошибка запроса к VK API stories",
      };
    }
  }

  /**
   * Удаление опубликованной сторис VK (`stories.delete`).
   */
  async deleteStory(payload: StoryDeletePayload): Promise<StoryDeleteResult> {
    if (!payload.channelAccountId) {
      return { ok: false, reason: "Не указан аккаунт VK" };
    }
    const acc = await queryOne<{ credentials: VkCredentials | null }>(
      `SELECT credentials FROM channel_accounts
       WHERE tenant_id = $1 AND id = $2 AND channel = 'vk' AND deleted_at IS NULL`,
      [payload.tenantId, payload.channelAccountId],
    );
    const accessToken = safeDecrypt(acc?.credentials?.accessTokenEnc);
    if (!accessToken) {
      return { ok: false, reason: "Токен VK не найден" };
    }

    const [ownerPart, storyPart] = payload.externalStoryId.split("_");
    const ownerId =
      ownerPart ?? (payload.externalMeta?.ownerId !== undefined ? String(payload.externalMeta.ownerId) : "");
    const storyId =
      storyPart ?? (payload.externalMeta?.storyId !== undefined ? String(payload.externalMeta.storyId) : payload.externalStoryId);

    if (!ownerId || !storyId) {
      return { ok: false, reason: `Некорректный externalStoryId VK: ${payload.externalStoryId}` };
    }

    try {
      const params = new URLSearchParams({
        owner_id: ownerId,
        story_id: storyId,
        access_token: accessToken,
        v: VK_API_VERSION,
      });
      const res = await fetch(`${VK_API_BASE}/stories.delete?${params.toString()}`, {
        signal: AbortSignal.timeout(20_000),
      });
      const json = (await res.json().catch(() => ({}))) as {
        response?: number;
        error?: { error_msg?: string };
      };
      if (!res.ok || json.error) {
        return {
          ok: false,
          reason: `VK stories.delete ошибка: ${json.error?.error_msg ?? `HTTP ${res.status}`}`,
        };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : "Ошибка удаления сторис VK",
      };
    }
  }
}
