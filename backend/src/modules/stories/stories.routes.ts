import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticatePlugin } from "../../plugins/authenticate.js";
import { StoriesService } from "./stories.service.js";
import { InstagramStoriesService } from "./instagram-stories.service.js";
import { VkStoriesService } from "./vk-stories.service.js";
import type { StoryStyling } from "../channels/outbound-registry.js";

const storyChannelEnum = z.enum([
  "telegram",
  "telegram_bot",
  "whatsapp",
  "instagram",
  "vk",
  "max",
]);

const coordsSchema = z.object({
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  w: z.number().min(1).max(100),
  h: z.number().min(1).max(100),
  rotation: z.number().min(-180).max(180).optional(),
});

const mediaAreaSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("url"), url: z.string().url(), label: z.string().max(120).optional(), coordinates: coordsSchema.optional() }),
  z.object({ type: z.literal("suggested_reaction"), emoji: z.string().min(1).max(16), dark: z.boolean().optional(), flipped: z.boolean().optional(), coordinates: coordsSchema.optional() }),
  z.object({ type: z.literal("geo_point"), lat: z.number().min(-90).max(90), long: z.number().min(-180).max(180), coordinates: coordsSchema.optional() }),
  z.object({ type: z.literal("venue"), lat: z.number().min(-90).max(90), long: z.number().min(-180).max(180), title: z.string().min(1).max(120), address: z.string().min(1).max(200), coordinates: coordsSchema.optional() }),
  z.object({ type: z.literal("weather"), emoji: z.string().min(1).max(16), temperatureC: z.number().min(-90).max(70), color: z.number().int().optional(), coordinates: coordsSchema.optional() }),
  z.object({ type: z.literal("channel_post"), channelPeer: z.string().min(1).max(100), msgId: z.number().int().positive(), coordinates: coordsSchema.optional() }),
  z.object({ type: z.literal("poll"), question: z.string().min(1).max(120), answers: z.array(z.string().min(1).max(80)).min(2).max(10), color: z.string().max(20).optional(), coordinates: coordsSchema.optional() }),
  z.object({ type: z.literal("mention"), mention: z.string().min(1).max(100), coordinates: coordsSchema.optional() }),
  z.object({ type: z.literal("hashtag"), hashtag: z.string().min(1).max(100), coordinates: coordsSchema.optional() }),
]);

const stylingSchema = z.object({
  mediaAreas: z.array(mediaAreaSchema).max(10).optional(),
  captionEntities: z
    .array(
      z.object({
        type: z.enum(["bold", "italic", "code", "mention", "hashtag", "url"]),
        offset: z.number().int().min(0),
        length: z.number().int().positive(),
        url: z.string().url().optional(),
      }),
    )
    .max(50)
    .optional(),
  privacy: z.enum(["all", "contacts", "close_friends", "selected_users"]).optional(),
  privacyUserIds: z.array(z.string().min(1)).max(100).optional(),
  pinned: z.boolean().optional(),
  noforwards: z.boolean().optional(),
  ttlSeconds: z.number().int().min(3600).max(172800).optional(),
  whatsappStyle: z
    .object({
      textOnly: z.boolean().optional(),
      backgroundColor: z.string().max(20).optional(),
      font: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]).optional(),
      allContacts: z.boolean().optional(),
      statusJidList: z.array(z.string().min(1)).max(500).optional(),
    })
    .optional(),
  vkOptions: z
    .object({
      addToNews: z.boolean().optional(),
      linkText: z.string().max(80).optional(),
      linkUrl: z.string().url().optional(),
      groupId: z.string().max(40).optional(),
    })
    .optional(),
  burnInOverlay: z.boolean().optional(),
  overlayText: z.string().max(300).optional(),
  overlayStickerLabel: z.string().max(80).optional(),
  overlayPosition: z.enum(["top", "center", "bottom"]).optional(),
  overlayBgColor: z.string().max(20).optional(),
  overlayEmoji: z.string().max(16).optional(),
});

