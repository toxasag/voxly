import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { authenticatePlugin } from "../../../plugins/authenticate.js";
import {
  StageRulesService,
  type CreateStageRulePayload,
  type UpdateStageRulePayload,
} from "./stage-rules.service.js";

const channelEnum = z.enum(["telegram", "telegram_bot", "whatsapp", "max", "webchat"]);

const baseRuleFields = {
  pipelineId: z.string().uuid().nullable().optional(),
  stageId: z.string().min(1).nullable().optional(),
  channelAccountId: z.string().uuid().nullable().optional(),
  channel: channelEnum.optional(),
  name: z.string().min(1, "Укажите название правила").max(120),
  delaySeconds: z.number().int().min(0).max(60 * 60 * 24 * 30).default(0),
  templateText: z.string().max(4000).default(""),
  mediaUrl: z.string().url().nullable().optional(),
  mediaType: z.enum(["photo", "video"]).nullable().optional(),
  isActive: z.boolean().optional(),
  triggerType: z.enum(["stage_change", "retention_inactive"]).default("stage_change"),
  retentionDays: z.number().int().min(1).max(3650).nullable().optional(),
  retentionStageFilter: z.enum(["won", "specific_stage", "any_closed"]).default("won"),
  retentionCooldownDays: z.number().int().min(1).max(3650).nullable().optional(),
  generationMode: z.enum(["template", "ai"]).default("template"),
  aiPromptFormat: z.string().max(3000).default(""),
  externalLinkUrl: z
    .string()
    .trim()
    .url("Укажите корректный URL ссылки (https://...)")
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  externalLinkLabel: z.string().max(120).nullable().optional(),
  contextDepth: z
    .enum(["last_deal", "last_deal_with_items", "all_contact_deals"])
    .default("last_deal_with_items"),
  languageMode: z.enum(["auto", "ru", "en"]).default("auto"),
  channelMode: z.enum(["all_connected", "selected", "last_active"]).default("selected"),
  targetChannels: z.array(channelEnum).optional(),
  channelAccountOverrides: z.record(z.string(), z.string().uuid()).optional(),
  quietHoursStart: z.number().int().min(0).max(23).nullable().optional(),
  quietHoursEnd: z.number().int().min(0).max(23).nullable().optional(),
  timezone: z.string().min(1).max(64).default("Europe/Moscow"),
};

const createStageRuleSchema = z.object(baseRuleFields).superRefine((data, ctx) => {
  if (data.triggerType === "stage_change" && (!data.stageId || data.stageId.trim().length === 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["stageId"],
      message: "Укажите целевой этап сделки",
    });
  }
  if (
    data.triggerType === "retention_inactive" &&
    (!data.retentionDays || data.retentionDays < 1)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["retentionDays"],
      message: "Укажите количество дней после закрытия сделки",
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
      message: "Опишите формат и цель сообщения для AI (минимум 5 символов)",
    });
  }
  if (data.channelMode === "selected") {
    const hasChannels = (data.targetChannels?.length ?? 0) > 0 || Boolean(data.channel);
    if (!hasChannels) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetChannels"],
        message: "Выберите хотя бы один канал доставки",
      });
    }
  }
});

const updateStageRuleSchema = z.object(baseRuleFields).partial();

const toggleSchema = z.object({
  isActive: z.boolean(),
});

const contactOptOutParamsSchema = z.object({
  contactId: z.string().uuid("Некорректный ID контакта"),
});

const contactOptOutBodySchema = z.object({
  optOut: z.boolean(),
});

const previewSchema = z.object({
  ruleId: z.string().uuid().optional(),
  draftRule: z.object(baseRuleFields).optional(),
  dealId: z.string().uuid("Укажите ID сделки для предпросмотра"),
});

