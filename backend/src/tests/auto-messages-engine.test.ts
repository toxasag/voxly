import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  isPlaceholderContactName,
  sanitizeCustomFields,
  type AutoMessageContextDTO,
} from "../modules/crm/deals/auto-message-context.service.js";
import { AutoMessageGeneratorService } from "../modules/crm/deals/auto-message-generator.service.js";
import {
  StageRulesService,
  adjustForQuietHours,
} from "../modules/crm/deals/stage-rules.service.js";
import { ContactChannelResolver } from "../modules/crm/deals/contact-channel-resolver.js";
import { scanAndEnqueueRetentionMessages } from "../modules/crm/deals/auto-messages-retention.service.js";
import * as dbClient from "../db/client.js";
import * as aiUsageQueue from "../modules/ai/ai-usage-queue.js";
import type { ChatProvider } from "../services/chat.service.js";
import {
  clearOutboundSenders,
  registerOutboundSender,
} from "../modules/channels/outbound-registry.js";
import { queueManager } from "../infrastructure/queue.js";

function makeBaseContext(overrides?: Partial<AutoMessageContextDTO>): AutoMessageContextDTO {
  return {
    tenantName: "RemToua",
    agentId: "agent-1",
    companyName: "RemToua",
    companyProfileSummary: "Сервисный центр по ремонту монтажных пистолетов Toua.",
    consultantName: "Алексей",
    contact: {
      id: "contact-1",
      displayName: "Дмитрий",
      companyName: null,
      city: "Москва",
      isPersonal: false,
      suppressDealCreation: false,
    },
    deal: {
      id: "deal-1",
      title: "Ремонт: Toua GSN40e",
      description: "Замена ствола и чистка",
      budget: 6200,
      currency: "RUB",
      stageName: "Успешно реализовано",
      isWon: true,
      isLost: false,
      createdAt: "2026-11-20T10:00:00.000Z",
      closedAt: "2026-11-25T12:00:00.000Z",
      customFields: {},
    },
    notes: [],
    recentMessages: [
      {
        direction: "inbound",
        sender: "Клиент",
        content: "Добрый день, когда будет готов пистолет?",
        createdAt: "2026-11-24T10:00:00.000Z",
      },
    ],
    items: [],
    repairs: [
      {
        ticketNumber: "№0078",
        equipment: "Пистолет монтажный Toua GSN40e",
        defect: "Заклинил боёк",
        status: "issued",
        warrantyDays: 30,
        finalCost: 6200,
        works: ["Очистка и смазка деталей"],
        parts: ["GSN40E Ствол"],
      },
    ],
    pastDeals: [],
    totalContactDealsCount: 1,
    wonContactDealsCount: 1,
    depth: "last_deal_with_items",
    ...overrides,
  };
}

describe("AutoMessageContext helpers", () => {
  it("фильтрует технические плейсхолдеры имён контактов", () => {
    expect(isPlaceholderContactName("Посетитель сайта (3392)")).toBe(true);
    expect(isPlaceholderContactName("Клиент")).toBe(true);
    expect(isPlaceholderContactName("Visitor 1234")).toBe(true);
    expect(isPlaceholderContactName("79991112233")).toBe(true);
    expect(isPlaceholderContactName("Алексей Смирнов")).toBe(false);
    expect(isPlaceholderContactName("John")).toBe(false);
  });

  it("вырезает технический веб-трекинг из deals.custom_fields", () => {
    const cleaned = sanitizeCustomFields({
      device_info: "Mozilla/5.0",
      device_fingerprint: "abc123",
      ym_uid: "123456",
      ga_id: "GA1.2.3",
      click_ids: { yclid: "1" },
      COOKIES: "sid=1",
      ai_paused_reason: "manual_takeover",
      page_url: "https://example.com/?utm_source=yandex",
      business_connection_id: "bc-1",
      serial_number: "SN-500",
      comment_short: "Срочный заказ",
    });

    expect(cleaned).toEqual({
      serial_number: "SN-500",
      comment_short: "Срочный заказ",
    });
  });
});