const mediaUrlSchema = z
  .string()
  .min(1, "Укажите медиафайл")
  .refine(
    (v) => v.startsWith("http://") || v.startsWith("https://") || v.startsWith("/uploads/"),
    "Допустим URL (http/https) или загруженный файл (/uploads/...)",
  );

const createStorySchema = z.object({
  channelAccountId: z.string().uuid().nullable().optional(),
  channel: storyChannelEnum.optional(),
  mediaUrl: mediaUrlSchema,
  burnedMediaUrl: mediaUrlSchema.nullable().optional(),
  mediaType: z.enum(["photo", "video"]).optional(),
  text: z.string().max(4000).optional(),
  linkUrl: z.string().url().nullable().optional().or(z.literal("").transform(() => null)),
  linkText: z.string().max(100).nullable().optional(),
  styling: stylingSchema.optional(),
  ttlSeconds: z.number().int().min(3600).max(172800).optional(),
  autoDeleteAfterMinutes: z.number().int().min(5).max(10080).nullable().optional(),
  scheduledAt: z.string().datetime().nullable().optional(),
  deleteAt: z.string().datetime().nullable().optional(),
  timezone: z.string().min(1).max(64).optional(),
  saveAsDraft: z.boolean().optional(),
  overrideAntiSpam: z.boolean().optional(),
  dailyLimitOverride: z.number().int().min(1).max(100).nullable().optional(),
  minIntervalMinutes: z.number().int().min(0).max(1440).nullable().optional(),
});

const updateStorySchema = createStorySchema.partial().extend({
  status: z.enum(["draft", "scheduled", "cancelled"]).optional(),
});

const batchSchema = z.object({
  name: z.string().min(1, "Укажите название пакета").max(120),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Формат даты YYYY-MM-DD"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Формат даты YYYY-MM-DD"),
  postsPerDay: z.number().int().min(1).max(10),
  slotTimes: z.array(z.string().regex(/^\d{2}:\d{2}$/, "Формат времени HH:mm")).min(1).max(10),
  channelAccountIds: z.array(z.string().uuid()).min(1, "Выберите хотя бы один аккаунт"),
  rotationMode: z.enum(["all_accounts", "round_robin", "sequential"]).optional(),
  ttlSeconds: z.number().int().min(3600).max(172800).optional(),
  autoDeleteAfterMinutes: z.number().int().min(5).max(10080).nullable().optional(),
  dailyLimitOverride: z.number().int().min(1).max(100).nullable().optional(),
  minIntervalMinutes: z.number().int().min(0).max(1440).nullable().optional(),
  jitterMinutes: z.number().int().min(0).max(15).optional(),
  timezone: z.string().min(1).max(64).optional(),
  overrideAntiSpam: z.boolean().optional(),
  creatives: z
    .array(
      z.object({
        mediaUrl: mediaUrlSchema,
        burnedMediaUrl: mediaUrlSchema.nullable().optional(),
        mediaType: z.enum(["photo", "video"]).optional(),
        text: z.string().max(4000).optional(),
        linkUrl: z.string().url().nullable().optional().or(z.literal("").transform(() => null)),
        linkText: z.string().max(100).nullable().optional(),
        styling: stylingSchema.optional(),
      }),
    )
    .min(1, "Добавьте хотя бы один креатив")
    .max(50),
});

