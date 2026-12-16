import { z } from "zod";

import { CHANNEL_SLUGS, type ChannelSlug } from "../../types/index.js";

// ---------------------------------------------------------------------------
// Подключения каналов связи.
//
// Один модуль на пять каналов, а не пять почти одинаковых: набор полей у них
// совпадает, различается только способ авторизации, который лежит в
// `credentials JSONB`. Слаг канала приходит параметром маршрута и проверяется по
// закрытому множеству `CHANNEL_SLUGS` — то же значение используется гейтом
// `requireModule`, поэтому канал, не подключённый в маркетплейсе, отдаёт 403.
// ---------------------------------------------------------------------------

export const channelSlugSchema = z.enum(CHANNEL_SLUGS);

/**
 * Состояние соединения.
 *
 * `pending` отделён от `error`: аккаунт создан, но авторизация не завершена — это
 * исходное состояние, а не сбой, и в интерфейсе они выглядят по-разному
 * («Требуется авторизация» против «Ошибка соединения»).
 */
export const channelStatusSchema = z.enum(["pending", "connected", "error", "disabled"]);

export type ChannelStatus = z.infer<typeof channelStatusSchema>;

/**
 * Создание подключения.
 *
 * `credentials` принимается как `Record<string, unknown>`: набор полей зависит от
 * канала (bot token у Telegram, номер у WhatsApp), и единой схемы для всех пяти
 * не существует. Значение никогда не возвращается наружу.
 */
export const createChannelAccountSchema = z.object({
  label: z.string().trim().min(1, "Укажите название подключения").max(120),
  external_id: z.string().trim().min(1, "Укажите идентификатор аккаунта").max(200),
  credentials: z.record(z.unknown()).optional(),
  agent_id: z.string().uuid().nullable().optional(),
});

export type CreateChannelAccountPayload = z.infer<typeof createChannelAccountSchema>;

/**
 * Очищает и нормализует домен / URL сайта:
 * удаляет протокол (http://, https://), порт, пути (/path) и концевые знаки.
 */
