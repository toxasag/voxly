import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  CrmEnrichmentService,
  prioritizeMaxLookupAccounts,
  extractWhatsAppLookupInstances,
  formatMessengerAuditLabel,
} from "../modules/crm/enrichment.service.js";

const mockQueryOne = vi.fn();
const mockQuery = vi.fn();
const mockTxQuery = vi.fn();
const mockLookupProfileByPhone = vi.fn();
const mockWaCheckNumberStatus = vi.fn();
const mockWaFetchProfile = vi.fn();

vi.mock("../modules/channels/whatsapp-evolution.service.js", () => ({
  WhatsappEvolutionService: class {
    isConfigured = true;
    checkNumberStatus = (...args: unknown[]) => mockWaCheckNumberStatus(...args);
    fetchProfile = (...args: unknown[]) => mockWaFetchProfile(...args);
  },
}));

vi.mock("../db/client.js", () => ({
  queryOne: (...args: unknown[]) => mockQueryOne(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: async (fn: (tx: { query: typeof mockTxQuery }) => Promise<unknown>) =>
    fn({ query: mockTxQuery }),
  runWithTenantContext: async (_tenantId: string, fn: () => Promise<unknown>) => fn(),
  runWithPlatformScope: async (fn: () => Promise<unknown>) => fn(),
}));

vi.mock("../modules/messaging/messaging-registry.js", () => ({
  messagingRegistry: {
    getMaxTsAdapter: () => ({
      getLiveBotIds: () => new Set<string>(["acc-max-2"]),
      lookupProfileByPhone: (...args: unknown[]) => mockLookupProfileByPhone(...args),
    }),
  },
}));

describe("CrmEnrichmentService (Block 4.2 Cross-Channel Enrichment)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("never invents synthetic links when provider reports exists = false", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: "contact-1",
      first_name: "Иван",
      last_name: "Иванов",
      phone: "+79991234567",
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [],
    });

    const mockTelegram = vi.fn().mockResolvedValue({ exists: false });
    const mockMax = vi.fn().mockResolvedValue({ exists: false });
    const mockWhatsApp = vi.fn().mockResolvedValue({ exists: false });

    const service = new CrmEnrichmentService({
      checkTelegram: mockTelegram,
      checkMax: mockMax,
      checkWhatsApp: mockWhatsApp,
    });

    const res = await service.enrichContact("tenant-1", "contact-1");

    expect(res.ok).toBe(true);
    expect(res.enrichedFields).toHaveLength(0);
    expect(mockTxQuery).not.toHaveBeenCalled();
  });

  it("enriches contact with confirmed Telegram and WhatsApp profiles and updates placeholder name", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: "contact-1",
      first_name: "Клиент",
      last_name: null,
      phone: "+79997654321",
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [],
    });

    const mockTelegram = vi.fn().mockResolvedValue({
      exists: true,
      userId: "12345678",
      username: "alex_dev",
      firstName: "Алексей",
      lastName: "Смирнов",
    });
    const mockMax = vi.fn().mockResolvedValue({
      exists: true,
      link: "https://max.ru/u/alex",
    });
    const mockWhatsApp = vi.fn().mockResolvedValue({
      exists: true,
      jid: "79997654321@s.whatsapp.net",
    });

    const service = new CrmEnrichmentService({
      checkTelegram: mockTelegram,
      checkMax: mockMax,
      checkWhatsApp: mockWhatsApp,
    });

    const res = await service.enrichContact("tenant-1", "contact-1");

    expect(res.ok).toBe(true);
    expect(res.enrichedFields).toContain("telegram_username");
    expect(res.enrichedFields).toContain("telegram_chat_id");
    expect(res.enrichedFields).toContain("socials:telegram");
    expect(res.enrichedFields).toContain("socials:max");
    expect(res.enrichedFields).toContain("whatsapp");
    expect(res.enrichedFields).toContain("socials:whatsapp");
    expect(res.enrichedFields).toContain("name");

    // 1) UPDATE contacts + 2) UPDATE deals (обновление placeholder-заголовка) + 3) UPDATE repair_orders
    expect(mockTxQuery).toHaveBeenCalledTimes(3);
    const updateParams = mockTxQuery.mock.calls[0]?.[1];
    expect(updateParams?.[0]).toBe("Алексей");
    expect(updateParams?.[1]).toBe("Смирнов");
    expect(updateParams?.[2]).toBe("alex_dev");
    expect(updateParams?.[3]).toBe("12345678");
    expect(updateParams?.[4]).toBe("+79997654321");

    const dealUpdateSql = String(mockTxQuery.mock.calls[1]?.[0] ?? "");
    const dealUpdateParams = mockTxQuery.mock.calls[1]?.[1];
    expect(dealUpdateSql).toContain("UPDATE deals");
    expect(dealUpdateParams?.[0]).toBe("Алексей Смирнов");

    const repairUpdateSql = String(mockTxQuery.mock.calls[2]?.[0] ?? "");
    const repairUpdateParams = mockTxQuery.mock.calls[2]?.[1];
    expect(repairUpdateSql).toContain("UPDATE repair_orders");
    expect(repairUpdateParams).toEqual(["tenant-1", "contact-1", "Смирнов Алексей"]);
  });

  it("resolves phone & surname from MAX CONTACT_INFO via max_user_id when phone is empty and privacy hides phone search", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: "contact-max-1",
      first_name: "Михаил",
      last_name: "",
      phone: "",
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [{ kind: "max", value: "196946784" }],
      messenger_id: "196946784",
      custom_fields: { max_user_id: "77056581", max_chat_id: "196946784" },
    });

    const mockCheckMaxByContact = vi.fn().mockResolvedValue({
      exists: true,
      userId: "77056581",
      firstName: "Михаил",
      lastName: "Арабаджи",
      phone: "+79257002262",
    });
    const mockMaxByPhone = vi.fn().mockResolvedValue({ exists: false });
    const mockTelegram = vi.fn().mockResolvedValue({
      exists: true,
      userId: "6415795931",
      username: "Arabadji_Mikhail",
      firstName: "Mikhail",
      lastName: "Arabadji",
    });
    const mockWhatsApp = vi.fn().mockResolvedValue({
      exists: true,
      jid: "79257002262@s.whatsapp.net",
    });

    const service = new CrmEnrichmentService({
      checkMax: mockMaxByPhone,
      checkMaxByContact: mockCheckMaxByContact,
      checkTelegram: mockTelegram,
      checkWhatsApp: mockWhatsApp,
    });

    const res = await service.enrichContact("tenant-1", "contact-max-1");

    expect(res.ok).toBe(true);
    expect(res.phone).toBe("+79257002262");
    expect(res.enrichedFields).toContain("phone");
    expect(res.enrichedFields).toContain("name");
    expect(res.enrichedFields).toContain("telegram_username");
    expect(res.enrichedFields).toContain("telegram_chat_id");
    expect(res.enrichedFields).toContain("whatsapp");

    expect(mockCheckMaxByContact).toHaveBeenCalledWith({
      tenantId: "tenant-1",
      maxUserId: "77056581",
      maxChatId: "196946784",
    });
    expect(mockTelegram).toHaveBeenCalledWith("79257002262", "tenant-1");
    expect(mockWhatsApp).toHaveBeenCalledWith("79257002262", "tenant-1");

    const updateParams = mockTxQuery.mock.calls[0]?.[1];
    expect(updateParams?.[0]).toBe("Михаил");
    expect(updateParams?.[1]).toBe("Арабаджи");
    expect(updateParams?.[2]).toBe("Arabadji_Mikhail");
    expect(updateParams?.[3]).toBe("6415795931");
    expect(updateParams?.[4]).toBe("+79257002262");
    expect(updateParams?.[8]).toBe("+79257002262");
  });

  it("checks additional_phones when primary phone has no messengers", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: "contact-multi-1",
      first_name: "Станислав",
      last_name: "Дьяков",
      phone: "+79164735257",
      additional_phones: [
        { number: "+79939071910", countryCode: "RU", callingCode: "+7" },
      ],
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [],
    });

    const mockTelegram = vi.fn(async (phone: string) =>
      phone === "79939071910"
        ? { exists: true, userId: "99887766", username: "stanislav_2" }
        : { exists: false },
    );
    const mockMax = vi.fn().mockResolvedValue({ exists: false });
    const mockWhatsApp = vi.fn(async (phone: string) =>
      phone === "79939071910"
        ? { exists: true, jid: "79939071910@s.whatsapp.net" }
        : { exists: false },
    );

    const service = new CrmEnrichmentService({
      checkTelegram: mockTelegram,
      checkMax: mockMax,
      checkWhatsApp: mockWhatsApp,
    });

    const res = await service.enrichContact("tenant-1", "contact-multi-1");

    expect(res.ok).toBe(true);
    expect(mockTelegram).toHaveBeenCalledTimes(2);
    expect(mockTelegram).toHaveBeenNthCalledWith(1, "79164735257", "tenant-1");
    expect(mockTelegram).toHaveBeenNthCalledWith(2, "79939071910", "tenant-1");
    expect(mockWhatsApp).toHaveBeenCalledTimes(2);
    expect(mockWhatsApp).toHaveBeenNthCalledWith(2, "79939071910", "tenant-1");
    expect(mockMax).toHaveBeenCalledTimes(2);

    expect(res.enrichedFields).toContain("telegram_username");
    expect(res.enrichedFields).toContain("telegram_chat_id");
    expect(res.enrichedFields).toContain("whatsapp");
    const updateParams = mockTxQuery.mock.calls[0]?.[1];
    expect(updateParams?.[2]).toBe("stanislav_2");
    expect(updateParams?.[4]).toBe("+79939071910");
  });

  it("does not skip check when skipIfAlreadyChecked=true if max_user_id exists with stale enrichment.max.exists=false", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: "5ffeb718-8549-4573-a584-c633a32c3df2",
      first_name: "Дьяков",
      last_name: "Станислав Олегович",
      phone: "+79164735257",
      additional_phones: [{ number: "+79939071910", countryCode: "RU", callingCode: "" }],
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [],
      messenger_id: "7125608",
      custom_fields: {
        max_chat_id: "7125608",
        max_user_id: "256269133",
        enrichment: {
          status: "completed",
          checked_at: "2026-12-03T10:17:09.897Z",
          channels: {
            max: { exists: false, userId: null, username: null, phone: null, error: null },
          },
        },
      },
    });
    mockQuery.mockResolvedValue([]);

    const mockMaxByPhone = vi.fn().mockResolvedValue({ exists: false });
    const mockCheckMaxByContact = vi.fn().mockResolvedValue({
      exists: true,
      userId: "256269133",
      firstName: "Стас",
    });

    const service = new CrmEnrichmentService({
      checkTelegram: vi.fn().mockResolvedValue({ exists: false }),
      checkWhatsApp: vi.fn().mockResolvedValue({ exists: false }),
      checkMax: mockMaxByPhone,
      checkMaxByContact: mockCheckMaxByContact,
    });

    const res = await service.enrichContact("b9ea05c5-a1af-4ecd-86a6-ad75db68fe58", "5ffeb718-8549-4573-a584-c633a32c3df2", {
      skipIfAlreadyChecked: true,
    });

    expect(res.ok).toBe(true);
    expect(mockMaxByPhone).toHaveBeenCalledTimes(2);
    expect(mockCheckMaxByContact).toHaveBeenCalledWith({
      tenantId: "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58",
      maxUserId: "256269133",
      maxChatId: "7125608",
    });
    expect(res.enrichedFields).toContain("socials:max");

    const cfUpdateCall = mockQuery.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("'{enrichment}'"),
    );
    expect(cfUpdateCall).toBeDefined();
    const meta = JSON.parse(String(cfUpdateCall?.[1]?.[0])) as {
      checked_phones: string[];
      channels: { max: { exists: boolean; userId: string | null } };
    };
    expect(meta.checked_phones).toEqual(["+79164735257", "+79939071910"]);
    expect(meta.channels.max.exists).toBe(true);
    expect(meta.channels.max.userId).toBe("256269133");
  });

  it("defaultMaxProvider continues to second connected MAX account when first returns exists=false", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: "contact-multi-acc",
      first_name: "Стас",
      last_name: "",
      phone: "+79164735257",
      additional_phones: [],
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [],
      custom_fields: {},
    });

    mockQuery.mockResolvedValueOnce([
      { id: "acc-max-1", credentials: { provider: "native-ts" } },
      { id: "acc-max-2", credentials: { provider: "native-ts" } },
    ]);
    mockQuery.mockResolvedValue([]);

    mockLookupProfileByPhone
      .mockResolvedValueOnce({ exists: false })
      .mockResolvedValueOnce({
        exists: true,
        userId: "256269133",
        firstName: "Станислав",
        lastName: "Дьяков",
        phone: "+79164735257",
      });

    const service = new CrmEnrichmentService({
      checkTelegram: vi.fn().mockResolvedValue({ exists: false }),
      checkWhatsApp: vi.fn().mockResolvedValue({ exists: false }),
      checkMaxByContact: vi.fn().mockResolvedValue({ exists: false }),
    });

    const res = await service.enrichContact("tenant-1", "contact-multi-acc", {
      channels: ["max"],
    });

    expect(res.ok).toBe(true);
    expect(mockLookupProfileByPhone).toHaveBeenCalledTimes(2);
    expect(res.enrichedFields).toContain("socials:max");
    expect(res.enrichedFields).toContain("name");
  });

  it("defaultMaxProvider falls back to platform MAX account with owner tenant_id when tenant has none", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: "contact-no-max",
      first_name: "Заявка",
      last_name: "",
      phone: "+79855014040",
      additional_phones: [],
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [],
      custom_fields: {},
    });

    // Первый запрос (собственные MAX-аккаунты тенанта) -> пусто;
    // второй запрос (платформенный fallback) -> аккаунт другого тенанта; далее update/deal lookups.
    mockQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: "acc-max-platform", tenant_id: "tenant-remtoua", credentials: { provider: "native-ts" } },
      ])
      .mockResolvedValue([]);

    mockLookupProfileByPhone.mockResolvedValueOnce({
      exists: true,
      userId: "99887766",
      firstName: "Антон",
      lastName: "Петров",
      phone: "+79855014040",
    });

    const service = new CrmEnrichmentService({
      checkTelegram: vi.fn().mockResolvedValue({ exists: false }),
      checkWhatsApp: vi.fn().mockResolvedValue({ exists: false }),
      checkMaxByContact: vi.fn().mockResolvedValue({ exists: false }),
    });

    const res = await service.enrichContact("tenant-platform", "contact-no-max", {
      channels: ["max"],
    });

    expect(res.ok).toBe(true);
    expect(mockLookupProfileByPhone).toHaveBeenCalledWith(
      "tenant-remtoua",
      "acc-max-platform",
      "+79855014040",
    );
    expect(res.enrichedFields).toContain("socials:max");
  });

  it("defaultWhatsAppProvider falls back to platform WhatsApp instance and skips failing instance", async () => {
    mockQueryOne.mockResolvedValueOnce({
      id: "contact-no-wa",
      first_name: "Антон",
      last_name: "",
      phone: "+79855014040",
      additional_phones: [],
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [],
      custom_fields: {},
    });

    // Первый запрос (собственные WA-инстансы тенанта) -> пусто;
    // второй запрос (платформенные WA-инстансы) -> 2 инстанса, первый падает/пустой, второй отвечает.
    mockQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { credentials: { instanceName: "broken_inst" } },
        { credentials: { instanceName: "remtoua_wa" } },
      ])
      .mockResolvedValue([]);

    mockWaCheckNumberStatus
      .mockRejectedValueOnce(new Error("Instance offline"))
      .mockResolvedValueOnce([{ exists: true, jid: "79855014040@s.whatsapp.net", number: "79855014040" }]);
    mockWaFetchProfile.mockResolvedValueOnce({ exists: true, name: "Антон" });

    const service = new CrmEnrichmentService({
      checkTelegram: vi.fn().mockResolvedValue({ exists: false }),
      checkMax: vi.fn().mockResolvedValue({ exists: false }),
      checkMaxByContact: vi.fn().mockResolvedValue({ exists: false }),
    });

    const res = await service.enrichContact("tenant-platform", "contact-no-wa", {
      channels: ["whatsapp"],
    });

    expect(res.ok).toBe(true);
    expect(mockWaCheckNumberStatus).toHaveBeenNthCalledWith(1, "broken_inst", ["79855014040"]);
    expect(mockWaCheckNumberStatus).toHaveBeenNthCalledWith(2, "remtoua_wa", ["79855014040"]);
    expect(res.enrichedFields).toContain("whatsapp");
  });

  it("helper functions prioritize preferred/live accounts and format disconnected audit status", () => {
    const orderedMax = prioritizeMaxLookupAccounts(
      [
        { id: "acc-1", tenant_id: "t1" },
        { id: "acc-2", tenant_id: "t2" },
        { id: "acc-3", tenant_id: "t3" },
      ],
      new Set(["acc-2"]),
      "acc-3",
    );
    expect(orderedMax.map((a) => a.id)).toEqual(["acc-3", "acc-2", "acc-1"]);

    const waInstances = extractWhatsAppLookupInstances(
      [
        { credentials: { instanceName: "inst-a" } },
        { credentials: { instanceName: "inst-b" } },
        { credentials: { instanceName: "inst-a" } },
      ],
      "inst-pref",
      new Set(["inst-b"]),
    );
    expect(waInstances).toEqual(["inst-pref", "inst-a"]);

    expect(
      formatMessengerAuditLabel("MAX", { exists: false, error: "No active MAX account" }),
    ).toBe("MAX: канал не подключён");
    expect(
      formatMessengerAuditLabel("WhatsApp", { exists: false, error: "HTTP 502" }),
    ).toBe("WhatsApp: ошибка проверки");
    expect(formatMessengerAuditLabel("Telegram", { exists: false })).toBe("Telegram: не найден");
    expect(formatMessengerAuditLabel("Telegram", { exists: true }, "найден (@user)")).toBe(
      "Telegram: найден (@user)",
    );
  });
});
