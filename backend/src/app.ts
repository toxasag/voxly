import fs from "node:fs/promises";
import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { query, queryOne } from "./db/client.js";
import helmet from "@fastify/helmet";
import cors from "@fastify/cors";
import sensible from "@fastify/sensible";
import rateLimit from "@fastify/rate-limit";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import { errorHandler } from "./plugins/errorHandler.js";
import { authenticatePlugin } from "./plugins/authenticate.js";
import { authorizePlugin } from "./plugins/authorize.js";
import { getRedisClient } from "./infrastructure/redis.js";
import authRoutes from "./modules/auth/auth.routes.js";
import crmRoutes from "./modules/crm/crm.routes.js";
import repairsRoutes from "./modules/repairs/repairs.routes.js";
import dictionariesRoutes from "./modules/dictionaries/dictionaries.routes.js";
import financeRoutes from "./modules/finance/finance.routes.js";
import invoiceRoutes from "./modules/finance/invoices.routes.js";
import billingRoutes from "./modules/finance/billing/billing.routes.js";
import storiesRoutes from "./modules/stories/stories.routes.js";
import marketplaceRoutes from "./modules/marketplace/marketplace.routes.js";
import channelsRoutes from "./modules/channels/channels.routes.js";
import trackingRedirectRoutes from "./modules/channels/tracking-redirect.routes.js";
import telegramIntegrationRoutes from "./modules/channels/telegram-integration.routes.js";
import telegramBotIntegrationRoutes from "./modules/channels/telegram-bot-integration.routes.js";
import whatsappIntegrationRoutes, { whatsappInternalRoutes } from "./modules/channels/whatsapp-integration.routes.js";
import maxIntegrationRoutes, { maxInternalRoutes } from "./modules/channels/max-integration.routes.js";
import { webchatRoutes } from "./modules/channels/webchat.routes.js";
import { widgetsRoutes } from "./modules/channels/widgets.routes.js";
import { siteManagementRoutes, siteWebhookRoutes } from "./modules/channels/sites/sites.routes.js";
import { chatStreamRoutes } from "./modules/crm/chat/chat-stream.routes.js";
import aiRoutes from "./modules/ai/ai.routes.js";
import botAliasRoutes from "./modules/ai/bot-alias.routes.js";
import adminTenantRoutes from "./modules/admin/admin-tenants.routes.js";
import adminMetricsRoutes from "./modules/admin/admin-metrics.routes.js";
import adminPlatformRoutes from "./modules/admin/admin-platform.routes.js";
import geminiIntegrationRoutes from "./modules/ai/gemini-integration.routes.js";
import tenantRoutes from "./modules/tenant/tenant.routes.js";
import workspacesRoutes from "./modules/tenant/workspaces.routes.js";
import profileRoutes from "./modules/profile/profile.routes.js";
import partnerRoutes from "./modules/partner/partner.routes.js";
import { warehouseRoutes } from "./modules/warehouse/warehouse.routes.js";
import { servicesRoutes } from "./modules/services/services.routes.js";
import { printTemplatesRoutes } from "./modules/print-templates/print-templates.routes.js";
import notificationChannelsRoutes from "./modules/notifications/notification-channels.routes.js";
import bitrix24Routes from "./modules/integrations/bitrix24/bitrix24.routes.js";
import { pushNotificationRoutes } from "./modules/notifications/push-notification.routes.js";
import { analyticsRoutes } from "./modules/analytics/analytics.routes.js";
import { conversionDispatcher } from "./modules/analytics/conversion-dispatcher.service.js";
import { onDealWon, onDealStageChanged } from "./modules/crm/deals/deals.service.js";
import { SalesLearnService } from "./modules/ai/sales-learn.service.js";
import { StageRulesService } from "./modules/crm/deals/stage-rules.service.js";
import stageRulesRoutes from "./modules/crm/deals/stage-rules.routes.js";
import { leadsRoutes } from "./modules/crm/leads/leads.routes.js";
import { checkConnection, runWithRequestContext } from "./db/client.js";
import { recordHttpUserAction } from "./lib/audit-log.service.js";
import { corsOriginMatcher, getEnv } from "./config/env.js";
import { WIDGET_SCRIPT } from "./modules/channels/widget-script.js";
import { getRedisHealth } from "./infrastructure/redis.js";
import { getBullQueueMetrics } from "./infrastructure/queue-metrics.js";
import { detectMimeFromFileHeader, extensionToMime, mimeToExtension } from "./lib/mime.utils.js";
import releaseManifest from "./release-manifest.json" with { type: "json" };
import fastify from "fastify";

/** Пути webhook-ов ботов и платёжных шлюзов — исключения из общего лимита, сверяются точно. */
const WEBHOOK_PATHS: ReadonlySet<string> = new Set([
  "/widget.js",
  "/auth/telegram/webhook",
  "/auth/max/webhook",
  "/api/v1/billing/robokassa/result",
  "/api/internal/whatsapp/webhook",
  "/api/internal/max/inbound",
  "/api/internal/max/outbound",
]);

