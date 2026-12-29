import { query, runWithPlatformScope, withTenant } from "../../../../db/client.js";
import { detectMimeFromBuffer } from "../../../../lib/mime.utils.js";
import { decryptSecret, encryptSecret } from "../../../../services/credentials-cipher.js";
import { extractMaxIdentity, normalizeMaxPhone, type MaxRawName } from "../../../channels/max-identity.js";
import type { MaxBridgeDialog, MaxBridgeDialogMessage, MaxPrivateDialogsResponse } from "../../../channels/max-bridge.service.js";
import {
  buildMaxDesktopUserAgent,
  buildMaxStorySettingsBitmask,
  buildMaxUserAgent,
  formatMaxRestrictionStatusMessage,
  isFatalMaxAuthError,
  isMaxProfileRestrictedError,
  MAX_DEFAULT_HEADER_UA,
  MAX_SEQ_LIMIT,
  MaxCommand,
  MaxOpcode,
  normalizeUuidDeviceId,
  openMaxTransport,
  packMaxFrame,
  parseMaxProfileRestrictions,
  resolveMaxClientMode,
  toMaxIdValue,
  unpackMaxFrame,
  type MaxClientMode,
  type MaxRpcTransport,
} from "./max-protocol.js";
import { resolveOutboundMedia } from "../../../channels/media-resolver.js";
import type {
  StoryDeletePayload,
  StoryDeleteResult,
  StoryPublishPayload,
  StoryPublishResult,
} from "../../../channels/outbound-registry.js";
import type {
  AdapterHealthStatus,
  IMessagingAdapter,
  InboundAttachment,
  IncomingEvent,
  MessageHistoryParams,
  MessagePage,
  NormalizedMessage,
  OutboundAttachment,
  ResolvedContact,
  SendMessageParams,
  SentMessageResult,
  Unsubscribe,
} from "../IMessagingAdapter.js";

// ---------------------------------------------------------------------------
// MaxTsAdapter — нативный TypeScript-клиент протокола web.max.ru (ver = 10).
//
// Работает напрямую с wss://api.oneme.ru/websocket:
//   - Binary framing ver=10 (10-байтовый BE header + MessagePack + ext 1 + LZ4)
//   - SessionInit (opcode 6) с userAgent web.max.ru 26.12.2, UUID v4 deviceId
//     и clientSessionId = BigInt(Date.now())
//   - Обязательные ACK (cmd=1) на server-initiated cmd=0 строго по схеме web.max.ru:
//       1 (ping, пустой payload), 128 ({ chatId, messageId }), 137 ({ callerId, conversationId })
//   - Дедупликация входящих по lastInSeq, read-timeout 35s, jittered backoff
//     реконнект и переотправка очереди с cmd=2 после повторного LOGIN
//   - Обновление токена из opcode 19 (LOGIN) и opcode 23 (AUTH_CONFIRM)
//   - Сброс сессии строго при ['login.token','login.blocked','login.flood','user.not.found']
// ---------------------------------------------------------------------------

const READ_TIMEOUT_MS = 35_000;
const HEARTBEAT_INTERVAL_MS = 10_000;
const PING_IDLE_THRESHOLD_MS = 15_000;
const RPC_TIMEOUT_MS = 20_000;
const UPLOAD_WAIT_TIMEOUT_MS = 60_000;
const VIDEO_DOWNLOAD_TIMEOUT_MS = 60_000;
const MEDIA_DOWNLOAD_TIMEOUT_MS = 30_000;
const CONTACT_CACHE_TTL_MS = 10 * 60_000;
const CONTACT_MISSING_PHONE_CACHE_TTL_MS = 3_000;

// okcdn.ru signs CDN URLs with srcAg=CHROME and rejects Node's default UA or an Origin header with HTTP 400.
export const MAX_CDN_DOWNLOAD_HEADERS: Record<string, string> = {
  "User-Agent": MAX_DEFAULT_HEADER_UA,
  Accept: "*/*",
};

/**
 * Выбирает URL видео с максимальным доступным качеством MP4_<quality> из ответа VIDEO_PLAY.
 */
export function selectMaxVideoPlayUrl(res: Record<string, unknown>): string | undefined {
  const numbered: Array<{ quality: number; url: string }> = [];
  for (const [key, val] of Object.entries(res)) {
    if (typeof val !== "string" || !val.trim()) continue;
    const match = key.match(/^MP4_(\d+)$/i);
    if (match?.[1]) {
      numbered.push({ quality: Number(match[1]), url: val.trim() });
    }
  }
  if (numbered.length > 0) {
    numbered.sort((a, b) => b.quality - a.quality);
    return numbered[0]?.url;
  }

  for (const [key, val] of Object.entries(res)) {
    if (typeof val === "string" && val.trim() && key.toUpperCase().startsWith("MP4")) {
      return val.trim();
    }
  }

  for (const fallbackKey of ["dynamicUrl", "dynamic_url", "url"] as const) {
    const candidate = res[fallbackKey];
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }

  return undefined;
}

export interface MaxSessionRecord {
  id: number | string;
  deviceId?: string;
  current?: boolean;
  client?: string;
  info?: string;
  time?: number;
  userAgent?: string;
  appVersion?: string;
  deviceName?: string;
  deviceType?: string;
  platform?: string;
  ip?: string;
  location?: string;
  created?: number;
  updated?: number;
  lastActivity?: number;
}

interface StoredMaxSession {
  token: string;
  deviceId: string;
  phone?: string;
  chatsSync?: number;
  contactsSync?: number;
  draftsSync?: number;
  presenceSync?: number;
  configHash?: string;
  userAgent?: Record<string, unknown> | null;
}

interface RawMaxAttach {
  _type?: string;
  type?: string;
  url?: string;
  token?: string;
  photoToken?: string;
  photoId?: number | string | bigint;
  baseUrl?: string;
  fileId?: number | string | bigint;
  videoId?: number | string | bigint;
  audioId?: number | string | bigint;
  name?: string;
  fileName?: string;
  size?: number;
  fileSize?: number;
  mimeType?: string;
  width?: number;
  height?: number;
  duration?: number;
  phone?: string | number;
  firstName?: string;
  lastName?: string;
  vcfBody?: string;
  contactId?: number | string | bigint;
}

interface RawMaxMessage {
  id?: number | string | bigint;
  sender?: number | string | bigint;
  senderId?: number | string | bigint;
  from?: number | string | bigint;
  chatId?: number | string | bigint;
  time?: number | bigint;
  date?: number | bigint;
  text?: string;
  out?: boolean;
  attaches?: RawMaxAttach[];
  link?: {
    type?: string;
    message?: RawMaxMessage;
    chatId?: number | string | bigint;
    sender?: number | string | bigint;
  };
}

interface RawMaxChat {
  id: number | string | bigint;
  type?: string;
  lastEventTime?: number;
  modified?: number;
  owner?: number | string | bigint;
  participants?: Record<string, unknown>;
}

interface RawMaxContact {
  id?: number | string | bigint;
  names?: MaxRawName[];
  phone?: string | number;
  phones?: Array<{ number?: string }>;
  accountStatus?: number;
  link?: string;
  username?: string;
  options?: Array<string | { value?: string }>;
  isBot?: boolean;
}

