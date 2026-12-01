import { describe, expect, it } from "vitest";
import {
  computeItemUnbilledDelta,
  legacyMatchKey,
  recalculateRepairPaymentStatus,
  type QueryRunner,
  type RepairBillableSourceItem,
} from "../modules/finance/invoice-allocations.service.js";

function makeWorkItem(overrides: Partial<RepairBillableSourceItem> = {}): RepairBillableSourceItem {
  return {
    kind: "work",
    id: "11111111-1111-4111-8111-111111111111",
    repairOrderId: "22222222-2222-4222-8222-222222222222",
    ticketNumber: "№0036",
    description: "Промывка деталей в ультразвуковой ванне",
    quantity: 1,
    unitPrice: 1600,
    ...overrides,
  };
}

describe("computeItemUnbilledDelta", () => {
  it("включает новую позицию целиком, если она ещё не выставлялась", () => {
    const item = makeWorkItem({ quantity: 2, unitPrice: 1500 });
    const delta = computeItemUnbilledDelta(item, 0, 0);

    expect(delta).not.toBeNull();
    expect(delta?.quantity).toBe(2);
    expect(delta?.unitPrice).toBe(1500);
    expect(delta?.amount).toBe(3000);
    expect(delta?.description).toBe(item.description);
  });

  it("исключает полностью оплаченную позицию", () => {
    const item = makeWorkItem({ quantity: 2, unitPrice: 1500 });
    const delta = computeItemUnbilledDelta(item, 2, 3000);

    expect(delta).toBeNull();
  });

  it("выставляет только прирост количества при неизменной цене", () => {
    const item = makeWorkItem({ kind: "part", description: "Поршень DCCN40", quantity: 3, unitPrice: 5000 });
    const delta = computeItemUnbilledDelta(item, 1, 5000);

    expect(delta).not.toBeNull();
    expect(delta?.quantity).toBe(2);
    expect(delta?.unitPrice).toBe(5000);
    expect(delta?.amount).toBe(10000);
    expect(delta?.source).toBe("repair_part");
  });

  it("выставляет доплату на разницу при увеличении цены позиции", () => {
    const item = makeWorkItem({ quantity: 1, unitPrice: 2500 });
    const delta = computeItemUnbilledDelta(item, 1, 1600);

    expect(delta).not.toBeNull();
    expect(delta?.description).toBe("Доплата: Промывка деталей в ультразвуковой ванне");
    expect(delta?.quantity).toBe(1);
    expect(delta?.unitPrice).toBe(900);
    expect(delta?.amount).toBe(900);
  });

  it("не уводит счёт в минус при снижении цены ниже уже оплаченного", () => {
    const item = makeWorkItem({ quantity: 1, unitPrice: 1200 });
    const delta = computeItemUnbilledDelta(item, 1, 1600);

    expect(delta).toBeNull();
  });

  it("строит консистентный ключ для legacy-сопоставления", () => {
    expect(legacyMatchKey("repair_part", "  Поршень  ", 5000)).toBe("repair_part::поршень::5000.00");
  });
});

describe("recalculateRepairPaymentStatus", () => {
  it("переводит оплаченный наряд в partial, если добавлена новая неоплаченная запчасть", async () => {
    const updates: unknown[][] = [];
    const runner: QueryRunner = {
      async query<T>(sql: string, params?: unknown[]): Promise<T[]> {
        if (sql.includes("UPDATE repair_orders")) {
          updates.push(params ?? []);
          return [] as T[];
        }
        if (sql.includes("FROM invoices i") && sql.includes("SELECT DISTINCT i.id, i.status")) {
          return [{ id: "inv-1", status: "paid" }] as T[];
        }
        if (sql.includes("SELECT DISTINCT repair_order_id")) {
          return [{ repair_order_id: "ro-1" }] as T[];
        }
        if (sql.includes("FROM repair_orders") && sql.includes("ticket_number")) {
          return [{ id: "ro-1", ticket_number: "№0036" }] as T[];
        }
        if (sql.includes("FROM repair_works")) {
          return [{ id: "w-1", repair_order_id: "ro-1", description: "Работа", cost: "1000", quantity: 1, unit_price: 1000 }] as T[];
        }
        if (sql.includes("FROM repair_parts")) {
          return [{ id: "p-new", repair_order_id: "ro-1", name: "Новая деталь", quantity: 1, retail_price: "2500" }] as T[];
        }
        if (sql.includes("a.repair_work_id")) {
          return [{ repair_work_id: "w-1", qty: "1", amount: "1000" }] as T[];
        }
        if (sql.includes("a.repair_part_id")) {
          return [] as T[];
        }
        return [] as T[];
      },
      async queryOne<T>(sql: string): Promise<T | null> {
        if (sql.includes("FROM repair_orders")) {
          return { id: "ro-1", payment_status: "paid", estimated_cost: 3500, final_cost: null } as T;
        }
        return null;
      },
    };

    const next = await recalculateRepairPaymentStatus("t-1", "ro-1", runner);
    expect(next).toBe("partial");
    expect(updates).toHaveLength(1);
    expect(updates[0]?.[2]).toBe("partial");
  });

  it("оставляет наряд paid, если все позиции полностью покрыты оплаченным счётом", async () => {
    const updates: unknown[][] = [];
    const runner: QueryRunner = {
      async query<T>(sql: string, params?: unknown[]): Promise<T[]> {
        if (sql.includes("UPDATE repair_orders")) {
          updates.push(params ?? []);
          return [] as T[];
        }
        if (sql.includes("FROM invoices i") && sql.includes("SELECT DISTINCT i.id, i.status")) {
          return [{ id: "inv-1", status: "paid" }] as T[];
        }
        if (sql.includes("SELECT DISTINCT repair_order_id")) {
          return [{ repair_order_id: "ro-1" }] as T[];
        }
        if (sql.includes("FROM repair_orders") && sql.includes("ticket_number")) {
          return [{ id: "ro-1", ticket_number: "№0039" }] as T[];
        }
        if (sql.includes("FROM repair_works")) {
          return [{ id: "w-1", repair_order_id: "ro-1", description: "Работа", cost: "3600", quantity: 1, unit_price: 3600 }] as T[];
        }
        if (sql.includes("FROM repair_parts")) {
          return [{ id: "p-1", repair_order_id: "ro-1", name: "Деталь", quantity: 1, retail_price: "3500" }] as T[];
        }
        if (sql.includes("a.repair_work_id")) {
          return [{ repair_work_id: "w-1", qty: "1", amount: "3600" }] as T[];
        }
        if (sql.includes("a.repair_part_id")) {
          return [{ repair_part_id: "p-1", qty: "1", amount: "3500" }] as T[];
        }
        return [] as T[];
      },
      async queryOne<T>(sql: string): Promise<T | null> {
        if (sql.includes("FROM repair_orders")) {
          return { id: "ro-1", payment_status: "paid", estimated_cost: 7100, final_cost: null } as T;
        }
        return null;
      },
    };

    const next = await recalculateRepairPaymentStatus("t-1", "ro-1", runner);
    expect(next).toBe("paid");
    expect(updates).toHaveLength(0);
  });
});
