import { query, queryOne, runWithTenantContext } from "../../db/client.js";
import type {
  IMessagingAdapter,
  SendMessageParams,
  SentMessageResult,
  IncomingEvent,
  Unsubscribe,
  OutboundAttachment,
} from "./adapters/IMessagingAdapter.js";
import { MaxBridgeAdapter } from "./adapters/max/MaxBridgeAdapter.js";
import { MaxTsAdapter } from "./adapters/max/MaxTsAdapter.js";
import { MaxGreenApiAdapter } from "./adapters/max/MaxGreenApiAdapter.js";
import type { ChannelProfile, CrmPipelineService } from "../crm/crm-pipeline.service.js";
import type { OutboundSender, OutboundMessage, OutboundSendResult } from "../channels/outbound-registry.js";
import { resolveOutboundMedia, isMeaningfulCaption } from "../channels/media-resolver.js";
import { normalizeMaxPhone, syncMaxContactIdentityFromDialog } from "../channels/max-identity.js";
import { AgentPipelineService } from "../ai/agent-pipeline.service.js";
import { mediaEnrichmentService } from "../crm/media/media-enrichment.service.js";
import {
  buildMaxAttachmentMetadata,
  maxAttachmentDefaultLabel,
  maxAttachmentExternalId,
  storeMaxMessageAttachments,
} from "../channels/max-attachments.js";
import { MaxService } from "../../services/max.service.js";

// ---------------------------------------------------------------------------
// MessagingRegistry — Центральный реестр и диспетчер адаптеров мессенджеров.
//
// Управляет жизненным циклом и маршрутизацией адаптеров:
//   - MaxBridgeAdapter (существующий sidecar PyMax / voxly-max-bridge:latest)
//   - MaxTsAdapter (нативный TypeScript WebSocket клиент по спецификации v11)
//   - MaxGreenApiAdapter (REST API шлюз GREEN-API для корпоративных SLA)
//
// Маршрутизирует исходящие сообщения и автоматически направляет входящие
// сообщения в CrmPipelineService с изоляцией tenant_id.
// ---------------------------------------------------------------------------

export class MessagingRegistry {
  private readonly adapters = new Map<string, IMessagingAdapter>();
  private readonly maxTsAdapter = new MaxTsAdapter();
  private crmPipeline: CrmPipelineService | null = null;
  private readonly eventUnsubscribers: Unsubscribe[] = [];

  constructor(crmPipeline?: CrmPipelineService) {
    if (crmPipeline) {
      this.crmPipeline = crmPipeline;
    }
    this.initDefaultAdapters();
  }

  private initDefaultAdapters() {
    this.registerAdapter(new MaxBridgeAdapter());
    this.registerAdapter(this.maxTsAdapter);
    this.registerAdapter(new MaxGreenApiAdapter());
  }

  getMaxTsAdapter(): MaxTsAdapter {
    return this.maxTsAdapter;
  }

  async start(): Promise<void> {
    await this.maxTsAdapter.startAllNativeSessions();
  }

  private async getCrmPipeline(): Promise<CrmPipelineService> {
    if (!this.crmPipeline) {
      const { CrmPipelineService } = await import("../crm/crm-pipeline.service.js");
      this.crmPipeline = new CrmPipelineService();
    }
    return this.crmPipeline;
  }

  /**
   * Регистрация адаптера в реестре с автоподпиской на входящие события
   */
  registerAdapter(adapter: IMessagingAdapter): void {
    const key = `${adapter.channel}:${adapter.providerName}`;
    this.adapters.set(key, adapter);

    // Подписка на входящие события для передачи в пайплайн CRM
    const unsubscribe = adapter.subscribeToEvents((event: IncomingEvent) => {
      this.handleIncomingEvent(event).catch(() => {});
    });
    this.eventUnsubscribers.push(unsubscribe);
  }

