// ---------------------------------------------------------------------------
// Маршруты API интеграции с Битрикс24: /api/v1/settings/integrations/bitrix24
// ---------------------------------------------------------------------------

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticatePlugin } from "../../../plugins/authenticate.js";
import { bitrix24Service } from "./bitrix24.service.js";
import type { Bitrix24SyncLogFilter, Bitrix24SyncLogSortKey } from "./bitrix24.types.js";

const updateConfigBody = z.object({
  webhook_url: z.string().trim().max(500).optional(),
  is_enabled: z.boolean().optional(),
  allowed_sources: z.array(z.string().trim()).optional(),
  selected_widget_ids: z.array(z.string().trim()).optional(),
  custom_source_id: z.string().trim().max(100).optional(),
  send_utm_marks: z.boolean().optional(),
  send_geo_data: z.boolean().optional(),
});

const testConnectionBody = z.object({
  webhook_url: z.string().trim().max(500).optional(),
});

export default async function bitrix24Routes(app: FastifyInstance): Promise<void> {
  await app.register(authenticatePlugin);
  const admin = app.requirePermission("tenant:admin");

  /**
   * GET /
   * Получить конфигурацию Битрикс24 текущего арендатора.
   */
  app.get("/", { onRequest: admin }, async (request, reply) => {
    const config = await bitrix24Service.getConfig(request.tenant_id);
    return reply.send({ data: config, config, ...config });
  });

  /**
   * GET /widgets
   * Получить список доступных онлайн-виджетов тенанта для фильтрации.
   */
  app.get("/widgets", { onRequest: admin }, async (request, reply) => {
    const widgets = await bitrix24Service.getTenantWidgets(request.tenant_id);
    return reply.send({ data: widgets });
  });

  const handleUpdate = async (request: FastifyRequest, reply: FastifyReply) => {
    const body = updateConfigBody.parse(request.body);
    const updated = await bitrix24Service.saveConfig(request.tenant_id, {
      webhook_url: body.webhook_url,
      is_enabled: body.is_enabled,
      allowed_sources: body.allowed_sources,
      selected_widget_ids: body.selected_widget_ids,
      custom_source_id: body.custom_source_id,
      send_utm_marks: body.send_utm_marks,
      send_geo_data: body.send_geo_data,
    });
    return reply.send({ data: updated, config: updated, ...updated });
  };

  /**
   * PUT /
   * Сохранить настройки вебхука, статус активности и разрешенные источники.
   */
  app.put("/", { onRequest: admin }, handleUpdate);

  /**
   * PATCH /
   * Частичное обновление настроек интеграции (например, фильтр источников).
   */
  app.patch("/", { onRequest: admin }, handleUpdate);

  /**
   * POST /test
   * Проверить подключение к Битрикс24 (вызов crm.lead.fields.json).
   */
  app.post("/test", { onRequest: admin }, async (request, reply) => {
    const body = testConnectionBody.parse(request.body ?? {});
    const result = await bitrix24Service.testConnection(request.tenant_id, body.webhook_url);
    if (!result.success) {
      return reply.status(400).send({
        status: "error",
        error: {
          code: "BITRIX24_TEST_FAILED",
          message: result.message,
        },
        message: result.message,
        details: result.error || result.message,
        success: false,
        data: result,
      });
    }
    return reply.send({ data: result, ...result });
  });

  /**
   * GET /logs
   * Журнал исходящей синхронизации лидов с Битрикс24 (наблюдаемость).
   */
  app.get("/logs", { onRequest: admin }, async (request, reply) => {
    const query = request.query as {
      limit?: string;
      offset?: string;
      page?: string;
      status?: string;
      search?: string;
      sourceId?: string;
      sortBy?: string;
      sortDir?: string;
    };
    const limit = query.limit ? parseInt(query.limit, 10) : 50;
    const page = query.page ? parseInt(query.page, 10) : 1;
    const offset = query.offset ? parseInt(query.offset, 10) : (page - 1) * limit;

    const allowedStatuses: ReadonlySet<Bitrix24SyncLogFilter> = new Set([
      "all",
      "sent",
      "failed",
      "pending",
      "skipped",
    ]);
    const rawStatus = query.status?.trim().toLowerCase() as Bitrix24SyncLogFilter | undefined;
    const status: Bitrix24SyncLogFilter =
      rawStatus && allowedStatuses.has(rawStatus) ? rawStatus : "all";
    const search = query.search?.trim() || undefined;
    const sourceId = query.sourceId?.trim() || undefined;

    const allowedSortKeys: ReadonlySet<Bitrix24SyncLogSortKey> = new Set([
      "created_at",
      "deal",
      "client",
      "source",
      "status",
    ]);
    const rawSortBy = query.sortBy?.trim() as Bitrix24SyncLogSortKey | undefined;
    const sortBy: Bitrix24SyncLogSortKey =
      rawSortBy && allowedSortKeys.has(rawSortBy) ? rawSortBy : "created_at";
    const sortDir = query.sortDir?.trim().toLowerCase() === "asc" ? "asc" : "desc";

    const result = await bitrix24Service.getSyncLogs(request.tenant_id, limit, offset, {
      status,
      search,
      sourceId,
      sortBy,
      sortDir,
    });
    return reply.send({
      data: result.logs,
      meta: { total: result.total, limit, offset, summary: result.summary },
      logs: result.logs,
      total: result.total,
      summary: result.summary,
      limit,
      offset,
    });
  });

  /**
   * GET /channel-stats
   * Статистика доставки (отправлено / не отправлено) по каналам Битрикс24 (SOURCE_ID).
   */
  app.get("/channel-stats", { onRequest: admin }, async (request, reply) => {
    const stats = await bitrix24Service.getChannelStats(request.tenant_id);
    return reply.send({ data: stats });
  });

  /**
   * POST /replay-failed
   * Повторная отправка всех неотправленных (зависших/ошибочных) сделок в Битрикс24.
   */
  app.post("/replay-failed", { onRequest: admin }, async (request, reply) => {
    const result = await bitrix24Service.replayFailedSyncs(request.tenant_id);
    return reply.send({ data: result, ...result });
  });

  /**
   * POST /retry/:id
   * Повторная отправка сделки в Битрикс24 по ID лога или ID сделки.
   */
  app.post("/retry/:id", { onRequest: admin }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await bitrix24Service.retryLeadSync(request.tenant_id, id);
    if (!result.success) {
      return reply.status(400).send({
        status: "error",
        error: {
          code: "BITRIX24_RETRY_FAILED",
          message: result.error || "Не удалось повторить отправку в Битрикс24",
        },
        message: result.error || "Не удалось повторить отправку в Битрикс24",
        details: result.error,
        success: false,
        data: result,
      });
    }
    return reply.send({ data: result, ...result });
  });
}
