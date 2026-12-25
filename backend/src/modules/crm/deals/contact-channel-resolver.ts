import { query } from "../../../db/client.js";
import type { ContactSocialJson } from "../contacts/contacts.types.js";
import { MaxBridgeService } from "../../channels/max-bridge.service.js";
import { isMaxAccountWriteFirstRestricted } from "../../messaging/adapters/max/max-protocol.js";

// ---------------------------------------------------------------------------
// Общий резолвер доступных мессенджер-каналов и адресатов контакта сделки.
//
// Повторяет проверенные правила маршрутизации `DealMessagingService`
// (исключение системного auth-бота Telegram, приоритет max_user_id/max_chat_id,
// проверка живых сессий MAX и ограничения writeFirstRestricted), а также
// защищает личные/заблокированные контакты (`is_personal`, `suppress_deal_creation`).
// ---------------------------------------------------------------------------

export type AutoMessageChannelMode = "all_connected" | "selected" | "last_active";

export const MESSENGER_CHANNELS = [
  "telegram",
  "telegram_bot",
  "whatsapp",
  "max",
] as const;

export interface ResolvedAutoMessageTarget {
  channel: string;
  channelAccountId: string;
  recipient: string;
  username?: string;
  phone?: string;
  accountLabel: string;
  available: boolean;
  skipReason?: string;
}

interface DealContactRow {
  contact_id: string | null;
  telegram_chat_id: string | null;
  telegram_username: string | null;
  whatsapp: string | null;
  phone: string;
  additional_phones: Array<{ number?: string }> | null;
  socials: ContactSocialJson[] | null;
  custom_fields: Record<string, unknown> | null;
  is_personal: boolean | null;
  suppress_deal_creation: boolean | null;
  auto_messages_opt_out: boolean | null;
}

interface ChannelAccountRow {
  id: string;
  channel: string;
  label: string;
  status: string;
  credentials: Record<string, unknown> | null;
}

export interface ResolveChannelsForDealInput {
  tenantId: string;
  dealId: string;
  channelMode: AutoMessageChannelMode;
  targetChannels: string[];
  channelAccountOverrides?: Record<string, string> | null;
  legacyChannelAccountId?: string | null;
}

export interface ResolveChannelsResult {
  contactBlocked: boolean;
  blockReason?: string;
  targets: ResolvedAutoMessageTarget[];
}

export class ContactChannelResolver {
  constructor(private readonly maxBridge: MaxBridgeService = new MaxBridgeService()) {}

  private extractMaxUserId(customFields?: Record<string, unknown> | null): string | undefined {
    const direct =
      typeof customFields?.max_user_id === "string" ? customFields.max_user_id.trim() : "";
    if (/^\d+$/.test(direct)) return direct;

    const enrichment = customFields?.enrichment as
      | { channels?: { max?: { userId?: unknown } } }
      | undefined;
    const enriched =
      typeof enrichment?.channels?.max?.userId === "string"
        ? enrichment.channels.max.userId.trim()
        : "";
    if (/^\d+$/.test(enriched)) return enriched;

    return undefined;
  }

  private collectPhones(
    primaryPhone?: string | null,
    additionalPhones?: Array<{ number?: string }> | null,
  ): string[] {
    const phones: string[] = [];
    if (typeof primaryPhone === "string" && primaryPhone.trim()) {
      phones.push(primaryPhone.trim());
    }
    if (Array.isArray(additionalPhones)) {
      for (const item of additionalPhones) {
        if (typeof item?.number === "string" && item.number.trim()) {
          phones.push(item.number.trim());
        }
      }
    }
    return phones;
  }

  private isMaxBridgeAccount(acc: {
    channel: string;
    credentials?: Record<string, unknown> | null;
  }): boolean {
    if (acc.channel !== "max" && acc.channel !== "rumax") return false;
    const provider = acc.credentials?.provider ?? acc.credentials?.adapter;
    return (
      provider !== "native-ts" &&
      provider !== "ts" &&
      provider !== "green-api" &&
      provider !== "greenapi"
    );
  }

  private isNativeTsMaxAccount(acc: {
    channel: string;
    credentials?: Record<string, unknown> | null;
  }): boolean {
    if (acc.channel !== "max" && acc.channel !== "rumax") return false;
    const provider = acc.credentials?.provider ?? acc.credentials?.adapter;
    return provider === "native-ts" || provider === "ts";
  }