export default async function stageRulesRoutes(app: FastifyInstance): Promise<void> {
  await app.register(authenticatePlugin);

  const service = new StageRulesService();

  app.get(
    "/",
    { preHandler: [app.requirePermission("deals:read")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { tenant_id } = request;
      const q = request.query as {
        stageId?: string;
        stage_id?: string;
        triggerType?: string;
        trigger_type?: string;
      };

      const rules = await service.list(tenant_id, {
        stageId: q.stageId ?? q.stage_id,
        triggerType: q.triggerType ?? q.trigger_type,
      });
      return reply.send({ data: rules });
    },
  );

  // Регистрируем статические пути ДО "/:id", чтобы Fastify не матчил их как :id
  app.get(
    "/deliveries",
    { preHandler: [app.requirePermission("deals:read")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { tenant_id } = request;
      const q = request.query as {
        ruleId?: string;
        rule_id?: string;
        status?: string;
        limit?: string;
        offset?: string;
      };

      const result = await service.listDeliveries(tenant_id, {
        ruleId: q.ruleId ?? q.rule_id,
        status: q.status,
        limit: q.limit ? Number(q.limit) : undefined,
        offset: q.offset ? Number(q.offset) : undefined,
      });
      return reply.send({
        data: result.items,
        meta: { total: result.total },
      });
    },
  );

  app.post(
    "/preview",
    { preHandler: [app.requirePermission("deals:read")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { tenant_id } = request;
      const parsed = previewSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Некорректные данные для предпросмотра",
          details: parsed.error.flatten().fieldErrors,
        });
      }

      const preview = await service.preview(tenant_id, {
        ruleId: parsed.data.ruleId,
        draftRule: parsed.data.draftRule as CreateStageRulePayload | undefined,
        dealId: parsed.data.dealId,
      });
      return reply.send({ data: preview });
    },
  );

  app.patch(
    "/contacts/:contactId/opt-out",
    { preHandler: [app.requirePermission("deals:write")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { tenant_id } = request;
      const parsedParams = contactOptOutParamsSchema.safeParse(request.params);
      const parsedBody = contactOptOutBodySchema.safeParse(request.body);
      if (!parsedParams.success || !parsedBody.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Некорректные данные для обновления запрета автосообщений",
          details: {
            ...(parsedParams.success ? {} : parsedParams.error.flatten().fieldErrors),
            ...(parsedBody.success ? {} : parsedBody.error.flatten().fieldErrors),
          },
        });
      }

      const result = await service.setContactOptOut(
        tenant_id,
        parsedParams.data.contactId,
        parsedBody.data.optOut,
      );
      return reply.send({ data: result });
    },
  );

  app.get<{ Params: { id: string } }>(
    "/:id",
    { preHandler: [app.requirePermission("deals:read")] },
    async (request, reply) => {
      const { tenant_id } = request;
      const rule = await service.getById(tenant_id, request.params.id);
      return reply.send({ data: rule });
    },
  );

  app.post(
    "/",
    { preHandler: [app.requirePermission("deals:write")] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { tenant_id } = request;
      const parsed = createStageRuleSchema.safeParse(request.body);

      if (!parsed.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Некорректные данные правила автосообщения",
          details: parsed.error.flatten().fieldErrors,
        });
      }

      const created = await service.create(tenant_id, parsed.data as CreateStageRulePayload);
      return reply.status(201).send({ data: created });
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/:id",
    { preHandler: [app.requirePermission("deals:write")] },
    async (request, reply) => {
      const { tenant_id } = request;
      const parsed = updateStageRuleSchema.safeParse(request.body);

      if (!parsed.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Некорректные данные для обновления правила",
          details: parsed.error.flatten().fieldErrors,
        });
      }

      const updated = await service.update(
        tenant_id,
        request.params.id,
        parsed.data as UpdateStageRulePayload,
      );
      return reply.send({ data: updated });
    },
  );

  app.patch<{ Params: { id: string } }>(
    "/:id/toggle",
    { preHandler: [app.requirePermission("deals:write")] },
    async (request, reply) => {
      const { tenant_id } = request;
      const parsed = toggleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          statusCode: 400,
          error: "VALIDATION_ERROR",
          message: "Передайте поле isActive (true/false)",
          details: parsed.error.flatten().fieldErrors,
        });
      }

      const updated = await service.toggleActive(
        tenant_id,
        request.params.id,
        parsed.data.isActive,
      );
      return reply.send({ data: updated });
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/:id",
    { preHandler: [app.requirePermission("deals:write")] },
    async (request, reply) => {
      const { tenant_id } = request;
      const deleted = await service.delete(tenant_id, request.params.id);
      return reply.status(deleted ? 204 : 404).send();
    },
  );
}
