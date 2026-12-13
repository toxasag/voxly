import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseSiteWebhookPayload } from "../modules/channels/sites/sites.routes.js";
import {
  SitesService,
  buildCleanDealTitle,
  extractIdempotencyKey,
  isSiteWebhookHandshake,
  normalizeLeadStage,
  parseWebhookCookies,
} from "../modules/channels/sites/sites.service.js";
import { resolveLeadSource } from "../modules/integrations/bitrix24/bitrix24.service.js";
import { leadNotificationQueue } from "../modules/crm/leads/lead-notification.queue.js";
import { notificationQueue } from "../modules/notifications/notification.queue.js";
import { conversionDispatcher } from "../modules/analytics/conversion-dispatcher.service.js";
import { chatEventBus } from "../modules/crm/chat/chat-events.js";

const mockQuery = vi.fn();
const mockQueryOne = vi.fn();
const mockTxQuery = vi.fn();
const mockTxQueryOne = vi.fn();
const mockTxQueryOneOrThrow = vi.fn();

vi.mock("../db/client.js", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  queryOne: (...args: unknown[]) => mockQueryOne(...args),
  transaction: async (
    fn: (tx: {
      query: typeof mockTxQuery;
      queryOne: typeof mockTxQueryOne;
      queryOneOrThrow: typeof mockTxQueryOneOrThrow;
    }) => Promise<unknown>,
  ) =>
    fn({
      query: mockTxQuery,
      queryOne: mockTxQueryOne,
      queryOneOrThrow: mockTxQueryOneOrThrow,
    }),
  withTenant: async (
    _tenantId: string,
    fn: (tx: {
      query: typeof mockTxQuery;
      queryOne: typeof mockTxQueryOne;
      queryOneOrThrow: typeof mockTxQueryOneOrThrow;
    }) => Promise<unknown>,
  ) =>
    fn({
      query: mockTxQuery,
      queryOne: mockTxQueryOne,
      queryOneOrThrow: mockTxQueryOneOrThrow,
    }),
  runWithTenantContext: async (_tenantId: string, fn: () => Promise<unknown>) => fn(),
  runWithPlatformScope: async (fn: () => Promise<unknown>) => fn(),
}));

