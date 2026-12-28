import { nullIfBlank } from "../../lib/string.utils.js";
import { query, queryOne, transaction, type TransactionClient } from "../../db/client.js";
import { DealsService, notifyDealStageChanged } from "./deals/deals.service.js";
import { ContactsService } from "./contacts/contacts.service.js";
import {
  contactChannelFor,
  contactNameFrom,
  contactPhonesFrom,
  contactSocialsFrom,
  displayNameFrom,
  extractPhoneNumber,
  extractSelfPhoneFromText,
  extractEmailAddress,
  isBotSender,
  isBannedName,
  UNKNOWN_CONTACT_NAME,
  type ChannelProfile,
} from "./channel-identity.js";

const CHANNELS_WITH_PROTOCOL_PHONE = new Set(["max", "whatsapp"]);
const MESSENGER_IDENTITY_CHANNELS = new Set(["max", "whatsapp", "telegram", "telegram_bot"]);
import { NotFoundError } from "../../plugins/errorHandler.js";
import { CrmEnrichmentService } from "./enrichment.service.js";
import { MaxBridgeService } from "../channels/max-bridge.service.js";
import { bindMaxContactIdentityInTx } from "../channels/max-identity.js";
import { leadNotificationQueue } from "./leads/lead-notification.queue.js";
import { notificationQueue } from "../notifications/notification.queue.js";
import { isPlaceholderName, resolveContactIdentity } from "./identity-resolution.js";
import { getDealConversationSummary } from "./leads/lead-summary.service.js";
import { attributionMatcherService } from "../analytics/attribution-matcher.service.js";
import { stripZeroWidth } from "../analytics/zero-width.utils.js";
import { ConversionDispatcherService } from "../analytics/conversion-dispatcher.service.js";
import type { VisitorGeoData } from "../../services/geo-enrichment.service.js";
import { messageTranslationService } from "./translation/message-translation.service.js";
import { presenceService } from "./chat/presence.service.js";
import { chatEventBus } from "./chat/chat-events.js";
import {
  formatContactFullName,
  syncRepairOrdersFromContactInTx,
} from "../../lib/contact-name.js";

// Профиль и проверка бота объявлены в `channel-identity.ts` вместе с раскладкой по полям,
// но реэкспортируются здесь: транспорт получает их вместе с типом входящего
// сообщения и не должен знать о внутреннем делении модуля CRM.
export type { ChannelProfile } from "./channel-identity.js";
export { isBotSender } from "./channel-identity.js";

// ---------------------------------------------------------------------------
// CRM operational core (M7.5.18).
//
// Bridges the channel transport (Telegram MTProto, etc.) with the CRM:
//   1. Finds or creates a contact by phone / telegram_chat_id.
//   2. Finds an active open deal for that contact, or creates a new one
//      ("Заявка от {Имя} ({Канал})") in the first stage of the first pipeline.
//   3. Persists every inbound client message and outbound AI/manager reply
//      into deal_messages with channel and sender.
// ---------------------------------------------------------------------------

export interface InboundMessageInput {
  tenantId: string;
  channel: string;
  channelAccountId: string;
  chatId: string;
  text: string;
  senderName: string;
  senderPhone?: string;
  senderEmail?: string;
  senderTelegramChatId?: string;
  senderTelegramUsername?: string;
  senderUsername?: string;
  isBot?: boolean;
  peerUserId?: string;
  chatThreadId?: string;
  attachment?: string | null;
  attachmentType?: string | null;
  deliveryStatus?: "neutral" | "pending" | "sent" | "failed" | "received";
  /** Внешний ID сообщения у провайдера (Telegram/MAX/WhatsApp) для точной идемпотентности. */
  externalMessageId?: string;
  /** Исходное время сообщения на стороне мессенджера (используется при gap-recovery). */
  messageTimestamp?: Date | string;
  /** Профиль из канала; без него имя контакта станет «Клиент». */
  profile?: ChannelProfile;
  /** Идентификатор и аналитика посетителя сайта */
  visitorId?: string;
  deviceFingerprint?: string;
  deviceInfo?: Record<string, unknown>;
  yandexuid?: string;
  tmrLvid?: string;
  clickIds?: Record<string, string>;
  referrer?: string;
  ymUid?: string;
  gaId?: string;
  fbId?: string;
  pageUrl?: string;
  pageTitle?: string;
  pageHistory?: Array<{ step: number; time: string; url: string }>;
  visitCount?: number;
  utmTags?: Record<string, string>;
  sourceMetadata?: Record<string, unknown>;
  geo?: VisitorGeoData;
  isDraft?: boolean;
}

/** Найденный контакт: ФИО нужно заголовку сделки, когда профиль недоступен. */
interface ExistingContact {
  id: string;
  first_name: string | null;
  last_name: string | null;
  middle_name?: string | null;
  phone?: string | null;
  additional_phones?: Array<{ number: string; countryCode?: string; callingCode?: string }> | null;
  email?: string | null;
  telegram_chat_id?: string | number | null;
  telegram_username?: string | null;
  whatsapp?: string | null;
  socials?: unknown;
  is_personal?: boolean | null;
  custom_fields?: Record<string, unknown> | null;
  messenger_id?: string | null;
  messenger_name?: string | null;
}

export interface CrmPipelineResult {
  contactId: string;
  dealId: string;
  isNewContact: boolean;
  isNewDeal: boolean;
  isPersonal?: boolean;
  isBot?: boolean;
  inboundMessageId?: string | null;
}

const EXISTING_CONTACT_COLUMNS = "id, first_name, last_name, middle_name, phone, additional_phones, email, telegram_chat_id, telegram_username, socials, is_personal, custom_fields, messenger_id, messenger_name";

const DEFAULT_STAGES: ReadonlyArray<{
  name: string;
  isWon: boolean;
  isLost: boolean;
  isSystem: boolean;
  color: string;
}> = [
  // Системные этапы: нулевой этап серый для входящих диалогов без контактов, новый лид янтарный, успех зелёный, провал красный.
  { name: "Первый контакт", isWon: false, isLost: false, isSystem: true, color: "slate" },
  { name: "Новый лид", isWon: false, isLost: false, isSystem: true, color: "amber" },
  { name: "Квалификация", isWon: false, isLost: false, isSystem: false, color: "sky" },
  { name: "Согласование", isWon: false, isLost: false, isSystem: false, color: "violet" },
  { name: "В работе", isWon: false, isLost: false, isSystem: false, color: "orange" },
  { name: "Успешно реализовано", isWon: true, isLost: false, isSystem: true, color: "emerald" },
  { name: "Закрыто и не реализовано", isWon: false, isLost: true, isSystem: true, color: "rose" },
];

interface PipelineLogger {
  info: (obj: object, message: string) => void;
  warn: (obj: object, message: string) => void;
  error: (obj: object, message: string) => void;
}

const defaultPipelineLogger: PipelineLogger = {
  info: (obj, msg) => console.info(JSON.stringify(obj), msg),
  warn: (obj, msg) => console.warn(JSON.stringify(obj), msg),
  error: (obj, msg) => console.error(JSON.stringify(obj), msg),
};

export class CrmPipelineService {
  private readonly deals = new DealsService();
  private readonly contacts = new ContactsService();
  private readonly log: PipelineLogger;

  constructor(logger?: PipelineLogger) {
    this.log = logger ?? defaultPipelineLogger;
  }

