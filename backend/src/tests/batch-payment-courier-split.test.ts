import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  COURIER_DESCRIPTION_SQL_CONDITION,
  isCourierWorkDescription,
  pickIncomeCategoryByRole,
  splitRepairPaymentAmounts,
  type IncomeCategoryOption,
} from "../modules/finance/repair-payment-split.js";
import { FinanceService } from "../modules/finance/finance.service.js";
import { InvoicesService } from "../modules/finance/invoices.service.js";

const mockTxQuery = vi.fn();
const mockTxQueryOne = vi.fn();
const mockTxQueryOneOrThrow = vi.fn();
const mockSyncDealCompletion = vi.fn().mockResolvedValue(undefined);

vi.mock("../db/client.js", () => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  queryOneOrThrow: vi.fn(),
  runWithPlatformScope: (fn: () => Promise<unknown>) => fn(),
  withTenant: (_tenantId: string, fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      query: (...args: unknown[]) => mockTxQuery(...args),
      queryOne: (...args: unknown[]) => mockTxQueryOne(...args),
      queryOneOrThrow: (...args: unknown[]) => mockTxQueryOneOrThrow(...args),
    }),
}));

vi.mock("../modules/crm/deals/deals.service.js", () => ({
  dealsService: {
    syncDealCompletionFromRepairs: (...args: unknown[]) => mockSyncDealCompletion(...args),
  },
}));

vi.mock("../modules/finance/invoice-allocations.service.js", () => ({
  getUnbilledRepairItemsForOrders: vi.fn().mockResolvedValue({ unbilledByOrder: new Map() }),
  recalculateRepairPaymentStatus: vi.fn().mockResolvedValue(undefined),
}));

const TENANT_ID = "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58";
const ACCOUNT_ID = "0c43c521-0314-482e-b7f5-9afb8cc2ad38";
const DEAL_ID = "b35d8563-1345-41e0-b351-fc14a3e47f74";
const ORDER_0074_ID = "60dcbe4b-8670-406b-835c-4418105ddb69";
const ORDER_0075_ID = "e11c9ddc-cb00-4980-9827-e99f87e86e48";
const ORDER_0034_ID = "dc43ef29-ea29-4989-a506-2633b627076c";

const CAT_COURIER: IncomeCategoryOption = {
  id: "e9d5cd7d-a2aa-4cfc-8bee-bc1a061203bd",
  name: "Курьерские услуги",
};
const CAT_WORKS: IncomeCategoryOption = {
  id: "d7dd5e29-b1ba-4047-939e-7e754e4407e5",
  name: "Оплата выполненных работ",
};
const CAT_PARTS: IncomeCategoryOption = {
  id: "59f66d22-f6e2-495c-b01b-34310a7f6042",
  name: "Продажа запчастей",
};
const CAT_EQUIPMENT: IncomeCategoryOption = {
  id: "9698ce2f-7071-4945-ba1a-9b30240e8dcd",
  name: "Продажа оборудования",
};

// Intentional order matching remtoua DB where "Курьерские услуги" precedes "Оплата выполненных работ"
const REMTOUA_INCOME_CATEGORIES: IncomeCategoryOption[] = [
  CAT_COURIER,
  CAT_WORKS,
  CAT_PARTS,
  CAT_EQUIPMENT,
];