interface PendingRpc {
  opcode: number;
  payload: unknown;
  retryable: boolean;
  resolve: (val: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface QueuedRetryItem {
  opcode: number;
  payload: unknown;
  resolve: (val: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

interface ActiveSession {
  transport: MaxRpcTransport;
  clientMode: MaxClientMode;
  channelAccountId: string;
  tenantId: string;
  token: string;
  deviceId: string;
  userAgent: Record<string, unknown> | null;
  chatsSync: number;
  contactsSync: number;
  draftsSync: number;
  presenceSync: number;
  configHash?: string;
  seq: number;
  lastInSeq: number;
  lastRecvAt: number;
  selfUserId: string | null;
  selfPhone: string | null;
  chats: Map<string, RawMaxChat>;
  contacts: Map<string, RawMaxContact>;
  pendingRequests: Map<number, PendingRpc>;
  retryQueue: QueuedRetryItem[];
  attachWaiters: Map<string, { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>;
  photoUrlCache: Map<string, string>;
  heartbeatTimer?: NodeJS.Timeout;
  reconnectTimer?: NodeJS.Timeout;
  reconnectAttempts: number;
  connected: boolean;
  authorized: boolean;
  manuallyClosed: boolean;
  fatalError: boolean;
  writeFirstRestricted?: boolean;
  restrictionExpirationMs?: number | null;
  restrictionCodes?: string[];
}

export class MaxProtocolError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly opcode: number,
  ) {
    super(message);
    this.name = "MaxProtocolError";
  }
}

function asStrId(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeDialogChatId(meId: string, peerUserId: string): bigint {
  return BigInt(meId) ^ BigInt(peerUserId);
}

export class MaxTsAdapter implements IMessagingAdapter {
  readonly channel = "max";
  readonly providerName = "max-native-ts";

  private readonly sessions = new Map<string, ActiveSession>();
  private readonly connectingPromises = new Map<string, Promise<ActiveSession>>();
  private readonly eventSubscribers = new Set<(event: IncomingEvent) => void>();
  private readonly contactCache = new Map<
    string,
    {
      firstName?: string;
      lastName?: string;
      senderName: string;
      phone?: string;
      username?: string;
      link?: string;
      isBot?: boolean;
      expiresAt: number;
    }
  >();
  private readonly dedupInbound = new Map<string, number>();
  private readonly lastMarkContactRefresh = new Map<string, number>();

  private sessionKey(tenantId: string, channelAccountId: string): string {
    return `${tenantId}:${channelAccountId}`;
  }

  private findSessionByAccountId(channelAccountId: string): ActiveSession | undefined {
    for (const sess of this.sessions.values()) {
      if (sess.channelAccountId === channelAccountId) return sess;
    }
    return undefined;
  }

  isSessionLive(channelAccountId: string): boolean {
    const sess = this.findSessionByAccountId(channelAccountId);
    return Boolean(sess && sess.connected && sess.authorized && !sess.fatalError);
  }

  getLiveBotIds(): Set<string> {
    const out = new Set<string>();
    for (const sess of this.sessions.values()) {
      if (sess.connected && sess.authorized && !sess.fatalError) {
        out.add(sess.channelAccountId);
      }
    }
    return out;
  }

  isAccountWriteFirstRestricted(channelAccountId: string, nowMs = Date.now()): boolean {
    const sess = this.findSessionByAccountId(channelAccountId);
    if (!sess || sess.writeFirstRestricted !== true) return false;
    if (
      sess.restrictionExpirationMs !== null &&
      sess.restrictionExpirationMs !== undefined &&
      sess.restrictionExpirationMs > 0 &&
      sess.restrictionExpirationMs <= nowMs
    ) {
      return false;
    }
    return true;
  }

  getRestrictedWriteFirstBotIds(nowMs = Date.now()): Set<string> {
    const out = new Set<string>();
    for (const sess of this.sessions.values()) {
      if (this.isAccountWriteFirstRestricted(sess.channelAccountId, nowMs)) {
        out.add(sess.channelAccountId);
      }
    }
    return out;
  }

  private loadStoredCredentials(
    accountId: string,
    creds: Record<string, unknown> | null | undefined,
  ): StoredMaxSession {
    const c = creds ?? {};
    let token = typeof c.token === "string" ? c.token : "";
    let deviceId = typeof c.deviceId === "string" ? c.deviceId : "";
    let phone = typeof c.phone === "string" ? c.phone : undefined;
    let chatsSync = -1;
    let contactsSync = -1;
    let draftsSync = -1;
    let presenceSync = -1;
    let configHash: string | undefined;
    let userAgent: Record<string, unknown> | null = null;

    if (typeof c.encrypted_session === "string" && c.encrypted_session.trim()) {
      try {
        const parsed = JSON.parse(decryptSecret(c.encrypted_session)) as Record<string, unknown>;
        if (typeof parsed.token === "string" && parsed.token) token = parsed.token;
        if (typeof parsed.deviceId === "string" && parsed.deviceId) deviceId = parsed.deviceId;
        if (typeof parsed.phone === "string" && parsed.phone) phone = parsed.phone;
        if (typeof parsed.chatsSync === "number") chatsSync = parsed.chatsSync;
        if (typeof parsed.contactsSync === "number") contactsSync = parsed.contactsSync;
        if (typeof parsed.draftsSync === "number") draftsSync = parsed.draftsSync;
        if (typeof parsed.presenceSync === "number") presenceSync = parsed.presenceSync;
        if (typeof parsed.configHash === "string") configHash = parsed.configHash;
        if (parsed.userAgent && typeof parsed.userAgent === "object") {
          userAgent = parsed.userAgent as Record<string, unknown>;
        }
      } catch {
        // Fallback to encrypted_token below
      }
    }

    if (!token && typeof c.encrypted_token === "string" && c.encrypted_token.trim()) {
      token = decryptSecret(c.encrypted_token);
    }

    if (!token) {
      throw new Error(`No auth token configured for MAX account ${accountId}`);
    }

    return {
      token,
      deviceId: deviceId.trim() || normalizeUuidDeviceId(null),
      phone,
      chatsSync,
      contactsSync,
      draftsSync,
      presenceSync,
      configHash,
      userAgent,
    };
  }

  private async persistSessionUpdate(
    session: ActiveSession,
    updates: {
      token?: string;
      status?: "connected" | "error";
      statusMessage?: string;
      clearSession?: boolean;
      maxUserId?: string | null;
    },
  ): Promise<void> {
    if (updates.token) {
      session.token = updates.token;
    }

    const backupPayload = {
      token: session.token,
      deviceId: session.deviceId,
      phone: session.selfPhone ?? "",
      chatsSync: session.chatsSync,
      contactsSync: session.contactsSync,
      draftsSync: session.draftsSync,
      presenceSync: session.presenceSync,
      configHash: session.configHash ?? "",
      userAgent: session.userAgent ?? buildMaxUserAgent(null),
    };

    const encryptedSession = updates.clearSession ? null : encryptSecret(JSON.stringify(backupPayload));
    const encryptedToken = updates.clearSession ? null : encryptSecret(session.token);
    const restrictionPayload =
      !updates.clearSession && session.writeFirstRestricted
        ? JSON.stringify({
            write_first_restricted: true,
            expiration_ms: session.restrictionExpirationMs ?? null,
            codes: session.restrictionCodes && session.restrictionCodes.length > 0 ? session.restrictionCodes : ["1"],
            updated_at: new Date().toISOString(),
          })
        : null;

    await withTenant(session.tenantId, async (tx) => {
      await tx.query(
        `UPDATE channel_accounts
         SET status = COALESCE($3, status),
             status_message = COALESCE($4, status_message),
             remote_user_id = COALESCE($5, remote_user_id),
             connected_at = CASE WHEN $3 = 'connected' AND connected_at IS NULL THEN now() ELSE connected_at END,
             last_sync_at = CASE WHEN $3 = 'connected' THEN now() ELSE last_sync_at END,
             credentials = CASE
               WHEN $6::boolean THEN COALESCE(credentials, '{}'::jsonb) - 'encrypted_session' - 'encrypted_token' - 'token' - 'session_backed_up_at' - 'max_restrictions'
               ELSE (COALESCE(credentials, '{}'::jsonb) - 'max_restrictions') || jsonb_build_object(
                 'deviceId', $7::text,
                 'encrypted_session', $8::text,
                 'encrypted_token', $9::text,
                 'session_backed_up_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
               ) || CASE WHEN $10::text <> '' THEN jsonb_build_object('phone', $10::text) ELSE '{}'::jsonb END
                 || CASE WHEN $11::jsonb IS NOT NULL THEN jsonb_build_object('max_restrictions', $11::jsonb) ELSE '{}'::jsonb END
             END,
             credentials_encrypted = CASE WHEN $6::boolean THEN false ELSE true END
         WHERE tenant_id = $1 AND id = $2 AND channel = 'max' AND deleted_at IS NULL`,
        [
          session.tenantId,
          session.channelAccountId,
          updates.status ?? null,
          updates.statusMessage ?? null,
          updates.maxUserId ?? null,
          Boolean(updates.clearSession),
          session.deviceId,
          encryptedSession,
          encryptedToken,
          session.selfPhone ?? "",
          restrictionPayload,
        ],
      );
    }).catch(() => {});
  }

  private async getOrCreateSession(
    tenantId: string,
    channelAccountId: string,
  ): Promise<ActiveSession> {
    const key = this.sessionKey(tenantId, channelAccountId);
    const existing = this.sessions.get(key);
    if (existing && existing.connected && existing.authorized && !existing.fatalError) {
      return existing;
    }

    const inflight = this.connectingPromises.get(key);
    if (inflight) {
      return inflight;
    }

    const connectPromise = this.openAndLoginSession(tenantId, channelAccountId).finally(() => {
      this.connectingPromises.delete(key);
    });
    this.connectingPromises.set(key, connectPromise);
    return connectPromise;
  }

  private async openAndLoginSession(
    tenantId: string,
    channelAccountId: string,
    reuseSession?: ActiveSession,
  ): Promise<ActiveSession> {
    const account = await withTenant(tenantId, (tx) =>
      tx.queryOne<{
        id: string;
        tenant_id: string;
        remote_user_id: string | null;
        credentials: Record<string, unknown> | null;
      }>(
        `SELECT id, tenant_id, remote_user_id, credentials FROM channel_accounts
         WHERE tenant_id = $1 AND id = $2 AND channel = 'max' AND deleted_at IS NULL`,
        [tenantId, channelAccountId],
      ),
    );

    if (!account) {
      throw new Error(`Channel account ${channelAccountId} not found for tenant ${tenantId}`);
    }

    const stored = this.loadStoredCredentials(channelAccountId, account.credentials);
    const key = this.sessionKey(tenantId, channelAccountId);

    const clientMode = resolveMaxClientMode(stored.userAgent);
    const transport = openMaxTransport(clientMode);
    const session: ActiveSession = reuseSession ?? {
      transport,
      clientMode,
      channelAccountId,
      tenantId,
      token: stored.token,
      deviceId: stored.deviceId,
      userAgent: stored.userAgent ?? null,
      chatsSync: stored.chatsSync ?? -1,
      contactsSync: stored.contactsSync ?? -1,
      draftsSync: stored.draftsSync ?? -1,
      presenceSync: stored.presenceSync ?? -1,
      configHash: stored.configHash,
      seq: 0,
      lastInSeq: 0,
      lastRecvAt: Date.now(),
      selfUserId: account.remote_user_id ?? null,
      selfPhone: stored.phone ?? null,
      chats: new Map(),
      contacts: new Map(),
      pendingRequests: new Map(),
      retryQueue: [],
      attachWaiters: new Map(),
      photoUrlCache: new Map(),
      reconnectAttempts: 0,
      connected: false,
      authorized: false,
      manuallyClosed: false,
      fatalError: false,
      writeFirstRestricted: false,
      restrictionExpirationMs: null,
      restrictionCodes: [],
    };

    session.transport = transport;
    session.clientMode = clientMode;
    session.seq = 0;
    session.lastInSeq = 0;
    session.lastRecvAt = Date.now();
    session.connected = false;
    session.authorized = false;

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        transport.close();
        reject(new Error("Timeout connecting to MAX server"));
      }, 15_000);

      transport.onOpen(() => {
        session.connected = true;
        session.lastRecvAt = Date.now();
        void (async () => {
          try {
            // 1. SessionInit (opcode 6)
            await this.sendRpc(session, MaxOpcode.SESSION_INIT, {
              userAgent: buildMaxUserAgent(session.userAgent),
              deviceId: session.deviceId,
              clientSessionId: BigInt(Date.now()),
            });

            // 2. LOGIN (opcode 19)
            const loginResp = await this.sendRpc(session, MaxOpcode.LOGIN, {
              token: session.token,
              chatsCount: 40,
              interactive: true,
              chatsSync: session.chatsSync,
              contactsSync: session.contactsSync,
              presenceSync: session.presenceSync,
              draftsSync: session.draftsSync,
            });

            this.applyLoginState(session, loginResp);
            session.authorized = true;
            session.reconnectAttempts = 0;
            clearTimeout(timeout);

            this.startHeartbeat(session);
            this.sessions.set(key, session);
            const restrictionStatusMessage = formatMaxRestrictionStatusMessage({
              restricted: Boolean(session.writeFirstRestricted),
              writeFirstRestricted: Boolean(session.writeFirstRestricted),
              expirationMs: session.restrictionExpirationMs ?? null,
              codes: session.restrictionCodes ?? [],
            });
            await this.persistSessionUpdate(session, {
              token: typeof loginResp.token === "string" && loginResp.token ? loginResp.token : undefined,
              status: "connected",
              statusMessage: restrictionStatusMessage,
              maxUserId: session.selfUserId,
            });

            // Переотправка очереди ожидающих запросов с cmd = 2 (RETRY) после логина
            void this.flushRetryQueue(session);
            resolve();
          } catch (err) {
            clearTimeout(timeout);
            const errCode = err instanceof MaxProtocolError ? err.code : "";
            if (isFatalMaxAuthError(errCode || (err instanceof Error ? err.message : ""))) {
              session.fatalError = true;
              await this.persistSessionUpdate(session, {
                status: "error",
                statusMessage: `Сессия MAX истекла (${errCode || "auth"}) — требуется повторная авторизация`,
                clearSession: true,
              });
            }
            transport.close();
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        })();
      });

      transport.onFrame((buf) => {
        this.handleRawFrame(session, buf);
      });

      transport.onError(() => {
        session.connected = false;
      });

      transport.onClose(() => {
        clearTimeout(timeout);
        session.connected = false;
        session.authorized = false;
        if (session.heartbeatTimer) {
          clearInterval(session.heartbeatTimer);
          session.heartbeatTimer = undefined;
        }
        this.movePendingToRetryQueueOrReject(session);

        if (!session.manuallyClosed && !session.fatalError && this.sessions.get(key) === session) {
          this.scheduleReconnect(session);
        }
      });
    });

    return session;
  }

  private applyLoginState(session: ActiveSession, resp: Record<string, unknown>): void {
    const profile = resp.profile as { contact?: RawMaxContact } | RawMaxContact | undefined;
    const meContact =
      profile && typeof profile === "object" && "contact" in profile && profile.contact
        ? profile.contact
        : (profile as RawMaxContact | undefined);

    if (meContact?.id !== undefined) {
      session.selfUserId = asStrId(meContact.id);
    }
    if (meContact?.phone !== undefined) {
      session.selfPhone = normalizeMaxPhone(String(meContact.phone), null) ?? session.selfPhone;
    }

    const restrictionInfo = parseMaxProfileRestrictions(resp.profile);
    session.writeFirstRestricted = restrictionInfo.writeFirstRestricted;
    session.restrictionExpirationMs = restrictionInfo.expirationMs;
    session.restrictionCodes = restrictionInfo.codes;

    if (typeof resp.chatsSync === "number") session.chatsSync = resp.chatsSync;
    if (typeof resp.contactsSync === "number") session.contactsSync = resp.contactsSync;
    if (typeof resp.draftsSync === "number") session.draftsSync = resp.draftsSync;
    if (typeof resp.presenceSync === "number") session.presenceSync = resp.presenceSync;
    if (typeof resp.configHash === "string") session.configHash = resp.configHash;

    const chats = Array.isArray(resp.chats) ? (resp.chats as RawMaxChat[]) : [];
    for (const chat of chats) {
      if (chat?.id !== undefined) {
        session.chats.set(asStrId(chat.id), chat);
      }
    }

    const contacts = Array.isArray(resp.contacts) ? (resp.contacts as RawMaxContact[]) : [];
    for (const c of contacts) {
      if (c?.id !== undefined) {
        session.contacts.set(asStrId(c.id), c);
      }
    }
  }

  private startHeartbeat(session: ActiveSession): void {
    if (session.heartbeatTimer) clearInterval(session.heartbeatTimer);
    session.heartbeatTimer = setInterval(() => {
      if (!session.connected || !session.transport.isOpen) return;

      const idleMs = Date.now() - session.lastRecvAt;
      if (idleMs > READ_TIMEOUT_MS) {
        try {
          session.transport.close();
        } catch {}
        return;
      }

      if (idleMs >= PING_IDLE_THRESHOLD_MS) {
        this.sendRpc(session, MaxOpcode.PING, { interactive: false }).catch(() => {});
      }
    }, HEARTBEAT_INTERVAL_MS);
    session.heartbeatTimer.unref?.();
  }

  private scheduleReconnect(session: ActiveSession): void {
    if (session.reconnectTimer || session.manuallyClosed || session.fatalError) return;
    const base = Math.min(60_000, 1_500 * Math.pow(2, session.reconnectAttempts));
    const jittered = Math.round(base * (0.8 + Math.random() * 0.4));
    session.reconnectAttempts++;

    session.reconnectTimer = setTimeout(() => {
      session.reconnectTimer = undefined;
      if (session.manuallyClosed || session.fatalError) return;
      this.openAndLoginSession(session.tenantId, session.channelAccountId, session).catch(() => {
        if (!session.manuallyClosed && !session.fatalError) {
          this.scheduleReconnect(session);
        }
      });
    }, jittered);
    session.reconnectTimer.unref?.();
  }

  private movePendingToRetryQueueOrReject(session: ActiveSession): void {
    for (const [seq, pending] of session.pendingRequests.entries()) {
      clearTimeout(pending.timer);
      session.pendingRequests.delete(seq);
      if (pending.retryable && !session.manuallyClosed && !session.fatalError) {
        session.retryQueue.push({
          opcode: pending.opcode,
          payload: pending.payload,
          resolve: pending.resolve,
          reject: pending.reject,
        });
      } else {
        pending.reject(new Error("MAX WebSocket connection closed"));
      }
    }
  }

  private async flushRetryQueue(session: ActiveSession): Promise<void> {
    if (!session.connected || !session.authorized) return;
    const items = session.retryQueue.splice(0, session.retryQueue.length);
    for (const item of items) {
      try {
        const res = await this.sendRpc(session, item.opcode, item.payload, {
          cmd: MaxCommand.RETRY,
          retryable: false,
        });
        item.resolve(res);
      } catch (err) {
        item.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  private sendAck(session: ActiveSession, seq: number, opcode: number, payload?: Record<string, unknown>): void {
    if (!session.connected || !session.transport.isOpen) return;
    const frame = packMaxFrame({
      ver: session.transport.protocolVersion,
      cmd: MaxCommand.ACK,
      seq,
      opcode,
      payload,
    });
    session.transport.send(frame);
  }

  private sendRpc(
    session: ActiveSession,
    opcode: number,
    payload: unknown,
    opts?: { cmd?: number; retryable?: boolean; timeoutMs?: number },
  ): Promise<Record<string, unknown>> {
    if (!session.connected || !session.transport.isOpen) {
      if (opts?.retryable && !session.manuallyClosed && !session.fatalError) {
        return new Promise<Record<string, unknown>>((resolve, reject) => {
          session.retryQueue.push({ opcode, payload, resolve, reject });
        });
      }
      return Promise.reject(new Error("MAX connection is not open"));
    }

    if (session.seq >= MAX_SEQ_LIMIT) {
      session.seq = 0;
    }
    const seq = ++session.seq;
    const frame = packMaxFrame({
      ver: session.transport.protocolVersion,
      cmd: opts?.cmd ?? MaxCommand.REQUEST,
      seq,
      opcode,
      payload,
    });

    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pendingRequests.delete(seq);
        reject(new Error(`MAX RPC timeout opcode=${opcode} seq=${seq}`));
      }, opts?.timeoutMs ?? RPC_TIMEOUT_MS);

      session.pendingRequests.set(seq, {
        opcode,
        payload,
        retryable: Boolean(opts?.retryable),
        resolve,
        reject,
        timer,
      });
      session.transport.send(frame);
    });
  }