  private recipientFor(
    channel: string,
    contact: DealContactRow,
  ): { recipient: string | null; skipReason?: string } {
    if (channel === "telegram" || channel === "telegram_bot") {
      const systemBotId = process.env.TELEGRAM_AUTH_BOT_TOKEN?.split(":")[0]?.trim();
      const validChatId =
        contact.telegram_chat_id && contact.telegram_chat_id !== systemBotId
          ? contact.telegram_chat_id
          : null;
      if (validChatId) return { recipient: validChatId };
      if (channel === "telegram_bot") {
        return {
          recipient: null,
          skipReason: "У контакта нет telegram_chat_id для отправки через бота",
        };
      }
      if (contact.telegram_username && contact.telegram_username.trim()) {
        return { recipient: contact.telegram_username.trim() };
      }
      const phone = this.collectPhones(contact.phone, contact.additional_phones)[0];
      if (phone) return { recipient: phone };
      return {
        recipient: null,
        skipReason: "У контакта не указан Telegram (@username) или телефон",
      };
    }

    if (channel === "whatsapp") {
      const wa = contact.whatsapp && contact.whatsapp.trim() ? contact.whatsapp.trim() : null;
      const phone = this.collectPhones(contact.phone, contact.additional_phones)[0];
      const value = wa ?? phone ?? null;
      return value
        ? { recipient: value }
        : { recipient: null, skipReason: "У контакта не указан номер для WhatsApp" };
    }

    if (channel === "max" || channel === "rumax") {
      const maxUserId = this.extractMaxUserId(contact.custom_fields);
      if (maxUserId) return { recipient: `user:${maxUserId}` };
      const maxChatId =
        typeof contact.custom_fields?.max_chat_id === "string"
          ? contact.custom_fields.max_chat_id.trim()
          : "";
      if (maxChatId) return { recipient: maxChatId };
      const maxSocial = contact.socials?.find((s) => s.kind === "max" && s.value)?.value?.trim();
      if (maxSocial) return { recipient: maxSocial };
      const phone = this.collectPhones(contact.phone, contact.additional_phones)[0];
      if (phone) return { recipient: phone };
      return {
        recipient: null,
        skipReason: "У контакта не указан MAX ID или номер телефона",
      };
    }

    if (channel === "webchat") {
      const visitorSocial = contact.socials
        ?.find((s) => s.kind === "other" && s.value)
        ?.value?.trim();
      return { recipient: visitorSocial || "webchat_visitor" };
    }

    const fallbackPhone = this.collectPhones(contact.phone, contact.additional_phones)[0];
    return fallbackPhone
      ? { recipient: fallbackPhone }
      : { recipient: null, skipReason: `Нет адресата для канала ${channel}` };
  }

  private async getLiveMaxBotIds(accounts: ChannelAccountRow[]): Promise<Set<string> | null> {
    if (!accounts.some((a) => this.isMaxBridgeAccount(a))) {
      return null;
    }
    try {
      return await this.maxBridge.getLiveBotIds();
    } catch {
      return null;
    }
  }

  private async getLiveMaxNativeState(accounts: ChannelAccountRow[]): Promise<{
    liveIds: Set<string>;
    restrictedIds: Set<string>;
  }> {
    if (!accounts.some((a) => this.isNativeTsMaxAccount(a))) {
      return { liveIds: new Set(), restrictedIds: new Set() };
    }
    try {
      const { messagingRegistry } = await import("../../messaging/messaging-registry.js");
      const maxTs = messagingRegistry.getMaxTsAdapter();
      return {
        liveIds: maxTs.getLiveBotIds(),
        restrictedIds: maxTs.getRestrictedWriteFirstBotIds(),
      };
    } catch {
      return { liveIds: new Set(), restrictedIds: new Set() };
    }
  }

  private async getExistingMaxAccountIds(
    tenantId: string,
    dealId: string,
    contactId: string | null,
  ): Promise<Set<string>> {
    const rows = await query<{ channel_account_id: string }>(
      `SELECT DISTINCT dm.channel_account_id
       FROM deal_messages dm
       JOIN deals d ON d.id = dm.deal_id AND d.tenant_id = dm.tenant_id
       WHERE dm.tenant_id = $1
         AND dm.channel = 'max'
         AND dm.channel_account_id IS NOT NULL
         AND dm.delivery_status != 'failed'
         AND (
           dm.deal_id = $2::uuid
           OR ($3::uuid IS NOT NULL AND d.contact_id = $3::uuid)
         )`,
      [tenantId, dealId, contactId],
    );
    return new Set(rows.map((r) => r.channel_account_id));
  }