describe("repair-payment-split helpers", () => {
  it("распознаёт курьерские услуги и доставку без захвата обычных ремонтных работ", () => {
    expect(isCourierWorkDescription("Услуги курьера")).toBe(true);
    expect(isCourierWorkDescription("Курьерская доставка")).toBe(true);
    expect(isCourierWorkDescription("Доставка до ТК")).toBe(true);
    expect(isCourierWorkDescription("Промывка деталей в ультразвуковой ванне")).toBe(false);
    expect(isCourierWorkDescription("")).toBe(false);
    expect(isCourierWorkDescription(null)).toBe(false);
    expect(COURIER_DESCRIPTION_SQL_CONDITION).toContain("(курьер|доставк)");
  });

  it("выбирает статьи по ролям и не отдаёт 'Курьерские услуги' под роль works", () => {
    expect(pickIncomeCategoryByRole(REMTOUA_INCOME_CATEGORIES, "courier")?.id).toBe(CAT_COURIER.id);
    expect(pickIncomeCategoryByRole(REMTOUA_INCOME_CATEGORIES, "works")?.id).toBe(CAT_WORKS.id);
    expect(pickIncomeCategoryByRole(REMTOUA_INCOME_CATEGORIES, "parts")?.id).toBe(CAT_PARTS.id);

    // Even when only "Услуги" vs "Курьерские услуги" exist, works must skip courier
    const minimal: IncomeCategoryOption[] = [
      { id: "c1", name: "Курьерские услуги" },
      { id: "c2", name: "Услуги сервиса" },
    ];
    expect(pickIncomeCategoryByRole(minimal, "works")?.id).toBe("c2");
    expect(pickIncomeCategoryByRole(minimal, "courier")?.id).toBe("c1");
  });

  it("разносит полную и частичную оплату без потери копеек", () => {
    // Exact 3-way split (№0074)
    expect(
      splitRepairPaymentAmounts({
        worksTotal: 3600,
        partsTotal: 1400,
        courierTotal: 4000,
        remainingToCharge: 9000,
      }),
    ).toEqual({ effWorks: 3600, effParts: 1400, effCourier: 4000 });

    // Only courier + parts (№0034)
    expect(
      splitRepairPaymentAmounts({
        worksTotal: 0,
        partsTotal: 6500,
        courierTotal: 5000,
        remainingToCharge: 11500,
      }),
    ).toEqual({ effWorks: 0, effParts: 6500, effCourier: 5000 });

    // Repeating decimals partial payment (1000 across 3 equal buckets = 333.33 + 333.33 + 333.34 = 1000)
    const partial = splitRepairPaymentAmounts({
      worksTotal: 3000,
      partsTotal: 3000,
      courierTotal: 3000,
      remainingToCharge: 1000,
    });
    expect(partial).toEqual({ effWorks: 333.33, effParts: 333.33, effCourier: 333.34 });
    expect(
      Math.round((partial.effWorks + partial.effParts + partial.effCourier) * 100),
    ).toBe(100000);
  });
});

