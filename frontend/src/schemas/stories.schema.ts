import { z } from "zod";

export const storyChannelSchema = z.enum([
  "telegram",
  "telegram_bot",
  "whatsapp",
  "instagram",
  "vk",
  "max",
]);

export const storyFormSchema = z
  .object({
    channelAccountId: z.string().uuid().nullable().optional(),
    channel: storyChannelSchema,
    mediaUrl: z
      .string()
      .min(1, "Загрузите файл или укажите URL медиа")
      .refine(
        (v) => v.startsWith("http://") || v.startsWith("https://") || v.startsWith("/uploads/"),
        "Допустим http(s) URL или загруженный файл",
      ),
    mediaType: z.enum(["photo", "video"]).default("photo"),
    text: z.string().max(4000).default(""),
    linkUrl: z
      .string()
      .trim()
      .url("Укажите корректный URL ссылки")
      .nullable()
      .optional()
      .or(z.literal("")),
    linkText: z.string().max(100).optional(),
    scheduledAt: z.string().optional(),
    deleteAt: z.string().optional(),
    autoDeleteAfterMinutes: z.number().int().min(5).max(10080).nullable().optional(),
    ttlSeconds: z.number().int().min(21600).max(172800).default(86400),
  })
  .superRefine((data, ctx) => {
    if (data.scheduledAt && data.deleteAt) {
      const pub = new Date(data.scheduledAt).getTime();
      const del = new Date(data.deleteAt).getTime();
      if (!Number.isNaN(pub) && !Number.isNaN(del) && del <= pub) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["deleteAt"],
          message: "Время автоудаления должно быть позже времени публикации",
        });
      }
    }
  });

export type StoryFormValues = z.infer<typeof storyFormSchema>;

export const storyBatchFormSchema = z.object({
  name: z.string().min(1, "Укажите название пакета").max(120),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Формат YYYY-MM-DD"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Формат YYYY-MM-DD"),
  postsPerDay: z.number().int().min(1).max(10),
  slotTimes: z.array(z.string().regex(/^\d{2}:\d{2}$/)).min(1).max(10),
  channelAccountIds: z.array(z.string().uuid()).min(1, "Выберите хотя бы один аккаунт"),
  rotationMode: z.enum(["all_accounts", "round_robin", "sequential"]).default("all_accounts"),
  ttlSeconds: z.number().int().default(86400),
  autoDeleteAfterMinutes: z.number().int().min(5).max(10080).nullable().optional(),
  dailyLimitOverride: z.number().int().min(1).max(100).nullable().optional(),
  minIntervalMinutes: z.number().int().min(0).max(1440).nullable().optional(),
  jitterMinutes: z.number().int().min(0).max(15).default(2),
  timezone: z.string().min(1).default("Europe/Moscow"),
  overrideAntiSpam: z.boolean().default(false),
});

export type StoryBatchFormValues = z.infer<typeof storyBatchFormSchema>;