  private pickBestAccountForChannel(
    channel: string,
    accounts: ChannelAccountRow[],
    options: {
      overrideAccountId?: string | null;
      lastAccountId?: string | null;
      liveMaxBotIds: Set<string> | null;
      liveNativeIds: Set<string>;
      restrictedNativeIds: Set<string>;
      existingMaxAccountIds: Set<string>;
    },
  ): { account: ChannelAccountRow | null; skipReason?: string } {
    const channelAccounts = accounts.filter((a) => a.channel === channel);
    if (channelAccounts.length === 0) {
      return { account: null, skipReason: `Канал ${channel} не подключён` };
    }

    const checkAccount = (acc: ChannelAccountRow): { ok: boolean; reason?: string } => {
      if (this.isMaxBridgeAccount(acc)) {
        const isDead =
          options.liveMaxBotIds !== null
            ? !options.liveMaxBotIds.has(acc.id)
            : acc.status !== "connected";
        if (isDead) {
          return { ok: false, reason: "Сессия MAX истекла — переподключите по QR" };
        }
      } else if (this.isNativeTsMaxAccount(acc)) {
        if (acc.status !== "connected") {
          return { ok: false, reason: "Сессия MAX не активна" };
        }
        if (options.liveNativeIds.size > 0 && !options.liveNativeIds.has(acc.id)) {
          return { ok: false, reason: "Нативная сессия MAX отключена" };
        }
      } else if (acc.status !== "connected") {
        return { ok: false, reason: `Аккаунт ${channel} не подключён` };
      }

      if (
        (acc.channel === "max" || acc.channel === "rumax") &&
        (options.restrictedNativeIds.has(acc.id) ||
          isMaxAccountWriteFirstRestricted(acc.credentials)) &&
        !options.existingMaxAccountIds.has(acc.id)
      ) {
        return {
          ok: false,
          reason: "max_write_first_restricted",
        };
      }
      return { ok: true };
    };

    const preferredIds = [options.overrideAccountId, options.lastAccountId].filter(
      (v): v is string => typeof v === "string" && v.length > 0,
    );

    let firstFailureReason: string | undefined;
    for (const id of preferredIds) {
      const matched = channelAccounts.find((a) => a.id === id);
      if (!matched) continue;
      const check = checkAccount(matched);
      if (check.ok) return { account: matched };
      if (!firstFailureReason) firstFailureReason = check.reason;
    }

    for (const acc of channelAccounts) {
      const check = checkAccount(acc);
      if (check.ok) return { account: acc };
      if (!firstFailureReason) firstFailureReason = check.reason;
    }

    return {
      account: null,
      skipReason: firstFailureReason ?? `Нет активного аккаунта для канала ${channel}`,
    };
  }

