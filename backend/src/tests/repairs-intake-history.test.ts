import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  query: vi.fn(async (_sql: string, _params?: readonly unknown[]) => [] as Record<string, unknown>[]),
  queryOne: vi.fn(async (_sql: string, _params?: readonly unknown[]) => null as Record<string, unknown> | null),
  txQuery: vi.fn(async (_sql: string, _params?: readonly unknown[]) => [] as Record<string, unknown>[]),
  txQueryOne: vi.fn(async (_sql: string, _params?: readonly unknown[]) => null as Record<string, unknown> | null),
  txQueryOneOrThrow: vi.fn(async (_sql: string, _params?: readonly unknown[]) => ({}) as Record<string, unknown>),
  withTenantCalls: [] as Array<{ stage: string }>,
}));

vi.mock("../db/client.js", () => ({
  query: (sql: string, params?: readonly unknown[]) => dbMocks.query(sql, params),
  queryOne: (sql: string, params?: readonly unknown[]) => dbMocks.queryOne(sql, params),
  withTenant: async <T>(_tenantId: string, fn: (tx: unknown) => Promise<T>): Promise<T> => {
    dbMocks.withTenantCalls.push({ stage: "enter" });
    const res = await fn({
      query: (sql: string, params?: readonly unknown[]) => dbMocks.txQuery(sql, params),
      queryOne: (sql: string, params?: readonly unknown[]) => dbMocks.txQueryOne(sql, params),
      queryOneOrThrow: (sql: string, params?: readonly unknown[]) => dbMocks.txQueryOneOrThrow(sql, params),
    });
    dbMocks.withTenantCalls.push({ stage: "exit" });
    return res;
  },
}));

const warehouseMocks = vi.hoisted(() => ({
  consumePartsForOrderInTx: vi.fn(async () => undefined),
  releaseReservationsForOrder: vi.fn(async () => undefined),
}));