describe("FinanceService.batchPayment: разделение Работы / Запчасти / Курьерские услуги", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function setupBatchMocks(ordersData: Array<{
    id: string;
    ticket_number: string;
    works_total: number;
    courier_total: number;
    parts_total: number;
  }>): Array<{
    categoryId: string | null;
    categoryName: string;
    amount: number;
    description: string;
    orderId: string;
  }> {
    const insertedTxs: Array<{
      categoryId: string | null;
      categoryName: string;
      amount: number;
      description: string;
      orderId: string;
    }> = [];

    mockTxQueryOne.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes("FROM cash_accounts")) {
        return {
          id: ACCOUNT_ID,
          name: "Касса (нал)",
          currency: "RUB",
          balance: "0",
          is_default: true,
        };
      }
      if (sql.includes("FROM finance_categories") && sql.includes("WHERE tenant_id = $1 AND id = $2")) {
        const id = params[1] as string;
        return REMTOUA_INCOME_CATEGORIES.find((c) => c.id === id) ?? null;
      }
      if (sql.includes("FROM repair_works")) {
        const orderId = params[1] as string;
        const found = ordersData.find((o) => o.id === orderId);
        return {
          works_total: String(found?.works_total ?? 0),
          courier_total: String(found?.courier_total ?? 0),
        };
      }
      if (sql.includes("FROM repair_parts")) {
        const orderId = params[1] as string;
        const found = ordersData.find((o) => o.id === orderId);
        return { total: String(found?.parts_total ?? 0) };
      }
      if (sql.includes("AS paid")) {
        return { paid: "0" };
      }
      return null;
    });

    mockTxQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes("FROM finance_categories") && sql.includes("type = 'income'")) {
        return REMTOUA_INCOME_CATEGORIES;
      }
      if (sql.includes("FROM repair_orders ro")) {
        return ordersData.map((o) => ({
          id: o.id,
          ticket_number: o.ticket_number,
          deal_id: DEAL_ID,
          customer_name: "Рожков Роман",
          customer_phone: "+79000000000",
          estimated_cost: o.works_total + o.courier_total + o.parts_total,
          final_cost: o.works_total + o.courier_total + o.parts_total,
        }));
      }
      if (sql.includes("INSERT INTO transactions")) {
        insertedTxs.push({
          categoryId: params[2] as string | null,
          categoryName: params[3] as string,
          amount: params[4] as number,
          description: params[6] as string,
          orderId: params[9] as string,
        });
        return [];
      }
      return [];
    });

    return insertedTxs;
  }

  it("разносит акты №0074 (Работы+Запчасти+Курьер) и №0075 (Работы+Запчасти) ровно на 5 операций на 12 800 ₽", async () => {
    const insertedTxs = setupBatchMocks([
      {
        id: ORDER_0074_ID,
        ticket_number: "№0074",
        works_total: 3600,
        courier_total: 4000,
        parts_total: 1400,
      },
      {
        id: ORDER_0075_ID,
        ticket_number: "№0075",
        works_total: 3600,
        courier_total: 0,
        parts_total: 200,
      },
    ]);

    const finance = new FinanceService();
    const res = await finance.batchPayment(TENANT_ID, "user-1", {
      repair_order_ids: [ORDER_0074_ID, ORDER_0075_ID],
      cash_account_id: ACCOUNT_ID,
      category_id: CAT_WORKS.id,
      works_category_id: CAT_WORKS.id,
      parts_category_id: CAT_PARTS.id,
      courier_category_id: CAT_COURIER.id,
      split_works_and_parts: true,
    });

    expect(res).toEqual({
      success: true,
      totalPaid: 12800,
      count: 2,
      transactionsCount: 5,
    });
    expect(insertedTxs).toEqual([
      {
        categoryId: CAT_WORKS.id,
        categoryName: "Оплата выполненных работ",
        amount: 3600,
        description: "Оплата работ по акту №0074",
        orderId: ORDER_0074_ID,
      },
      {
        categoryId: CAT_PARTS.id,
        categoryName: "Продажа запчастей",
        amount: 1400,
        description: "Оплата запчастей по акту №0074",
        orderId: ORDER_0074_ID,
      },
      {
        categoryId: CAT_COURIER.id,
        categoryName: "Курьерские услуги",
        amount: 4000,
        description: "Оплата курьерских услуг по акту №0074",
        orderId: ORDER_0074_ID,
      },
      {
        categoryId: CAT_WORKS.id,
        categoryName: "Оплата выполненных работ",
        amount: 3600,
        description: "Оплата работ по акту №0075",
        orderId: ORDER_0075_ID,
      },
      {
        categoryId: CAT_PARTS.id,
        categoryName: "Продажа запчастей",
        amount: 200,
        description: "Оплата запчастей по акту №0075",
        orderId: ORDER_0075_ID,
      },
    ]);
  });

  it("кейс №0034 (0 работ, 5000 курьер, 6500 запчасти): создаёт 2 операции без транзакции на работы", async () => {
    const insertedTxs = setupBatchMocks([
      {
        id: ORDER_0034_ID,
        ticket_number: "№0034",
        works_total: 0,
        courier_total: 5000,
        parts_total: 6500,
      },
    ]);

    const finance = new FinanceService();
    const res = await finance.batchPayment(TENANT_ID, "user-1", {
      repair_order_ids: [ORDER_0034_ID],
      cash_account_id: ACCOUNT_ID,
      category_id: CAT_WORKS.id,
      split_works_and_parts: true,
    });

    expect(res).toEqual({
      success: true,
      totalPaid: 11500,
      count: 1,
      transactionsCount: 2,
    });
    expect(insertedTxs).toEqual([
      {
        categoryId: CAT_PARTS.id,
        categoryName: "Продажа запчастей",
        amount: 6500,
        description: "Оплата запчастей по акту №0034",
        orderId: ORDER_0034_ID,
      },
      {
        categoryId: CAT_COURIER.id,
        categoryName: "Курьерские услуги",
        amount: 5000,
        description: "Оплата курьерских услуг по акту №0034",
        orderId: ORDER_0034_ID,
      },
    ]);
  });

  it("при split_works_and_parts = false создаёт одну операцию по default category", async () => {
    const insertedTxs = setupBatchMocks([
      {
        id: ORDER_0074_ID,
        ticket_number: "№0074",
        works_total: 3600,
        courier_total: 4000,
        parts_total: 1400,
      },
    ]);

    const finance = new FinanceService();
    const res = await finance.batchPayment(TENANT_ID, "user-1", {
      repair_order_ids: [ORDER_0074_ID],
      cash_account_id: ACCOUNT_ID,
      category_id: CAT_WORKS.id,
      split_works_and_parts: false,
    });

    expect(res.transactionsCount).toBe(1);
    expect(res.totalPaid).toBe(9000);
    expect(insertedTxs).toEqual([
      {
        categoryId: CAT_WORKS.id,
        categoryName: "Оплата выполненных работ",
        amount: 9000,
        description: "Оплата по акту №0074",
        orderId: ORDER_0074_ID,
      },
    ]);
  });
});