describe("Site webhook payload parsing, handshake & CRM lead pipeline", () => {
  const tenantId = "c0000000-0000-0000-0000-000000000001";
  const siteId = "679444d2-503b-4f50-af6b-c266b0117148";
  const pipelineId = "7932e22d-2999-4047-a690-bc420850205f";
  const newLeadStageId = "868039f4-53b6-4769-abf9-59f18ffe58df";
  const firstContactStageId = "5bdc16e9-197e-4776-a76c-3d076456a0ab";
  const systemUserId = "b0000000-0000-0000-0000-000000000001";
  const token = "45ffe5d80aca3bfd4a59789847d0f5fc5d1b1517793d7ffe";

  const baseSiteRow = {
    id: siteId,
    tenant_id: tenantId,
    name: "serviceru.ru",
    site_url: "serviceru.ru",
    webhook_token: token,
    target_pipeline_id: pipelineId,
    target_stage_id: null,
    field_mapping: {},
    is_active: true,
    leads_count: 1,
    last_lead_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  let service: SitesService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new SitesService();
    vi.spyOn(leadNotificationQueue, "checkAndTriggerNotification").mockResolvedValue(true);
    vi.spyOn(notificationQueue, "dispatchLeadCreated").mockResolvedValue();
    vi.spyOn(conversionDispatcher, "handleDealCreated").mockResolvedValue();
  });

  it("parseSiteWebhookPayload handles text/plain BOM JSON, Buffer, urlencoded and query params", () => {
    const textPlainJson = '\uFEFF  {"Phone":"+79855014040","lead_stage":"submitted"}  ';
    expect(parseSiteWebhookPayload(textPlainJson)).toEqual({
      Phone: "+79855014040",
      lead_stage: "submitted",
    });

    const buf = Buffer.from('{"Name":"Антон","test":"1"}', "utf8");
    expect(parseSiteWebhookPayload(buf)).toEqual({
      Name: "Антон",
      test: "1",
    });

    expect(parseSiteWebhookPayload("Phone=%2B79855014040&formname=Tilda")).toEqual({
      Phone: "+79855014040",
      formname: "Tilda",
    });

    expect(parseSiteWebhookPayload({ Phone: "+79855014040" }, { utm_source: "yandex", Phone: "ignored" })).toEqual({
      Phone: "+79855014040",
      utm_source: "yandex",
    });
  });

  it("isSiteWebhookHandshake detects Tilda verification ping but never swallows real leads", () => {
    expect(isSiteWebhookHandshake({ test: "test" })).toBe(true);
    expect(isSiteWebhookHandshake({ test: "1", formid: "form123" })).toBe(true);
    expect(isSiteWebhookHandshake({ test: "1", Phone: "+79855014040", Name: "Антон" })).toBe(false);
    expect(isSiteWebhookHandshake({ test: true, lead_stage: "submitted", Email: "a@b.ru" })).toBe(false);
  });

  it("helper normalization functions clean abandoned suffixes and extract idempotency keys", () => {
    expect(normalizeLeadStage({ lead_stage: "ABANDONED" })).toBe("abandoned");
    expect(normalizeLeadStage({ leadStage: "submitted" })).toBe("submitted");
    expect(extractIdempotencyKey({ idempotency_key: "vx-sess-123" })).toBe("vx-sess-123");
    expect(extractIdempotencyKey({ lead_session_id: "vx-sess-456" })).toBe("vx-sess-456");
    expect(buildCleanDealTitle("serviceru.ru", "Лендинг AI-виджет (незавершённая заявка)", "submitted")).toBe(
      "Заявка с сайта (serviceru.ru): Лендинг AI-виджет",
    );
  });

  it("escalates anonymous webchat deal from Первый контакт when form webhook arrives with ym_client_id", async () => {
    const contactId = "contact-webchat-1";
    const dealId = "deal-webchat-1";

    mockQueryOne.mockResolvedValueOnce(baseSiteRow);

    mockTxQueryOne
      // fallbackUser
      .mockResolvedValueOnce({ id: systemUserId })
      // duplicate by phone -> null
      .mockResolvedValueOnce(null)
      // webMatch by ym_client_id / webchat_visitor_id -> finds anonymous webchat visitor
      .mockResolvedValueOnce({
        id: contactId,
        tenant_id: tenantId,
        first_name: "Посетитель сайта (7691)",
        last_name: "",
        phone: "",
        email: null,
        custom_fields: { webchat_visitor_id: "ym_1796905493546037691" },
      })
      // pipeline check
      .mockResolvedValueOnce({ id: pipelineId })
      // auto-select stage (Новый лид)
      .mockResolvedValueOnce({ id: newLeadStageId })
      // sessionDeal by idempotency_key -> null
      .mockResolvedValueOnce(null)
      // activeDeal by contactId -> webchat deal in Первый контакт
      .mockResolvedValueOnce({
        id: dealId,
        tenant_id: tenantId,
        pipeline_id: pipelineId,
        stage_id: firstContactStageId,
        stage_name: "Первый контакт",
        is_won: false,
        is_lost: false,
        contact_id: contactId,
        title: "Заявка от Посетитель сайта (7691) (Онлайн-чат)",
        description: "привет, сколько стоит?",
        budget: "0",
        currency: "RUB",
        custom_fields: {},
        closed_at: null,
      })
      // MIN(position) on Новый лид
      .mockResolvedValueOnce({ position: 0 })
      // INSERT INTO deal_messages RETURNING id, created_at
      .mockResolvedValueOnce({ id: "msg-1", created_at: "2026-12-10T13:20:00.000Z" });

    mockTxQuery.mockResolvedValue([]);

    const emittedEvents: string[] = [];
    const unsubscribe = chatEventBus.subscribeDeal(tenantId, dealId, (evt) => {
      emittedEvents.push(evt.type);
    });

    const result = await service.processWebhook(token, {
      Name: "Антон",
      Phone: "+79855014040",
      formname: "Лендинг AI-виджет",
      ym_client_id: "1796905493546037691",
      lead_stage: "submitted",
      idempotency_key: "vx-sess-webchat-upgrade",
    });

    unsubscribe();

    expect(result).toEqual({
      status: "ok",
      deal_id: dealId,
      contact_id: contactId,
    });

    // Проверяем, что сделка переведена из Первого контакта в Новый лид и записана история этапа
    const stageHistoryInsert = mockTxQuery.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("INSERT INTO deal_stage_history"),
    );
    expect(stageHistoryInsert).toBeDefined();
    expect(stageHistoryInsert?.[1]).toEqual([tenantId, dealId, firstContactStageId, newLeadStageId]);

    // Запрос поиска activeDeal обязательно проверяет closed_at IS NULL
    const activeDealQuery = mockTxQueryOne.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("FROM deals d") && call[0].includes("d.contact_id = $2"),
    );
    expect(activeDealQuery?.[0]).toContain("d.closed_at IS NULL");

    expect(emittedEvents).toContain("message_created");
    expect(leadNotificationQueue.checkAndTriggerNotification).toHaveBeenCalledWith(tenantId, dealId);
    expect(notificationQueue.dispatchLeadCreated).toHaveBeenCalledWith({ tenantId, dealId });
  });

  it("creates a new deal when previous webchat deal was closed (closed_at / is_lost)", async () => {
    const contactId = "contact-closed-chat-1";
    const newDealId = "deal-new-after-closed";

    mockQueryOne.mockResolvedValueOnce(baseSiteRow);

    mockTxQueryOne
      // fallbackUser
      .mockResolvedValueOnce({ id: systemUserId })
      // webMatch by ym_client_id -> null or phone lookup -> contact found
      .mockResolvedValueOnce({
        id: contactId,
        tenant_id: tenantId,
        first_name: "Антон",
        last_name: "",
        phone: "+79855014040",
        email: null,
        custom_fields: { webchat_visitor_id: "ym_1796905493546037691" },
      })
      // pipeline check
      .mockResolvedValueOnce({ id: pipelineId })
      // auto-select stage (Новый лид)
      .mockResolvedValueOnce({ id: newLeadStageId })
      // activeDeal by contactId -> null (closed deals excluded by SQL d.closed_at IS NULL AND s.is_won = false AND s.is_lost = false)
      .mockResolvedValueOnce(null)
      // MIN(position)
      .mockResolvedValueOnce({ position: 0 });

    mockTxQueryOneOrThrow.mockResolvedValueOnce({
      id: newDealId,
      tenant_id: tenantId,
      pipeline_id: pipelineId,
      stage_id: newLeadStageId,
      contact_id: contactId,
      title: "Заявка с сайта (serviceru.ru): Лендинг AI-виджет",
      description: "",
      budget: "0",
      currency: "RUB",
      custom_fields: {},
      closed_at: null,
    });

    mockTxQuery.mockResolvedValue([]);

    const result = await service.processWebhook(token, {
      Name: "Антон",
      Phone: "+79855014040",
      formname: "Лендинг AI-виджет",
      ym_client_id: "1796905493546037691",
      lead_stage: "submitted",
    });

    expect(result).toEqual({
      status: "ok",
      deal_id: newDealId,
      contact_id: contactId,
    });

    const activeDealQuery = mockTxQueryOne.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("FROM deals d") && call[0].includes("d.contact_id = $2"),
    );
    expect(activeDealQuery?.[0]).toContain("d.closed_at IS NULL");
    expect(activeDealQuery?.[0]).toContain("s.is_won = false");
    expect(activeDealQuery?.[0]).toContain("s.is_lost = false");
    expect(notificationQueue.dispatchLeadCreated).toHaveBeenCalledWith({ tenantId, dealId: newDealId });
    expect(leadNotificationQueue.checkAndTriggerNotification).toHaveBeenCalledWith(tenantId, newDealId);
  });

  it("upgrades abandoned deal to submitted, resets lead_notified_at, and deduplicates repeat submitted", async () => {
    const contactId = "6c715200-56e9-4a99-9df0-2e25bf3ba001";
    const dealId = "7a476cfb-364f-4f2e-9aa6-08c429b7b085";

    // 1) abandoned -> submitted
    mockQueryOne.mockResolvedValueOnce(baseSiteRow);
    mockTxQueryOne
      .mockResolvedValueOnce({ id: systemUserId })
      .mockResolvedValueOnce({
        id: contactId,
        tenant_id: tenantId,
        first_name: "антон",
        last_name: "",
        phone: "+79855014040",
        email: null,
        custom_fields: {},
      })
      .mockResolvedValueOnce({ id: pipelineId })
      .mockResolvedValueOnce({ id: newLeadStageId })
      // sessionDeal found by idempotency_key
      .mockResolvedValueOnce({
        id: dealId,
        tenant_id: tenantId,
        pipeline_id: pipelineId,
        stage_id: newLeadStageId,
        stage_name: "Новый лид",
        is_won: false,
        is_lost: false,
        contact_id: contactId,
        title: "Заявка с сайта (serviceru.ru): Лендинг AI-виджет (незавершённая заявка)",
        description: "Форма: Лендинг AI-виджет (незавершённая заявка)",
        budget: "0",
        currency: "RUB",
        custom_fields: {
          lead_stage: "abandoned",
          idempotency_key: "vx-sess-33fe092c",
          lead_session_id: "vx-sess-33fe092c",
        },
        closed_at: null,
      })
      .mockResolvedValueOnce({ id: "msg-upgrade", created_at: "2026-12-10T13:16:57.000Z" });

    mockTxQuery.mockResolvedValue([]);

    const upgradeResult = await service.processWebhook(token, {
      Name: "антон",
      Phone: "+79855014040",
      formname: "Лендинг AI-виджет",
      lead_stage: "submitted",
      idempotency_key: "vx-sess-33fe092c",
      lead_session_id: "vx-sess-33fe092c",
    });

    expect(upgradeResult).toEqual({
      status: "ok",
      deal_id: dealId,
      contact_id: contactId,
    });

    const updateDealCall = mockTxQuery.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("UPDATE deals") && call[0].includes("lead_notified_at"),
    );
    expect(updateDealCall).toBeDefined();
    expect(updateDealCall?.[1]?.[0]).toBe(true); // shouldPromoteTitle
    expect(updateDealCall?.[1]?.[1]).toBe("Заявка с сайта (serviceru.ru): Лендинг AI-виджет");
    expect(updateDealCall?.[1]?.[6]).toBe(true); // isAbandonedUpgrade -> reset lead_notified_at

    const leadsCounterCall = mockTxQuery.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("UPDATE site_integrations"),
    );
    expect(leadsCounterCall?.[1]).toEqual([siteId, 0]); // не накручиваем leads_count при апгрейде
    expect(notificationQueue.dispatchLeadCreated).toHaveBeenCalledWith({ tenantId, dealId });

    // 2) Повторный submitted с тем же idempotency_key -> идемпотентный возврат
    vi.clearAllMocks();
    mockQueryOne.mockResolvedValueOnce(baseSiteRow);
    mockTxQueryOne
      .mockResolvedValueOnce({ id: systemUserId })
      .mockResolvedValueOnce({
        id: contactId,
        tenant_id: tenantId,
        first_name: "антон",
        last_name: "",
        phone: "+79855014040",
        email: null,
        custom_fields: {},
      })
      .mockResolvedValueOnce({ id: pipelineId })
      .mockResolvedValueOnce({ id: newLeadStageId })
      .mockResolvedValueOnce({
        id: dealId,
        tenant_id: tenantId,
        pipeline_id: pipelineId,
        stage_id: newLeadStageId,
        stage_name: "Новый лид",
        is_won: false,
        is_lost: false,
        contact_id: contactId,
        title: "Заявка с сайта (serviceru.ru): Лендинг AI-виджет",
        description: "",
        budget: "0",
        currency: "RUB",
        custom_fields: {
          lead_stage: "submitted",
          idempotency_key: "vx-sess-33fe092c",
        },
        closed_at: null,
      });

    const dedupedResult = await service.processWebhook(token, {
      Name: "антон",
      Phone: "+79855014040",
      formname: "Лендинг AI-виджет",
      lead_stage: "submitted",
      idempotency_key: "vx-sess-33fe092c",
    });

    expect(dedupedResult).toEqual({
      status: "ok",
      deal_id: dealId,
      contact_id: contactId,
      deduplicated: true,
    });
    expect(mockTxQuery).not.toHaveBeenCalled();
  });

  it("resolveLeadSource maps site webhooks and web_form contacts to site_widget", () => {
    expect(
      resolveLeadSource({
        sourceMetadata: { channel: "site", site_url: "serviceru.ru" },
        contactChannel: "web_form",
      }),
    ).toBe("site_widget");

    expect(
      resolveLeadSource({
        contactChannel: "web_form",
      }),
    ).toBe("site_widget");
  });

  it("propagates utm, clickIds (yclid/gclid), referrer, yandexuid and requestMeta into custom_fields and source_metadata", async () => {
    const contactId = "contact-attr-1";
    const newDealId = "deal-attr-1";

    mockQueryOne.mockResolvedValueOnce(baseSiteRow);
    mockTxQueryOne
      .mockResolvedValueOnce({ id: systemUserId }) // fallbackUser
      .mockResolvedValueOnce(null) // duplicate by phone
      .mockResolvedValueOnce(null) // webMatch
      .mockResolvedValueOnce({ id: pipelineId }) // pipeline check
      .mockResolvedValueOnce({ id: newLeadStageId }) // stage select
      .mockResolvedValueOnce(null) // activeDeal by contactId
      .mockResolvedValueOnce({ position: 1 }); // MIN(position)

    mockTxQueryOneOrThrow
      .mockResolvedValueOnce({ id: contactId }) // INSERT INTO contacts
      .mockResolvedValueOnce({
        id: newDealId,
        tenant_id: tenantId,
        pipeline_id: pipelineId,
        stage_id: newLeadStageId,
        contact_id: contactId,
        title: "Заявка с сайта (serviceru.ru): Лендинг AI-виджет",
        description: "",
        budget: "0",
        currency: "RUB",
        custom_fields: {},
        closed_at: null,
      });

    mockTxQuery.mockResolvedValue([]);

    await service.processWebhook(
      token,
      {
        Name: "Ирина",
        Phone: "+79109437787",
        formname: "Лендинг AI-виджет",
        utm_source: "yandex_search",
        utm_medium: "aividzhet",
        utm_campaign: "text1",
        utm_content: "image1",
        utm_term: "ai чат",
        yclid: "8620982529033502719",
        gclid: "gclid-test-1",
        yandexuid: "9988776655",
        ym_client_id: "1797086916696848402",
        page_url: "https://serviceru.ru/?utm_source=yandex_search",
        referrer: "https://yandex.ru/",
        lead_stage: "submitted",
      },
      {
        clientIp: "212.35.177.200",
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0",
      },
    );

    const dealInsertCall = mockTxQueryOneOrThrow.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("INSERT INTO deals"),
    );
    expect(dealInsertCall).toBeDefined();
    const customFieldsJson = JSON.parse(String(dealInsertCall?.[1]?.[8]));
    const sourceMetaJson = JSON.parse(String(dealInsertCall?.[1]?.[9]));

    expect(customFieldsJson.utm_tags).toEqual({
      utm_source: "yandex_search",
      utm_medium: "aividzhet",
      utm_campaign: "text1",
      utm_content: "image1",
      utm_term: "ai чат",
    });
    expect(customFieldsJson.click_ids).toEqual({
      yclid: "8620982529033502719",
      gclid: "gclid-test-1",
    });
    expect(customFieldsJson.page_url).toBe("https://serviceru.ru/?utm_source=yandex_search");
    expect(customFieldsJson.referrer).toBe("https://yandex.ru/");
    expect(customFieldsJson.yandexuid).toBe("9988776655");
    expect(customFieldsJson.device_info).toMatchObject({
      ip: "212.35.177.200",
      os: "Windows",
      browser: "Chrome",
      deviceType: "desktop",
    });

    expect(sourceMetaJson.yclid).toBe("8620982529033502719");
    expect(sourceMetaJson.referrer).toBe("https://yandex.ru/");
    expect(sourceMetaJson.utm).toEqual(customFieldsJson.utm_tags);
    expect(sourceMetaJson.clickIds).toEqual(customFieldsJson.click_ids);
  });

  it("extracts utm and yclid from page_url query string when flat fields are omitted", async () => {
    const contactId = "contact-url-attr-1";
    const newDealId = "deal-url-attr-1";

    mockQueryOne.mockResolvedValueOnce(baseSiteRow);
    mockTxQueryOne
      .mockResolvedValueOnce({ id: systemUserId })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: pipelineId })
      .mockResolvedValueOnce({ id: newLeadStageId })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ position: 1 });

    mockTxQueryOneOrThrow
      .mockResolvedValueOnce({ id: contactId })
      .mockResolvedValueOnce({
        id: newDealId,
        tenant_id: tenantId,
        pipeline_id: pipelineId,
        stage_id: newLeadStageId,
        contact_id: contactId,
        title: "Заявка с сайта (serviceru.ru): Лендинг AI-виджет",
        description: "",
        budget: "0",
        currency: "RUB",
        custom_fields: {},
        closed_at: null,
      });

    mockTxQuery.mockResolvedValue([]);

    await service.processWebhook(token, {
      Name: "Олег",
      Phone: "+79100001122",
      formname: "Лендинг AI-виджет",
      page_url: "https://serviceru.ru/?utm_source=yandex&utm_campaign=brand&yclid=555777",
      lead_stage: "submitted",
    });

    const dealInsertCall = mockTxQueryOneOrThrow.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("INSERT INTO deals"),
    );
    const customFieldsJson = JSON.parse(String(dealInsertCall?.[1]?.[8]));
    const sourceMetaJson = JSON.parse(String(dealInsertCall?.[1]?.[9]));

    expect(customFieldsJson.utm_tags).toEqual({
      utm_source: "yandex",
      utm_campaign: "brand",
    });
    expect(customFieldsJson.click_ids).toEqual({
      yclid: "555777",
    });
    expect(sourceMetaJson.utm_source).toBe("yandex");
    expect(sourceMetaJson.utm_campaign).toBe("brand");
    expect(sourceMetaJson.yclid).toBe("555777");
  });

  it("enriches geo, screen and missing utm/clickIds from widget_analytics_events VISIT by ym_<ym_client_id>", async () => {
    const contactId = "contact-visit-enrich-1";
    const newDealId = "deal-visit-enrich-1";

    mockQueryOne.mockResolvedValueOnce(baseSiteRow);
    mockTxQueryOne
      .mockResolvedValueOnce({ id: systemUserId })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: pipelineId })
      .mockResolvedValueOnce({ id: newLeadStageId })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ position: 1 });

    mockTxQueryOneOrThrow
      .mockResolvedValueOnce({ id: contactId })
      .mockResolvedValueOnce({
        id: newDealId,
        tenant_id: tenantId,
        pipeline_id: pipelineId,
        stage_id: newLeadStageId,
        contact_id: contactId,
        title: "Заявка с сайта (serviceru.ru): Лендинг AI-виджет",
        description: "",
        budget: "0",
        currency: "RUB",
        custom_fields: {},
        closed_at: null,
      });

    mockTxQuery.mockImplementation(async (sql: unknown) => {
      if (typeof sql === "string" && sql.includes("FROM widget_analytics_events")) {
        return [
          {
            metadata: {
              geo: { city: "Тула", country: "Россия", ip: "212.35.177.200" },
              screen: "3440x1440x24x1",
              utm: { utm_source: "yandex_search", utm_medium: "aividzhet" },
              clickIds: { yclid: "17695097997426163711" },
            },
          },
        ];
      }
      return [];
    });

    await service.processWebhook(token, {
      Name: "Мария",
      Phone: "+79109437799",
      formname: "Лендинг AI-виджет",
      ym_client_id: "1797059734209822305",
      page_url: "https://serviceru.ru/",
      lead_stage: "submitted",
    });

    const visitLookupCall = mockTxQuery.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("FROM widget_analytics_events"),
    );
    expect(visitLookupCall?.[1]?.[1]).toEqual([
      "ym_1797059734209822305",
      "1797059734209822305",
    ]);

    const dealInsertCall = mockTxQueryOneOrThrow.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("INSERT INTO deals"),
    );
    const customFieldsJson = JSON.parse(String(dealInsertCall?.[1]?.[8]));
    expect(customFieldsJson.geo).toEqual({ city: "Тула", country: "Россия", ip: "212.35.177.200" });
    expect(customFieldsJson.device_info).toEqual({ ip: "212.35.177.200", screen: "3440x1440x24x1" });
    expect(customFieldsJson.utm_tags).toEqual({ utm_source: "yandex_search", utm_medium: "aividzhet" });
    expect(customFieldsJson.click_ids).toEqual({ yclid: "17695097997426163711" });
  });

  it("passes empty strings instead of null for notes, last_name, and phone on Tilda forms without comment", async () => {
    const contactId = "contact-tilda-no-comment";
    const newDealId = "deal-tilda-no-comment";

    mockQueryOne.mockResolvedValueOnce(baseSiteRow);
    mockTxQueryOne
      .mockResolvedValueOnce({ id: systemUserId }) // fallbackUser
      .mockResolvedValueOnce(null) // duplicate by phone
      .mockResolvedValueOnce({ id: pipelineId }) // pipeline check
      .mockResolvedValueOnce({ id: newLeadStageId }) // stage select
      .mockResolvedValueOnce(null) // activeDeal
      .mockResolvedValueOnce({ position: 1 }); // MIN(position)

    mockTxQueryOneOrThrow
      .mockResolvedValueOnce({ id: contactId })
      .mockResolvedValueOnce({
        id: newDealId,
        tenant_id: tenantId,
        pipeline_id: pipelineId,
        stage_id: newLeadStageId,
        contact_id: contactId,
        title: "Заявка с сайта (atlas10pro.site): Заявка",
        description: "",
        budget: "0",
        currency: "RUB",
        custom_fields: {},
        closed_at: null,
      });

    mockTxQuery.mockResolvedValue([]);

    await service.processWebhook(token, {
      Name: "Иван",
      Phone: "+79991112233",
      formname: "Заявка",
    });

    const contactInsertCall = mockTxQueryOneOrThrow.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("INSERT INTO contacts"),
    );
    expect(contactInsertCall).toBeDefined();
    expect(contactInsertCall?.[1]?.[2]).toBe(""); // last_name
    expect(contactInsertCall?.[1]?.[3]).toBe("+79991112233"); // phone
    expect(contactInsertCall?.[1]?.[8]).toBe(""); // notes (NOT NULL)
  });

  it("parseWebhookCookies extracts _ym_uid, _ga, getvoxly_vid_*, getvoxly_utm, getvoxly_clicks, TILDAUTM, _fbp, tmr_lvid", () => {
    const rawCookies =
      "_ym_uid=1788351208559265536; _ga=GA1.2.1993383378.1797173018; " +
      "getvoxly_vid_8cd5269f-1cfd-42a2-bfcb-86b21c86b0c7=ym_1788351208559265536; " +
      "getvoxly_utm=%7B%22utm_source%22%3A%22google%22%2C%22utm_medium%22%3A%22cpc%22%7D; " +
      "getvoxly_clicks=%7B%22gclid%22%3A%22TEST_GCLID_123%22%7D; " +
      "TILDAUTM=utm_source%3Dyandex%7C%7C%7Cutm_campaign%3Dtilda_camp%7C%7C%7Cyclid%3D999888; " +
      "_fbp=fb.1.179717.444555; tmr_lvid=tmr-777; tildauid=a5847d4a";

    const parsed = parseWebhookCookies(rawCookies);
    expect(parsed.ymClientId).toBe("1788351208559265536");
    expect(parsed.gaClientId).toBe("1993383378.1797173018");
    expect(parsed.visitorId).toBe("ym_1788351208559265536");
    expect(parsed.fbId).toBe("fb.1.179717.444555");
    expect(parsed.tmrLvid).toBe("tmr-777");
    expect(parsed.utmTags).toEqual({
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "tilda_camp",
    });
    expect(parsed.clickIds).toEqual({
      gclid: "TEST_GCLID_123",
      yclid: "999888",
    });
  });

  it("enriches Tilda webhook from COOKIES, same-domain Referer, and widget_analytics_events VISIT", async () => {
    const contactId = "contact-tilda-cookies-1";
    const newDealId = "deal-tilda-cookies-1";
    const tildaSiteRow = {
      ...baseSiteRow,
      name: "https://www.atlas10pro.site/",
      site_url: "https://www.atlas10pro.site/",
    };

    mockQueryOne.mockResolvedValueOnce(tildaSiteRow);
    mockTxQueryOne
      .mockResolvedValueOnce({ id: systemUserId }) // fallbackUser
      .mockResolvedValueOnce(null) // duplicate by phone
      .mockResolvedValueOnce(null) // webMatch
      .mockResolvedValueOnce({ id: pipelineId }) // pipeline check
      .mockResolvedValueOnce({ id: newLeadStageId }) // stage select
      .mockResolvedValueOnce(null) // activeDeal
      .mockResolvedValueOnce({ position: 1 }); // MIN(position)

    mockTxQueryOneOrThrow
      .mockResolvedValueOnce({ id: contactId })
      .mockResolvedValueOnce({
        id: newDealId,
        tenant_id: tenantId,
        pipeline_id: pipelineId,
        stage_id: newLeadStageId,
        contact_id: contactId,
        title: "Заявка с сайта (https://www.atlas10pro.site/): form6819773601",
        description: "",
        budget: "0",
        currency: "RUB",
        custom_fields: {},
        closed_at: null,
      });

    mockTxQuery.mockImplementation(async (sql: unknown) => {
      if (typeof sql === "string" && sql.includes("FROM widget_analytics_events")) {
        return [
          {
            metadata: {
              geo: { ip: "109.252.221.252", city: "Москва", country: "Россия", timezone: "Europe/Moscow" },
              screen: "1680x1050x24x2",
              visitCount: 2,
              pageUrl: "https://www.atlas10pro.site/relokant?gclid=VISIT_GCLID&utm_source=google",
              utm: { utm_source: "google", utm_medium: "cpc" },
              clickIds: { gclid: "VISIT_GCLID" },
            },
          },
        ];
      }
      return [];
    });

    await service.processWebhook(
      token,
      {
        Name: "тест",
        Phone: "+7 (988) 989-89-89",
        formid: "form6819773601",
        tranid: "34964009:8881364303",
        COOKIES:
          "_ym_uid=1788351208559265536; _ga=GA1.2.1993383378.1797173018; " +
          "getvoxly_vid_8cd5269f-1cfd-42a2-bfcb-86b21c86b0c7=ym_1788351208559265536; tildauid=a5847d4a",
      },
      {
        clientIp: "87.242.111.251",
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0.0.0",
        referer: "https://www.atlas10pro.site/relokant",
      },
    );

    const dealInsertCall = mockTxQueryOneOrThrow.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("INSERT INTO deals"),
    );
    expect(dealInsertCall).toBeDefined();
    const dealDescription = String(dealInsertCall?.[1]?.[5]);
    const customFieldsJson = JSON.parse(String(dealInsertCall?.[1]?.[8]));
    const sourceMetaJson = JSON.parse(String(dealInsertCall?.[1]?.[9]));

    expect(dealDescription).not.toContain("COOKIES:");
    expect(dealDescription).not.toContain("tranid:");
    expect(dealDescription).toContain("https://www.atlas10pro.site/relokant");

    expect(customFieldsJson.ym_uid).toBe("1788351208559265536");
    expect(customFieldsJson.ga_id).toBe("1993383378.1797173018");
    expect(customFieldsJson.webchat_visitor_id).toBe("ym_1788351208559265536");
    expect(customFieldsJson.page_url).toBe("https://www.atlas10pro.site/relokant");
    expect(customFieldsJson.referrer).toBeUndefined();
    expect(customFieldsJson.visit_count).toBe(2);
    expect(customFieldsJson.geo).toMatchObject({ city: "Москва", ip: "109.252.221.252" });
    expect(customFieldsJson.device_info).toMatchObject({
      ip: "109.252.221.252",
      screen: "1680x1050x24x2",
      timezone: "Europe/Moscow",
      os: "macOS",
      browser: "Chrome",
    });
    expect(customFieldsJson.utm_tags).toEqual({ utm_source: "google", utm_medium: "cpc" });
    expect(customFieldsJson.click_ids).toEqual({ gclid: "VISIT_GCLID" });

    expect(sourceMetaJson.ym_client_id).toBe("1788351208559265536");
    expect(sourceMetaJson.ga_client_id).toBe("1993383378.1797173018");
    expect(sourceMetaJson.page_url).toBe("https://www.atlas10pro.site/relokant");
    expect(sourceMetaJson.referrer).toBeNull();
  });

  it("extracts gclid and gbraid fallback from Google Conversion Linker cookies (_gcl_aw / _gcl_gb) without overriding explicit clickIds", () => {
    const fromLinkerOnly = parseWebhookCookies(
      "_ym_uid=111222333; _gcl_aw=GCL.1734112233.Cj0KCQiA_FROM_GCL_AW; _gcl_gb=GCL.1734112233.0AAAA_FROM_GCL_GB",
    );
    expect(fromLinkerOnly.clickIds).toEqual({
      gclid: "Cj0KCQiA_FROM_GCL_AW",
      gbraid: "0AAAA_FROM_GCL_GB",
    });

    const explicitPriority = parseWebhookCookies(
      "_gcl_aw=GCL.1734112233.OLD_GCL_AW; getvoxly_clicks=%7B%22gclid%22%3A%22EXPLICIT_URL_GCLID%22%7D",
    );
    expect(explicitPriority.clickIds.gclid).toBe("EXPLICIT_URL_GCLID");
  });
});
