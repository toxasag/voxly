import { query, queryOne, transaction, runWithPlatformScope, runWithTenantContext } from "../../db/client.js";
import type { ContactPhoneJson, ContactSocialJson } from "./contacts/contacts.types.js";
import { MaxBridgeService } from "../channels/max-bridge.service.js";
import { WhatsappEvolutionService } from "../channels/whatsapp-evolution.service.js";
import { resolveTelegramPhone } from "../channels/outbound-registry.js";
import { isPlaceholderName, parseNameFromTelegramUsername, cleanContactDisplayName } from "./identity-resolution.js";
import { isFakeOrDummyPhone } from "./channel-identity.js";
import {
  formatContactFullName,
  syncRepairOrdersFromContactInTx,
} from "../../lib/contact-name.js";

// ---------------------------------------------------------------------------
// Автоматическое кросс-канальное обогащение контактов по номеру телефона (4.2).
//
// Источник: CRM-PLUS enrich-person-by-phone.ts.
// Принцип «Never invent»: никогда не генерировать синтетические ссылки вида
// `t.me/+7900...` или `wa.me/...` без подтверждения существования аккаунта
// провайдером (Telegram MTProto, MAX API, Evolution WhatsApp).
// ---------------------------------------------------------------------------

export interface TelegramProfileResolved {
  exists: boolean;
  userId?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  avatarUrl?: string;
  error?: string;
}

export interface MaxProfileResolved {
  exists: boolean;
  userId?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  link?: string;
  isBot?: boolean;
  error?: string;
}

export interface WhatsAppProfileResolved {
  exists: boolean;
  jid?: string;
  phone?: string;
  name?: string;
  error?: string;
}

export interface CrossChannelProviders {
  checkTelegram: (phone: string, tenantId: string) => Promise<TelegramProfileResolved>;
  checkMax: (phone: string, tenantId: string) => Promise<MaxProfileResolved>;
  checkMaxByContact?: (params: {
    tenantId: string;
    maxUserId?: string;
    maxChatId?: string;
  }) => Promise<MaxProfileResolved>;
  checkWhatsApp: (phone: string, tenantId: string) => Promise<WhatsAppProfileResolved>;
}

export interface MessengerSourceInfo {
  channel: "telegram" | "whatsapp" | "max" | "crm";
  name: string;
  username?: string;
  avatarUrl?: string;
  phone?: string;
  isVerified?: boolean;
}

export interface ActiveMaxAccountRow {
  id: string;
  tenant_id?: string;
  credentials?: Record<string, unknown> | null;
}

const CHANNEL_DISCONNECTED_ERRORS = [
  "no active max account",
  "no connected whatsapp instance",
  "evolution api not configured",
  "voxly_service_token unset",
  "no_active_telegram_session",
];

/** Приоритезирует живые и предпочтительный MAX-аккаунт без мутации исходного списка. */
export function prioritizeMaxLookupAccounts(
  accounts: ReadonlyArray<ActiveMaxAccountRow>,
  liveIds: ReadonlySet<string>,
  preferredAccountId?: string | null,
): ActiveMaxAccountRow[] {
  const preferred = preferredAccountId?.trim() || "";
  return [...accounts].sort((a, b) => {
    const aPreferred = preferred !== "" && a.id === preferred ? 1 : 0;
    const bPreferred = preferred !== "" && b.id === preferred ? 1 : 0;
    if (aPreferred !== bPreferred) return bPreferred - aPreferred;
    return Number(liveIds.has(b.id)) - Number(liveIds.has(a.id));
  });
}

/** Собирает уникальный список instanceName WhatsApp (сначала preferred, затем аккаунты по порядку). */
export function extractWhatsAppLookupInstances(
  accounts: ReadonlyArray<{ credentials?: { instanceName?: string } | null }>,
  preferredInstanceName?: string | null,
  excludeInstances?: ReadonlySet<string>,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const pushUnique = (raw: string | null | undefined) => {
    const name = raw?.trim();
    if (!name || seen.has(name) || excludeInstances?.has(name)) return;
    seen.add(name);
    result.push(name);
  };

  pushUnique(preferredInstanceName);
  for (const account of accounts) {
    pushUnique(account.credentials?.instanceName);
  }
  return result;
}

/** Формирует статус канала для аудит-сообщения сделки с разграничением «не найден» и «не подключён». */
export function formatMessengerAuditLabel(
  channel: "Telegram" | "WhatsApp" | "MAX",
  res: { exists?: boolean; error?: string } | null | undefined,
  foundDetail?: string,
): string {
  if (res?.exists && foundDetail) {
    return `${channel}: ${foundDetail}`;
  }
  const errorText = res?.error?.trim();
  if (errorText) {
    const normalized = errorText.toLowerCase();
    const isDisconnected = CHANNEL_DISCONNECTED_ERRORS.some((marker) => normalized.includes(marker));
    return isDisconnected ? `${channel}: канал не подключён` : `${channel}: ошибка проверки`;
  }
  return `${channel}: не найден`;
}

export interface ClientPhoneLookupResult {
  phone: string;
  found: boolean;
  suggestedName: string | null;
  suggestedSource?: "crm" | "telegram" | "whatsapp" | "max" | null;
  sources: MessengerSourceInfo[];
  channelsChecked: string[];
  existingClient: {
    id: string;
    firstName: string;
    lastName: string | null;
    middleName: string | null;
    phone: string | null;
    email: string | null;
    companyId: string | null;
    companyName: string | null;
  } | null;
}

export interface EnrichContactResult {
  contactId: string;
  phone: string;
  ok: boolean;
  enrichedFields: string[];
  channelsChecked: string[];
  error?: string;
}

function normalizePhoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("8")) {
    return `7${digits.slice(1)}`;
  }
  return digits;
}

// isPlaceholderName импортирован из identity-resolution.js со строгой проверкой шаблонов («Клиент +7...», «Посетитель сайта...»)

/** Совпадение имён с учётом кратких форм («Стас» / «Станислав»): равенство или общий префикс от 3 символов. */
function firstNamesCompatible(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (x === y) return true;
  const limit = Math.min(x.length, y.length);
  let common = 0;
  while (common < limit && x[common] === y[common]) common += 1;
  return common >= 3;
}

export class CrmEnrichmentService {
  private providers: CrossChannelProviders;

  constructor(customProviders?: Partial<CrossChannelProviders>) {
    this.providers = {
      checkTelegram: customProviders?.checkTelegram ?? this.defaultTelegramProvider.bind(this),
      checkMax: customProviders?.checkMax ?? this.defaultMaxProvider.bind(this),
      checkMaxByContact: customProviders?.checkMaxByContact ?? this.defaultMaxByContactProvider.bind(this),
      checkWhatsApp: customProviders?.checkWhatsApp ?? this.defaultWhatsAppProvider.bind(this),
    };
  }