export default async function storiesRoutes(app: FastifyInstance): Promise<void> {
  const service = new StoriesService();
  const igService = new InstagramStoriesService();
  const vkService = new VkStoriesService();

  // Публичные OAuth callback-роуты регистрируются ДО authenticatePlugin:
  // безопасность обеспечивается HMAC-подписью параметра `state` (timingSafeEqual).
  app.get("/oauth/instagram/callback", async (request: FastifyRequest, reply: FastifyReply) => {
    const q = request.query as { code?: string; state?: string; error?: string; error_description?: string };
    if (q.error || !q.code || !q.state) {
      return reply.status(400).send({
        error: "OAUTH_ERROR",
        message: q.error_description || q.error || "Не получены code/state от Meta",
      });
    }
    const res = await igService.handleOAuthCallback({ code: q.code, state: q.state });
    const sep = res.returnUrl.includes("?") ? "&" : "?";
    return reply.redirect(`${res.returnUrl}${sep}oauth=instagram&status=ok&count=${res.connectedCount}`);
  });

  app.get("/oauth/vk/callback", async (request: FastifyRequest, reply: FastifyReply) => {
    const q = request.query as { code?: string; state?: string; error?: string; error_description?: string };
    if (q.error || !q.code || !q.state) {
      return reply.status(400).send({
        error: "OAUTH_ERROR",
        message: q.error_description || q.error || "Не получены code/state от VK",
      });
    }
    const res = await vkService.handleOAuthCallback({ code: q.code, state: q.state });
    const sep = res.returnUrl.includes("?") ? "&" : "?";
    return reply.redirect(`${res.returnUrl}${sep}oauth=vk&status=ok&count=${res.connectedCount}`);
  });

  // Все остальные роуты сторис требуют JWT авторизации тенанта (изолированный scope,
  // чтобы authenticatePlugin не затрагивал публичные OAuth callback выше)
  await app.register(async (protectedApp) => {
    const app = protectedApp;
    await app.register(authenticatePlugin);

  // Статические маршруты регистрируются ДО "/:id"
  app.get(
    "/capabilities",
    { preHandler: [app.requirePermission("stories:read")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const data = await service.listCapabilities(request.tenant_id);
      return reply.send({ data });
    },
  );

  app.get(
    "/calendar",
    { preHandler: [app.requirePermission("stories:read")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const q = request.query as {
        from?: string;
        to?: string;
        channel?: string;
        channelAccountId?: string;
        status?: string;
      };
      const result = await service.list(request.tenant_id, {
        from: q.from,
        to: q.to,
        channel: q.channel,
        channelAccountId: q.channelAccountId,
        status: q.status,
        limit: 500,
        offset: 0,
      });
      return reply.send({ data: result });
    },
  );

  app.get(
    "/batches",
    { preHandler: [app.requirePermission("stories:read")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const items = await service.listBatches(request.tenant_id);
      return reply.send({ data: items });
    },
  );

  app.post(
    "/batch/preview",
    { preHandler: [app.requirePermission("stories:read")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = batchSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Некорректные параметры пакетного расписания",
          details: parsed.error.flatten().fieldErrors,
        });
      }
      const preview = await service.previewBatch(request.tenant_id, {
        ...parsed.data,
        creatives: parsed.data.creatives.map((c) => ({
          ...c,
          styling: c.styling as StoryStyling | undefined,
        })),
      });
      return reply.send({ data: preview });
    },
  );

  app.post(
    "/batch",
    { preHandler: [app.requirePermission("stories:write")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = batchSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Некорректные параметры пакетного расписания",
          details: parsed.error.flatten().fieldErrors,
        });
      }
      const result = await service.createBatch(request.tenant_id, {
        ...parsed.data,
        creatives: parsed.data.creatives.map((c) => ({
          ...c,
          styling: c.styling as StoryStyling | undefined,
        })),
      });
      return reply.status(201).send({ data: result });
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/batches/:id",
    { preHandler: [app.requirePermission("stories:write")] },
    async (request, reply) => {
      const ok = await service.cancelBatch(request.tenant_id, request.params.id);
      return reply.status(ok ? 204 : 404).send();
    },
  );

  // OAuth start & ручное подключение Instagram / VK
  app.get(
    "/oauth/instagram/start",
    { preHandler: [app.requirePermission("tenant:admin")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const q = request.query as { returnUrl?: string };
      const returnUrl = q.returnUrl || "/marketing/stories";
      const url = igService.buildAuthorizeUrl(request.tenant_id, returnUrl);
      return reply.send({ data: { url } });
    },
  );

  app.post(
    "/oauth/instagram/manual",
    { preHandler: [app.requirePermission("tenant:admin")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = z
        .object({
          label: z.string().max(100).optional(),
          igUserId: z.string().min(1),
          accessToken: z.string().min(10),
        })
        .safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Укажите igUserId и accessToken",
        });
      }
      const res = await igService.connectManual(request.tenant_id, parsed.data);
      return reply.status(201).send({ data: res });
    },
  );

  app.get(
    "/oauth/vk/start",
    { preHandler: [app.requirePermission("tenant:admin")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const q = request.query as { returnUrl?: string };
      const returnUrl = q.returnUrl || "/marketing/stories";
      const url = vkService.buildAuthorizeUrl(request.tenant_id, returnUrl);
      return reply.send({ data: { url } });
    },
  );

  app.post(
    "/oauth/vk/manual",
    { preHandler: [app.requirePermission("tenant:admin")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = z
        .object({
          label: z.string().max(100).optional(),
          accessToken: z.string().min(10),
          groupId: z.string().max(40).optional(),
        })
        .safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Укажите accessToken VK с правом stories",
        });
      }
      const res = await vkService.connectManual(request.tenant_id, parsed.data);
      return reply.status(201).send({ data: res });
    },
  );

  app.get(
    "/",
    { preHandler: [app.requirePermission("stories:read")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const q = request.query as {
        channel?: string;
        channelAccountId?: string;
        status?: string;
        limit?: string;
        offset?: string;
      };
      const result = await service.list(request.tenant_id, {
        channel: q.channel,
        channelAccountId: q.channelAccountId,
        status: q.status,
        limit: q.limit ? Number(q.limit) : 50,
        offset: q.offset ? Number(q.offset) : 0,
      });
      return reply.send({ data: result });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/:id",
    { preHandler: [app.requirePermission("stories:read")] },
    async (request, reply) => {
      const story = await service.getById(request.tenant_id, request.params.id);
      return reply.send({ data: story });
    },
  );

  app.post(
    "/",
    { preHandler: [app.requirePermission("stories:write")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parsed = createStorySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Некорректные данные сторис",
          details: parsed.error.flatten().fieldErrors,
        });
      }
      const story = await service.create(request.tenant_id, {
        ...parsed.data,
        styling: parsed.data.styling as StoryStyling | undefined,
      });
      return reply.status(201).send({ data: story });
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/:id",
    { preHandler: [app.requirePermission("stories:write")] },
    async (request, reply) => {
      const parsed = updateStorySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Некорректные данные для обновления сторис",
          details: parsed.error.flatten().fieldErrors,
        });
      }
      const story = await service.update(request.tenant_id, request.params.id, {
        ...parsed.data,
        styling: parsed.data.styling as StoryStyling | undefined,
      });
      return reply.send({ data: story });
    },
  );

  app.post<{ Params: { id: string } }>(
    "/:id/publish",
    { preHandler: [app.requirePermission("stories:publish")] },
    async (request, reply) => {
      const story = await service.publish(request.tenant_id, request.params.id);
      return reply.send({ data: story });
    },
  );

  app.post<{ Params: { id: string } }>(
    "/:id/delete-remote",
    { preHandler: [app.requirePermission("stories:write")] },
    async (request, reply) => {
      const story = await service.deleteFromPlatform(request.tenant_id, request.params.id);
      return reply.send({ data: story });
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/:id",
    { preHandler: [app.requirePermission("stories:write")] },
    async (request, reply) => {
      const deleted = await service.delete(request.tenant_id, request.params.id);
      return reply.status(deleted ? 204 : 404).send();
    },
  );
  });
}
