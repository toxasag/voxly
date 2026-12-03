import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TransactionClient } from "../db/client.js";
import { WarehouseService } from "../modules/warehouse/warehouse.service.js";

const mockTxQuery = vi.fn();
const mockTxQueryOne = vi.fn();
const mockTxQueryOneOrThrow = vi.fn();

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

describe("WarehouseService.consumeDealItemsInTx (СД-2026-9ECE85)", () => {
  const tenantId = "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58";
  const dealId = "9ece85ce-d44b-4228-9a50-41918d1d94a2";
  const userId = "da64e1e9-6588-4e3f-b090-b743f6c51366";
  const dealItemId = "04a51eca-6b50-4d41-8b46-414eeb0734c9";
  const itemId = "80acb516-9c96-4902-95bb-76879df5b546";

  const makeTx = (): TransactionClient =>
    ({
      query: (...args: unknown[]) => mockTxQuery(...args),
      queryOne: (...args: unknown[]) => mockTxQueryOne(...args),
      queryOneOrThrow: (...args: unknown[]) => mockTxQueryOneOrThrow(...args),
    }) as unknown as TransactionClient;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("списывает дефицитный товар в минус при allow_negative_stock = true и очищает pending purchase_requests без обращения к warehouse_reservations.deal_id", async () => {
    const warehouse = new WarehouseService();

    mockTxQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deals")) {
        return { id: dealId, title: "ремонт тоя заказ" };
      }
      if (sql.includes("FROM warehouse_settings")) {
        return { allow_negative_stock: true };
      }
      if (sql.includes("FROM deal_item_batch_allocations")) {
        return { qty: "0", cost: "0" };
      }
      if (sql.includes("FROM warehouse_items")) {
        return { cost_price: "250.00" };
      }
      return null;
    });

    mockTxQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deal_items")) {
        return [
          {
            id: dealItemId,
            item_id: itemId,
            name: "GSN50 поз.38 Поршневое кольцо 60х0,8",
            sku: "GSN50-38",
            unit: "шт",
            quantity: "4",
            cost_price: "250",
            consumed_at: null,
          },
        ];
      }
      if (sql.includes("FROM warehouse_batches")) {
        return [];
      }
      return [];
    });

    const result = await warehouse.consumeDealItemsInTx(makeTx(), tenantId, dealId, userId);

    expect(result).toEqual({ consumedItemsCount: 1, purchaseRequestsCreated: 0 });

    const allSqlCalls = [
      ...mockTxQuery.mock.calls.map((c) => String(c[0])),
      ...mockTxQueryOne.mock.calls.map((c) => String(c[0])),
    ];

    expect(allSqlCalls.some((sql) => sql.includes("warehouse_reservations") && sql.includes("deal_id"))).toBe(false);
    expect(allSqlCalls.some((sql) => sql.includes("INSERT INTO warehouse_movements"))).toBe(true);
    expect(allSqlCalls.some((sql) => sql.includes("INSERT INTO deal_item_batch_allocations"))).toBe(true);
    expect(allSqlCalls.some((sql) => sql.includes("cost_source = 'negative_stock', consumed_at = now()"))).toBe(true);
    expect(
      allSqlCalls.some(
        (sql) =>
          sql.includes("DELETE FROM purchase_requests") &&
          sql.includes("status = 'pending'") &&
          sql.includes("supplier_order_id IS NULL"),
      ),
    ).toBe(true);
  });

  it("создаёт заявку на закупку при allow_negative_stock = false и нехватки партий", async () => {
    const warehouse = new WarehouseService();

    mockTxQueryOne.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deals")) {
        return { id: dealId, title: "ремонт тоя заказ" };
      }
      if (sql.includes("FROM warehouse_settings")) {
        return { allow_negative_stock: false };
      }
      if (sql.includes("FROM deal_item_batch_allocations")) {
        return { qty: "0", cost: "0" };
      }
      if (sql.includes("FROM warehouse_items")) {
        return { cost_price: "250.00" };
      }
      if (sql.includes("FROM purchase_requests")) {
        return null;
      }
      return null;
    });

    mockTxQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deal_items")) {
        return [
          {
            id: dealItemId,
            item_id: itemId,
            name: "GSN50 поз.38 Поршневое кольцо 60х0,8",
            sku: "GSN50-38",
            unit: "шт",
            quantity: "4",
            cost_price: "250",
            consumed_at: null,
          },
        ];
      }
      if (sql.includes("FROM warehouse_batches")) {
        return [];
      }
      return [];
    });

    const result = await warehouse.consumeDealItemsInTx(makeTx(), tenantId, dealId, userId);

    expect(result).toEqual({ consumedItemsCount: 0, purchaseRequestsCreated: 1 });
  });
});
