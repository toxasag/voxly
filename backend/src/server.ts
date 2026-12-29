import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { closePool, query, queryOne, runWithPlatformScope } from "./db/client.js";
import { closeRedis } from "./infrastructure/redis.js";
import { closeAllSseStreams } from "./infrastructure/sse-registry.js";
import { getEnv } from "./config/env.js";
import { TelegramService } from "./modules/auth/telegram.service.js";
import { MaxService } from "./services/max.service.js";
import { scheduleAuthMaintenance } from "./services/auth-maintenance.service.js";
import { scheduleTaskReminders } from "./modules/crm/tasks/task-reminders.service.js";
import { scheduleDealMaintenance } from "./modules/crm/deals/deal-maintenance.service.js";
import { scheduleModuleDataPurgeMaintenance } from "./modules/marketplace/module-data-purge-maintenance.service.js";
import { scheduleInvoiceReminders } from "./modules/finance/invoice-reminders.service.js";
import { scheduleAutoMessagesRetention } from "./modules/crm/deals/auto-messages-retention.service.js";
import { scheduleStoriesSweep } from "./modules/stories/stories-scheduler.service.js";
import { InstagramStoriesService } from "./modules/stories/instagram-stories.service.js";
import { VkStoriesService } from "./modules/stories/vk-stories.service.js";
import { initBackgroundWorker, shutdownWorker } from "./worker.js";
import { TelegramTransportService } from "./modules/channels/telegram-transport.service.js";
import {
  registerOutboundSender,
  registerStoryDeleter,
  registerStoryPublisher,
} from "./modules/channels/outbound-registry.js";
import { messagingRegistry } from "./modules/messaging/messaging-registry.js";
import { WhatsappEvolutionService } from "./modules/channels/whatsapp-evolution.service.js";
import { resolveOutboundMedia, isMeaningfulCaption } from "./modules/channels/media-resolver.js";
import { TelegramBotService } from "./modules/channels/telegram-bot.service.js";

/**
 * Прописывает адрес webhook у бота при старте.
 *
 * Делается автоматически, а не разово вручную, потому что у бота обнаружился
 * webhook на `https://api.getvoxly.ru/bots/platform/webhook` — адрес снятого
 * легаси-стека, отдающий 404. Telegram молча доставлял обновления в никуда, и
 * привязка чата не работала бы, даже если код верен. Автоматическая
 * регистрация не даёт адресу разойтись с фактическим маршрутом.
 */
async function registerTelegramWebhook(app: FastifyInstance): Promise<void> {
  const env = getEnv();
  const telegram = new TelegramService();

  if (!telegram.isConfigured) {
    app.log.warn("TELEGRAM_AUTH_BOT_TOKEN is not set — Telegram code delivery is disabled");
    return;
  }

  const base = env.PUBLIC_API_URL;

  if (base === undefined || base.length === 0) {
    app.log.warn("PUBLIC_API_URL is not set — skipping Telegram webhook registration");
    return;
  }

  const url = `${base.replace(/\/+$/, "")}/auth/telegram/webhook`;
  const result = await telegram.setWebhook(url, env.TELEGRAM_WEBHOOK_SECRET);

  if (result.ok) app.log.info({ url }, "Telegram webhook registered");
  else app.log.error({ url, reason: result.description }, "Telegram webhook registration failed");
}

/**
 * Подписывает MAX-бота на события при старте.
 *
 * Обязательно на каждом старте, а не разово: MAX отписывает бота автоматически,
 * если endpoint не отвечает 8 часов, поэтому после простоя подписку нужно
 * восстанавливать. Кроме того, платформа принимает только HTTPS на порту 443 —
 * при `PUBLIC_API_URL` на http подписка не создастся, и это видно в логе.
 */
async function registerMaxWebhook(app: FastifyInstance): Promise<void> {
  const env = getEnv();
  const max = new MaxService();

  if (!max.isConfigured) {
    app.log.warn("MAX_BOT_TOKEN is not set — MAX code delivery is disabled");
    return;
  }

  const base = env.PUBLIC_API_URL;

  if (base === undefined || base.length === 0) {
    app.log.warn("PUBLIC_API_URL is not set — skipping MAX webhook registration");
    return;
  }

  const url = `${base.replace(/\/+$/, "")}/auth/max/webhook`;

  if (!url.startsWith("https://")) {
    app.log.error({ url }, "MAX webhook requires HTTPS on port 443 — registration skipped");
    return;
  }

  const result = await max.setWebhook(url, env.MAX_WEBHOOK_SECRET);

  if (result.ok) app.log.info({ url }, "MAX webhook registered");
  else app.log.error({ url, reason: result.reason }, "MAX webhook registration failed");
}

