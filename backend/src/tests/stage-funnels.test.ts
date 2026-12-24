import { beforeEach, describe, expect, it, vi } from "vitest";
import { StageRulesService } from "../modules/crm/deals/stage-rules.service.js";
import * as dbClient from "../db/client.js";
import { queueManager } from "../infrastructure/queue.js";
import {
  registerOutboundSender,
  clearOutboundSenders,
} from "../modules/channels/outbound-registry.js";
import type { ContactChannelResolver } from "../modules/crm/deals/contact-channel-resolver.js";
import type { AutoMessageContextService } from "../modules/crm/deals/auto-message-context.service.js";
import type { AutoMessageGeneratorService } from "../modules/crm/deals/auto-message-generator.service.js";

describe("StageRulesService", () => {
  const tenantId = "11111111-1111-1111-1111-111111111111";
  const dealId = "deal-999";
  const stageId = "stage-qualified";

  const mockResolver = {
    resolveChannelsForDeal: vi.fn(),
  } as unknown as ContactChannelResolver;

  const mockContext = {
    buildContext: vi.fn(),
  } as unknown as AutoMessageContextService;

  const mockGenerator = {
    generate: vi.fn(),
  } as unknown as AutoMessageGeneratorService;

  const service = new StageRulesService(mockResolver, mockContext, mockGenerator);

  beforeEach(() => {
    vi.restoreAllMocks();
    clearOutboundSenders();
    vi.mocked(mockResolver.resolveChannelsForDeal).mockReset();
    vi.mocked(mockContext.buildContext).mockReset();
    vi.mocked(mockGenerator.generate).mockReset();
  });

  it("не инициирует отправку, если для этапа нет активных правил", async () => {
    vi.spyOn(dbClient, "query").mockResolvedValueOnce([]);

    const result = await service.fireStageRules({ tenantId, dealId, stageId });
    expect(result.fired).toBe(0);
    expect(result.rules).toEqual([]);
  });

  it("ставит доставку в durable-очередь auto-messages с ключом идемпотентности", async () => {
    const mockRule = {
      id: "rule-1",
      tenant_id: tenantId,
      pipeline_id: "pipe-1",
      stage_id: stageId,
      channel_account_id: "acc-1",
      channel: "telegram",
      name: "Квалификация пройдена",
      delay_seconds: 0,
      template_text: "Здравствуйте, {{name}}!",
      media_url: null,
      media_type: null,
      is_active: true,
      trigger_type: "stage_change",
      channel_mode: "selected",
      target_channels: ["telegram"],
      generation_mode: "template",
      created_at: new Date(),
      updated_at: new Date(),
    };

    vi.mocked(mockResolver.resolveChannelsForDeal).mockResolvedValueOnce({
      contactBlocked: false,
      targets: [
        {
          channel: "telegram",
          channelAccountId: "acc-1",
          recipient: "987654321",
          accountLabel: "Основной",
          available: true,
        },
      ],
    });

    vi.spyOn(dbClient, "query").mockImplementation(async (sql: string) => {
      if (sql.includes("mailing_stage_rules")) return [mockRule] as unknown as never;
      return [] as unknown as never;
    });

    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deals")) {
        return { contact_id: "contact-1" } as unknown as never;
      }
      if (sql.includes("INSERT INTO auto_message_deliveries")) {
        return { id: "delivery-1" } as unknown as never;
      }
      return null as unknown as never;
    });

    const enqueueSpy = vi.spyOn(queueManager, "enqueue").mockResolvedValueOnce({
      id: "job-1",
      queue: "auto-messages",
      tenantId,
      name: "deliver-auto-message",
      data: { tenantId, deliveryId: "delivery-1" },
      attempts: 0,
      maxAttempts: 5,
      backoffMs: 1000,
      createdAt: new Date().toISOString(),
    });

    const result = await service.fireStageRules({ tenantId, dealId, stageId });
    expect(result.fired).toBe(1);
    expect(result.rules).toEqual(["Квалификация пройдена"]);
    expect(enqueueSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        queue: "auto-messages",
        tenantId,
        data: { tenantId, deliveryId: "delivery-1" },
      }),
    );
  });

  it("не ставит повторную задачу при конфликте ключа идемпотентности (дубль этапа)", async () => {
    const mockRule = {
      id: "rule-1",
      tenant_id: tenantId,
      pipeline_id: "pipe-1",
      stage_id: stageId,
      channel_account_id: "acc-1",
      channel: "telegram",
      name: "Быстрый ответ",
      delay_seconds: 0,
      template_text: "Привет!",
      media_url: null,
      media_type: null,
      is_active: true,
      trigger_type: "stage_change",
      channel_mode: "selected",
      target_channels: ["telegram"],
      created_at: new Date(),
      updated_at: new Date(),
    };

    vi.mocked(mockResolver.resolveChannelsForDeal).mockResolvedValueOnce({
      contactBlocked: false,
      targets: [
        {
          channel: "telegram",
          channelAccountId: "acc-1",
          recipient: "987654321",
          accountLabel: "Основной",
          available: true,
        },
      ],
    });

    vi.spyOn(dbClient, "query").mockResolvedValueOnce([mockRule] as unknown as never);
    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deals")) return { contact_id: "contact-1" } as unknown as never;
      // ON CONFLICT DO NOTHING вернул 0 строк
      if (sql.includes("INSERT INTO auto_message_deliveries")) return null as unknown as never;
      return null as unknown as never;
    });

    const enqueueSpy = vi.spyOn(queueManager, "enqueue");
    const result = await service.fireStageRules({ tenantId, dealId, stageId });
    expect(result.fired).toBe(0);
    expect(enqueueSpy).not.toHaveBeenCalled();
  });

  it("доставляет сообщение в зарегистрированный транспорт и не трогает ai_paused_until", async () => {
    const sentMessages: unknown[] = [];
    registerOutboundSender("telegram", async (msg) => {
      sentMessages.push(msg);
      return { ok: true, externalMessageId: "tg-42" };
    });

    const mockDelivery = {
      id: "delivery-1",
      tenant_id: tenantId,
      rule_id: "rule-1",
      deal_id: dealId,
      contact_id: "contact-1",
      trigger_type: "stage_change",
      idempotency_key: "stage:rule-1:deal-999:telegram",
      channel: "telegram",
      channel_account_id: "acc-1",
      recipient: "987654321",
      deal_message_id: null,
      generated_text: "",
      generation_source: "template",
      ai_model: null,
      status: "processing",
      skip_reason: null,
      error_message: null,
      scheduled_for: new Date(),
      sent_at: null,
      created_at: new Date(),
    };

    const mockRule = {
      id: "rule-1",
      tenant_id: tenantId,
      pipeline_id: "pipe-1",
      stage_id: stageId,
      channel_account_id: "acc-1",
      channel: "telegram",
      name: "Быстрый ответ",
      delay_seconds: 0,
      template_text: "Привет, {{name}}!",
      media_url: null,
      media_type: null,
      is_active: true,
      trigger_type: "stage_change",
      generation_mode: "template",
      context_depth: "last_deal_with_items",
      language_mode: "auto",
      channel_mode: "selected",
      target_channels: ["telegram"],
      created_at: new Date(),
      updated_at: new Date(),
    };

    vi.mocked(mockContext.buildContext).mockResolvedValueOnce({
      tenantName: "Test Co",
      agentId: null,
      companyName: "Test Co",
      companyProfileSummary: null,
      consultantName: null,
      contact: {
        id: "contact-1",
        displayName: "Иван Иванов",
        companyName: null,
        city: null,
        isPersonal: false,
        suppressDealCreation: false,
      },
      deal: {
        id: dealId,
        title: "Заявка",
        description: "",
        budget: 1000,
        currency: "RUB",
        stageName: "Квалификация",
        isWon: false,
        isLost: false,
        createdAt: new Date().toISOString(),
        closedAt: null,
        customFields: {},
      },
      notes: [],
      recentMessages: [],
      items: [],
      repairs: [],
      pastDeals: [],
      totalContactDealsCount: 1,
      wonContactDealsCount: 0,
      depth: "last_deal_with_items",
    });

    vi.mocked(mockGenerator.generate).mockResolvedValueOnce({
      text: "Привет, Иван Иванов!",
      source: "template",
      model: null,
      detectedLang: "ru",
      tokensIn: 0,
      tokensOut: 0,
    });

    const executedSql: string[] = [];
    vi.spyOn(dbClient, "query").mockImplementation(async (sql: string) => {
      executedSql.push(sql);
      return [] as unknown as never;
    });

    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      executedSql.push(sql);
      if (sql.includes("UPDATE auto_message_deliveries") && sql.includes("status = 'processing'")) {
        return mockDelivery as unknown as never;
      }
      if (sql.includes("FROM mailing_stage_rules")) {
        return mockRule as unknown as never;
      }
      if (sql.includes("FROM deals d")) {
        return {
          id: dealId,
          stage_id: stageId,
          contact_id: "contact-1",
          closed_at: null,
          is_personal: false,
          suppress_deal_creation: false,
        } as unknown as never;
      }
      if (sql.includes("FROM auto_message_deliveries") && sql.includes("generated_text <> ''")) {
        return null as unknown as never;
      }
      if (sql.includes("INSERT INTO deal_messages")) {
        return { id: "msg-123" } as unknown as never;
      }
      return null as unknown as never;
    });

    const res = await service.processDeliveryJob({ tenantId, deliveryId: "delivery-1" });
    expect(res.status).toBe("sent");
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toMatchObject({
      tenantId,
      channelAccountId: "acc-1",
      recipient: "987654321",
      text: "Привет, Иван Иванов!",
    });
    // Проверяем, что автосообщение не ставит AI-автопилот на паузу
    expect(executedSql.some((s) => s.includes("ai_paused_until"))).toBe(false);
  });
});