  /**
   * Обогащает контакт по его основному или дополнительному номеру телефона.
   */
  async enrichContact(
    tenantId: string,
    contactId: string,
    options?: {
      phoneOverride?: string;
      channels?: Array<"telegram" | "max" | "whatsapp">;
      dealId?: string;
      skipIfAlreadyChecked?: boolean;
    },
  ): Promise<EnrichContactResult> {
    const run = async (): Promise<EnrichContactResult> => this.enrichContactInTenant(tenantId, contactId, options);
    return typeof runWithTenantContext === "function"
      ? runWithTenantContext(tenantId, run)
      : run();
  }

  private async enrichContactInTenant(
    tenantId: string,
    contactId: string,
    options?: {
      phoneOverride?: string;
      channels?: Array<"telegram" | "max" | "whatsapp">;
      dealId?: string;
      skipIfAlreadyChecked?: boolean;
    },
  ): Promise<EnrichContactResult> {
    const contact = await queryOne<{
      id: string;
      first_name: string;
      last_name: string | null;
      middle_name?: string | null;
      phone: string;
      additional_phones?: ContactPhoneJson[] | null;
      telegram_username: string | null;
      telegram_chat_id: string | null;
      whatsapp: string | null;
      socials: ContactSocialJson[];
      messenger_id?: string | null;
      custom_fields?: Record<string, unknown> | null;
    }>(
      `SELECT id, first_name, last_name, middle_name, phone, additional_phones, telegram_username,
              telegram_chat_id::text, whatsapp, socials, messenger_id, custom_fields
       FROM contacts
       WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`,
      [contactId, tenantId],
    );

    if (contact === null) {
      return {
        contactId,
        phone: "",
        ok: false,
        enrichedFields: [],
        channelsChecked: [],
        error: "Contact not found",
      };
    }

    const cf = contact.custom_fields && typeof contact.custom_fields === "object" ? contact.custom_fields : {};
    const maxUserId = typeof cf.max_user_id === "string" ? cf.max_user_id.trim() || undefined : undefined;
    const numericMaxSocial = Array.isArray(contact.socials)
      ? contact.socials.find((s) => s.kind === "max" && /^\d+$/.test(s.value.trim()))?.value.trim()
      : undefined;
    const maxChatId =
      (typeof cf.max_chat_id === "string" && cf.max_chat_id.trim()) ||
      contact.messenger_id?.trim() ||
      numericMaxSocial ||
      undefined;

    const selectedChannels = options?.channels ?? ["telegram", "max", "whatsapp"];
    const enrichedFields: string[] = [];
    const channelsChecked: string[] = [];

    const rawCandidates = options?.phoneOverride
      ? [options.phoneOverride]
      : [
          contact.phone ?? "",
          ...(Array.isArray(contact.additional_phones)
            ? contact.additional_phones.map((p) => (typeof p?.number === "string" ? p.number : ""))
            : []),
        ];

    const candidatePhoneDigits: string[] = [];
    const seenDigits = new Set<string>();
    for (const candidate of rawCandidates) {
      const digits = normalizePhoneDigits(candidate);
      if (digits.length >= 10 && digits.length <= 15 && !seenDigits.has(digits)) {
        seenDigits.add(digits);
        candidatePhoneDigits.push(digits);
      }
    }

    if (options?.skipIfAlreadyChecked && "enrichment" in cf && cf.enrichment && typeof cf.enrichment === "object") {
      const enrichmentObj = cf.enrichment as {
        checked_phones?: unknown;
        channels?: { max?: { exists?: unknown } };
      };
      const prevChecked = new Set(
        Array.isArray(enrichmentObj.checked_phones)
          ? enrichmentObj.checked_phones
              .map((p) => (typeof p === "string" ? normalizePhoneDigits(p) : ""))
              .filter((d) => d.length >= 10)
          : [],
      );
      const hasUncheckedPhone = candidatePhoneDigits.some((d) => !prevChecked.has(d));
      const hasMaxIdWithoutConfirmedEnrichment =
        Boolean(maxUserId || maxChatId) && enrichmentObj.channels?.max?.exists !== true;

      if (!hasUncheckedPhone && !hasMaxIdWithoutConfirmedEnrichment) {
        return {
          contactId,
          phone: contact.phone,
          ok: true,
          enrichedFields: [],
          channelsChecked: [],
        };
      }
    }

    let rawPhone = options?.phoneOverride ?? contact.phone ?? (candidatePhoneDigits[0] ? `+${candidatePhoneDigits[0]}` : "");
    let resolvedMaxPhone: string | null = null;
    let maxByContactRes: MaxProfileResolved | null = null;

    // Если телефон ещё не заполнен, но у контакта есть MAX ID — сначала получаем реальный номер из MAX CONTACT_INFO
    if (
      candidatePhoneDigits.length === 0 &&
      !options?.phoneOverride &&
      selectedChannels.includes("max") &&
      (maxUserId || maxChatId) &&
      this.providers.checkMaxByContact
    ) {
      channelsChecked.push("max");
      try {
        maxByContactRes = await this.providers.checkMaxByContact({ tenantId, maxUserId, maxChatId });
        if (maxByContactRes.exists && maxByContactRes.phone) {
          const fromMaxDigits = normalizePhoneDigits(maxByContactRes.phone);
          if (fromMaxDigits.length >= 10 && fromMaxDigits.length <= 15) {
            candidatePhoneDigits.push(fromMaxDigits);
            rawPhone = `+${fromMaxDigits}`;
            if (!contact.phone || !contact.phone.trim()) {
              resolvedMaxPhone = rawPhone;
              enrichedFields.push("phone");
            }
          }
        }
      } catch {
        // Ошибка MAX lookup не должна ломать дальнейшую обработку
      }
    }

    const primaryPhoneDigits = candidatePhoneDigits[0] ?? "";
    const hasValidPhone = candidatePhoneDigits.length > 0;
    if (!hasValidPhone && !maxByContactRes?.exists) {
      return {
        contactId,
        phone: rawPhone,
        ok: false,
        enrichedFields: [],
        channelsChecked,
        error: "Invalid phone number length",
      };
    }

    const existingSocials = Array.isArray(contact.socials) ? [...contact.socials] : [];
    let updatedFirstName = contact.first_name;
    let updatedLastName = contact.last_name;
    let updatedTgUsername = contact.telegram_username;
    let updatedTgChatId = contact.telegram_chat_id;
    let updatedWhatsapp = contact.whatsapp;

    const shouldUpdateName = isPlaceholderName(contact.first_name, contact.last_name);

    let tgRes: TelegramProfileResolved | null = null;
    let maxRes: MaxProfileResolved | null = maxByContactRes;
    let waRes: WhatsAppProfileResolved | null = null;
    let maxMatchedDigits = primaryPhoneDigits;
    let waMatchedDigits = "";

    // Проверяем все валидные номера контакта (основной + дополнительные)
    for (const phoneDigits of candidatePhoneDigits) {
      // 1. Проверка Telegram (через GramJS bridge/MTProto)
      if (selectedChannels.includes("telegram") && !tgRes?.exists) {
        if (!channelsChecked.includes("telegram")) {
          channelsChecked.push("telegram");
        }
        try {
          const res = await this.providers.checkTelegram(phoneDigits, tenantId);
          tgRes = res;
          if (res.exists) {
            if (res.username && !updatedTgUsername) {
              updatedTgUsername = res.username;
              enrichedFields.push("telegram_username");
            }
            if (res.userId && !updatedTgChatId) {
              updatedTgChatId = res.userId;
              enrichedFields.push("telegram_chat_id");
            }
            const hasTgSocial = existingSocials.some((s) => s.kind === "telegram");
            if (!hasTgSocial && (res.username || res.userId)) {
              existingSocials.push({
                kind: "telegram",
                value: res.username ? `@${res.username.replace(/^@/, "")}` : `tg://user?id=${res.userId}`,
              });
              enrichedFields.push("socials:telegram");
            }
          }
        } catch {
          // Ошибка проверки одного канала не должна ломать остальные
        }
      }

      // 2. Проверка MAX по текущему номеру
      if (selectedChannels.includes("max") && !maxRes?.exists) {
        if (!channelsChecked.includes("max")) {
          channelsChecked.push("max");
        }
        try {
          const res = await this.providers.checkMax(phoneDigits, tenantId);
          maxRes = res;
          if (res.exists) {
            maxMatchedDigits = phoneDigits;
          }
        } catch {
          // пропускаем ошибку канала
        }
      }

      // 3. Проверка WhatsApp
      if (selectedChannels.includes("whatsapp") && !waRes?.exists) {
        if (!channelsChecked.includes("whatsapp")) {
          channelsChecked.push("whatsapp");
        }
        try {
          const res = await this.providers.checkWhatsApp(phoneDigits, tenantId);
          waRes = res;
          if (res.exists) {
            waMatchedDigits = phoneDigits;
            const waValue = `+${phoneDigits}`;
            if (!updatedWhatsapp) {
              updatedWhatsapp = waValue;
              enrichedFields.push("whatsapp");
            }
            const hasWaSocial = existingSocials.some((s) => s.kind === "whatsapp");
            if (!hasWaSocial) {
              existingSocials.push({
                kind: "whatsapp",
                value: waValue,
              });
              enrichedFields.push("socials:whatsapp");
            }
          }
        } catch {
          // пропускаем ошибку канала
        }
      }
    }

    // Fallback для MAX по max_user_id / max_chat_id при privacy-скрытии по всем номерам
    if (selectedChannels.includes("max")) {
      if (!channelsChecked.includes("max")) {
        channelsChecked.push("max");
      }
      try {
        if ((!maxRes || !maxRes.exists || !maxRes.userId) && (maxUserId || maxChatId) && this.providers.checkMaxByContact) {
          if (!maxByContactRes) {
            maxByContactRes = await this.providers.checkMaxByContact({ tenantId, maxUserId, maxChatId });
          }
          if (maxByContactRes?.exists) {
            maxRes = {
              ...maxByContactRes,
              link: maxRes?.link ?? maxByContactRes.link,
            };
          }
        }
        if (maxRes?.exists) {
          if (maxRes.phone && (!contact.phone || !contact.phone.trim()) && !options?.phoneOverride && !resolvedMaxPhone) {
            const fromMaxDigits = normalizePhoneDigits(maxRes.phone);
            if (fromMaxDigits.length >= 10 && fromMaxDigits.length <= 15) {
              resolvedMaxPhone = `+${fromMaxDigits}`;
              if (!enrichedFields.includes("phone")) {
                enrichedFields.push("phone");
              }
            }
          }
          const resolvedMaxDigits = maxRes.phone ? normalizePhoneDigits(maxRes.phone) : "";
          const fallbackMaxPhone =
            resolvedMaxDigits.length >= 10
              ? `+${resolvedMaxDigits}`
              : maxMatchedDigits
                ? `+${maxMatchedDigits}`
                : "";
          const maxVal =
            maxRes.link ??
            (maxRes.username ? `@${maxRes.username}` : fallbackMaxPhone || maxRes.userId || maxChatId || "");
          if (maxVal) {
            const existingMax = existingSocials.find((s) => s.kind === "max");
            if (existingMax) {
              if (existingMax.value.startsWith("max://user") && (maxMatchedDigits || maxRes.username || maxRes.link)) {
                existingMax.value = maxVal;
                enrichedFields.push("socials:max");
              }
            } else {
              existingSocials.push({
                kind: "max",
                value: maxVal,
              });
              enrichedFields.push("socials:max");
            }
          }
        }
      } catch {
        // пропускаем ошибку канала
      }
    }

    // 3.5. Определение имени с жестким приоритетом источников:
    // Приоритет 1: MAX (официальный мессенджер, прямая привязка к номеру)
    // Приоритет 2: Telegram Display Name (очищенный от суффиксов компаний, доменов и ролей)
    // Приоритет 3: Telegram username (СТРОГО по словарю реальных имен, запрет транслитерации ников вроде toxasagmsk)
    // Фоллбэк: если имя не подтверждено — не выдумывать и не транслитерировать ники
    if (shouldUpdateName) {
      let candidateName: { firstName: string; lastName?: string } | null = null;

      // 1. MAX
      if (maxRes?.exists && (maxRes.firstName || maxRes.lastName)) {
        const rawMax = `${maxRes.firstName || ""} ${maxRes.lastName || ""}`.trim();
        const cleanedMax = cleanContactDisplayName(rawMax);
        if (cleanedMax && !isPlaceholderName(cleanedMax.firstName, cleanedMax.lastName)) {
          candidateName = cleanedMax;
        }
      }

      // 2. Telegram display name
      if (!candidateName && tgRes?.exists && (tgRes.firstName || tgRes.lastName)) {
        const rawTg = `${tgRes.firstName || ""} ${tgRes.lastName || ""}`.trim();
        const cleanedTg = cleanContactDisplayName(rawTg);
        if (cleanedTg && !isPlaceholderName(cleanedTg.firstName, cleanedTg.lastName)) {
          candidateName = cleanedTg;
        }
      }

      // 3. Telegram username (только если совпало со словарем имен)
      if (!candidateName && tgRes?.exists && (updatedTgUsername || tgRes.username)) {
        const parsedTg = parseNameFromTelegramUsername(updatedTgUsername || tgRes.username);
        if (parsedTg && !isPlaceholderName(parsedTg.firstName, parsedTg.lastName)) {
          candidateName = parsedTg;
        }
      }

      if (candidateName) {
        updatedFirstName = candidateName.firstName;
        updatedLastName = candidateName.lastName ?? null;
        enrichedFields.push("name");
      }
    } else if ((!updatedLastName || !updatedLastName.trim()) && maxRes?.exists && maxRes.lastName) {
      const cleanedMax = cleanContactDisplayName(`${maxRes.firstName || ""} ${maxRes.lastName}`.trim());
      if (
        cleanedMax?.lastName &&
        (!cleanedMax.firstName || !updatedFirstName || firstNamesCompatible(cleanedMax.firstName, updatedFirstName))
      ) {
        updatedLastName = cleanedMax.lastName;
        enrichedFields.push("name");
      }
    }

    // 3.5. Нормализация legacy socials (если ранее туда попал служебный max://user?id=...)
    if (primaryPhoneDigits) {
      for (const social of existingSocials) {
        if (social.kind === "max" && social.value.startsWith("max://user")) {
          social.value = `+${primaryPhoneDigits}`;
          if (!enrichedFields.includes("socials:max")) {
            enrichedFields.push("socials:max");
          }
        }
      }
    }

    // 4. Если хотя бы одно поле обогатилось — обновляем контакт в транзакции
    if (enrichedFields.length > 0) {
      await transaction(async (tx) => {
        await tx.query(
          `UPDATE contacts
           SET first_name = $1,
               last_name = $2,
               telegram_username = $3,
               telegram_chat_id = $4,
               whatsapp = $5,
               socials = $6,
               phone = COALESCE($9, phone),
               phone_calling_code = CASE WHEN $9::text IS NOT NULL THEN COALESCE(NULLIF(phone_calling_code, ''), '+7') ELSE phone_calling_code END,
               phone_country_code = CASE WHEN $9::text IS NOT NULL THEN COALESCE(NULLIF(phone_country_code, ''), 'RU') ELSE phone_country_code END,
               updated_at = now()
           WHERE id = $7 AND tenant_id = $8`,
          [
            updatedFirstName,
            updatedLastName,
            updatedTgUsername,
            updatedTgChatId,
            updatedWhatsapp,
            JSON.stringify(existingSocials),
            contactId,
            tenantId,
            resolvedMaxPhone,
          ],
        );

        if (enrichedFields.includes("name")) {
          const resolvedFullName = `${updatedFirstName} ${updatedLastName || ""}`.trim();
          await tx.query(
            `UPDATE deals
             SET title = 'Заявка от ' || $1 || ' (' || 
                 COALESCE(
                   CASE 
                     WHEN title LIKE '%(Онлайн-чат)%' THEN 'Онлайн-чат'
                     WHEN title LIKE '%(Telegram)%' THEN 'Telegram'
                     WHEN title LIKE '%(WhatsApp)%' THEN 'WhatsApp'
                     WHEN title LIKE '%(MAX)%' THEN 'MAX'
                     ELSE 'Прямое обращение'
                   END, 'Прямое обращение'
                 ) || ')',
                 updated_at = now()
             WHERE contact_id = $2 AND tenant_id = $3
               AND (title ILIKE 'Заявка от Клиент%' OR title ILIKE 'Заявка от Посетитель%' OR title ILIKE 'Заявка от +%' OR title ILIKE 'Заявка от Отладчик%' OR title ILIKE 'Заявка от Без имени%')`,
            [resolvedFullName, contactId, tenantId],
          );
        }

        if (enrichedFields.includes("name") || resolvedMaxPhone !== null) {
          await syncRepairOrdersFromContactInTx(tx, tenantId, contactId, {
            fullName: enrichedFields.includes("name")
              ? formatContactFullName({
                  firstName: updatedFirstName,
                  lastName: updatedLastName,
                  middleName: contact.middle_name ?? "",
                })
              : undefined,
            phone: resolvedMaxPhone ?? undefined,
            previousPhone: contact.phone ?? "",
          });
        }
      });
    }

    // 4.5. Сохраняем статус и результаты обогащения в custom_fields
    const prevEnrichment =
      cf.enrichment && typeof cf.enrichment === "object"
        ? (cf.enrichment as {
            channels?: {
              max?: {
                exists?: unknown;
                username?: unknown;
                userId?: unknown;
                phone?: unknown;
              };
            };
          })
        : undefined;
    const prevMaxMeta = prevEnrichment?.channels?.max;
    const preserveConfirmedMax =
      !maxRes?.exists &&
      Boolean(maxRes?.error) &&
      maxRes?.isBot !== true &&
      (Boolean(maxUserId || maxChatId) || prevMaxMeta?.exists === true);

    const maxMeta = preserveConfirmedMax
      ? {
          exists: true,
          username: typeof prevMaxMeta?.username === "string" ? prevMaxMeta.username : null,
          userId: (typeof prevMaxMeta?.userId === "string" ? prevMaxMeta.userId : null) ?? maxUserId ?? null,
          phone: typeof prevMaxMeta?.phone === "string" ? prevMaxMeta.phone : null,
          error: maxRes?.error ?? null,
        }
      : {
          exists: maxRes?.exists ?? false,
          username: maxRes?.username ?? null,
          userId: maxRes?.userId ?? maxUserId ?? null,
          phone: maxRes?.phone ?? null,
          error: maxRes?.error ?? null,
        };

    const enrichmentMeta = {
      status: "completed",
      checked_at: new Date().toISOString(),
      checked_phones: candidatePhoneDigits.map((d) => `+${d}`),
      channels: {
        telegram: {
          exists: tgRes?.exists ?? false,
          username: tgRes?.username ?? null,
          userId: tgRes?.userId ?? null,
          error: tgRes?.error ?? null,
        },
        max: maxMeta,
        whatsapp: {
          exists: waRes?.exists ?? false,
          phone: waRes?.exists && waMatchedDigits ? `+${waMatchedDigits}` : null,
          error: waRes?.error ?? null,
        },
      },
      enriched_fields: enrichedFields,
    };

    const discoveredMaxUserId = maxRes?.exists && maxRes.userId && !maxUserId ? maxRes.userId : null;

    try {
      await query(
        `UPDATE contacts
         SET custom_fields = CASE
               WHEN $4::text IS NOT NULL
               THEN jsonb_set(
                      jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{enrichment}', $1::jsonb, true),
                      '{max_user_id}',
                      to_jsonb($4::text),
                      true
                    )
               ELSE jsonb_set(COALESCE(custom_fields, '{}'::jsonb), '{enrichment}', $1::jsonb, true)
             END,
             updated_at = now()
         WHERE id = $2 AND tenant_id = $3`,
        [JSON.stringify(enrichmentMeta), contactId, tenantId, discoveredMaxUserId],
      );
    } catch {
      // Игнорируем ошибку обновления custom_fields
    }

    // 5. Логируем результаты верификации мессенджеров в таймлайн сделки и активность контакта
    try {
      let targetDealId = options?.dealId;
      if (!targetDealId) {
        const dealRow = await queryOne<{ id: string }>(
          `SELECT id FROM deals
           WHERE contact_id = $1 AND tenant_id = $2 AND deleted_at IS NULL
           ORDER BY created_at DESC LIMIT 1`,
          [contactId, tenantId],
        );
        targetDealId = dealRow?.id;
      }

      if (targetDealId) {
        const displayTarget = hasValidPhone
          ? candidatePhoneDigits.map((d) => `+${d}`).join(", ")
          : `MAX ID ${maxUserId || maxChatId || contactId}`;
        const isDummy = hasValidPhone ? candidatePhoneDigits.every((d) => isFakeOrDummyPhone(d)) : false;
        const tgLabel = formatMessengerAuditLabel(
          "Telegram",
          tgRes,
          tgRes?.exists ? `найден (${tgRes.username ? `@${tgRes.username}` : `ID: ${tgRes.userId}`})` : undefined,
        );
        const waLabel = formatMessengerAuditLabel(
          "WhatsApp",
          waRes,
          waRes?.exists && waMatchedDigits ? `активен (+${waMatchedDigits})` : undefined,
        );
        const maxLabel = formatMessengerAuditLabel(
          "MAX",
          maxRes,
          maxRes?.exists ? `найден (${maxRes.username ? `@${maxRes.username}` : maxRes.phone || maxRes.userId || "активен"})` : undefined,
        );

        const dummyHeader = isDummy ? "⚠️ Внимание: номер определен как фиктивный/тестовый!\n" : "";
        const auditMessage = `${dummyHeader}Результат проверки мессенджеров для ${displayTarget}:\n• ${tgLabel}\n• ${waLabel}\n• ${maxLabel}`;

        const auditMetaPhone = hasValidPhone ? `+${primaryPhoneDigits}` : displayTarget;
        const auditMeta = JSON.stringify({
          event: "messenger_verification",
          phone: auditMetaPhone,
          isFake: isDummy,
          telegram: tgRes?.exists ?? false,
          whatsapp: waRes?.exists ?? false,
          max: maxRes?.exists ?? false,
        });

        const existingAudit = await queryOne<{ id: string }>(
          `SELECT id FROM deal_messages
           WHERE tenant_id = $1 AND deal_id = $2
             AND source = 'system'
             AND metadata->>'event' = 'messenger_verification'
             AND metadata->>'phone' = $3
             AND created_at >= now() - interval '24 hours'
           LIMIT 1`,
          [tenantId, targetDealId, auditMetaPhone],
        );

        if (existingAudit) {
          await query(
            `UPDATE deal_messages
             SET content = $1, metadata = $2::jsonb
             WHERE id = $3 AND tenant_id = $4`,
            [auditMessage, auditMeta, existingAudit.id, tenantId],
          );
        } else {
          await query(
            `INSERT INTO deal_messages
               (tenant_id, deal_id, source, direction, sender_name, content, channel, delivery_status, metadata)
             VALUES ($1, $2, 'system', 'neutral', 'Система', $3, 'system', 'neutral', $4::jsonb)`,
            [tenantId, targetDealId, auditMessage, auditMeta],
          );
        }
      }
    } catch {
      // Ошибки логирования аудита не блокируют возврат результата
    }

    return {
      contactId,
      phone: rawPhone,
      ok: true,
      enrichedFields,
      channelsChecked,
    };
  }