describe("InvoicesService.markPaid: разделение курьерских услуг при оплате счёта", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("разносит позиции счёта (работы, курьер, запчасти) на 3 статьи доходов", async () => {
    const invoiceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const insertedTxs: Array<{ categoryId: string | null; categoryName: string; amount: number }> = [];

    const invoiceRow = {
      id: invoiceId,
      invoice_number: "СЧ-0074",
      issuer_organization_id: null,
      issuer_snapshot: null,
      company_id: null,
      company_name: "",
      company_inn: "",
      company_address: "",
      contact_name: "Рожков Роман",
      contact_phone: "+79000000000",
      deal_id: DEAL_ID,
      repair_order_id: ORDER_0074_ID,
      status: "sent",
      document_type: "invoice",
      vat_mode: "none",
      vat_rate: "0",
      vat_amount: "0",
      subtotal: "9000",
      total: "9000",
      currency: "RUB",
      issue_date: new Date("2026-12-16T10:00:00Z"),
      due_date: null,
      paid_at: null,
      paid_account_id: null,
      notes: "",
      elba_bill_id: null,
      elba_sync_status: null,
      elba_sync_error: null,
      elba_synced_at: null,
      created_at: new Date("2026-12-16T10:00:00Z"),
      updated_at: new Date("2026-12-16T10:00:00Z"),
    };

    mockTxQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM invoices WHERE tenant_id=$1 AND id=$2")) {
        return invoiceRow;
      }
      if (sql.includes("FROM cash_accounts")) {
        return { id: ACCOUNT_ID, currency: "RUB" };
      }
      return null;
    });

    mockTxQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes("FROM invoice_items")) {
        return [
          {
            id: "i1",
            description: "ТО и чистка",
            quantity: 1,
            unit_price: 3600,
            total: 3600,
            source: "repair_work",
          },
          {
            id: "i2",
            description: "Услуги курьера",
            quantity: 2,
            unit_price: 2000,
            total: 4000,
            source: "repair_work",
          },
          {
            id: "i3",
            description: "Винт М5х8",
            quantity: 1,
            unit_price: 1400,
            total: 1400,
            source: "repair_part",
          },
        ];
      }
      if (sql.includes("FROM finance_categories")) {
        return REMTOUA_INCOME_CATEGORIES;
      }
      if (sql.includes("INSERT INTO transactions")) {
        insertedTxs.push({
          categoryId: params[2] as string | null,
          categoryName: params[3] as string,
          amount: params[4] as number,
        });
        return [];
      }
      if (sql.includes("FROM invoice_repair_orders")) {
        return [];
      }
      if (sql.includes("SELECT DISTINCT deal_id FROM repair_orders")) {
        return [{ deal_id: DEAL_ID }];
      }
      return [];
    });

    const invoicesService = new InvoicesService();
    // Mock post-commit refetch in invoicesService.get if markPaid calls this.get
    vi.spyOn(invoicesService, "get").mockResolvedValue({} as never);

    await invoicesService.markPaid(TENANT_ID, "user-1", invoiceId, {
      account_id: ACCOUNT_ID,
    });

    expect(insertedTxs).toEqual([
      {
        categoryId: CAT_WORKS.id,
        categoryName: "Оплата выполненных работ",
        amount: 3600,
      },
      {
        categoryId: CAT_PARTS.id,
        categoryName: "Продажа запчастей",
        amount: 1400,
      },
      {
        categoryId: CAT_COURIER.id,
        categoryName: "Курьерские услуги",
        amount: 4000,
      },
    ]);
  });
});