  /**
   * Получение адаптера по каналу и имени провайдера
   */
  getAdapter(channel: string, providerName: string): IMessagingAdapter | undefined {
    return this.adapters.get(`${channel}:${providerName}`);
  }

  /**
   * Резолвинг адаптера для конкретного подключенного аккаунта.
   * Выбирает провайдер на основе настроек в channel_accounts.credentials:
   *   - credentials.provider === 'native-ts' -> MaxTsAdapter
   *   - credentials.provider === 'green-api' -> MaxGreenApiAdapter
   *   - default -> MaxBridgeAdapter (обратная совместимость)
   */
  async resolveAdapterForAccount(
    tenantId: string,
    channelAccountId: string,
    channel: string,
  ): Promise<IMessagingAdapter | undefined> {
    if (channel !== "max") {
      return undefined;
    }

    const account = await queryOne<{
      credentials?: {
        provider?: string;
        adapter?: string;
      };
    }>(
      `SELECT credentials FROM channel_accounts
       WHERE tenant_id = $1 AND id = $2 AND channel = $3 AND deleted_at IS NULL`,
      [tenantId, channelAccountId, channel],
    );

    const provider = account?.credentials?.provider || account?.credentials?.adapter;
    if (provider === "native-ts" || provider === "ts") {
      return this.getAdapter("max", "max-native-ts");
    }
    if (provider === "green-api" || provider === "greenapi") {
      return this.getAdapter("max", "max-green-api");
    }

    // По умолчанию для существующих аккаунтов MAX используется max-bridge
    return this.getAdapter("max", "max-bridge");
  }

  /**
   * Универсальная отправка сообщения через IMessagingAdapter
   */
  async sendMessage(params: SendMessageParams): Promise<SentMessageResult> {
    const adapter = await this.resolveAdapterForAccount(
      params.tenantId,
      params.channelAccountId,
      "max",
    );

    if (!adapter) {
      return {
        ok: false,
        error: `Не найден адаптер для аккаунта ${params.channelAccountId}`,
      };
    }

    return adapter.sendMessage(params);
  }

  private async persistMaxTranscription(
    tenantId: string,
    externalMessageId: string,
    text: string,
  ): Promise<void> {
    const cleanText = text.trim();
    if (!cleanText || !externalMessageId) return;
    await runWithTenantContext(tenantId, () =>
      query(
        `UPDATE deal_messages
         SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{transcript}', $3::jsonb, true)
         WHERE tenant_id = $1
           AND channel = 'max'
           AND (
             metadata->>'external_message_id' = $2
             OR metadata->>'parent_message_id' = $2
           )`,
        [
          tenantId,
          externalMessageId,
          JSON.stringify({ text: cleanText, status: "completed", language: "ru" }),
        ],
      ),
    ).catch(() => {});
  }