  private handleRawFrame(session: ActiveSession, rawData: unknown): void {
    session.lastRecvAt = Date.now();
    try {
      const buf =
        rawData instanceof ArrayBuffer
          ? Buffer.from(new Uint8Array(rawData))
          : typeof rawData === "string"
            ? Buffer.from(rawData, "utf8")
            : Buffer.from(rawData as Uint8Array);

      const frame = unpackMaxFrame<Record<string, unknown>>(buf);

      // Ответ на наш запрос (ACK / ERROR)
      if (frame.cmd === MaxCommand.ACK || frame.cmd === MaxCommand.ERROR) {
        // Обновление токена из LOGIN (19) или AUTH_CONFIRM (23)
        if (
          frame.cmd === MaxCommand.ACK &&
          (frame.opcode === MaxOpcode.LOGIN || frame.opcode === MaxOpcode.AUTH_CONFIRM) &&
          typeof frame.payload?.token === "string" &&
          frame.payload.token &&
          frame.payload.token !== session.token
        ) {
          void this.persistSessionUpdate(session, { token: frame.payload.token });
        }

        const pending = session.pendingRequests.get(frame.seq);
        if (pending) {
          clearTimeout(pending.timer);
          session.pendingRequests.delete(frame.seq);

          if (frame.cmd === MaxCommand.ERROR) {
            const errCode = String(frame.payload?.error ?? "max.error");
            const errMsg = String(
              frame.payload?.localizedMessage ?? frame.payload?.message ?? errCode,
            );
            if (isFatalMaxAuthError(errCode)) {
              session.fatalError = true;
              void this.persistSessionUpdate(session, {
                status: "error",
                statusMessage: `Сессия MAX отозвана (${errCode}) — переподключите аккаунт`,
                clearSession: true,
              });
              try {
                session.transport.close();
              } catch {}
            } else if (
              frame.opcode === MaxOpcode.MSG_SEND &&
              (isMaxProfileRestrictedError(errCode) || isMaxProfileRestrictedError(errMsg))
            ) {
              console.warn("[MaxTsAdapter] Outbound dialog restricted by MAX", {
                channelAccountId: session.channelAccountId,
                code: errCode,
                message: errMsg,
              });
              if (!session.writeFirstRestricted) {
                session.writeFirstRestricted = true;
                session.restrictionCodes = Array.from(
                  new Set([...(session.restrictionCodes ?? []), "1"]),
                );
                const restrictionMsg = formatMaxRestrictionStatusMessage({
                  restricted: true,
                  writeFirstRestricted: true,
                  expirationMs: session.restrictionExpirationMs ?? null,
                  codes: session.restrictionCodes,
                });
                void this.persistSessionUpdate(session, {
                  status: "connected",
                  statusMessage: restrictionMsg,
                });
              }
            }
            pending.reject(new MaxProtocolError(errCode, errMsg, frame.opcode));
          } else {
            pending.resolve(frame.payload ?? {});
          }
        }
        return;
      }

      // Server-initiated REQUEST (cmd === 0) или EVENT (cmd === 2)
      if (frame.cmd === MaxCommand.REQUEST || frame.cmd === MaxCommand.RETRY) {
        // Обязательный ACK cmd=1 строго для опкодов web.max.ru (1, 128, 137)
        if (frame.cmd === MaxCommand.REQUEST) {
          if (frame.opcode === MaxOpcode.PING) {
            this.sendAck(session, frame.seq, MaxOpcode.PING);
          } else if (frame.opcode === MaxOpcode.NOTIF_MESSAGE) {
            const msg = frame.payload?.message as RawMaxMessage | undefined;
            const ackPayload: Record<string, unknown> = {};
            if (frame.payload?.chatId !== undefined) {
              ackPayload.chatId = frame.payload.chatId;
            }
            if (msg?.id !== undefined) {
              ackPayload.messageId = msg.id;
            }
            this.sendAck(session, frame.seq, MaxOpcode.NOTIF_MESSAGE, ackPayload);
          } else if (frame.opcode === MaxOpcode.NOTIF_CALL_START) {
            const ackPayload: Record<string, unknown> = {};
            if (frame.payload?.callerId !== undefined) {
              ackPayload.callerId = frame.payload.callerId;
            }
            if (frame.payload?.conversationId !== undefined) {
              ackPayload.conversationId = frame.payload.conversationId;
            }
            this.sendAck(session, frame.seq, MaxOpcode.NOTIF_CALL_START, ackPayload);
          } else if (frame.opcode === MaxOpcode.NOTIF_STORIES_UPDATE) {
            this.sendAck(session, frame.seq, MaxOpcode.NOTIF_STORIES_UPDATE);
          }
        }

        // Дедупликация по lastInSeq для входящих cmd=0 (Int16: 0..32767)
        if (frame.cmd === MaxCommand.REQUEST && frame.seq > 0) {
          if (frame.seq <= session.lastInSeq && session.lastInSeq - frame.seq < 0x4000) {
            return;
          }
          session.lastInSeq = frame.seq;
        }

        // Обновление токена, если пришло push AUTH_CONFIRM (23)
        if (
          frame.opcode === MaxOpcode.AUTH_CONFIRM &&
          typeof frame.payload?.token === "string" &&
          frame.payload.token &&
          frame.payload.token !== session.token
        ) {
          void this.persistSessionUpdate(session, { token: frame.payload.token });
        }

        // Завершение загрузки файла/видео (NOTIF_ATTACH = 136)
        if (frame.opcode === MaxOpcode.NOTIF_ATTACH) {
          const fid = asStrId(frame.payload?.fileId ?? frame.payload?.videoId ?? frame.payload?.audioId);
          const attachErr = typeof frame.payload?.error === "string" && frame.payload.error.trim()
            ? frame.payload.error.trim()
            : null;
          if (fid) {
            const waiter = session.attachWaiters.get(fid);
            if (waiter) {
              clearTimeout(waiter.timer);
              session.attachWaiters.delete(fid);
              if (attachErr) {
                waiter.reject(new Error(`MAX ошибка обработки вложения (${fid}): ${attachErr}`));
              } else {
                waiter.resolve();
              }
            }
          }
          return;
        }

        if (frame.opcode === MaxOpcode.NOTIF_MESSAGE) {
          void this.handleInboundNotifMessage(session, frame.payload);
          return;
        }

        // Принудительный server-push LOGOUT (20): отзыв сессии на другом устройстве
        if (frame.opcode === MaxOpcode.LOGOUT) {
          session.fatalError = true;
          session.authorized = false;
          void this.persistSessionUpdate(session, {
            status: "error",
            statusMessage: "Сессия MAX завершена на другом устройстве — переподключите аккаунт",
            clearSession: true,
          });
          try {
            session.transport.close();
          } catch {}
          return;
        }

        // Удаление конкретных сообщений (142)
        if (frame.opcode === MaxOpcode.NOTIF_MSG_DELETE) {
          const chatObj = frame.payload?.chat as { id?: unknown } | undefined;
          const chatId = asStrId(chatObj?.id ?? frame.payload?.chatId);
          const rawIds = Array.isArray(frame.payload?.messageIds) ? frame.payload.messageIds : [];
          const messageIds = rawIds.map(asStrId).filter(Boolean);
          if (chatId && messageIds.length > 0) {
            this.emitEvent({
              tenantId: session.tenantId,
              channelAccountId: session.channelAccountId,
              channel: "max",
              eventType: "message_deleted",
              chatId,
              deletedMessageIds: messageIds,
              timestamp: Date.now(),
            });
          }
          return;
        }

        // Удаление диапазона сообщений по времени (140)
        if (frame.opcode === MaxOpcode.NOTIF_MSG_DELETE_RANGE) {
          const chatObj = frame.payload?.chat as { id?: unknown } | undefined;
          const chatId = asStrId(chatObj?.id ?? frame.payload?.chatId);
          const startTime = Number(frame.payload?.startTime ?? 0);
          const endTime = Number(frame.payload?.endTime ?? 0);
          if (chatId && endTime > 0) {
            this.emitEvent({
              tenantId: session.tenantId,
              channelAccountId: session.channelAccountId,
              channel: "max",
              eventType: "message_deleted",
              chatId,
              deletedRange: { startTime, endTime },
              timestamp: Date.now(),
            });
          }
          return;
        }

        // Нативная транскрибация голосового/видео от MAX (293)
        if (frame.opcode === MaxOpcode.NOTIF_TRANSCRIPTION) {
          const chatId = asStrId(frame.payload?.chatId);
          const messageId = asStrId(frame.payload?.messageId);
          const mediaId = asStrId(frame.payload?.mediaId);
          const text =
            typeof frame.payload?.transcription === "string"
              ? frame.payload.transcription.trim()
              : "";
          const status = Number(frame.payload?.transcriptionStatus ?? 0);
          if (chatId && messageId && text) {
            this.emitEvent({
              tenantId: session.tenantId,
              channelAccountId: session.channelAccountId,
              channel: "max",
              eventType: "transcription",
              chatId,
              transcription: { messageId, mediaId, text, status },
              timestamp: Date.now(),
            });
          }
          return;
        }

        // Реакции на сообщения (155 / 156)
        if (
          frame.opcode === MaxOpcode.NOTIF_REACTIONS_CHANGED ||
          frame.opcode === MaxOpcode.NOTIF_YOU_REACTED
        ) {
          const chatId = asStrId(frame.payload?.chatId);
          const messageId = asStrId(frame.payload?.messageId);
          if (chatId && messageId) {
            this.emitEvent({
              tenantId: session.tenantId,
              channelAccountId: session.channelAccountId,
              channel: "max",
              eventType: "reaction",
              chatId,
              reaction: { messageId, reactions: frame.payload },
              timestamp: Date.now(),
            });
          }
          return;
        }

        // Обновление профиля/телефона контакта (131)
        if (frame.opcode === MaxOpcode.NOTIF_CONTACT) {
          const single = frame.payload?.contact as RawMaxContact | undefined;
          const many = Array.isArray(frame.payload?.contacts)
            ? (frame.payload.contacts as RawMaxContact[])
            : [];
          const list = single ? [single, ...many] : many;
          for (const c of list) {
            if (c?.id !== undefined) {
              void this.handleContactPhoneRefresh(session, asStrId(c.id), undefined, c);
            }
          }
          return;
        }

        // Обновление метаданных чата / участников (135)
        if (frame.opcode === MaxOpcode.NOTIF_CHAT) {
          const chat = frame.payload?.chat as RawMaxChat | undefined;
          if (chat?.id !== undefined) {
            const chatId = asStrId(chat.id);
            session.chats.set(chatId, chat);
            const chatType = String(chat.type ?? "").toUpperCase();
            if (!chatId.startsWith("-") && (!chatType || chatType === "DIALOG")) {
              const peerUserId = this.resolvePeerUserIdForChat(session, chatId, chat);
              if (peerUserId) {
                const cached = this.contactCache.get(`${session.channelAccountId}:${peerUserId}`);
                if (!cached?.phone) {
                  void this.handleContactPhoneRefresh(session, peerUserId, chatId);
                }
              }
            }
          }
          return;
        }

        // Отметка о прочтении диалога (130) — дозапрос телефона, если до прочтения номер был скрыт
        if (frame.opcode === MaxOpcode.NOTIF_MARK) {
          const chatId = asStrId(frame.payload?.chatId);
          if (chatId && !chatId.startsWith("-")) {
            const peerUserId = this.resolvePeerUserIdForChat(session, chatId);
            if (peerUserId) {
              const cacheKey = `${session.channelAccountId}:${peerUserId}`;
              const cached = this.contactCache.get(cacheKey);
              const now = Date.now();
              const lastRefresh = this.lastMarkContactRefresh.get(cacheKey) ?? 0;
              if (!cached?.phone && now - lastRefresh >= CONTACT_MISSING_PHONE_CACHE_TTL_MS) {
                this.lastMarkContactRefresh.set(cacheKey, now);
                void this.handleContactPhoneRefresh(session, peerUserId, chatId);
              }
            }
          }
          return;
        }
      }
    } catch {
      // Игнорируем повреждённый фрейм, чтобы не обрывать живой сокет
    }
  }

