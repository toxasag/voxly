import { describe, it, expect, vi, beforeEach } from "vitest";
import { CrmEnrichmentService } from "../modules/crm/enrichment.service.js";

const mockQueryOne = vi.fn();
const mockTxQuery = vi.fn();

vi.mock("../db/client.js", () => ({
  queryOne: (...args: unknown[]) => mockQueryOne(...args),
  query: vi.fn(),
  transaction: async (fn: (tx: { query: typeof mockTxQuery }) => Promise<unknown>) =>
    fn({ query: mockTxQuery }),
  runWithTenantContext: async (_tenantId: string, fn: () => Promise<unknown>) => fn(),
  runWithPlatformScope: async (fn: () => Promise<unknown>) => fn(),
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
});