  /**
   * Сквозной резолвинг клиента по номеру телефона:
   * 1. Поиск в базе контактов CRM текущего тенанта (прошлые заявки/наряды).
   * 2. Асинхронный опрос подключенных каналов мессенджеров (Telegram, WhatsApp, MAX) с circuit breaker таймаутом <= 2.5 сек.
   * 3. Ранжирование достоверности и формирование агрегированного результата ФИО.
   */
  async lookupClientByPhone(
    tenantId: string,
    rawPhone: string,
    options?: { timeoutMs?: number; skipChannels?: boolean },
  ): Promise<ClientPhoneLookupResult> {
    const phoneDigits = normalizePhoneDigits(rawPhone);
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      return {
        phone: rawPhone,
        found: false,
        suggestedName: null,
        sources: [],
        channelsChecked: [],
        existingClient: null,
      };
    }

    const searchSuffix = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
    const sources: MessengerSourceInfo[] = [];
    const channelsChecked: string[] = [];

    // 1. Поиск контакта в базе CRM текущего тенанта
    const contactRow = await queryOne<{
      id: string;
      first_name: string;
      last_name: string | null;
      middle_name: string | null;
      phone: string | null;
      email: string | null;
      company_id: string | null;
      company_name: string | null;
      telegram_username: string | null;
      whatsapp: string | null;
      socials: ContactSocialJson[] | null;
      custom_fields: Record<string, unknown> | null;
    }>(
      `SELECT id, first_name, last_name, middle_name, phone, email, company_id, company_name,
              telegram_username, whatsapp, socials, custom_fields
       FROM contacts
       WHERE tenant_id = $1 AND deleted_at IS NULL
         AND (
           regexp_replace(phone, '[^0-9]', '', 'g') LIKE '%' || $2
           OR additional_phones::text LIKE '%' || $2 || '%'
         )
       ORDER BY updated_at DESC
       LIMIT 1`,
      [tenantId, searchSuffix],
    );