vi.mock("../modules/warehouse/warehouse.service.js", () => ({
  warehouseService: warehouseMocks,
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

const dealsMocks = vi.hoisted(() => ({
  syncDealProgressFromRepairs: vi.fn(async () => {
    dbMocks.withTenantCalls.push({ stage: "syncProgress" });
  }),
  syncDealCompletionFromRepairs: vi.fn(async () => {
    dbMocks.withTenantCalls.push({ stage: "syncCompletion" });
  }),
}));

vi.mock("../modules/crm/deals/deals.service.js", () => ({
  dealsService: dealsMocks,
}));

import { RepairsService } from "../modules/repairs/repairs.service.js";

describe("RepairsService — serial lookup, client lookup activeDeals, and issued deal sync", () => {
  const tenantId = "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58";
  let service: RepairsService;

  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.withTenantCalls.length = 0;
    service = new RepairsService();
  });

  it("searchEquipmentBySerial returns latest customer with company and full history (works, parts, notes)", async () => {
    dbMocks.txQuery.mockResolvedValueOnce([
      {
        id: "a1e36bfe-9b8e-4f78-8cc3-a876fa585015",
        ticket_number: "№0045",
        deal_id: "7e8accdc-f994-4b67-9559-c7964c0aa181",
        deal_title: "Ремонт: Toua GSN50",
        customer_id: "755542cb-cd75-4ed9-b485-9afd19042cae",
        customer_name: "Павел Кузнецов",
        customer_phone: "79175128955",
        customer_email: "pavel@megastroy.ru",
        company_id: "4a847b63-a9fe-49ad-a07a-70aa63da29d4",
        company_name: 'ООО "Мега-Строй"',
        company_inn: "2367016930",
        company_ogrn: "1202300067001",
        company_bik: "044525225",
        company_account_number: "40702810000000000000",
        company_legal_address: "Краснодарский край",
        equipment_type: "Пистолет монтажный",
        equipment_brand: "Toua",
        equipment_model: "GSN50",
        equipment_serial: "7w1250466517",
        package_contents: "Обойма",
        package_contents_items: ["Обойма"],
        defect_description: "Профилактика",
        malfunctions: ["Профилактика"],
        status: "issued",
        payment_status: "paid",
        master_name: "Даниил Доносов",
        estimated_cost: "6600",
        final_cost: "6600",
        notes: "Забрал водитель",
        diagnostics: {
          performed_at: "2026-11-30T11:00:00.000Z",
          performed_by: "Даниил Доносов",
          findings: "Износ ствола",
          recommended_action: "Замена ствола и чистка",
          condition_notes: "",
        },
        received_at: "2026-11-30T10:33:05.684Z",
        completed_at: "2026-11-30T14:48:57.816Z",
        delivered_at: "2026-12-01T13:08:01.170Z",
        works: [
          {
            id: "w-1",
            description: "Очистка и смазка деталей",
            quantity: "1.00",
            unitPrice: "1000.00",
            cost: "1000",
            masterName: "Даниил Доносов",
          },
        ],
        parts: [
          {
            id: "p-1",
            name: "GSN50 поз.69 Ствол Электромонтажный",
            article: "Б/А",
            quantity: "1",
            retailPrice: "2500",
            total: "2500",
            status: "used",
          },
        ],
        notes_log: [
          {
            id: "n-1",
            authorName: "Даниил Доносов",
            kind: "status",
            content: "Статус изменен на Выдан",
            fromStatus: "ready",
            toStatus: "issued",
            createdAt: "2026-12-01T13:08:01.170Z",
          },
        ],
      },
    ]);

    const result = await service.searchEquipmentBySerial(tenantId, "7w1250466517");

    expect(result.found).toBe(true);
    expect(result.customer).toEqual({
      id: "755542cb-cd75-4ed9-b485-9afd19042cae",
      name: "Павел Кузнецов",
      phone: "79175128955",
      email: "pavel@megastroy.ru",
      company: {
        id: "4a847b63-a9fe-49ad-a07a-70aa63da29d4",
        name: 'ООО "Мега-Строй"',
        inn: "2367016930",
        ogrn: "1202300067001",
        bik: "044525225",
        accountNumber: "40702810000000000000",
        legalAddress: "Краснодарский край",
      },
    });
    expect(result.historyCount).toBe(1);
    expect(result.history[0]).toMatchObject({
      id: "a1e36bfe-9b8e-4f78-8cc3-a876fa585015",
      ticketNumber: "№0045",
      customerName: "Павел Кузнецов",
      customerPhone: "79175128955",
      customerCompanyName: 'ООО "Мега-Строй"',
      status: "issued",
      paymentStatus: "paid",
      orderNotes: "Забрал водитель",
    });
    expect(result.history[0]?.works).toHaveLength(1);
    expect(result.history[0]?.parts).toEqual([
      {
        id: "p-1",
        name: "GSN50 поз.69 Ствол Электромонтажный",
        article: "Б/А",
        quantity: 1,
        retailPrice: 2500,
        total: 2500,
        status: "used",
      },
    ]);
    expect(result.history[0]?.notes).toHaveLength(1);

    const [sql, params] = dbMocks.txQuery.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("WHERE ro.tenant_id = $1");
    expect(sql).toContain("LEFT JOIN companies c");
    expect(sql).toContain("FROM repair_parts rp");
    expect(sql).toContain("FROM repair_notes rn");
    expect(params).toEqual([tenantId, "7w1250466517"]);
  });

  it("clientLookup filters out closed deals and deals whose repair_orders are all closed/issued", async () => {
    // 1. Contact search by name
    dbMocks.txQueryOne.mockResolvedValueOnce({
      id: "755542cb-cd75-4ed9-b485-9afd19042cae",
      first_name: "Павел",
      last_name: "Кузнецов",
      middle_name: null,
      phone: "79175128955",
      email: null,
      company_id: null,
      company_name: null,
    });
    // 2. activeDeals query returns only open deal (closed/all-issued filtered out by SQL)
    dbMocks.txQuery.mockResolvedValueOnce([
      {
        id: "d3418b5a-0ef9-4f3d-9fdd-48ac43f73ca9",
        title: "Пакетный ремонт (2 шт.): Toua GSN50",
        description: "",
        budget: "0",
        currency: "RUB",
        stage_id: "stage-in-progress",
        stage_name: "В работе",
        stage_color: "slate",
        pipeline_id: "pipe-1",
        pipeline_name: "Сервисный центр",
        created_at: "2026-12-10T14:49:46.276Z",
        owner_name: "Даниил Доносов",
      },
    ]);
    // 3. repairsCount
    dbMocks.txQueryOne.mockResolvedValueOnce({ count: 3 });

    const res = await service.clientLookup(tenantId, { query: "Кузнецов" });

    expect(res.found).toBe(true);
    expect(res.activeDeals).toHaveLength(1);
    expect(res.activeDeals[0]?.id).toBe("d3418b5a-0ef9-4f3d-9fdd-48ac43f73ca9");

    const [dealsSql] = dbMocks.txQuery.mock.calls[0] as unknown as [string, unknown[]];
    expect(dealsSql).toContain("d.closed_at IS NULL");
    expect(dealsSql).toContain("COALESCE(d.status, 'active') NOT IN ('won', 'lost', 'closed')");
    expect(dealsSql).toContain("ro_open.status NOT IN ('issued', 'delivered', 'cancelled', 'rejected')");
  });

  it("changeStatus('issued') runs deal completion sync after withTenant commit and skips progress sync", async () => {
    const orderRow = {
      id: "a1e36bfe-9b8e-4f78-8cc3-a876fa585015",
      tenant_id: tenantId,
      ticket_number: "№0045",
      deal_id: "7e8accdc-f994-4b67-9559-c7964c0aa181",
      customer_id: "755542cb-cd75-4ed9-b485-9afd19042cae",
      customer_name: "Павел Кузнецов",
      customer_phone: "79175128955",
      equipment_type: "Пистолет монтажный",
      equipment_brand: "Toua",
      equipment_model: "GSN50",
      equipment_serial: "7w1250466517",
      package_contents: "Обойма",
      package_contents_items: ["Обойма"],
      appearance: "",
      defect_description: "Профилактика",
      malfunctions: ["Профилактика"],
      defect_photos: [],
      additional_contacts: [],
      status: "ready",
      payment_status: "paid",
      priority: "normal",
      master_id: "99582f69-fab4-4f26-8585-62bbd0229c92",
      master_name: "Даниил Доносов",
      estimated_cost: "6600",
      final_cost: null,
      notes: "",
      diagnostics: null,
      received_at: "2026-11-30T10:33:05.684Z",
      completed_at: "2026-11-30T14:48:57.816Z",
      delivered_at: null,
      created_at: "2026-11-30T10:33:05.684Z",
      updated_at: "2026-12-01T13:08:01.170Z",
    };

    // 1. FOR UPDATE select
    dbMocks.txQueryOne.mockResolvedValueOnce(orderRow);
    // 2. totalsInTx works + parts
    dbMocks.txQuery.mockResolvedValueOnce([]);
    dbMocks.txQuery.mockResolvedValueOnce([]);
    // 3. UPDATE returning
    dbMocks.txQueryOneOrThrow.mockResolvedValueOnce({
      ...orderRow,
      status: "issued",
      final_cost: "0",
      delivered_at: "2026-12-01T13:08:01.170Z",
    });
    // 4. INSERT repair_notes
    dbMocks.txQuery.mockResolvedValueOnce([]);
    // 5. syncDealBudgetFromRepairs queryOne/query
    dbMocks.queryOne.mockResolvedValueOnce({ total: "0" });

    const dto = await service.changeStatus(
      tenantId,
      orderRow.id,
      { id: "99582f69-fab4-4f26-8585-62bbd0229c92", name: "Даниил Доносов" },
      { status: "issued" },
    );

    expect(dto?.status).toBe("issued");
    expect(dealsMocks.syncDealProgressFromRepairs).not.toHaveBeenCalled();
    expect(dealsMocks.syncDealCompletionFromRepairs).toHaveBeenCalledWith(
      tenantId,
      "7e8accdc-f994-4b67-9559-c7964c0aa181",
      "99582f69-fab4-4f26-8585-62bbd0229c92",
    );
    const exitIdx = dbMocks.withTenantCalls.findIndex((c) => c.stage === "exit");
    const completionIdx = dbMocks.withTenantCalls.findIndex((c) => c.stage === "syncCompletion");
    expect(exitIdx).toBeGreaterThan(-1);
    expect(completionIdx).toBeGreaterThan(exitIdx);
  });
});