  /**
   * Обработка входящего события от любого подключенного адаптера
   */
  private async handleIncomingEvent(event: IncomingEvent): Promise<void> {
    if (event.eventType === "message_deleted") {
      const deletedAt = new Date().toISOString();
      if (event.deletedMessageIds && event.deletedMessageIds.length > 0) {
        const deletedIds = event.deletedMessageIds;
        await runWithTenantContext(event.tenantId, () =>
          query(
            `UPDATE deal_messages
             SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
               'deleted_in_channel', true,
               'deleted_at', $3::text
             )
             WHERE tenant_id = $1
               AND channel = 'max'
               AND (
                 metadata->>'external_message_id' = ANY($2::text[])
                 OR metadata->>'parent_message_id' = ANY($2::text[])
               )`,
            [event.tenantId, deletedIds, deletedAt],
          ),
        ).catch(() => {});
      } else if (event.deletedRange && event.deletedRange.endTime > 0) {
        const range = event.deletedRange;
        await runWithTenantContext(event.tenantId, () =>
          query(
            `UPDATE deal_messages dm
             SET metadata = COALESCE(dm.metadata, '{}'::jsonb) || jsonb_build_object(
               'deleted_in_channel', true,
               'deleted_at', $5::text
             )
             FROM deals d
             LEFT JOIN contacts c ON c.id = d.contact_id AND c.tenant_id = d.tenant_id
             WHERE dm.tenant_id = $1
               AND d.id = dm.deal_id
               AND d.tenant_id = $1
               AND dm.channel = 'max'
               AND dm.channel_account_id = $2
               AND (d.chat_thread_id = $3 OR c.custom_fields->>'max_chat_id' = $3)
               AND dm.created_at >= to_timestamp($4::double precision / 1000.0)
               AND dm.created_at <= to_timestamp($6::double precision / 1000.0)`,
            [
              event.tenantId,
              event.channelAccountId,
              event.chatId,
              range.startTime,
              deletedAt,
              range.endTime,
            ],
          ),
        ).catch(() => {});
      }
      return;
    }

    if (event.eventType === "transcription") {
      if (event.transcription?.messageId && event.transcription.text) {
        await this.persistMaxTranscription(
          event.tenantId,
          event.transcription.messageId,
          event.transcription.text,
        );
      }
      return;
    }

    if (event.eventType === "reaction") {
      if (event.reaction?.messageId) {
        const msgId = event.reaction.messageId;
        const reactionsJson = JSON.stringify(event.reaction.reactions ?? {});
        await runWithTenantContext(event.tenantId, () =>
          query(
            `UPDATE deal_messages
             SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{reactions}', $3::jsonb, true)
             WHERE tenant_id = $1
               AND channel = 'max'
               AND (
                 metadata->>'external_message_id' = $2
                 OR metadata->>'parent_message_id' = $2
               )`,
            [event.tenantId, msgId, reactionsJson],
          ),
        ).catch(() => {});
      }
      return;
    }

    if (event.eventType === "contact_updated" && event.channel === "max" && event.contactUpdate) {
      const upd = event.contactUpdate;
      const cleanUserId = upd.userId?.trim() || "";
      const cleanChatId = (upd.chatId || event.chatId || "").trim();
      if ((upd.phone || upd.lastName) && (cleanUserId || cleanChatId)) {
        await runWithTenantContext(event.tenantId, async () => {
          const contact = await queryOne<{
            id: string;
            first_name: string | null;
            last_name: string | null;
            phone: string | null;
          }>(
            `SELECT id, first_name, last_name, phone
             FROM contacts
             WHERE tenant_id = $1
               AND deleted_at IS NULL
               AND (
                 ($2::text <> '' AND custom_fields->>'max_user_id' = $2)
                 OR ($3::text <> '' AND (custom_fields->>'max_chat_id' = $3 OR messenger_id = $3))
               )
             LIMIT 1`,
            [event.tenantId, cleanUserId, cleanChatId],
          );
          if (!contact) return;
          const missingPhone = !contact.phone || contact.phone.trim() === "";
          const missingLastName = (!contact.last_name || contact.last_name.trim() === "") && Boolean(upd.lastName);
          if (!missingPhone && !missingLastName) return;

          await syncMaxContactIdentityFromDialog({
            tenantId: event.tenantId,
            contactId: contact.id,
            existingContact: contact,
            dialog: {
              chatId: cleanChatId || cleanUserId,
              userId: cleanUserId || null,
              username: upd.username ?? null,
              firstName: upd.firstName ?? null,
              lastName: upd.lastName ?? null,
              phone: upd.phone ?? null,
            },
            selfPhone: upd.selfPhone ?? null,
          });
        }).catch(() => {});
      }
      return;
    }

    if (event.eventType !== "message" || !event.message) {
      return;
    }

    const msg = event.message;
    const rawPayload = msg.rawPayload ?? {};
    const peerUserId = typeof rawPayload.peerUserId === "string" ? rawPayload.peerUserId : msg.senderId;
    const selfPhone = typeof rawPayload.selfPhone === "string" ? rawPayload.selfPhone : null;
    const peerPhone =
      event.channel === "max"
        ? normalizeMaxPhone(msg.senderPhone, selfPhone)
        : msg.senderPhone;

    const isForwarded = rawPayload.isForwarded === true;
    const forwardFromUserId =
      typeof rawPayload.forwardFromUserId === "string" ? rawPayload.forwardFromUserId : null;
    const msgAtts = Array.isArray(msg.attachments) ? msg.attachments : [];

    const storedAttachments =
      event.channel === "max" && msgAtts.length > 0
        ? await storeMaxMessageAttachments({
            tenantId: event.tenantId,
            attachments: msgAtts,
            downloadMedia: (fileId) =>
              this.maxTsAdapter.downloadMedia(event.tenantId, event.channelAccountId, fileId),
          })
        : [];

    const baseText = msg.text.trim();
    const persistedEntries =
      storedAttachments.length > 0
        ? storedAttachments.map((item, pos) => ({
            text: (pos === 0 && baseText) || item.textLabel,
            attachmentUrl: item.url,
            attachmentType: item.mimeType,
            externalMessageId: msg.id ? maxAttachmentExternalId(msg.id, item.index) : undefined,
            sourceMetadata: buildMaxAttachmentMetadata({
              externalMessageId: msg.id ? maxAttachmentExternalId(msg.id, item.index) : undefined,
              parentMessageId: msg.id ?? null,
              attachmentFileId: item.attachment.fileId ?? null,
              isForwarded,
              forwardFromUserId,
            }),
            messageTimestamp: new Date(msg.timestamp + item.index),
          }))
        : [
            {
              text:
                baseText ||
                (msgAtts[0]
                  ? maxAttachmentDefaultLabel(
                      msgAtts[0].type,
                      msgAtts[0].fileName,
                      msgAtts[0].mimeType,
                    )
                  : ""),
              attachmentUrl: undefined as string | undefined,
              attachmentType: undefined as string | undefined,
              externalMessageId: msg.id,
              sourceMetadata:
                msg.id || isForwarded || msgAtts[0]?.fileId
                  ? buildMaxAttachmentMetadata({
                      externalMessageId: msg.id,
                      parentMessageId: msg.id ?? null,
                      attachmentFileId: msgAtts[0]?.fileId ?? null,
                      isForwarded,
                      forwardFromUserId,
                    })
                  : undefined,
              messageTimestamp: new Date(msg.timestamp),
            },
          ];

    const effectiveText = persistedEntries[0]?.text ?? baseText;
    const pipeline = await this.getCrmPipeline();

    if (msg.direction === "outbound" || msg.fromMe === true) {
      for (const entry of persistedEntries) {
        if (!entry.text && !entry.attachmentUrl) continue;
        const outRes = await runWithTenantContext(event.tenantId, () =>
          pipeline.processNativeOutbound({
            tenantId: event.tenantId,
            channel: event.channel,
            channelAccountId: event.channelAccountId,
            chatId: event.chatId,
            peerUserId: peerUserId || null,
            senderPhone: peerPhone ?? null,
            username: msg.senderUsername ?? null,
            text: entry.text,
            senderName: "Менеджер",
            pauseMinutes: 60,
            attachment: entry.attachmentUrl ?? null,
            attachmentType: entry.attachmentType ?? null,
            externalMessageId: entry.externalMessageId,
            messageTimestamp: entry.messageTimestamp,
            sourceMetadata: entry.sourceMetadata,
          }),
        );
        if (outRes.messageId && entry.attachmentUrl) {
          void mediaEnrichmentService.enrichMessageMedia(event.tenantId, outRes.messageId).catch(() => {});
        }
      }
      return;
    }

    const rawFirstName =
      typeof rawPayload.senderFirstName === "string" ? rawPayload.senderFirstName.trim() : "";
    const rawLastName =
      typeof rawPayload.senderLastName === "string" ? rawPayload.senderLastName.trim() : "";

    const senderName =
      msg.senderName ||
      msg.senderUsername ||
      peerPhone ||
      event.chatId;

    const cleanSenderForSplit = /^(?:клиент\s+max|клиент|посетитель|unknown|неизвестно)$/i.test(senderName.trim())
      ? ""
      : senderName.trim();
    const nameParts = cleanSenderForSplit ? cleanSenderForSplit.split(/\s+/) : [];
    const profile: ChannelProfile = {
      firstName: rawFirstName || nameParts[0] || undefined,
      lastName: rawLastName || (nameParts.length > 1 ? nameParts.slice(1).join(" ") : undefined),
      phone: peerPhone,
      username: msg.senderUsername,
      isBot: false,
    };

    let crmResult: Awaited<ReturnType<typeof pipeline.processIncoming>> | null = null;
    for (const entry of persistedEntries) {
      if (!entry.text && !entry.attachmentUrl) continue;
      const entryResult = await runWithTenantContext(event.tenantId, () =>
        pipeline.processIncoming({
          tenantId: event.tenantId,
          channel: event.channel,
          channelAccountId: event.channelAccountId,
          chatId: event.chatId,
          peerUserId: peerUserId || undefined,
          chatThreadId: event.chatId,
          text: entry.text,
          senderName,
          senderPhone: peerPhone,
          senderUsername: msg.senderUsername,
          attachment: entry.attachmentUrl ?? null,
          attachmentType: entry.attachmentType ?? null,
          externalMessageId: entry.externalMessageId,
          messageTimestamp: entry.messageTimestamp,
          sourceMetadata: entry.sourceMetadata,
          profile,
        }),
      );
      if (entryResult.isPersonal || entryResult.isBot) {
        return;
      }
      if (!crmResult) {
        crmResult = entryResult;
      }
    }

    if (!crmResult) {
      return;
    }

    const dealIdToCheck = crmResult.dealId;
    const isAiPaused = await runWithTenantContext(event.tenantId, async () => {
      if (dealIdToCheck) {
        const row = await queryOne<{ id: string }>(
          `SELECT id FROM deals
           WHERE tenant_id = $1 AND id = $2 AND ai_paused_until > now()
           LIMIT 1`,
          [event.tenantId, dealIdToCheck],
        );
        if (row !== null) return true;
      }
      if (crmResult.contactId) {
        const contactDeal = await queryOne<{ id: string }>(
          `SELECT id FROM deals
           WHERE tenant_id = $1 AND contact_id = $2 AND deleted_at IS NULL AND ai_paused_until > now()
           LIMIT 1`,
          [event.tenantId, crmResult.contactId],
        );
        if (contactDeal !== null) return true;
      }
      return false;
    }).catch(() => false);

    if (!isAiPaused) {
      try {
        const agentService = new AgentPipelineService({
          info: () => {},
          warn: () => {},
          error: () => {},
        });
        const outcome = await runWithTenantContext(event.tenantId, () =>
          agentService.prepareReply({
            tenantId: event.tenantId,
            channelAccountId: event.channelAccountId,
            chatId: event.chatId,
            text: effectiveText,
            channelType: event.channel === "max" ? "MAX" : event.channel.toUpperCase(),
            dealId: dealIdToCheck || undefined,
          }),
        );

        if (outcome.kind === "replied") {
          if (crmResult.dealId !== null) {
            await runWithTenantContext(event.tenantId, () =>
              pipeline.saveAgentReply({
                tenantId: event.tenantId,
                dealId: crmResult.dealId,
                reply: outcome.reply,
                channel: event.channel,
                channelAccountId: event.channelAccountId,
              }),
            );
          }

          for (const replyText of outcome.reply.messages) {
            await this.sendMessage({
              tenantId: event.tenantId,
              channelAccountId: event.channelAccountId,
              recipient: event.chatId,
              text: replyText,
            });
          }
        }
      } catch {
        // Не роняем обработку события при ошибке AI-ассистента
      }
    }

    if (crmResult.dealId && crmResult.isNewDeal && event.channel === "max") {
      void import("../channels/max-integration.routes.js")
        .then(({ syncMaxDialogHistory }) =>
          syncMaxDialogHistory({
            tenantId: event.tenantId,
            dealId: crmResult.dealId,
            channelAccountId: event.channelAccountId,
            peerId: event.chatId,
            peerPhone: peerPhone ?? null,
            peerUserId: peerUserId || null,
            senderName,
          }),
        )
        .catch(() => {});
    }

    // Автозапрос нативной транскрибации MAX (opcode 202) для входящего голосового сообщения
    if (event.channel === "max" && msg.id) {
      const voiceAtt = msgAtts.find((a) => a.type === "voice" && typeof a.fileId === "string");
      const parts = voiceAtt?.fileId?.split(":");
      if (parts && parts.length >= 5 && parts[0] === "max" && parts[3] === "audio") {
        const audioId = parts.slice(4).join(":");
        void this.maxTsAdapter
          .transcribeMedia(event.tenantId, event.channelAccountId, event.chatId, msg.id, audioId)
          .then((res) => {
            if (res.transcription) {
              return this.persistMaxTranscription(event.tenantId, msg.id, res.transcription);
            }
            return undefined;
          })
          .catch(() => {});
      }
    }
  }

