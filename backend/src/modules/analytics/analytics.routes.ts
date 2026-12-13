import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { AnalyticsService } from "./analytics.service.js";
import { analyticsIntegrationsService } from "./analytics-integrations.service.js";
import {
  analyticsOAuthService,
  type GoogleAdsFeedEventType,
  type GoogleAdsFeedOptions,
} from "./analytics-oauth.service.js";
import { attributionEngineService } from "./attribution-engine.service.js";
import { preChatModalService } from "./prechat-modal.service.js";
import { authenticatePlugin } from "../../plugins/authenticate.js";
import { ANALYTICS_PROVIDERS } from "./analytics.types.js";
import { NotFoundError, ValidationError } from "../../plugins/errorHandler.js";
import { queryOne, runWithPlatformScope, runWithTenantContext } from "../../db/client.js";

const providerParamSchema = z.object({
  provider: z.enum(ANALYTICS_PROVIDERS),
});

const idParamSchema = z.object({
  id: z.string().uuid("Invalid UUID format"),
});

const testQueueParamsSchema = z.object({
  provider: z.enum(ANALYTICS_PROVIDERS),
  jobId: z.string().min(1),
});

const eventRulesSchema = z
  .object({
    onLeadCreated: z.boolean().optional(),
    onDealWon: z.boolean().optional(),
    onFirstMessage: z.boolean().optional(),
    stageIds: z.array(z.string()).optional(),
  })
  .optional();

const updateIntegrationSchema = z.object({
  name: z.string().optional(),
  siteName: z.string().optional(),
  siteUrl: z.string().nullable().optional(),
  counterId: z.string().nullable().optional(),
  channelAccountId: z.string().uuid().nullable().optional(),
  isDefault: z.boolean().optional(),
  authMode: z.enum(["platform_agency", "custom_token"]).optional(),
  isActive: z.boolean().optional(),
  config: z.record(z.unknown()).optional(),
  credentials: z.record(z.unknown()).optional(),
  eventRules: eventRulesSchema,
});

const createIntegrationSchema = z.object({
  provider: z.enum(ANALYTICS_PROVIDERS),
  name: z.string().optional(),
  siteName: z.string().optional(),
  siteUrl: z.string().nullable().optional(),
  counterId: z.string().nullable().optional(),
  channelAccountId: z.string().uuid().nullable().optional(),
  isDefault: z.boolean().optional(),
  authMode: z.enum(["platform_agency", "custom_token"]).optional(),
  isActive: z.boolean().optional(),
  config: z.record(z.unknown()).optional(),
  credentials: z.record(z.unknown()).optional(),
  eventRules: eventRulesSchema,
});

const clickSchema = z.object({
  messenger: z.enum(["telegram", "whatsapp", "vk", "max", "webchat"]),
  channelAccountId: z.string().uuid().nullable().optional(),
  gaClientId: z.string().nullable().optional(),
  ymClientId: z.string().nullable().optional(),
  yandexuid: z.string().nullable().optional(),
  gclid: z.string().nullable().optional(),
  yclid: z.string().nullable().optional(),
  fbclid: z.string().nullable().optional(),
  vkclid: z.string().nullable().optional(),
  utm: z
    .object({
      source: z.string().optional(),
      medium: z.string().optional(),
      campaign: z.string().optional(),
      content: z.string().optional(),
      term: z.string().optional(),
    })
    .optional(),
  referrer: z.string().optional(),
  pageUrl: z.string().optional(),
});

const preChatLeadSchema = z.object({
  name: z.string().max(120).default("Посетитель"),
  phone: z.string().max(40).nullable().optional(),
  message: z.string().max(1500).nullable().optional(),
  messenger: z.enum(["telegram", "whatsapp", "vk", "max", "webchat"]),
  channelAccountId: z.string().uuid().nullable().optional(),
  targetAccountId: z.string().uuid().nullable().optional(),
  sessionId: z.string().max(100).nullable().optional(),
  zwToken: z.string().max(32).nullable().optional(),
  abVariant: z.enum(["modal", "direct"]).optional(),
  customNote: z.string().max(1500).nullable().optional(),
  isPasted: z.boolean().optional(),
  hasUrl: z.boolean().optional(),
  typingMs: z.number().int().min(0).max(3600000).nullable().optional(),
  gaClientId: z.string().nullable().optional(),
  ymClientId: z.string().nullable().optional(),
  yandexuid: z.string().nullable().optional(),
  gclid: z.string().nullable().optional(),
  gbraid: z.string().nullable().optional(),
  wbraid: z.string().nullable().optional(),
  yclid: z.string().nullable().optional(),
  fbclid: z.string().nullable().optional(),
  vkclid: z.string().nullable().optional(),
  utm: z
    .object({
      source: z.string().optional(),
      medium: z.string().optional(),
      campaign: z.string().optional(),
      content: z.string().optional(),
      term: z.string().optional(),
    })
    .optional(),
  referrer: z.string().optional(),
  pageUrl: z.string().optional(),
});

