import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDigitMultisetPatterns,
  buildPhoneQueryVariants,
  extractAdditionalPhoneNumbers,
  matchBestContactPhone,
  scorePhoneDigitsMatch,
} from "../lib/table-query.js";

const dbMocks = vi.hoisted(() => ({
  query: vi.fn(async (_sql: string, _params?: readonly unknown[]) => [] as Record<string, unknown>[]),
  queryOne: vi.fn(async (_sql: string, _params?: readonly unknown[]) => null as Record<string, unknown> | null),
  txQuery: vi.fn(async (_sql: string, _params?: readonly unknown[]) => [] as Record<string, unknown>[]),
  txQueryOne: vi.fn(async (_sql: string, _params?: readonly unknown[]) => null as Record<string, unknown> | null),
  txQueryOneOrThrow: vi.fn(async (_sql: string, _params?: readonly unknown[]) => ({}) as Record<string, unknown>),
}));

vi.mock("../db/client.js", () => ({
  query: (sql: string, params?: readonly unknown[]) => dbMocks.query(sql, params),
  queryOne: (sql: string, params?: readonly unknown[]) => dbMocks.queryOne(sql, params),
  withTenant: async <T>(_tenantId: string, fn: (tx: unknown) => Promise<T>): Promise<T> =>
    fn({
      query: (sql: string, params?: readonly unknown[]) => dbMocks.txQuery(sql, params),
      queryOne: (sql: string, params?: readonly unknown[]) => dbMocks.txQueryOne(sql, params),
      queryOneOrThrow: (sql: string, params?: readonly unknown[]) => dbMocks.txQueryOneOrThrow(sql, params),
    }),
}));

vi.mock("../modules/warehouse/warehouse.service.js", () => ({
  warehouseService: {},
}));

vi.mock("../modules/finance/finance.service.js", () => ({
  financeService: {},
}));

vi.mock("../modules/finance/invoice-allocations.service.js", () => ({
  getUnbilledRepairItemsForOrders: vi.fn(async () => []),
  recalculateRepairPaymentStatus: vi.fn(async () => undefined),
}));

vi.mock("../modules/crm/enrichment.service.js", () => ({
  CrmEnrichmentService: class {
    async lookupClientByPhone() {
      return null;
    }
  },
}));

vi.mock("../modules/tenant/tenant-defaults.js", () => ({
  ensureTenantDefaults: vi.fn(async () => undefined),
}));

vi.mock("../modules/crm/deals/deals.service.js", () => ({
  dealsService: {
    syncDealProgressFromRepairs: vi.fn(async () => undefined),
    syncDealCompletionFromRepairs: vi.fn(async () => undefined),
  },
}));

import { RepairsService } from "../modules/repairs/repairs.service.js";

describe("Phone digit matching helpers (partial, subsequence, unordered)", () => {
  it("builds normalized variants and multiset LIKE patterns", () => {
    expect(buildPhoneQueryVariants("12")).toEqual([]);
    expect(buildPhoneQueryVariants("5128")).toEqual(["5128"]);
    expect(buildPhoneQueryVariants("8955")).toEqual(["8955"]);
    expect(buildPhoneQueryVariants("8917512")).toEqual(["8917512", "917512"]);
    expect(buildPhoneQueryVariants("+7 (917) 512-89-55")).toEqual(["79175128955", "9175128955"]);
    expect(buildDigitMultisetPatterns("5598")).toEqual(["%5%5%", "%9%", "%8%"]);
  });

  it("matches partial fragments, gaps, and unordered digits with strict multiplicity and tier ranking", () => {
    const target = "+7 917 512-89-55";

    const exact = scorePhoneDigitsMatch(target, "89175128955");
    const tailSubstr = scorePhoneDigitsMatch(target, "8955");
    const middleSubstr = scorePhoneDigitsMatch(target, "5128");
    const subseq = scorePhoneDigitsMatch(target, "9178955");
    const unordered = scorePhoneDigitsMatch(target, "5598");

    expect(exact?.kind).toBe("exact");
    expect(tailSubstr?.kind).toBe("substring");
    expect(middleSubstr?.kind).toBe("substring");
    expect(subseq?.kind).toBe("subsequence");
    expect(unordered?.kind).toBe("unordered");

    expect(exact!.score).toBeGreaterThan(tailSubstr!.score);
    expect(tailSubstr!.score).toBeGreaterThan(subseq!.score);
    expect(subseq!.score).toBeGreaterThan(unordered!.score);

    // Multiplicity guard: target only has two 5s, so four 5s must not match
    expect(scorePhoneDigitsMatch(target, "5555")).toBeNull();
  });

  it("matches additional_phones individually without mixing digits across different numbers", () => {
    const extras = extractAdditionalPhoneNumbers([
      { number: "+7 (900) 111-22-33", countryCode: "RU" },
    ]);
    expect(extras).toEqual(["+7 (900) 111-22-33"]);

    const extraHit = matchBestContactPhone(["+7 917 512 89 55", ...extras], "1122");
    expect(extraHit.matched).toBe(true);
    expect(extraHit.kind).toBe("substring");
    expect(extraHit.matchedPhone).toBe("+7 (900) 111-22-33");

    // Digits split between primary (917) and additional (111) must NOT match
    const crossPhoneAttempt = matchBestContactPhone(["+7 917 512 89 55", ...extras], "917111");
    expect(crossPhoneAttempt.matched).toBe(false);
  });
});