export function normalizeDomain(input: string): string {
  if (!input) return "";
  let cleaned = input.trim().toLowerCase();
  cleaned = cleaned.replace(/^[a-z]+:\/\//i, "");
  cleaned = cleaned.replace(/[/?#].*$/, "");
  cleaned = cleaned.replace(/:\d+$/, "");
  cleaned = cleaned.replace(/[./]+$/, "");
  return cleaned;
}

export const DOMAIN_REGEX =
  /^[a-z0-9а-яё]([a-z0-9а-яё-]{0,61}[a-z0-9а-яё])?(\.[a-z0-9а-яё]([a-z0-9а-яё-]{0,61}[a-z0-9а-яё])?)+$/i;

export function isValidDomain(domain: string): boolean {
  const norm = normalizeDomain(domain);
  if (!norm) return false;
  if (norm === "localhost") return true;
  return DOMAIN_REGEX.test(norm);
}

export const widgetLocaleSchema = z.enum(["ru", "en"]);
export type WidgetLocale = z.infer<typeof widgetLocaleSchema>;

export const WIDGET_DEFAULT_STRINGS: Record<
  WidgetLocale,
  {
    title: string;
    greeting: string;
    placeholder: string;
    statusText: string;
    badgeText: string;
  }
> = {
  ru: {
    title: "Онлайн-консультант",
    greeting: "Здравствуйте! Чем я могу вам помочь? Напишите ваш вопрос, и я сразу отвечу.",
    placeholder: "Введите ваш вопрос...",
    statusText: "Онлайн",
    badgeText: "Задайте вопрос",
  },
  en: {
    title: "Chat with us",
    greeting: "Hello! How can we help you today? Feel free to ask any question.",
    placeholder: "Type your message...",
    statusText: "Online",
    badgeText: "Ask a question",
  },
};

/**
 * Схема запроса клонирования (дублирования) виджета.
 * Принимает новый домен/адрес сайта, опциональное имя и опционального агента.
 */
export const cloneChannelAccountSchema = z
  .object({
    label: z.string().trim().min(1, "Укажите название виджета").max(120).optional(),
    external_id: z.string().trim().min(1, "Укажите домен или адрес сайта").max(200).optional(),
    site_url: z.string().trim().min(1, "Укажите домен или адрес сайта").max(200).optional(),
    domain: z.string().trim().min(1, "Укажите домен или адрес сайта").max(200).optional(),
    agent_id: z.string().uuid("agent_id должен быть валидным UUID").nullable().optional(),
    locale: widgetLocaleSchema.optional(),
  })
  .refine((data) => Boolean(data.external_id || data.site_url || data.domain), {
    message: "Укажите адрес сайта или домен для нового виджета",
    path: ["external_id"],
  });

export type CloneChannelAccountPayload = z.infer<typeof cloneChannelAccountSchema>;

export const updateChannelAccountSchema = z
  .object({
    label: z.string().trim().min(1, "Укажите название подключения").max(120).optional(),
    status: channelStatusSchema.optional(),
    status_message: z.string().max(500).optional(),
    credentials: z.record(z.unknown()).optional(),
    agent_id: z.string().uuid().nullable().optional(),
    is_enabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Нечего обновлять: не передано ни одного поля",
  });

export type UpdateChannelAccountPayload = z.infer<typeof updateChannelAccountSchema>;

/**
 * Схема запроса настройки и кастомизации ссылок подключения (Direct / Tracking Links).
 */
export const customizeAccountLinksSchema = z.object({
  text: z.string().max(1000).optional(),
  startTag: z.string().max(64).optional(),
  btn: z.string().max(100).optional(),
});

export type CustomizeAccountLinksQuery = z.infer<typeof customizeAccountLinksSchema>;

/**
 * Прямые ссылки и умный редиректор сквозной аналитики для аккаунта канала.
 */
export interface ChannelAccountLinksDTO {
  /** Прямая ссылка на мессенджер (t.me/..., wa.me/..., max.ru/...) */
  directUrl: string;
  /** Умный редиректор сквозной аналитики с фиксацией UTM, ClientID и кода лида */
  trackingUrl: string;
  /** Тип подключённого аккаунта: бот компании, личный профиль (MTProto) или WABA */
  accountType: "bot" | "user_api" | "whatsapp" | "max" | "default";
  /** Очищенный логин или номер телефона для отображения */
  cleanIdentifier: string;
  /** Текст первого сообщения по умолчанию (для WhatsApp и Telegram User API) */
  defaultText?: string;
  /** Стартовый тег для ботов компании */
  startTag?: string;
  /** Идентификатор кнопки или виджета для сквозной аналитики */
  btnTag?: string;
}

/**
 * DTO подключения.
 *
 * `credentials` отсутствует намеренно для внешних каналов (токены не покидают сервер).
 * Для webchat возвращаются безопасные параметры внешнего вида виджета.
 */
export interface ChannelAccountDTO {
  id: string;
  channel: ChannelSlug;
  label: string;
  externalId: string;
  status: ChannelStatus;
  statusMessage: string;
  is_enabled?: boolean;
  isEnabled?: boolean;
  hasCredentials: boolean;
  /** Провайдер транспорта (например, 'native-ts' | 'max-bridge' для MAX). */
  provider?: string | null;
  /** Ссылка на профиль или бота MAX (для личных аккаунтов https://max.ru/u/...). */
  maxLink?: string | null;
  credentials?: Record<string, unknown>;
  /** Числовой id пользователя на стороне канала; у Telegram — tgUserId. */
  remoteUserId: string | null;
  lastSyncAt: string | null;
  historySyncStatus?: "idle" | "queued" | "syncing" | "completed" | "error";
  historySyncTotal?: number;
  historySyncProcessed?: number;
  historySyncMessages?: number;
  historySyncError?: string | null;
  historySyncStartedAt?: string | null;
  historySyncFinishedAt?: string | null;
  connectedAt: string | null;
  createdAt: string;
  boundAgentId?: string | null;
  boundAgentName?: string | null;
  /** Прямые ссылки и ссылки трекинга для кнопок на сайте */
  links?: ChannelAccountLinksDTO;
}

/** Сводка по каналу для шапки страницы. */
export interface ChannelSummaryDTO {
  channel: ChannelSlug;
  /** Сколько аккаунтов оплачено по тарифу (`installed_modules.quantity`). */
  quantity: number;
  /** Сколько фактически подключено. */
  connectedCount: number;
  total: number;
  trialEndsAt: string | null;
  trialActive: boolean;
  is_unlimited?: boolean;
  isUnlimited?: boolean;
}