describe("adjustForQuietHours", () => {
  it("сдвигает ночное время за пределы тихих часов", () => {
    // 23:30 Europe/Moscow (20:30 UTC) при quiet 21..9 должно сдвинуться на 09:00 MSK (06:00 UTC)
    const nightUtc = new Date("2026-12-24T20:30:00.000Z");
    const adjusted = adjustForQuietHours(nightUtc, 21, 9, "Europe/Moscow", 0);
    expect(adjusted.getTime()).toBeGreaterThan(nightUtc.getTime());
    expect(adjusted.toISOString()).toBe("2026-12-25T06:00:00.000Z");
  });

  it("не сдвигает дневное время", () => {
    // 14:00 MSK (11:00 UTC)
    const dayUtc = new Date("2026-12-24T11:00:00.000Z");
    const adjusted = adjustForQuietHours(dayUtc, 21, 9, "Europe/Moscow", 0);
    expect(adjusted.toISOString()).toBe(dayUtc.toISOString());
  });
});

describe("AutoMessageGeneratorService", () => {
  const tenantId = "11111111-1111-1111-1111-111111111111";

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("гарантированно добавляет externalLinkUrl, если LLM забыла её вставить", async () => {
    const fakeChat: ChatProvider = {
      isConfigured: true,
      complete: vi.fn().mockResolvedValue({
        content: "Дмитрий, спасибо за ремонт Toua GSN40e! Будем рады вашему отзыву.",
        tokensIn: 120,
        tokensOut: 30,
        model: "qwen-plus",
        latencyMs: 320,
      }),
    };

    vi.spyOn(dbClient, "queryOne").mockResolvedValueOnce({
      balance: "50000",
    } as unknown as never);
    const chargeSpy = vi.spyOn(aiUsageQueue, "chargeAiUsage").mockResolvedValueOnce({
      chargedKopecks: 10,
      providerCostKopecks: 5,
      duplicate: false,
    });

    const generator = new AutoMessageGeneratorService(fakeChat);
    const link = "https://yandex.ru/maps/org/remtoua/123456";
    const result = await generator.generate({
      tenantId,
      rule: {
        id: "rule-ai-1",
        name: "Отзыв Яндекс",
        triggerType: "stage_change",
        generationMode: "ai",
        templateText: "",
        aiPromptFormat: "Попроси оставить отзыв после ремонта.",
        externalLinkUrl: link,
        externalLinkLabel: "Оставить отзыв",
        languageMode: "auto",
      },
      context: makeBaseContext(),
      channelType: "max",
      dryRun: false,
    });

    expect(result.source).toBe("ai");
    expect(result.text).toContain(link);
    expect(result.detectedLang).toBe("ru");
    expect(chargeSpy).toHaveBeenCalledTimes(1);
  });

  it("определяет английский язык по переписке клиента (mpro / vertexsiam)", async () => {
    const completeMock = vi.fn().mockResolvedValue({
      content: "Hello! Thank you for choosing us. How did everything go?",
      tokensIn: 100,
      tokensOut: 20,
      model: "qwen-plus",
      latencyMs: 250,
    });
    const fakeChat: ChatProvider = {
      isConfigured: true,
      complete: completeMock,
    };

    const generator = new AutoMessageGeneratorService(fakeChat);
    const result = await generator.generate({
      tenantId,
      rule: {
        id: "rule-en",
        name: "EN Follow-up",
        triggerType: "retention_inactive",
        generationMode: "ai",
        templateText: "",
        aiPromptFormat: "Follow up after deal completion",
        externalLinkUrl: null,
        externalLinkLabel: null,
        languageMode: "auto",
      },
      context: makeBaseContext({
        recentMessages: [
          {
            direction: "inbound",
            sender: "Клиент",
            content: "Hello, how much does the pool service cost in Phuket?",
            createdAt: "2026-11-24T10:00:00.000Z",
          },
        ],
      }),
      channelType: "whatsapp",
      dryRun: true,
    });

    expect(result.detectedLang).toBe("en");
    const passedMessages = completeMock.mock.calls[0]?.[0]?.messages;
    expect(passedMessages[0].content).toContain("English");
  });

  it("переключается на запасной шаблон при нулевом AI-балансе", async () => {
    const fakeChat: ChatProvider = {
      isConfigured: true,
      complete: vi.fn(),
    };

    vi.spyOn(dbClient, "queryOne").mockResolvedValueOnce({
      balance: "0",
    } as unknown as never);

    const generator = new AutoMessageGeneratorService(fakeChat);
    const result = await generator.generate({
      tenantId,
      rule: {
        id: "rule-fallback",
        name: "Отзыв",
        triggerType: "stage_change",
        generationMode: "ai",
        templateText: "Здравствуйте, {{name}}! Оставьте отзыв: {{link}}",
        aiPromptFormat: "Запроси отзыв",
        externalLinkUrl: "https://yandex.ru/maps/test",
        externalLinkLabel: null,
        languageMode: "auto",
      },
      context: makeBaseContext(),
      channelType: "telegram",
      dryRun: false,
    });

    expect(result.source).toBe("ai_fallback_template");
    expect(result.text).toBe("Здравствуйте, Дмитрий! Оставьте отзыв: https://yandex.ru/maps/test");
    expect(fakeChat.complete).not.toHaveBeenCalled();
  });
});