  private extractMessageAttachments(
    session: ActiveSession,
    rawMsg: RawMaxMessage,
    chatId: string,
  ): {
    text: string;
    attachments: InboundAttachment[];
    isForwarded: boolean;
    forwardFromUserId?: string;
  } {
    const rawAtts: RawMaxAttach[] = [
      ...(Array.isArray(rawMsg.attaches) ? rawMsg.attaches : []),
    ];
    const forwardedTexts: string[] = [];
    let isForwarded = false;
    let forwardFromUserId: string | undefined;

    // Обходим цепочку пересланных сообщений (link.type === "FORWARD"), включая вложенные
    let currLink = rawMsg.link;
    const seenLinks = new Set<object>();
    let depth = 0;
    while (currLink && String(currLink.type ?? "").toUpperCase() === "FORWARD" && depth < 5) {
      if (seenLinks.has(currLink)) break;
      seenLinks.add(currLink);
      isForwarded = true;

      const fwdMsg = currLink.message;
      const fwdSender = asStrId(fwdMsg?.sender ?? fwdMsg?.senderId ?? fwdMsg?.from ?? currLink.sender);
      if (!forwardFromUserId && fwdSender) {
        forwardFromUserId = fwdSender;
      }

      if (fwdMsg) {
        if (Array.isArray(fwdMsg.attaches)) {
          rawAtts.push(...fwdMsg.attaches);
        }
        const fwdText = (fwdMsg.text ?? "").trim();
        if (fwdText) {
          forwardedTexts.push(fwdText);
        }
        currLink = fwdMsg.link;
      } else {
        break;
      }
      depth++;
    }

    const attachments: InboundAttachment[] = [];
    const msgId = asStrId(rawMsg.id ?? "0");

    for (const [attIdx, att] of rawAtts.entries()) {
      const kind = String(att._type ?? att.type ?? "").toUpperCase();
      if (kind === "PHOTO") {
        const photoId = asStrId(att.photoId ?? att.photoToken ?? `${Date.now()}_${attIdx}`);
        const fileId = `max:${chatId}:${msgId}:photo:${photoId}`;
        if (att.baseUrl) {
          session.photoUrlCache.set(fileId, att.baseUrl);
        }
        attachments.push({
          type: "photo",
          fileId,
          url: att.baseUrl,
          mimeType: "image/jpeg",
        });
      } else if (kind === "VIDEO") {
        const videoId = asStrId(att.videoId ?? `${Date.now()}_${attIdx}`);
        attachments.push({
          type: "video",
          fileId: `max:${chatId}:${msgId}:video:${videoId}`,
          mimeType: "video/mp4",
        });
      } else if (kind === "AUDIO") {
        const audioId = asStrId(att.audioId ?? `${Date.now()}_${attIdx}`);
        const fileId = `max:${chatId}:${msgId}:audio:${audioId}`;
        if (att.url) {
          session.photoUrlCache.set(fileId, att.url);
        }
        attachments.push({
          type: "voice",
          fileId,
          url: att.url,
          mimeType: "audio/ogg",
        });
      } else if (kind === "FILE") {
        const fileId = asStrId(att.fileId ?? `${Date.now()}_${attIdx}`);
        attachments.push({
          type: "document",
          fileId: `max:${chatId}:${msgId}:file:${fileId}`,
          fileName: att.name ?? att.fileName ?? "file.bin",
          mimeType: att.mimeType ?? "application/octet-stream",
          fileSize: att.size ?? att.fileSize,
        });
      }
    }

    const baseText = (rawMsg.text ?? "").trim() || forwardedTexts[0] || "";
    const fallbackLabel =
      attachments[0]?.type === "photo"
        ? "[фото]"
        : attachments[0]?.type === "video"
          ? "[видео]"
          : attachments[0]?.type === "voice"
            ? "[голосовое]"
            : attachments[0]?.fileName
              ? `[файл: ${attachments[0].fileName}]`
              : "";

    return {
      text: baseText || fallbackLabel,
      attachments,
      isForwarded,
      forwardFromUserId,
    };
  }

  private async handleInboundNotifMessage(
    session: ActiveSession,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const rawMsg = (payload.message ?? payload) as RawMaxMessage | undefined;
    if (!rawMsg || typeof rawMsg !== "object") return;

    const chatId = asStrId(payload.chatId ?? rawMsg.chatId);
    if (!chatId || chatId.startsWith("-")) return;

    const chatObj = session.chats.get(chatId);
    if (chatObj?.type && String(chatObj.type).toUpperCase() !== "DIALOG") return;

    const msgId = asStrId(rawMsg.id);
    if (msgId) {
      const dedupKey = `${session.channelAccountId}:${msgId}`;
      const now = Date.now();
      if (this.dedupInbound.has(dedupKey)) return;
      this.dedupInbound.set(dedupKey, now);
      if (this.dedupInbound.size > 2000) {
        for (const [k, ts] of this.dedupInbound.entries()) {
          if (now - ts > 10 * 60_000) this.dedupInbound.delete(k);
        }
      }
    }

    const senderId = asStrId(rawMsg.sender ?? rawMsg.senderId ?? rawMsg.from);
    const isOut = Boolean(rawMsg.out) || Boolean(session.selfUserId && senderId === session.selfUserId);

    // Для входящих и исходящих сообщений при необходимости довычисляем peerUserId из chat.participants или XOR
    let peerUserId = senderId;
    if ((isOut || !peerUserId) && session.selfUserId) {
      if (chatObj?.participants) {
        const other = Object.keys(chatObj.participants).find((k) => k !== session.selfUserId && k !== "0");
        if (other) peerUserId = other;
      } else if (/^\d+$/.test(chatId) && /^\d+$/.test(session.selfUserId)) {
        peerUserId = (BigInt(chatId) ^ BigInt(session.selfUserId)).toString();
      }
    }

    if (session.selfUserId && peerUserId === session.selfUserId && chatId === session.selfUserId) {
      return;
    }

    const { text, attachments, isForwarded, forwardFromUserId } = this.extractMessageAttachments(
      session,
      rawMsg,
      chatId,
    );
    if (!text && attachments.length === 0) return;

    const profile = await this.lookupContactInfo(session, peerUserId);
    if (profile?.isBot) return;

    const rawTime = Number(rawMsg.time ?? rawMsg.date ?? Date.now());
    const timestamp = rawTime > 1e11 ? rawTime : rawTime * 1000;

    const event: IncomingEvent = {
      tenantId: session.tenantId,
      channelAccountId: session.channelAccountId,
      channel: "max",
      eventType: "message",
      chatId,
      timestamp,
      message: {
        id: msgId || String(timestamp),
        chatId,
        senderId: peerUserId || chatId,
        senderName: profile?.senderName,
        senderPhone: profile?.phone,
        senderUsername: profile?.username,
        text,
        direction: isOut ? "outbound" : "inbound",
        fromMe: isOut,
        timestamp,
        attachments: attachments.length > 0 ? attachments : undefined,
        rawPayload: {
          ...payload,
          peerUserId,
          selfPhone: session.selfPhone,
          senderFirstName: profile?.firstName,
          senderLastName: profile?.lastName,
          isForwarded,
          ...(forwardFromUserId ? { forwardFromUserId } : {}),
        },
      },
    };

    this.emitEvent(event);
  }

  private isRawContactBot(raw: RawMaxContact): boolean {
    return (
      raw.isBot === true ||
      Boolean(
        raw.options?.some((o) => {
          const v = typeof o === "string" ? o : (o?.value ?? "");
          return v.toUpperCase().includes("BOT") && !v.toUpperCase().includes("ONEME");
        }),
      )
    );
  }

  private findSessionContactByPhoneTail(
    session: ActiveSession,
    tail10: string,
    phoneE164: string,
  ): {
    exists: true;
    userId: string;
    username?: string;
    firstName?: string;
    lastName?: string;
    phone: string;
    link?: string;
  } | null {
    for (const raw of session.contacts.values()) {
      if (raw.id === undefined) continue;
      const uid = asStrId(raw.id);
      if (!uid || (session.selfUserId && uid === session.selfUserId)) continue;
      if (this.isRawContactBot(raw)) continue;

      const phoneCandidates: Array<string | number | undefined> = [
        raw.phone,
        ...(Array.isArray(raw.phones) ? raw.phones.map((p) => p?.number) : []),
      ];
      const matchedNormalized = phoneCandidates
        .map((c) => normalizeMaxPhone(c, session.selfPhone))
        .find((norm) => norm !== undefined && norm.replace(/\D/g, "").slice(-10) === tail10);

      if (!matchedNormalized) continue;

      const identity = extractMaxIdentity({
        names: raw.names,
        username: raw.username,
        phone: matchedNormalized,
        selfPhone: session.selfPhone,
      });
      return {
        exists: true,
        userId: uid,
        username: raw.username,
        firstName: identity.firstName,
        lastName: identity.lastName,
        phone: identity.phone ?? matchedNormalized ?? phoneE164,
        link: raw.link,
      };
    }

    for (const chat of session.chats.values()) {
      const idNum = Number(chat.id);
      if (!Number.isNaN(idNum) && idNum <= 0) continue;
      const chatType = String(chat.type ?? "").toUpperCase();
      if (chatType && chatType !== "DIALOG") continue;

      const chatId = asStrId(chat.id);
      let peerUserId = "";
      if (chat.participants) {
        peerUserId =
          Object.keys(chat.participants).find((k) => k !== session.selfUserId && k !== "0") ?? "";
      }
      if (
        !peerUserId &&
        session.selfUserId &&
        /^\d+$/.test(chatId) &&
        /^\d+$/.test(session.selfUserId)
      ) {
        peerUserId = (BigInt(chatId) ^ BigInt(session.selfUserId)).toString();
      }
      if (!peerUserId || (session.selfUserId && peerUserId === session.selfUserId)) continue;

      const cached = this.contactCache.get(`${session.channelAccountId}:${peerUserId}`);
      if (!cached || cached.isBot || !cached.phone) continue;
      if (cached.phone.replace(/\D/g, "").slice(-10) !== tail10) continue;

      return {
        exists: true,
        userId: peerUserId,
        username: cached.username,
        firstName: cached.firstName,
        lastName: cached.lastName,
        phone: cached.phone,
        link: cached.link,
      };
    }

    return null;
  }

  private async lookupContactInfo(
    session: ActiveSession,
    userId: string,
    forceRefresh = false,
  ): Promise<{
    firstName?: string;
    lastName?: string;
    senderName: string;
    phone?: string;
    username?: string;
    link?: string;
    isBot?: boolean;
  } | null> {
    if (!userId || !/^\d+$/.test(userId)) return null;
    const cacheKey = `${session.channelAccountId}:${userId}`;
    if (!forceRefresh) {
      const cached = this.contactCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached;
      }
    }

    let rawContact = forceRefresh ? undefined : session.contacts.get(userId);
    const missingPhone =
      !rawContact ||
      (rawContact.phone === undefined && (!rawContact.phones || rawContact.phones.length === 0));
    if (!rawContact || missingPhone) {
      try {
        const res = await this.sendRpc(session, MaxOpcode.CONTACT_INFO, {
          contactIds: [toMaxIdValue(userId)],
        });
        const list = Array.isArray(res.contacts) ? (res.contacts as RawMaxContact[]) : [];
        if (list[0]) {
          rawContact = rawContact ? { ...rawContact, ...list[0] } : list[0];
          session.contacts.set(userId, rawContact);
        }
      } catch {
        if (!rawContact) return null;
      }
    }

    if (!rawContact) return null;
    const rawPhone = rawContact.phone ?? rawContact.phones?.[0]?.number;
    const identity = extractMaxIdentity({
      names: rawContact.names,
      username: rawContact.username,
      phone: rawPhone !== undefined ? String(rawPhone) : undefined,
      selfPhone: session.selfPhone,
    });
    const isBot = this.isRawContactBot(rawContact);