    let existingClient: ClientPhoneLookupResult["existingClient"] = null;
    let crmNameValid: string | null = null;

    if (contactRow) {
      existingClient = {
        id: contactRow.id,
        firstName: contactRow.first_name,
        lastName: contactRow.last_name,
        middleName: contactRow.middle_name,
        phone: contactRow.phone,
        email: contactRow.email,
        companyId: contactRow.company_id,
        companyName: contactRow.company_name,
      };

      channelsChecked.push("crm");
      const isPlaceholder = isPlaceholderName(contactRow.first_name, contactRow.last_name);
      if (!isPlaceholder) {
        crmNameValid = [contactRow.last_name, contactRow.first_name, contactRow.middle_name]
          .filter(Boolean)
          .join(" ")
          .trim();
        if (crmNameValid) {
          sources.push({
            channel: "crm",
            name: crmNameValid,
            phone: contactRow.phone ?? `+${phoneDigits}`,
            isVerified: true,
          });
        }
      }

      if (contactRow.telegram_username) {
        sources.push({
          channel: "telegram",
          name: `@${contactRow.telegram_username.replace(/^@/, "")}`,
          username: contactRow.telegram_username.replace(/^@/, ""),
          isVerified: true,
        });
      }
      if (contactRow.whatsapp) {
        sources.push({
          channel: "whatsapp",
          name: contactRow.whatsapp,
          phone: contactRow.whatsapp,
          isVerified: true,
        });
      }
      if (Array.isArray(contactRow.socials)) {
        for (const soc of contactRow.socials) {
          if (soc.kind === "max" && soc.value) {
            sources.push({
              channel: "max",
              name: soc.value,
              username: soc.value.startsWith("@") ? soc.value.slice(1) : undefined,
              isVerified: true,
            });
          }
        }
      }
    }

