export type EngagementTierSlug = "launch" | "growth" | "enterprise";

export type ScopeContourSlug =
  | "core_crm"
  | "messengers"
  | "ai_bots"
  | "service_center"
  | "analytics"
  | "custom_dev";

export type TeamSizeSlug = "up_to_15" | "15_to_40" | "40_plus";

export interface EngagementPackage {
  slug: EngagementTierSlug;
  name: string;
  badge?: string;
  tagline: string;
  setupFromRub: number;
  setupIsFrom: boolean;
  monthlyRub: number;
  monthlyIsFrom: boolean;
  launchTimeline: string;
  includedDevHours: string;
  usersLimitNote: string;
  recommended?: boolean;
  features: readonly string[];
}

export interface ScopeContourItem {
  slug: ScopeContourSlug;
  label: string;
  note: string;
  extraSetupRub: number;
}

export interface TeamSizeOption {
  slug: TeamSizeSlug;
  label: string;
  shortLabel: string;
}

export interface InhouseAlternativeItem {
  id: string;
  label: string;
  example: string;
  monthlyRub: number;
}

export const TEAM_SIZE_OPTIONS: readonly TeamSizeOption[] = [
  { slug: "up_to_15", label: "5–15 сотрудников", shortLabel: "5–15 чел." },
  { slug: "15_to_40", label: "15–40 сотрудников", shortLabel: "15–40 чел." },
  { slug: "40_plus", label: "40+ сотрудников / сеть", shortLabel: "40+ чел." },
] as const;

export const ENGAGEMENT_PACKAGES: readonly EngagementPackage[] = [
  {
    slug: "launch",
    name: "Запуск и сопровождение",
    tagline: "Быстрое внедрение ядра CRM, мессенджеров и ИИ-менеджеров под ваш отдел продаж или сервис.",
    setupFromRub: 150000,
    setupIsFrom: true,
    monthlyRub: 75000,
    monthlyIsFrom: false,
    launchTimeline: "10–14 дней",
    includedDevHours: "до 10 ч/мес",
    usersLimitNote: "До 30 сотрудников без доплат за места",
    features: [
      "Выделенный изолированный портал на сервере в РФ (152-ФЗ)",
      "Перенос базы клиентов и сделок из старой CRM или таблиц",
      "Подключение MAX, Telegram, WhatsApp*, Авито и чата на сайт",
      "1–2 ИИ-менеджера 24/7 по вашему прайсу и базе знаний",
      "Мониторинг серверов, стабильности каналов и резервное копирование",
      "До 10 часов доработок и настроек воронок каждый месяц",
      "Договор с ИП/ООО и закрывающие документы в ЭДО",
    ],
  },
  {
    slug: "growth",
    name: "Полная автоматизация и развитие",
    badge: "Основной формат",
    tagline: "Индивидуальная доработка под процессы, учёт СЦ/склада, P&L и постоянное развитие команды.",
    setupFromRub: 250000,
    setupIsFrom: true,
    monthlyRub: 100000,
    monthlyIsFrom: false,
    launchTimeline: "2–4 недели",
    includedDevHours: "до 25 ч/мес",
    usersLimitNote: "Без ограничений по сотрудникам и филиалам",
    recommended: true,
    features: [
      "Всё из формата «Запуск и сопровождение» без лимита сотрудников",
      "Адаптация модулей: СЦ и склад FIFO, P&L, Контур.Эльба, аналитика",
      "До 5 ИИ-агентов: продажи, квалификация, статус заказа, контроль качества",
      "Регулярное дообучение ИИ на реальных успешных сделках команды",
      "До 25 часов индивидуальной разработки в месяц (модули, отчёты, API)",
      "Синхронизация с Яндекс.Директом, Метрикой и выгрузка в 1С / по API",
      "Прямой чат с архитектором проекта и выделенным инженером",
    ],
  },
  {
    slug: "enterprise",
    name: "Выделенный контур / On-Premise",
    tagline: "Развёртывание на инфраструктуре компании, глубокие интеграции с ERP/1С и выделенный SLA.",
    setupFromRub: 450000,
    setupIsFrom: true,
    monthlyRub: 150000,
    monthlyIsFrom: true,
    launchTimeline: "4–6 недель",
    includedDevHours: "выделенный пул по SLA",
    usersLimitNote: "Закрытый контур On-Premise без лимитов",
    features: [
      "Развёртывание на ваших серверах или в выделенном облаке компании",
      "Проектирование нестандартной логики, ролей доступа и филиалов",
      "Двусторонние интеграции с 1С, ERP, кассами 54-ФЗ и телефонией",
      "Кастомные ИИ-сценарии, голосовой разбор и проверка качества отдела",
      "Дорожная карта доработок на квартал вперёд с фиксированным SLA",
      "Обучение руководителей и регламенты работы для новых сотрудников",
      "Юридический контур под требования службы безопасности компании",
    ],
  },
] as const;

