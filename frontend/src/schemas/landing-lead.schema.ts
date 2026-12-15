import { z } from "zod";

export const DEMAND_FOCUS_OPTIONS = [
  "Индивидуальная CRM под процессы",
  "ИИ-менеджеры 24/7",
  "MAX, Telegram, WhatsApp*, Авито",
  "Сервисный центр и склад",
  "Сквозная аналитика и P&L",
  "Переезд с Битрикс24 / amoCRM / 1С",
] as const;

export const LEAD_PACKAGE_OPTIONS = [
  { value: "launch", label: "Запуск — 75 000 ₽/мес" },
  { value: "growth", label: "Автоматизация — 100 000 ₽/мес" },
  { value: "enterprise", label: "On-Premise — от 150 000 ₽/мес" },
  { value: "need_audit", label: "Нужна оценка после аудита" },
] as const;

export const LEAD_TEAM_SIZE_VALUES = ["up_to_15", "15_to_40", "40_plus"] as const;
export const LEAD_PACKAGE_VALUES = ["launch", "growth", "enterprise", "need_audit"] as const;

export const landingLeadSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Укажите ваше имя (минимум 2 символа)")
    .max(120, "Имя слишком длинное"),
  contact: z
    .string()
    .trim()
    .min(5, "Укажите телефон, @username в Telegram/MAX или email")
    .max(120, "Контакт слишком длинный"),
  siteUrl: z
    .string()
    .trim()
    .max(250, "Слишком длинный адрес сайта")
    .optional()
    .default(""),
  teamSize: z.enum(LEAD_TEAM_SIZE_VALUES).default("15_to_40"),
  packageTier: z.enum(LEAD_PACKAGE_VALUES).default("growth"),
  comment: z
    .string()
    .trim()
    .max(600, "Комментарий слишком длинный")
    .optional()
    .default(""),
  selectedFocus: z.array(z.string()).default([]),
  consentPd: z
    .boolean()
    .refine((val) => val === true, {
      message: "Необходимо согласие на обработку персональных данных",
    }),
  consentMarketing: z.boolean().default(false),
  companyFax: z.string().max(120).optional().default(""),
});

export type LandingLeadFormValues = z.infer<typeof landingLeadSchema>;
export type LeadPackageChoice = (typeof LEAD_PACKAGE_VALUES)[number];