    if (options?.skipChannels) {
      return {
        phone: `+${phoneDigits}`,
        found: sources.length > 0 || existingClient !== null,
        suggestedName: crmNameValid,
        sources,
        channelsChecked,
        existingClient,
      };
    }

    // 2. Параллельный асинхронный опрос подключенных каналов мессенджеров (с circuit breaker)
    const timeoutMs = options?.timeoutMs ?? 2200;
    let tgRes: TelegramProfileResolved | null = null;
    let maxRes: MaxProfileResolved | null = null;
    let waRes: WhatsAppProfileResolved | null = null;

    try {
      channelsChecked.push("telegram", "max", "whatsapp");

      const checkTg = this.providers.checkTelegram(phoneDigits, tenantId).catch((err) => ({
        exists: false,
        error: String(err),
      }));
      const checkMax = this.providers.checkMax(phoneDigits, tenantId).catch((err) => ({
        exists: false,
        error: String(err),
      }));
      const checkWa = this.providers.checkWhatsApp(phoneDigits, tenantId).catch((err) => ({
        exists: false,
        error: String(err),
      }));

      const timeoutPromise = new Promise<{ timeout: true }>((resolve) =>
        setTimeout(() => resolve({ timeout: true }), timeoutMs),
      );

      const batchResult = await Promise.race([
        Promise.allSettled([checkTg, checkMax, checkWa]),
        timeoutPromise,
      ]);

      if (Array.isArray(batchResult)) {
        const [tgSettled, maxSettled, waSettled] = batchResult;
        if (tgSettled.status === "fulfilled") tgRes = tgSettled.value;
        if (maxSettled.status === "fulfilled") maxRes = maxSettled.value;
        if (waSettled.status === "fulfilled") waRes = waSettled.value;
      }
    } catch {
      // Игнорируем сетевые сбои
    }

