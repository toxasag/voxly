export type LandingModuleSlug =
  | "core_crm"
  | "service_center"
  | "finance"
  | "ai_bots"
  | "max"
  | "telegram"
  | "whatsapp"
  | "avito";

export interface LandingModulePriceItem {
  slug: LandingModuleSlug;
  name: string;
  shortNote: string;
  billingKind: "per_seat" | "flat" | "per_unit";
  basePrice: number;
  unitPrice: number;
  includedUnits: number;
  unitLabel: string;
  maxQuantity: number;
  required?: boolean;
  defaultQuantity: number;
}

export const TRIAL_DAYS = 14;
export const EXTRA_SEAT_PRICE = 200;
export const INCLUDED_SEATS = 10;
export const BASE_CRM_PRICE = 600;

export const LANDING_PRICING_MODULES: readonly LandingModulePriceItem[] = [
  {
    slug: "core_crm",
    name: "Базовая CRM + 1 сайт онлайн-чата",
    shortNote: "Сделки, контакты, ИНН (DaData/ФНС), задачи, 10 сотрудников и 1 виджет на сайт",
    billingKind: "per_seat",
    basePrice: BASE_CRM_PRICE,
    unitPrice: EXTRA_SEAT_PRICE,
    includedUnits: INCLUDED_SEATS,
    unitLabel: "сотр.",
    maxQuantity: 1,
    required: true,
    defaultQuantity: 1,
  },
  {
    slug: "service_center",
    name: "Сервисный центр и склад запчастей",
    shortNote: "Приёмка, наряды, серийники, партии FIFO, печать A4/80мм, QR-статус, ЗП мастерам",
    billingKind: "flat",
    basePrice: 500,
    unitPrice: 0,
    includedUnits: 0,
    unitLabel: "",
    maxQuantity: 1,
    defaultQuantity: 1,
  },
  {
    slug: "finance",
    name: "Финансы, P&L и Контур.Эльба",
    shortNote: "Кассы, ДДС, отчёт P&L, счета с ГОСТ-QR, 54-ФЗ, СБП и выгрузка в Эльбу",
    billingKind: "flat",
    basePrice: 500,
    unitPrice: 0,
    includedUnits: 0,
    unitLabel: "",
    maxQuantity: 1,
    defaultQuantity: 1,
  },
  {
    slug: "ai_bots",
    name: "ИИ-менеджер 24/7",
    shortNote: "Ответы по прайсу и складу, голос и фото, запись на слот, дообучение на сделках",
    billingKind: "per_unit",
    basePrice: 0,
    unitPrice: 500,
    includedUnits: 0,
    unitLabel: "агент",
    maxQuantity: 5,
    defaultQuantity: 1,
  },
  {
    slug: "max",
    name: "Мессенджер MAX (личный и бот)",
    shortNote: "Нативное подключение, расшифровка голосовых, каскадные уведомления",
    billingKind: "per_unit",
    basePrice: 0,
    unitPrice: 500,
    includedUnits: 0,
    unitLabel: "канал",
    maxQuantity: 5,
    defaultQuantity: 1,
  },
  {
    slug: "telegram",
    name: "Telegram (личный аккаунт и бот)",
    shortNote: "Возможность писать первым по номеру телефона и приём заявок в бота",
    billingKind: "per_unit",
    basePrice: 0,
    unitPrice: 500,
    includedUnits: 0,
    unitLabel: "канал",
    maxQuantity: 5,
    defaultQuantity: 1,
  },
  {
    slug: "whatsapp",
    name: "WhatsApp*",
    shortNote: "Рабочая переписка из карточки сделки с сохранением всей истории",
    billingKind: "per_unit",
    basePrice: 0,
    unitPrice: 500,
    includedUnits: 0,
    unitLabel: "канал",
    maxQuantity: 5,
    defaultQuantity: 1,
  },
  {
    slug: "avito",
    name: "Авито (чаты и расходы)",
    shortNote: "Заявки с объявлений прямо в CRM и передача расходов в сквозную аналитику",
    billingKind: "per_unit",
    basePrice: 0,
    unitPrice: 500,
    includedUnits: 0,
    unitLabel: "аккаунт",
    maxQuantity: 5,
    defaultQuantity: 0,
  },
] as const;

export interface PricingPreset {
  id: string;
  label: string;
  description: string;
  usersCount: number;
  quantities: Record<LandingModuleSlug, number>;
}

export const PRICING_PRESETS: readonly PricingPreset[] = [
  {
    id: "sc_full",
    label: "Сервисный центр под ключ",
    description: "До 10 чел., СЦ, склад, финансы, ИИ-агент, MAX, Telegram и WhatsApp*",
    usersCount: 6,
    quantities: {
      core_crm: 1,
      service_center: 1,
      finance: 1,
      ai_bots: 1,
      max: 1,
      telegram: 1,
      whatsapp: 1,
      avito: 0,
    },
  },
  {
    id: "sales_max",
    label: "Отдел продаж с MAX и ИИ",
    description: "CRM, MAX, Telegram, Авито, ИИ-менеджер 24/7 и сквозная аналитика",
    usersCount: 5,
    quantities: {
      core_crm: 1,
      service_center: 0,
      finance: 1,
      ai_bots: 1,
      max: 1,
      telegram: 1,
      whatsapp: 0,
      avito: 1,
    },
  },
  {
    id: "widget_ai",
    label: "Виджет на сайт и ИИ-бот",
    description: "1 сайт онлайн-чата бесплатно в базе, ИИ-менеджер и Telegram",
    usersCount: 3,
    quantities: {
      core_crm: 1,
      service_center: 0,
      finance: 0,
      ai_bots: 1,
      max: 0,
      telegram: 1,
      whatsapp: 0,
      avito: 0,
    },
  },
] as const;

export interface CompetitorStackItem {
  id: string;
  label: string;
  example: string;
  monthlyRub: number;
}

export const COMPETITOR_STACK_ITEMS: readonly CompetitorStackItem[] = [
  {
    id: "crm_base",
    label: "CRM или учёт СЦ на 5 сотрудников",
    example: "Битрикс24 / amoCRM / LiveSklad",
    monthlyRub: 4500,
  },
  {
    id: "messengers",
    label: "Агрегатор MAX, Telegram и WhatsApp*",
    example: "Wazzup / Radist / ChatApp (2–3 канала)",
    monthlyRub: 7500,
  },
  {
    id: "ai_widget",
    label: "ИИ-бот и онлайн-чат на сайт",
    example: "Jivo AI / Carrot quest / Suvvy",
    monthlyRub: 9000,
  },
  {
    id: "analytics",
    label: "Сквозная аналитика рекламы",
    example: "Roistat / Calltouch / UIS",
    monthlyRub: 8500,
  },
] as const;

export function calculateLandingMonthlyPrice(
  quantities: Record<LandingModuleSlug, number>,
  usersCount: number,
): number {
  let total = BASE_CRM_PRICE + Math.max(0, usersCount - INCLUDED_SEATS) * EXTRA_SEAT_PRICE;

  for (const mod of LANDING_PRICING_MODULES) {
    if (mod.slug === "core_crm") continue;
    const qty = Math.max(0, Math.min(mod.maxQuantity, quantities[mod.slug] ?? 0));
    if (qty === 0) continue;
    if (mod.billingKind === "flat") {
      total += mod.basePrice;
    } else if (mod.billingKind === "per_unit") {
      total += qty * mod.unitPrice;
    }
  }

  return total;
}

export function formatRub(amount: number): string {
  return `${new Intl.NumberFormat("ru-RU").format(amount)} ₽`;
}