export async function buildApp(): Promise<FastifyInstance> {
  // Validated up front: a bad JWT_SECRET or missing DATABASE_URL must stop the
  // boot rather than degrade into a runtime failure later.
  const env = getEnv();

  const app = fastify({
    trustProxy: true,
    routerOptions: {
      maxParamLength: 5000,
    },
    bodyLimit: 15 * 1024 * 1024,
    logger: {
      level: env.NODE_ENV === "production" ? "info" : "debug",
    },
  }) as FastifyInstance;

  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginOpenerPolicy: false,
  });

  // Function form, not a static list: each tenant has its own subdomain
  // ({slug}.getvoxly.ru), and enumerating them is impossible. The matcher
  // accepts a `*.` pattern for exactly one label.
  const isAllowedOrigin = corsOriginMatcher();

  await app.register(cors, {
    delegator: (req: FastifyRequest) => {
      const url = (req.url ?? "").split("?")[0] ?? "";
      // Публичный виджет и чат для внешних сайтов клиентов (WordPress, Tilda и др.)
      const isPublicRoute =
        url === "/widget.js" ||
        url.startsWith("/to/") ||
        url === "/to" ||
        url.startsWith("/api/v1/public/track/") ||
        url.startsWith("/api/v1/public/chat/") ||
        url.startsWith("/api/v1/analytics/pre-chat-telemetry") ||
        url.startsWith("/api/v1/webhooks/sites/") ||
        url.startsWith("/api/webhooks/sites/") ||
        url.startsWith("/mascots/");

      if (isPublicRoute) {
        return Promise.resolve({
          origin: true,
          credentials: true,
          methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
        });
      }

      const origin = req.headers.origin;
      if (isAllowedOrigin(origin)) {
        return Promise.resolve({
          origin: true,
          credentials: true,
        });
      }

      // Rejected without throwing: the browser then blocks the response, which
      // is the intended outcome, and the server logs stay clean.
      return Promise.resolve({
        origin: false,
      });
    },
  });

  await app.register(sensible);

  const rateLimitRedis = env.NODE_ENV !== "test" ? getRedisClient() : null;

  await app.register(rateLimit, {
    max: 600,
    timeWindow: "1 minute",
    keyGenerator: (request) => request.ip,
    ...(rateLimitRedis
      ? {
          redis: rateLimitRedis,
          skipOnError: true,
          nameSpace: "getvoxly:rl:",
        }
      : {}),
    /**
     * Bot webhooks are exempt from the shared per-IP limit: both platforms retry
     * a throttled delivery, and a burst of updates would otherwise be dropped,
     * silently breaking chat binding. MAX additionally unsubscribes the bot after
     * 8 hours of failed deliveries, so throttling it would disable the channel.
     *
     * Matched on the exact path, not by prefix: `startsWith` also exempted
     * arbitrary suffixes such as `/auth/max/webhookX`, widening the exemption
     * beyond the two real routes. Each endpoint still enforces its secret token,
     * and both carry their own higher route-level limit (see auth.routes.ts), so
     * an unauthenticated caller cannot use them as an unbounded write path.
     */
    allowList: (request) => {
      const u = (request.url ?? "").split("?")[0] ?? "";
      return (
        WEBHOOK_PATHS.has(u) ||
        u.startsWith("/api/v1/webhooks/sites/") ||
        u.startsWith("/api/webhooks/sites/") ||
        u.startsWith("/api/v1/integrations/telegram-bot/webhook")
      );
    },
  });

  // Secret comes from validated env — no inline fallback, so production can
  // never boot with a publicly known signing key.
  await app.register(jwt, {
    secret: env.JWT_SECRET,
    sign: {
      expiresIn: env.ACCESS_TOKEN_TTL,
    },
  });

  // Загрузка документов базы знаний агентов. Регистрируется глобально, потому что
  // `request.isMultipart()` и `request.file()` — декораторы инстанса, а не
  // отдельного роут-контекста.
  //
  // Лимиты заданы здесь, а не только в маршруте: без них ограничение опиралось бы
  // на честность вызывающего, а `files: 1` не даёт отправить сотню файлов одним
  // запросом. Значение совпадает с `MAX_FILE_SIZE_BYTES` в knowledge-text.ts —
  // 10 МБ; docx такого размера даёт сотни страниц, то есть тысячи оплачиваемых
  // фрагментов.
  await app.register(multipart, {
    limits: {
      fileSize: 10 * 1024 * 1024,
      files: 1,
      // Поля формы: только название документа, поэтому предел низкий.
      fields: 5,
      fieldSize: 1024 * 100,
    },
  });

  // Поддержка form-urlencoded для внешних вебхуков (Tilda, WordPress и др.)
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_req, body, done) => {
      try {
        const parsed: Record<string, string> = {};
        const params = new URLSearchParams(body as string);
        for (const [key, val] of params.entries()) {
          parsed[key] = val;
        }
        done(null, parsed);
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  app.setErrorHandler(errorHandler);

  // Structured request lifecycle logs: Fastify supplies a correlation id, while
  // duration and response status make slow/error requests searchable in stdout
  // without logging headers, cookies or request bodies.
  app.addHook("onResponse", async (request, reply) => {
    request.log.info(
      {
        requestId: request.id,
        method: request.method,
        url: request.url.split("?")[0],
        statusCode: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
        tenantId: request.tenant_id ?? undefined,
        userId: request.authUser?.id ?? undefined,
      },
      "HTTP request completed",
    );
    recordHttpUserAction(request, reply);
  });

  // Opens an AsyncLocalStorage scope for the whole request, which the
  // authenticate hook later fills with the tenant id. Registered here, before
  // any route group, so the store exists by the time authentication runs.
  //
  // `onRequest` with `done` (not async): the callback form lets the rest of the
  // request run *inside* the storage scope. An async hook would return first,
  // and the context would be gone before any query executed.
  app.addHook("onRequest", (_request, _reply, done) => {
    runWithRequestContext(done);
  });

  await app.register(authorizePlugin);

  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(authRoutes, { prefix: "/api/v1/auth" });
  await app.register(authRoutes, { prefix: "/api/auth" });

  // Core CRM — authenticate + authorize are registered inside the group.
  await app.register(crmRoutes, { prefix: "/api/v1/crm" });
  await app.register(crmRoutes, { prefix: "/api/crm" });
  await app.register(crmRoutes, { prefix: "/api" });
  await app.register(leadsRoutes, { prefix: "/api/v1/leads" });
  await app.register(stageRulesRoutes, { prefix: "/api/v1/crm/stage-rules" });
  await app.register(stageRulesRoutes, { prefix: "/crm/stage-rules" });

  // Service Center — additionally gated on the `service_center` module being
  // installed for the tenant (403 MODULE_NOT_INSTALLED otherwise).
  await app.register(repairsRoutes, { prefix: "/api/v1/repairs" });
  await app.register(repairsRoutes, { prefix: "/api/v1/service" });
  await app.register(dictionariesRoutes, { prefix: "/api/v1/dictionaries" });
  await app.register(dictionariesRoutes, { prefix: "/api/dictionaries" });
  await app.register(financeRoutes, { prefix: "/api/v1/finance" });
  await app.register(warehouseRoutes, { prefix: "/api/v1/warehouse" });
  await app.register(warehouseRoutes, { prefix: "/api/warehouse" });
  await app.register(warehouseRoutes, { prefix: "/warehouse" });

  // Прямой алиас POST /api/v1/purchase-requests для генерации заявок на закупку
  await app.register(async (purchaseApp) => {
    await purchaseApp.register(authenticatePlugin);
    purchaseApp.post("/api/v1/purchase-requests", async (request, reply) => {
      const { tenant_id } = request;
      const userId = request.authUser?.id ?? null;
      const body = request.body as Record<string, unknown>;
      const { warehouseService } = await import("./modules/warehouse/warehouse.service.js");
      const {
        bulkCreatePurchaseRequestsSchema,
        createPurchaseRequestSchema,
      } = await import("./modules/warehouse/warehouse.types.js");

      if (body?.mode === "all" || (Array.isArray(body?.itemIds) && body.itemIds.length > 0)) {
        const parsedBulk = bulkCreatePurchaseRequestsSchema.parse(body);
        const created = await warehouseService.createBulkPurchaseRequests(
          tenant_id,
          userId,
          {
            mode: parsedBulk.mode,
            ids: parsedBulk.ids,
            itemIds: parsedBulk.itemIds ?? parsedBulk.ids ?? [],
            excluded_ids: parsedBulk.excluded_ids,
            filters: parsedBulk.filters,
            status: parsedBulk.status,
            comment: parsedBulk.comment,
            repair_order_id: parsedBulk.repair_order_id,
            deal_id: parsedBulk.deal_id,
          },
        );
        return reply.status(201).send({ data: created });
      }

      const parsed = createPurchaseRequestSchema.parse(request.body);
      const created = await warehouseService.createPurchaseRequest(tenant_id, userId, parsed);
      return reply.status(201).send({ data: created });
    });
  });

  // Прямой эндпоинт POST /api/bots/create для автоматической регистрации бота
  await app.register(async (botsApp) => {
    await botsApp.register(authenticatePlugin);
    const handler = async (request: FastifyRequest, reply: FastifyReply) => {
      const { tenant_id } = request;
      const { botCreateSchema } = await import("./modules/channels/telegram-bot.types.js");
      const { TelegramBotService } = await import("./modules/channels/telegram-bot.service.js");
      const body = botCreateSchema.parse(request.body);
      const service = new TelegramBotService();
      const config = await service.autoRegisterBot(tenant_id, body);
      return reply.status(201).send({ data: config });
    };

    botsApp.post("/api/bots/create", { onRequest: [botsApp.requirePermission("tenant:admin")] }, handler);
    botsApp.post("/api/v1/bots/create", { onRequest: [botsApp.requirePermission("tenant:admin")] }, handler);
  });
  await app.register(servicesRoutes, { prefix: "/api/v1/services" });
  await app.register(servicesRoutes, { prefix: "/api/services" });
  await app.register(printTemplatesRoutes, { prefix: "/api/v1/print-templates" });
  await app.register(invoiceRoutes, { prefix: "/api/v1/invoices" });
  await app.register(billingRoutes, { prefix: "/api/v1/billing" });
  await app.register(storiesRoutes, { prefix: "/api/v1/stories" });
  await app.register(storiesRoutes, { prefix: "/stories" });
  await app.register(marketplaceRoutes, { prefix: "/api/v1/marketplace" });
  await app.register(marketplaceRoutes, { prefix: "/api/marketplace" });
  await app.register(marketplaceRoutes, { prefix: "/api" });
  await app.register(analyticsRoutes, { prefix: "/api/v1/analytics" });
  await app.register(analyticsRoutes, { prefix: "/api/analytics" });

  // Интеграции внешних сайтов (Tilda, WordPress, Webflow, HTML-формы)
  await app.register(siteManagementRoutes, { prefix: "/api/v1/channels/sites" });
  await app.register(siteManagementRoutes, { prefix: "/api/channels/sites" });
  await app.register(siteWebhookRoutes, { prefix: "/api/v1/webhooks/sites" });
  await app.register(siteWebhookRoutes, { prefix: "/api/webhooks/sites" });

  // Каналы связи. Модуль определяется параметром `:channel`, поэтому гейт
  // установки применяется на каждом запросе, а не при регистрации группы.
  await app.register(channelsRoutes, { prefix: "/api/v1/channels" });

  // Выделенный API для управления и bootstrap онлайн-виджетов
  await app.register(widgetsRoutes, { prefix: "/api/v1/widgets" });
  await app.register(widgetsRoutes, { prefix: "/api/widgets" });

  // Публичный умный редиректор сквозной аналитики (Direct & Deep Links)
  await app.register(trackingRedirectRoutes, { prefix: "/to" });
  await app.register(trackingRedirectRoutes, { prefix: "/api/v1/public/track/m" });

  // Авторизация аккаунтов Telegram через MTProto. Отдельная группа: у остальных
  // каналов нет двухшагового входа с кодом и облачным паролем.
  await app.register(telegramIntegrationRoutes, { prefix: "/api/v1/integrations/telegram" });

  // Подключение и управление официальными Telegram-ботами (Bot API & Bot Manager)
  await app.register(telegramBotIntegrationRoutes, { prefix: "/api/v1/integrations/telegram-bot" });
  await app.register(telegramBotIntegrationRoutes, { prefix: "/api/v1/integrations/telegram_bot" });

  // Авторизация WhatsApp через Evolution API (QR-код)
  await app.register(whatsappIntegrationRoutes, { prefix: "/api/v1/integrations/whatsapp" });

  // Внутренний эндпоинт для webhook от Evolution API (WhatsApp incoming/outgoing)
  await app.register(whatsappInternalRoutes, { prefix: "/api/internal/whatsapp" });

  // Авторизация личных аккаунтов MAX через max-bridge (QR-код)
  await app.register(maxIntegrationRoutes, { prefix: "/api/v1/integrations/max" });

  // Внутренние эндпоинты для сервиса max-bridge (upsert, active bots, delete, inbound/outbound)
  await app.register(maxInternalRoutes, { prefix: "/api/internal/max" });

  // Верификация и диагностика провайдера Google Gemini
  await app.register(geminiIntegrationRoutes, { prefix: "/api/integrations/gemini" });
  await app.register(geminiIntegrationRoutes, { prefix: "/api/v1/integrations/gemini" });

  // Раздача клиентского JS-виджета для внешних сайтов (WordPress, Tilda и др.)
  app.get("/widget.js", async (request, reply) => {
    app.log.info(
      { ip: request.ip, ua: request.headers["user-agent"], referer: request.headers.referer },
      "[WIDGET_JS_REQUEST]",
    );
    return reply
      .type("application/javascript; charset=utf-8")
      .header("Cache-Control", "no-cache, no-store, must-revalidate")
      .header("Access-Control-Allow-Origin", "*")
      .header("Cross-Origin-Resource-Policy", "cross-origin")
      .header("Cross-Origin-Embedder-Policy", "unsafe-none")
      .send(WIDGET_SCRIPT);
  });

  // Публичная раздача статических ассетов маскотов виджета с поддержкой CORS для внешних сайтов
  app.get("/mascots/:filename", async (request, reply) => {
    const { filename } = request.params as { filename: string };
    const safeFilename = path.basename(filename);
    const candidatePaths = [
      path.resolve(process.cwd(), "public/mascots", safeFilename),
      path.resolve(process.cwd(), "../frontend/public/mascots", safeFilename),
      path.resolve("/app/public/mascots", safeFilename),
      path.resolve("/opt/getvoxly/frontend/public/mascots", safeFilename),
    ];
    let filePath: string | null = null;
    for (const p of candidatePaths) {
      if (existsSync(p)) {
        filePath = p;
        break;
      }
    }
    if (filePath) {
      const ext = path.extname(safeFilename).toLowerCase();
      const contentType = ext === ".webp" ? "image/webp" : ext === ".png" ? "image/png" : "application/octet-stream";
      return reply
        .type(contentType)
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .header("Access-Control-Allow-Origin", "*")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .send(createReadStream(filePath));
    }
    // Fallback: проксирование из frontend контейнера по внутренней сети
    try {
      const upstream = await fetch(`http://frontend:3000/mascots/${encodeURIComponent(safeFilename)}`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (upstream.ok) {
        const buffer = Buffer.from(await upstream.arrayBuffer());
        const cType = upstream.headers.get("content-type") || "image/webp";
        return reply
          .type(cType)
          .header("Cache-Control", "public, max-age=31536000, immutable")
          .header("Access-Control-Allow-Origin", "*")
          .header("Cross-Origin-Resource-Policy", "cross-origin")
          .send(buffer);
      }
    } catch {}
    return reply.status(404).send({ error: "Mascot asset not found" });
  });

  app.get("/miroslava.png", async (_request, reply) => {
    const candidatePaths = [
      path.resolve(process.cwd(), "public/miroslava.png"),
      path.resolve(process.cwd(), "../frontend/public/miroslava.png"),
      path.resolve("/opt/getvoxly/frontend/public/miroslava.png"),
    ];
    for (const p of candidatePaths) {
      if (existsSync(p)) {
        return reply
          .type("image/png")
          .header("Cache-Control", "public, max-age=86400")
          .header("Access-Control-Allow-Origin", "*")
          .header("Cross-Origin-Resource-Policy", "cross-origin")
          .send(createReadStream(p));
      }
    }
    try {
      const upstream = await fetch("http://frontend:3000/miroslava.png", { signal: AbortSignal.timeout(5_000) });
      if (upstream.ok) {
        const buffer = Buffer.from(await upstream.arrayBuffer());
        return reply
          .type("image/png")
          .header("Cache-Control", "public, max-age=86400")
          .header("Access-Control-Allow-Origin", "*")
          .header("Cross-Origin-Resource-Policy", "cross-origin")
          .send(buffer);
      }
    } catch {}
    return reply.status(404).send({ error: "Avatar not found" });
  });

  function streamFileWithRange(
    filePath: string,
    stat: { size: number },
    contentType: string,
    disposition: string,
    request: FastifyRequest,
    reply: FastifyReply,
    isPublic = false,
  ) {
    const cacheControl = isPublic ? "public, max-age=86400" : "private, no-store";
    const rangeHeader = request.headers.range;
    if (rangeHeader && stat.size > 0) {
      const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
      if (match && match[1] !== undefined) {
        const start = parseInt(match[1], 10);
        const end = match[2] ? parseInt(match[2], 10) : stat.size - 1;
        if (start < stat.size && end >= start) {
          const boundedEnd = Math.min(end, stat.size - 1);
          const chunkSize = boundedEnd - start + 1;
          const stream = createReadStream(filePath, { start, end: boundedEnd });

          return reply
            .status(206)
            .type(contentType)
            .header("Content-Range", `bytes ${start}-${boundedEnd}/${stat.size}`)
            .header("Accept-Ranges", "bytes")
            .header("Content-Length", chunkSize)
            .header("Content-Disposition", disposition)
            .header("Cache-Control", cacheControl)
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            .header("Cross-Origin-Resource-Policy", "cross-origin")
            .send(stream);
        }
      }
    }

    return reply
      .status(200)
      .type(contentType)
      .header("Accept-Ranges", "bytes")
      .header("Content-Length", stat.size)
      .header("Content-Disposition", disposition)
      .header("Cache-Control", cacheControl)
      .header("Access-Control-Allow-Origin", "*")
      .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
      .header("Cross-Origin-Resource-Policy", "cross-origin")
      .send(createReadStream(filePath));
  }

  // CORS preflight для публичных загрузок и аватаров
  app.options("/uploads/:filename", async (_request, reply) => {
    return reply
      .status(204)
      .header("Access-Control-Allow-Origin", "*")
      .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
      .header("Access-Control-Allow-Headers", "Content-Type, Authorization, Range")
      .header("Cross-Origin-Resource-Policy", "cross-origin")
      .send();
  });

  async function resolveSafeUploadPath(
    rawFilename: string,
  ): Promise<{ safeFilename: string; filePath: string } | null> {
    const uploadsDir = path.resolve(process.cwd(), "uploads");
    const candidates: string[] = [path.basename(rawFilename)];
    try {
      const decoded = decodeURIComponent(rawFilename);
      const decodedBase = path.basename(decoded);
      if (decodedBase && !candidates.includes(decodedBase)) {
        candidates.push(decodedBase);
      }
    } catch {
      // ignore malformed URI encoding
    }

    for (const candidate of candidates) {
      if (!candidate || candidate === "." || candidate === ".." || candidate.includes("\0")) {
        continue;
      }
      const resolved = path.resolve(uploadsDir, candidate);
      if (!resolved.startsWith(`${uploadsDir}${path.sep}`)) {
        continue;
      }
      try {
        await fs.access(resolved);
        return { safeFilename: candidate, filePath: resolved };
      } catch {
        // try next candidate
      }
    }

    return null;
  }

  // Эндпоинт отдачи загруженных файлов (/uploads/:filename).
  // Публичные ассеты (аватары, логотипы, явно помеченные _public_ файлы виджета)
  // отдаются без авторизации с открытыми CORS/CORP заголовками для виджетов.
  // Все остальные файлы (включая приватные фото из WhatsApp/Telegram/MAX и документы)
  // требуют валидный JWT (cookie getvoxly_auth_token / Bearer / ?token=) и проверку арендатора.
  app.get("/uploads/:filename", async (request, reply) => {
    const { filename } = request.params as { filename: string };
    const resolvedUpload = await resolveSafeUploadPath(filename);
    if (!resolvedUpload) {
      return reply.status(404).send({ error: "File not found" });
    }
    const { safeFilename, filePath } = resolvedUpload;
    const ext = path.extname(safeFilename).toLowerCase();
    let contentType = extensionToMime(ext);
    if (contentType === "application/octet-stream") {
      contentType = (await detectMimeFromFileHeader(filePath).catch(() => null)) ?? contentType;
    }

    const isPublicAsset =
      safeFilename.includes("_avatar_") ||
      safeFilename.includes("_logo_") ||
      safeFilename.includes("_public_");

    let isAuthorized = isPublicAsset;
    let hasToken = false;

    if (!isAuthorized) {
      let token: string | undefined;
      const authHeader = request.headers.authorization;
      if (authHeader && authHeader.startsWith("Bearer ")) {
        token = authHeader.slice("Bearer ".length);
      } else if (request.headers.cookie) {
        const cookieMatch = request.headers.cookie.match(/(?:^|;\s*)(?:getvoxly_auth_token|access_token)=([^;]+)/);
        if (cookieMatch && cookieMatch[1]) token = decodeURIComponent(cookieMatch[1]);
      }
      if (!token && typeof (request.query as Record<string, unknown> | undefined)?.token === "string") {
        token = (request.query as Record<string, string>).token;
      }

      if (token) {
        hasToken = true;
        try {
          const payload = app.jwt.verify(token) as { tenant_id?: string; platform_role?: string };
          if (payload && typeof payload.tenant_id === "string") {
            const tenantPrefix = `${payload.tenant_id}_`;
            const isOwner = payload.platform_role === "platform_owner";
            if (safeFilename.startsWith(tenantPrefix) || isOwner) {
              isAuthorized = true;
            }
          }
        } catch {
          // Невалидный токен
        }
      }
    }

    if (!isAuthorized) {
      return reply.status(hasToken ? 404 : 401).send({ error: hasToken ? "File not found" : "Unauthorized" });
    }

    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        return reply.status(404).send({ error: "File not found" });
      }

      let originalName = safeFilename.replace(/^[0-9a-fA-F-]+_[0-9a-fA-F-]+_/, "") || safeFilename;
      if (ext === ".bin") {
        const inferredExt = mimeToExtension(contentType);
        if (inferredExt !== ".bin") {
          originalName = originalName.replace(/\.bin$/i, inferredExt);
        }
      }
      const isDownload = (request.query as Record<string, string> | undefined)?.download === "1";
      const isInline = !isDownload && (contentType.startsWith("image/") || contentType.startsWith("audio/") || contentType.startsWith("video/") || contentType === "application/pdf");
      const disposition = isInline
        ? "inline"
        : `attachment; filename="${encodeURIComponent(originalName)}"; filename*=UTF-8''${encodeURIComponent(originalName)}`;

      return streamFileWithRange(filePath, stat, contentType, disposition, request, reply, isPublicAsset);
    } catch {
      return reply.status(404).send({ error: "File not found" });
    }
  });

  // Медиа CRM доступны только авторизованному пользователю своего арендатора.
  // Имя файла содержит tenant UUID, поэтому проверяем принадлежность до открытия
  // потока; публичная кэшируемость отключена, чтобы URL не превращался в
  // бессрочную ссылку на вложение. Поддерживает HTTP Range requests (206) для перемотки аудио/видео.
  await app.register(async (mediaApp) => {
    await mediaApp.register(authenticatePlugin);

    // Защищенный эндпоинт получения вложения сообщения по ID сообщения
    mediaApp.get("/api/v1/crm/messages/:id/attachment", async (request, reply) => {
      const { id } = request.params as { id: string };
      const message = await queryOne<{
        id: string;
        deal_id: string;
        channel: string;
        channel_account_id: string | null;
        content: string;
        attachment: string | null;
        attachment_type: string | null;
        metadata: Record<string, unknown> | null;
        direction: string;
        created_at: Date;
      }>(
        `SELECT id, deal_id, channel, channel_account_id, content, attachment, attachment_type, metadata, direction, created_at
         FROM deal_messages
         WHERE id = $1 AND tenant_id = $2`,
        [id, request.tenant_id],
      );

      if (!message) {
        return reply.status(404).send({ error: "Message not found" });
      }

      const isDownload = (request.query as Record<string, string> | undefined)?.download === "1";

      // 1. Если вложение уже привязано и является URL
      if (message.attachment) {
        if (message.attachment.startsWith("http://") || message.attachment.startsWith("https://")) {
          return reply.redirect(message.attachment, 302);
        }

        const resolvedAtt = await resolveSafeUploadPath(message.attachment.split("?")[0] || "");

        try {
          if (resolvedAtt === null) throw new Error("attachment not found");
          const { safeFilename, filePath } = resolvedAtt;
          const stat = await fs.stat(filePath);
          if (stat.isFile()) {
            const ext = path.extname(safeFilename).toLowerCase();
            let contentType = message.attachment_type || extensionToMime(ext);
            if (contentType === "application/octet-stream") {
              contentType = (await detectMimeFromFileHeader(filePath).catch(() => null)) ?? contentType;
            }
            const originalName = safeFilename.replace(/^[0-9a-fA-F-]+_[0-9a-fA-F-]+_/, "") || safeFilename;
            const isInline = !isDownload && (contentType.startsWith("image/") || contentType.startsWith("audio/") || contentType.startsWith("video/") || contentType === "application/pdf");
            const disposition = isInline
              ? "inline"
              : `attachment; filename="${encodeURIComponent(originalName)}"; filename*=UTF-8''${encodeURIComponent(originalName)}`;

            return streamFileWithRange(filePath, stat, contentType, disposition, request, reply);
          }
        } catch {
          // Файл не найден на диске, пробуем восстановить
        }
      }

      // 2. Если вложение отсутствует или не найдено, но канал MAX — пробуем динамически восстановить из native-ts или max-bridge
      if (message.channel === "max" && message.channel_account_id) {
        try {
          const accRow = await queryOne<{ credentials: Record<string, unknown> | null }>(
            `SELECT credentials FROM channel_accounts
             WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
            [request.tenant_id, message.channel_account_id],
          ).catch(() => null);
          const provider = String(accRow?.credentials?.provider ?? accRow?.credentials?.adapter ?? "");
          const useNative = provider === "native-ts" || provider === "ts";

          const { MaxBridgeService } = await import("./modules/channels/max-bridge.service.js");
          const { messagingRegistry } = await import("./modules/messaging/messaging-registry.js");
          const { ChatMediaService } = await import("./modules/crm/chat/media.service.js");
          const bridge = useNative ? null : new MaxBridgeService();

          const fileMatch = message.content.match(/\[файл:\s*([^\]]+)\]/i);
          const expectedFileName = fileMatch && fileMatch[1] ? fileMatch[1].trim() : null;
          const metaAttachmentId =
            typeof message.metadata?.external_attachment_id === "string"
              ? message.metadata.external_attachment_id.trim()
              : "";
          const metaMessageId =
            typeof message.metadata?.external_message_id === "string"
              ? message.metadata.external_message_id.trim()
              : "";

          let matchingAttach: { fileId?: string; fileName?: string; mimeType?: string } | null =
            metaAttachmentId.startsWith("max:")
              ? { fileId: metaAttachmentId, fileName: expectedFileName ?? undefined }
              : null;

          if (!matchingAttach) {
            const resp = useNative
              ? await messagingRegistry
                  .getMaxTsAdapter()
                  .getPrivateDialogs(request.tenant_id, message.channel_account_id, 25, 50)
              : await bridge!.getPrivateDialogs({
                  botId: message.channel_account_id,
                  dialogLimit: 25,
                  messageLimit: 50,
                });

            if (resp.ok && Array.isArray(resp.dialogs)) {
              for (const d of resp.dialogs) {
                for (const m of d.messages) {
                  if (Array.isArray(m.attachments) && m.attachments.length > 0) {
                    if (metaMessageId && m.id != null && String(m.id) === metaMessageId) {
                      matchingAttach = m.attachments[0] ?? null;
                      break;
                    }
                    for (const att of m.attachments) {
                      if (
                        expectedFileName &&
                        att.fileName &&
                        att.fileName.trim().toLowerCase() === expectedFileName.toLowerCase()
                      ) {
                        matchingAttach = att;
                        break;
                      }
                      if (m.text && m.text.trim() === message.content.trim()) {
                        matchingAttach = att;
                        break;
                      }
                    }
                  }
                  if (matchingAttach) break;
                }
                if (matchingAttach) break;
              }
            }
          }

          if (matchingAttach && matchingAttach.fileId) {
            const downloaded = useNative
              ? await messagingRegistry
                  .getMaxTsAdapter()
                  .downloadMedia(request.tenant_id, message.channel_account_id, matchingAttach.fileId)
              : await bridge!.downloadMedia({
                  botId: message.channel_account_id,
                  fileId: matchingAttach.fileId,
                });

            if (downloaded.ok && downloaded.buffer) {
              const cleanName = matchingAttach.fileName || expectedFileName || "file.bin";
              const ext = path.extname(cleanName).toLowerCase();
              const realMime = downloaded.mimeType || extensionToMime(ext);

              const mediaService = new ChatMediaService();
              const stored = await mediaService.storeBuffer({
                buffer: downloaded.buffer,
                originalName: cleanName,
                mimeType: realMime,
                tenantId: request.tenant_id,
              });

              const resolvedMime = stored.mimeType;
              const resolvedName = stored.filename || cleanName;

              // Обновляем запись в базе
              await query(
                `UPDATE deal_messages
                 SET attachment = $1, attachment_type = $2
                 WHERE id = $3 AND tenant_id = $4`,
                [stored.url, resolvedMime, message.id, request.tenant_id],
              );

              const safeFilename = path.basename(stored.url);
              const filePath = path.join(process.cwd(), "uploads", safeFilename);
              const stat = await fs.stat(filePath);
              const isInline =
                !isDownload &&
                (resolvedMime.startsWith("image/") ||
                  resolvedMime.startsWith("audio/") ||
                  resolvedMime.startsWith("video/") ||
                  resolvedMime === "application/pdf");
              const disposition = isInline
                ? "inline"
                : `attachment; filename="${encodeURIComponent(resolvedName)}"; filename*=UTF-8''${encodeURIComponent(resolvedName)}`;

              return streamFileWithRange(filePath, stat, resolvedMime, disposition, request, reply);
            }
          }
        } catch (err) {
          request.log.warn({ err, messageId: message.id }, "Failed to auto-resolve MAX attachment on demand");
        }
      }

      return reply.status(404).send({ error: "Attachment not found" });
    });
  });

  // Публичный онлайн-чат на сайте (виджет для клиентов)
  await app.register(webchatRoutes, { prefix: "/api/v1/public/chat" });
  await app.register(webchatRoutes, { prefix: "/api/v1/public/widget" });

  // Внутренний чат CRM в реальном времени (SSE стрим и дельта-поллинг)
  await app.register(chatStreamRoutes, { prefix: "/api/v1" });

  // AI-агенты и баланс ИИ.
  await app.register(aiRoutes, { prefix: "/api/v1/ai" });
  await app.register(aiRoutes, { prefix: "/api/ai" });
  await app.register(botAliasRoutes, { prefix: "/api/bots" });
  await app.register(botAliasRoutes, { prefix: "/api/v1/bots" });
  await app.register(botAliasRoutes, { prefix: "/api/ai-bots" });
  await app.register(botAliasRoutes, { prefix: "/api/v1/ai-bots" });
  await app.register(adminTenantRoutes, { prefix: "/api/v1/admin" });
  await app.register(adminMetricsRoutes, { prefix: "/api/v1/admin" });
  await app.register(adminPlatformRoutes, { prefix: "/api/v1/admin" });
  await app.register(tenantRoutes, { prefix: "/api/v1/tenant" });
  await app.register(workspacesRoutes, { prefix: "/api/v1/workspaces" });
  await app.register(workspacesRoutes, { prefix: "/api/workspaces" });
  await app.register(profileRoutes, { prefix: "/api/v1/profile" });
  await app.register(notificationChannelsRoutes, { prefix: "/api/v1/settings/notifications" });
  await app.register(notificationChannelsRoutes, { prefix: "/api/settings/notifications" });
  await app.register(bitrix24Routes, { prefix: "/api/v1/settings/integrations/bitrix24" });
  await app.register(bitrix24Routes, { prefix: "/api/settings/integrations/bitrix24" });
  await app.register(pushNotificationRoutes, { prefix: "/api/v1" });
  await app.register(pushNotificationRoutes, { prefix: "/api" });
  await app.register(partnerRoutes, { prefix: "/api/v1/partner" });
  await app.register(partnerRoutes, { prefix: "/api/partner" });

  // Автоматический сбор опыта в базу знаний AI при успешном закрытии сделок
  const salesLearnService = new SalesLearnService();
  onDealWon((payload) => void salesLearnService.harvestWonDeal(payload));

  // Автоворонки по этапам сделок
  const stageRulesService = new StageRulesService();
  onDealStageChanged((payload) => void stageRulesService.fireStageRules(payload));

  // Серверные конверсии и трекеры аналитики (Server-Side Conversion Tracking)
  onDealStageChanged((payload) => void conversionDispatcher.handleDealStageChanged(payload));

  app.get("/health", async (_request, reply) => {
    const dbReachable = await checkConnection();
    const redis = getRedisHealth();
    const queues = await getBullQueueMetrics();
    const healthy = dbReachable && (env.NODE_ENV !== "production" || redis.connected);

    return reply.status(healthy ? 200 : 503).send({
      status: healthy ? "ok" : "degraded",
      release: releaseManifest,
      database: dbReachable ? "up" : "down",
      redis,
      queues,
      timestamp: new Date().toISOString(),
    });
  });

  return app;
}