describe("RepairsService.clientLookup — partial & unordered phone suggestions", () => {
  const tenantId = "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58";
  let service: RepairsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new RepairsService();
  });

  it("returns ranked candidates for 4-digit fragment without auto-binding client", async () => {
    // 1. contacts multiset query
    dbMocks.txQuery.mockResolvedValueOnce([
      {
        id: "contact-unordered",
        first_name: "Иван",
        last_name: "Петров",
        middle_name: null,
        phone: "+7 905 821-00-50",
        additional_phones: [],
        email: null,
        company_id: null,
        company_name: null,
      },
      {
        id: "contact-substr",
        first_name: "Павел",
        last_name: "Кузнецов",
        middle_name: null,
        phone: "+7 917 512-89-55",
        additional_phones: [{ number: "+7 900 111-22-33" }],
        email: "pavel@megastroy.ru",
        company_id: "comp-1",
        company_name: 'ООО "Мега-Строй"',
      },
    ]);
    // 2. repair_orders supplement query
    dbMocks.txQuery.mockResolvedValueOnce([]);

    const res = await service.clientLookup(tenantId, { phone: "5128" });

    expect(res.found).toBe(false);
    expect(res.client).toBeNull();
    expect(res.candidates).toHaveLength(2);
    expect(res.candidates?.[0]).toMatchObject({
      id: "contact-substr",
      fullName: "Кузнецов Павел",
      matchedPhone: "+7 917 512-89-55",
      matchKind: "substring",
      companyName: 'ООО "Мега-Строй"',
    });
    expect(res.candidates?.[1]).toMatchObject({
      id: "contact-unordered",
      matchKind: "unordered",
    });

    const [sql, params] = dbMocks.txQuery.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("WHERE tenant_id = $1 AND deleted_at IS NULL");
    expect(sql).toContain("additional_phones");
    expect(params[0]).toBe(tenantId);
    expect(params).toContain("%5%");
    expect(params).toContain("%1%");
    expect(params).toContain("%2%");
    expect(params).toContain("%8%");
  });

  it("returns unordered candidate for out-of-order digits and matches additional_phones", async () => {
    dbMocks.txQuery.mockResolvedValueOnce([
      {
        id: "contact-pavel",
        first_name: "Павел",
        last_name: "Кузнецов",
        middle_name: null,
        phone: "+7 900 000-00-00",
        additional_phones: [{ number: "+7 917 512-89-55" }],
        email: null,
        company_id: null,
        company_name: null,
      },
    ]);
    dbMocks.txQuery.mockResolvedValueOnce([]);

    const res = await service.clientLookup(tenantId, { phone: "5598" });

    expect(res.found).toBe(false);
    expect(res.client).toBeNull();
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates?.[0]).toMatchObject({
      id: "contact-pavel",
      matchedPhone: "+7 917 512-89-55",
      matchKind: "unordered",
    });
  });

  it("auto-binds client on 6+ contiguous digits while preserving candidates list", async () => {
    dbMocks.txQuery.mockResolvedValueOnce([
      {
        id: "contact-pavel",
        first_name: "Павел",
        last_name: "Кузнецов",
        middle_name: null,
        phone: "+7 917 512-89-55",
        additional_phones: [],
        email: "pavel@megastroy.ru",
        company_id: null,
        company_name: null,
      },
    ]);
    dbMocks.txQuery.mockResolvedValueOnce([]); // repair_orders supplement
    dbMocks.txQuery.mockResolvedValueOnce([]); // activeDeals
    dbMocks.txQueryOne.mockResolvedValueOnce({ count: 2 }); // repairsCount

    const res = await service.clientLookup(tenantId, { phone: "9175128955" });

    expect(res.found).toBe(true);
    expect(res.client?.id).toBe("contact-pavel");
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates?.[0]?.matchKind).toBe("exact");
  });

  it("finds multiple companies with linked contacts on partial companyQuery with spaces", async () => {
    dbMocks.txQuery.mockImplementation(async (sql: string, params?: readonly unknown[]) => {
      if (sql.includes("FROM companies c")) {
        expect(params?.[0]).toBe(tenantId);
        expect(params).toContain("%инжини%");
        return [
          {
            id: "comp-vs",
            name: 'ООО "ВС-ИНЖИНИРИНГ"',
            inn: "7714939575",
            ogrn: "1027700000001",
            bik: "044525225",
            account_number: "40702810000000000001",
            legal_address: "г. Москва",
            phone: "",
            email: "",
          },
          {
            id: "comp-ast",
            name: 'ООО "АСТ ИНЖИНИРИНГ"',
            inn: "5256199962",
            ogrn: "",
            bik: "",
            account_number: "",
            legal_address: "",
            phone: "",
            email: "",
          },
        ];
      }
      if (sql.includes("company_id = ANY")) {
        return [
          {
            id: "c-vlad",
            first_name: "Владимир",
            last_name: "Смогоржевский",
            middle_name: null,
            phone: "79169570329",
            email: null,
            company_id: "comp-vs",
          },
        ];
      }
      if (sql.includes("company_id IS NULL")) {
        return [];
      }
      return [];
    });

    const res = await service.clientLookup(tenantId, { companyQuery: "  инжини  " });

    expect(res.companyCandidates).toHaveLength(2);
    expect(res.companyCandidates?.[0]).toMatchObject({
      id: "comp-vs",
      name: 'ООО "ВС-ИНЖИНИРИНГ"',
      inn: "7714939575",
      contacts: [
        expect.objectContaining({
          id: "c-vlad",
          fullName: "Смогоржевский Владимир",
          phone: "79169570329",
        }),
      ],
    });
    expect(res.companyCandidates?.[1]).toMatchObject({
      id: "comp-ast",
      name: 'ООО "АСТ ИНЖИНИРИНГ"',
      contacts: [],
    });
  });

  it("finds multiple contacts via LEFT JOIN companies when searching by partial company name in query", async () => {
    dbMocks.txQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("LEFT JOIN companies comp")) {
        return [
          {
            id: "c-vlad",
            first_name: "Владимир",
            last_name: "Смогоржевский",
            middle_name: null,
            phone: "79169570329",
            additional_phones: [],
            email: null,
            company_id: "comp-vs",
            company_name: null,
            joined_company_name: 'ООО "ВС-ИНЖИНИРИНГ"',
          },
          {
            id: "c-denis",
            first_name: "Дэниз",
            last_name: "Кара",
            middle_name: null,
            phone: "79654038284",
            additional_phones: [],
            email: null,
            company_id: "comp-ast",
            company_name: null,
            joined_company_name: 'ООО "АСТ ИНЖИНИРИНГ"',
          },
        ];
      }
      return [];
    });

    const res = await service.clientLookup(tenantId, { query: "  инжини " });

    expect(res.found).toBe(false);
    expect(res.client).toBeNull();
    expect(res.candidates).toHaveLength(2);
    expect(res.candidates?.[0]?.companyName).toBe('ООО "ВС-ИНЖИНИРИНГ"');
    expect(res.candidates?.[1]?.companyName).toBe('ООО "АСТ ИНЖИНИРИНГ"');
  });
});