describe("StageRulesService cancellation & reuse", () => {
  const tenantId = "11111111-1111-1111-1111-111111111111";

  beforeEach(() => {
    vi.restoreAllMocks();
    clearOutboundSenders();
  });

  it("отменяет отложенное stage_change сообщение, если сделка уже ушла с этапа", async () => {
    const service = new StageRulesService();
    vi.spyOn(dbClient, "query").mockResolvedValueOnce([] as unknown as never);
    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("status = 'processing'")) {
        return {
          id: "del-1",
          tenant_id: tenantId,
          rule_id: "rule-1",
          deal_id: "deal-1",
          contact_id: "c-1",
          trigger_type: "stage_change",
          idempotency_key: "stage:rule-1:deal-1:telegram",
          channel: "telegram",
          channel_account_id: "acc-1",
          recipient: "123",
          status: "processing",
        } as unknown as never;
      }
      if (sql.includes("FROM mailing_stage_rules")) {
        return {
          id: "rule-1",
          tenant_id: tenantId,
          stage_id: "stage-won",
          delay_seconds: 600,
          is_active: true,
          channel: "telegram",
          name: "Delay rule",
          template_text: "Hi",
          created_at: new Date(),
          updated_at: new Date(),
        } as unknown as never;
      }
      if (sql.includes("FROM deals d")) {
        return {
          id: "deal-1",
          stage_id: "stage-work", // ушла со stage-won
          contact_id: "c-1",
          closed_at: null,
          is_personal: false,
          suppress_deal_creation: false,
        } as unknown as never;
      }
      return null as unknown as never;
    });

    const res = await service.processDeliveryJob({ tenantId, deliveryId: "del-1" });
    expect(res).toEqual({ status: "cancelled", reason: "stage_changed_before_send" });
  });

  it("переиспользует текст соседней доставки той же пары (rule+deal) для второго канала", async () => {
    const sent: string[] = [];
    registerOutboundSender("whatsapp", async (msg) => {
      sent.push(msg.text);
      return { ok: true };
    });

    const service = new StageRulesService();
    vi.spyOn(dbClient, "query").mockResolvedValue([] as unknown as never);
    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("status = 'processing'")) {
        return {
          id: "del-wa",
          tenant_id: tenantId,
          rule_id: "rule-1",
          deal_id: "deal-1",
          contact_id: "c-1",
          trigger_type: "retention_inactive",
          idempotency_key: "retention:rule-1:deal-1:whatsapp:1",
          channel: "whatsapp",
          channel_account_id: "acc-wa",
          recipient: "+79991112233",
          status: "processing",
        } as unknown as never;
      }
      if (sql.includes("FROM mailing_stage_rules")) {
        return {
          id: "rule-1",
          tenant_id: tenantId,
          stage_id: null,
          delay_seconds: 0,
          is_active: true,
          channel: "max",
          name: "Retention AI",
          generation_mode: "ai",
          trigger_type: "retention_inactive",
          template_text: "",
          created_at: new Date(),
          updated_at: new Date(),
        } as unknown as never;
      }
      if (sql.includes("FROM deals d") && !sql.includes("d2")) {
        return {
          id: "deal-1",
          stage_id: "stage-won",
          contact_id: "c-1",
          closed_at: "2026-11-01T10:00:00.000Z",
          is_personal: false,
          suppress_deal_creation: false,
        } as unknown as never;
      }
      if (sql.includes("FROM deals d2")) {
        return null as unknown as never;
      }
      if (sql.includes("generated_text <> ''")) {
        return {
          generated_text: "Здравствуйте! С момента прошлого ремонта прошёл месяц.",
          generation_source: "ai",
          ai_model: "qwen-plus",
        } as unknown as never;
      }
      if (sql.includes("INSERT INTO deal_messages")) {
        return { id: "msg-wa" } as unknown as never;
      }
      return null as unknown as never;
    });

    const res = await service.processDeliveryJob({ tenantId, deliveryId: "del-wa" });
    expect(res.status).toBe("sent");
    expect(sent).toEqual(["Здравствуйте! С момента прошлого ремонта прошёл месяц."]);
  });

  it("сканер retention корректно ставит кандидатов в очередь", async () => {
    const service = new StageRulesService();
    vi.spyOn(dbClient, "runWithPlatformScope").mockImplementation((fn) => fn());
    vi.spyOn(dbClient, "runWithTenantContext").mockImplementation((_t, fn) => fn());
    vi.spyOn(dbClient, "query").mockImplementation(async (sql: string) => {
      if (sql.includes("FROM mailing_stage_rules")) {
        return [{ id: "rule-ret-1", tenant_id: tenantId }] as unknown as never;
      }
      if (sql.includes("WITH latest_closed")) {
        return [
          { deal_id: "deal-old-1", contact_id: "c-1", days_since_close: 30 },
        ] as unknown as never;
      }
      return [] as unknown as never;
    });
    vi.spyOn(service, "getById").mockResolvedValueOnce({
      id: "rule-ret-1",
      tenantId,
      pipelineId: null,
      stageId: null,
      channelAccountId: null,
      channel: "max",
      name: "Возврат 30 дн",
      delaySeconds: 0,
      templateText: "Возвращайтесь!",
      mediaUrl: null,
      mediaType: null,
      isActive: true,
      triggerType: "retention_inactive",
      retentionDays: 28,
      retentionStageFilter: "won",
      retentionCooldownDays: null,
      generationMode: "template",
      aiPromptFormat: "",
      externalLinkUrl: null,
      externalLinkLabel: null,
      contextDepth: "last_deal_with_items",
      languageMode: "auto",
      channelMode: "all_connected",
      targetChannels: ["max"],
      channelAccountOverrides: {},
      quietHoursStart: 21,
      quietHoursEnd: 9,
      timezone: "Europe/Moscow",
      sentCount: 0,
      failedCount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const enqueueRetSpy = vi
      .spyOn(service, "enqueueRetentionDelivery")
      .mockResolvedValueOnce(2);

    const report = await scanAndEnqueueRetentionMessages(service);
    expect(report).toEqual({ rulesChecked: 1, deliveriesQueued: 2 });
    expect(enqueueRetSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId,
        dealId: "deal-old-1",
        contactId: "c-1",
        cycle: 1,
      }),
    );
  });

  it("блокирует контакт с auto_messages_opt_out в ContactChannelResolver", async () => {
    const resolver = new ContactChannelResolver();
    vi.spyOn(dbClient, "query").mockResolvedValueOnce([
      {
        contact_id: "c-optout",
        telegram_chat_id: "123456",
        telegram_username: "user_optout",
        whatsapp: null,
        phone: "+79991112233",
        additional_phones: [],
        socials: [],
        custom_fields: {},
        is_personal: false,
        suppress_deal_creation: false,
        auto_messages_opt_out: true,
      },
    ] as unknown as never);

    const res = await resolver.resolveChannelsForDeal({
      tenantId,
      dealId: "deal-1",
      channelMode: "all_connected",
      targetChannels: ["telegram"],
    });

    expect(res).toEqual({
      contactBlocked: true,
      blockReason: "contact_auto_messages_opt_out",
      targets: [],
    });
  });

  it("пропускает доставку в processDeliveryJob, если у контакта стоит auto_messages_opt_out", async () => {
    const service = new StageRulesService();
    vi.spyOn(dbClient, "query").mockResolvedValueOnce([] as unknown as never);
    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("status = 'processing'")) {
        return {
          id: "del-optout",
          tenant_id: tenantId,
          rule_id: "rule-1",
          deal_id: "deal-1",
          contact_id: "c-optout",
          trigger_type: "stage_change",
          idempotency_key: "stage:rule-1:deal-1:telegram",
          channel: "telegram",
          channel_account_id: "acc-1",
          recipient: "123456",
          status: "processing",
        } as unknown as never;
      }
      if (sql.includes("FROM mailing_stage_rules")) {
        return {
          id: "rule-1",
          tenant_id: tenantId,
          stage_id: "stage-won",
          delay_seconds: 0,
          is_active: true,
          channel: "telegram",
          name: "Review",
          template_text: "Hi",
          created_at: new Date(),
          updated_at: new Date(),
        } as unknown as never;
      }
      if (sql.includes("FROM deals d")) {
        return {
          id: "deal-1",
          stage_id: "stage-won",
          contact_id: "c-optout",
          closed_at: null,
          is_personal: false,
          suppress_deal_creation: false,
          auto_messages_opt_out: true,
        } as unknown as never;
      }
      return null as unknown as never;
    });

    const res = await service.processDeliveryJob({ tenantId, deliveryId: "del-optout" });
    expect(res).toEqual({ status: "skipped", reason: "contact_auto_messages_opt_out" });
  });

  it("setContactOptOut обновляет флаг на контакте и отменяет scheduled доставки", async () => {
    const service = new StageRulesService();
    vi.spyOn(dbClient, "queryOne").mockResolvedValueOnce({
      id: "c-1",
      auto_messages_opt_out: true,
    } as unknown as never);
    const querySpy = vi
      .spyOn(dbClient, "query")
      .mockResolvedValueOnce([{ id: "del-1" }, { id: "del-2" }] as unknown as never);

    const res = await service.setContactOptOut(tenantId, "c-1", true);
    expect(res).toEqual({
      contactId: "c-1",
      optOut: true,
      cancelledDeliveries: 2,
    });
    expect(querySpy).toHaveBeenCalledTimes(1);
  });

  it("listDeliveries возвращает данные контакта, дату закрытия сделки и количество дней", async () => {
    const service = new StageRulesService();
    const closedTenDaysAgo = new Date(Date.now() - 10 * 86_400_000 - 3_600_000).toISOString();

    vi.spyOn(dbClient, "queryOne").mockResolvedValueOnce({ cnt: "1" } as unknown as never);
    vi.spyOn(dbClient, "query").mockResolvedValueOnce([
      {
        id: "del-list-1",
        tenant_id: tenantId,
        rule_id: "rule-1",
        rule_name: "Возврат",
        deal_id: "deal-1",
        deal_title: "Ремонт Toua",
        deal_closed_at: closedTenDaysAgo,
        contact_id: null,
        resolved_contact_id: "c-1",
        first_name: "Андрей",
        last_name: "Пятковский",
        contact_phone: "+79257653726",
        contact_telegram_username: null,
        contact_email: null,
        contact_auto_messages_opt_out: true,
        trigger_type: "retention_inactive",
        idempotency_key: "retention:rule-1:deal-1:max:1",
        channel: "max",
        channel_account_id: "acc-1",
        recipient: "user:1",
        deal_message_id: "msg-1",
        generated_text: "Привет!",
        generation_source: "ai",
        ai_model: "gemini-3.5-flash-lite",
        status: "sent",
        skip_reason: null,
        error_message: null,
        scheduled_for: closedTenDaysAgo,
        sent_at: closedTenDaysAgo,
        created_at: closedTenDaysAgo,
      },
    ] as unknown as never);

    const res = await service.listDeliveries(tenantId);
    expect(res.total).toBe(1);
    expect(res.items[0]).toMatchObject({
      contactId: "c-1",
      contactName: "Андрей Пятковский",
      contactPhone: "+79257653726",
      contactIdentifier: "+79257653726",
      contactOptOut: true,
      dealClosedAt: closedTenDaysAgo,
      daysSinceClosed: 10,
      isFallback: false,
      fallbackFromDeliveryId: null,
      fallbackSentChannels: [],
      fallbackCount: 0,
    });
  });
});

