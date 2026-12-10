import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  extractCanonicalPhoneNeedle,
  extractPhoneSearchPatterns,
} from "../lib/table-query.js";
import { DealsService } from "../modules/crm/deals/deals.service.js";
import { ContactsService } from "../modules/crm/contacts/contacts.service.js";

const mockQuery = vi.fn();
const mockQueryOne = vi.fn();

vi.mock("../db/client.js", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  queryOne: (...args: unknown[]) => mockQueryOne(...args),
  withTenant: async <T>(_tenantId: string, fn: (tx: unknown) => Promise<T>) =>
    fn({ query: mockQuery, queryOne: mockQueryOne }),
  transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
    fn({ query: mockQuery, queryOne: mockQueryOne }),
  runWithTenantContext: async <T>(_tenantId: string, fn: () => Promise<T>) => fn(),
  runWithPlatformScope: async <T>(fn: () => Promise<T>) => fn(),
}));

describe("CRM Deals & Contacts phone search normalization", () => {
  const tenantId = "c0000000-0000-0000-0000-000000000001";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("extractPhoneSearchPatterns & extractCanonicalPhoneNeedle normalize 7/8 and formatted phones", () => {
    expect(extractPhoneSearchPatterns("79855014040")).toEqual(["79855014040", "9855014040"]);
    expect(extractPhoneSearchPatterns("+7 (985) 501-40-40")).toEqual(["79855014040", "9855014040"]);
    expect(extractPhoneSearchPatterns("8-985-501-40-40")).toEqual(["89855014040", "79855014040", "9855014040"]);

    expect(extractCanonicalPhoneNeedle("79855014040")).toBe("9855014040");
    expect(extractCanonicalPhoneNeedle("+79855014040")).toBe("9855014040");
    expect(extractCanonicalPhoneNeedle("8 (985) 501-40-40")).toBe("9855014040");
    expect(extractCanonicalPhoneNeedle("9855014040")).toBe("9855014040");
    expect(extractCanonicalPhoneNeedle("5014040")).toBe("5014040");

    // Текстовые запросы без 4+ цифр не активируют телефонный фильтр
    expect(extractCanonicalPhoneNeedle("антон")).toBeNull();
    expect(extractCanonicalPhoneNeedle("genadich_agency")).toBeNull();
  });

  it("DealsService.list builds normalized regexp_replace phone search and searches contact messengers", async () => {
    const dealsService = new DealsService();
    mockQueryOne.mockResolvedValueOnce({ total: "1" });
    mockQuery.mockResolvedValueOnce([]);

    await dealsService.list(tenantId, {
      search: "79855014040",
      limit: 25,
      offset: 0,
    });

    const countCall = mockQueryOne.mock.calls[0];
    const countSql = String(countCall?.[0] ?? "");
    const countParams = countCall?.[1] as unknown[];

    expect(countSql).toContain("regexp_replace(COALESCE(ct.phone, ''), '\\D', '', 'g') LIKE");
    expect(countSql).toContain("regexp_replace(COALESCE(ct.whatsapp, ''), '\\D', '', 'g') LIKE");
    expect(countSql).toContain("ct.telegram_username ILIKE");
    expect(countSql).toContain("ct.additional_phones");
    expect(countSql).toContain("ct.socials");
    expect(countSql).toContain("regexp_replace(COALESCE(co.phone, ''), '\\D', '', 'g') LIKE");
    expect(countParams).toContain("%79855014040%");
    expect(countParams).toContain("%9855014040%");
  });

  it("ContactsService.list builds normalized regexp_replace phone search for 8/7/formatted numbers", async () => {
    const contactsService = new ContactsService();
    mockQueryOne.mockResolvedValueOnce({ total: "1" });
    mockQuery.mockResolvedValueOnce([]);

    await contactsService.list(tenantId, {
      search: "8 (985) 501-40-40",
      limit: 25,
      offset: 0,
    });

    const countCall = mockQueryOne.mock.calls[0];
    const countSql = String(countCall?.[0] ?? "");
    const countParams = countCall?.[1] as unknown[];

    expect(countSql).toContain("regexp_replace(COALESCE(c.phone, ''), '\\D', '', 'g') LIKE");
    expect(countSql).toContain("regexp_replace(COALESCE(c.whatsapp, ''), '\\D', '', 'g') LIKE");
    expect(countSql).toContain("c.telegram_username ILIKE");
    expect(countParams).toContain("%8 (985) 501-40-40%");
    expect(countParams).toContain("%9855014040%");
  });
});
