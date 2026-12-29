import fs from "node:fs";
import path from "node:path";
import bigInt from "big-integer";
import { Api, TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions/index.js";
import { NewMessage, type NewMessageEvent } from "telegram/events/index.js";
import { LogLevel } from "telegram/extensions/Logger.js";
import { CustomFile } from "telegram/client/uploads.js";

import { getEnv } from "../../config/env.js";
import { query, queryOne, runWithPlatformScope, runWithTenantContext } from "../../db/client.js";
import { decryptSecret, isEncrypted } from "../../services/credentials-cipher.js";
import { AgentPipelineService } from "../ai/agent-pipeline.service.js";
import { CrmPipelineService } from "../crm/crm-pipeline.service.js";
import { nextTypingPauseMs } from "../ai/agent-reply.js";
import { IncomingMessageBuffer, type BufferedIncoming } from "./incoming-buffer.js";
import { ChatMediaService } from "../crm/chat/media.service.js";
import { messageTranslationService } from "../crm/translation/message-translation.service.js";
import { resolveOutboundMedia, isMeaningfulCaption } from "./media-resolver.js";
import {
  registerOutboundSender,
  registerStoryPublisher,
  registerStoryDeleter,
  registerTelegramPhoneResolver,
  registerTelegramHistorySyncer,
  type TelegramHistorySyncParams,
  type TelegramPhoneResolveResult,
  type StoryDeletePayload,
  type StoryDeleteResult,
  type StoryMediaArea,
  type StoryPublishPayload,
  type StoryPublishResult,
} from "./outbound-registry.js";
import { ChannelProfileCache } from "./profile-cache.js";
import { isBotSender, type ChannelProfile } from "../crm/crm-pipeline.service.js";
import { chatEventBus } from "../crm/chat/chat-events.js";

// ---------------------------------------------------------------------------
// Транспорт входящих и исходящих сообщений Telegram (M7.5.16).
//
// Работает через MTProto (GramJS) от имени подключённого аккаунта пользователя, а
// не через бота: клиенты пишут в личку компании, и бот их сообщений не видит.
//
// Соединения живут всё время работы процесса. Это отличает слушателя от
// `TelegramMtprotoService`, где клиент создаётся на один вызов и закрывается:
// подписка на обновления требует постоянного сокета, иначе Telegram не доставит
// `NewMessage`.
//
// Реплики: слушатель поднимается только в одном процессе. При нескольких
// репликах бэкенда каждая подписалась бы на те же аккаунты, и клиент получил бы
// по ответу от каждой. Пока бэкенд запускается одним контейнером; при
// масштабировании понадобится блокировка (advisory lock в PostgreSQL) — отмечено
// в ROADMAP.
// ---------------------------------------------------------------------------

/** Таймаут подключения к Telegram, как в `TelegramMtprotoService`. */
const CONNECTION_TIMEOUT_MS = 20_000;
const CONNECTION_RETRIES = 10;

export interface ClassifiedTelegramRecipient {
  isPhoneTarget: boolean;
  phoneToResolve?: string;
  numericPeerId?: string;
}

/**
 * Различает телефон (write-first через `ImportContacts`) и числовой Telegram `peerId`
 * (у современных пользователей Telegram ID содержит 10 цифр, например `5987039544`).
 */
export function classifyTelegramRecipient(
  recipient: string,
  contactPhone?: string | null,
): ClassifiedTelegramRecipient {
  const rawTarget = (recipient || "").trim();
  const isNegativePeerId = /^-\d+$/.test(rawTarget);
  const targetDigits = rawTarget.replace(/\D/g, "");
  const cleanContactPhone = (contactPhone ?? "").trim();
  const contactPhoneDigits = cleanContactPhone.replace(/\D/g, "");

  if (isNegativePeerId) {
    return {
      isPhoneTarget: false,
      phoneToResolve: cleanContactPhone || undefined,
      numericPeerId: rawTarget,
    };
  }

  const hasExplicitPhoneFormat =
    /^\+\d{10,15}$/.test(rawTarget) ||
    (/^[\d\s\-()+]+$/.test(rawTarget) &&
      /[\s\-()+]/.test(rawTarget) &&
      targetDigits.length >= 10 &&
      targetDigits.length <= 15);

  const matchesContactPhone =
    contactPhoneDigits.length >= 10 &&
    targetDigits.length >= 10 &&
    (targetDigits === contactPhoneDigits ||
      targetDigits.slice(-10) === contactPhoneDigits.slice(-10));

  // 11-значный мобильный РФ без «+» (79.../89...): Telegram userId бывает до 10 цифр или отрицательным (-100...)
  const isBareRuMobilePhone = /^[78]9\d{9}$/.test(rawTarget);

  const isPhoneTarget = hasExplicitPhoneFormat || matchesContactPhone || isBareRuMobilePhone;
  const phoneToResolve = cleanContactPhone || (isPhoneTarget ? rawTarget : undefined);
  const numericPeerId = !isPhoneTarget && /^-?\d+$/.test(rawTarget) ? rawTarget : undefined;

  return { isPhoneTarget, phoneToResolve, numericPeerId };
}

/**
 * Короткая задержка первого подъёма сессий после старта процесса:
 * достаточно для старта HTTP-сервера, при этом минимизирует окно рестарта.
 */
const STARTUP_DELAY_MS = 3_000;

/**
 * Периодическая сверка списка аккаунтов и проверка живости сокетов.
 */
const RESYNC_INTERVAL_MS = 60_000;

/**
 * Периодический догоняющий проход (gap-recovery) по последним личным диалогам.
 * Закрывает любые пропуски MTProto-апдейтов при рестарте контейнера,
 * реконнекте сокета или сетевых провалах, т.к. StringSession не хранит pts/qts.
 */
const GAP_RECOVERY_INTERVAL_MS = 120_000;
const GAP_RECOVERY_MAX_LOOKBACK_MS = 6 * 60 * 60 * 1000;
const GAP_RECOVERY_DEFAULT_LOOKBACK_MS = 30 * 60 * 1000;
const GAP_RECOVERY_OVERLAP_MS = 120_000;

interface Logger {
  info: (obj: object, message: string) => void;
  warn: (obj: object, message: string) => void;
  error: (obj: object, message: string) => void;
}

interface AccountRow {
  id: string;
  tenant_id: string;
  label: string;
  remote_user_id?: string | null;
  credentials: { session?: string } | null;
  credentials_encrypted: boolean;
  last_sync_at?: Date | string | null;
}

interface ActiveConnection {
  accountId: string;
  tenantId: string;
  client: TelegramClient;
  myId?: string;
  myUsername?: string;
  /** Снятие обработчика при отключении аккаунта. */
  detach: () => void;
  /** Время последнего успешного прохода gap-recovery. */
  lastGapRecoveryAt: number;
}

export class TelegramTransportService {
  private readonly connections = new Map<string, ActiveConnection>();
  private readonly recoveringAccounts = new Set<string>();
  private readonly buffer: IncomingMessageBuffer;
  /** Профили собеседников: имя не меняется каждое сообщение. */
  private readonly profiles = new ChannelProfileCache();
  private startupTimer: NodeJS.Timeout | null = null;
  private resyncTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  /** Снятие регистрации в реестре исходящих; ставится в `start()`. */
  private unregisterOutbound: (() => void) | null = null;
  /** Снятие регистрации в реестре сторис; ставится в `start()`. */
  private unregisterStory: (() => void) | null = null;
  /** Снятие регистрации удалителя сторис; ставится в `start()`. */
  private unregisterStoryDeleter: (() => void) | null = null;
  /** Снятие регистрации резолвера поиска по номеру телефона */
  private unregisterPhoneResolver: (() => void) | null = null;
  /** Снятие регистрации синхронизатора истории диалога */
  private unregisterHistorySyncer: (() => void) | null = null;

  constructor(
    private readonly log: Logger,
    private readonly pipeline: AgentPipelineService = new AgentPipelineService(log),
    private readonly crm: CrmPipelineService = new CrmPipelineService(),
  ) {
    this.buffer = new IncomingMessageBuffer((batch) => this.handleBatch(batch), log);
  }

  get isConfigured(): boolean {
    const env = getEnv();
    return env.TELEGRAM_API_ID !== undefined && env.TELEGRAM_API_HASH !== undefined;
  }

  /** Сколько аккаунтов слушается. Для диагностики и тестов. */
  get activeCount(): number {
    return this.connections.size;
  }

  // -------------------------------------------------------------------------
  // Жизненный цикл
  // -------------------------------------------------------------------------

  /**
   * Ставит подъём сессий на расписание и возвращает функцию остановки.
   *
   * Не поднимает сразу и не бросает при ошибке: недоступный Telegram или
   * отозванная сессия не должны мешать старту API. Отказ по конкретному аккаунту
   * логируется, остальные продолжают работать.
   */
  start(): () => void {
    if (!this.isConfigured) {
      this.log.warn(
        {},
        "TELEGRAM_API_ID/TELEGRAM_API_HASH are not set — Telegram transport is disabled",
      );
      return () => undefined;
    }

    // Регистрация сразу, до подъёма сессий: маршрут отправки спрашивает
    // отправителя по каналу, а не по конкретному соединению, и до `resync`
    // получает честный отказ «аккаунт не подключён» вместо «канал не умеет
    // отправлять». Без регистрации отказ был бы одинаковым для выключенного
    // транспорта и для ещё не поднятого аккаунта.
    this.unregisterOutbound = registerOutboundSender("telegram", (message) =>
      this.sendOutbound(message),
    );
    this.unregisterStory = registerStoryPublisher("telegram", (payload) =>
      this.sendStory(payload),
    );
    this.unregisterStoryDeleter = registerStoryDeleter("telegram", (payload) =>
      this.deleteStory(payload),
    );
    this.unregisterPhoneResolver = registerTelegramPhoneResolver((tenantId, phoneDigits, options) =>
      this.resolveUserByPhone(tenantId, phoneDigits, options),
    );
    this.unregisterHistorySyncer = registerTelegramHistorySyncer((params) =>
      this.syncDialogHistory(params),
    );

    this.startupTimer = setTimeout(() => {
      void this.resync();

      this.resyncTimer = setInterval(() => void this.resync(), RESYNC_INTERVAL_MS);
      this.resyncTimer.unref();
    }, STARTUP_DELAY_MS);

    // `unref()`: иначе ожидающий таймер удерживал бы event loop и процесс не
    // завершался бы по SIGTERM.
    this.startupTimer.unref();

    return () => void this.stop();
  }

  async stop(): Promise<void> {
    this.stopped = true;

    if (this.unregisterOutbound !== null) {
      this.unregisterOutbound();
      this.unregisterOutbound = null;
    }

    if (this.unregisterStory !== null) {
      this.unregisterStory();
      this.unregisterStory = null;
    }

    if (this.unregisterStoryDeleter !== null) {
      this.unregisterStoryDeleter();
      this.unregisterStoryDeleter = null;
    }

    if (this.unregisterPhoneResolver !== null) {
      this.unregisterPhoneResolver();
      this.unregisterPhoneResolver = null;
    }

    if (this.unregisterHistorySyncer !== null) {
      this.unregisterHistorySyncer();
      this.unregisterHistorySyncer = null;
    }

    if (this.startupTimer !== null) clearTimeout(this.startupTimer);
    if (this.resyncTimer !== null) clearInterval(this.resyncTimer);

    // Буфер снимается без отправки: обработчик обращается к БД и Telegram, а на
    // остановке пул уже закрывается.
    this.buffer.clear();
    this.profiles.clear();

    for (const connection of this.connections.values()) {
      connection.detach();
      await this.destroy(connection.client);
    }

    this.connections.clear();
  }

  /**
   * Приводит набор соединений к списку подключённых аккаунтов.
   *
   * Идемпотентна: уже подключённые аккаунты не переподключаются, исчезнувшие
   * отключаются. Поэтому её можно вызывать по расписанию без учёта предыдущего
   * состояния.
   */
  private async resync(): Promise<void> {
    if (this.stopped) return;

    let accounts: AccountRow[];

    try {
      // Только `connected`: `pending` — не завершённая авторизация, `error` и
      // `disabled` — сознательно выключенные администратором.
      //
      // Читается в platform-scope, потому что слушатель обслуживает всех
      // арендаторов сразу и до чтения строки не знает, какому она принадлежит.
      // Без этого запрос возвращал бы ноль строк: `channel_accounts` под RLS, и
      // вне tenant-контекста `current_tenant_id()` — NULL, поэтому политика не
      // пропускает ничего. Проверено на живой БД: под `app_user` с пустым GUC
      // существующий подключённый аккаунт не виден.
      //
      // Запись при этом остаётся в контексте арендатора: в `WITH CHECK` политики
      // нет `platform_scope()`, поэтому обновления идут через
      // `runWithTenantContext`.
      accounts = await runWithPlatformScope(() =>
        query<AccountRow>(
          `SELECT id, tenant_id, label, credentials, credentials_encrypted, last_sync_at
           FROM channel_accounts
           WHERE channel = 'telegram'
             AND status = 'connected'
             AND deleted_at IS NULL`,
        ),
      );
    } catch (error) {
      this.log.error({ error }, "Failed to list Telegram accounts for transport");
      return;
    }

    const wanted = new Set(accounts.map((account) => account.id));

    // Отключаем исчезнувшие.
    for (const [accountId, connection] of this.connections) {
      if (wanted.has(accountId)) continue;

      connection.detach();
      await this.destroy(connection.client);
      this.connections.delete(accountId);
      // Сессия при переподключении будет другой, а вместе с ней и права на
      // просмотр профилей: держать прежние записи нельзя.
      this.profiles.forgetAccount(accountId);

      this.log.info({ accountId }, "Telegram account disconnected from transport");
    }

    // Подключаем новые, переподключаем отвалившиеся сокеты и запускаем периодический gap-recovery.
    for (const account of accounts) {
      if (this.stopped) return;

      const existing = this.connections.get(account.id);
      if (existing) {
        if (!existing.client.connected) {
          this.log.warn(
            { accountId: account.id, label: account.label },
            "Telegram MTProto socket disconnected — reattaching and running gap-recovery",
          );
          existing.detach();
          await this.destroy(existing.client);
          this.connections.delete(account.id);
          await this.attach(account);
          continue;
        }

        if (Date.now() - existing.lastGapRecoveryAt >= GAP_RECOVERY_INTERVAL_MS) {
          void this.recoverMissedMessages(account, existing, null);
        }
        continue;
      }

      await this.attach(account);
    }
  }

  /**
   * Поднимает соединение по одному аккаунту.
   *
   * Сессия хранится зашифрованной (`credentials.session`, AES-256-GCM). Строки,
   * созданные до миграции 0013, могут быть в открытом виде — признак
   * `credentials_encrypted` отличает их, и `isEncrypted` страхует от двойной
   * расшифровки.
   */
  private async attach(account: AccountRow): Promise<void> {
    const stored = account.credentials?.session;

    if (typeof stored !== "string" || stored.length === 0) {
      this.log.warn(
        { accountId: account.id },
        "Telegram account has no stored session — skipping",
      );
      return;
    }

    let sessionState: string;

    try {
      sessionState = isEncrypted(stored) ? decryptSecret(stored) : stored;
    } catch (error) {
      this.log.error(
        { error, accountId: account.id },
        "Failed to decrypt Telegram session — skipping",
      );
      return;
    }

    const env = getEnv();
    const apiId = env.TELEGRAM_API_ID;
    const apiHash = env.TELEGRAM_API_HASH;

    if (apiId === undefined || apiHash === undefined) return;

    let client: TelegramClient | null = null;

    try {
      client = new TelegramClient(new StringSession(sessionState), apiId, apiHash, {
        connectionRetries: CONNECTION_RETRIES,
        autoReconnect: true,
        timeout: Math.floor(CONNECTION_TIMEOUT_MS / 1000),
        deviceModel: "GETVOXLY CRM",
        systemVersion: "1.0",
        appVersion: "1.0",
        useWSS: false,
      });

      // Логгер приглушён: на info GramJS печатает содержимое пакетов MTProto,
      // включая фрагменты чужих сообщений, в stdout контейнера.
      client.setLogLevel(LogLevel.ERROR);
      await client.connect();

      const authorized = await client.checkAuthorization();

      if (!authorized) {
        // Пользователь отозвал сессию в приложении Telegram. Помечаем аккаунт,
        // чтобы интерфейс показал причину, а не «подключён» при мёртвой сессии.
        await this.markAccountError(account, "Сессия отозвана в Telegram");
        await this.destroy(client);
        return;
      }

      const me = (await client.getMe().catch(() => null)) as Api.User | null;
      const myId = me?.id ? String(me.id) : (account.remote_user_id || undefined);
      const myUsername = me?.username ? me.username.toLowerCase().replace(/^@/, "") : undefined;

      const handler = (event: NewMessageEvent): void => {
        void this.onIncoming(account, event);
      };

      // M5.3: слушаем входящие и нативные исходящие (fromMe). Исходящие от оператора
      // фиксируются в CRM и включают AI handoff (паузу бота на 30 мин).
      const messageFilter = new NewMessage({});
      client.addEventHandler(handler, messageFilter);

      const previousLastSyncAt = account.last_sync_at ? new Date(account.last_sync_at) : null;
      const connection: ActiveConnection = {
        accountId: account.id,
        tenantId: account.tenant_id,
        client,
        myId,
        myUsername,
        detach: () => client?.removeEventHandler(handler, messageFilter),
        lastGapRecoveryAt: Date.now(),
      };
      this.connections.set(account.id, connection);

      // Запись — в контексте арендатора: `WITH CHECK` политики не содержит
      // `platform_scope()`, поэтому в platform-scope этот UPDATE не затронул бы
      // ни одной строки и молча ничего не сделал.
      await runWithTenantContext(account.tenant_id, () =>
        query(`UPDATE channel_accounts SET last_sync_at = now() WHERE id = $1`, [account.id]),
      );

      this.log.info(
        { accountId: account.id, label: account.label },
        "Telegram account attached to transport",
      );

      // Догоняющая синхронизация сразу после подключения/реконнекта:
      // подтягивает сообщения, пришедшие во время деплоя/перезапуска/разрыва сокета,
      // и одновременно прогревает кэш access_hash сущностей GramJS.
      void this.recoverMissedMessages(account, connection, previousLastSyncAt);
    } catch (error) {
      this.log.error(
        { error, accountId: account.id },
        "Failed to attach Telegram account to transport",
      );

      if (client !== null) await this.destroy(client);
    }
  }

  /**
   * Догоняющая синхронизация пропущенных личных сообщений Telegram (gap-recovery).
   *
   * Запускается после старта/реконнекта и периодически раз в 2 минуты.
   * Опирается на `external_message_id` для строгой идемпотентности без дублей.
   */
  private async recoverMissedMessages(
    account: AccountRow,
    connection: ActiveConnection,
    previousLastSyncAt: Date | null,
  ): Promise<void> {
    if (this.stopped || !connection.client.connected) return;
    if (this.recoveringAccounts.has(account.id)) return;
    this.recoveringAccounts.add(account.id);

    const nowMs = Date.now();
    const minAllowedMs = nowMs - GAP_RECOVERY_MAX_LOOKBACK_MS;
    const catchUpSinceMs =
      previousLastSyncAt && Number.isFinite(previousLastSyncAt.getTime())
        ? Math.max(minAllowedMs, previousLastSyncAt.getTime() - GAP_RECOVERY_OVERLAP_MS)
        : Math.max(minAllowedMs, nowMs - (previousLastSyncAt === null ? 10 * 60 * 1000 : GAP_RECOVERY_DEFAULT_LOOKBACK_MS));

    const systemBotId = process.env.TELEGRAM_AUTH_BOT_TOKEN?.split(":")[0]?.trim();
    const systemBotUsername = (process.env.TELEGRAM_AUTH_BOT_USERNAME || "GetVoxlybot")
      .trim()
      .toLowerCase()
      .replace(/^@/, "");

    let recoveredCount = 0;

    try {
      const dialogs = await connection.client.getDialogs({ limit: 40 });

      for (const dialog of dialogs) {
        if (this.stopped || !connection.client.connected) break;
        if (!dialog.isUser) continue;

        const entity = dialog.entity;
        if (!(entity instanceof Api.User)) continue;
        if (entity.bot || entity.self) continue;

        const peerId = entity.id?.toString();
        if (!peerId) continue;
        if (connection.myId && peerId === connection.myId) continue;

        const uname = entity.username?.trim().toLowerCase().replace(/^@/, "");
        if (
          (systemBotId && peerId === systemBotId) ||
          (systemBotUsername && uname === systemBotUsername)
        ) {
          continue;
        }

        const dialogDateMs = typeof dialog.date === "number" ? dialog.date * 1000 : 0;
        if (dialogDateMs > 0 && dialogDateMs < catchUpSinceMs) {
          continue;
        }

        const profile: ChannelProfile = {
          firstName: entity.firstName ?? undefined,
          lastName: entity.lastName ?? undefined,
          username: entity.username ?? undefined,
          phone: entity.phone ?? undefined,
          isBot: Boolean(entity.bot),
        };
        this.profiles.set(account.id, peerId, profile);

        if (
          isBotSender({
            profile,
            channel: "telegram",
            chatId: peerId,
            senderTelegramUsername: profile.username,
            senderName: profile.firstName || peerId,
            isBot: profile.isBot,
          })
        ) {
          continue;
        }

        let msgs: Api.Message[] = [];
        try {
          const fetched = await connection.client.getMessages(entity, { limit: 15 });
          msgs = [...fetched].reverse();
        } catch (fetchErr) {
          this.log.warn(
            { err: fetchErr, accountId: account.id, peerId },
            "Gap-recovery: failed to fetch messages for Telegram dialog",
          );
          continue;
        }

        for (const msg of msgs) {
          if (typeof msg.id !== "number" || typeof msg.date !== "number") continue;
          const msgDateMs = msg.date * 1000;
          if (msgDateMs < catchUpSinceMs) continue;

          const externalMsgId = String(msg.id);
          const alreadyExists = await runWithTenantContext(account.tenant_id, () =>
            queryOne<{ id: string }>(
              `SELECT id FROM deal_messages
               WHERE tenant_id = $1
                 AND channel = 'telegram'
                 AND delivery_status <> 'failed'
                 AND metadata->>'external_message_id' = $2
               LIMIT 1`,
              [account.tenant_id, externalMsgId],
            ),
          ).catch(() => null);

          if (alreadyExists) continue;

          const text = typeof msg.message === "string" ? msg.message.trim() : "";
          let mediaAttachment: { url: string; mimeType: string; filename: string } | null = null;
          if (msg.media) {
            mediaAttachment = await this.extractAndStoreMedia(connection.client, msg, account.tenant_id);
          }

          if (text.length === 0 && !mediaAttachment) continue;

          const contentText =
            text || (mediaAttachment?.mimeType.startsWith("image/") ? "Фотография" : "Вложение");
          const msgDate = new Date(msgDateMs);

          if (msg.out === true || (connection.myId !== undefined && msg.senderId?.toString() === connection.myId)) {
            await runWithTenantContext(account.tenant_id, () =>
              this.crm.processNativeOutbound({
                tenantId: account.tenant_id,
                channel: "telegram",
                channelAccountId: account.id,
                chatId: peerId,
                text: contentText,
                senderName: "Менеджер",
                pauseMinutes: 60,
                attachment: mediaAttachment?.url ?? null,
                attachmentType: mediaAttachment?.mimeType ?? null,
                externalMessageId: externalMsgId,
                messageTimestamp: msgDate,
              }),
            ).catch((err) => {
              this.log.warn({ err, accountId: account.id, peerId, externalMsgId }, "Gap-recovery outbound failed");
            });
            continue;
          }

          const crmRes = await runWithTenantContext(account.tenant_id, () =>
            this.crm.processIncoming({
              tenantId: account.tenant_id,
              channel: "telegram",
              channelAccountId: account.id,
              chatId: peerId,
              text: contentText,
              senderName: profile.firstName || peerId,
              senderTelegramChatId: peerId,
              senderTelegramUsername: profile.username,
              senderPhone: profile.phone,
              profile,
              attachment: mediaAttachment?.url ?? null,
              attachmentType: mediaAttachment?.mimeType ?? null,
              externalMessageId: externalMsgId,
              messageTimestamp: msgDate,
            }),
          ).catch((err) => {
            this.log.warn({ err, accountId: account.id, peerId, externalMsgId }, "Gap-recovery inbound failed");
            return null;
          });

          if (crmRes?.inboundMessageId) {
            recoveredCount++;
          }
        }
      }

      connection.lastGapRecoveryAt = Date.now();
      await runWithTenantContext(account.tenant_id, () =>
        query(`UPDATE channel_accounts SET last_sync_at = now() WHERE id = $1`, [account.id]),
      ).catch(() => {});

      if (recoveredCount > 0) {
        this.log.info(
          { accountId: account.id, label: account.label, recoveredCount },
          "Telegram gap-recovery imported missed incoming messages",
        );
      }
    } catch (error) {
      this.log.warn(
        { error, accountId: account.id, label: account.label },
        "Telegram gap-recovery failed",
      );
    } finally {
      this.recoveringAccounts.delete(account.id);
    }
  }

  /** Запись в контексте арендатора: `WITH CHECK` политики требует его. */
  private async markAccountError(account: AccountRow, reason: string): Promise<void> {
    try {
      await runWithTenantContext(account.tenant_id, () =>
        query(
          `UPDATE channel_accounts
           SET status = 'error', status_message = $2, updated_at = now()
           WHERE id = $1`,
          [account.id, reason],
        ),
      );
    } catch (error) {
      this.log.error(
        { error, accountId: account.id },
        "Failed to mark Telegram account as errored",
      );
    }
  }

  // -------------------------------------------------------------------------
  // Медиавложения и входящие
  // -------------------------------------------------------------------------

  /**
   * Извлечение и сохранение медиавложения (фото, документ) из сообщения Telegram.
   */
  private async extractAndStoreMedia(
    client: TelegramClient,
    message: Api.Message,
    tenantId: string,
  ): Promise<{ url: string; mimeType: string; filename: string } | null> {
    if (!message.media) return null;

    try {
      const isPhoto = Boolean(
        message.photo ||
        message.media instanceof Api.MessageMediaPhoto ||
        (typeof message.media === "object" && "photo" in message.media && (message.media as { photo?: unknown }).photo),
      );

      const isDocument = Boolean(
        message.document ||
        message.media instanceof Api.MessageMediaDocument ||
        (typeof message.media === "object" && "document" in message.media && (message.media as { document?: unknown }).document),
      );

      if (!isPhoto && !isDocument) return null;

      const buffer = await client.downloadMedia(message, {});
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;

      let mime = "application/octet-stream";
      let filename = `telegram_${Date.now()}`;

      if (isPhoto) {
        mime = "image/jpeg";
        filename = `photo_${Date.now()}.jpg`;
      } else if (isDocument) {
        const doc =
          message.document ||
          (message.media && "document" in message.media ? (message.media.document as Api.Document) : null);
        if (doc && "mimeType" in doc && typeof doc.mimeType === "string") {
          mime = doc.mimeType;
        }
        if (doc && "attributes" in doc && Array.isArray(doc.attributes)) {
          for (const attr of doc.attributes) {
            if (attr instanceof Api.DocumentAttributeFilename && attr.fileName) {
              filename = attr.fileName;
              break;
            }
          }
        }
        if (!filename.includes(".")) {
          if (mime.includes("pdf")) filename += ".pdf";
          else if (mime.includes("png")) filename += ".png";
          else if (mime.includes("jpeg") || mime.includes("jpg")) filename += ".jpg";
          else if (mime.includes("webp")) filename += ".webp";
          else if (mime.includes("word") || mime.includes("document")) filename += ".docx";
          else if (mime.includes("sheet") || mime.includes("excel")) filename += ".xlsx";
          else if (mime.includes("text") || mime.includes("plain")) filename += ".txt";
          else if (mime.includes("video") || mime.includes("mp4")) filename += ".mp4";
          else if (mime.includes("quicktime")) filename += ".mov";
          else if (mime.includes("ogg") || mime.includes("opus")) filename += ".ogg";
          else if (mime.includes("mpeg") || mime.includes("mp3")) filename += ".mp3";
        }
      }

      const mediaService = new ChatMediaService();
      const stored = await mediaService.storeBuffer({
        buffer,
        originalName: filename,
        mimeType: mime,
        tenantId,
      });

      return {
        url: stored.url,
        mimeType: stored.mimeType,
        filename: stored.filename,
      };
    } catch (error) {
      this.log.warn({ error }, "Failed to download and store Telegram media");
      return null;
    }
  }

  /**
   * Обработчик `NewMessage`.
   *
   * Фильтрует всё, что не является личным сообщением от клиента: группы, каналы,
   * служебные сообщения и собственные исходящие. Без фильтра агент отвечал бы в
   * рабочих чатах компании и в каналах, где аккаунт состоит подписчиком.
   */
  private async onIncoming(account: AccountRow, event: NewMessageEvent): Promise<void> {
    try {
      const message = event.message;

      // Только личные диалоги: `isPrivate` ложно для групп и каналов.
      if (event.isGroup === true || event.isChannel === true) return;

      const senderId = message.senderId?.toString();
      const chatId = message.chatId?.toString() ?? senderId;

      if (senderId === undefined || chatId === undefined) return;

      const connection = this.connections.get(account.id);
      const myId = connection?.myId || account.remote_user_id || undefined;

      // Игнорируем Saved Messages («Избранное») и сообщения самому себе
      if (myId && (chatId === myId || (senderId === myId && chatId === senderId))) {
        return;
      }

      const systemBotId = process.env.TELEGRAM_AUTH_BOT_TOKEN?.split(":")[0]?.trim();
      const systemBotUsername = (process.env.TELEGRAM_AUTH_BOT_USERNAME || "GetVoxlybot").trim().toLowerCase().replace(/^@/, "");

      if (
        (systemBotId && (senderId === systemBotId || chatId === systemBotId)) ||
        (systemBotUsername && (senderId.toLowerCase() === systemBotUsername || chatId.toLowerCase() === systemBotUsername))
      ) {
        this.log.info(
          { senderId, chatId, systemBotId, systemBotUsername, accountId: account.id },
          "Skipping incoming message from system notification bot",
        );
        return;
      }

      // Проверка нативного флага бота в GramJS
      const senderEntity = message.sender;
      if (senderEntity instanceof Api.User && senderEntity.bot) {
        this.log.info(
          { senderId, accountId: account.id },
          "Skipping lead/contact creation: sender is a bot",
        );
        return;
      }

      // Быстрая проверка: если профиль отправителя уже в кэше и это бот — сразу игнорируем
      const cachedProfile = this.profiles.get(account.id, senderId);
      if (
        (cachedProfile && isBotSender({ profile: cachedProfile, channel: "telegram", chatId })) ||
        isBotSender({ channel: "telegram", chatId, senderName: senderId, isBot: senderEntity instanceof Api.User ? senderEntity.bot : undefined })
      ) {
        this.log.info(
          { senderId, username: cachedProfile?.username, accountId: account.id },
          `Skipping lead/contact creation: sender is a bot`,
        );
        return;
      }

      const text = typeof message.message === "string" ? message.message.trim() : "";

      // Защита от зацикливания уведомлений CRM
      if (
        text.startsWith("Новая заявка:") ||
        (text.includes("Этап: Новый лид") && text.includes("Суть обращения:")) ||
        text.includes("Открыть сделку в CRM")
      ) {
        this.log.info(
          { senderId, chatId, accountId: account.id },
          "Skipping incoming message: internal CRM notification loopback detected",
        );
        return;
      }

      // Проверяем контактную карточку Telegram (Api.MessageMediaContact)
      const contactMedia =
        message.contact ||
        (message.media instanceof Api.MessageMediaContact ? message.media : null);
      let contactCardText = "";
      let contactCardPhone: string | undefined = undefined;
      let contactCardName: string | undefined = undefined;
      if (contactMedia) {
        contactCardName = [contactMedia.firstName, contactMedia.lastName]
          .filter(Boolean)
          .join(" ")
          .trim();
        contactCardPhone = contactMedia.phoneNumber?.startsWith("+")
          ? contactMedia.phoneNumber
          : contactMedia.phoneNumber
          ? `+${contactMedia.phoneNumber}`
          : undefined;
        contactCardText = `Контакт: ${contactCardName || "Без имени"}${
          contactCardPhone ? ` (${contactCardPhone})` : ""
        }`;
      }

      // Извлечение метаданных пересылки (Forward)
      let forwardMetadata: Record<string, unknown> | undefined = undefined;
      if (message.fwdFrom) {
        const fwd = message.fwdFrom;
        forwardMetadata = {
          is_forwarded: true,
          forward_from_name: fwd.fromName || (fwd as any).postAuthor || undefined,
          forward_date: fwd.date ? new Date(fwd.date * 1000).toISOString() : undefined,
        };
      }

      const effectiveText = text || contactCardText;
      const combinedMetadata: Record<string, unknown> | undefined =
        forwardMetadata || contactMedia
          ? {
              ...forwardMetadata,
              ...(contactMedia
                ? {
                    is_contact_card: true,
                    contact_phone: contactCardPhone,
                    contact_name: contactCardName,
                  }
                : {}),
            }
          : undefined;

      // Проверяем наличие медиавложения (фотография, документ)
      let mediaAttachment: { url: string; mimeType: string; filename: string } | null = null;
      if (connection && message.media) {
        mediaAttachment = await this.extractAndStoreMedia(
          connection.client,
          message,
          account.tenant_id,
        );
      }

      const externalMessageId = typeof message.id === "number" ? String(message.id) : undefined;
      const messageTimestamp =
        typeof message.date === "number" ? new Date(message.date * 1000) : undefined;

      // M5.3: Зеркалирование нативных исходящих от оператора (fromMe / out)
      const isFromOperator = message.out === true || (myId !== undefined && senderId === myId);
      if (isFromOperator) {
        if (effectiveText.length > 0 || mediaAttachment !== null) {
          const contentText =
            effectiveText || (mediaAttachment?.mimeType.startsWith("image/") ? "Фотография" : "Вложение");
          await runWithTenantContext(account.tenant_id, () =>
            this.crm.processNativeOutbound({
              tenantId: account.tenant_id,
              channel: "telegram",
              channelAccountId: account.id,
              chatId,
              text: contentText,
              senderName: "Менеджер",
              pauseMinutes: 60,
              attachment: mediaAttachment?.url ?? null,
              attachmentType: mediaAttachment?.mimeType ?? null,
              externalMessageId,
              messageTimestamp,
            }),
          ).catch((error) => {
            this.log.error(
              { error, accountId: account.id, chatId },
              "Failed to mirror native outbound message",
            );
          });
        }
        return;
      }

      // Если ни текста, ни медиа — пропускаем
      if (effectiveText.length === 0 && mediaAttachment === null) {
        this.log.info(
          { accountId: account.id },
          "Incoming message without text or media — ignored",
        );
        return;
      }

      // Если получено медиа (фотография или документ)
      if (mediaAttachment !== null) {
        const profile = connection ? await this.fetchProfile(connection, senderId) : null;
        if (
          (profile && isBotSender({ profile, channel: "telegram", chatId })) ||
          isBotSender({ channel: "telegram", chatId, senderName: senderId, isBot: profile?.isBot })
        ) {
          this.log.info(
            { senderId, username: profile?.username, accountId: account.id },
            `Skipping lead/contact creation: sender is a bot`,
          );
          return;
        }

        const senderName = profile?.firstName || senderId;
        const contentText =
          effectiveText || (mediaAttachment.mimeType.startsWith("image/") ? "Фотография" : "Вложение");

        const crmResult = await runWithTenantContext(account.tenant_id, () =>
          this.crm.processIncoming({
            tenantId: account.tenant_id,
            channel: "telegram",
            channelAccountId: account.id,
            chatId,
            text: contentText,
            senderName,
            senderTelegramChatId: senderId,
            senderTelegramUsername: profile?.username,
            senderPhone: contactCardPhone || profile?.phone,
            profile: profile ?? undefined,
            attachment: mediaAttachment.url,
            attachmentType: mediaAttachment.mimeType,
            sourceMetadata: combinedMetadata,
            externalMessageId,
            messageTimestamp,
          }),
        ).catch((error) => {
          this.log.error(
            { error, accountId: account.id, chatId },
            "Failed to process incoming Telegram media message",
          );
          return null;
        });

        if (crmResult?.isPersonal) {
          this.log.info({ senderId }, "Personal Telegram contact media ignored by CRM");
          return;
        }

        if (crmResult?.isBot) {
          this.log.info({ senderId, username: profile?.username }, "Bot Telegram media ignored by CRM");
          return;
        }

        // Фоновая синхронизация предшествующей истории переписки при создании сделки
        if (crmResult?.dealId && crmResult.isNewDeal) {
          void this.syncDialogHistory({
            tenantId: account.tenant_id,
            dealId: crmResult.dealId,
            channelAccountId: account.id,
            peerId: senderId,
            username: profile?.username,
            phone: profile?.phone,
            limit: 50,
          }).catch((err) => {
            this.log.warn({ err, dealId: crmResult.dealId }, "Failed to sync Telegram history for new deal");
          });
        }

        // Если с медиа была текстовая подпись, передаем её в буфер для AI-бота
        if (effectiveText.length > 0) {
          this.buffer.add({
            tenantId: account.tenant_id,
            channelAccountId: account.id,
            chatId,
            peerId: senderId,
            text: effectiveText,
            sourceMetadata: combinedMetadata,
            alreadyPersisted: Boolean(crmResult?.dealId),
            dealId: crmResult?.dealId ?? null,
            contactId: crmResult?.contactId ?? null,
          });
        }
        return;
      }

      // Немедленно сохраняем текстовое входящее в CRM (с external_message_id и SSE-событием),
      // чтобы оператор видел ответ клиента без 15-20с задержки и сообщение не терялось при рестарте.
      // Дебаунс-буфер используется только для группировки реплик перед ответом AI-бота.
      const profile = connection ? await this.fetchProfile(connection, senderId) : null;
      if (
        (profile && isBotSender({ profile, channel: "telegram", chatId })) ||
        isBotSender({
          channel: "telegram",
          chatId,
          senderTelegramUsername: profile?.username,
          senderName: profile?.firstName || senderId,
          isBot: profile?.isBot,
        })
      ) {
        this.log.info(
          { senderId, username: profile?.username, accountId: account.id },
          `Skipping lead/contact creation: sender is a bot (@${(profile?.username || "").replace(/^@/, "")})`,
        );
        return;
      }

      const crmResult = await runWithTenantContext(account.tenant_id, () =>
        this.crm.processIncoming({
          tenantId: account.tenant_id,
          channel: "telegram",
          channelAccountId: account.id,
          chatId,
          text: effectiveText,
          senderName: profile?.firstName || senderId,
          senderTelegramChatId: senderId,
          senderTelegramUsername: profile?.username,
          senderPhone: contactCardPhone || profile?.phone,
          profile: profile ?? undefined,
          sourceMetadata: combinedMetadata,
          externalMessageId,
          messageTimestamp,
        }),
      ).catch((error) => {
        this.log.error(
          { error, accountId: account.id, chatId, externalMessageId },
          "Failed to persist incoming Telegram text message",
        );
        return null;
      });

      if (crmResult?.isPersonal) {
        this.log.info({ senderId }, "Personal Telegram contact message ignored by CRM");
        return;
      }

      if (crmResult?.isBot) {
        this.log.info({ senderId, username: profile?.username }, "Bot Telegram message ignored by CRM");
        return;
      }

      if (crmResult?.dealId && crmResult.isNewDeal) {
        void this.syncDialogHistory({
          tenantId: account.tenant_id,
          dealId: crmResult.dealId,
          channelAccountId: account.id,
          peerId: senderId,
          username: profile?.username,
          phone: profile?.phone,
          limit: 50,
        }).catch((err) => {
          this.log.warn({ err, dealId: crmResult.dealId }, "Failed to sync Telegram history for new deal");
        });
      }

      // Передаём текст в дебаунс-буфер для AI-бота (без повторной записи в deal_messages)
      this.buffer.add({
        tenantId: account.tenant_id,
        channelAccountId: account.id,
        chatId,
        peerId: senderId,
        text: effectiveText,
        sourceMetadata: combinedMetadata,
        alreadyPersisted: Boolean(crmResult?.dealId),
        dealId: crmResult?.dealId ?? null,
        contactId: crmResult?.contactId ?? null,
      });
    } catch (error) {
      this.log.error({ error, accountId: account.id }, "Failed to handle incoming message");
    }
  }

  /**
   * Обрабатывает пачку по истечении дебаунса: сохраняет входящее сообщение в CRM,
   * спрашивает агента, сохраняет ответ и отправляет его.
   */
  private async handleBatch(batch: BufferedIncoming): Promise<void> {
    const connection = this.connections.get(batch.channelAccountId);

    if (connection === undefined) {
      this.log.warn(
        { channelAccountId: batch.channelAccountId },
        "Batch ready but the account is no longer connected",
      );
      return;
    }

    // 1. Профиль собеседника — до записи в CRM: контакт создаётся один раз, и
    // заполнить имя потом будет нечем. Отказ не мешает сохранить переписку.
    const profile = await this.fetchProfile(connection, batch.peerId);

    const systemBotId = process.env.TELEGRAM_AUTH_BOT_TOKEN?.split(":")[0]?.trim();

    // Защита от ботов: если собеседник — бот, прерываем обработку до создания контактов/сделок
    if (
      (systemBotId && (batch.peerId === systemBotId || batch.chatId === systemBotId)) ||
      isBotSender({
        profile,
        channel: "telegram",
        chatId: batch.chatId,
        senderTelegramUsername: profile?.username,
        senderName: profile?.firstName || batch.peerId,
        isBot: profile?.isBot ?? (batch.peerId === systemBotId ? true : undefined),
      })
    ) {
      this.log.info(
        { peerId: batch.peerId, username: profile?.username, channelAccountId: batch.channelAccountId },
        `Skipping lead/contact creation: sender is a bot (@${(profile?.username || "").replace(/^@/, "")})`,
      );
      return;
    }

    // 2. Сохраняем входящее сообщение в CRM, если оно ещё не было сохранено мгновенно в onIncoming.
    let dealId: string | null = batch.dealId ?? null;
    let contactId: string | null = batch.contactId ?? null;

    if (!batch.alreadyPersisted || !dealId) {
      try {
        const crmResult = await runWithTenantContext(batch.tenantId, () =>
          this.crm.processIncoming({
            tenantId: batch.tenantId,
            channel: "telegram",
            channelAccountId: batch.channelAccountId,
            chatId: batch.chatId,
            text: batch.text,
            senderName: profile?.firstName || batch.peerId,
            senderTelegramChatId: batch.peerId,
            senderTelegramUsername: profile?.username,
            senderPhone: profile?.phone,
            profile: profile ?? undefined,
            sourceMetadata: batch.sourceMetadata,
          }),
        );

        if (crmResult.isPersonal) {
          this.log.info({ peerId: batch.peerId }, "Personal Telegram contact message ignored by CRM");
          return;
        }

        if (crmResult.isBot) {
          this.log.info({ peerId: batch.peerId, username: profile?.username }, "Bot Telegram message ignored by CRM");
          return;
        }

        dealId = crmResult.dealId;
        contactId = crmResult.contactId;

        // Фоновая синхронизация предшествующей истории переписки при создании сделки
        if (crmResult.dealId && crmResult.isNewDeal) {
          void this.syncDialogHistory({
            tenantId: batch.tenantId,
            dealId: crmResult.dealId,
            channelAccountId: batch.channelAccountId,
            peerId: batch.peerId,
            username: profile?.username,
            phone: profile?.phone,
            limit: 50,
          }).catch((err) => {
            this.log.warn({ err, dealId: crmResult.dealId }, "Failed to sync Telegram history for new deal");
          });
        }
      } catch (error) {
        this.log.error(
          { error, chatId: batch.chatId, channelAccountId: batch.channelAccountId },
          "Failed to process CRM pipeline for incoming batch",
        );
      }
    }

    // 3. Проверяем AI Handoff (пауза бота при недавнем ответе оператора или выключенном AI).
    const isPaused = await runWithTenantContext(batch.tenantId, async () => {
      if (dealId !== null) {
        const row = await queryOne<{ id: string }>(
          `SELECT id FROM deals
           WHERE tenant_id = $1 AND id = $2 AND ai_paused_until > now()
           LIMIT 1`,
          [batch.tenantId, dealId],
        );
        if (row !== null) return true;
      }
      if (contactId !== null) {
        const contactDeal = await queryOne<{ id: string }>(
          `SELECT id FROM deals
           WHERE tenant_id = $1 AND contact_id = $2 AND deleted_at IS NULL AND ai_paused_until > now()
           LIMIT 1`,
          [batch.tenantId, contactId],
        );
        if (contactDeal !== null) return true;
      }
      return false;
    }).catch(() => false);

    if (isPaused) {
      this.log.info(
        { dealId, contactId, channelAccountId: batch.channelAccountId },
        "AI bot paused due to active operator handoff or disabled AI",
      );
      return;
    }

    // 4. Спрашиваем агента (в контексте арендатора, как раньше).
    const outcome = await runWithTenantContext(batch.tenantId, () =>
      this.pipeline.prepareReply({
        tenantId: batch.tenantId,
        channelAccountId: batch.channelAccountId,
        chatId: batch.chatId,
        text: batch.text,
        channelType: "Telegram",
        dealId: dealId ?? undefined,
      }),
    );

    // 4. Сохраняем ответ агента в CRM и отправляем в Telegram.
    if (outcome.kind === "replied" && dealId !== null) {
      try {
        await runWithTenantContext(batch.tenantId, () =>
          this.crm.saveAgentReply({
            tenantId: batch.tenantId,
            dealId,
            reply: outcome.reply,
            channel: "telegram",
            channelAccountId: batch.channelAccountId,
          }),
        );
      } catch (error) {
        this.log.error(
          { error, dealId, channelAccountId: batch.channelAccountId },
          "Failed to save agent reply to CRM",
        );
      }

      await this.sendReply({
        client: connection.client,
        peerId: batch.peerId,
        messages: outcome.reply.messages,
      });

      this.log.info(
        {
          chatId: batch.chatId,
          channelAccountId: batch.channelAccountId,
          messageCount: batch.messageCount,
          sent: outcome.reply.messages.length,
          chargedKopecks: outcome.chargedKopecks,
          model: outcome.model,
        },
        "Agent replied to the incoming batch",
      );
      return;
    }

    if (outcome.kind === "no_agent") {
      this.log.info(
        {
          chatId: batch.chatId,
          channelAccountId: batch.channelAccountId,
          messageCount: batch.messageCount,
        },
        "AI auto-reply skipped: channel not bound to agent (skipped_bot_disabled_for_channel)",
      );
      return;
    }

    // Агент не ответил — только логируем.
    this.log.info(
      {
        reason: outcome.kind,
        chatId: batch.chatId,
        channelAccountId: batch.channelAccountId,
        messageCount: batch.messageCount,
      },
      "Agent did not reply to the incoming batch",
    );
  }

  // -------------------------------------------------------------------------
  // Профиль собеседника
  // -------------------------------------------------------------------------

  /**
   * Имя, username и номер собеседника.
   *
   * Нужны при автосоздании контакта: без них в CRM попадал числовой id Telegram
   * вместо имени, а в `socials` — нерабочая ссылка `t.me/{chatId}`.
   *
   * Отказ проглатывается и кэшируется как «профиля нет»: сохранить переписку
   * важнее, чем заполнить имя, а повторять неудачный запрос на каждое сообщение
   * значит не иметь кэша вовсе. Приватность Telegram — обычная причина отказа, а
   * не сбой.
   *
   * `getEntity`, а не `GetFullUser`: полный профиль здесь не нужен (о себе
   * клиент ничего не писал), а `getEntity` использует внутренний кэш GramJS и
   * обходится без сетевого вызова, когда peer уже известен по этому же
   * сообщению.
   */
  private async fetchProfile(
    connection: ActiveConnection,
    peerId: string,
  ): Promise<ChannelProfile | null> {
    const cached = this.profiles.get(connection.accountId, peerId);
    if (cached !== undefined) return cached;

    let profile: ChannelProfile | null = null;

    try {
      const entity = await connection.client.getEntity(peerId);

      if (entity instanceof Api.User) {
        profile = {
          firstName: entity.firstName ?? undefined,
          lastName: entity.lastName ?? undefined,
          username: entity.username ?? undefined,
          // Номер приходит только если открыт настройками приватности или
          // собеседник в контактах аккаунта.
          phone: entity.phone ?? undefined,
          isBot: Boolean(entity.bot),
        };
      }
    } catch (error) {
      this.log.warn(
        { error, peerId, accountId: connection.accountId },
        "Failed to fetch Telegram profile — contact will be created without a name",
      );
    }

    this.profiles.set(connection.accountId, peerId, profile);
    return profile;
  }

  // -------------------------------------------------------------------------
  // Исходящие
  // -------------------------------------------------------------------------

  /**
   * Отправка ответа менеджера из карточки сделки.
   *
   * Публичный вход для реестра исходящих: соединение выбирается по аккаунту, с
   * которого идёт переписка, а не создаётся заново — авторизация лежит в сессии
   * подключённого аккаунта, и второе соединение по той же сессии Telegram
   * воспринимает как новый вход.
   *
   * Без имитации печати, в отличие от ответа агента: менеджер печатал сам, и
   * пауза перед доставкой означала бы, что клиент ждёт дольше без причины.
   */
  async sendOutbound(message: {
    channelAccountId: string;
    recipient: string;
    text: string;
    username?: string;
    phone?: string;
    attachment?: string;
    attachmentType?: string;
  }): Promise<{ ok: true; externalMessageId?: string } | { ok: false; reason: string }> {
    const connection = this.connections.get(message.channelAccountId);

    if (connection === undefined) {
      return { ok: false, reason: "Аккаунт Telegram не подключён к транспорту" };
    }

    const extractSentId = (sent: unknown): string | undefined => {
      if (sent && typeof sent === "object" && "id" in sent) {
        const rawId = (sent as { id?: number | bigint | string }).id;
        if (typeof rawId === "number" || typeof rawId === "bigint") {
          return String(rawId);
        }
        if (typeof rawId === "string" && rawId.trim().length > 0) {
          return rawId.trim();
        }
      }
      return undefined;
    };

    const sendToTarget = async (
      target: Parameters<TelegramClient["sendMessage"]>[0],
    ): Promise<string | undefined> => {
      const resolvedTarget: Parameters<TelegramClient["sendMessage"]>[0] =
        typeof target === "string" && /^-?\d+$/.test(target.trim())
          ? bigInt(target.trim())
          : target;

      if (message.attachment) {
        const media = await resolveOutboundMedia(
          message.attachment,
          connection.tenantId,
          message.attachmentType,
        );
        if (media) {
          const customFile = new CustomFile(
            media.filename,
            media.buffer.length,
            "",
            media.buffer,
          );
          const caption = isMeaningfulCaption(message.text, media.filename)
            ? message.text
            : undefined;

          const isVoice = media.category === "voice";
          const isVideo = media.category === "video";
          const isDoc = media.category === "document";

          const sent = await connection.client.sendFile(resolvedTarget, {
            file: customFile,
            caption,
            forceDocument: isDoc,
            voiceNote: isVoice,
            supportsStreaming: isVideo,
            workers: 1,
          });
          return extractSentId(sent);
        }
      }

      const sent = await connection.client.sendMessage(resolvedTarget, { message: message.text });
      return extractSentId(sent);
    };

    const { isPhoneTarget, phoneToResolve } = classifyTelegramRecipient(
      message.recipient,
      message.phone,
    );

    // Если получатель — номер телефона, в MTProto прямая отправка невозможна:
    // GramJS требует entity с access_hash, поэтому сначала резолвим через ImportContacts
    if (isPhoneTarget && phoneToResolve) {
      try {
        const phoneResolve = await this.resolveUserByPhone(connection.tenantId, phoneToResolve, {
          deleteContactAfter: false,
        });

        if (phoneResolve.exists && phoneResolve.userId) {
          const resolvedUserId = phoneResolve.userId;
          const resolvedUsername = phoneResolve.username ?? null;
          const sentId = await sendToTarget(resolvedUserId);

          // Связываем найденный Telegram ID и username с контактом в БД
          void runWithPlatformScope(async () => {
            const digits = phoneToResolve.replace(/\D/g, "");
            await query(
              `UPDATE contacts
               SET telegram_chat_id = COALESCE(telegram_chat_id, $1::bigint),
                   telegram_username = COALESCE(telegram_username, $2)
               WHERE tenant_id = $3
                 AND (regexp_replace(phone, '\\D', '', 'g') = $4 OR phone = $5)`,
              [resolvedUserId, resolvedUsername, connection.tenantId, digits, phoneToResolve],
            );
          }).catch(() => {});

          return { ok: true, ...(sentId ? { externalMessageId: sentId } : {}) };
        } else {
          return {
            ok: false,
            reason: `Пользователь с номером ${phoneToResolve} не найден в Telegram (не зарегистрирован или скрыл номер в настройках приватности).`,
          };
        }
      } catch (phoneErr) {
        this.log.error({ phoneErr, phoneToResolve }, "Failed to resolve phone before outbound send");
      }
    }

    try {
      const sentId = await sendToTarget(message.recipient);
      return { ok: true, ...(sentId ? { externalMessageId: sentId } : {}) };
    } catch (error) {
      const errStr = error instanceof Error ? error.message : String(error);

      // Если в кэше сессии GramJS нет access_hash для этого peerId (например, после рестарта бэкенда)
      if (
        errStr.includes("Could not find the input entity") ||
        errStr.includes("Cannot cast") ||
        errStr.includes("PeerUser") ||
        errStr.includes("Cannot find any entity")
      ) {
        this.log.info(
          { recipient: message.recipient, username: message.username, phone: message.phone },
          "Telegram entity not found in cache, attempting resolution",
        );

        // 1. Попытка резолва по username (@genadich_agency)
        if (message.username) {
          try {
            const uname = message.username.replace(/^@/, "");
            const entity = await connection.client.getEntity(uname);
            if (entity) {
              const sentId = await sendToTarget(entity);
              return { ok: true, ...(sentId ? { externalMessageId: sentId } : {}) };
            }
          } catch (unameErr) {
            this.log.warn({ unameErr, username: message.username }, "Failed to resolve peer by username");
          }
        }

        // 2. Прогрев кэша сущностей через getDialogs (загружает активные чаты с их access_hash)
        try {
          await connection.client.getDialogs({ limit: 100 });
          const sentId = await sendToTarget(message.recipient);
          return { ok: true, ...(sentId ? { externalMessageId: sentId } : {}) };
        } catch (dialogsErr) {
          this.log.warn({ dialogsErr }, "Failed to resolve peer via getDialogs");
        }

        // 3. Попытка резолва по номеру телефона, если номер известен
        if (phoneToResolve) {
          try {
            const phoneResolve = await this.resolveUserByPhone(connection.tenantId, phoneToResolve, {
              deleteContactAfter: false,
            });
            if (phoneResolve.exists && phoneResolve.userId) {
              const sentId = await sendToTarget(phoneResolve.userId);
              return { ok: true, ...(sentId ? { externalMessageId: sentId } : {}) };
            } else {
              return {
                ok: false,
                reason: `Пользователь с номером ${phoneToResolve} не найден в Telegram (не зарегистрирован или скрыл номер в настройках приватности).`,
              };
            }
          } catch (phoneErr) {
            this.log.warn({ phoneErr }, "Failed to resolve peer by phone");
          }
        }

        if (message.username) {
          return { ok: false, reason: `Пользователь @${message.username.replace(/^@/, "")} не найден в Telegram` };
        }
      }

      this.log.error(
        { error, channelAccountId: message.channelAccountId },
        "Failed to send manager reply to Telegram",
      );

      let reason = error instanceof Error ? error.message : "Неизвестная ошибка Telegram";
      if (errStr.includes("USER_IS_BLOCKED")) {
        reason = "Пользователь заблокировал сообщения от вашего аккаунта";
      } else if (errStr.includes("FLOOD_WAIT")) {
        reason = "Telegram временно ограничил отправку сообщений (FLOOD_WAIT). Попробуйте позже.";
      } else if (errStr.includes("PEER_FLOOD")) {
        reason = "Telegram ограничил отправку незнакомым пользователям (PEER_FLOOD).";
      } else if (errStr.includes("Cannot find any entity") || errStr.includes("Could not find the input entity")) {
        reason = "Пользователь не найден в Telegram (не зарегистрирован или скрыл аккаунт в настройках приватности)";
      }

      return { ok: false, reason: `Telegram отклонил отправку: ${reason}` };
    }
  }

  /**
   * Публикация Stories (истории) в аккаунт Telegram через GramJS MTProto.
   */
  async sendStory(payload: StoryPublishPayload): Promise<StoryPublishResult> {
    let connection: ActiveConnection | undefined;

    if (payload.channelAccountId) {
      connection = this.connections.get(payload.channelAccountId);
    }

    if (!connection) {
      for (const conn of this.connections.values()) {
        if (conn.tenantId === payload.tenantId) {
          connection = conn;
          break;
        }
      }
    }

    if (!connection) {
      return {
        ok: false,
        reason: "Нет активного подключения Telegram MTProto для отправки сторис",
      };
    }

    try {
      // Pre-check квоты и возможности публикации сторис для текущего аккаунта
      try {
        const canSend = await connection.client.invoke(
          new Api.stories.CanSendStory({ peer: new Api.InputPeerSelf() }),
        );
        if (!canSend) {
          return {
            ok: false,
            reason: "Telegram ограничил публикацию сторис для этого аккаунта (лимит квоты или требуется Premium)",
          };
        }
      } catch (checkErr) {
        this.log.warn(
          { checkErr, accountId: connection.accountId },
          "stories.canSendStory check failed, proceeding with sendStory",
        );
      }

      const effectiveMediaUrl = payload.burnedMediaUrl || payload.mediaUrl;
      let toUpload: CustomFile;

      if (effectiveMediaUrl.startsWith("/uploads/") || effectiveMediaUrl.startsWith("uploads/")) {
        const resolved = await resolveOutboundMedia(
          effectiveMediaUrl,
          payload.tenantId,
          payload.mediaType,
        );
        if (!resolved) {
          return { ok: false, reason: `Не удалось прочитать медиафайл ${effectiveMediaUrl}` };
        }
        toUpload = new CustomFile(resolved.filename, resolved.buffer.length, "", resolved.buffer);
      } else if (effectiveMediaUrl.startsWith("http://") || effectiveMediaUrl.startsWith("https://")) {
        const res = await fetch(effectiveMediaUrl, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) {
          return { ok: false, reason: `Не удалось скачать медиафайл по URL: HTTP ${res.status}` };
        }
        if (Number(res.headers.get("content-length") ?? 0) > 50 * 1024 * 1024) {
          return { ok: false, reason: "Медиафайл по URL слишком большой (лимит 50 МБ)" };
        }
        const arrayBuf = await res.arrayBuffer();
        const buf = Buffer.from(arrayBuf);
        const urlPath = new URL(effectiveMediaUrl).pathname;
        const filename = path.basename(urlPath) || (payload.mediaType === "video" ? "story.mp4" : "story.jpg");
        toUpload = new CustomFile(filename, buf.length, "", buf);
      } else {
        if (!fs.existsSync(effectiveMediaUrl)) {
          return { ok: false, reason: `Локальный файл ${effectiveMediaUrl} не найден` };
        }
        const stat = await fs.promises.stat(effectiveMediaUrl);
        const filename = path.basename(effectiveMediaUrl);
        toUpload = new CustomFile(filename, stat.size, effectiveMediaUrl);
      }

      const inputFile = await connection.client.uploadFile({
        file: toUpload,
        workers: 1,
      });

      let media: Api.TypeInputMedia;
      if (payload.mediaType === "video") {
        media = new Api.InputMediaUploadedDocument({
          file: inputFile,
          mimeType: "video/mp4",
          attributes: [
            new Api.DocumentAttributeVideo({
              supportsStreaming: true,
              duration: 15,
              w: 720,
              h: 1280,
            }),
          ],
        });
      } else {
        media = new Api.InputMediaUploadedPhoto({
          file: inputFile,
        });
      }

      const styling = payload.styling;
      const toCoords = (coords?: { x: number; y: number; w: number; h: number; rotation?: number }, defaultY = 75) =>
        new Api.MediaAreaCoordinates({
          x: coords?.x ?? 50,
          y: coords?.y ?? defaultY,
          w: coords?.w ?? 80,
          h: coords?.h ?? 10,
          rotation: coords?.rotation ?? 0,
        });

      const buildArea = (area: StoryMediaArea): Api.TypeMediaArea | null => {
        if (area.type === "url") {
          return new Api.MediaAreaUrl({
            coordinates: toCoords(area.coordinates, 75),
            url: area.url,
          });
        }
        if (area.type === "suggested_reaction") {
          return new Api.MediaAreaSuggestedReaction({
            coordinates: toCoords(area.coordinates, 62),
            reaction: new Api.ReactionEmoji({ emoticon: area.emoji }),
            dark: area.dark,
            flipped: area.flipped,
          });
        }
        if (area.type === "geo_point") {
          return new Api.MediaAreaGeoPoint({
            coordinates: toCoords(area.coordinates, 25),
            geo: new Api.GeoPoint({ lat: area.lat, long: area.long, accessHash: bigInt(0) }),
          });
        }
        if (area.type === "venue") {
          return new Api.MediaAreaVenue({
            coordinates: toCoords(area.coordinates, 25),
            geo: new Api.GeoPoint({ lat: area.lat, long: area.long, accessHash: bigInt(0) }),
            title: area.title,
            address: area.address,
            provider: "custom",
            venueId: `${area.lat},${area.long}`,
            venueType: "place",
          });
        }
        if (area.type === "weather") {
          return new Api.MediaAreaWeather({
            coordinates: toCoords(area.coordinates, 15),
            emoji: area.emoji,
            temperatureC: area.temperatureC,
            color: area.color ?? 0x4a38f5,
          });
        }
        if (area.type === "channel_post" && area.channelPeer && area.msgId > 0) {
          return new Api.MediaAreaChannelPost({
            coordinates: toCoords(area.coordinates, 50),
            channelId: bigInt(area.channelPeer.replace(/\D/g, "") || "0"),
            msgId: area.msgId,
          });
        }
        return null;
      };

      const mediaAreas: Api.TypeMediaArea[] = [];
      if (Array.isArray(styling?.mediaAreas)) {
        let urlCount = 0;
        for (const area of styling.mediaAreas) {
          if (area.type === "url") {
            if (urlCount >= 3) continue;
            urlCount += 1;
          }
          const built = buildArea(area);
          if (built) mediaAreas.push(built);
        }
      }
      if (payload.linkUrl && !styling?.mediaAreas?.some((a) => a.type === "url" && a.url === payload.linkUrl)) {
        mediaAreas.push(
          new Api.MediaAreaUrl({
            coordinates: toCoords(undefined, 75),
            url: payload.linkUrl,
          }),
        );
      }

      const entities: Api.TypeMessageEntity[] = [];
      if (Array.isArray(styling?.captionEntities)) {
        for (const ent of styling.captionEntities) {
          if (ent.type === "bold") {
            entities.push(new Api.MessageEntityBold({ offset: ent.offset, length: ent.length }));
          } else if (ent.type === "italic") {
            entities.push(new Api.MessageEntityItalic({ offset: ent.offset, length: ent.length }));
          } else if (ent.type === "code") {
            entities.push(new Api.MessageEntityCode({ offset: ent.offset, length: ent.length }));
          } else if (ent.type === "mention") {
            entities.push(new Api.MessageEntityMention({ offset: ent.offset, length: ent.length }));
          } else if (ent.type === "hashtag") {
            entities.push(new Api.MessageEntityHashtag({ offset: ent.offset, length: ent.length }));
          } else if (ent.type === "url" && ent.url) {
            entities.push(
              new Api.MessageEntityTextUrl({
                offset: ent.offset,
                length: ent.length,
                url: ent.url,
              }),
            );
          }
        }
      }

      const privacyRules: Api.TypeInputPrivacyRule[] = (() => {
        switch (styling?.privacy) {
          case "contacts":
            return [new Api.InputPrivacyValueAllowContacts()];
          case "close_friends":
            return [new Api.InputPrivacyValueAllowCloseFriends()];
          default:
            return [new Api.InputPrivacyValueAllowAll()];
        }
      })();

      const allowedPeriods = new Set([21600, 43200, 86400, 172800]);
      const period =
        styling?.ttlSeconds && allowedPeriods.has(styling.ttlSeconds)
          ? styling.ttlSeconds
          : 86400;

      const updates = await connection.client.invoke(
        new Api.stories.SendStory({
          peer: new Api.InputPeerSelf(),
          media,
          caption: payload.caption || undefined,
          entities: entities.length > 0 ? entities : undefined,
          mediaAreas: mediaAreas.length > 0 ? mediaAreas : undefined,
          privacyRules,
          pinned: Boolean(styling?.pinned),
          noforwards: Boolean(styling?.noforwards),
          period,
        }),
      );

      let storyId: string | undefined;
      if ("updates" in updates && Array.isArray(updates.updates)) {
        for (const u of updates.updates) {
          if ("story" in u && u.story && typeof u.story === "object" && "id" in u.story) {
            storyId = String((u.story as { id: number }).id);
            break;
          }
        }
      }

      this.log.info(
        { tenantId: payload.tenantId, channelAccountId: connection.accountId, storyId, period },
        "Story successfully published to Telegram",
      );

      return { ok: true, externalId: storyId, externalMeta: { peer: "self" } };
    } catch (error) {
      this.log.error(
        { error, tenantId: payload.tenantId, channelAccountId: payload.channelAccountId },
        "Failed to send Telegram Story",
      );
      const reason = error instanceof Error ? error.message : "Неизвестная ошибка Telegram MTProto";
      return { ok: false, reason: `Telegram отклонил публикацию сторис: ${reason}` };
    }
  }

  /**
   * Удаление опубликованной сторис Telegram MTProto до истечения TTL.
   */
  async deleteStory(payload: StoryDeletePayload): Promise<StoryDeleteResult> {
    let connection: ActiveConnection | undefined;
    if (payload.channelAccountId) {
      connection = this.connections.get(payload.channelAccountId);
    }
    if (!connection) {
      for (const conn of this.connections.values()) {
        if (conn.tenantId === payload.tenantId) {
          connection = conn;
          break;
        }
      }
    }
    if (!connection) {
      return { ok: false, reason: "Нет активного подключения Telegram MTProto для удаления сторис" };
    }

    const numericId = Number(payload.externalStoryId);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return { ok: false, reason: `Некорректный ID сторис Telegram: ${payload.externalStoryId}` };
    }

    try {
      await connection.client.invoke(
        new Api.stories.DeleteStories({
          peer: new Api.InputPeerSelf(),
          id: [numericId],
        }),
      );
      this.log.info(
        { tenantId: payload.tenantId, channelAccountId: connection.accountId, storyId: numericId },
        "Story deleted from Telegram",
      );
      return { ok: true };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Неизвестная ошибка Telegram MTProto";
      return { ok: false, reason: `Telegram не удалил сторис: ${reason}` };
    }
  }

  /**
   * Поиск пользователя в Telegram по номеру телефона (ImportContacts).
   * Используется для автоматического кросс-канального обогащения контакта.
   */
  async resolveUserByPhone(
    tenantId: string,
    phoneRaw: string,
    options?: { deleteContactAfter?: boolean; firstName?: string; lastName?: string },
  ): Promise<TelegramPhoneResolveResult> {
    const digits = phoneRaw.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) return { exists: false, error: "bad_phone" };
    const phone = `+${digits}`;

    let conn = Array.from(this.connections.values()).find((c) => c.tenantId === tenantId);
    if (!conn) {
      conn = this.connections.values().next().value;
    }
    if (!conn) {
      return { exists: false, error: "no_active_telegram_session" };
    }

    try {
      const imported = (await conn.client.invoke(
        new Api.contacts.ImportContacts({
          contacts: [
            new Api.InputPhoneContact({
              clientId: bigInt(Date.now()),
              phone,
              firstName: options?.firstName || "",
              lastName: options?.lastName || "",
            }),
          ],
        }),
      )) as { users?: Api.User[]; imported?: Array<{ userId?: unknown }> };

      const users: Api.User[] = Array.isArray(imported?.users) ? imported.users : [];
      let user = users.find((u) => u instanceof Api.User && !u.bot);

      if (!user && Array.isArray(imported?.imported) && imported.imported.length > 0) {
        const uid = imported.imported[0]?.userId;
        if (uid != null) {
          try {
            const entity = await conn.client.getEntity(String(uid));
            if (entity instanceof Api.User && !entity.bot) user = entity;
          } catch {
            // ignore
          }
        }
      }

      if (!user || user.bot) {
        return { exists: false };
      }

      let username: string | undefined = user.username ? String(user.username).trim().replace(/^@/, "") : undefined;
      if (!username) {
        try {
          const fresh = await conn.client.getEntity(user);
          if (fresh instanceof Api.User && fresh.username) {
            username = String(fresh.username).trim().replace(/^@/, "");
            user = fresh;
          }
        } catch {
          // ignore
        }
      }

      if (options?.deleteContactAfter ?? true) {
        try {
          const input = await conn.client.getInputEntity(user);
          await conn.client.invoke(new Api.contacts.DeleteContacts({ id: [input] }));
        } catch {
          // ignore
        }
      }

      // После удаления временного контакта из адресной книги запрашиваем реальный публичный профиль пользователя
      try {
        const fresh = await conn.client.getEntity(user.id ? user.id.toString() : user);
        if (fresh instanceof Api.User && !fresh.bot) {
          user = fresh;
          if (fresh.username) {
            username = String(fresh.username).trim().replace(/^@/, "");
          }
        }
      } catch {
        if (username) {
          try {
            const freshByUsername = await conn.client.getEntity(username);
            if (freshByUsername instanceof Api.User && !freshByUsername.bot) {
              user = freshByUsername;
            }
          } catch {
            // ignore
          }
        }
      }

      const isLeadPlaceholder =
        (user.firstName === "Lead" && user.lastName === "Contact") ||
        (user.firstName === "Клиент" && !user.lastName) ||
        (user.firstName === "Lead" && !user.lastName);

      return {
        exists: true,
        userId: user.id ? user.id.toString() : undefined,
        username: username || undefined,
        firstName: !isLeadPlaceholder && user.firstName ? String(user.firstName).trim() : undefined,
        lastName: !isLeadPlaceholder && user.lastName ? String(user.lastName).trim() : undefined,
      };
    } catch (err) {
      this.log.warn({ err, phone }, "Telegram resolveUserByPhone failed");
      return { exists: false, error: String(err) };
    }
  }

  /**
   * Синхронизация предшествующих сообщений и медиа из диалога Telegram в сделку CRM.
   */
  async syncDialogHistory(params: TelegramHistorySyncParams): Promise<number> {
    const connection = this.connections.get(params.channelAccountId);
    if (!connection) {
      this.log.warn(
        { channelAccountId: params.channelAccountId },
        "Cannot sync Telegram history: account not connected",
      );
      return 0;
    }

    try {
      // GramJS требует наличия access_hash для личных диалогов в кэше сессии.
      // Пытаемся получить сообщения по peerId / username, прогревая кэш диалогов при необходимости.
      let messages: Api.Message[] = [];
      try {
        const res = await connection.client.getMessages(params.peerId, {
          limit: params.limit ?? 50,
        });
        messages = [...res];
      } catch (err) {
        this.log.info(
          { err, peerId: params.peerId, username: params.username },
          "Telegram entity not found in cache, warming dialogs for sync",
        );
        if (params.username) {
          try {
            const res = await connection.client.getMessages(params.username.replace(/^@/, ""), {
              limit: params.limit ?? 50,
            });
            messages = [...res];
          } catch {
            // fallback
          }
        }
        if (messages.length === 0) {
          try {
            await connection.client.getDialogs({ limit: 100 });
            const res = await connection.client.getMessages(params.peerId, {
              limit: params.limit ?? 50,
            });
            messages = [...res];
          } catch {
            if (params.username) {
              const res = await connection.client.getMessages(params.username.replace(/^@/, ""), {
                limit: params.limit ?? 50,
              });
              messages = [...res];
            }
          }
        }
      }

      if (!messages || messages.length === 0) return 0;

      let importedCount = 0;
      const list = [...messages].reverse();

      if (list.length === 0) return 0;

      const targetDealId = params.dealId ?? (await params.resolveDealId?.());
      if (!targetDealId) return 0;

      await runWithTenantContext(params.tenantId, async () => {
        for (const msg of list) {
          if (typeof msg.id !== "number") continue;
          const text = typeof msg.message === "string" ? msg.message.trim() : "";
          const isOutbound = msg.out === true;
          const date = new Date(msg.date * 1000);

          let mediaAttachment: { url: string; mimeType: string; filename: string } | null = null;
          if (msg.media) {
            mediaAttachment = await this.extractAndStoreMedia(
              connection.client,
              msg,
              params.tenantId,
            );
          }

          if (text.length === 0 && !mediaAttachment) continue;

          const contentText =
            text || (mediaAttachment?.mimeType.startsWith("image/") ? "Фотография" : "Вложение");

          const source = isOutbound ? "manager" : "client";
          const direction = isOutbound ? "outbound" : "inbound";
          const externalMsgId = String(msg.id);

          // Проверяем наличие сообщения в сделке (дедупликация; failed-строки не блокируют реальное сообщение)
          const existing = await queryOne<{ id: string }>(
            `SELECT id FROM deal_messages
             WHERE tenant_id = $1 AND deal_id = $2
               AND channel = 'telegram'
               AND delivery_status <> 'failed'
               AND (
                 ($3::text IS NOT NULL AND metadata->>'external_message_id' = $3)
                 OR ($4::text IS NOT NULL AND attachment IS NOT NULL AND attachment = $4)
                 OR (
                   content = $5 AND direction = $6
                   AND (
                     (created_at >= $7::timestamptz - interval '12 hours' AND created_at <= $7::timestamptz + interval '12 hours')
                     OR created_at >= now() - interval '24 hours'
                   )
                 )
               )
             LIMIT 1`,
            [
              params.tenantId,
              targetDealId,
              externalMsgId,
              mediaAttachment?.url ?? null,
              contentText,
              direction,
              date.toISOString(),
            ],
          );

          if (!existing) {
            const [inserted] = await query<{ id: string }>(
              `INSERT INTO deal_messages
                 (tenant_id, deal_id, channel_account_id, source, direction, sender_name, content, channel, attachment, attachment_type, delivery_status, metadata, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, 'telegram', $8, $9, $10, $11::jsonb, $12)
               RETURNING id`,
              [
                params.tenantId,
                targetDealId,
                params.channelAccountId,
                source,
                direction,
                isOutbound ? "Менеджер" : (params.senderName || params.peerId),
                contentText,
                mediaAttachment?.url ?? null,
                mediaAttachment?.mimeType ?? null,
                isOutbound ? "sent" : "neutral",
                JSON.stringify({ external_message_id: externalMsgId }),
                date.toISOString(),
              ],
            );
            importedCount++;

            if (inserted) {
              if (!isOutbound && contentText) {
                messageTranslationService.autoTranslateIfForeign({
                  tenantId: params.tenantId,
                  messageId: inserted.id,
                  content: contentText,
                });
              }

              chatEventBus.emitChatEvent({
                type: "message_created",
                tenantId: params.tenantId,
                dealId: targetDealId,
                data: {
                  id: inserted.id,
                  tenantId: params.tenantId,
                  dealId: targetDealId,
                  channelAccountId: params.channelAccountId,
                  source: isOutbound ? "manager" : "client",
                  direction: isOutbound ? "outbound" : "inbound",
                  senderName: isOutbound ? "Менеджер" : (params.senderName || params.peerId),
                  content: contentText,
                  channel: "telegram",
                  deliveryStatus: isOutbound ? "sent" : "neutral",
                  attachment: mediaAttachment?.url ?? null,
                  attachmentType: mediaAttachment?.mimeType ?? null,
                  createdAt: date.toISOString(),
                },
                timestamp: new Date().toISOString(),
              });
            }
          }
        }
      });

      this.log.info(
        { dealId: targetDealId, peerId: params.peerId, count: importedCount },
        "Synced Telegram dialog history to CRM",
      );
      return importedCount;
    } catch (error) {
      this.log.error(
        { err: error, dealId: params.dealId, peerId: params.peerId },
        "Failed to sync Telegram dialog history",
      );
      return 0;
    }
  }

  /**
   * Отправляет набор сообщений с имитацией печати.
   *
   * Порядок по заданию: «печатает» → первое сообщение → пауза 2.5–4.5 с со
   * статусом «печатает» → следующее. Статус ставится перед каждым сообщением, а
   * не один раз: Telegram гасит его через ~5 секунд, и при паузе до 4.5 с он
   * успевал бы исчезнуть.
   *
   * Ошибка отправки одного сообщения прерывает остаток: если Telegram отклонил
   * первую реплику (блокировка, flood wait), остальные тем более не уйдут, а
   * попытка их отправить продлила бы ограничение.
   */
  private async sendReply(input: {
    client: TelegramClient;
    peerId: string;
    messages: readonly string[];
  }): Promise<void> {
    for (const [index, text] of input.messages.entries()) {
      try {
        if (index > 0) {
          await this.setTyping(input.client, input.peerId);
          await this.sleep(nextTypingPauseMs());
        } else {
          await this.setTyping(input.client, input.peerId);
          // Короткая пауза перед первым сообщением: мгновенный ответ через 15
          // секунд тишины выглядит как автоответчик, а не как человек, который
          // прочитал и печатает.
          await this.sleep(1200);
        }

        await input.client.sendMessage(input.peerId, { message: text });
      } catch (error) {
        this.log.error(
          { error, peerId: input.peerId, index },
          "Failed to send agent reply message",
        );
        return;
      }
    }
  }

  /**
   * Статус «печатает».
   *
   * Отказ проглатывается: индикатор — украшение, и его недоступность не должна
   * мешать отправке самого ответа.
   */
  private async setTyping(client: TelegramClient, peerId: string): Promise<void> {
    try {
      await client.invoke(
        new Api.messages.SetTyping({
          peer: peerId,
          action: new Api.SendMessageTypingAction(),
        }),
      );
    } catch (error) {
      this.log.warn({ error, peerId }, "Failed to set typing status");
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      timer.unref();
    });
  }

  private async destroy(client: TelegramClient): Promise<void> {
    try {
      await client.destroy();
    } catch {
      /* соединение всё равно отбрасывается */
    }
  }
}