  /**
   * Определяет список каналов и аккаунтов для отправки автосообщения по сделке.
   */
  async resolveChannelsForDeal(
    input: ResolveChannelsForDealInput,
  ): Promise<ResolveChannelsResult> {
    const contactRows = await query<DealContactRow>(
      `SELECT d.contact_id,
              c.telegram_chat_id::text AS telegram_chat_id,
              c.telegram_username,
              c.whatsapp,
              c.phone,
              c.additional_phones,
              c.socials,
              c.custom_fields,
              c.is_personal,
              c.suppress_deal_creation,
              c.auto_messages_opt_out
       FROM deals d
       LEFT JOIN contacts c
         ON c.id = d.contact_id
        AND c.tenant_id = d.tenant_id
        AND c.deleted_at IS NULL
       WHERE d.tenant_id = $1 AND d.id = $2 AND d.deleted_at IS NULL`,
      [input.tenantId, input.dealId],
    );

    const contact = contactRows[0];
    if (!contact) {
      return { contactBlocked: true, blockReason: "deal_not_found", targets: [] };
    }

    if (!contact.contact_id) {
      return { contactBlocked: true, blockReason: "no_contact", targets: [] };
    }

    if (contact.auto_messages_opt_out) {
      return {
        contactBlocked: true,
        blockReason: "contact_auto_messages_opt_out",
        targets: [],
      };
    }

    if (contact.is_personal || contact.suppress_deal_creation) {
      return {
        contactBlocked: true,
        blockReason: "contact_personal_or_suppressed",
        targets: [],
      };
    }

    const accounts = await query<ChannelAccountRow>(
      `SELECT id, channel, label, status, credentials
       FROM channel_accounts
       WHERE tenant_id = $1
         AND deleted_at IS NULL
         AND status = 'connected'
       ORDER BY created_at ASC`,
      [input.tenantId],
    );

    const lastMessages = await query<{ channel: string; channel_account_id: string | null }>(
      `SELECT channel, channel_account_id
       FROM deal_messages
       WHERE tenant_id = $1
         AND deal_id = $2
         AND channel != 'system'
         AND delivery_status != 'failed'
       ORDER BY created_at DESC
       LIMIT 20`,
      [input.tenantId, input.dealId],
    );

    const lastAccountByChannel = new Map<string, string>();
    for (const msg of lastMessages) {
      if (msg.channel_account_id && !lastAccountByChannel.has(msg.channel)) {
        lastAccountByChannel.set(msg.channel, msg.channel_account_id);
      }
    }

    const liveMaxBotIds = await this.getLiveMaxBotIds(accounts);
    const { liveIds: liveNativeIds, restrictedIds: restrictedNativeIds } =
      await this.getLiveMaxNativeState(accounts);

    const hasMaxAccounts = accounts.some((a) => a.channel === "max" || a.channel === "rumax");
    const existingMaxAccountIds = hasMaxAccounts
      ? await this.getExistingMaxAccountIds(input.tenantId, input.dealId, contact.contact_id)
      : new Set<string>();

    const overrides = input.channelAccountOverrides ?? {};
    let candidateChannels: string[] = [];

    if (input.channelMode === "all_connected") {
      const connectedSet = new Set(accounts.map((a) => a.channel));
      candidateChannels = MESSENGER_CHANNELS.filter((ch) => connectedSet.has(ch));
    } else if (input.channelMode === "last_active") {
      const lastMsg = lastMessages.find((m) =>
        (MESSENGER_CHANNELS as readonly string[]).includes(m.channel) || m.channel === "webchat",
      );
      if (lastMsg) {
        candidateChannels = [lastMsg.channel];
      } else {
        const connectedSet = new Set(accounts.map((a) => a.channel));
        const fallback = input.targetChannels.filter((ch) => connectedSet.has(ch));
        candidateChannels =
          fallback.length > 0
            ? [fallback[0]!]
            : MESSENGER_CHANNELS.filter((ch) => connectedSet.has(ch)).slice(0, 1);
      }
    } else {
      const unique = new Set(input.targetChannels.filter((ch) => ch.trim().length > 0));
      candidateChannels = Array.from(unique);
    }

    const targets: ResolvedAutoMessageTarget[] = [];
    const primaryPhone = this.collectPhones(contact.phone, contact.additional_phones)[0];

    for (const channel of candidateChannels) {
      const recipientInfo = this.recipientFor(channel, contact);
      const overrideAccountId =
        overrides[channel] ??
        (channel === input.targetChannels[0] ? input.legacyChannelAccountId ?? null : null);

      const picked = this.pickBestAccountForChannel(channel, accounts, {
        overrideAccountId,
        lastAccountId: lastAccountByChannel.get(channel) ?? null,
        liveMaxBotIds,
        liveNativeIds,
        restrictedNativeIds,
        existingMaxAccountIds,
      });

      if (!picked.account) {
        targets.push({
          channel,
          channelAccountId: overrideAccountId ?? "",
          recipient: recipientInfo.recipient ?? "",
          username: contact.telegram_username ?? undefined,
          phone: primaryPhone,
          accountLabel: channel,
          available: false,
          skipReason: picked.skipReason,
        });
        continue;
      }

      if (!recipientInfo.recipient) {
        targets.push({
          channel,
          channelAccountId: picked.account.id,
          recipient: "",
          username: contact.telegram_username ?? undefined,
          phone: primaryPhone,
          accountLabel: picked.account.label || channel,
          available: false,
          skipReason: recipientInfo.skipReason,
        });
        continue;
      }

      targets.push({
        channel,
        channelAccountId: picked.account.id,
        recipient: recipientInfo.recipient,
        username: contact.telegram_username ?? undefined,
        phone: primaryPhone,
        accountLabel: picked.account.label || channel,
        available: true,
      });
    }

    // Если режим last_active и выбранный последний канал оказался недоступен, ищем резервный
    if (
      input.channelMode === "last_active" &&
      targets.every((t) => !t.available)
    ) {
      const connectedSet = new Set(accounts.map((a) => a.channel));
      for (const fallbackChannel of MESSENGER_CHANNELS) {
        if (!connectedSet.has(fallbackChannel)) continue;
        if (targets.some((t) => t.channel === fallbackChannel)) continue;
        const recipientInfo = this.recipientFor(fallbackChannel, contact);
        if (!recipientInfo.recipient) continue;
        const picked = this.pickBestAccountForChannel(fallbackChannel, accounts, {
          overrideAccountId: overrides[fallbackChannel] ?? null,
          lastAccountId: lastAccountByChannel.get(fallbackChannel) ?? null,
          liveMaxBotIds,
          liveNativeIds,
          restrictedNativeIds,
          existingMaxAccountIds,
        });
        if (picked.account) {
          targets.push({
            channel: fallbackChannel,
            channelAccountId: picked.account.id,
            recipient: recipientInfo.recipient,
            username: contact.telegram_username ?? undefined,
            phone: primaryPhone,
            accountLabel: picked.account.label || fallbackChannel,
            available: true,
          });
          break;
        }
      }
    }

    return { contactBlocked: false, targets };
  }
}