    // 3. Обработка профилей мессенджеров
    let maxSuggestedName: string | null = null;
    let tgSuggestedName: string | null = null;

    if (maxRes?.exists) {
      const rawMax = `${maxRes.firstName || ""} ${maxRes.lastName || ""}`.trim();
      const cleaned = cleanContactDisplayName(rawMax);
      if (cleaned && !isPlaceholderName(cleaned.firstName, cleaned.lastName)) {
        maxSuggestedName = [cleaned.lastName, cleaned.firstName].filter(Boolean).join(" ").trim();
      }
      const existingMaxSource = sources.find((s) => s.channel === "max");
      if (!existingMaxSource) {
        sources.push({
          channel: "max",
          name: maxSuggestedName || (maxRes.username ? `@${maxRes.username}` : (maxRes.link || `+${phoneDigits}`)),
          username: maxRes.username,
          isVerified: true,
        });
      }
    }

    if (tgRes?.exists) {
      const rawTg = `${tgRes.firstName || ""} ${tgRes.lastName || ""}`.trim();
      const cleaned = cleanContactDisplayName(rawTg);
      if (cleaned && !isPlaceholderName(cleaned.firstName, cleaned.lastName)) {
        tgSuggestedName = [cleaned.lastName, cleaned.firstName].filter(Boolean).join(" ").trim();
      } else if (tgRes.username) {
        const parsedFromName = parseNameFromTelegramUsername(tgRes.username);
        if (parsedFromName && !isPlaceholderName(parsedFromName.firstName, parsedFromName.lastName)) {
          tgSuggestedName = [parsedFromName.lastName, parsedFromName.firstName].filter(Boolean).join(" ").trim();
        }
      }
      const existingTgSource = sources.find((s) => s.channel === "telegram");
      if (!existingTgSource) {
        sources.push({
          channel: "telegram",
          name: tgSuggestedName || (tgRes.username ? `@${tgRes.username.replace(/^@/, "")}` : `Telegram ID: ${tgRes.userId}`),
          username: tgRes.username ? tgRes.username.replace(/^@/, "") : undefined,
          avatarUrl: tgRes.avatarUrl,
          isVerified: true,
        });
      }
    }

    let waSuggestedName: string | null = null;
    if (waRes?.exists) {
      if (waRes.name) {
        const cleaned = cleanContactDisplayName(waRes.name);
        if (cleaned && !isPlaceholderName(cleaned.firstName, cleaned.lastName)) {
          waSuggestedName = [cleaned.lastName, cleaned.firstName].filter(Boolean).join(" ").trim() || waRes.name;
        }
      }
      const existingWaSource = sources.find((s) => s.channel === "whatsapp");
      if (!existingWaSource) {
        sources.push({
          channel: "whatsapp",
          name: waSuggestedName || `+${phoneDigits}`,
          phone: `+${phoneDigits}`,
          isVerified: true,
        });
      }
    }

    // 4. Ранжирование достоверности имени (CRM -> MAX -> Telegram Display Name -> WhatsApp)
    let finalSuggestedName: string | null = null;
    let suggestedSource: "crm" | "telegram" | "whatsapp" | "max" | null = null;
    if (crmNameValid) {
      finalSuggestedName = crmNameValid;
      suggestedSource = "crm";
    } else if (maxSuggestedName) {
      finalSuggestedName = maxSuggestedName;
      suggestedSource = "max";
    } else if (tgSuggestedName) {
      finalSuggestedName = tgSuggestedName;
      suggestedSource = "telegram";
    } else if (waSuggestedName) {
      finalSuggestedName = waSuggestedName;
      suggestedSource = "whatsapp";
    }

