import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  txQuery: vi.fn(async (_sql: string, _params?: readonly unknown[]) => [] as Record<string, unknown>[]),
  txQueryOne: vi.fn(async (_sql: string, _params?: readonly unknown[]) => null as Record<string, unknown> | null),
  txQueryOneOrThrow: vi.fn(async (_sql: string, _params?: readonly unknown[]) => ({}) as Record<string, unknown>),
}));

vi.mock("../db/client.js", () => ({
  query: vi.fn(async () => []),
  queryOne: vi.fn(async () => null),
  withTenant: async <T>(_tenantId: string, fn: (tx: unknown) => Promise<T>): Promise<T> => {
    return fn({
      query: (sql: string, params?: readonly unknown[]) => dbMocks.txQuery(sql, params),
      queryOne: (sql: string, params?: readonly unknown[]) => dbMocks.txQueryOne(sql, params),
      queryOneOrThrow: (sql: string, params?: readonly unknown[]) => dbMocks.txQueryOneOrThrow(sql, params),
    });
  },
}));

import { EquipmentHistoryService } from "../modules/repairs/equipment-history.service.js";

describe("EquipmentHistoryService", () => {
  const tenantId = "11111111-1111-4111-8111-111111111111";
  let service: EquipmentHistoryService;

  beforeEach(() => {
    service = new EquipmentHistoryService();
    dbMocks.txQuery.mockReset();
    dbMocks.txQueryOne.mockReset();
    dbMocks.txQueryOneOrThrow.mockReset();
  });

  it("listEquipmentRegistry hides margin fields and falls back margin sort when includeMargin=false", async () => {
    dbMocks.txQueryOne.mockResolvedValueOnce({
      total: "1",
      units_with_repeats: "1",
      total_repairs: "3",
      issued_repairs: "2",
      active_repairs: "0",
      repeat_warranty_cnt: "1",
      total_ltv: "15000",
      total_works: "9000",
      total_parts_retail: "6000",
      total_paid: "12000",
      total_unpaid: "3000",
      avg_repair_days: "2.5",
    });

    dbMocks.txQuery.mockResolvedValueOnce([
      {
        equipment_key: "sn:7w1250466517",
        group_kind: "serial",
        equipment_type: "Пистолет монтажный",
        equipment_brand: "Toua",
        equipment_model: "GSN50",
        equipment_serial: "7w1250466517",
        visits_count: 3,
        issued_visits_count: 2,
        active_visits_count: 0,
        rejected_visits_count: 1,
        warranty_repairs_count: 1,
        repeat_within_warranty_count: 1,
        first_received_at: "2026-09-01T10:00:00.000Z",
        last_received_at: "2026-12-01T10:00:00.000Z",
        last_delivered_at: "2026-12-03T15:00:00.000Z",
        last_order_id: "ord-3",
        last_ticket_number: "№0103",
        last_status: "issued",
        last_payment_status: "partial",
        last_defect_description: "Не стреляет",
        last_malfunctions: ["Осечка"],
        last_works_summary: "Замена поршня",
        last_master_name: "Даниил",
        last_days_since_prev_delivery: 14,
        active_warranty_until: "2027-01-02T15:00:00.000Z",
        customer_id: "cust-1",
        customer_name: "Павел Кузнецов",
        customer_phone: "+79175128955",
        customer_company_name: 'ООО "Мега-Строй"',
        owners_count: 2,
        previous_owners: ["Иван Петров"],
        works_total: "9000",
        parts_retail_total: "6000",
        ltv_total: "15000",
        paid_total: "12000",
        unpaid_total: "3000",
        parts_cost_total: "4000",
        margin: "11000",
        avg_repair_days: "2.5",
      },
    ]);

    const result = await service.listEquipmentRegistry(
      tenantId,
      {
        limit: 25,
        offset: 0,
        sortBy: "margin",
        sortDir: "desc",
      },
      false,
    );

    expect(result.meta.canViewMargin).toBe(false);
    expect(result.meta.totalLtv).toBe(15000);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.partsCostTotal).toBeUndefined();
    expect(result.items[0]?.margin).toBeUndefined();
    expect(result.items[0]?.marginPercent).toBeUndefined();
    expect(result.items[0]?.ownersCount).toBe(2);
    expect(result.items[0]?.previousOwners).toEqual(["Иван Петров"]);

    const listSql = String(dbMocks.txQuery.mock.calls[0]?.[0] ?? "");
    expect(listSql).toContain("ORDER BY last_received_at DESC");
    expect(listSql).not.toContain("ORDER BY margin");
    expect(listSql).toContain("cm:");
    expect(listSql).toContain("bo.status = 'rejected' THEN 0");
  });

  it("listEquipmentRegistry exposes margin and allows sorting by margin when includeMargin=true", async () => {
    dbMocks.txQueryOne.mockResolvedValueOnce({
      total: "1",
      units_with_repeats: "0",
      total_repairs: "1",
      issued_repairs: "1",
      active_repairs: "0",
      repeat_warranty_cnt: "0",
      total_ltv: "10000",
      total_works: "4000",
      total_parts_retail: "6000",
      total_paid: "10000",
      total_unpaid: "0",
      avg_repair_days: "1.0",
    });

    dbMocks.txQuery.mockResolvedValueOnce([
      {
        equipment_key: "cm:cust-1:toua:gsn50",
        group_kind: "client_model",
        equipment_type: "Пистолет",
        equipment_brand: "Toua",
        equipment_model: "GSN50",
        equipment_serial: "",
        visits_count: 1,
        issued_visits_count: 1,
        active_visits_count: 0,
        rejected_visits_count: 0,
        warranty_repairs_count: 0,
        repeat_within_warranty_count: 0,
        first_received_at: "2026-12-01T10:00:00.000Z",
        last_received_at: "2026-12-01T10:00:00.000Z",
        last_delivered_at: "2026-12-02T10:00:00.000Z",
        last_order_id: "ord-1",
        last_ticket_number: "№0001",
        last_status: "issued",
        last_payment_status: "paid",
        last_defect_description: "ТО",
        last_malfunctions: [],
        last_works_summary: "Чистка",
        last_master_name: "Даниил",
        last_days_since_prev_delivery: null,
        active_warranty_until: null,
        customer_id: "cust-1",
        customer_name: "Павел",
        customer_phone: "+79175128955",
        customer_company_name: null,
        owners_count: 1,
        previous_owners: [],
        works_total: "4000",
        parts_retail_total: "6000",
        ltv_total: "10000",
        paid_total: "10000",
        unpaid_total: "0",
        parts_cost_total: "3500",
        margin: "6500",
        avg_repair_days: "1.0",
      },
    ]);

    const result = await service.listEquipmentRegistry(
      tenantId,
      {
        limit: 25,
        offset: 0,
        sortBy: "margin",
        sortDir: "asc",
      },
      true,
    );

    expect(result.meta.canViewMargin).toBe(true);
    expect(result.items[0]?.groupKind).toBe("client_model");
    expect(result.items[0]?.partsCostTotal).toBe(3500);
    expect(result.items[0]?.margin).toBe(6500);
    expect(result.items[0]?.marginPercent).toBe(65);

    const listSql = String(dbMocks.txQuery.mock.calls[0]?.[0] ?? "");
    expect(listSql).toContain("ORDER BY margin ASC");
  });

  it("getEquipmentUnitHistory aggregates summary excluding rejected orders and includes warranty metadata", async () => {
    dbMocks.txQuery.mockResolvedValueOnce([
      {
        id: "ord-2",
        ticket_number: "№0050",
        deal_id: null,
        deal_title: null,
        customer_id: "cust-1",
        customer_name: "Антон",
        customer_phone: "+79001112233",
        customer_email: null,
        company_id: null,
        company_name: null,
        company_inn: null,
        company_ogrn: null,
        company_bik: null,
        company_account_number: null,
        company_legal_address: null,
        equipment_key: "cm:cust-1:makita:hr2470",
        group_kind: "client_model",
        equipment_type: "Перфоратор",
        equipment_brand: "Makita",
        equipment_model: "HR2470",
        equipment_serial: "б/н",
        package_contents: "Кейс",
        package_contents_items: ["Кейс"],
        defect_description: "Повторная проверка",
        malfunctions: ["Нет удара"],
        status: "issued",
        payment_status: "paid",
        warranty_days: 45,
        is_warranty_repair: true,
        master_name: "Мастер",
        estimated_cost: "0",
        final_cost: "0",
        works_total: "0",
        parts_retail_total: "0",
        parts_cost_total: "0",
        effective_total: "0",
        paid_amount: "0",
        unpaid_amount: "0",
        visit_number: 2,
        days_since_prev_delivery: 10,
        is_repeat_within_warranty: true,
        repair_duration_days: "1.0",
        notes: "",
        diagnostics: null,
        received_at: "2026-12-10T10:00:00.000Z",
        completed_at: "2026-12-11T10:00:00.000Z",
        delivered_at: "2026-12-11T10:00:00.000Z",
        works: [],
        parts: [],
        notes_log: [],
      },
      {
        id: "ord-1",
        ticket_number: "№0030",
        deal_id: null,
        deal_title: null,
        customer_id: "cust-1",
        customer_name: "Антон",
        customer_phone: "+79001112233",
        customer_email: null,
        company_id: null,
        company_name: null,
        company_inn: null,
        company_ogrn: null,
        company_bik: null,
        company_account_number: null,
        company_legal_address: null,
        equipment_key: "cm:cust-1:makita:hr2470",
        group_kind: "client_model",
        equipment_type: "Перфоратор",
        equipment_brand: "Makita",
        equipment_model: "HR2470",
        equipment_serial: "б/н",
        package_contents: "Кейс",
        package_contents_items: ["Кейс"],
        defect_description: "Отказ от ремонта",
        malfunctions: [],
        status: "rejected",
        payment_status: "unpaid",
        warranty_days: 30,
        is_warranty_repair: false,
        master_name: "Мастер",
        estimated_cost: "5000",
        final_cost: null,
        works_total: "2000",
        parts_retail_total: "0",
        parts_cost_total: "0",
        effective_total: "0",
        paid_amount: "0",
        unpaid_amount: "0",
        visit_number: 1,
        days_since_prev_delivery: null,
        is_repeat_within_warranty: false,
        repair_duration_days: "0.5",
        notes: "",
        diagnostics: null,
        received_at: "2026-11-28T10:00:00.000Z",
        completed_at: "2026-11-28T22:00:00.000Z",
        delivered_at: null,
        works: [],
        parts: [],
        notes_log: [],
      },
    ]);

    const res = await service.getEquipmentUnitHistory(
      tenantId,
      { equipmentKey: "cm:cust-1:makita:hr2470" },
      false,
    );

    expect(res.found).toBe(true);
    expect(res.groupKind).toBe("client_model");
    expect(res.summary.visitsCount).toBe(2);
    expect(res.summary.warrantyRepairsCount).toBe(1);
    expect(res.summary.repeatWarrantyCount).toBe(1);
    expect(res.summary.ltvTotal).toBe(0);
    expect(res.summary.worksTotal).toBe(0);
    expect(res.summary.margin).toBeUndefined();
    expect(res.history[0]?.isWarrantyRepair).toBe(true);
    expect(res.history[0]?.warrantyDays).toBe(45);
  });

  it("exportEquipmentHistoryCsv escapes formulas and omits margin columns when includeMargin=false", async () => {
    dbMocks.txQueryOne.mockResolvedValueOnce({
      total: "1",
      units_with_repeats: "0",
      total_repairs: "1",
      issued_repairs: "1",
      active_repairs: "0",
      repeat_warranty_cnt: "0",
      total_ltv: "1500",
      total_works: "1500",
      total_parts_retail: "0",
      total_paid: "1500",
      total_unpaid: "0",
      avg_repair_days: "1.0",
    });

    dbMocks.txQuery.mockResolvedValueOnce([
      {
        equipment_key: "sn:abc123",
        group_kind: "serial",
        equipment_type: "Шуруповерт",
        equipment_brand: "Bosch",
        equipment_model: "=CMD()",
        equipment_serial: "abc123",
        visits_count: 1,
        issued_visits_count: 1,
        active_visits_count: 0,
        rejected_visits_count: 0,
        warranty_repairs_count: 0,
        repeat_within_warranty_count: 0,
        first_received_at: "2026-12-01T10:00:00.000Z",
        last_received_at: "2026-12-01T10:00:00.000Z",
        last_delivered_at: "2026-12-02T10:00:00.000Z",
        last_order_id: "ord-1",
        last_ticket_number: "№0010",
        last_status: "issued",
        last_payment_status: "paid",
        last_defect_description: "+calc",
        last_malfunctions: [],
        last_works_summary: "Замена щёток",
        last_master_name: "Мастер",
        last_days_since_prev_delivery: null,
        active_warranty_until: null,
        customer_id: "cust-1",
        customer_name: "Иван",
        customer_phone: "+79001112233",
        customer_company_name: null,
        owners_count: 1,
        previous_owners: [],
        works_total: "1500",
        parts_retail_total: "0",
        ltv_total: "1500",
        paid_total: "1500",
        unpaid_total: "0",
        parts_cost_total: "500",
        margin: "1000",
        avg_repair_days: "1.0",
      },
    ]);

    const csv = await service.exportEquipmentHistoryCsv(
      tenantId,
      "units",
      { limit: 2000, offset: 0 },
      false,
    );

    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).not.toContain("Маржа (₽)");
    expect(csv).toContain("\"'=CMD()\"");
    expect(csv).toContain("\"'+calc\"");
  });
});
