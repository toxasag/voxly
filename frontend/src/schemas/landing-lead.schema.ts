import { z } from "zod";

export const DEMAND_FOCUS_OPTIONS = [
  "CRM для сервисного центра",
  "MAX, Telegram, WhatsApp*, Авито",
  "ИИ-бот и виджет на сайт",
  "Сквозная аналитика",
  "Финансы и Эльба",
  "Переезд с другой CRM",
] as const;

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