  /**
   * Processes an incoming message from a channel:
   * - finds or creates contact
   * - finds or creates active deal
   * - saves the inbound message to deal_messages
   */
  async processIncoming(input: InboundMessageInput): Promise<CrmPipelineResult> {
    const rawText = input.text ? input.text.trim() : "";
    const cleanedInboundText = stripZeroWidth(rawText);
    let baseInput: InboundMessageInput = {
      ...input,
      text: cleanedInboundText,
    };

    // Защита CRM-воронки: запрет автогенерации контактов и сделок для внутренних уведомлений CRM
    if (
      rawText.startsWith("Новая заявка:") ||
      (rawText.includes("Этап: Новый лид") && rawText.includes("Суть обращения:")) ||
      rawText.includes("Открыть сделку в CRM")
    ) {
      this.log.info(
        { tenantId: input.tenantId, channel: input.channel, chatId: input.chatId },
        "Skipping lead/contact creation: internal CRM notification message",
      );
      return {
        contactId: "",
        dealId: "",
        isNewContact: false,
        isNewDeal: false,
        isBot: true,
      };
    }

    const isMessengerWithProtocolPhone = CHANNELS_WITH_PROTOCOL_PHONE.has(baseInput.channel);
    const validatedSenderPhone = baseInput.senderPhone ? extractPhoneNumber(baseInput.senderPhone) : null;
    const validatedProfilePhone = baseInput.profile?.phone ? extractPhoneNumber(baseInput.profile.phone) : null;
    let verifiedChannelPhone = validatedSenderPhone || validatedProfilePhone || null;

    // Дооткрытие профиля MAX до начала транзакции БД (чтобы внешний WS/HTTP-вызов не держал коннект пула
    // и номер попал как в поиск по телефону, так и в createInTx нового контакта).
    if (
      baseInput.channel === "max" &&
      baseInput.channelAccountId &&
      !verifiedChannelPhone &&
      (baseInput.peerUserId || baseInput.chatId || baseInput.chatThreadId)
    ) {
      try {
        const accRow = await queryOne<{ credentials: Record<string, unknown> | null }>(
          `SELECT credentials FROM channel_accounts
           WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [baseInput.tenantId, baseInput.channelAccountId],
        );
        if (accRow) {
          const provider = String(accRow.credentials?.provider ?? accRow.credentials?.adapter ?? "");
          let resolvedPhone: string | undefined;
          let resolvedFirstName: string | undefined;
          let resolvedLastName: string | undefined;
          let resolvedUsername: string | undefined;

          if (provider === "native-ts" || provider === "ts") {
            const { messagingRegistry } = await import("../messaging/messaging-registry.js");
            const profileRes = await messagingRegistry
              .getMaxTsAdapter()
              .lookupProfileByUserId(
                baseInput.tenantId,
                baseInput.channelAccountId,
                baseInput.peerUserId,
                baseInput.chatId || baseInput.chatThreadId,
              );
            if (profileRes.exists) {
              resolvedPhone = profileRes.phone;
              resolvedFirstName = profileRes.firstName;
              resolvedLastName = profileRes.lastName;
              resolvedUsername = profileRes.username;
            }
          } else {
            const bridge = new MaxBridgeService();
            const dialogsResp = await bridge.getPrivateDialogs({
              botId: baseInput.channelAccountId,
              dialogLimit: 20,
              messageLimit: 10,
            });
            if (dialogsResp.ok && Array.isArray(dialogsResp.dialogs)) {
              const foundDialog = dialogsResp.dialogs.find(
                (d) =>
                  (baseInput.chatId && d.chatId === baseInput.chatId) ||
                  (baseInput.peerUserId && d.userId === baseInput.peerUserId),
              );
              if (foundDialog) {
                resolvedPhone = foundDialog.phone ?? undefined;
                resolvedFirstName = foundDialog.firstName ?? undefined;
                resolvedLastName = foundDialog.lastName ?? undefined;
                resolvedUsername = foundDialog.username ?? undefined;
              }
            }
          }

          const extractedMaxPhone = resolvedPhone ? extractPhoneNumber(resolvedPhone) : null;
          if (extractedMaxPhone) {
            verifiedChannelPhone = extractedMaxPhone;
          }
          if (extractedMaxPhone || resolvedFirstName || resolvedLastName || resolvedUsername) {
            baseInput = {
              ...baseInput,
              senderUsername: baseInput.senderUsername || resolvedUsername,
              profile: {
                ...baseInput.profile,
                phone: extractedMaxPhone ?? baseInput.profile?.phone,
                firstName: baseInput.profile?.firstName || resolvedFirstName,
                lastName: baseInput.profile?.lastName || resolvedLastName,
                username: baseInput.profile?.username || resolvedUsername,
              },
            };
          }
        }
      } catch {
        // Игнорируем временные сетевые ошибки адаптера/бриджа
      }
    }

    const selfFirstNameHint = baseInput.profile?.firstName || baseInput.senderName || null;
    // Для MAX и WhatsApp телефон берётся строго из данных самого мессенджера — случайный номер
    // монтажника/третьего лица в тексте чата не должен становиться телефоном карточки.
    const extractedPhone = isMessengerWithProtocolPhone
      ? null
      : extractSelfPhoneFromText(rawText, { selfFirstName: selfFirstNameHint });
    const effectiveSenderPhone = verifiedChannelPhone || extractedPhone || undefined;
    const extractedEmail = extractEmailAddress(cleanedInboundText);
    const effectiveSenderEmail = baseInput.senderEmail?.trim() || extractedEmail || undefined;

    let enrichedInput: InboundMessageInput = {
      ...baseInput,
      senderPhone: effectiveSenderPhone,
      senderEmail: effectiveSenderEmail,
    };

    // Защита CRM-воронки: запрет автогенерации контактов и сделок для ботов
    if (isBotSender(enrichedInput)) {
      const botIdentifier =
        enrichedInput.profile?.username ||
        enrichedInput.senderTelegramUsername ||
        enrichedInput.senderUsername ||
        enrichedInput.senderName ||
        "bot";
      const cleanBotName = botIdentifier.replace(/^@/, "");
      this.log.info(
        {
          tenantId: input.tenantId,
          channel: input.channel,
          chatId: input.chatId,
          senderName: input.senderName,
          botIdentifier,
        },
        `Skipping lead/contact creation: sender is a bot (@${cleanBotName})`,
      );

      return {
        contactId: "",
        dealId: "",
        isNewContact: false,
        isNewDeal: false,
        isBot: true,
      };
    }

    // 4-уровневый каскад склейки входящего сообщения с сессией на сайте (Zero-Width, телефон, текст, имя, окно)
    let matchedSessionId: string | null = null;
    if (enrichedInput.channel !== "webchat") {
      try {
        const messengerType =
          enrichedInput.channel === "whatsapp"
            ? "whatsapp"
            : enrichedInput.channel === "vk"
              ? "vk"
              : enrichedInput.channel === "max" || enrichedInput.channel === "max_bot"
                ? "max"
                : "telegram";

        const matchResult = await attributionMatcherService.matchInboundToSession(input.tenantId, {
          messengerType,
          text: rawText,
          senderPhone: enrichedInput.senderPhone ?? null,
          senderName: enrichedInput.senderName,
          firstName: enrichedInput.profile?.firstName ?? null,
          lastName: enrichedInput.profile?.lastName ?? null,
          senderUsername: enrichedInput.profile?.username || enrichedInput.senderTelegramUsername || enrichedInput.senderUsername || null,
          externalUserId: enrichedInput.senderTelegramChatId || enrichedInput.peerUserId || enrichedInput.chatId,
          chatId: enrichedInput.chatId,
          now: enrichedInput.messageTimestamp instanceof Date ? enrichedInput.messageTimestamp : new Date(),
        });

        if (matchResult) {
          const session = matchResult.session;
          matchedSessionId = session.id;

          const utmTags: Record<string, string> = { ...enrichedInput.utmTags };
          if (session.utm_source && !utmTags.utm_source) utmTags.utm_source = session.utm_source;
          if (session.utm_medium && !utmTags.utm_medium) utmTags.utm_medium = session.utm_medium;
          if (session.utm_campaign && !utmTags.utm_campaign) utmTags.utm_campaign = session.utm_campaign;
          if (session.utm_content && !utmTags.utm_content) utmTags.utm_content = session.utm_content;
          if (session.utm_term && !utmTags.utm_term) utmTags.utm_term = session.utm_term;

          const clickIds: Record<string, string> = { ...enrichedInput.clickIds };
          if (session.yclid && !clickIds.yclid) clickIds.yclid = session.yclid;
          if (session.gclid && !clickIds.gclid) clickIds.gclid = session.gclid;
          if (session.fbclid && !clickIds.fbclid) clickIds.fbclid = session.fbclid;
          if (session.vkclid && !clickIds.vkclid) clickIds.vkclid = session.vkclid;

          const attributionMatchMeta = {
            method: matchResult.matchMethod,
            confidence: matchResult.matchConfidence,
            delaySeconds: matchResult.delaySeconds,
            sessionId: session.id,
            sessionToken: session.session_token,
            matchedAt: new Date().toISOString(),
            isPasted: Boolean(session.is_pasted),
            hasUrl: Boolean(session.has_url),
          };

          const prechatPhone = !enrichedInput.senderPhone && session.prechat_phone
            ? extractPhoneNumber(session.prechat_phone) ?? undefined
            : undefined;

          enrichedInput = {
            ...enrichedInput,
            senderName:
              enrichedInput.senderName &&
              !enrichedInput.senderName.startsWith("Посетитель") &&
              enrichedInput.senderName !== "Клиент"
                ? enrichedInput.senderName
                : session.prechat_name || enrichedInput.senderName,
            senderPhone: enrichedInput.senderPhone || prechatPhone,
            visitorId: enrichedInput.visitorId || session.prechat_lead_code || session.session_token || undefined,
            ymUid: enrichedInput.ymUid || session.ym_client_id || undefined,
            gaId: enrichedInput.gaId || session.ga_client_id || undefined,
            yandexuid: enrichedInput.yandexuid || session.yandexuid || undefined,
            referrer: enrichedInput.referrer || session.referrer || undefined,
            pageUrl: enrichedInput.pageUrl || session.page_url || undefined,
            utmTags: Object.keys(utmTags).length > 0 ? utmTags : enrichedInput.utmTags,
            clickIds: Object.keys(clickIds).length > 0 ? clickIds : enrichedInput.clickIds,
            sourceMetadata: {
              ...(enrichedInput.sourceMetadata ?? {}),
              attribution_match: attributionMatchMeta,
            },
          };
        }
      } catch (err) {
        this.log.warn({ err, tenantId: input.tenantId, channel: input.channel }, "Attribution matcher failed (non-blocking)");
      }
    }

    // Защита CRM-воронки: запрет автогенерации контактов и сделок для собственных подключенных аккаунтов и сотрудников тенанта.
    // Применяется ТОЛЬКО к персональным MTProto-сессиям (channel === 'telegram'), где события считываются из личного Telegram-аккаунта.
    // Для каналов ботов и виджетов (telegram_bot, webchat, max, whatsapp) фильтрация "own account" ЗАПРЕЩЕНА:
    // операторы, владельцы тенантов и клиенты имеют полное право писать боту для тестирования или заказов.
    if (input.channel !== "telegram_bot" && input.channel !== "webchat") {
      const senderPeerId = enrichedInput.senderTelegramChatId || enrichedInput.chatId;
      const senderCleanUsername = (
        enrichedInput.senderTelegramUsername ||
        enrichedInput.senderUsername ||
        ""
      )
        .replace(/^@/, "")
        .toLowerCase()
        .trim();
      const senderPhoneNormalized = enrichedInput.senderPhone || undefined;

      const ownAccount = await queryOne<{ id: string }>(
        `SELECT id FROM (
           SELECT id FROM channel_accounts
           WHERE tenant_id = $1 AND deleted_at IS NULL
             AND (
               (remote_user_id IS NOT NULL AND remote_user_id <> '' AND remote_user_id = $2)
               OR ($3::text <> '' AND LOWER(REPLACE(external_id, '@', '')) = $3)
               OR ($4::text IS NOT NULL AND external_id = $4)
             )
           UNION ALL
           SELECT id FROM users
           WHERE tenant_id = $1 AND deleted_at IS NULL
             AND (
               (telegram_chat_id IS NOT NULL AND telegram_chat_id::text = $2)
               OR ($3::text <> '' AND LOWER(telegram_username) = $3)
               OR ($4::text IS NOT NULL AND phone = $4)
             )
         ) t LIMIT 1`,
        [
          input.tenantId,
          senderPeerId,
          senderCleanUsername,
          senderPhoneNormalized ?? null,
        ],
      ).catch(() => null);

      if (ownAccount) {
        this.log.info(
          {
            tenantId: input.tenantId,
            channel: input.channel,
            chatId: input.chatId,
            senderPeerId,
            senderCleanUsername,
          },
          "Skipping lead/contact creation: sender is tenant's own channel account or user",
        );
        return {
          contactId: "",
          dealId: "",
          isNewContact: false,
          isNewDeal: false,
          isPersonal: true,
        };
      }
    }

    const result = await transaction(async (tx) => {
      const contact = await this.findContact(tx, input.tenantId, enrichedInput);

      // Если контакт помечен как личный — полностью игнорируем входящее сообщение:
      // не создаём сделку, не пишем в deal_messages, не отвечаем AI-ботом.
      // Исключение: обращения в официальный telegram_bot или webchat (где клиент явно пишет боту).
      if (contact !== null && contact.is_personal && input.channel !== "telegram_bot" && input.channel !== "webchat") {
        return {
          contactId: contact.id,
          dealId: "",
          isNewContact: false,
          isNewDeal: false,
          isPersonal: true,
        };
      }

      // Если существующий контакт был ранее распознан как бот
      if (
        contact !== null &&
        ((contact.telegram_username && isBotSender({ senderUsername: contact.telegram_username })) ||
          (contact.custom_fields && (contact.custom_fields.is_bot === true || contact.custom_fields.isBot === true)))
      ) {
        const botUsername = contact.telegram_username || "bot";
        this.log.info(
          {
            tenantId: input.tenantId,
            contactId: contact.id,
            username: botUsername,
          },
          `Skipping lead/contact creation: sender is a bot (@${botUsername.replace(/^@/, "")})`,
        );
        return {
          contactId: contact.id,
          dealId: "",
          isNewContact: false,
          isNewDeal: false,
          isBot: true,
        };
      }

      const isNewContact = contact === null;

      // Имя для заголовка сделки: у известного контакта берётся из его записи, а
      // не из профиля. Профиль мог стать недоступным (клиент закрыл приватность)
      // или не запрашиваться вовсе, и тогда у постоянного клиента появилась бы
      // сделка «Заявка от Клиент» при заполненном ФИО в карточке.
      let displayName =
        contact === null ? displayNameFrom(input) : this.contactDisplayName(contact);

      let contactId: string;
      if (contact !== null) {
        contactId = contact.id;

        // Обогащение существующего контакта (enrichment):
        // 1. Привязываем telegram_chat_id, если его ещё не было, отправитель верифицирован и НЕ является ботом
        const systemBotId = process.env.TELEGRAM_AUTH_BOT_TOKEN?.split(":")[0]?.trim();
        const isSenderBot =
          isBotSender(input) ||
          (systemBotId !== undefined && input.senderTelegramChatId === systemBotId);

        // Привязывать telegram_chat_id к СУЩЕСТВУЮЩЕМУ контакту разрешено ТОЛЬКО если:
        // - Отправитель НЕ является ботом
        // - Сообщение получено напрямую из канала Telegram или Telegram Bot
        // - Отправитель верифицирован (совпадает проверенный телефон контакта или telegram_username, либо у контакта ещё не привязан chat_id)
        const isVerifiedTelegramSender =
          (input.channel === "telegram" || input.channel === "telegram_bot") &&
          (Boolean(validatedSenderPhone && contact.phone && validatedSenderPhone === extractPhoneNumber(contact.phone)) ||
           Boolean(input.senderTelegramUsername && contact.telegram_username && input.senderTelegramUsername.replace(/^@/, "").toLowerCase() === contact.telegram_username.replace(/^@/, "").toLowerCase()) ||
           (!contact.phone && !contact.telegram_chat_id) ||
           (input.senderTelegramChatId && contact.telegram_chat_id && String(contact.telegram_chat_id) === String(input.senderTelegramChatId)));

        if (input.senderTelegramChatId && !contact.telegram_chat_id && !isSenderBot && isVerifiedTelegramSender) {
          await tx.query(
            `UPDATE contacts SET telegram_chat_id = $1 WHERE id = $2 AND telegram_chat_id IS NULL`,
            [Number(input.senderTelegramChatId), contact.id],
          );
          contact.telegram_chat_id = input.senderTelegramChatId;
        }

        // 1.0. Привязываем telegram_username, если он появился
        const freshTgUsername = (input.profile?.username || input.senderTelegramUsername)?.replace(/^@/, "").trim();
        if (freshTgUsername && (!contact.telegram_username || contact.telegram_username.trim().length === 0)) {
          await tx.query(
            `UPDATE contacts SET telegram_username = $1, updated_at = now() WHERE id = $2 AND tenant_id = $3 AND (telegram_username IS NULL OR telegram_username = '')`,
            [freshTgUsername, contact.id, input.tenantId],
          );
          contact.telegram_username = freshTgUsername;
        }

        // 1.1. Привязываем телефон, если он появился (или дополняем additional_phones, если назван другой номер)
        if (effectiveSenderPhone) {
          if (!contact.phone || contact.phone.trim().length === 0) {
            await tx.query(
              `UPDATE contacts
               SET phone = $1,
                   phone_calling_code = COALESCE(NULLIF(phone_calling_code, ''), '+7'),
                   phone_country_code = COALESCE(NULLIF(phone_country_code, ''), 'RU'),
                   updated_at = now()
               WHERE id = $2 AND tenant_id = $3 AND (phone IS NULL OR phone = '')`,
              [effectiveSenderPhone, contact.id, input.tenantId],
            );
            contact.phone = effectiveSenderPhone;
          } else {
            const newDigits = effectiveSenderPhone.replace(/\D/g, "");
            const primaryDigits = contact.phone.replace(/\D/g, "");
            const existingAdditional = Array.isArray(contact.additional_phones) ? contact.additional_phones : [];
            const alreadyInAdditional = existingAdditional.some(
              (item) => typeof item?.number === "string" && item.number.replace(/\D/g, "") === newDigits,
            );
            if (newDigits.length >= 10 && newDigits !== primaryDigits && !alreadyInAdditional) {
              const updatedAdditional = [
                ...existingAdditional,
                { number: effectiveSenderPhone, countryCode: "RU", callingCode: "+7" },
              ];
              await tx.query(
                `UPDATE contacts
                 SET additional_phones = $1::jsonb,
                     updated_at = now()
                 WHERE id = $2 AND tenant_id = $3`,
                [JSON.stringify(updatedAdditional), contact.id, input.tenantId],
              );
              contact.additional_phones = updatedAdditional;
            }
          }
        }

        // 1.2. Привязываем email, если он появился
        if (effectiveSenderEmail && (!contact.email || contact.email.trim().length === 0)) {
          await tx.query(
            `UPDATE contacts SET email = $1, updated_at = now() WHERE id = $2 AND tenant_id = $3 AND (email IS NULL OR email = '')`,
            [effectiveSenderEmail.trim(), contact.id, input.tenantId],
          );
          contact.email = effectiveSenderEmail.trim();
        }

        // 1.3. Если имя контакта было заглушкой «Посетитель сайта ...» или «Клиент» — обновляем с номером
        const currentFirstName = contact.first_name ?? "";
        const currentLastName = contact.last_name ?? "";
        if (
          effectiveSenderPhone &&
          (currentFirstName.startsWith("Посетитель") ||
            currentFirstName === UNKNOWN_CONTACT_NAME ||
            currentFirstName.startsWith("Клиент") ||
            currentLastName.toLowerCase().includes("сайта"))
        ) {
          const newClientName = `Клиент ${effectiveSenderPhone}`;
          await tx.query(
            `UPDATE contacts
             SET first_name = $1,
                 last_name = CASE WHEN last_name ILIKE '%сайта%' THEN '' ELSE last_name END,
                 updated_at = now()
             WHERE id = $2 AND tenant_id = $3`,
            [newClientName, contact.id, input.tenantId],
          );
          contact.first_name = newClientName;
          if (currentLastName.toLowerCase().includes("сайта")) {
            contact.last_name = "";
          }
        }

        // 1.5. Привязываем max_chat_id, messenger_id, messenger_name, socials и enrichment.channels.max
        if (input.channel === "max" && (input.chatId || input.chatThreadId)) {
          const effectiveMaxChatId = input.chatId || input.chatThreadId;
          if (effectiveMaxChatId) {
            await bindMaxContactIdentityInTx(tx, {
              tenantId: input.tenantId,
              contactId: contact.id,
              chatId: effectiveMaxChatId,
              userId: input.peerUserId ?? null,
              username: input.senderUsername ?? input.profile?.username ?? null,
              phone: effectiveSenderPhone ?? contact.phone ?? null,
            });
          }
        }

        // 1.6. Обогащаем данными посетителя сайта (webchat_visitor_id, ym_uid, ga_id, fb_id, utm, page)
        const siteVisitorId =
          input.visitorId ||
          (input.channel === "webchat" ? input.chatId : undefined) ||
          (input.text
            ? (input.text.match(/(?:site|ref)_([a-zA-Z0-9_-]+)/)?.[1] ||
               input.text.match(/(?:код|code)[:\s]*(vx-[a-z0-9]{4,6})/i)?.[1] ||
               input.text.match(/\b(vx-[a-z0-9]{4,6})\b/i)?.[1])
            : undefined);
        if (siteVisitorId) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(
               jsonb_set(
                 COALESCE(custom_fields, '{}'::jsonb),
                 '{webchat_visitor_id}',
                 to_jsonb($1::text),
                 true
               ),
               '{visitor_ids}',
               CASE
                 WHEN jsonb_typeof(COALESCE(custom_fields->'visitor_ids', '[]'::jsonb)) = 'array'
                 THEN CASE
                   WHEN (custom_fields->'visitor_ids') @> to_jsonb($1::text)
                   THEN (custom_fields->'visitor_ids')
                   ELSE (COALESCE(custom_fields->'visitor_ids', '[]'::jsonb) || to_jsonb($1::text))
                 END
                 ELSE jsonb_build_array($1::text)
               END,
               true
             )
             WHERE id = $2 AND tenant_id = $3`,
            [siteVisitorId, contact.id, input.tenantId],
          );
        }

        if (input.deviceFingerprint) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{device_fingerprint}', to_jsonb($1::text), true)
             WHERE id = $2 AND tenant_id = $3`,
            [input.deviceFingerprint, contact.id, input.tenantId],
          );
        }
        if (input.deviceInfo && Object.keys(input.deviceInfo).length > 0) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{device_info}', $1::jsonb, true)
             WHERE id = $2 AND tenant_id = $3`,
            [JSON.stringify(input.deviceInfo), contact.id, input.tenantId],
          );
        }
        if (input.yandexuid) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{yandexuid}', to_jsonb($1::text), true)
             WHERE id = $2 AND tenant_id = $3`,
            [input.yandexuid, contact.id, input.tenantId],
          );
        }
        if (input.tmrLvid) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{tmr_lvid}', to_jsonb($1::text), true)
             WHERE id = $2 AND tenant_id = $3`,
            [input.tmrLvid, contact.id, input.tenantId],
          );
        }
        if (input.clickIds && Object.keys(input.clickIds).length > 0) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{click_ids}', $1::jsonb, true)
             WHERE id = $2 AND tenant_id = $3`,
            [JSON.stringify(input.clickIds), contact.id, input.tenantId],
          );
        }
        if (input.referrer) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{referrer}', to_jsonb($1::text), true)
             WHERE id = $2 AND tenant_id = $3`,
            [input.referrer, contact.id, input.tenantId],
          );
        }
        if (input.ymUid) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{ym_uid}', to_jsonb($1::text), true)
             WHERE id = $2 AND tenant_id = $3 AND (custom_fields->>'ym_uid' IS NULL OR custom_fields->>'ym_uid' = '')`,
            [input.ymUid, contact.id, input.tenantId],
          );
        }
        if (input.gaId) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{ga_id}', to_jsonb($1::text), true)
             WHERE id = $2 AND tenant_id = $3 AND (custom_fields->>'ga_id' IS NULL OR custom_fields->>'ga_id' = '')`,
            [input.gaId, contact.id, input.tenantId],
          );
        }
        if (input.fbId) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{fb_id}', to_jsonb($1::text), true)
             WHERE id = $2 AND tenant_id = $3 AND (custom_fields->>'fb_id' IS NULL OR custom_fields->>'fb_id' = '')`,
            [input.fbId, contact.id, input.tenantId],
          );
        }
        if (input.utmTags && Object.keys(input.utmTags).length > 0) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{utm_tags}', $1::jsonb, true)
             WHERE id = $2 AND tenant_id = $3`,
            [JSON.stringify(input.utmTags), contact.id, input.tenantId],
          );
        }
        if (input.pageUrl) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{last_page_url}', to_jsonb($1::text), true)
             WHERE id = $2 AND tenant_id = $3`,
            [input.pageUrl, contact.id, input.tenantId],
          );
        }
        if (input.visitCount) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{visit_count}', to_jsonb($1::int), true)
             WHERE id = $2 AND tenant_id = $3`,
            [input.visitCount, contact.id, input.tenantId],
          );
        }

        if (input.geo) {
          await tx.query(
            `UPDATE contacts
             SET custom_fields = jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{geo}', $1::jsonb, true)
             WHERE id = $2 AND tenant_id = $3`,
            [JSON.stringify(input.geo), contact.id, input.tenantId],
          );
        }

        if (input.sourceMetadata && Object.keys(input.sourceMetadata).length > 0) {
          await tx.query(
            `UPDATE contacts
             SET source_metadata = COALESCE(source_metadata, '{}'::jsonb) || $1::jsonb,
                 updated_at = now()
             WHERE id = $2 AND tenant_id = $3`,
            [JSON.stringify(input.sourceMetadata), contact.id, input.tenantId],
          );
        }

        // 2. Многоуровневый экстрактор достоверного имени контакта (Contact Identity Resolver):
        // Если имя контакта было заглушкой («Клиент», «Клиент +7...», «Посетитель...») или клиент
        // представился в сообщении («Меня зовут Наталья», подпись «С уважением, Наталья Дюдяева») —
        // обогащаем карточку контакта и заголовок сделки.
        const newName = contactNameFrom(input);
        const safeFirstName = contact.first_name ?? "";
        const safeLastName = contact.last_name ?? "";
        const isCurrentPlaceholder = isPlaceholderName(safeFirstName, safeLastName);
        const isForwardedMessage = input.sourceMetadata?.is_forwarded === true;
        const hasFullRealName =
          !isCurrentPlaceholder &&
          safeFirstName.trim().length >= 2 &&
          safeLastName.trim().length >= 2;

        const identity = resolveContactIdentity({
          messageText: isForwardedMessage ? undefined : input.text,
          channelMetadata: {
            senderName: input.senderName,
            email: input.senderEmail,
            telegramUsername: contact.telegram_username || input.profile?.username,
            firstName: input.profile?.firstName,
            lastName: input.profile?.lastName,
            socials: Array.isArray(contact.socials) ? (contact.socials as Array<{ kind: string; value: string }>) : null,
          },
          currentContact: {
            firstName: safeFirstName,
            lastName: safeLastName,
          },
        });

        const shouldUpdateContact =
          identity &&
          !isBannedName(identity.firstName) &&
          !isBannedName(identity.lastName) &&
          !hasFullRealName &&
          (isCurrentPlaceholder ||
            identity.source === "message_body" ||
            identity.source === "email_signature" ||
            (!safeLastName && Boolean(identity.lastName)));

        if (shouldUpdateContact && identity && (identity.firstName !== safeFirstName || (identity.lastName || "") !== safeLastName)) {
          await tx.query(
            `UPDATE contacts SET first_name = $1, last_name = $2, updated_at = now() WHERE id = $3 AND tenant_id = $4`,
            [identity.firstName, identity.lastName || "", contact.id, input.tenantId],
          );
          contact.first_name = identity.firstName;
          contact.last_name = identity.lastName || "";
          displayName = `${identity.firstName} ${identity.lastName || ""}`.trim();
          await syncRepairOrdersFromContactInTx(tx, input.tenantId, contact.id, {
            fullName: formatContactFullName({
              firstName: contact.first_name,
              lastName: contact.last_name,
              middleName: contact.middle_name ?? "",
            }),
          });
        } else if (
          safeFirstName === UNKNOWN_CONTACT_NAME &&
          newName.first_name !== UNKNOWN_CONTACT_NAME &&
          !isBannedName(newName.first_name)
        ) {
          await tx.query(
            `UPDATE contacts SET first_name = $1, last_name = $2, updated_at = now() WHERE id = $3 AND tenant_id = $4`,
            [newName.first_name, newName.last_name, contact.id, input.tenantId],
          );
          contact.first_name = newName.first_name;
          contact.last_name = newName.last_name;
          displayName = `${newName.first_name} ${newName.last_name || ""}`.trim();
          await syncRepairOrdersFromContactInTx(tx, input.tenantId, contact.id, {
            fullName: formatContactFullName({
              firstName: contact.first_name,
              lastName: contact.last_name,
              middleName: contact.middle_name ?? "",
            }),
          });
        }
      } else {
        const customFields: Record<string, unknown> = {};
        if (input.channel === "max") {
          const effectiveChatId = input.chatId || input.chatThreadId;
          if (effectiveChatId) customFields.max_chat_id = effectiveChatId;
          if (input.peerUserId) customFields.max_user_id = input.peerUserId;
        }
        const siteVisitorId =
          input.visitorId ||
          (input.channel === "webchat" ? input.chatId : undefined) ||
          (input.text
            ? (input.text.match(/(?:site|ref)_([a-zA-Z0-9_-]+)/)?.[1] ||
               input.text.match(/(?:код|code)[:\s]*(vx-[a-z0-9]{4,6})/i)?.[1] ||
               input.text.match(/\b(vx-[a-z0-9]{4,6})\b/i)?.[1])
            : undefined);
        if (siteVisitorId) {
          customFields.webchat_visitor_id = siteVisitorId;
          customFields.visitor_ids = [siteVisitorId];
        }
        if (input.deviceFingerprint) customFields.device_fingerprint = input.deviceFingerprint;
        if (input.deviceInfo) customFields.device_info = input.deviceInfo;
        if (input.yandexuid) customFields.yandexuid = input.yandexuid;
        if (input.tmrLvid) customFields.tmr_lvid = input.tmrLvid;
        if (input.clickIds) customFields.click_ids = input.clickIds;
        if (input.referrer) customFields.referrer = input.referrer;
        if (input.ymUid) customFields.ym_uid = input.ymUid;
        if (input.gaId) customFields.ga_id = input.gaId;
        if (input.fbId) customFields.fb_id = input.fbId;
        if (input.utmTags) customFields.utm_tags = input.utmTags;
        if (input.pageUrl) customFields.page_url = input.pageUrl;
        if (input.visitCount) customFields.visit_count = input.visitCount;
        if (input.pageHistory) customFields.page_history = input.pageHistory;
        if (input.geo) customFields.geo = input.geo;

        const initialName = contactNameFrom(enrichedInput);
        const isForwardedMessage = input.sourceMetadata?.is_forwarded === true;
        const resolvedIdentity = resolveContactIdentity({
          messageText: isForwardedMessage ? undefined : input.text,
          channelMetadata: {
            senderName: enrichedInput.senderName,
            email: enrichedInput.senderEmail,
            telegramUsername: enrichedInput.profile?.username,
            firstName: enrichedInput.profile?.firstName,
            lastName: enrichedInput.profile?.lastName,
          },
          currentContact: {
            firstName: initialName.first_name,
            lastName: initialName.last_name,
          },
        });
        let finalFirstName = resolvedIdentity?.firstName || initialName.first_name;
        let finalLastName = resolvedIdentity?.lastName !== undefined ? resolvedIdentity.lastName : initialName.last_name;
        if (isBannedName(finalFirstName)) {
          finalFirstName = UNKNOWN_CONTACT_NAME;
        }
        if (isBannedName(finalLastName)) {
          finalLastName = "";
        }
        if (finalFirstName !== initialName.first_name || (finalLastName && finalLastName !== initialName.last_name)) {
          displayName = `${finalFirstName} ${finalLastName || ""}`.trim();
        }

        const socialsList = contactSocialsFrom(enrichedInput);
        if (input.channel === "max") {
          const maxIdVal = input.chatId || input.chatThreadId;
          if (maxIdVal && !socialsList.some((s) => s.kind === "max")) {
            socialsList.push({ kind: "max", value: maxIdVal });
          }
        }

        // Компания не подставляется заглушкой «Не указана»: у входящего лида её
        // ещё нет, а строка-заглушка создавала бы фиктивную организацию.
        contactId = await this.contacts.createInTx(tx, input.tenantId, {
          first_name: finalFirstName,
          last_name: finalLastName,
          phones: contactPhonesFrom(enrichedInput),
          email: enrichedInput.senderEmail ? enrichedInput.senderEmail.trim() : undefined,
          socials: socialsList,
          telegram_chat_id: input.senderTelegramChatId ?? undefined,
          telegram_username: (enrichedInput.profile?.username || input.senderTelegramUsername)?.replace(/^@/, "").trim() || undefined,
          channel: contactChannelFor(input.channel),
          messenger_id: input.channel === "max" ? (input.chatId || input.chatThreadId) : undefined,
          messenger_name: input.channel === "max" ? "Макс" : undefined,
          notes: `Автоматически создан из ${this.channelLabel(input.channel)}`,
          custom_fields: customFields,
          source_metadata: input.sourceMetadata,
        });
      }

      const effectiveThreadId = input.chatThreadId || (input.channel === "max" ? input.chatId : undefined);
      const effectiveSourceWidgetId = input.channel === "webchat" && input.channelAccountId ? input.channelAccountId : undefined;
      const activeDeal = await this.findActiveDeal(tx, input.tenantId, contactId, effectiveThreadId, effectiveSourceWidgetId);

      let dealId: string;
      let isNewDeal = false;

      const siteVisitorId =
        input.visitorId ||
        (input.channel === "webchat" ? input.chatId : undefined) ||
        (input.text
          ? (input.text.match(/(?:site|ref)_([a-zA-Z0-9_-]+)/)?.[1] ||
             input.text.match(/(?:код|code)[:\s]*(vx-[a-z0-9]{4,6})/i)?.[1] ||
             input.text.match(/\b(vx-[a-z0-9]{4,6})\b/i)?.[1])
          : undefined);
      const dealCustomFields: Record<string, unknown> = {};
      if (siteVisitorId) dealCustomFields.webchat_visitor_id = siteVisitorId;
      if (input.deviceFingerprint) dealCustomFields.device_fingerprint = input.deviceFingerprint;
      if (input.deviceInfo) dealCustomFields.device_info = input.deviceInfo;
      if (input.yandexuid) dealCustomFields.yandexuid = input.yandexuid;
      if (input.ymUid) dealCustomFields.ym_uid = input.ymUid;
      if (input.gaId) dealCustomFields.ga_id = input.gaId;
      if (input.fbId) dealCustomFields.fb_id = input.fbId;
      if (input.tmrLvid) dealCustomFields.tmr_lvid = input.tmrLvid;
      if (input.isDraft) {
        dealCustomFields.is_draft = true;
        dealCustomFields.draft_reason = "lead_salvage";
      }
      const contactCf = (contact?.custom_fields ?? {}) as Record<string, unknown>;
      if (input.utmTags && Object.keys(input.utmTags).length > 0) {
        dealCustomFields.utm_tags = input.utmTags;
      } else if (contactCf.utm_tags && typeof contactCf.utm_tags === "object" && Object.keys(contactCf.utm_tags as object).length > 0) {
        dealCustomFields.utm_tags = contactCf.utm_tags;
      }
      if (input.clickIds && Object.keys(input.clickIds).length > 0) {
        dealCustomFields.click_ids = input.clickIds;
      } else if (contactCf.click_ids && typeof contactCf.click_ids === "object" && Object.keys(contactCf.click_ids as object).length > 0) {
        dealCustomFields.click_ids = contactCf.click_ids;
      }
      if (input.pageUrl) {
        dealCustomFields.page_url = input.pageUrl;
      } else if (contactCf.page_url || contactCf.last_page_url) {
        dealCustomFields.page_url = contactCf.page_url || contactCf.last_page_url;
      }
      if (input.referrer) {
        dealCustomFields.referrer = input.referrer;
      } else if (contactCf.referrer) {
        dealCustomFields.referrer = contactCf.referrer;
      }
      if (input.visitCount) dealCustomFields.visit_count = input.visitCount;
      if (input.pageHistory) dealCustomFields.page_history = input.pageHistory;
      if (input.geo) {
        dealCustomFields.geo = input.geo;
      } else if (contactCf.geo) {
        dealCustomFields.geo = contactCf.geo;
      }
      if (input.sourceMetadata?.attribution_match) {
        dealCustomFields.attribution_match = input.sourceMetadata.attribution_match;
      }

      if (activeDeal !== null) {
        dealId = activeDeal.id;

        if (effectiveThreadId) {
          await tx.query(
            `UPDATE deals
             SET chat_thread_id = COALESCE(chat_thread_id, $1),
                 status = COALESCE(status, 'active'),
                 updated_at = now()
             WHERE id = $2 AND tenant_id = $3`,
            [effectiveThreadId, activeDeal.id, input.tenantId],
          );
        }

        if (Object.keys(dealCustomFields).length > 0) {
          await tx.query(
            `UPDATE deals
             SET custom_fields = COALESCE(custom_fields, '{}'::jsonb) || $1::jsonb,
                 updated_at = now()
             WHERE id = $2 AND tenant_id = $3`,
            [JSON.stringify(dealCustomFields), activeDeal.id, input.tenantId],
          );
        }

        if (input.sourceMetadata && Object.keys(input.sourceMetadata).length > 0) {
          await tx.query(
            `UPDATE deals
             SET source_metadata = COALESCE(source_metadata, '{}'::jsonb) || $1::jsonb,
                 updated_at = now()
             WHERE id = $2 AND tenant_id = $3`,
            [JSON.stringify(input.sourceMetadata), activeDeal.id, input.tenantId],
          );
        }

        // Если в сделке еще нет описания (или оно пустое), заполняем его текстом первого сообщения клиента
        if (input.text && input.text.trim()) {
          await tx.query(
            `UPDATE deals
             SET description = $1, updated_at = now()
             WHERE id = $2 AND tenant_id = $3
               AND (description IS NULL OR description = '')`,
            [input.text.trim(), activeDeal.id, input.tenantId],
          );
        }

        // Если имя контакта известно (не плейсхолдер), обновляем заголовок сделки, если он был заглушкой
        if (contact && !isPlaceholderName(contact.first_name ?? "", contact.last_name ?? "")) {
          const resolvedContactName = [contact.first_name ?? "", contact.last_name ?? ""]
            .filter(Boolean)
            .join(" ")
            .trim();
          await tx.query(
            `UPDATE deals
             SET title = 'Заявка от ' || $1 || ' (' || $2 || ')',
                 updated_at = now()
             WHERE id = $3 AND tenant_id = $4
               AND (title ILIKE 'Заявка от Клиент%' OR title ILIKE 'Заявка от Посетитель%' OR title ILIKE 'Заявка от +%' OR title ILIKE 'Заявка от Отладчик%')`,
            [resolvedContactName, this.channelLabel(input.channel), activeDeal.id, input.tenantId],
          );
        }

        // Эскалация «Первый контакт» -> «Новый лид», если у контакта появились контактные данные
        const hasRealContact = Boolean(
          effectiveSenderPhone ||
          effectiveSenderEmail ||
          input.senderPhone ||
          input.senderEmail ||
          (contact && contact.phone && contact.phone.trim().length > 0) ||
          (contact && contact.email && contact.email.trim().length > 0) ||
          (contact && contact.telegram_chat_id) ||
          input.senderTelegramChatId ||
          (input.channel !== "webchat")
        );

        if (hasRealContact) {
          const currentStage = await tx.queryOne<{ id: string; name: string }>(
            `SELECT s.id, s.name FROM stages s
             JOIN deals d ON d.stage_id = s.id
             WHERE d.id = $1 AND d.tenant_id = $2`,
            [activeDeal.id, input.tenantId],
          );

          const isFirstContact = currentStage && (
            currentStage.name === "Первый контакт" ||
            currentStage.name === "first_contact" ||
            currentStage.name.toLowerCase().startsWith("первый контакт")
          );

          if (isFirstContact) {
            let newLeadStage = await tx.queryOne<{ id: string }>(
              `SELECT id FROM stages
               WHERE pipeline_id = (SELECT pipeline_id FROM deals WHERE id = $1 AND tenant_id = $2)
                 AND (name = 'Новый лид' OR name ILIKE '%лид%' OR name = 'new_lead')
               LIMIT 1`,
              [activeDeal.id, input.tenantId],
            );

            if (!newLeadStage) {
              newLeadStage = await tx.queryOne<{ id: string }>(
                `SELECT id FROM stages
                 WHERE pipeline_id = (SELECT pipeline_id FROM deals WHERE id = $1 AND tenant_id = $2)
                   AND is_won = false AND is_lost = false AND name NOT ILIKE '%первый контакт%' AND name != 'first_contact'
                 ORDER BY sort_order ASC
                 LIMIT 1`,
                [activeDeal.id, input.tenantId],
              );
            }

            if (newLeadStage) {
              const phoneLabel = effectiveSenderPhone || (contact && contact.phone) || "";
              const updatedTitle = phoneLabel ? `Заявка от ${phoneLabel} (${this.channelLabel(input.channel)})` : undefined;

              await tx.query(
                `UPDATE deals
                 SET stage_id = $1,
                     title = CASE 
                       WHEN (title ILIKE 'Заявка от Посетитель%' OR title ILIKE 'Заявка от Клиент%сайта%' OR title ILIKE 'Заявка от Клиент +%') AND $4::text IS NOT NULL THEN $4 
                       ELSE title 
                     END,
                     updated_at = now()
                 WHERE id = $2 AND tenant_id = $3`,
                [newLeadStage.id, activeDeal.id, input.tenantId, updatedTitle ?? null],
              );

              await tx.query(
                `INSERT INTO deal_stage_history (tenant_id, deal_id, from_stage_id, to_stage_id, changed_by)
                 VALUES ($1, $2, $3, $4, NULL)`,
                [input.tenantId, activeDeal.id, currentStage.id, newLeadStage.id],
              );

              notifyDealStageChanged({
                tenantId: input.tenantId,
                dealId: activeDeal.id,
                stageId: newLeadStage.id,
              });

              const contactIdentifier =
                effectiveSenderPhone ||
                effectiveSenderEmail ||
                input.senderPhone ||
                input.senderEmail ||
                (contact && (contact.phone || contact.email)) ||
                (input.channel === "telegram" ? "Telegram" : input.channel === "whatsapp" ? "WhatsApp" : input.channel === "max" ? "MAX" : "мессенджер");

              await this.deals.createMessage(
                input.tenantId,
                activeDeal.id,
                "Система",
                {
                  source: "system",
                  direction: "neutral",
                  content: `Получены контактные данные клиента (${contactIdentifier}). Сделка автоматически переведена из этапа «Первый контакт» в «Новый лид».`,
                  channel: "system",
                  channel_account_id: input.channelAccountId,
                },
                "neutral",
              );
            }
          }
        }
      } else {
        const isSuppressed = await this.shouldSuppressDeal(tx, input.tenantId, contactId);
        const lastDeal = isSuppressed ? await this.findLastDeal(tx, input.tenantId, contactId) : null;

        if (isSuppressed && lastDeal !== null) {
          dealId = lastDeal.id;
          isNewDeal = false;
        } else {
          let pipelineId = await this.getFirstPipelineId(tx, input.tenantId);

          if (pipelineId === null) {
            pipelineId = await this.seedDefaultPipeline(tx, input.tenantId);
          }

          // Если у лида нет подтвержденных контактов для связи (телефон / email) —
          // обращение идёт в системный нулевой этап «Первый контакт» для квалификации AI-ботом.
          // Лиды с переданными контактами — сразу в «Новый лид».
          const hasContactDetails = Boolean(
            effectiveSenderPhone ||
            effectiveSenderEmail ||
            input.senderPhone ||
            input.senderEmail ||
            (contact && ((contact.phone && contact.phone.trim().length > 0) || (contact.email && contact.email.trim().length > 0)))
          );

          const targetStageName = hasContactDetails ? "Новый лид" : "Первый контакт";

          let stage = await tx.queryOne<{ id: string }>(
            `SELECT id FROM stages
             WHERE pipeline_id = $1 AND name = $2
             LIMIT 1`,
            [pipelineId, targetStageName],
          );

          // Fallback, если этап не найден
          if (!stage) {
            stage = await tx.queryOne<{ id: string }>(
              `SELECT id FROM stages
               WHERE pipeline_id = $1 AND is_won = false AND is_lost = false
               ORDER BY sort_order ASC
               LIMIT 1`,
              [pipelineId],
            );
          }

          if (stage === null) {
            throw new NotFoundError("No stage found for pipeline");
          }

          const createdBy = await this.findFallbackUserId(tx, input.tenantId);

          const phoneLabel = effectiveSenderPhone || (contact && contact.phone) || "";
          let dealTitle: string;
          const draftSuffix = input.isDraft ? " (Черновик)" : "";
          if (phoneLabel && (displayName.startsWith("Посетитель") || displayName.startsWith("Клиент") || displayName.includes("сайта ("))) {
            dealTitle = `Заявка от ${phoneLabel} (${this.channelLabel(input.channel)}${draftSuffix})`;
          } else {
            dealTitle = `Заявка от ${displayName} (${this.channelLabel(input.channel)}${draftSuffix})`;
          }

          const deal = await this.deals.createInTx(tx, input.tenantId, createdBy, {
            title: dealTitle,
            description: input.text?.trim() || "",
            budget: 0,
            currency: "RUB",
            pipeline_id: pipelineId,
            stage_id: stage.id,
            // Связь обязательна, а не для полноты карточки: `findActiveDeal`
            // ищет открытую сделку по `contact_id`, поэтому сделка без него
            // не находится, и каждое следующее сообщение клиента создавало
            // новую — канал плодил дубли.
            contact_id: contactId,
            chat_thread_id: effectiveThreadId,
            status: "active",
            source_widget_id: input.channel === "webchat" && input.channelAccountId ? input.channelAccountId : undefined,
            custom_fields: dealCustomFields,
            source_metadata: input.sourceMetadata,
          });

          dealId = deal.id;
          isNewDeal = true;
        }
      }

      const contentText =
        input.text.trim() ||
        (input.attachment
          ? input.attachmentType?.startsWith("image/")
            ? "Фотография"
            : "Вложение"
          : "");

      const externalMsgId =
        input.externalMessageId?.trim() ||
        (typeof input.sourceMetadata?.external_message_id === "string" ||
        typeof input.sourceMetadata?.external_message_id === "number"
          ? String(input.sourceMetadata.external_message_id).trim()
          : null) ||
        null;

      const mergedMetadata: Record<string, unknown> = {
        ...(input.sourceMetadata ?? {}),
        ...(input.isDraft ? { is_draft: true, draft_reason: "lead_salvage" } : {}),
        ...(externalMsgId ? { external_message_id: externalMsgId } : {}),
      };

      const messageCreatedAtIso =
        input.messageTimestamp instanceof Date
          ? input.messageTimestamp.toISOString()
          : typeof input.messageTimestamp === "string" && input.messageTimestamp.trim().length > 0
            ? input.messageTimestamp
            : null;

      // Защита от дублирования сообщений: сначала точный ключ external_message_id или exact attachment URL,
      // а текстовое окно 60 сек применяем только если у входящего или существующего сообщения нет external_message_id
      const existingMsg = await tx.queryOne<{ id: string }>(
        `SELECT id FROM deal_messages
         WHERE tenant_id = $1 AND deal_id = $2
           AND direction = 'inbound'
           AND channel = $5
           AND delivery_status <> 'failed'
           AND (
             ($6::text IS NOT NULL AND metadata->>'external_message_id' = $6)
             OR ($4::text IS NOT NULL AND attachment IS NOT NULL AND attachment = $4)
             OR (
               (
                 $6::text IS NULL
                 OR COALESCE(NULLIF(metadata->>'external_message_id', ''), '') = ''
               )
               AND content = $3
               AND (
                 ($7::timestamptz IS NOT NULL AND created_at >= $7::timestamptz - interval '60 seconds' AND created_at <= $7::timestamptz + interval '60 seconds')
                 OR ($7::timestamptz IS NULL AND created_at > now() - interval '60 seconds')
               )
             )
           )
         LIMIT 1`,
        [
          input.tenantId,
          dealId,
          contentText,
          input.attachment ?? null,
          input.channel,
          externalMsgId,
          messageCreatedAtIso,
        ],
      );

        // Вставляем входящее сообщение
        let inboundMessageId: string | null = null;
        let inboundMessageCreatedAt: string | null = null;
        if (!existingMsg) {
          const deliveryStatus = input.deliveryStatus ?? (input.attachment ? "received" : "neutral");
          const insertedMsg = await tx.queryOne<{ id: string; created_at: Date | string }>(
            `INSERT INTO deal_messages
               (tenant_id, deal_id, channel_account_id, source, direction, sender_name, content, channel, delivery_status, attachment, attachment_type, metadata, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, COALESCE($13::timestamptz, now()))
             RETURNING id, created_at`,
            [
              input.tenantId,
              dealId,
              nullIfBlank(input.channelAccountId),
              "client",
              "inbound",
              input.senderName,
              contentText,
              input.channel,
              deliveryStatus,
              input.attachment ?? null,
              input.attachmentType ?? null,
              JSON.stringify(mergedMetadata),
              messageCreatedAtIso,
            ],
          );
          if (insertedMsg?.id) {
            inboundMessageId = insertedMsg.id;
            inboundMessageCreatedAt =
              insertedMsg.created_at instanceof Date
                ? insertedMsg.created_at.toISOString()
                : String(insertedMsg.created_at);
          }
        }

        // Обновляем таймстамп активности сделки для поднятия в канбане/списке
        await tx.query(
          `UPDATE deals SET updated_at = now() WHERE id = $1 AND tenant_id = $2`,
          [dealId, input.tenantId],
        );

        return {
          contactId,
          dealId,
          isNewContact,
          isNewDeal,
          inboundMessageId,
          inboundMessageContent: contentText,
          inboundMessageCreatedAt,
        };
      });

      // Пушим событие о новом входящем сообщении в SSE-шину сразу после коммита
      if (result.inboundMessageId && result.dealId) {
        chatEventBus.emitChatEvent({
          type: "message_created",
          tenantId: input.tenantId,
          dealId: result.dealId,
          data: {
            id: result.inboundMessageId,
            deal_id: result.dealId,
            dealId: result.dealId,
            channel_account_id: nullIfBlank(input.channelAccountId),
            source: "client",
            direction: "inbound",
            sender_name: input.senderName,
            senderName: input.senderName,
            content: result.inboundMessageContent ?? "",
            channel: input.channel,
            attachment: input.attachment ?? null,
            attachmentType: input.attachmentType ?? null,
            delivery_status: input.deliveryStatus ?? (input.attachment ? "received" : "neutral"),
            created_at: result.inboundMessageCreatedAt ?? new Date().toISOString(),
            createdAt: result.inboundMessageCreatedAt ?? new Date().toISOString(),
          },
          timestamp: new Date().toISOString(),
        });
      }

      // Автоматический перевод иноязычного входящего сообщения запускается строго ПОСЛЕ коммита транзакции
      if (result.inboundMessageId && result.inboundMessageContent) {
        messageTranslationService.autoTranslateIfForeign({
          tenantId: input.tenantId,
          messageId: result.inboundMessageId,
          content: result.inboundMessageContent,
        });
      }

    // Фиксируем активность контакта (онлайн-присутствие)
    if (result.contactId) {
      void presenceService.recordContactActivity(input.tenantId, result.contactId, result.dealId);
    }

    // При ответе клиента все предшествующие исходящие сообщения считаются доставленными и прочитанными
    if (result.dealId) {
      void (async () => {
        try {
          const updated = await query<{ id: string }>(
            `UPDATE deal_messages
             SET delivery_status = 'read',
                 read_at = COALESCE(read_at, now()),
                 delivered_at = COALESCE(delivered_at, now())
             WHERE tenant_id = $1 AND deal_id = $2
               AND direction = 'outbound'
               AND delivery_status IN ('sent', 'delivered')
             RETURNING id`,
            [input.tenantId, result.dealId],
          );
          if (updated.length > 0) {
            chatEventBus.emitChatEvent({
              type: "delivery_updated",
              tenantId: input.tenantId,
              dealId: result.dealId,
              data: {
                messageIds: updated.map((m) => m.id),
                status: "read",
                readAt: new Date().toISOString(),
              },
              timestamp: new Date().toISOString(),
            });
          }
        } catch {}
      })();
    }

    // Асинхронные уведомления и выжимка только если создана или найдена сделка (не бот, не личный контакт)
    if (result.dealId) {
      if (matchedSessionId) {
        void attributionMatcherService.linkMatchedDeal(input.tenantId, matchedSessionId, result.dealId).catch(() => {});
      }
      void leadNotificationQueue.checkAndTriggerNotification(input.tenantId, result.dealId);

      // Мгновенные Web Push & In-App уведомления
      if (result.isNewDeal) {
        void notificationQueue.dispatchLeadCreated({
          tenantId: input.tenantId,
          dealId: result.dealId,
        });
        const dispatcher = ConversionDispatcherService.getInstance();
        void dispatcher.handleFirstMessage({
          tenantId: input.tenantId,
          dealId: result.dealId,
          channel: input.channel,
        });
        void dispatcher.handleDealCreated({
          tenantId: input.tenantId,
          dealId: result.dealId,
        });
      } else {
        const messageText = input.text.trim() || (input.attachment ? "Вложение" : "Входящее сообщение");
        void notificationQueue.dispatchMessageReceived({
          tenantId: input.tenantId,
          dealId: result.dealId,
          senderName: input.senderName,
          text: messageText,
          channel: input.channel,
        });
      }

      // Автоматическая генерация и синхронизация AI-выжимки в заметку сделки
      void getDealConversationSummary(input.tenantId, result.dealId).catch(() => {});
    }

    // Автоматическое кросс-канальное обогащение контакта по номеру телефона или MAX ID (Never invent)
    if (result.contactId) {
      const phoneCandidates = isMessengerWithProtocolPhone
        ? [verifiedChannelPhone]
        : [effectiveSenderPhone, contactPhonesFrom(enrichedInput)[0]?.number];
      const validPhone = phoneCandidates.find((p) => p && p.replace(/\D/g, "").length >= 10);
      if (validPhone) {
        const enrichService = new CrmEnrichmentService();
        void enrichService
          .enrichContact(input.tenantId, result.contactId, {
            phoneOverride: validPhone,
            channels: ["telegram", "max", "whatsapp"],
            dealId: result.dealId,
          })
          .catch(() => {
            // Ошибки провайдеров не влияют на создание сделки
          });
      } else if (input.channel === "max") {
        const enrichService = new CrmEnrichmentService();
        void enrichService
          .enrichContact(input.tenantId, result.contactId, {
            channels: ["max"],
            dealId: result.dealId,
            skipIfAlreadyChecked: true,
          })
          .catch(() => {
            // Ошибки провайдеров не влияют на создание сделки
          });
      }
    }

    return result;
  }

  /**
   * Saves AI agent reply messages to the deal timeline and sets pause if requested.
   */
  async saveAgentReply(input: {
    tenantId: string;
    dealId: string;
    reply: { messages: string[]; handoff_required?: boolean; session_pause?: boolean };
    channel: string;
    channelAccountId: string;
    senderName?: string;
  }): Promise<void> {
    for (const message of input.reply.messages) {
      const trimmed = message.trim();
      if (!trimmed) continue;

      // Дедупликация: исключаем повторную запись идентичного ответа AI в ту же сделку
      // в пределах 60 секунд, только если после него не пришло новое входящее сообщение клиента.
      const duplicate = await queryOne<{ id: string }>(
        `SELECT dm.id FROM deal_messages dm
         WHERE dm.tenant_id = $1 AND dm.deal_id = $2
           AND dm.direction = 'outbound'
           AND dm.source = 'ai'
           AND dm.content = $3
           AND dm.created_at >= now() - interval '60 seconds'
           AND NOT EXISTS (
             SELECT 1 FROM deal_messages inm
             WHERE inm.tenant_id = $1 AND inm.deal_id = $2
               AND inm.direction = 'inbound'
               AND inm.created_at > dm.created_at
           )
         LIMIT 1`,
        [input.tenantId, input.dealId, trimmed],
      );

      if (duplicate) {
        continue;
      }

      await this.deals.createMessage(
        input.tenantId,
        input.dealId,
        input.senderName ?? "AI-ассистент",
        {
          source: "ai",
          direction: "outbound",
          content: trimmed,
          channel: input.channel,
          channel_account_id: input.channelAccountId,
        },
        "sent",
      );
    }

    // Если запрошена пауза сессии (троллинг / спам) — замораживаем бота на 60 минут (если не выключен навсегда)
    if (input.reply.session_pause) {
      await query(
        `UPDATE deals
         SET ai_paused_until = CASE
               WHEN ai_paused_until IS NOT NULL AND ai_paused_until > '2090-01-01'::timestamptz THEN ai_paused_until
               ELSE now() + INTERVAL '60 minutes'
             END
         WHERE tenant_id = $1 AND id = $2`,
        [input.tenantId, input.dealId],
      );
    } else if (input.reply.handoff_required) {
      // При эскалации на человека замораживаем бота на 24 часа для работы оператора (если не выключен навсегда)
      await query(
        `UPDATE deals
         SET ai_paused_until = CASE
               WHEN ai_paused_until IS NOT NULL AND ai_paused_until > '2090-01-01'::timestamptz THEN ai_paused_until
               ELSE now() + INTERVAL '24 hours'
             END
         WHERE tenant_id = $1 AND id = $2`,
        [input.tenantId, input.dealId],
      );
    }
  }

  /**
   * Saves a manager reply to the deal timeline.
   */
  async saveManagerReply(input: {
    tenantId: string;
    dealId: string;
    content: string;
    channel: string;
    channelAccountId: string;
    senderName: string;
  }): Promise<void> {
    await this.deals.createMessage(input.tenantId, input.dealId, input.senderName, {
      source: "manager",
      direction: "outbound",
      content: input.content,
      channel: input.channel,
      channel_account_id: input.channelAccountId,
    });
  }

  /**
   * M5.3: Обработка исходящего сообщения оператора из нативного мессенджера (fromMe).
   * Сохраняет сообщение в таймлайне как sender: 'manager', direction: 'outbound'
   * и активирует AI Handoff на 30 минут (пауза бота).
   */
  async processNativeOutbound(input: {
    tenantId: string;
    channel: string;
    channelAccountId: string;
    chatId: string;
    text: string;
    senderName?: string;
    senderPhone?: string | null;
    peerUserId?: string | null;
    username?: string | null;
    pauseMinutes?: number;
    attachment?: string | null;
    attachmentType?: string | null;
    externalMessageId?: string;
    messageTimestamp?: Date | string;
    sourceMetadata?: Record<string, unknown>;
  }): Promise<{ dealId: string | null; messageId: string | null; pausedUntil: string | null }> {
    // Fallback через bridge для MAX выполняется вне открытой транзакции БД:
    // внешний HTTP-запрос никогда не удерживает коннект пула PostgreSQL.
    let maxFallbackDialog: { phone: string; userId?: string } | null = null;
    if (input.channel === "max" && input.channelAccountId && !input.senderPhone) {
      const existingByMax = await queryOne<{ id: string }>(
        `SELECT id FROM contacts
         WHERE tenant_id = $1 AND deleted_at IS NULL
           AND (
             custom_fields->>'max_chat_id' = $2
             OR ($3::text IS NOT NULL AND custom_fields->>'max_user_id' = $3)
             OR socials @> $4::jsonb
             OR ($3::text IS NOT NULL AND socials @> $5::jsonb)
           )
         LIMIT 1`,
        [
          input.tenantId,
          input.chatId,
          input.peerUserId ?? null,
          JSON.stringify([{ kind: "max", value: input.chatId }]),
          JSON.stringify([{ kind: "max", value: input.peerUserId ?? "" }]),
        ],
      );
      if (!existingByMax) {
        try {
          const accRow = await queryOne<{ credentials: Record<string, unknown> | null }>(
            `SELECT credentials FROM channel_accounts
             WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
            [input.tenantId, input.channelAccountId],
          );
          const provider = String(accRow?.credentials?.provider ?? accRow?.credentials?.adapter ?? "");
          if (provider === "native-ts" || provider === "ts") {
            const { messagingRegistry } = await import("../messaging/messaging-registry.js");
            const profileRes = await messagingRegistry
              .getMaxTsAdapter()
              .lookupProfileByUserId(input.tenantId, input.channelAccountId, input.peerUserId, input.chatId);
            if (profileRes.exists && profileRes.phone) {
              maxFallbackDialog = { phone: profileRes.phone, userId: profileRes.userId };
            }
          } else {
            const bridge = new MaxBridgeService();
            const dialogsResp = await bridge.getPrivateDialogs({
              botId: input.channelAccountId,
              dialogLimit: 30,
              messageLimit: 1,
            });
            if (dialogsResp.ok && Array.isArray(dialogsResp.dialogs)) {
              const foundDialog = dialogsResp.dialogs.find(
                (d) => d.chatId === input.chatId || (input.peerUserId && d.userId === input.peerUserId),
              );
              if (foundDialog?.phone) {
                maxFallbackDialog = { phone: foundDialog.phone, userId: foundDialog.userId };
              }
            }
          }
        } catch {
          // best-effort lookup
        }
      }
    }

    const txResult = await transaction(async (tx) => {
      let contact = await this.findContact(tx, input.tenantId, {
        tenantId: input.tenantId,
        channel: input.channel,
        channelAccountId: input.channelAccountId,
        chatId: input.chatId,
        text: input.text,
        senderName: input.senderName ?? "Менеджер",
        senderPhone: input.senderPhone ?? undefined,
        senderTelegramChatId: input.channel === "telegram" ? input.chatId : undefined,
        profile: {
          username: input.username ?? undefined,
          phone: input.senderPhone ?? undefined,
        },
      });

      // Специфичный поиск контакта для MAX: по custom_fields (max_chat_id, max_user_id) и по socials
      if (!contact && input.channel === "max") {
        contact = await tx.queryOne<ExistingContact>(
          `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
           WHERE tenant_id = $1 AND deleted_at IS NULL
             AND (
               custom_fields->>'max_chat_id' = $2
               OR ($3::text IS NOT NULL AND custom_fields->>'max_user_id' = $3)
               OR socials @> $4::jsonb
               OR ($3::text IS NOT NULL AND socials @> $5::jsonb)
             )
           LIMIT 1`,
          [
            input.tenantId,
            input.chatId,
            input.peerUserId ?? null,
            JSON.stringify([{ kind: "max", value: input.chatId }]),
            JSON.stringify([{ kind: "max", value: input.peerUserId ?? "" }]),
          ],
        );
      }

      // Применяем предварительно найденный вне транзакции телефон из MAX bridge
      if (!contact && maxFallbackDialog) {
        contact = await this.findContactByPhone(tx, input.tenantId, maxFallbackDialog.phone);
      }

      if (!contact) {
        return { dealId: null, messageId: null, pausedUntil: null };
      }

      // Личные исходящие сообщения из нативного мессенджера (оператор общается с семьей/друзьями)
      if (contact.is_personal) {
        return { dealId: null, messageId: null, pausedUntil: null };
      }

      // Привязываем max_chat_id, max_user_id, socials и enrichment.channels.max к контакту
      if (input.channel === "max" && input.chatId) {
        await bindMaxContactIdentityInTx(tx, {
          tenantId: input.tenantId,
          contactId: contact.id,
          chatId: input.chatId,
          userId: maxFallbackDialog?.userId || input.peerUserId || null,
          username: input.username ?? null,
          phone: maxFallbackDialog?.phone || input.senderPhone || contact.phone || null,
        });
      }

      const activeDeal =
        (await this.findActiveDeal(tx, input.tenantId, contact.id)) ??
        (await this.findLastDeal(tx, input.tenantId, contact.id));

      if (activeDeal === null) {
        return { dealId: null, messageId: null, pausedUntil: null };
      }

      const contentText =
        input.text.trim() ||
        (input.attachment
          ? input.attachmentType?.startsWith("image/")
            ? "Фотография"
            : "Вложение"
          : "");

      const externalMsgId = input.externalMessageId?.trim() || null;
      const messageCreatedAtIso =
        input.messageTimestamp instanceof Date
          ? input.messageTimestamp.toISOString()
          : typeof input.messageTimestamp === "string" && input.messageTimestamp.trim().length > 0
            ? input.messageTimestamp
            : null;
      const mediaPrefix = input.attachmentType?.split("/")[0]?.trim().toLowerCase() || "";
      const isGenericMediaEcho =
        Boolean(input.attachment) &&
        (contentText === "" ||
          /^(фотография|вложение|\[фото\]|\[видео\]|\[аудио\]|\[голосовое\]|\[файл\]|\[документ\]|\[файл:\s*.+\])$/i.test(
            contentText,
          ));

      // Дедупликация исходящих сообщений: по external_message_id / вложению,
      // по тексту в окне 60 секунд или по эхо-вложению с generic-подписью того же типа медиа
      // (когда сообщение ушло из CRM с именем файла и вернулось из мессенджера как «Фотография»/«Вложение»).
      const existingOutbound = await tx.queryOne<{ id: string }>(
        `SELECT id FROM deal_messages
         WHERE tenant_id = $1 AND deal_id = $2
           AND direction = 'outbound'
           AND channel = $5
           AND delivery_status <> 'failed'
           AND (
             ($6::text IS NOT NULL AND metadata->>'external_message_id' = $6)
             OR ($4::text IS NOT NULL AND attachment IS NOT NULL AND attachment = $4)
             OR (
               (
                 $6::text IS NULL
                 OR COALESCE(NULLIF(metadata->>'external_message_id', ''), '') = ''
               )
               AND content = $3
               AND (
                 ($7::timestamptz IS NOT NULL AND created_at >= $7::timestamptz - interval '60 seconds' AND created_at <= $7::timestamptz + interval '60 seconds')
                 OR ($7::timestamptz IS NULL AND created_at >= now() - interval '60 seconds')
               )
             )
             OR (
               $9::boolean = true
               AND attachment IS NOT NULL
               AND COALESCE(NULLIF(metadata->>'external_message_id', ''), '') = ''
               AND (
                 $8::text = ''
                 OR COALESCE(attachment_type, '') = ''
                 OR lower(split_part(attachment_type, '/', 1)) = $8::text
                 OR (
                   $8::text NOT IN ('image', 'video', 'audio')
                   AND lower(split_part(COALESCE(attachment_type, ''), '/', 1)) NOT IN ('image', 'video', 'audio')
                 )
               )
               AND (
                 ($7::timestamptz IS NOT NULL AND created_at >= $7::timestamptz - interval '60 seconds' AND created_at <= $7::timestamptz + interval '60 seconds')
                 OR ($7::timestamptz IS NULL AND created_at >= now() - interval '60 seconds')
               )
             )
           )
         ORDER BY created_at DESC LIMIT 1`,
        [
          input.tenantId,
          activeDeal.id,
          contentText,
          input.attachment ?? null,
          input.channel,
          externalMsgId,
          messageCreatedAtIso,
          mediaPrefix,
          isGenericMediaEcho,
        ],
      );

      if (existingOutbound) {
        if (externalMsgId !== null) {
          await tx.query(
            `UPDATE deal_messages
             SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{external_message_id}', to_jsonb($3::text), true)
             WHERE tenant_id = $1 AND id = $2
               AND COALESCE(NULLIF(metadata->>'external_message_id', ''), '') = ''`,
            [input.tenantId, existingOutbound.id, externalMsgId],
          );
        }

        // Убеждаемся, что при повторном событии или дубле сделка и контакт гарантированно остаются на паузе
        await tx.query(
          `UPDATE deals
           SET ai_paused_until = '9999-12-31 23:59:59+00'::timestamptz,
               custom_fields = jsonb_set(
                 COALESCE(custom_fields, '{}'::jsonb),
                 '{ai_paused_reason}',
                 to_jsonb($3::text),
                 true
               ),
               updated_at = now()
           WHERE tenant_id = $1 AND (id = $2 OR ($4::uuid IS NOT NULL AND contact_id = $4::uuid AND deleted_at IS NULL))`,
          [input.tenantId, activeDeal.id, "messenger_takeover", contact.id],
        );

        return {
          dealId: activeDeal.id,
          messageId: existingOutbound.id,
          pausedUntil: null,
          inserted: false,
          contentText,
          createdAt: null as string | null,
        };
      }

      // При ответе оператора из нативного мессенджера (fromMe) ставим AI на бессрочную паузу (ручной перехват)
      // до явного возобновления оператором («Снять с паузы» в CRM).
      const pauseRes = await tx.queryOne<{ paused_until: string }>(
        `UPDATE deals
         SET ai_paused_until = '9999-12-31 23:59:59+00'::timestamptz,
             custom_fields = jsonb_set(
               COALESCE(custom_fields, '{}'::jsonb),
               '{ai_paused_reason}',
               to_jsonb($3::text),
               true
             ),
             updated_at = now()
         WHERE tenant_id = $1 AND (id = $2 OR ($4::uuid IS NOT NULL AND contact_id = $4::uuid AND deleted_at IS NULL))
         RETURNING ai_paused_until::text AS paused_until`,
        [input.tenantId, activeDeal.id, "messenger_takeover", contact.id],
      );

      const mergedOutboundMetadata: Record<string, unknown> = {
        ...(input.sourceMetadata ?? {}),
        ...(externalMsgId ? { external_message_id: externalMsgId } : {}),
      };

      const msgRes = await tx.queryOne<{ id: string; created_at: Date | string }>(
        `INSERT INTO deal_messages
           (tenant_id, deal_id, channel_account_id, source, direction, sender_name, content, channel, delivery_status, attachment, attachment_type, metadata, created_at)
         VALUES ($1, $2, $3, 'manager', 'outbound', $4, $5, $6, 'sent', $7, $8, $9::jsonb, COALESCE($10::timestamptz, now()))
         RETURNING id, created_at`,
        [
          input.tenantId,
          activeDeal.id,
          nullIfBlank(input.channelAccountId),
          input.senderName ?? "Менеджер",
          contentText,
          input.channel,
          input.attachment ?? null,
          input.attachmentType ?? null,
          JSON.stringify(mergedOutboundMetadata),
          messageCreatedAtIso,
        ],
      );

      return {
        dealId: activeDeal.id,
        messageId: msgRes?.id ?? null,
        pausedUntil: pauseRes?.paused_until ?? null,
        inserted: Boolean(msgRes?.id),
        contentText,
        createdAt:
          msgRes?.created_at instanceof Date
            ? msgRes.created_at.toISOString()
            : msgRes?.created_at
              ? String(msgRes.created_at)
              : null,
      };
    });

    if (txResult.inserted && txResult.dealId && txResult.messageId) {
      chatEventBus.emitChatEvent({
        type: "message_created",
        tenantId: input.tenantId,
        dealId: txResult.dealId,
        data: {
          id: txResult.messageId,
          deal_id: txResult.dealId,
          dealId: txResult.dealId,
          channel_account_id: nullIfBlank(input.channelAccountId),
          source: "manager",
          direction: "outbound",
          sender_name: input.senderName ?? "Менеджер",
          senderName: input.senderName ?? "Менеджер",
          content: txResult.contentText ?? input.text,
          channel: input.channel,
          attachment: input.attachment ?? null,
          attachmentType: input.attachmentType ?? null,
          delivery_status: "sent",
          created_at: txResult.createdAt ?? new Date().toISOString(),
          createdAt: txResult.createdAt ?? new Date().toISOString(),
        },
        timestamp: new Date().toISOString(),
      });
    }

    return {
      dealId: txResult.dealId,
      messageId: txResult.messageId,
      pausedUntil: txResult.pausedUntil,
    };
  }

  /** То же для уже существующего контакта — из его записи, а не из профиля. */
  private contactDisplayName(contact: ExistingContact): string {
    const full = [contact.first_name ?? "", contact.last_name ?? ""].filter(Boolean).join(" ").trim();
    return full === "" ? UNKNOWN_CONTACT_NAME : full;
  }

  private async findContact(
    tx: TransactionClient,
    tenantId: string,
    input: InboundMessageInput,
  ): Promise<ExistingContact | null> {
    // Дедупликация и сопоставление контакта для MAX (по chat_id, peerUserId, chatThreadId, messenger_id, socials)
    if (input.channel === "max" || input.peerUserId || input.chatThreadId) {
      const maxIds: string[] = [];
      if (input.chatId) maxIds.push(input.chatId.trim());
      if (input.chatThreadId && !maxIds.includes(input.chatThreadId.trim())) maxIds.push(input.chatThreadId.trim());
      if (input.peerUserId && !maxIds.includes(input.peerUserId.trim())) maxIds.push(input.peerUserId.trim());

      for (const maxId of maxIds) {
        if (!maxId) continue;
        const byMax = await tx.queryOne<ExistingContact>(
          `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
           WHERE tenant_id = $1
             AND deleted_at IS NULL
             AND (
               custom_fields->>'max_chat_id' = $2
               OR custom_fields->>'max_user_id' = $2
               OR messenger_id = $2
               OR socials @> $3::jsonb
             )
           LIMIT 1`,
          [tenantId, maxId, JSON.stringify([{ kind: "max", value: maxId }])],
        );
        if (byMax !== null) return byMax;
      }
    }

    if (input.senderTelegramChatId !== undefined && input.senderTelegramChatId.length > 0) {
      const byChatId = await tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1 AND telegram_chat_id = $2 AND deleted_at IS NULL LIMIT 1`,
        [tenantId, Number(input.senderTelegramChatId)],
      );
      if (byChatId !== null) return byChatId;

      // Если контакт с таким telegram_chat_id был ранее soft-deleted,
      // но клиент снова написал нам — восстанавливаем контакт, чтобы не терять историю, телефон и не плодить дубликаты
      const deletedContact = await tx.queryOne<{ id: string }>(
        `SELECT id FROM contacts
         WHERE tenant_id = $1 AND telegram_chat_id = $2 AND deleted_at IS NOT NULL
         ORDER BY updated_at DESC LIMIT 1`,
        [tenantId, Number(input.senderTelegramChatId)],
      );
      if (deletedContact) {
        await tx.query(
          `UPDATE contacts SET deleted_at = NULL, updated_at = now() WHERE id = $1 AND tenant_id = $2`,
          [deletedContact.id, tenantId],
        );
        const restored = await tx.queryOne<ExistingContact>(
          `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts WHERE id = $1 AND tenant_id = $2`,
          [deletedContact.id, tenantId],
        );
        if (restored) return restored;
      }
    }

    // Дедупликация по telegram_username и соцсетям
    const candidateUsername = (input.profile?.username || input.senderTelegramUsername || input.senderUsername)?.replace(/^@/, "").trim();
    if (candidateUsername !== undefined && candidateUsername.length > 0) {
      const byUsername = await tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1
           AND deleted_at IS NULL
           AND (
             telegram_username ILIKE $2
             OR socials @> $3::jsonb
             OR socials @> $4::jsonb
           )
         LIMIT 1`,
        [tenantId, candidateUsername, JSON.stringify([{ value: `@${candidateUsername}` }]), JSON.stringify([{ value: candidateUsername }])],
      );
      if (byUsername !== null) return byUsername;
    }

    const verifiedLookupPhone =
      extractPhoneNumber(input.senderPhone) || extractPhoneNumber(input.profile?.phone);
    const phoneToSearch = MESSENGER_IDENTITY_CHANNELS.has(input.channel)
      ? verifiedLookupPhone
      : (verifiedLookupPhone ||
          extractSelfPhoneFromText(input.text, {
            selfFirstName: input.profile?.firstName || input.senderName,
          }));
    if (phoneToSearch !== undefined && phoneToSearch !== null && phoneToSearch.length > 0) {
      const byPhone = await this.findContactByPhone(tx, tenantId, phoneToSearch);
      if (byPhone !== null) return byPhone;
    }

    const emailToSearch = input.senderEmail || extractEmailAddress(input.text);
    if (emailToSearch !== undefined && emailToSearch !== null && emailToSearch.trim().length > 0) {
      const cleanEmail = emailToSearch.trim().toLowerCase();
      const byEmail = await tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1 AND deleted_at IS NULL AND lower(email) = $2
         LIMIT 1`,
        [tenantId, cleanEmail],
      );
      if (byEmail !== null) return byEmail;
    }

    // Идентификатор чата проверяется как номер телефона только для WhatsApp (где chatId — реальный номер)
    if (input.channel === "whatsapp" || input.chatId.startsWith("+")) {
      const byChatIdAsPhone = await this.findContactByPhone(tx, tenantId, input.chatId);
      if (byChatIdAsPhone !== null) return byChatIdAsPhone;
    }

    // Идентификация посетителя веб-чата и связывание сессий при переходе в Telegram/WhatsApp
    let siteVisitorIdFromText: string | undefined;
    if (input.text) {
      const match =
        input.text.match(/(?:site|ref)_([a-zA-Z0-9_-]+)/) ||
        input.text.match(/(?:код|code)[:\s]*(vx-[a-z0-9]{4,6})/i) ||
        input.text.match(/\b(vx-[a-z0-9]{4,6})\b/i);
      if (match) {
        siteVisitorIdFromText = (match[1] || match[0]).toLowerCase();
      }
    }

    const effectiveVisitorId =
      input.visitorId ||
      (input.channel === "webchat" ? input.chatId : undefined) ||
      siteVisitorIdFromText;

    if (effectiveVisitorId !== undefined && effectiveVisitorId.length > 0) {
      const byVisitorId = await tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1
           AND deleted_at IS NULL
           AND (
             custom_fields->>'webchat_visitor_id' = $2
             OR (jsonb_typeof(custom_fields->'visitor_ids') = 'array' AND custom_fields->'visitor_ids' @> $4::jsonb)
             OR socials @> $3::jsonb
           )
         LIMIT 1`,
        [tenantId, effectiveVisitorId, JSON.stringify([{ kind: "other", value: effectiveVisitorId }]), JSON.stringify([effectiveVisitorId])],
      );
      if (byVisitorId !== null) return byVisitorId;
    }

    // Поиск по Яндекс ID (yandexuid — общая авторизационная кука сервисов Яндекса)
    if (input.yandexuid !== undefined && input.yandexuid.length > 0) {
      const byYandex = await tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1
           AND deleted_at IS NULL
           AND (
             custom_fields->>'yandexuid' = $2
             OR custom_fields->'analytics'->>'yandexuid' = $2
           )
         LIMIT 1`,
        [tenantId, input.yandexuid],
      );
      if (byYandex !== null) return byYandex;
    }

    // Поиск по сквозным идентификаторам веб-аналитики (Яндекс.Метрика, GA4, Meta, Top.Mail.ru)
    if (input.ymUid !== undefined && input.ymUid.length > 0) {
      const byYm = await tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1
           AND deleted_at IS NULL
           AND custom_fields->>'ym_uid' = $2
         LIMIT 1`,
        [tenantId, input.ymUid],
      );
      if (byYm !== null) return byYm;
    }

    if (input.gaId !== undefined && input.gaId.length > 0) {
      const byGa = await tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1
           AND deleted_at IS NULL
           AND custom_fields->>'ga_id' = $2
         LIMIT 1`,
        [tenantId, input.gaId],
      );
      if (byGa !== null) return byGa;
    }

    if (input.fbId !== undefined && input.fbId.length > 0) {
      const byFb = await tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1
           AND deleted_at IS NULL
           AND custom_fields->>'fb_id' = $2
         LIMIT 1`,
        [tenantId, input.fbId],
      );
      if (byFb !== null) return byFb;
    }

    if (input.tmrLvid !== undefined && input.tmrLvid.length > 0) {
      const byTmr = await tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1
           AND deleted_at IS NULL
           AND (
             custom_fields->>'tmr_lvid' = $2
             OR custom_fields->'analytics'->>'tmr_lvid' = $2
           )
         LIMIT 1`,
        [tenantId, input.tmrLvid],
      );
      if (byTmr !== null) return byTmr;
    }

    // Поиск по рекламным Click ID (yclid, gclid, vkclid)
    if (input.clickIds && Object.keys(input.clickIds).length > 0) {
      for (const [key, val] of Object.entries(input.clickIds)) {
        if (val && typeof val === "string" && val.length > 0) {
          const byClick = await tx.queryOne<ExistingContact>(
            `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
             WHERE tenant_id = $1
               AND deleted_at IS NULL
               AND (
                 custom_fields->'click_ids'->>$2 = $3
                 OR custom_fields->>$2 = $3
               )
             LIMIT 1`,
            [tenantId, key, val],
          );
          if (byClick !== null) return byClick;
        }
      }
    }

    // Поиск по аппаратному цифровому отпечатку устройства (device_fingerprint)
    if (input.deviceFingerprint !== undefined && input.deviceFingerprint.length > 0 && input.deviceFingerprint !== "dfp_fallback") {
      const byFp = await tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1
           AND deleted_at IS NULL
           AND custom_fields->>'device_fingerprint' = $2
         LIMIT 1`,
        [tenantId, input.deviceFingerprint],
      );
      if (byFp !== null) return byFp;
    }

    return null;
  }

  /**
   * Поиск по любому номеру контакта, а не только по основному.
   *
   * Клиент звонит со второго номера так же часто, как с первого. Поддерживает
   * сопоставление номеров с кодом страны (+7/8/7), без знака плюса и по последним 10 цифрам.
   */
  private async findContactByPhone(
    tx: TransactionClient,
    tenantId: string,
    phone: string,
  ): Promise<ExistingContact | null> {
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 10) {
      return tx.queryOne<ExistingContact>(
        `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
         WHERE tenant_id = $1
           AND deleted_at IS NULL
           AND (phone = $2 OR additional_phones @> $3::jsonb)
         LIMIT 1`,
        [tenantId, phone, JSON.stringify([{ number: phone }])],
      );
    }

    const last10 = digits.slice(-10);
    const withPlus = `+${digits}`;
    const altWith8 = digits.length === 11 && digits.startsWith("7") ? `8${digits.slice(1)}` : digits;
    const altWith7 = digits.length === 11 && digits.startsWith("8") ? `7${digits.slice(1)}` : digits;

    return tx.queryOne<ExistingContact>(
      `SELECT ${EXISTING_CONTACT_COLUMNS} FROM contacts
       WHERE tenant_id = $1
         AND deleted_at IS NULL
         AND (
           phone IN ($2, $3, $4, $5)
           OR additional_phones @> $6::jsonb
           OR additional_phones @> $7::jsonb
           OR additional_phones @> $8::jsonb
           OR right(regexp_replace(phone, '\\D', '', 'g'), 10) = $9
         )
       LIMIT 1`,
      [
        tenantId,
        withPlus,
        digits,
        altWith8,
        altWith7,
        JSON.stringify([{ number: withPlus }]),
        JSON.stringify([{ number: digits }]),
        JSON.stringify([{ number: altWith8 }]),
        last10,
      ],
    );
  }

  private async findActiveDeal(
    tx: TransactionClient,
    tenantId: string,
    contactId: string,
    chatThreadId?: string,
    sourceWidgetId?: string,
  ): Promise<{ id: string } | null> {
    const threadId = chatThreadId?.trim() || null;
    const rawWidgetId = sourceWidgetId?.trim() || "";
    const widgetId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawWidgetId)
      ? rawWidgetId
      : null;
    const row = await tx.queryOne<{
      id: string;
      stage_name: string;
      pipeline_id: string;
      is_stale_first_contact: boolean;
    }>(
      `SELECT d.id, s.name as stage_name, d.pipeline_id,
              (s.name = 'Первый контакт' AND d.updated_at < now() - INTERVAL '5 days') as is_stale_first_contact
       FROM deals d
       JOIN stages s ON s.id = d.stage_id
       WHERE d.tenant_id = $1
         AND (
           ($3::text IS NOT NULL AND d.chat_thread_id = $3)
           OR (
             d.contact_id = $2
             AND (d.status IS NULL OR d.status != 'duplicate')
             AND ($4::uuid IS NULL OR d.source_widget_id IS NULL OR d.source_widget_id = $4::uuid)
           )
         )
         AND d.deleted_at IS NULL
         AND d.closed_at IS NULL
         AND s.is_won = false
         AND s.is_lost = false
       ORDER BY
         (CASE WHEN $3::text IS NOT NULL AND d.chat_thread_id = $3 THEN 0 ELSE 1 END),
         (CASE WHEN $4::uuid IS NOT NULL AND d.source_widget_id = $4::uuid THEN 0 ELSE 1 END),
         d.created_at DESC
       LIMIT 1`,
      [tenantId, contactId, threadId, widgetId],
    );

    if (row && row.is_stale_first_contact) {
      // Истёк 5-дневный срок ожидания контакта для анонимной сделки веб-чата:
      // закрываем сделку как нереализованную и не возвращаем её как активную.
      const lostStage = await tx.queryOne<{ id: string }>(
        `SELECT id FROM stages
         WHERE pipeline_id = $1 AND is_lost = true
         ORDER BY sort_order DESC
         LIMIT 1`,
        [row.pipeline_id],
      );

      if (lostStage) {
        await tx.query(
          `UPDATE deals
           SET stage_id = $1, closed_at = now(), updated_at = now()
           WHERE id = $2 AND tenant_id = $3`,
          [lostStage.id, row.id, tenantId],
        );

        await this.deals.createMessage(
          tenantId,
          row.id,
          "Система",
          {
            source: "system",
            direction: "neutral",
            content: "Сделка автоматически закрыта: истёк срок ожидания контакта (5 суток без активности).",
            channel: "system",
          },
          "neutral",
        );
      }

      return null;
    }

    if (row) {
      // Продлеваем активность сделки при любом повторном обращении
      await tx.query(
        `UPDATE deals SET updated_at = now() WHERE id = $1 AND tenant_id = $2`,
        [row.id, tenantId],
      );
    }

    return row ? { id: row.id } : null;
  }

  /**
   * Проверяет, включено ли подавление создания сделок для контакта.
   */
  private async shouldSuppressDeal(
    tx: TransactionClient,
    tenantId: string,
    contactId: string,
  ): Promise<boolean> {
    const row = await tx.queryOne<{ suppress_deal_creation: boolean }>(
      `SELECT suppress_deal_creation FROM contacts
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [tenantId, contactId],
    );
    return row?.suppress_deal_creation ?? false;
  }

  /**
   * Ищет последнюю сделку контакта (включая завершённые), чтобы привязать сообщение
   * без создания новой сделки-спама при активном suppress_deal_creation.
   */
  private async findLastDeal(
    tx: TransactionClient,
    tenantId: string,
    contactId: string,
  ): Promise<{ id: string } | null> {
    const row = await tx.queryOne<{ id: string }>(
      `SELECT id FROM deals
       WHERE tenant_id = $1 AND contact_id = $2 AND deleted_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [tenantId, contactId],
    );
    return row;
  }

  private async getFirstPipelineId(
    tx: TransactionClient,
    tenantId: string,
  ): Promise<string | null> {
    const row = await tx.queryOne<{ id: string }>(
      `SELECT id FROM pipelines WHERE tenant_id = $1 ORDER BY sort_order ASC, created_at ASC LIMIT 1`,
      [tenantId],
    );
    return row?.id ?? null;
  }

  private async seedDefaultPipeline(
    tx: TransactionClient,
    tenantId: string,
  ): Promise<string> {
    const pipeline = await tx.queryOneOrThrow<{ id: string }>(
      `INSERT INTO pipelines (tenant_id, name, sort_order) VALUES ($1, $2, 0) RETURNING id`,
      [tenantId, "Основная"],
    );

    for (let index = 0; index < DEFAULT_STAGES.length; index++) {
      const stage = DEFAULT_STAGES[index];
      if (stage === undefined) continue;
      await tx.query(
        `INSERT INTO stages (pipeline_id, name, sort_order, is_won, is_lost, is_system, color)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [pipeline.id, stage.name, index, stage.isWon, stage.isLost, stage.isSystem, stage.color],
      );
    }

    return pipeline.id;
  }

  private async findFallbackUserId(tx: TransactionClient, tenantId: string): Promise<string> {
    const row = await tx.queryOne<{ id: string }>(
      `SELECT id FROM users WHERE tenant_id = $1 AND deleted_at IS NULL AND activated_at IS NOT NULL ORDER BY created_at ASC LIMIT 1`,
      [tenantId],
    );

    if (row === null) {
      throw new NotFoundError("No active user found in tenant to assign as deal creator");
    }

    return row.id;
  }

  private channelLabel(channel: string): string {
    const labels: Record<string, string> = {
      telegram: "Telegram",
      whatsapp: "WhatsApp",
      max: "MAX",
      avito: "Avito",
      webchat: "Онлайн-чат",
      instagram: "Instagram",
      phone: "Телефон",
      email: "Email",
    };
    return labels[channel] ?? channel;
  }
}