    return {
      phone: `+${phoneDigits}`,
      found: sources.length > 0 || existingClient !== null,
      suggestedName: finalSuggestedName,
      suggestedSource,
      sources,
      channelsChecked,
      existingClient,
    };
  }

  // --- Реализации провайдеров по умолчанию ---

  private async defaultTelegramProvider(phone: string, tenantId: string): Promise<TelegramProfileResolved> {
    try {
      const resolved = await resolveTelegramPhone(tenantId, phone);
      if (resolved && resolved.exists) {
        return {
          exists: true,
          userId: resolved.userId,
          username: resolved.username,
          firstName: resolved.firstName,
          lastName: resolved.lastName,
        };
      }
    } catch {
      // Игнорируем и пробуем bridge fallback
    }

    const bridgeUrl = process.env.GRAMJS_BRIDGE_URL ?? "http://gramjs-bridge:3008";
    const token = process.env.VOXLY_SERVICE_TOKEN;
    if (!token) return { exists: false, error: "VOXLY_SERVICE_TOKEN unset" };

    try {
      const res = await fetch(`${bridgeUrl.replace(/\/$/, "")}/users/by-phone`, {
        signal: AbortSignal.timeout(10_000),
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ phone: `+${phone}` }),
      });
      if (!res.ok) return { exists: false, error: `HTTP ${res.status}` };
      const data = (await res.json()) as {
        ok?: boolean;
        exists?: boolean;
        userId?: string;
        username?: string;
        firstName?: string;
        lastName?: string;
        avatarUrl?: string;
      };
      return {
        exists: Boolean(data.ok && data.exists),
        userId: data.userId,
        username: data.username,
        firstName: data.firstName,
        lastName: data.lastName,
        avatarUrl: data.avatarUrl,
      };
    } catch (err) {
      return { exists: false, error: String(err) };
    }
  }

  private async getActiveMaxAccounts(
    tenantId: string,
    options?: { scope?: "tenant" | "platform_fallback" },
  ): Promise<ActiveMaxAccountRow[]> {
    const scope = options?.scope ?? "tenant";
    const accounts = await runWithPlatformScope(() =>
      scope === "platform_fallback"
        ? query<ActiveMaxAccountRow>(
            `SELECT id, tenant_id, credentials FROM channel_accounts
             WHERE channel = 'max' AND status = 'connected' AND deleted_at IS NULL
               AND tenant_id::text <> $1
             ORDER BY connected_at DESC NULLS LAST
             LIMIT 10`,
            [tenantId],
          )
        : query<ActiveMaxAccountRow>(
            `SELECT id, tenant_id, credentials FROM channel_accounts
             WHERE tenant_id = $1 AND channel = 'max' AND status = 'connected' AND deleted_at IS NULL
             ORDER BY connected_at DESC NULLS LAST`,
            [tenantId],
          ),
    );
    const preferredAccountId =
      scope === "platform_fallback" ? process.env.PLATFORM_MAX_LOOKUP_ACCOUNT_ID?.trim() || null : null;
    if (accounts.length <= 1) return accounts;

    const { messagingRegistry } = await import("../messaging/messaging-registry.js");
    const nativeLiveIds = messagingRegistry.getMaxTsAdapter().getLiveBotIds();
    const hasBridgeAccount = accounts.some((a) => {
      const p = a.credentials?.provider ?? a.credentials?.adapter;
      return p !== "native-ts" && p !== "ts";
    });
    const bridgeLiveIds = hasBridgeAccount
      ? await new MaxBridgeService().getLiveBotIds().catch(() => null)
      : null;
    const liveIds = new Set<string>();
    for (const acc of accounts) {
      if (nativeLiveIds.has(acc.id) || bridgeLiveIds?.has(acc.id)) {
        liveIds.add(acc.id);
      }
    }
    return prioritizeMaxLookupAccounts(accounts, liveIds, preferredAccountId);
  }

  private async defaultMaxByContactProvider(params: {
    tenantId: string;
    maxUserId?: string;
    maxChatId?: string;
  }): Promise<MaxProfileResolved> {
    if (!params.maxUserId && !params.maxChatId) {
      return { exists: false };
    }
    try {
      const accounts = await this.getActiveMaxAccounts(params.tenantId);
      if (accounts.length === 0) return { exists: false, error: "No active MAX account" };

      const { messagingRegistry } = await import("../messaging/messaging-registry.js");
      let fallbackMatch: MaxProfileResolved | null = null;
      let lastError: string | undefined;

      for (const account of accounts) {
        const provider = account.credentials?.provider ?? account.credentials?.adapter;
        if (provider !== "native-ts" && provider !== "ts") continue;

        const res = await messagingRegistry
          .getMaxTsAdapter()
          .lookupProfileByUserId(params.tenantId, account.id, params.maxUserId, params.maxChatId);
        if (res.exists) {
          if (res.phone) {
            return {
              ...fallbackMatch,
              ...res,
            };
          }
          if (!fallbackMatch) {
            fallbackMatch = res;
          }
        }
        if (res.error) {
          lastError = res.error;
        }
      }

      return fallbackMatch ?? { exists: false, error: lastError };
    } catch (err) {
      return { exists: false, error: String(err) };
    }
  }

  private async tryMaxAccountsByPhone(
    accounts: ReadonlyArray<ActiveMaxAccountRow>,
    phone: string,
    fallbackTenantId: string,
    bridgeUrl: string,
    token: string | undefined,
  ): Promise<{ matched?: MaxProfileResolved; hadSuccessResponse: boolean; lastError?: string }> {
    let lastError: string | undefined;
    let hadSuccessResponse = false;

    for (const account of accounts) {
      const accountTenantId = account.tenant_id ?? fallbackTenantId;
      const provider = account.credentials?.provider ?? account.credentials?.adapter;
      if (provider === "native-ts" || provider === "ts") {
        try {
          const { messagingRegistry } = await import("../messaging/messaging-registry.js");
          const nativeRes = await messagingRegistry
            .getMaxTsAdapter()
            .lookupProfileByPhone(accountTenantId, account.id, `+${phone}`);
          if (nativeRes.exists) {
            return { matched: nativeRes, hadSuccessResponse: true };
          }
          if (nativeRes.error) {
            lastError = nativeRes.error;
            continue;
          }
          hadSuccessResponse = true;
          continue;
        } catch (err) {
          lastError = String(err);
          continue;
        }
      }

      if (!token) {
        lastError = "VOXLY_SERVICE_TOKEN unset";
        continue;
      }
      try {
        const res = await fetch(`${bridgeUrl.replace(/\/$/, "")}/users/by-phone`, {
          signal: AbortSignal.timeout(10_000),
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ botId: account.id, phone: `+${phone}` }),
        });
        if (!res.ok) {
          lastError = `HTTP ${res.status}`;
          continue;
        }
        const data = (await res.json()) as {
          ok?: boolean;
          exists?: boolean;
          userId?: string;
          username?: string;
          firstName?: string;
          lastName?: string;
          link?: string;
          error?: string;
        };
        const bridgeRes: MaxProfileResolved = {
          exists: Boolean(data.ok && data.exists),
          userId: data.userId,
          username: data.username,
          firstName: data.firstName,
          lastName: data.lastName,
          link: data.link,
          error: data.error ?? undefined,
        };
        if (bridgeRes.exists) {
          return { matched: bridgeRes, hadSuccessResponse: true };
        }
        if (bridgeRes.error || data.ok === false) {
          lastError = bridgeRes.error ?? "Bridge lookup failed";
          continue;
        }
        hadSuccessResponse = true;
      } catch (err) {
        lastError = String(err);
      }
    }

    return { hadSuccessResponse, lastError };
  }

  private async defaultMaxProvider(phone: string, tenantId: string): Promise<MaxProfileResolved> {
    const bridgeUrl = process.env.MAX_BRIDGE_URL ?? "http://max-bridge:3010";
    const token = process.env.VOXLY_SERVICE_TOKEN;

    try {
      const ownAccounts = await this.getActiveMaxAccounts(tenantId, { scope: "tenant" });
      let lastError: string | undefined;

      if (ownAccounts.length > 0) {
        const ownAttempt = await this.tryMaxAccountsByPhone(ownAccounts, phone, tenantId, bridgeUrl, token);
        if (ownAttempt.matched) {
          return ownAttempt.matched;
        }
        if (ownAttempt.hadSuccessResponse) {
          return { exists: false };
        }
        lastError = ownAttempt.lastError;
      }

      // Если у тенанта нет своего живого MAX-аккаунта (или все вернули ошибку), используем платформенный fallback.
      const ownIds = new Set(ownAccounts.map((acc) => acc.id));
      const fallbackAccounts = (await this.getActiveMaxAccounts(tenantId, { scope: "platform_fallback" })).filter(
        (acc) => !ownIds.has(acc.id),
      );
      if (fallbackAccounts.length > 0) {
        const fallbackAttempt = await this.tryMaxAccountsByPhone(
          fallbackAccounts,
          phone,
          tenantId,
          bridgeUrl,
          token,
        );
        if (fallbackAttempt.matched) {
          return fallbackAttempt.matched;
        }
        if (fallbackAttempt.hadSuccessResponse) {
          return { exists: false };
        }
        lastError = fallbackAttempt.lastError ?? lastError;
      }

      if (ownAccounts.length === 0 && fallbackAccounts.length === 0) {
        return { exists: false, error: "No active MAX account" };
      }
      return { exists: false, error: lastError ?? "No active MAX account" };
    } catch (err) {
      return { exists: false, error: String(err) };
    }
  }

  private async tryWhatsAppInstances(
    evo: WhatsappEvolutionService,
    instanceNames: ReadonlyArray<string>,
    cleanDigits: string,
  ): Promise<{ matched?: WhatsAppProfileResolved; hadExplicitNegative: boolean; lastError?: string }> {
    let hadExplicitNegative = false;
    let lastError: string | undefined;

    for (const instanceName of instanceNames) {
      try {
        const res = await evo.checkNumberStatus(instanceName, [cleanDigits]);
        const matched = res.find((r) => r.exists);
        if (matched) {
          let profileName: string | undefined;
          try {
            const profile = await evo.fetchProfile(instanceName, cleanDigits);
            if (profile?.name) {
              profileName = profile.name;
            }
          } catch {
            // Игнорируем ошибку загрузки имени профиля: факт наличия номера уже подтверждён.
          }
          return {
            matched: {
              exists: true,
              jid: matched.jid,
              phone: `+${cleanDigits}`,
              name: profileName,
            },
            hadExplicitNegative: false,
          };
        }
        if (res.length > 0) {
          hadExplicitNegative = true;
          return { hadExplicitNegative: true };
        }
        lastError = `WhatsApp instance ${instanceName} returned empty status`;
      } catch (err) {
        lastError = String(err);
      }
    }

    return { hadExplicitNegative, lastError };
  }

  private async defaultWhatsAppProvider(phone: string, tenantId: string): Promise<WhatsAppProfileResolved> {
    const evo = new WhatsappEvolutionService();
    if (!evo.isConfigured) return { exists: false, error: "Evolution API not configured" };

    try {
      const cleanDigits = phone.replace(/\D/g, "");
      const ownAccounts = await runWithPlatformScope(() =>
        query<{ credentials?: { instanceName?: string } | null }>(
          `SELECT credentials FROM channel_accounts
           WHERE tenant_id = $1 AND channel = 'whatsapp' AND status = 'connected' AND deleted_at IS NULL
           ORDER BY connected_at DESC NULLS LAST
           LIMIT 5`,
          [tenantId],
        ),
      );
      const ownInstances = extractWhatsAppLookupInstances(ownAccounts);
      let lastError: string | undefined;

      if (ownInstances.length > 0) {
        const ownAttempt = await this.tryWhatsAppInstances(evo, ownInstances, cleanDigits);
        if (ownAttempt.matched) {
          return ownAttempt.matched;
        }
        if (ownAttempt.hadExplicitNegative) {
          return { exists: false, phone: `+${cleanDigits}` };
        }
        lastError = ownAttempt.lastError;
      }

      // Платформенный fallback по активным WhatsApp-инстансам других тенантов (аналогично Telegram resolveUserByPhone).
      const preferredInstance = process.env.PLATFORM_WHATSAPP_LOOKUP_INSTANCE?.trim() || null;
      const fallbackAccounts = await runWithPlatformScope(() =>
        query<{ credentials?: { instanceName?: string } | null }>(
          `SELECT credentials FROM channel_accounts
           WHERE channel = 'whatsapp' AND status = 'connected' AND deleted_at IS NULL
             AND tenant_id::text <> $1
           ORDER BY connected_at DESC NULLS LAST
           LIMIT 10`,
          [tenantId],
        ),
      );
      const fallbackInstances = extractWhatsAppLookupInstances(
        fallbackAccounts,
        preferredInstance,
        new Set(ownInstances),
      );

      if (fallbackInstances.length > 0) {
        const fallbackAttempt = await this.tryWhatsAppInstances(evo, fallbackInstances, cleanDigits);
        if (fallbackAttempt.matched) {
          return fallbackAttempt.matched;
        }
        if (fallbackAttempt.hadExplicitNegative) {
          return { exists: false, phone: `+${cleanDigits}` };
        }
        lastError = fallbackAttempt.lastError ?? lastError;
      }

      if (ownInstances.length === 0 && fallbackInstances.length === 0) {
        return { exists: false, error: "No connected WhatsApp instance" };
      }
      return { exists: false, error: lastError ?? "No connected WhatsApp instance" };
    } catch (err) {
      return { exists: false, error: String(err) };
    }
  }
}