describe("ContactChannelResolver & StageRulesService fallback fan-out", () => {
  const tenantId = "11111111-1111-1111-1111-111111111111";

  beforeEach(() => {
    vi.restoreAllMocks();
    clearOutboundSenders();
  });

  it("resolveAllAvailableChannelsForDeal возвращает оставшиеся каналы без фиктивного webchat", async () => {
    const resolver = new ContactChannelResolver();
    vi.spyOn(dbClient, "query").mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deals d")) {
        return [
          {
            contact_id: "c-1",
            telegram_chat_id: null,
            telegram_username: "alex_tg",
            whatsapp: "+79048018499",
            phone: "+79048018499",
            additional_phones: [],
            socials: [],
            custom_fields: {},
            is_personal: false,
            suppress_deal_creation: false,
            auto_messages_opt_out: false,
          },
        ] as unknown as never;
      }
      if (sql.includes("FROM channel_accounts")) {
        return [
          { id: "acc-wa", channel: "whatsapp", label: "WA", status: "connected", credentials: {} },
          { id: "acc-tg", channel: "telegram", label: "TG", status: "connected", credentials: {} },
          {
            id: "acc-max",
            channel: "max",
            label: "MAX",
            status: "connected",
            credentials: { provider: "native-ts" },
          },
          {
            id: "acc-wc",
            channel: "webchat",
            label: "Web",
            status: "connected",
            credentials: {},
          },
        ] as unknown as never;
      }
      if (sql.includes("FROM deal_messages")) {
        return [] as unknown as never;
      }
      return [] as unknown as never;
    });

    const res = await resolver.resolveAllAvailableChannelsForDeal({
      tenantId,
      dealId: "deal-1",
      excludeChannels: ["max"],
    });

    expect(res.contactBlocked).toBe(false);
    expect(res.targets.map((t) => t.channel)).toEqual(["whatsapp", "telegram"]);
    expect(res.targets.every((t) => t.available)).toBe(true);
    expect(res.targets.some((t) => t.channel === "webchat")).toBe(false);
  });

  it("resolveAllAvailableChannelsForDeal блокирует контакт с auto_messages_opt_out", async () => {
    const resolver = new ContactChannelResolver();
    vi.spyOn(dbClient, "query").mockResolvedValueOnce([
      {
        contact_id: "c-optout",
        telegram_chat_id: "123456",
        telegram_username: "user_optout",
        whatsapp: "+79991112233",
        phone: "+79991112233",
        additional_phones: [],
        socials: [],
        custom_fields: {},
        is_personal: false,
        suppress_deal_creation: false,
        auto_messages_opt_out: true,
      },
    ] as unknown as never);

    const res = await resolver.resolveAllAvailableChannelsForDeal({
      tenantId,
      dealId: "deal-1",
      excludeChannels: ["max"],
    });

    expect(res).toEqual({
      contactBlocked: true,
      blockReason: "contact_auto_messages_opt_out",
      targets: [],
    });
  });

  it("при ошибке первичного MAX запускает fallback в whatsapp и telegram без дублей", async () => {
    registerOutboundSender("max", async () => ({
      ok: false,
      reason: "Контакт не найден в MAX по номеру телефона",
    }));

    const service = new StageRulesService();
    const resolveFallbackSpy = vi
      .spyOn(ContactChannelResolver.prototype, "resolveAllAvailableChannelsForDeal")
      .mockResolvedValueOnce({
        contactBlocked: false,
        targets: [
          {
            channel: "whatsapp",
            channelAccountId: "acc-wa",
            recipient: "+79048018499",
            phone: "+79048018499",
            accountLabel: "WA",
            available: true,
          },
          {
            channel: "telegram",
            channelAccountId: "acc-tg",
            recipient: "alex_tg",
            username: "alex_tg",
            phone: "+79048018499",
            accountLabel: "TG",
            available: true,
          },
        ],
      });

    const enqueueSpy = vi.spyOn(queueManager, "enqueue").mockResolvedValue("job-1" as unknown as never);
    const insertedPayloads: Array<{ sql: string; params: readonly unknown[] }> = [];

    vi.spyOn(dbClient, "query").mockResolvedValue([] as unknown as never);
    vi.spyOn(dbClient, "queryOne").mockImplementation(
      async (sql: string, params?: readonly unknown[]) => {
        if (sql.includes("status = 'processing'")) {
          return {
            id: "del-max",
            tenant_id: tenantId,
            rule_id: "rule-1",
            deal_id: "deal-1",
            contact_id: "c-1",
            trigger_type: "retention_inactive",
            idempotency_key: "retention:rule-1:deal-1:max:1",
            channel: "max",
            channel_account_id: "acc-max",
            recipient: "+79048018499",
            generated_text: "Алексей, как работает пистолет Toua?",
            generation_source: "ai",
            ai_model: "qwen-plus",
            is_fallback: false,
            status: "processing",
          } as unknown as never;
        }
        if (sql.includes("FROM mailing_stage_rules")) {
          return {
            id: "rule-1",
            tenant_id: tenantId,
            stage_id: null,
            delay_seconds: 0,
            is_active: true,
            channel: "max",
            name: "21 день. напоминание",
            trigger_type: "retention_inactive",
            generation_mode: "ai",
            template_text: "",
            created_at: new Date(),
            updated_at: new Date(),
          } as unknown as never;
        }
        if (sql.includes("FROM deals d") && !sql.includes("d2")) {
          return {
            id: "deal-1",
            stage_id: "stage-won",
            contact_id: "c-1",
            closed_at: "2026-11-01T10:00:00.000Z",
            is_personal: false,
            suppress_deal_creation: false,
            auto_messages_opt_out: false,
            telegram_username: "alex_tg",
            contact_phone: "+79048018499",
          } as unknown as never;
        }
        if (sql.includes("FROM deals d2")) {
          return null as unknown as never;
        }
        if (sql.includes("INSERT INTO deal_messages")) {
          return { id: "msg-max" } as unknown as never;
        }
        if (sql.includes("INSERT INTO auto_message_deliveries")) {
          insertedPayloads.push({ sql, params: params ?? [] });
          return { id: `fb-${insertedPayloads.length}` } as unknown as never;
        }
        return null as unknown as never;
      },
    );

    const res = await service.processDeliveryJob({ tenantId, deliveryId: "del-max" });
    expect(res).toEqual({
      status: "failed",
      reason: "Контакт не найден в MAX по номеру телефона",
      fallbackQueued: 2,
    });
    expect(resolveFallbackSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId,
        dealId: "deal-1",
        excludeChannels: ["max"],
      }),
    );
    expect(insertedPayloads).toHaveLength(2);
    expect(insertedPayloads[0]?.params[5]).toBe("retention:rule-1:deal-1:whatsapp:1");
    expect(insertedPayloads[0]?.params[9]).toBe("Алексей, как работает пистолет Toua?");
    expect(insertedPayloads[0]?.params[12]).toBe("del-max");
    expect(insertedPayloads[1]?.params[5]).toBe("retention:rule-1:deal-1:telegram:1");
    expect(enqueueSpy).toHaveBeenCalledTimes(2);
  });

  it("не запускает повторный fallback для уже резервной доставки (защита от рекурсии)", async () => {
    registerOutboundSender("whatsapp", async () => ({
      ok: false,
      reason: "WhatsApp временно недоступен",
    }));

    const service = new StageRulesService();
    const resolveFallbackSpy = vi.spyOn(
      ContactChannelResolver.prototype,
      "resolveAllAvailableChannelsForDeal",
    );
    const enqueueSpy = vi.spyOn(queueManager, "enqueue");

    vi.spyOn(dbClient, "query").mockResolvedValue([] as unknown as never);
    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("status = 'processing'")) {
        return {
          id: "del-fb-wa",
          tenant_id: tenantId,
          rule_id: "rule-1",
          deal_id: "deal-1",
          contact_id: "c-1",
          trigger_type: "retention_inactive",
          idempotency_key: "retention:rule-1:deal-1:whatsapp:1",
          channel: "whatsapp",
          channel_account_id: "acc-wa",
          recipient: "+79048018499",
          generated_text: "Привет!",
          generation_source: "ai",
          ai_model: "qwen-plus",
          is_fallback: true,
          fallback_from_delivery_id: "del-max",
          status: "processing",
        } as unknown as never;
      }
      if (sql.includes("FROM mailing_stage_rules")) {
        return {
          id: "rule-1",
          tenant_id: tenantId,
          stage_id: null,
          delay_seconds: 0,
          is_active: true,
          channel: "max",
          name: "21 день",
          trigger_type: "retention_inactive",
          generation_mode: "ai",
          template_text: "",
          created_at: new Date(),
          updated_at: new Date(),
        } as unknown as never;
      }
      if (sql.includes("FROM deals d") && !sql.includes("d2")) {
        return {
          id: "deal-1",
          stage_id: "stage-won",
          contact_id: "c-1",
          closed_at: "2026-11-01T10:00:00.000Z",
          is_personal: false,
          suppress_deal_creation: false,
          auto_messages_opt_out: false,
        } as unknown as never;
      }
      if (sql.includes("INSERT INTO deal_messages")) {
        return { id: "msg-wa" } as unknown as never;
      }
      return null as unknown as never;
    });

    const res = await service.processDeliveryJob({ tenantId, deliveryId: "del-fb-wa" });
    expect(res).toEqual({
      status: "failed",
      reason: "WhatsApp временно недоступен",
      fallbackQueued: 0,
    });
    expect(resolveFallbackSpy).not.toHaveBeenCalled();
    expect(enqueueSpy).not.toHaveBeenCalled();
  });

  it("исключает уже отправленные каналы того же запуска и уважает opt-out на этапе fallback", async () => {
    registerOutboundSender("max", async () => ({
      ok: false,
      reason: "Контакт не найден в MAX",
    }));

    const service = new StageRulesService();
    const resolveFallbackSpy = vi
      .spyOn(ContactChannelResolver.prototype, "resolveAllAvailableChannelsForDeal")
      .mockResolvedValueOnce({
        contactBlocked: true,
        blockReason: "contact_auto_messages_opt_out",
        targets: [],
      });
    const enqueueSpy = vi.spyOn(queueManager, "enqueue");

    vi.spyOn(dbClient, "query").mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT DISTINCT channel")) {
        return [{ channel: "whatsapp" }] as unknown as never;
      }
      return [] as unknown as never;
    });
    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("status = 'processing'")) {
        return {
          id: "del-max-2",
          tenant_id: tenantId,
          rule_id: "rule-1",
          deal_id: "deal-1",
          contact_id: "c-1",
          trigger_type: "retention_inactive",
          idempotency_key: "retention:rule-1:deal-1:max:1",
          channel: "max",
          channel_account_id: "acc-max",
          recipient: "+79048018499",
          generated_text: "Привет!",
          generation_source: "ai",
          ai_model: "qwen-plus",
          is_fallback: false,
          status: "processing",
        } as unknown as never;
      }
      if (sql.includes("FROM mailing_stage_rules")) {
        return {
          id: "rule-1",
          tenant_id: tenantId,
          stage_id: null,
          delay_seconds: 0,
          is_active: true,
          channel: "max",
          name: "21 день",
          trigger_type: "retention_inactive",
          generation_mode: "ai",
          template_text: "",
          created_at: new Date(),
          updated_at: new Date(),
        } as unknown as never;
      }
      if (sql.includes("FROM deals d") && !sql.includes("d2")) {
        return {
          id: "deal-1",
          stage_id: "stage-won",
          contact_id: "c-1",
          closed_at: "2026-11-01T10:00:00.000Z",
          is_personal: false,
          suppress_deal_creation: false,
          auto_messages_opt_out: false,
        } as unknown as never;
      }
      if (sql.includes("INSERT INTO deal_messages")) {
        return { id: "msg-max-2" } as unknown as never;
      }
      return null as unknown as never;
    });

    const res = await service.processDeliveryJob({ tenantId, deliveryId: "del-max-2" });
    expect(res).toEqual({
      status: "failed",
      reason: "Контакт не найден в MAX",
      fallbackQueued: 0,
    });
    expect(resolveFallbackSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        excludeChannels: expect.arrayContaining(["max", "whatsapp"]),
      }),
    );
    expect(enqueueSpy).not.toHaveBeenCalled();
  });
});