const preChatTelemetrySchema = z.object({
  sessionId: z.string().min(1),
  eventType: z.enum(["impression", "direct_click", "modal_open", "modal_submit", "chat_started"]),
  abVariant: z.enum(["direct", "modal"]),
  messengerType: z.string().nullable().optional(),
  channelAccountId: z.string().uuid().nullable().optional(),
  metadata: z.record(z.unknown()).optional(),
});

const updatePreChatConfigSchema = z.object({
  isEnabled: z.boolean().optional(),
  abMode: z.enum(["split_50_50", "always_modal", "always_direct"]).optional(),
  greetingTemplate: z.string().min(5).max(300).optional(),
  whatsappEnabled: z.boolean().optional(),
  telegramEnabled: z.boolean().optional(),
  whatsappNumber: z.string().nullable().optional(),
  telegramUsername: z.string().nullable().optional(),
});

export const analyticsRoutes: FastifyPluginAsync = async (app) => {
  const service = new AnalyticsService();

  /**
   * Публичный эндпоинт регистрации клика по мессенджеру и генерации персонализированного deep link.
   * Вызывается виджетом онлайн-чата или кнопками перехода на сайте.
   */
  app.post("/click", async (request, reply) => {
    const payload = clickSchema.parse(request.body);

    let tenantId = (request as { tenant_id?: string }).tenant_id;
    if (!tenantId && payload.channelAccountId) {
      const lookupChannelId = payload.channelAccountId;
      const channel = await runWithPlatformScope(() =>
        queryOne<{ tenant_id: string }>(
          `SELECT tenant_id FROM channel_accounts WHERE id = $1 AND deleted_at IS NULL`,
          [lookupChannelId],
        ),
      );
      if (channel) {
        tenantId = channel.tenant_id;
      }
    }

    if (!tenantId) {
      throw new ValidationError("Не указан tenantId или валидный channelAccountId");
    }

    const result = await runWithTenantContext(tenantId, () =>
      attributionEngineService.registerClick(tenantId, payload),
    );
    return reply.status(201).send({ data: result });
  });

  /**
   * Публичный эндпоинт регистрации лида из окна пред-чата ("Написать в WhatsApp/Telegram/MAX").
   * Работает в tenant-контексте после безопасного разрешения tenantId через platform scope.
   */
  app.post("/pre-chat-lead", async (request, reply) => {
    const payload = preChatLeadSchema.parse(request.body);

    let tenantId = (request as { tenant_id?: string }).tenant_id;
    const accountLookupId = payload.channelAccountId || payload.targetAccountId;
    if (!tenantId && accountLookupId) {
      const channel = await runWithPlatformScope(() =>
        queryOne<{ tenant_id: string }>(
          `SELECT tenant_id FROM channel_accounts WHERE id = $1 AND deleted_at IS NULL`,
          [accountLookupId],
        ),
      );
      if (channel) {
        tenantId = channel.tenant_id;
      }
    }

    if (!tenantId) {
      const defaultTenant = await runWithPlatformScope(() =>
        queryOne<{ id: string }>(
          `SELECT id FROM tenants ORDER BY created_at ASC LIMIT 1`,
        ),
      );
      tenantId = defaultTenant?.id;
    }

    if (!tenantId) {
      throw new ValidationError("Не указан арендатор или канал");
    }

    const result = await runWithTenantContext(tenantId, () =>
      preChatModalService.registerPreChatLead(tenantId, payload),
    );
    return reply.status(201).send({ data: result });
  });

  /**
   * Публичный сбор телеметрии воронки A/B тестирования (показы, открытия, клики).
   */
  app.post("/pre-chat-telemetry", async (request, reply) => {
    const payload = preChatTelemetrySchema.parse(request.body);

    let tenantId = (request as { tenant_id?: string }).tenant_id;
    if (!tenantId && payload.channelAccountId) {
      const lookupChannelId = payload.channelAccountId;
      const channel = await runWithPlatformScope(() =>
        queryOne<{ tenant_id: string }>(
          `SELECT tenant_id FROM channel_accounts WHERE id = $1 AND deleted_at IS NULL`,
          [lookupChannelId],
        ),
      );
      if (channel) {
        tenantId = channel.tenant_id;
      }
    }

    if (!tenantId) {
      const defaultTenant = await runWithPlatformScope(() =>
        queryOne<{ id: string }>(
          `SELECT id FROM tenants ORDER BY created_at ASC LIMIT 1`,
        ),
      );
      tenantId = defaultTenant?.id;
    }

    if (tenantId) {
      await runWithTenantContext(tenantId, () =>
        preChatModalService.logTelemetry(tenantId, payload),
      );
    }
    return reply.status(200).send({ ok: true });
  });

  /**
   * Публичный OAuth callback для Google (GA4) и Яндекс Метрики
   */
  app.get("/oauth/:provider/callback", async (request, reply) => {
    const { provider } = z.object({ provider: z.enum(["google", "yandex"]) }).parse(request.params);
    const { code, state, error } = z
      .object({
        code: z.string().optional(),
        state: z.string().optional(),
        error: z.string().optional(),
      })
      .parse(request.query);

    const redirectUrl = await analyticsOAuthService.handleCallback(provider, code, state, error);
    return reply.redirect(redirectUrl);
  });

  /**
   * Публичный HTTPS CSV-фид офлайн-конверсий для Google Ads Scheduled Uploads
   */
  app.get("/google-ads-feed/:token", async (request, reply) => {
    const { token } = z.object({ token: z.string().min(10) }).parse(request.params);
    const query = z
      .object({
        site: z.string().max(255).optional(),
        tz: z.string().max(100).optional(),
        timezone: z.string().max(100).optional(),
        currency: z.string().max(10).optional(),
        days: z.coerce.number().int().min(1).max(90).optional(),
        chatName: z.string().max(120).optional(),
        leadName: z.string().max(120).optional(),
        purchaseName: z.string().max(120).optional(),
        events: z.string().max(100).optional(),
        includeBraid: z.string().optional(),
        sample: z.string().optional(),
      })
      .parse(request.query);

    const parsedEvents = query.events
      ? query.events
          .split(",")
          .map((item) => item.trim().toLowerCase())
          .filter(
            (item): item is GoogleAdsFeedEventType =>
              item === "chat" || item === "lead" || item === "purchase",
          )
      : undefined;

    const feedOptions: GoogleAdsFeedOptions = {
      site: query.site,
      tz: query.tz,
      timezone: query.timezone,
      currency: query.currency,
      days: query.days,
      chatName: query.chatName,
      leadName: query.leadName,
      purchaseName: query.purchaseName,
      events: parsedEvents && parsedEvents.length > 0 ? parsedEvents : undefined,
      includeBraid: query.includeBraid === "1" || query.includeBraid === "true",
      sample: query.sample === "1" || query.sample === "true",
    };

    const csv = await analyticsOAuthService.generateGoogleAdsCsv(token, feedOptions);
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", 'inline; filename="getvoxly-google-ads-conversions.csv"')
      .header("Cache-Control", "no-store, max-age=0")
      .send(csv);
  });

  // Остальные маршруты требуют авторизации (изолированный Fastify scope, чтобы не затрагивать публичные маршруты выше)
  await app.register(async (protectedApp) => {
    const app = protectedApp;
    await app.register(authenticatePlugin);

  const canRead = app.requirePermission("deals:read");
  const canAdmin = app.requirePermission("tenant:admin");
  const platformOwner = app.requirePlatformOwner();

  /**
   * Сводные показатели аналитики (KPI, PnL, воронка сделок, загрузка мастеров, топ ремонтов)
   */
  app.get("/overview", { onRequest: canRead }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const data = await service.getOverview(tenantId);
    return reply.send({ data });
  });

  /**
   * Список подключенных систем веб-аналитики и серверных конверсий
   */
  app.get("/integrations", { onRequest: canRead }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const data = await analyticsIntegrationsService.listIntegrations(tenantId);
    return reply.send({ data });
  });

  /**
   * Создание нового счётчика / сайта
   */
  app.post("/integrations", { onRequest: canAdmin }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const payload = createIntegrationSchema.parse(request.body);
    const data = await analyticsIntegrationsService.createIntegration(tenantId, payload);
    return reply.status(201).send({ data });
  });

  /**
   * Получение настроек интеграции конкретного провайдера (обратная совместимость)
   */
  app.get("/integrations/:provider", { onRequest: canRead }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const { provider } = providerParamSchema.parse(request.params);
    const data = await analyticsIntegrationsService.getIntegration(tenantId, provider);
    if (!data) {
      throw new NotFoundError(`Интеграция ${provider} не найдена`);
    }
    return reply.send({ data });
  });

  /**
   * Обновление интеграции по ID или имени провайдера (PUT / PATCH)
   */
  const handleUpdate = async (request: { tenant_id: string; params: unknown; body: unknown }, reply: { send: (data: unknown) => unknown }) => {
    const tenantId = request.tenant_id;
    const { id } = request.params as { id: string };
    const payload = updateIntegrationSchema.parse(request.body);

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    if (isUuid) {
      const data = await analyticsIntegrationsService.updateIntegrationById(tenantId, id, payload);
      return reply.send({ data });
    }

    const providerResult = providerParamSchema.safeParse({ provider: id });
    if (providerResult.success) {
      const data = await analyticsIntegrationsService.saveIntegration(tenantId, providerResult.data.provider, payload);
      return reply.send({ data });
    }

    throw new ValidationError("Параметр должен быть валидным UUID интеграции или именем провайдера");
  };

  app.patch("/integrations/:id", { onRequest: canAdmin }, handleUpdate);
  app.put("/integrations/:id", { onRequest: canAdmin }, handleUpdate);
  app.put("/integrations/by-id/:id", { onRequest: canAdmin }, handleUpdate);

  /**
   * Удаление интеграции по ID
   */
  const handleDelete = async (request: { tenant_id: string; params: unknown }, reply: { status: (code: number) => { send: () => unknown } }) => {
    const tenantId = request.tenant_id;
    const { id } = idParamSchema.parse(request.params);
    const deleted = await analyticsIntegrationsService.deleteIntegration(tenantId, id);
    if (!deleted) {
      throw new NotFoundError("Интеграция не найдена");
    }
    return reply.status(204).send();
  };

  app.delete("/integrations/:id", { onRequest: canAdmin }, handleDelete);
  app.delete("/integrations/by-id/:id", { onRequest: canAdmin }, handleDelete);

  /**
   * Пакетная синхронизация (replay) активных сделок арендатора в подключенные системы аналитики
   */
  app.post("/integrations/replay", { onRequest: canAdmin }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const data = await analyticsIntegrationsService.replayTenantConversions(tenantId);
    return reply.send({ data });
  });

  /**
   * Журнал попыток отправки серверных конверсий
   */
  app.get("/integrations/attempts", { onRequest: canRead }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const data = await analyticsIntegrationsService.getConversionAttempts(tenantId);
    return reply.send({ data });
  });

  /**
   * Прямая синхронная тестовая отправка события в систему аналитики
   * Поддерживает :id (UUID конкретного счётчика) или :provider (имя провайдера)
   */
  app.post("/integrations/:id/test", { onRequest: canAdmin }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const { id } = request.params as { id: string };

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    if (isUuid) {
      const result = await analyticsIntegrationsService.testIntegrationById(tenantId, id);
      return reply.send({ data: result });
    }

    const providerResult = providerParamSchema.safeParse({ provider: id });
    if (providerResult.success) {
      const result = await analyticsIntegrationsService.testIntegration(tenantId, providerResult.data.provider);
      return reply.send({ data: result });
    }

    throw new ValidationError("Параметр должен быть валидным UUID интеграции или именем провайдера");
  });

  /**
   * Постановка тестовой задачи в фоновую очередь BullMQ для проверки настроек
   */
  app.post("/integrations/:provider/test-queue", { onRequest: canAdmin }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const { provider } = providerParamSchema.parse(request.params);
    const result = await analyticsIntegrationsService.testIntegrationInQueue(tenantId, provider);
    return reply.status(202).send({ data: result });
  });

  /**
   * Получение статуса выполнения тестовой задачи из очереди BullMQ
   */
  app.get("/integrations/:provider/test-queue/:jobId", { onRequest: canRead }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const { jobId } = testQueueParamsSchema.parse(request.params);
    const result = await analyticsIntegrationsService.getTestJobStatus(tenantId, jobId);
    if (!result) {
      return reply.send({ data: { jobId, status: "pending", message: "Задача обрабатывается воркером" } });
    }
    return reply.send({ data: result });
  });

  /**
   * Получение настроек двухшагового пре-чат модала для арендатора
   */
  app.get("/pre-chat-config", { onRequest: canRead }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const data = await preChatModalService.getConfig(tenantId);
    return reply.send({ data });
  });

  /**
   * Обновление настроек двухшагового пре-чат модала и режима A/B тестирования
   */
  app.put("/pre-chat-config", { onRequest: canAdmin }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const payload = updatePreChatConfigSchema.parse(request.body);
    const data = await preChatModalService.updateConfig(tenantId, payload);
    return reply.send({ data });
  });

  /**
   * Метрики и сводка A/B тестирования (Direct Click vs Pre-Chat Modal)
   */
  app.get("/pre-chat-stats", { onRequest: canRead }, async (request, reply) => {
    const tenantId = request.tenant_id;
    const data = await preChatModalService.getStats(tenantId);
    return reply.send({ data });
  });

  /**
   * Статус доступности OAuth-провайдеров (Google / Yandex) и агентского аккаунта платформы
   */
  app.get("/oauth/status", { onRequest: canRead }, async (_request, reply) => {
    const data = await analyticsOAuthService.getStatus();
    return reply.send({ data });
  });

  /**
   * Проверка гостевого доступа агентского аккаунта к счётчику клиента (и опциональное создание целей)
   */
  app.post(
    "/oauth/yandex/agency/verify-counter",
    { onRequest: canAdmin },
    async (request, reply) => {
      const body = z
        .object({
          counterId: z.string().min(1),
          createGoals: z.boolean().optional(),
        })
        .parse(request.body ?? {});

      const data = await analyticsOAuthService.verifyAgencyCounterAccess(
        body.counterId,
        Boolean(body.createGoals),
      );
      return reply.send({ data });
    },
  );

  /**
   * Генерация OAuth-ссылки для подключения единого агентского Яндекс-аккаунта платформы
   */
  app.post(
    "/oauth/yandex/agency/start",
    { onRequest: platformOwner },
    async (request, reply) => {
      const { returnUrl } = z
        .object({ returnUrl: z.string().optional() })
        .parse(request.body ?? {});
      const url = analyticsOAuthService.getAgencyAuthUrl(
        request.authUser.id,
        "yandex",
        returnUrl,
      );
      return reply.send({ data: { url } });
    },
  );

  /**
   * Ручное сохранение/обновление OAuth-токена агентского Яндекс-аккаунта платформы
   */
  app.post(
    "/oauth/yandex/agency/token",
    { onRequest: platformOwner },
    async (request, reply) => {
      const body = z
        .object({
          oauthToken: z.string().min(5),
          accountLogin: z.string().nullable().optional(),
        })
        .parse(request.body ?? {});
      const data = await analyticsOAuthService.saveAgencyYandexToken({
        oauthToken: body.oauthToken,
        accountLogin: body.accountLogin ?? null,
        userId: request.authUser.id,
      });
      return reply.send({ data });
    },
  );

  /**
   * Отключение агентского Яндекс-аккаунта платформы
   */
  app.delete("/oauth/yandex/agency", { onRequest: platformOwner }, async (_request, reply) => {
    await analyticsOAuthService.disconnectAgencyYandex();
    return reply.send({ data: { disconnected: true } });
  });

  /**
   * Полный список счётчиков, доступных агентскому Яндекс-аккаунту (строго для platform_owner)
   */
  app.get(
    "/oauth/yandex/agency/counters",
    { onRequest: platformOwner },
    async (_request, reply) => {
      const data = await analyticsOAuthService.listAgencyYandexCounters();
      return reply.send({ data });
    },
  );

  /**
   * Генерация ссылки OAuth-авторизации для подключения GA4 или Яндекс Метрики в 1 клик
   */
  app.post("/oauth/:provider/start", { onRequest: canAdmin }, async (request, reply) => {
    const { provider } = z.object({ provider: z.enum(["google", "yandex"]) }).parse(request.params);
    const { returnUrl } = z
      .object({ returnUrl: z.string().optional() })
      .parse(request.body ?? {});
    const url = analyticsOAuthService.getAuthUrl(request.tenant_id, provider, returnUrl);
    return reply.send({ data: { url } });
  });

  /**
   * Список потоков GA4 или счётчиков Яндекс Метрики по временной OAuth-сессии
   */
  app.get("/oauth/:provider/resources", { onRequest: canAdmin }, async (request, reply) => {
    const { provider } = z.object({ provider: z.enum(["google", "yandex"]) }).parse(request.params);
    const { sessionId } = z.object({ sessionId: z.string().min(8) }).parse(request.query);

    const data =
      provider === "google"
        ? await analyticsOAuthService.listGoogleStreams(request.tenant_id, sessionId)
        : await analyticsOAuthService.listYandexCounters(request.tenant_id, sessionId);

    return reply.send({ data });
  });

  /**
   * Финальное подключение выбранного потока GA4 или счётчика Яндекс Метрики
   */
  app.post("/oauth/:provider/connect", { onRequest: canAdmin }, async (request, reply) => {
    const { provider } = z.object({ provider: z.enum(["google", "yandex"]) }).parse(request.params);

    if (provider === "google") {
      const body = z
        .object({
          sessionId: z.string().min(8),
          propertyId: z.string().min(1),
          streamId: z.string().min(1),
          measurementId: z.string().min(1),
          siteName: z.string().min(1),
          siteUrl: z.string().nullable().optional(),
          createKeyEvents: z.boolean().optional(),
        })
        .parse(request.body);

      const data = await analyticsOAuthService.connectGoogleStream(
        request.tenant_id,
        body.sessionId,
        body,
      );
      return reply.send({ data });
    }

    const body = z
      .object({
        sessionId: z.string().min(8),
        counterId: z.string().min(1),
        siteName: z.string().min(1),
        siteUrl: z.string().nullable().optional(),
        createGoals: z.boolean().optional(),
      })
      .parse(request.body);

    const data = await analyticsOAuthService.connectYandexCounter(
      request.tenant_id,
      body.sessionId,
      body,
    );
    return reply.send({ data });
  });

  /**
   * Подписанная HTTPS-ссылка CSV-фида офлайн-конверсий для Google Ads (Scheduled Uploads)
   */
  app.get("/google-ads-feed-url", { onRequest: canRead }, async (request, reply) => {
    const query = z
      .object({
        conversionName: z.string().max(120).optional(),
        site: z.string().max(255).optional(),
        tz: z.string().max(100).optional(),
        timezone: z.string().max(100).optional(),
        currency: z.string().max(10).optional(),
        days: z.coerce.number().int().min(1).max(90).optional(),
        chatName: z.string().max(120).optional(),
        leadName: z.string().max(120).optional(),
        purchaseName: z.string().max(120).optional(),
        events: z.string().max(100).optional(),
        includeBraid: z.string().optional(),
      })
      .parse(request.query);

    const parsedEvents = query.events
      ? query.events
          .split(",")
          .map((item) => item.trim().toLowerCase())
          .filter(
            (item): item is GoogleAdsFeedEventType =>
              item === "chat" || item === "lead" || item === "purchase",
          )
      : undefined;

    const hasUniversalParams = Boolean(
      query.site ||
        query.tz ||
        query.timezone ||
        query.currency ||
        query.days ||
        query.chatName ||
        query.leadName ||
        query.purchaseName ||
        parsedEvents?.length ||
        query.includeBraid,
    );

    const data = hasUniversalParams
      ? analyticsOAuthService.getGoogleAdsFeedUrl(request.tenant_id, {
          site: query.site,
          tz: query.tz || query.timezone,
          currency: query.currency,
          days: query.days,
          chatName: query.chatName,
          leadName:
            query.leadName ||
            (query.conversionName && query.conversionName !== "GetVoxly Lead"
              ? query.conversionName
              : undefined),
          purchaseName: query.purchaseName,
          events: parsedEvents && parsedEvents.length > 0 ? parsedEvents : undefined,
          includeBraid: query.includeBraid === "1" || query.includeBraid === "true",
        })
      : analyticsOAuthService.getGoogleAdsFeedUrl(request.tenant_id, query.conversionName);
    return reply.send({ data });
  });
  });
};
