import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  formatContactFullName,
  liveContactFullNameSql,
  parseFullNameToContactParts,
} from "../lib/contact-name.js";
import { ContactsService } from "../modules/crm/contacts/contacts.service.js";
import { RepairsService } from "../modules/repairs/repairs.service.js";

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

describe("contact-name helpers", () => {
  it("formats full name in canonical Russian order (Last First Middle)", () => {
    expect(
      formatContactFullName({
        firstName: "Евгений",
        lastName: "",
        middleName: "",
      }),
    ).toBe("Евгений");

    expect(
      formatContactFullName({
        firstName: "Илья",
        lastName: "Марыкин",
        middleName: "Алексеевич",
      }),
    ).toBe("Марыкин Илья Алексеевич");
  });

  it("parses 1, 2 and 3+ word names consistently", () => {
    expect(parseFullNameToContactParts("Евгений")).toEqual({
      firstName: "Евгений",
      lastName: "",
      middleName: "",
    });
    expect(parseFullNameToContactParts("Иван Петров")).toEqual({
      firstName: "Иван",
      lastName: "Петров",
      middleName: "",
    });
    expect(parseFullNameToContactParts("Марыкин Илья Алексеевич")).toEqual({
      lastName: "Марыкин",
      firstName: "Илья",
      middleName: "Алексеевич",
    });
  });

  it("builds liveContactFullNameSql with CONCAT_WS and optional fallback", () => {
    const sql = liveContactFullNameSql("ct", "ro.customer_name");
    expect(sql).toContain("CONCAT_WS(' '");
    expect(sql).toContain("ct.last_name");
    expect(sql).toContain("ct.first_name");
    expect(sql).toContain("ct.middle_name");
    expect(sql).toContain("ro.customer_name");
  });
});

describe("ContactsService.update -> repair_orders sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("syncs repair_orders.customer_name when contact name changes", async () => {
    const contactsService = new ContactsService();
    const tenantId = "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58";
    const contactId = "25a84f39-1dd8-4267-a496-2605c3405609";

    mockTxQueryOne.mockResolvedValueOnce({
      id: contactId,
      first_name: "Евгений",
      last_name: "",
      middle_name: "",
      phone: "+79368886820",
    });
    mockTxQuery.mockResolvedValueOnce([]);
    mockQueryOne.mockResolvedValueOnce({
      id: contactId,
      tenant_id: tenantId,
      first_name: "Евгений",
      last_name: "",
      middle_name: "",
      phone: "+79368886820",
      phone_country_code: "RU",
      phone_calling_code: "+7",
      additional_phones: [],
      email: null,
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [],
      job_title: "",
      company_name: "",
      company_id: null,
      channel: "phone",
      linkedin_link: "",
      city: "",
      address: "",
      custom_fields: {},
      notes: "",
      created_by: null,
      created_at: new Date("2026-12-07T12:50:33Z"),
      updated_at: new Date("2026-12-07T13:39:50Z"),
    });

    await contactsService.update(tenantId, contactId, { first_name: "Евгений" });

    expect(mockTxQuery).toHaveBeenCalledTimes(1);
    const repairSyncSql = String(mockTxQuery.mock.calls[0]?.[0] ?? "");
    const repairSyncParams = mockTxQuery.mock.calls[0]?.[1];
    expect(repairSyncSql).toContain("UPDATE repair_orders");
    expect(repairSyncSql).toContain("WHERE tenant_id = $1 AND customer_id = $2");
    expect(repairSyncParams).toEqual([tenantId, contactId, "Евгений"]);
  });

  it("syncs repair_orders.customer_phone only when old primary phone matches", async () => {
    const contactsService = new ContactsService();
    const tenantId = "tenant-1";
    const contactId = "contact-1";

    mockTxQueryOne
      .mockResolvedValueOnce({ phone: "+79001112233" })
      .mockResolvedValueOnce({
        id: contactId,
        first_name: "Алексей",
        last_name: "Смирнов",
        middle_name: "",
        phone: "+79990001122",
      });
    mockTxQuery.mockResolvedValueOnce([]);
    mockQueryOne.mockResolvedValueOnce({
      id: contactId,
      tenant_id: tenantId,
      first_name: "Алексей",
      last_name: "Смирнов",
      middle_name: "",
      phone: "+79990001122",
      phone_country_code: "RU",
      phone_calling_code: "+7",
      additional_phones: [],
      email: null,
      telegram_username: null,
      telegram_chat_id: null,
      whatsapp: null,
      socials: [],
      job_title: "",
      company_name: "",
      company_id: null,
      channel: "phone",
      linkedin_link: "",
      city: "",
      address: "",
      custom_fields: {},
      notes: "",
      created_by: null,
      created_at: new Date(),
      updated_at: new Date(),
    });

    await contactsService.update(tenantId, contactId, {
      phones: [{ number: "+79990001122", country_code: "RU", calling_code: "+7" }],
    });

    expect(mockTxQuery).toHaveBeenCalledTimes(1);
    const phoneSyncSql = String(mockTxQuery.mock.calls[0]?.[0] ?? "");
    const phoneSyncParams = mockTxQuery.mock.calls[0]?.[1];
    expect(phoneSyncSql).toContain("SET customer_phone = $3");
    expect(phoneSyncSql).toContain("regexp_replace(customer_phone");
    expect(phoneSyncParams).toEqual([tenantId, contactId, "+79990001122", "79001112233"]);
  });
});

describe("RepairsService live contact name queries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("queries live joined contact full name in get() and list()", async () => {
    const repairsService = new RepairsService();
    const tenantId = "tenant-1";
    const orderId = "order-1";

    // 1) recalculateRepairPaymentStatus() читает наряд, 2) сам SELECT в get()
    mockQueryOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await repairsService.get(tenantId, orderId);

    const getQueryCall = mockQueryOne.mock.calls.find(
      (call) => typeof call[0] === "string" && call[0].includes("FROM repair_orders ro"),
    );
    expect(getQueryCall).toBeDefined();
    const getSql = String(getQueryCall?.[0] ?? "");
    expect(getSql).toContain("LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL");
    expect(getSql).toContain("AS customer_name");
    expect(getSql).toContain("CONCAT_WS(' '");

    mockQueryOne.mockResolvedValueOnce({
      total: "0",
      in_progress_cnt: "0",
      ready_cnt: "0",
      paid_cnt: "0",
      paid_amount: "0",
      unpaid_cnt: "0",
      unpaid_amount: "0",
    });
    mockQuery.mockResolvedValueOnce([]);

    await repairsService.list(tenantId, {
      search: "Евгений",
      limit: 20,
      offset: 0,
    });

    const countSql = String(mockQueryOne.mock.calls.at(-1)?.[0] ?? "");
    const listSql = String(mockQuery.mock.calls.at(-1)?.[0] ?? "");
    expect(countSql).toContain("LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL");
    expect(countSql).toContain("ct.first_name ILIKE");
    expect(listSql).toContain("LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL");
    expect(listSql).toContain("AS customer_name");
  });
});