    const result = {
      firstName: identity.firstName,
      lastName: identity.lastName,
      senderName: identity.senderName,
      phone: identity.phone,
      username: rawContact.username,
      link: rawContact.link,
      isBot,
      expiresAt:
        Date.now() +
        (identity.phone ? CONTACT_CACHE_TTL_MS : CONTACT_MISSING_PHONE_CACHE_TTL_MS),
    };
    this.contactCache.set(cacheKey, result);
    return result;
  }

  private resolvePeerUserIdForChat(
    session: ActiveSession,
    chatId: string,
    chat?: RawMaxChat,
  ): string {
    const chatObj = chat ?? session.chats.get(chatId);
    if (chatObj?.participants) {
      const other = Object.keys(chatObj.participants).find(
        (k) => k !== session.selfUserId && k !== "0",
      );
      if (other) return other;
    }
    if (session.selfUserId && /^\d+$/.test(chatId) && /^\d+$/.test(session.selfUserId)) {
      return computeDialogChatId(session.selfUserId, chatId).toString();
    }
    return "";
  }

  private async handleContactPhoneRefresh(
    session: ActiveSession,
    userId: string,
    chatId?: string,
    inlineContact?: RawMaxContact,
  ): Promise<void> {
    if (!userId || !/^\d+$/.test(userId)) return;
    if (session.selfUserId && userId === session.selfUserId) return;

    const cacheKey = `${session.channelAccountId}:${userId}`;
    if (inlineContact) {
      const prev = session.contacts.get(userId);
      session.contacts.set(userId, prev ? { ...prev, ...inlineContact } : inlineContact);
      this.contactCache.delete(cacheKey);
    }

    const profile = await this.lookupContactInfo(session, userId, !inlineContact);
    if (!profile || profile.isBot || !profile.phone) return;

    const resolvedChatId =
      chatId || (session.selfUserId ? computeDialogChatId(session.selfUserId, userId).toString() : "");

    this.emitEvent({
      tenantId: session.tenantId,
      channelAccountId: session.channelAccountId,
      channel: "max",
      eventType: "contact_updated",
      chatId: resolvedChatId || userId,
      contactUpdate: {
        userId,
        chatId: resolvedChatId || undefined,
        firstName: profile.firstName,
        lastName: profile.lastName,
        username: profile.username,
        phone: profile.phone,
        selfPhone: session.selfPhone,
      },
      timestamp: Date.now(),
    });
  }

  private async resolveTargetChatId(session: ActiveSession, recipient: string): Promise<number | bigint> {
    const clean = recipient.trim();

    // 0. Явный userId (формат "user:<id>"): однозначный расчёт dialog chatId для любого аккаунта MAX
    if (clean.startsWith("user:")) {
      const uid = clean.slice("user:".length).trim();
      if (!/^\d+$/.test(uid)) {
        throw new Error(`Некорректный MAX userId: ${clean}`);
      }
      if (session.selfUserId && uid === session.selfUserId) {
        throw new Error("Отправка самому себе заблокирована");
      }
      await this.sendRpc(session, MaxOpcode.CONTACT_UPDATE, {
        contactId: toMaxIdValue(uid),
        action: "ADD",
      }).catch(() => {});
      if (session.selfUserId) {
        return computeDialogChatId(session.selfUserId, uid);
      }
      return toMaxIdValue(uid);
    }

    // 1. Ссылка max.ru?...id=123
    const urlMatch = clean.match(/id=(\d+)/);
    if (urlMatch?.[1]) {
      const uid = urlMatch[1];
      if (session.selfUserId && uid === session.selfUserId) {
        throw new Error("Отправка самому себе заблокирована");
      }
      await this.sendRpc(session, MaxOpcode.CONTACT_UPDATE, {
        contactId: toMaxIdValue(uid),
        action: "ADD",
      }).catch(() => {});
      if (session.selfUserId) {
        return computeDialogChatId(session.selfUserId, uid);
      }
      return toMaxIdValue(uid);
    }

    // 2. Телефон (+7... или 10-11 цифр)
    const digits = clean.replace(/\D/g, "");
    if (clean.startsWith("+") || (/^[78]\d{10}$/.test(digits) && !session.chats.has(clean))) {
      const phoneE164 =
        clean.startsWith("+") ? `+${digits}` : digits.startsWith("8") ? `+7${digits.slice(1)}` : `+${digits}`;
      let uid = "";
      try {
        const res = await this.sendRpc(session, MaxOpcode.CONTACT_INFO_BY_PHONE, { phone: phoneE164 });
        const contact = res.contact as RawMaxContact | undefined;
        if (contact?.id) {
          uid = asStrId(contact.id);
        }
      } catch {
        // Fallback ниже поищет среди уже известных контактов/диалогов текущей сессии
      }

      if (!uid && digits.length >= 10) {
        const tail10 = digits.slice(-10);
        for (const cachedContact of session.contacts.values()) {
          const cPhone = String(cachedContact.phone ?? cachedContact.phones?.[0]?.number ?? "").replace(/\D/g, "");
          if (cPhone.length >= 10 && cPhone.slice(-10) === tail10 && cachedContact.id !== undefined) {
            uid = asStrId(cachedContact.id);
            break;
          }
        }
      }

      if (!uid) {
        throw new Error("Контакт не найден в MAX по номеру телефона");
      }
      if (session.selfUserId && uid === session.selfUserId) {
        throw new Error("Телефон совпадает с номером подключённого MAX-аккаунта");
      }
      await this.sendRpc(session, MaxOpcode.CONTACT_UPDATE, {
        contactId: toMaxIdValue(uid),
        action: "ADD",
      }).catch(() => {});
      if (session.selfUserId) {
        return computeDialogChatId(session.selfUserId, uid);
      }
      return toMaxIdValue(uid);
    }

    // 3. Уже известный chatId в кэше текущей сессии
    if (session.chats.has(clean)) {
      return toMaxIdValue(clean);
    }

    // 4. Неизвестный числовой идентификатор: сначала проверяем, не является ли он
    //    уже существующим dialog chatId текущей сессии (CHAT_INFO opcode 48),
    //    чтобы не перепутать chatId с чужим userId при переполнении кэша LOGIN (chatsCount=40).
    if (/^\d+$/.test(clean) && session.selfUserId) {
      for (const chat of session.chats.values()) {
        if (chat.participants && Object.prototype.hasOwnProperty.call(chat.participants, clean)) {
          return toMaxIdValue(chat.id);
        }
      }

      const chatInfoRes = await this.sendRpc(session, MaxOpcode.CHAT_INFO, {
        chatIds: [toMaxIdValue(clean)],
      }).catch(() => null);
      const foundChats = Array.isArray(chatInfoRes?.chats) ? (chatInfoRes.chats as RawMaxChat[]) : [];
      const matchedChat = foundChats.find((c) => asStrId(c?.id) === clean);
      if (matchedChat) {
        session.chats.set(clean, matchedChat);
        return toMaxIdValue(clean);
      }

      if (session.contacts.has(clean)) {
        await this.sendRpc(session, MaxOpcode.CONTACT_UPDATE, {
          contactId: toMaxIdValue(clean),
          action: "ADD",
        }).catch(() => {});
        return computeDialogChatId(session.selfUserId, clean);
      }
      const contactCheck = await this.sendRpc(session, MaxOpcode.CONTACT_INFO, {
        contactIds: [toMaxIdValue(clean)],
      }).catch(() => null);
      const foundList = Array.isArray(contactCheck?.contacts) ? (contactCheck?.contacts as RawMaxContact[]) : [];
      if (foundList[0]?.id !== undefined) {
        session.contacts.set(clean, foundList[0]);
        await this.sendRpc(session, MaxOpcode.CONTACT_UPDATE, {
          contactId: toMaxIdValue(clean),
          action: "ADD",
        }).catch(() => {});
        return computeDialogChatId(session.selfUserId, clean);
      }
    }

    return toMaxIdValue(clean);
  }

  private async uploadAttachment(
    session: ActiveSession,
    att: OutboundAttachment,
  ): Promise<Record<string, unknown>> {
    const rawBuffer = att.buffer
      ? att.buffer
      : att.base64
        ? Buffer.from(att.base64, "base64")
        : att.url
          ? Buffer.from(await (await fetch(att.url)).arrayBuffer())
          : null;

    if (!rawBuffer || rawBuffer.length === 0) {
      throw new Error("Пустое вложение для отправки в MAX");
    }

    const mime = (att.mimeType ?? "application/octet-stream").toLowerCase();
    const isPhoto = att.type === "image" || mime.startsWith("image/");

    if (isPhoto) {
      const res = await this.sendRpc(
        session,
        MaxOpcode.PHOTO_UPLOAD,
        {
          count: 1,
          profile: false,
        },
        { retryable: true },
      );
      const uploadUrl = typeof res.url === "string" ? res.url : "";
      if (!uploadUrl) {
        throw new Error("MAX не вернул URL для загрузки фото");
      }
      const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(rawBuffer)], { type: mime }), att.fileName || `image.${ext}`);

      const uploadResp = await fetch(uploadUrl, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(UPLOAD_WAIT_TIMEOUT_MS),
      });
      if (!uploadResp.ok) {
        throw new Error(`Ошибка загрузки фото в MAX: HTTP ${uploadResp.status}`);
      }
      const uploadJson = (await uploadResp.json()) as {
        photos?: Record<string, { token?: string }>;
      };
      const firstPhoto = uploadJson.photos ? Object.values(uploadJson.photos)[0] : undefined;
      if (!firstPhoto?.token) {
        throw new Error("MAX не вернул photoToken после загрузки фото");
      }
      return {
        _type: "PHOTO",
        photoToken: firstPhoto.token,
      };
    }

    // Файл / документ / видео / аудио → FILE_UPLOAD (87) + ожидание NOTIF_ATTACH (136)
    const fileRes = await this.sendRpc(
      session,
      MaxOpcode.FILE_UPLOAD,
      {
        count: 1,
        length: BigInt(rawBuffer.length),
      },
      { retryable: true },
    );
    const infoList = Array.isArray(fileRes.info)
      ? (fileRes.info as Array<{ fileId?: number | string | bigint; url?: string }>)
      : [];
    const info = infoList[0];
    if (!info?.url || info.fileId === undefined) {
      throw new Error("MAX не вернул fileId/url для загрузки файла");
    }

    const fileIdKey = asStrId(info.fileId);
    const fileName = (att.fileName || "file.bin").trim();

    const waitAttachPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        session.attachWaiters.delete(fileIdKey);
        reject(new Error(`Таймаут обработки файла MAX (${fileIdKey})`));
      }, UPLOAD_WAIT_TIMEOUT_MS);
      session.attachWaiters.set(fileIdKey, { resolve, reject, timer });
    });

    const uploadResp = await fetch(info.url, {
      method: "POST",
      headers: {
        "Content-Type": mime || "application/octet-stream",
        "Content-Disposition": `attachment; filename=${encodeURIComponent(fileName)}`,
        "Content-Length": String(rawBuffer.length),
        "Content-Range": `bytes 0-${rawBuffer.length - 1}/${rawBuffer.length}`,
      },
      body: new Uint8Array(rawBuffer),
      signal: AbortSignal.timeout(UPLOAD_WAIT_TIMEOUT_MS),
    });

    if (!uploadResp.ok) {
      const w = session.attachWaiters.get(fileIdKey);
      if (w) {
        clearTimeout(w.timer);
        session.attachWaiters.delete(fileIdKey);
      }
      throw new Error(`Ошибка загрузки файла в MAX: HTTP ${uploadResp.status}`);
    }

    await waitAttachPromise;
    return {
      _type: "FILE",
      fileId: toMaxIdValue(fileIdKey),
    };
  }

  async sendMessage(params: SendMessageParams): Promise<SentMessageResult> {
    const attemptSend = async (): Promise<SentMessageResult> => {
      const session = await this.getOrCreateSession(params.tenantId, params.channelAccountId);
      const chatId = await this.resolveTargetChatId(session, params.recipient);

      const attaches: Array<Record<string, unknown>> = [];
      if (params.attachments && params.attachments.length > 0) {
        for (const att of params.attachments) {
          attaches.push(await this.uploadAttachment(session, att));
        }
      }

      const trimmedText = (params.text ?? "").trim();
      const hasFileAttach = attaches.some((a) => a._type === "FILE");
      const replyLink = params.replyToMessageId
        ? { link: { type: "REPLY", messageId: toMaxIdValue(params.replyToMessageId) } }
        : undefined;

      // В MessengerConfig MAX allow_message_text_with_files = false:
      // при наличии FILE-вложения и непустого текста шлём текст и файл двумя сообщениями.
      if (hasFileAttach && trimmedText.length > 0) {
        const textCid = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
        await this.sendRpc(
          session,
          MaxOpcode.MSG_SEND,
          {
            chatId,
            message: {
              text: trimmedText,
              cid: textCid,
              elements: [],
              attaches: [],
              ...(replyLink ?? {}),
            },
            notify: true,
          },
          { retryable: true },
        );
      }

      const cid = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
      const payload = {
        chatId,
        message: {
          text: hasFileAttach && trimmedText.length > 0 ? null : params.text || null,
          cid,
          elements: [],
          attaches,
          ...(!hasFileAttach || trimmedText.length === 0 ? (replyLink ?? {}) : {}),
        },
        notify: true,
      };

      let res: Record<string, unknown>;
      try {
        res = await this.sendRpc(session, MaxOpcode.MSG_SEND, payload, { retryable: true });
      } catch (err) {
        if (err instanceof MaxProtocolError && err.code === "attachment.not.ready") {
          await sleep(1500);
          res = await this.sendRpc(session, MaxOpcode.MSG_SEND, payload, { retryable: true });
        } else {
          throw err;
        }
      }

      const sentMsg = res.message as { id?: number | string | bigint; time?: number } | undefined;
      return {
        ok: true,
        messageId: sentMsg?.id !== undefined ? String(sentMsg.id) : String(Date.now()),
        timestamp: sentMsg?.time ?? Date.now(),
      };
    };

    try {
      return await attemptSend();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTransientSocketDrop =
        !(err instanceof MaxProtocolError) &&
        /MAX WebSocket (connection closed|is not connected)/i.test(msg);
      if (isTransientSocketDrop) {
        try {
          await sleep(500);
          return await attemptSend();
        } catch (retryErr) {
          return {
            ok: false,
            error: retryErr instanceof Error ? retryErr.message : String(retryErr),
          };
        }
      }
      return {
        ok: false,
        error: msg,
      };
    }
  }

  async getHistory(params: MessageHistoryParams): Promise<MessagePage> {
    try {
      const session = await this.getOrCreateSession(params.tenantId, params.channelAccountId);
      const res = await this.sendRpc(session, MaxOpcode.CHAT_HISTORY, {
        chatId: toMaxIdValue(params.chatId),
        from: params.cursor ? toMaxIdValue(params.cursor) : Date.now(),
        forward: 0,
        backward: params.limit || 50,
        backwardTime: 0,
        forwardTime: 0,
        getChat: false,
        itemType: "REGULAR",
        getMessages: true,
        interactive: false,
      });

      const rawMessages = Array.isArray(res.messages) ? (res.messages as RawMaxMessage[]) : [];
      const messages: NormalizedMessage[] = rawMessages.map((m) => {
        const rawTime = Number(m.time ?? m.date ?? Date.now());
        const senderId = asStrId(m.sender ?? m.senderId ?? m.from);
        const fromMe = Boolean(m.out) || Boolean(session.selfUserId && senderId === session.selfUserId);
        const { text, attachments, isForwarded, forwardFromUserId } = this.extractMessageAttachments(
          session,
          m,
          params.chatId,
        );
        return {
          id: asStrId(m.id ?? rawTime),
          chatId: params.chatId,
          senderId,
          text,
          direction: fromMe ? "outbound" : "inbound",
          fromMe,
          timestamp: rawTime > 1e11 ? rawTime : rawTime * 1000,
          attachments: attachments.length > 0 ? attachments : undefined,
          rawPayload: {
            ...(m as unknown as Record<string, unknown>),
            isForwarded,
            ...(forwardFromUserId ? { forwardFromUserId } : {}),
          },
        };
      });

      return {
        messages,
        hasMore: messages.length >= (params.limit || 50),
      };
    } catch {
      return {
        messages: [],
        hasMore: false,
      };
    }
  }

  async getPrivateDialogs(
    tenantId: string,
    channelAccountId: string,
    dialogLimit = 80,
    messageLimit = 50,
  ): Promise<MaxPrivateDialogsResponse> {
    try {
      const session = await this.getOrCreateSession(tenantId, channelAccountId);
      const chatsResp = await this.sendRpc(session, MaxOpcode.CHATS_LIST, { marker: Date.now() });
      const rawChats = Array.isArray(chatsResp.chats) ? (chatsResp.chats as RawMaxChat[]) : [];
      for (const c of rawChats) {
        if (c?.id !== undefined) session.chats.set(asStrId(c.id), c);
      }

      const privateChats = Array.from(session.chats.values())
        .filter((c) => {
          const idNum = Number(c.id);
          if (!Number.isNaN(idNum) && idNum <= 0) return false;
          const t = String(c.type ?? "").toUpperCase();
          return !t || t === "DIALOG";
        })
        .sort((a, b) => Number(b.lastEventTime ?? b.modified ?? 0) - Number(a.lastEventTime ?? a.modified ?? 0));

      const dialogs: MaxBridgeDialog[] = [];
      for (const chat of privateChats) {
        if (dialogLimit > 0 && dialogs.length >= dialogLimit) break;
        const chatId = asStrId(chat.id);
        let peerUserId = "";
        if (chat.participants) {
          peerUserId = Object.keys(chat.participants).find((k) => k !== session.selfUserId && k !== "0") ?? "";
        }
        if (!peerUserId && session.selfUserId && /^\d+$/.test(chatId) && /^\d+$/.test(session.selfUserId)) {
          peerUserId = (BigInt(chatId) ^ BigInt(session.selfUserId)).toString();
        }
        if (!peerUserId || peerUserId === session.selfUserId) continue;

        const profile = await this.lookupContactInfo(session, peerUserId);
        if (profile?.isBot) continue;

        const hist = await this.getHistory({
          tenantId,
          channelAccountId,
          chatId,
          limit: messageLimit,
        });

        const msgs: MaxBridgeDialogMessage[] = hist.messages
          .slice()
          .sort((a, b) => a.timestamp - b.timestamp)
          .map((m) => ({
            id: m.id,
            out: m.fromMe,
            text: m.text,
            date: Math.floor(m.timestamp / 1000),
            ...(m.rawPayload?.isForwarded === true ? { isForwarded: true } : {}),
            ...(typeof m.rawPayload?.forwardFromUserId === "string"
              ? { forwardFromUserId: m.rawPayload.forwardFromUserId }
              : {}),
            attachments: m.attachments?.map((a) => ({
              type: a.type,
              fileId: a.fileId,
              fileName: a.fileName,
              mimeType: a.mimeType,
              fileSize: a.fileSize,
            })),
          }));

        dialogs.push({
          chatId,
          userId: peerUserId,
          username: profile?.username ?? null,
          firstName: profile?.firstName ?? (profile?.senderName && profile.senderName !== "Клиент MAX" ? profile.senderName : null),
          lastName: profile?.lastName ?? null,
          phone: profile?.phone ?? null,
          link: profile?.link ?? null,
          messages: msgs,
        });
      }

      return {
        ok: true,
        dialogs,
        selfPhone: session.selfPhone ?? undefined,
        selfMaxUserId: session.selfUserId ?? undefined,
      };
    } catch (err) {
      return {
        ok: false,
        dialogs: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async refreshPhotoUrl(
    session: ActiveSession,
    chatId: string,
    msgId: string,
    nativeId: string,
  ): Promise<string | undefined> {
    if (!/^\d+$/.test(nativeId) || !/^-?\d+$/.test(chatId) || !/^\d+$/.test(msgId)) {
      return undefined;
    }
    try {
      const res = await this.sendRpc(session, MaxOpcode.PHOTO_URL_REFRESH, {
        media: [
          {
            photoIds: [toMaxIdValue(nativeId)],
            chatId: toMaxIdValue(chatId),
            messageId: toMaxIdValue(msgId),
          },
        ],
      });
      const list = Array.isArray(res.media)
        ? (res.media as Array<{ baseUrl?: string; url?: string }>)
        : [];
      const freshUrl = list[0]?.baseUrl || list[0]?.url;
      if (typeof freshUrl === "string" && freshUrl.length > 0) {
        session.photoUrlCache.set(`max:${chatId}:${msgId}:photo:${nativeId}`, freshUrl);
        return freshUrl;
      }
    } catch {
      // Fallback на MSG_GET
    }
    return undefined;
  }

  async downloadMedia(
    tenantId: string,
    channelAccountId: string,
    fileId: string,
  ): Promise<{ ok: boolean; buffer?: Buffer; mimeType?: string; error?: string }> {
    try {
      const session = await this.getOrCreateSession(tenantId, channelAccountId);

      // max:<chatId>:<msgId>:<kind>:<nativeId>
      const parts = fileId.split(":");
      if (parts.length < 5 || parts[0] !== "max") {
        return { ok: false, error: `Unsupported MAX fileId format: ${fileId}` };
      }

      const chatId = parts[1]!;
      const msgId = parts[2]!;
      const kind = parts[3]!;
      const nativeId = parts.slice(4).join(":");

      let mediaUrl = session.photoUrlCache.get(fileId);
      let fallbackMime =
        kind === "photo"
          ? "image/jpeg"
          : kind === "video"
            ? "video/mp4"
            : kind === "audio"
              ? "audio/ogg"
              : "application/octet-stream";

      if (!mediaUrl && kind === "file") {
        const res = await this.sendRpc(session, MaxOpcode.FILE_DOWNLOAD, {
          chatId: toMaxIdValue(chatId),
          messageId: toMaxIdValue(msgId),
          fileId: toMaxIdValue(nativeId),
        });
        if (typeof res.url === "string") mediaUrl = res.url;
      } else if (!mediaUrl && kind === "video") {
        const res = await this.sendRpc(session, MaxOpcode.VIDEO_PLAY, {
          chatId: toMaxIdValue(chatId),
          messageId: toMaxIdValue(msgId),
          videoId: toMaxIdValue(nativeId),
        });
        const videoUrl = selectMaxVideoPlayUrl(res);
        if (videoUrl) mediaUrl = videoUrl;
      } else if (!mediaUrl && kind === "audio") {
        const res = await this.sendRpc(session, MaxOpcode.AUDIO_PLAY, {
          audioId: toMaxIdValue(nativeId),
          chatId: toMaxIdValue(chatId),
          messageId: toMaxIdValue(msgId),
        });
        if (typeof res.opus === "string" && res.opus) {
          mediaUrl = res.opus;
          fallbackMime = "audio/ogg";
        } else if (typeof res.m4a === "string" && res.m4a) {
          mediaUrl = res.m4a;
          fallbackMime = "audio/mp4";
        } else if (typeof res.mp3 === "string" && res.mp3) {
          mediaUrl = res.mp3;
          fallbackMime = "audio/mpeg";
        }
      } else if (!mediaUrl && kind === "photo") {
        mediaUrl = await this.refreshPhotoUrl(session, chatId, msgId, nativeId);
      }

      if (!mediaUrl) {
        const msgRes = await this.sendRpc(session, MaxOpcode.MSG_GET, {
          chatId: toMaxIdValue(chatId),
          messageIds: [toMaxIdValue(msgId)],
        });
        const list = Array.isArray(msgRes.messages) ? (msgRes.messages as RawMaxMessage[]) : [];
        if (list[0]) {
          const { attachments } = this.extractMessageAttachments(session, list[0], chatId);
          const matched = attachments.find((a) => a.fileId === fileId) ?? attachments[0];
          if (matched?.url) mediaUrl = matched.url;
          if (matched?.mimeType) fallbackMime = matched.mimeType;
        }
      }

      if (!mediaUrl) {
        return { ok: false, error: "URL вложения MAX не найден" };
      }

      const fetchTimeoutMs = kind === "video" ? VIDEO_DOWNLOAD_TIMEOUT_MS : MEDIA_DOWNLOAD_TIMEOUT_MS;
      let resp = await fetch(mediaUrl, {
        headers: MAX_CDN_DOWNLOAD_HEADERS,
        signal: AbortSignal.timeout(fetchTimeoutMs),
      });
      if (!resp.ok && kind === "photo" && (resp.status === 403 || resp.status === 404 || resp.status === 410)) {
        const refreshedUrl = await this.refreshPhotoUrl(session, chatId, msgId, nativeId);
        if (refreshedUrl && refreshedUrl !== mediaUrl) {
          mediaUrl = refreshedUrl;
          resp = await fetch(mediaUrl, {
            headers: MAX_CDN_DOWNLOAD_HEADERS,
            signal: AbortSignal.timeout(fetchTimeoutMs),
          });
        }
      }
      if (!resp.ok) {
        return { ok: false, error: `HTTP ${resp.status} при скачивании медиа из MAX` };
      }
      const buffer = Buffer.from(await resp.arrayBuffer());
      const headerMime = resp.headers.get("content-type")?.split(";")[0]?.trim();
      const mimeType =
        (headerMime && headerMime !== "application/octet-stream" ? headerMime : null) ||
        detectMimeFromBuffer(buffer) ||
        fallbackMime;
      return { ok: true, buffer, mimeType };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async lookupProfileByPhone(
    tenantId: string,
    channelAccountId: string,
    phone: string,
  ): Promise<{
    exists: boolean;
    userId?: string;
    username?: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    link?: string;
    error?: string;
  }> {
    let session: ActiveSession | null = null;
    let digits = "";
    let phoneE164 = "";
    try {
      session = await this.getOrCreateSession(tenantId, channelAccountId);
      digits = phone.replace(/\D/g, "");
      if (digits.length < 10) {
        return { exists: false, error: "Invalid phone number" };
      }
      phoneE164 =
        digits.length === 11 && digits.startsWith("8") ? `+7${digits.slice(1)}` : `+${digits}`;
      const res = await this.sendRpc(session, MaxOpcode.CONTACT_INFO_BY_PHONE, { phone: phoneE164 });
      const contact = res.contact as RawMaxContact | undefined;
      if (!contact?.id) {
        const fallback = this.findSessionContactByPhoneTail(session, digits.slice(-10), phoneE164);
        return fallback ?? { exists: false };
      }
      const identity = extractMaxIdentity({
        names: contact.names,
        username: contact.username,
        phone: contact.phone !== undefined ? String(contact.phone) : phoneE164,
        selfPhone: session.selfPhone,
      });
      return {
        exists: true,
        userId: asStrId(contact.id),
        username: contact.username,
        firstName: identity.firstName,
        lastName: identity.lastName,
        phone: identity.phone ?? phoneE164,
        link: contact.link,
      };
    } catch (err) {
      if (session && digits.length >= 10) {
        const fallback = this.findSessionContactByPhoneTail(session, digits.slice(-10), phoneE164);
        if (fallback) return fallback;
      }
      if (err instanceof MaxProtocolError && err.code.includes("not.found")) {
        return { exists: false };
      }
      return {
        exists: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async lookupProfileByUserId(
    tenantId: string,
    channelAccountId: string,
    userId?: string | null,
    chatId?: string | null,
  ): Promise<{
    exists: boolean;
    userId?: string;
    username?: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    link?: string;
    isBot?: boolean;
    error?: string;
  }> {
    try {
      const session = await this.getOrCreateSession(tenantId, channelAccountId);
      let targetUserId = (userId ?? "").trim();
      const cleanChatId = (chatId ?? "").trim();
      if (!targetUserId && cleanChatId) {
        let chat = session.chats.get(cleanChatId);
        if (!chat) {
          const chatInfoRes = await this.sendRpc(session, MaxOpcode.CHAT_INFO, {
            chatIds: [toMaxIdValue(cleanChatId)],
          }).catch(() => null);
          const list = Array.isArray(chatInfoRes?.chats) ? (chatInfoRes?.chats as RawMaxChat[]) : [];
          if (list[0]) {
            chat = list[0];
            session.chats.set(cleanChatId, chat);
          }
        }
        if (chat?.participants) {
          targetUserId = Object.keys(chat.participants).find((k) => k !== session.selfUserId && k !== "0") ?? "";
        }
        if (!targetUserId && chat && session.selfUserId && /^\d+$/.test(cleanChatId) && /^\d+$/.test(session.selfUserId)) {
          targetUserId = (BigInt(cleanChatId) ^ BigInt(session.selfUserId)).toString();
        }
      }
      if (!targetUserId || !/^\d+$/.test(targetUserId) || (session.selfUserId && targetUserId === session.selfUserId)) {
        return { exists: false };
      }

      const profile = await this.lookupContactInfo(session, targetUserId, true);
      if (!profile || profile.isBot) {
        return { exists: false, isBot: profile?.isBot };
      }

      return {
        exists: true,
        userId: targetUserId,
        username: profile.username,
        firstName: profile.firstName,
        lastName: profile.lastName,
        phone: profile.phone,
        link: profile.link,
        isBot: false,
      };
    } catch (err) {
      return {
        exists: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async resolveContact(
    tenantId: string,
    channelAccountId: string,
    identifier: string,
  ): Promise<ResolvedContact | null> {
    try {
      const session = await this.getOrCreateSession(tenantId, channelAccountId);
      const clean = identifier.trim();

      if (/^\d+$/.test(clean) && clean.length < 11) {
        const res = await this.sendRpc(session, MaxOpcode.CONTACT_INFO, {
          contactIds: [toMaxIdValue(clean)],
        });
        const contacts = Array.isArray(res.contacts) ? (res.contacts as RawMaxContact[]) : [];
        const contact = contacts[0];
        if (!contact) return null;
        const identity = extractMaxIdentity({
          names: contact.names,
          username: contact.username,
          phone: contact.phone !== undefined ? String(contact.phone) : contact.phones?.[0]?.number,
          selfPhone: session.selfPhone,
        });
        return {
          id: asStrId(contact.id ?? clean),
          name: identity.senderName,
          phone: identity.phone,
          username: contact.username,
          isRegistered: true,
        };
      }

      const digits = clean.replace(/\D/g, "");
      if (digits.length >= 10) {
        const phoneE164 =
          digits.length === 11 && digits.startsWith("8") ? `+7${digits.slice(1)}` : `+${digits}`;
        const res = await this.sendRpc(session, MaxOpcode.CONTACT_INFO_BY_PHONE, { phone: phoneE164 });
        const contact = res.contact as RawMaxContact | undefined;
        if (!contact?.id) return null;
        const identity = extractMaxIdentity({
          names: contact.names,
          username: contact.username,
          phone: contact.phone !== undefined ? String(contact.phone) : phoneE164,
          selfPhone: session.selfPhone,
        });
        return {
          id: asStrId(contact.id),
          name: identity.senderName,
          phone: identity.phone ?? phoneE164,
          username: contact.username,
          isRegistered: true,
        };
      }

      return null;
    } catch {
      return {
        id: identifier,
        phone: identifier.startsWith("+") ? identifier : undefined,
        isRegistered: true,
      };
    }
  }

  async getActiveSessions(tenantId: string, channelAccountId: string): Promise<MaxSessionRecord[]> {
    const session = await this.getOrCreateSession(tenantId, channelAccountId);
    const res = await this.sendRpc(session, MaxOpcode.SESSIONS_INFO, {});
    const list = Array.isArray(res.sessions) ? (res.sessions as Record<string, unknown>[]) : [];
    return list.map((s, idx) => {
      const client = typeof s.client === "string" ? s.client : undefined;
      const info = typeof s.info === "string" ? s.info : undefined;
      const time = typeof s.time === "number" ? s.time : undefined;
      const id =
        s.id !== undefined && s.id !== null
          ? typeof s.id === "bigint"
            ? s.id.toString()
            : (s.id as string | number)
          : `${client ?? "session"}-${time ?? idx}`;
      return {
        id,
        deviceId: typeof s.deviceId === "string" ? s.deviceId : undefined,
        current: Boolean(s.current),
        client,
        info,
        time,
        userAgent: typeof s.userAgent === "string" ? s.userAgent : undefined,
        appVersion: typeof s.appVersion === "string" ? s.appVersion : undefined,
        deviceName: (typeof s.deviceName === "string" ? s.deviceName : undefined) ?? info,
        deviceType: (typeof s.deviceType === "string" ? s.deviceType : undefined) ?? client,
        platform: typeof s.platform === "string" ? s.platform : undefined,
        ip: typeof s.ip === "string" ? s.ip : undefined,
        location: typeof s.location === "string" ? s.location : undefined,
        created: typeof s.created === "number" ? s.created : undefined,
        updated: typeof s.updated === "number" ? s.updated : undefined,
        lastActivity: (typeof s.lastActivity === "number" ? s.lastActivity : undefined) ?? time,
      };
    });
  }

  async closeOtherSessions(tenantId: string, channelAccountId: string): Promise<boolean> {
    const session = await this.getOrCreateSession(tenantId, channelAccountId);
    const res = await this.sendRpc(session, MaxOpcode.SESSIONS_CLOSE, {});
    const newToken = typeof res.token === "string" ? res.token : "";
    if (newToken) {
      await this.persistSessionUpdate(session, { token: newToken });
      return true;
    }
    return false;
  }

  async connectAccount(tenantId: string, channelAccountId: string): Promise<boolean> {
    try {
      const sess = await this.getOrCreateSession(tenantId, channelAccountId);
      return sess.authorized && sess.connected;
    } catch {
      return false;
    }
  }

  disconnectAccount(channelAccountId: string): void {
    const sess = this.findSessionByAccountId(channelAccountId);
    if (!sess) return;
    sess.manuallyClosed = true;
    if (sess.reconnectTimer) clearTimeout(sess.reconnectTimer);
    if (sess.heartbeatTimer) clearInterval(sess.heartbeatTimer);
    try {
      sess.transport.close();
    } catch {}
    this.sessions.delete(this.sessionKey(sess.tenantId, sess.channelAccountId));
  }

  async startAllNativeSessions(): Promise<void> {
    const accounts = await runWithPlatformScope(() =>
      query<{ id: string; tenant_id: string }>(
        `SELECT id, tenant_id FROM channel_accounts
         WHERE channel = 'max'
           AND deleted_at IS NULL
           AND status <> 'disabled'
           AND (credentials->>'provider' = 'native-ts' OR credentials->>'adapter' = 'native-ts')
         ORDER BY created_at ASC`,
      ),
    ).catch(() => []);

    for (const acc of accounts) {
      void this.getOrCreateSession(acc.tenant_id, acc.id).catch(() => {});
    }
  }

  destroyAll(): void {
    for (const sess of this.sessions.values()) {
      sess.manuallyClosed = true;
      if (sess.reconnectTimer) clearTimeout(sess.reconnectTimer);
      if (sess.heartbeatTimer) clearInterval(sess.heartbeatTimer);
      try {
        sess.transport.close();
      } catch {}
    }
    this.sessions.clear();
  }

  private emitEvent(event: IncomingEvent): void {
    for (const handler of this.eventSubscribers) {
      try {
        handler(event);
      } catch (err) {
        console.error("[MaxTsAdapter] Error in event subscriber:", err);
      }
    }
  }

  /**
   * Загрузка медиа для сторис MAX (из APK v26.46.0, Lpom.s):
   *   - фото: PHOTO_UPLOAD (80) с { type: 1, count: 1 } -> multipart POST -> { _type: "PHOTO", photoToken }
   *   - видео: VIDEO_UPLOAD (82) с { type: 3, count: 1, uploaderType: 0 } -> binary POST -> { _type: "VIDEO", token, videoId, videoType: 0 }
   */
  private async uploadStoryMediaWithRpc(
    rpc: (opcode: number, payload: unknown, timeoutMs?: number) => Promise<Record<string, unknown>>,
    attachWaiters: Map<string, { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>,
    mediaUrl: string,
    mediaType: "photo" | "video",
    tenantId: string,
  ): Promise<Record<string, unknown>> {
    const resolved = await resolveOutboundMedia(
      mediaUrl,
      tenantId,
      mediaType === "video" ? "video" : "image",
    );
    let rawBuffer: Buffer | null = resolved?.buffer ?? null;
    let mime = (resolved?.mimeType ?? (mediaType === "video" ? "video/mp4" : "image/jpeg")).toLowerCase();
    const fileName = resolved?.filename ?? (mediaType === "video" ? "story.mp4" : "story.jpg");

    if (!rawBuffer && (mediaUrl.startsWith("http://") || mediaUrl.startsWith("https://"))) {
      const fetchResp = await fetch(mediaUrl, { signal: AbortSignal.timeout(UPLOAD_WAIT_TIMEOUT_MS) });
      if (!fetchResp.ok) {
        throw new Error(`Не удалось скачать медиа сторис: HTTP ${fetchResp.status}`);
      }
      rawBuffer = Buffer.from(await fetchResp.arrayBuffer());
      const contentType = fetchResp.headers.get("content-type");
      if (contentType) mime = contentType.split(";")[0]!.trim().toLowerCase();
    }

    if (!rawBuffer || rawBuffer.length === 0) {
      throw new Error("Пустое медиа для публикации сторис в MAX");
    }

    const isVideo = mediaType === "video" || mime.startsWith("video/");
    if (!isVideo) {
      const res = await rpc(MaxOpcode.PHOTO_UPLOAD, { type: 1, count: 1 });
      const uploadUrl = typeof res.url === "string" ? res.url : "";
      if (!uploadUrl) {
        throw new Error("MAX не вернул URL для загрузки фото сторис");
      }
      const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(rawBuffer)], { type: mime }), fileName || `story.${ext}`);

      const uploadResp = await fetch(uploadUrl, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(UPLOAD_WAIT_TIMEOUT_MS),
      });
      if (!uploadResp.ok) {
        throw new Error(`Ошибка загрузки фото сторис в MAX: HTTP ${uploadResp.status}`);
      }
      const uploadJson = (await uploadResp.json()) as {
        photos?: Record<string, { token?: string }>;
        token?: string;
      };
      const firstPhoto = uploadJson.photos ? Object.values(uploadJson.photos)[0] : undefined;
      const photoToken = firstPhoto?.token ?? uploadJson.token;
      if (!photoToken) {
        throw new Error("MAX не вернул photoToken после загрузки фото сторис");
      }
      return {
        _type: "PHOTO",
        photoToken,
      };
    }

    const vidRes = await rpc(MaxOpcode.VIDEO_UPLOAD, { type: 3, count: 1, uploaderType: 0 });
    const infoList = Array.isArray(vidRes.info)
      ? (vidRes.info as Array<{ videoId?: number | string | bigint; token?: string; url?: string }>)
      : [];
    const info = infoList[0];
    if (!info?.url || (info.videoId === undefined && !info.token)) {
      throw new Error("MAX не вернул URL/videoId для загрузки видео сторис");
    }

    const videoIdKey = info.videoId !== undefined ? asStrId(info.videoId) : "";
    let waitAttachPromise: Promise<void> | null = null;
    if (videoIdKey) {
      waitAttachPromise = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          attachWaiters.delete(videoIdKey);
          resolve();
        }, Math.min(UPLOAD_WAIT_TIMEOUT_MS, 25_000));
        attachWaiters.set(videoIdKey, { resolve, reject, timer });
      });
    }

    const uploadResp = await fetch(info.url, {
      method: "POST",
      headers: {
        "Content-Type": mime || "video/mp4",
        "Content-Disposition": `attachment; filename=${encodeURIComponent(fileName || "story.mp4")}`,
        "Content-Length": String(rawBuffer.length),
        "Content-Range": `bytes 0-${rawBuffer.length - 1}/${rawBuffer.length}`,
      },
      body: new Uint8Array(rawBuffer),
      signal: AbortSignal.timeout(UPLOAD_WAIT_TIMEOUT_MS),
    });

    if (!uploadResp.ok) {
      if (videoIdKey) {
        const w = attachWaiters.get(videoIdKey);
        if (w) {
          clearTimeout(w.timer);
          attachWaiters.delete(videoIdKey);
        }
      }
      throw new Error(`Ошибка загрузки видео сторис в MAX: HTTP ${uploadResp.status}`);
    }

    let uploadedToken = info.token;
    try {
      const respText = await uploadResp.text();
      if (respText.trim().startsWith("{")) {
        const parsed = JSON.parse(respText) as { token?: string; videoToken?: string };
        if (parsed.token || parsed.videoToken) {
          uploadedToken = parsed.token ?? parsed.videoToken;
        }
      }
    } catch {
      // Некоторые upload-серверы отвечают пустым 200 OK
    }

    if (waitAttachPromise) {
      await waitAttachPromise;
    }

    const mediaPayload: Record<string, unknown> = {
      _type: "VIDEO",
      videoType: 0,
    };
    if (uploadedToken) mediaPayload.token = uploadedToken;
    if (videoIdKey) mediaPayload.videoId = toMaxIdValue(videoIdKey);
    return mediaPayload;
  }

  private buildMaxStoryLayers(payload: StoryPublishPayload): Array<Record<string, unknown>> {
    const layers: Array<Record<string, unknown>> = [];
    const norm = (val: number | undefined, fallback: number): number => {
      if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
      const n = val > 1 ? val / 100 : val;
      return Math.max(0, Math.min(1, n));
    };

    const areas = payload.styling?.mediaAreas ?? [];
    const urlAreas = areas.filter(
      (a): a is Extract<(typeof areas)[number], { type: "url" }> =>
        a.type === "url" && Boolean(a.url),
    );

    if (urlAreas.length > 0) {
      for (const area of urlAreas) {
        layers.push({
          type: 0, // Lwvk.LINK
          coordinates: {
            x: norm(area.coordinates?.x, 0.5),
            y: norm(area.coordinates?.y, 0.76),
            w: norm(area.coordinates?.w, 0.8),
            h: norm(area.coordinates?.h, 0.1),
            rotation: area.coordinates?.rotation ?? 0,
          },
          clickableLink: { url: area.url },
        });
      }
    } else if (payload.linkUrl) {
      layers.push({
        type: 0, // Lwvk.LINK
        coordinates: { x: 0.5, y: 0.76, w: 0.8, h: 0.1, rotation: 0 },
        clickableLink: { url: payload.linkUrl },
      });
    }

    return layers;
  }

  private async runIsolatedDesktopSession<T>(
    stored: StoredMaxSession,
    fn: (
      rpc: (opcode: number, payload: unknown, timeoutMs?: number) => Promise<Record<string, unknown>>,
      attachWaiters: Map<string, { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>,
    ) => Promise<T>,
  ): Promise<T> {
    const transport = openMaxTransport("desktop");
    let seq = 0;
    const pending = new Map<
      number,
      { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
    >();
    const attachWaiters = new Map<
      string,
      { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
    >();

    const rpc = (opcode: number, payload: unknown, timeoutMs = 20_000): Promise<Record<string, unknown>> => {
      if (!transport.isOpen) {
        return Promise.reject(new Error("MAX TLS Desktop соединение не открыто"));
      }
      if (seq >= MAX_SEQ_LIMIT) seq = 0;
      const id = ++seq;
      const frame = packMaxFrame({
        ver: transport.protocolVersion,
        cmd: MaxCommand.REQUEST,
        seq: id,
        opcode,
        payload,
      });
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`MAX TLS Desktop RPC timeout opcode=${opcode}`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        transport.send(frame);
      });
    };

    transport.onFrame((raw) => {
      try {
        const frame = unpackMaxFrame<Record<string, unknown>>(raw);
        if (frame.cmd === MaxCommand.REQUEST) {
          if (frame.opcode === MaxOpcode.PING) {
            transport.send(
              packMaxFrame({
                ver: transport.protocolVersion,
                cmd: MaxCommand.ACK,
                seq: frame.seq,
                opcode: MaxOpcode.PING,
              }),
            );
          } else if (frame.opcode === MaxOpcode.NOTIF_ATTACH) {
            const fid = asStrId(frame.payload?.fileId ?? frame.payload?.videoId ?? frame.payload?.audioId);
            const waiter = fid ? attachWaiters.get(fid) : undefined;
            if (waiter) {
              clearTimeout(waiter.timer);
              attachWaiters.delete(fid);
              const attachErr =
                typeof frame.payload?.error === "string" && frame.payload.error.trim()
                  ? frame.payload.error.trim()
                  : null;
              if (attachErr) waiter.reject(new Error(attachErr));
              else waiter.resolve();
            }
          }
          return;
        }
        const wait = pending.get(frame.seq);
        if (!wait) return;
        clearTimeout(wait.timer);
        pending.delete(frame.seq);
        if (frame.cmd === MaxCommand.ERROR) {
          const errCode = String(frame.payload?.error ?? "max.error");
          const errMsg = String(frame.payload?.localizedMessage ?? frame.payload?.message ?? errCode);
          wait.reject(new MaxProtocolError(errCode, errMsg, frame.opcode));
        } else {
          wait.resolve(frame.payload ?? {});
        }
      } catch {}
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          transport.close();
          reject(new Error("Таймаут TLS-подключения к MAX (Desktop)"));
        }, 12_000);
        transport.onOpen(() => {
          clearTimeout(timer);
          resolve();
        });
        transport.onError((err) => {
          clearTimeout(timer);
          reject(err);
        });
        transport.onClose(() => {
          for (const [id, wait] of pending.entries()) {
            clearTimeout(wait.timer);
            pending.delete(id);
            wait.reject(new Error("MAX TLS Desktop соединение закрыто"));
          }
        });
      });

      await rpc(MaxOpcode.SESSION_INIT, {
        userAgent: buildMaxDesktopUserAgent(stored.userAgent),
        deviceId: stored.deviceId,
        clientSessionId: BigInt(Date.now()),
      });

      await rpc(MaxOpcode.LOGIN, {
        token: stored.token,
        chatsCount: 1,
        interactive: false,
        chatsSync: -1,
        contactsSync: -1,
        presenceSync: -1,
        draftsSync: -1,
      });

      return await fn(rpc, attachWaiters);
    } finally {
      for (const w of attachWaiters.values()) clearTimeout(w.timer);
      attachWaiters.clear();
      transport.close();
    }
  }

  private async publishStoryViaRpc(
    rpc: (opcode: number, payload: unknown, timeoutMs?: number) => Promise<Record<string, unknown>>,
    attachWaiters: Map<string, { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>,
    payload: StoryPublishPayload,
    clientMode: MaxClientMode,
  ): Promise<StoryPublishResult> {
    const effectiveMediaUrl = payload.burnedMediaUrl || payload.mediaUrl;
    const media = await this.uploadStoryMediaWithRpc(
      rpc,
      attachWaiters,
      effectiveMediaUrl,
      payload.mediaType === "video" ? "video" : "photo",
      payload.tenantId,
    );

    const ttlSeconds = payload.styling?.ttlSeconds ?? 86400;
    const expirationMs = Math.max(3600, Math.min(172800, ttlSeconds)) * 1000;
    const settings = buildMaxStorySettingsBitmask(
      payload.styling?.privacy,
      payload.styling?.noforwards,
    );
    const layers = this.buildMaxStoryLayers(payload);

    const storyItem: Record<string, unknown> = {
      cid: BigInt(Date.now()),
      settings,
      media,
      expiration: expirationMs,
      blacklistIds: [],
    };
    if (layers.length > 0) {
      storyItem.layers = layers;
    }

    const res = await rpc(MaxOpcode.STORIES_SEND, { stories: [storyItem] });
    const storiesArr = Array.isArray(res.stories)
      ? (res.stories as Array<{ id?: unknown; owner?: unknown }>)
      : [];
    const created = storiesArr[0];
    const storyObj = res.story as { id?: unknown; owner?: unknown } | undefined;
    const extId = created?.id ?? storyObj?.id ?? res.id;

    return {
      ok: true,
      externalId: extId !== undefined && extId !== null ? String(extId) : undefined,
      externalMeta: {
        clientMode,
        ownerId: created?.owner !== undefined ? String(created.owner) : undefined,
      },
    };
  }

  /** Публикация сторис в MAX через опкоды 80(type=1)/82(type=3) -> 215 (STORIES_SEND). */
  async publishStory(payload: StoryPublishPayload): Promise<StoryPublishResult> {
    if (!payload.channelAccountId) {
      return { ok: false, reason: "Не выбран аккаунт MAX для публикации сторис" };
    }

    const session = await this.getOrCreateSession(payload.tenantId, payload.channelAccountId);
    const runRpc = (opcode: number, body: unknown, timeoutMs?: number) =>
      this.sendRpc(session, opcode, body, { timeoutMs });

    try {
      return await this.publishStoryViaRpc(runRpc, session.attachWaiters, payload, session.clientMode);
    } catch (err) {
      const errCode = err instanceof MaxProtocolError ? err.code : "";
      const errMsg = err instanceof Error ? err.message : String(err);
      const isWebRestriction =
        session.clientMode === "web" &&
        /forbidden|unsupported|disabled|not\.allowed|unknown|opcode|invalid/i.test(`${errCode} ${errMsg}`);

      if (isWebRestriction) {
        // Разовая попытка через изолированную TLS DESKTOP-сессию без сброса рабочей web-сессии
        try {
          return await this.runIsolatedDesktopSession(
            {
              token: session.token,
              deviceId: session.deviceId,
              userAgent: session.userAgent,
            },
            (rpc, attachWaiters) => this.publishStoryViaRpc(rpc, attachWaiters, payload, "desktop"),
          );
        } catch (fallbackErr) {
          const fbMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
          if (/login\.token|unauthorized|forbidden/i.test(fbMsg)) {
            return {
              ok: false,
              reason:
                "Текущая веб-сессия MAX не позволяет публиковать сторис. Переподключите аккаунт MAX через QR (как приложение Desktop) или по телефону (Android) в настройках канала.",
            };
          }
          return {
            ok: false,
            reason: `Ошибка публикации сторис MAX (TLS Desktop fallback): ${fbMsg}`,
          };
        }
      }

      if (/login\.token|unauthorized/i.test(`${errCode} ${errMsg}`)) {
        return {
          ok: false,
          reason:
            "Сессия MAX недействительна для публикации сторис — переподключите аккаунт через QR (Desktop) или телефон (Android).",
        };
      }

      return {
        ok: false,
        reason: `Ошибка публикации сторис MAX: ${errMsg}`,
      };
    }
  }

  /** Удаление сторис в MAX через опкод 218 (STORIES_DELETE). */
  async deleteStory(payload: StoryDeletePayload): Promise<StoryDeleteResult> {
    if (!payload.channelAccountId) {
      return { ok: false, reason: "Не указан аккаунт MAX" };
    }
    try {
      const session = await this.getOrCreateSession(payload.tenantId, payload.channelAccountId);
      const storyIdVal = toMaxIdValue(payload.externalStoryId);
      await this.sendRpc(session, MaxOpcode.STORIES_DELETE, {
        storyIds: [storyIdVal],
      });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /** Запрос нативной транскрибации аудио/видеосообщения средствами MAX (opcode 202). */
  async transcribeMedia(
    tenantId: string,
    channelAccountId: string,
    chatId: string,
    messageId: string,
    mediaId: string,
  ): Promise<{ transcription?: string; status?: number }> {
    const session = await this.getOrCreateSession(tenantId, channelAccountId);
    const res = await this.sendRpc(session, MaxOpcode.TRANSCRIBE_MEDIA, {
      mediaId: toMaxIdValue(mediaId),
      messageId: toMaxIdValue(messageId),
      chatId: toMaxIdValue(chatId),
    });
    return {
      transcription: typeof res.transcription === "string" ? res.transcription : undefined,
      status: typeof res.transcriptionStatus === "number" ? res.transcriptionStatus : undefined,
    };
  }

  /** Поставить или снять реакцию на сообщение в MAX (opcodes 178 / 179). */
  async reactToMessage(
    tenantId: string,
    channelAccountId: string,
    chatId: string,
    messageId: string,
    reaction: string | null,
  ): Promise<boolean> {
    const session = await this.getOrCreateSession(tenantId, channelAccountId);
    if (reaction === null) {
      await this.sendRpc(session, MaxOpcode.MSG_CANCEL_REACTION, {
        chatId: toMaxIdValue(chatId),
        messageId: toMaxIdValue(messageId),
      });
      return true;
    }
    await this.sendRpc(session, MaxOpcode.MSG_REACT, {
      chatId: toMaxIdValue(chatId),
      messageId: toMaxIdValue(messageId),
      reaction: {
        reactionType: "EMOJI",
        id: reaction,
      },
    });
    return true;
  }

  subscribeToEvents(handler: (event: IncomingEvent) => void): Unsubscribe {
    this.eventSubscribers.add(handler);
    return () => {
      this.eventSubscribers.delete(handler);
    };
  }

  async healthCheck(tenantId: string, channelAccountId: string): Promise<AdapterHealthStatus> {
    try {
      const session = this.sessions.get(this.sessionKey(tenantId, channelAccountId));
      if (session && session.connected && session.authorized && !session.fatalError) {
        return {
          ok: true,
          status: "connected",
          lastSyncAt: new Date().toISOString(),
        };
      }

      const newSession = await this.getOrCreateSession(tenantId, channelAccountId);
      return {
        ok: newSession.authorized,
        status: newSession.authorized ? "connected" : "error",
        lastSyncAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        ok: false,
        status: "error",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
