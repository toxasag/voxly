import { z } from "zod";

export const autoMessageChannelEnum = z.enum([
  "telegram",
  "telegram_bot",
  "whatsapp",
  "max",
  "webchat",
]);

export type AutoMessageChannel = z.infer<typeof autoMessageChannelEnum>;

export const autoMessageRuleSchema = z
  .object({
    name: z.string().trim().min(1, "Укажите название правила").max(120, "Максимум 120 символов"),
    isActive: z.boolean(),
    triggerType: z.enum(["stage_change", "retention_inactive"]),
    pipelineId: z.string().nullable().optional(),
    stageId: z.string().nullable().optional(),
    delayMinutes: z.number().int().min(0, "Минимум 0 минут").max(43200, "Максимум 30 дней"),
    retentionValue: z.number().int().min(1, "Минимум 1").max(3650, "Максимум 3650"),
    retentionUnit: z.enum(["days", "weeks"]),
    retentionStageFilter: z.enum(["won", "specific_stage", "any_closed"]),
    retentionCooldownDays: z.number().int().min(1).max(3650).nullable().optional(),
    generationMode: z.enum(["ai", "template"]),
    templateText: z.string().max(4000),
    aiPromptFormat: z.string().max(3000),
    externalLinkUrl: z
      .string()
      .trim()
      .refine(
        (v) => v.length === 0 || /^https?:\/\/.+/i.test(v),
        "Ссылка должна начинаться с http:// или https://",
      ),
    externalLinkLabel: z.string().max(120),
    contextDepth: z.enum(["last_deal", "last_deal_with_items", "all_contact_deals"]),
    languageMode: z.enum(["auto", "ru", "en"]),
    channelMode: z.enum(["all_connected", "selected", "last_active"]),
    targetChannels: z.array(autoMessageChannelEnum),
    channelAccountOverrides: z.record(z.string(), z.string()),
    quietHoursEnabled: z.boolean(),
    quietHoursStart: z.number().int().min(0).max(23),
    quietHoursEnd: z.number().int().min(0).max(23),
    timezone: z.string().min(1).max(64),
  })
  .superRefine((data, ctx) => {
    if (data.triggerType === "stage_change" && (!data.stageId || data.stageId.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["stageId"],
        message: "Выберите целевой этап сделки",
      });
    }

    if (
      data.triggerType === "retention_inactive" &&
      data.retentionStageFilter === "specific_stage" &&
      (!data.stageId || data.stageId.trim().length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["stageId"],
        message: "Выберите конкретный этап закрытия",
      });
    }

    if (data.generationMode === "template" && data.templateText.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["templateText"],
        message: "Укажите текст шаблона сообщения",
      });
    }

    if (data.generationMode === "ai" && data.aiPromptFormat.trim().length < 5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["aiPromptFormat"],
        message: "Опишите нишевый формат и цель сообщения (минимум 5 символов)",
      });
    }

    if (data.channelMode === "selected" && data.targetChannels.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetChannels"],
        message: "Выберите хотя бы один канал доставки",
      });
    }
  });

export type AutoMessageRuleFormValues = z.infer<typeof autoMessageRuleSchema>;

export const DEFAULT_AUTO_MESSAGE_FORM_VALUES: AutoMessageRuleFormValues = {
  name: "",
  isActive: true,
  triggerType: "stage_change",
  pipelineId: null,
  stageId: null,
  delayMinutes: 0,
  retentionValue: 14,
  retentionUnit: "days",
  retentionStageFilter: "won",
  retentionCooldownDays: null,
  generationMode: "ai",
  templateText: "",
  aiPromptFormat: "",
  externalLinkUrl: "",
  externalLinkLabel: "",
  contextDepth: "last_deal_with_items",
  languageMode: "auto",
  channelMode: "all_connected",
  targetChannels: ["max", "telegram", "whatsapp"],
  channelAccountOverrides: {},
  quietHoursEnabled: true,
  quietHoursStart: 21,
  quietHoursEnd: 9,
  timezone: "Europe/Moscow",
};

export const contactAutoMessageOptOutSchema = z.object({
  contactId: z.string().uuid("Некорректный ID контакта"),
  optOut: z.boolean(),
});