export const SCOPE_CONTOURS: readonly ScopeContourItem[] = [
  {
    slug: "core_crm",
    label: "CRM, воронки и перенос базы",
    note: "Сделки, карточки, роли, переезд с amoCRM / Битрикс24 / Excel",
    extraSetupRub: 0,
  },
  {
    slug: "messengers",
    label: "MAX, Telegram, WhatsApp*, Авито",
    note: "Единое окно диалогов, АОН на Android SIM, виджет на сайт",
    extraSetupRub: 0,
  },
  {
    slug: "ai_bots",
    label: "ИИ-менеджеры 24/7",
    note: "Обучение по прайсу и складу, голос и фото, регулярное дообучение",
    extraSetupRub: 25000,
  },
  {
    slug: "service_center",
    label: "Сервисный центр и склад",
    note: "Приёмка, наряды, партии FIFO, QR-статус, зарплата мастеров",
    extraSetupRub: 45000,
  },
  {
    slug: "analytics",
    label: "Сквозная аналитика и P&L",
    note: "Директ, Метрика, Авито, маржа по сделке, счета и Контур.Эльба",
    extraSetupRub: 35000,
  },
  {
    slug: "custom_dev",
    label: "Свои модули, 1С и On-Premise",
    note: "Нестандартные процессы, интеграции по API и свой сервер",
    extraSetupRub: 120000,
  },
] as const;

export const INHOUSE_ALTERNATIVE_ITEMS: readonly InhouseAlternativeItem[] = [
  {
    id: "inhouse_dev",
    label: "Штатный fullstack-разработчик (с налогами)",
    example: "Оклад 200 тыс. ₽ + взносы и найм",
    monthlyRub: 260000,
  },
  {
    id: "saas_zoo",
    label: "Зоопарк подписок на 15–25 человек",
    example: "CRM + Wazzup + ИИ-бот + Roistat",
    monthlyRub: 55000,
  },
  {
    id: "integrator_retainer",
    label: "Интегратор и поддержка связок",
    example: "Почасовые доработки и починка коннекторов",
    monthlyRub: 50000,
  },
] as const;

export function getEngagementPackage(slug: EngagementTierSlug): EngagementPackage {
  return ENGAGEMENT_PACKAGES.find((item) => item.slug === slug) ?? ENGAGEMENT_PACKAGES[1];
}

export function recommendEngagementPackage(
  contours: readonly ScopeContourSlug[],
  teamSize: TeamSizeSlug,
): EngagementPackage {
  const hasCustom = contours.includes("custom_dev");
  const hasServiceOrAnalytics =
    contours.includes("service_center") || contours.includes("analytics");

  if (teamSize === "40_plus" || (hasCustom && contours.length >= 4)) {
    return getEngagementPackage("enterprise");
  }
  if (
    teamSize === "15_to_40" ||
    hasCustom ||
    hasServiceOrAnalytics ||
    contours.length >= 4
  ) {
    return getEngagementPackage("growth");
  }
  return getEngagementPackage("launch");
}

export function estimateSetupFromRub(
  tier: EngagementTierSlug,
  contours: readonly ScopeContourSlug[],
): number {
  const pkg = getEngagementPackage(tier);
  const contourExtra = SCOPE_CONTOURS.reduce((sum, item) => {
    if (!contours.includes(item.slug)) return sum;
    return sum + item.extraSetupRub;
  }, 0);

  if (tier === "enterprise") {
    return Math.max(pkg.setupFromRub, 450000 + Math.max(0, contourExtra - 120000));
  }
  if (tier === "growth") {
    return Math.max(pkg.setupFromRub, 250000 + Math.max(0, contourExtra - 110000));
  }
  return pkg.setupFromRub;
}

export function formatRub(amount: number): string {
  return `${new Intl.NumberFormat("ru-RU").format(amount)} ₽`;
}