  /**
   * Создает OutboundSender для регистрации в реестре channels/outbound-registry.ts
   */
  createMaxOutboundSender(): OutboundSender {
    return async (message: OutboundMessage): Promise<OutboundSendResult> => {
      try {
        const adapter = await this.resolveAdapterForAccount(
          message.tenantId,
          message.channelAccountId,
          "max",
        );

        if (adapter) {
          let attachments: OutboundAttachment[] | undefined;
          let textToSend = message.text;

          if (message.attachment) {
            const media = await resolveOutboundMedia(
              message.attachment,
              message.tenantId,
              message.attachmentType,
            );
            if (media) {
              const attKind: OutboundAttachment["type"] = media.mimeType.startsWith("image/")
                ? "image"
                : media.mimeType.startsWith("video/")
                  ? "video"
                  : media.mimeType.startsWith("audio/")
                    ? "audio"
                    : "document";
              attachments = [
                {
                  type: attKind,
                  buffer: media.buffer,
                  base64: media.buffer.toString("base64"),
                  fileName: media.filename,
                  mimeType: media.mimeType,
                },
              ];
              textToSend = isMeaningfulCaption(message.text, media.filename) ? message.text : "";
            }
          }

          const res = await adapter.sendMessage({
            tenantId: message.tenantId,
            channelAccountId: message.channelAccountId,
            recipient: message.recipient,
            text: textToSend,
            attachments,
          });

          if (res.ok) {
            return {
              ok: true,
              ...(res.messageId ? { externalMessageId: res.messageId } : {}),
            };
          }
          return {
            ok: false,
            reason: res.error || "Ошибка отправки MAX через IMessagingAdapter",
          };
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, reason: `Исключение при отправке MAX: ${msg}` };
      }

      // Fallback на системного бота платформы MAX, если аккаунт не найден
      const maxService = new MaxService();
      if (!maxService.isConfigured) {
        return { ok: false, reason: "MAX не настроен на платформе" };
      }
      const res = await maxService.sendMessage(message.recipient, message.text);
      if (res.ok) return { ok: true };
      return { ok: false, reason: res.reason ?? "Неизвестная ошибка платформы MAX" };
    };
  }

  /**
   * Очистка подписок при завершении процесса
   */
  destroy(): void {
    this.maxTsAdapter.destroyAll();
    for (const unsub of this.eventUnsubscribers) {
      try {
        unsub();
      } catch {}
    }
    this.eventUnsubscribers.length = 0;
  }
}

export const messagingRegistry = new MessagingRegistry();