/**
 * Подписывает подключенные инстансы WhatsApp (Evolution API) на входящие сообщения.
 */
async function registerWhatsappWebhooks(app: FastifyInstance): Promise<void> {
  const evo = new WhatsappEvolutionService();
  if (!evo.isConfigured) return;

  const accounts = await runWithPlatformScope(async () =>
    query<{ credentials: { instanceName?: string } | null }>(
      `SELECT credentials FROM channel_accounts
       WHERE channel = 'whatsapp' AND status = 'connected' AND deleted_at IS NULL`,
    ),
  );

  const env = getEnv();
  const webhookUrl = env.PUBLIC_API_URL
    ? `${env.PUBLIC_API_URL.replace(/\/+$/, "")}/api/internal/whatsapp/webhook`
    : "http://backend:4000/api/internal/whatsapp/webhook";

  for (const acc of accounts) {
    const inst = acc.credentials?.instanceName;
    if (inst) {
      try {
        await evo.setWebhook(inst, webhookUrl);
        app.log.info({ instance: inst, webhookUrl }, "WhatsApp Evolution webhook configured");
      } catch (err) {
        app.log.warn({ instance: inst, err }, "Failed to configure WhatsApp Evolution webhook");
      }
    }
  }
}

async function main(): Promise<void> {
  // Fail fast on bad configuration, before a port is bound or a pool opened.
  let env: ReturnType<typeof getEnv>;

  try {
    env = getEnv();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }

  const app = await buildApp();

  const { HOST: host, PORT: port } = env;

  // Инициализация обработчиков фоновых очередей (M7.2).
  initBackgroundWorker();

  // Периодическая очистка просроченных строк аутентификации (M0.8.12).
  // Ставится здесь, а не в buildApp: `buildApp` используется и тестами, где
  // фоновый таймер только мешал бы.
  const stopMaintenance = scheduleAuthMaintenance(app.log);

  // Периодическая проверка напоминаний по задачам (Twenty CRM Parity).
  const stopReminders = scheduleTaskReminders(app.log);

  // Периодическое обслуживание сделок (автозакрытие просроченных анонимных сделок «Первый контакт» через 5 суток).
  const stopDealMaintenance = scheduleDealMaintenance(app.log);
  const stopModuleDataPurgeMaintenance = scheduleModuleDataPurgeMaintenance(app.log);
  const stopInvoiceReminders = scheduleInvoiceReminders(app.log);
  const stopAutoMessagesRetention = scheduleAutoMessagesRetention(app.log);
  const stopStoriesSweep = scheduleStoriesSweep(app.log);

  // Транспорт входящих сообщений Telegram (M7.5.16).
  //
  // Тоже здесь, а не в buildApp: слушатель держит постоянные MTProto-сокеты по
  // всем подключённым аккаунтам, и в тестах это означало бы сетевые соединения на
  // каждый прогон.
  //
  // Только в одном процессе: при нескольких репликах каждая подписалась бы на те
  // же аккаунты, и клиент получил бы по ответу от каждой.
  const transport = new TelegramTransportService(app.log);
  const stopTransport = transport.start();

  // Регистрация исходящих сообщений через единый MessagingRegistry (MaxBridgeAdapter / MaxTsAdapter / MaxGreenApiAdapter)
  const unregisterMaxOutbound = registerOutboundSender("max", messagingRegistry.createMaxOutboundSender());
  void messagingRegistry.start().catch((err) => {
    app.log.warn(err, "Failed to initialize native MAX sessions on startup");
  });

  // Регистрация исходящих сообщений через WhatsApp Evolution API
  const unregisterWhatsappOutbound = registerOutboundSender("whatsapp", async (message) => {
    const evo = new WhatsappEvolutionService();
    if (!evo.isConfigured) {
      return { ok: false, reason: "Evolution API (WhatsApp) не настроен" };
    }
    try {
      const account = await queryOne<{ credentials: { instanceName?: string } }>(
        `SELECT credentials FROM channel_accounts
         WHERE tenant_id = $1 AND id = $2 AND channel = 'whatsapp' AND deleted_at IS NULL`,
        [message.tenantId, message.channelAccountId],
      );
      const instanceName = account?.credentials?.instanceName;
      if (!instanceName) {
        return { ok: false, reason: "Инстанс WhatsApp не найден у подключения" };
      }

      if (message.attachment) {
        const media = await resolveOutboundMedia(
          message.attachment,
          message.tenantId,
          message.attachmentType,
        );
        if (media) {
          const caption = isMeaningfulCaption(message.text, media.filename) ? message.text : undefined;
          const res = await evo.sendMediaMessage(instanceName, message.recipient, {
            buffer: media.buffer,
            filename: media.filename,
            mimeType: media.mimeType,
            caption,
          });
          if (res.ok) return { ok: true };
          return { ok: false, reason: res.error ?? "Ошибка отправки медиа в WhatsApp" };
        }
      }

      const res = await evo.sendTextMessage(instanceName, message.recipient, message.text);
      if (res.ok) return { ok: true };
      return { ok: false, reason: res.error ?? "Ошибка отправки WhatsApp" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, reason: msg };
    }
  });

  // Регистрация исходящих сообщений через официальный Telegram Bot API
  const unregisterTelegramBotOutbound = registerOutboundSender("telegram_bot", async (message) => {
    const botService = new TelegramBotService();
    return botService.sendOutbound(message);
  });

  // Регистрация публикаторов и удалителей сторис для WhatsApp / Telegram Business / Instagram / VK
  const igStoriesService = new InstagramStoriesService();
  const vkStoriesService = new VkStoriesService();

  const unregisterWhatsappStory = registerStoryPublisher("whatsapp", async (payload) => {
    const evo = new WhatsappEvolutionService();
    if (!evo.isConfigured) {
      return { ok: false, reason: "Evolution API (WhatsApp) не настроен" };
    }
    if (!payload.channelAccountId) {
      return { ok: false, reason: "Не указан аккаунт WhatsApp" };
    }
    const account = await queryOne<{ credentials: { instanceName?: string } | null }>(
      `SELECT credentials FROM channel_accounts
       WHERE tenant_id = $1 AND id = $2 AND channel = 'whatsapp' AND deleted_at IS NULL`,
      [payload.tenantId, payload.channelAccountId],
    );
    const instanceName = account?.credentials?.instanceName;
    if (!instanceName) {
      return { ok: false, reason: "Инстанс WhatsApp не найден у подключения" };
    }
    const waStyle = payload.styling?.whatsappStyle;
    const effectiveUrl = payload.burnedMediaUrl || payload.mediaUrl;
    const publicBase = (process.env.PUBLIC_API_URL || "https://api.getvoxly.ru").replace(/\/+$/, "");
    const resolvedUrl = effectiveUrl.startsWith("/") ? `${publicBase}${effectiveUrl}` : effectiveUrl;
    const captionWithLink =
      payload.linkUrl && !(payload.caption ?? "").includes(payload.linkUrl)
        ? `${payload.caption ?? ""}${payload.caption ? "\n" : ""}${payload.linkText ? `${payload.linkText}: ` : ""}${payload.linkUrl}`
        : payload.caption;

    if (waStyle?.textOnly) {
      const res = await evo.sendStatus(instanceName, {
        type: "text",
        content: captionWithLink || payload.caption || "",
        backgroundColor: waStyle.backgroundColor || "#4a38f5",
        font: waStyle.font ?? 1,
        allContacts: waStyle.allContacts ?? true,
        statusJidList: waStyle.statusJidList,
      });
      return res.ok
        ? { ok: true, externalId: res.externalId, externalMeta: { remoteJid: "status@broadcast" } }
        : { ok: false, reason: res.error ?? "Ошибка отправки текстового статуса WhatsApp" };
    }

    const res = await evo.sendStatus(instanceName, {
      type: payload.mediaType === "video" ? "video" : "image",
      content: resolvedUrl,
      caption: captionWithLink || undefined,
      allContacts: waStyle?.allContacts ?? true,
      statusJidList: waStyle?.statusJidList,
    });
    return res.ok
      ? { ok: true, externalId: res.externalId, externalMeta: { remoteJid: "status@broadcast" } }
      : { ok: false, reason: res.error ?? "Ошибка отправки медиа-статуса WhatsApp" };
  });

  const unregisterWhatsappStoryDeleter = registerStoryDeleter("whatsapp", async (payload) => {
    const evo = new WhatsappEvolutionService();
    if (!evo.isConfigured || !payload.channelAccountId) {
      return { ok: false, reason: "Evolution API или аккаунт WhatsApp не настроены" };
    }
    const account = await queryOne<{ credentials: { instanceName?: string } | null }>(
      `SELECT credentials FROM channel_accounts
       WHERE tenant_id = $1 AND id = $2 AND channel = 'whatsapp' AND deleted_at IS NULL`,
      [payload.tenantId, payload.channelAccountId],
    );
    const instanceName = account?.credentials?.instanceName;
    if (!instanceName) {
      return { ok: false, reason: "Инстанс WhatsApp не найден у подключения" };
    }
    const res = await evo.deleteStatus(instanceName, payload.externalStoryId);
    return res.ok ? { ok: true } : { ok: false, reason: res.error ?? "Ошибка удаления статуса WhatsApp" };
  });

  const unregisterTelegramBotStory = registerStoryPublisher("telegram_bot", async (payload) =>
    new TelegramBotService().publishStory(payload),
  );
  const unregisterTelegramBotStoryDeleter = registerStoryDeleter("telegram_bot", async (payload) =>
    new TelegramBotService().deleteStory(payload),
  );
  const unregisterInstagramStory = registerStoryPublisher("instagram", async (payload) =>
    igStoriesService.publishStory(payload),
  );
  const unregisterInstagramStoryDeleter = registerStoryDeleter("instagram", async (payload) =>
    igStoriesService.deleteStory(payload),
  );
  const unregisterVkStory = registerStoryPublisher("vk", async (payload) =>
    vkStoriesService.publishStory(payload),
  );
  const unregisterVkStoryDeleter = registerStoryDeleter("vk", async (payload) =>
    vkStoriesService.deleteStory(payload),
  );
  const maxTsAdapter = messagingRegistry.getMaxTsAdapter();
  const unregisterMaxStory = registerStoryPublisher("max", async (payload) =>
    maxTsAdapter.publishStory(payload),
  );
  const unregisterMaxStoryDeleter = registerStoryDeleter("max", async (payload) =>
    maxTsAdapter.deleteStory(payload),
  );

  // Drain in-flight requests, then release DB and Redis connections.
  let isShuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    app.log.info({ signal }, "Shutting down");

    const forceExitTimer = setTimeout(() => {
      app.log.error("Graceful shutdown timed out after 15s, forcing exit");
      process.exit(1);
    }, 15_000);
    forceExitTimer.unref?.();

    try {
      // Первым делом: прогон очистки или ответ агента, начавшийся во время
      // остановки, обращался бы к уже закрытому пулу.
      stopMaintenance();
      stopReminders();
      stopDealMaintenance();
      stopModuleDataPurgeMaintenance();
      stopInvoiceReminders();
      stopAutoMessagesRetention();
      stopStoriesSweep();
      await shutdownWorker();
      stopTransport();
      unregisterMaxOutbound();
      unregisterWhatsappOutbound();
      unregisterTelegramBotOutbound();
      unregisterWhatsappStory();
      unregisterWhatsappStoryDeleter();
      unregisterTelegramBotStory();
      unregisterTelegramBotStoryDeleter();
      unregisterInstagramStory();
      unregisterInstagramStoryDeleter();
      unregisterVkStory();
      unregisterVkStoryDeleter();
      unregisterMaxStory();
      unregisterMaxStoryDeleter();
      messagingRegistry.destroy();
      closeAllSseStreams();
      await app.close();
      await closeRedis();
      await closePool();
      clearTimeout(forceExitTimer);
      process.exit(0);
    } catch (error) {
      app.log.error(error, "Graceful shutdown failed");
      clearTimeout(forceExitTimer);
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  try {
    await app.listen({ host, port });
    app.log.info(`Server listening on http://${host}:${port}`);

    // Регистрируется после начала приёма запросов, иначе платформа успела бы
    // прислать обновление в ещё не поднятый сервер. Ошибка не фатальна: без
    // webhook остаётся вход по паролю, поэтому сервер продолжает работу.
    await registerTelegramWebhook(app);
    await registerMaxWebhook(app);
    await registerWhatsappWebhooks(app);
    void TelegramBotService.syncActiveWebhooks(app.log);
  } catch (error) {
    app.log.error(error);
    await closePool();
    process.exit(1);
  }
}

void main();
