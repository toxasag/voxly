import type { QueryResultRow } from "pg";
import { query, queryOne, type SqlParam, type TransactionClient } from "../../db/client.js";
import type { RepairPaymentStatus } from "../repairs/repairs.types.js";

export interface QueryRunner {
  query<T extends QueryResultRow = QueryResultRow>(sql: string, params?: SqlParam[]): Promise<T[]>;
  queryOne<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: SqlParam[],
  ): Promise<T | null>;
}

const defaultRunner: QueryRunner = {
  query: (sql, params) => query(sql, params),
  queryOne: (sql, params) => queryOne(sql, params),
};

export interface RepairBillableSourceItem {
  kind: "work" | "part";
  id: string;
  repairOrderId: string;
  ticketNumber: string;
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface UnbilledItemLine {
  item: RepairBillableSourceItem;
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  source: "repair_work" | "repair_part";
  sourceLabel: string;
  billedQuantity: number;
  billedUnitPrice: number;
  billedAmount: number;
}

export interface LegacyItemPoolEntry {
  key: string;
  remainingQty: number;
  remainingAmount: number;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function legacyMatchKey(
  source: "repair_work" | "repair_part",
  description: string,
  unitPrice: number,
): string {
  return `${source}::${description.trim().toLowerCase()}::${round2(unitPrice).toFixed(2)}`;
}

/**
 * Вычисляет непокрытый остаток по одной позиции наряда (работе или запчасти)
 * с учётом уже выставленных и оплаченных счетов.
 */
export function computeItemUnbilledDelta(
  item: RepairBillableSourceItem,
  coveredQty: number,
  coveredAmount: number,
): UnbilledItemLine | null {
  const currentTotal = round2(item.quantity * item.unitPrice);
  const remainingAmount = round2(currentTotal - coveredAmount);
  if (remainingAmount <= 0.01) {
    return null;
  }

  const source: "repair_work" | "repair_part" =
    item.kind === "work" ? "repair_work" : "repair_part";

  if (coveredAmount <= 0.01 && coveredQty <= 0.0001) {
    return {
      item,
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      amount: currentTotal,
      source,
      sourceLabel: item.ticketNumber,
      billedQuantity: item.quantity,
      billedUnitPrice: item.unitPrice,
      billedAmount: currentTotal,
    };
  }

  const expectedCoveredAtSamePrice = round2(coveredQty * item.unitPrice);
  if (
    item.quantity > coveredQty &&
    Math.abs(coveredAmount - expectedCoveredAtSamePrice) <= 0.01
  ) {
    const deltaQty = round3(item.quantity - coveredQty);
    const deltaAmount = round2(deltaQty * item.unitPrice);
    if (deltaAmount <= 0.01) return null;
    return {
      item,
      description: item.description,
      quantity: deltaQty,
      unitPrice: item.unitPrice,
      amount: deltaAmount,
      source,
      sourceLabel: item.ticketNumber,
      billedQuantity: deltaQty,
      billedUnitPrice: item.unitPrice,
      billedAmount: deltaAmount,
    };
  }

  const deltaQty = Math.max(0, round3(item.quantity - coveredQty));
  return {
    item,
    description: `Доплата: ${item.description}`,
    quantity: 1,
    unitPrice: remainingAmount,
    amount: remainingAmount,
    source,
    sourceLabel: item.ticketNumber,
    billedQuantity: deltaQty,
    billedUnitPrice: remainingAmount,
    billedAmount: remainingAmount,
  };
}

/**
 * Возвращает непокрытые активными счетами позиции (работы и запчасти) для списка нарядов.
 * Поддерживает как точные аллокации (`invoice_item_allocations`), так и legacy-счета до 0144
 * через сопоставление по `(source, description, unit_price)`.
 */
export async function getUnbilledRepairItemsForOrders(
  tenantId: string,
  repairOrderIds: string[],
  runner: QueryRunner = defaultRunner,
): Promise<{
  lines: UnbilledItemLine[];
  unbilledByOrder: Map<string, number>;
  totalByOrder: Map<string, number>;
}> {
  const lines: UnbilledItemLine[] = [];
  const unbilledByOrder = new Map<string, number>();
  const totalByOrder = new Map<string, number>();

  if (repairOrderIds.length === 0) {
    return { lines, unbilledByOrder, totalByOrder };
  }

  const orders = await runner.query<{ id: string; ticket_number: string }>(
    `SELECT id, ticket_number
     FROM repair_orders
     WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL
     ORDER BY created_at ASC`,
    [tenantId, repairOrderIds],
  );
  if (orders.length === 0) {
    return { lines, unbilledByOrder, totalByOrder };
  }

  const works = await runner.query<{
    id: string;
    repair_order_id: string;
    description: string;
    cost: string;
    quantity: string | number | null;
    unit_price: string | number | null;
  }>(
    `SELECT id, repair_order_id, description, cost, quantity, unit_price
     FROM repair_works
     WHERE tenant_id = $1 AND repair_order_id = ANY($2::uuid[])
     ORDER BY created_at ASC, id ASC`,
    [tenantId, repairOrderIds],
  );

  const parts = await runner.query<{
    id: string;
    repair_order_id: string;
    name: string;
    quantity: string | number;
    retail_price: string;
  }>(
    `SELECT id, repair_order_id, name, quantity, retail_price
     FROM repair_parts
     WHERE tenant_id = $1 AND repair_order_id = ANY($2::uuid[])
     ORDER BY created_at ASC, id ASC`,
    [tenantId, repairOrderIds],
  );

  // Точные аллокации из invoice_item_allocations по активным счетам
  const workAllocs = await runner.query<{
    repair_work_id: string;
    qty: string;
    amount: string;
  }>(
    `SELECT a.repair_work_id,
            COALESCE(SUM(a.billed_quantity), 0)::text AS qty,
            COALESCE(SUM(a.billed_amount), 0)::text AS amount
     FROM invoice_item_allocations a
     JOIN invoices i ON i.id = a.invoice_id
     WHERE a.tenant_id = $1
       AND a.repair_order_id = ANY($2::uuid[])
       AND a.repair_work_id IS NOT NULL
       AND i.tenant_id = $1
       AND i.deleted_at IS NULL
       AND i.status <> 'cancelled'
       AND COALESCE(i.document_type, 'invoice') <> 'proposal'
     GROUP BY a.repair_work_id`,
    [tenantId, repairOrderIds],
  );

  const partAllocs = await runner.query<{
    repair_part_id: string;
    qty: string;
    amount: string;
  }>(
    `SELECT a.repair_part_id,
            COALESCE(SUM(a.billed_quantity), 0)::text AS qty,
            COALESCE(SUM(a.billed_amount), 0)::text AS amount
     FROM invoice_item_allocations a
     JOIN invoices i ON i.id = a.invoice_id
     WHERE a.tenant_id = $1
       AND a.repair_order_id = ANY($2::uuid[])
       AND a.repair_part_id IS NOT NULL
       AND i.tenant_id = $1
       AND i.deleted_at IS NULL
       AND i.status <> 'cancelled'
       AND COALESCE(i.document_type, 'invoice') <> 'proposal'
     GROUP BY a.repair_part_id`,
    [tenantId, repairOrderIds],
  );

  const workCoveredMap = new Map(
    workAllocs.map((r) => [
      r.repair_work_id,
      { qty: Number(r.qty), amount: Number(r.amount) },
    ]),
  );
  const partCoveredMap = new Map(
    partAllocs.map((r) => [
      r.repair_part_id,
      { qty: Number(r.qty), amount: Number(r.amount) },
    ]),
  );

  // Legacy-счета (без записей в invoice_item_allocations), привязанные к нарядам
  const legacyInvoices = await runner.query<{
    invoice_id: string;
    repair_order_id: string;
  }>(
    `SELECT DISTINCT i.id AS invoice_id, l.repair_order_id
     FROM invoices i
     JOIN (
       SELECT invoice_id, repair_order_id FROM invoice_repair_orders WHERE tenant_id = $1
       UNION
       SELECT id AS invoice_id, repair_order_id FROM invoices WHERE tenant_id = $1 AND repair_order_id IS NOT NULL
     ) l ON l.invoice_id = i.id
     WHERE i.tenant_id = $1
       AND l.repair_order_id = ANY($2::uuid[])
       AND i.deleted_at IS NULL
       AND i.status <> 'cancelled'
       AND COALESCE(i.document_type, 'invoice') <> 'proposal'
       AND NOT EXISTS (
         SELECT 1 FROM invoice_item_allocations a
         WHERE a.tenant_id = $1 AND a.invoice_id = i.id
       )`,
    [tenantId, repairOrderIds],
  );

  const legacyPool = new Map<string, LegacyItemPoolEntry>();
  if (legacyInvoices.length > 0) {
    const legacyInvoiceIds = Array.from(new Set(legacyInvoices.map((r) => r.invoice_id)));
    const legacyItems = await runner.query<{
      description: string;
      quantity: string | number;
      unit_price: string | number;
      total: string | number;
      source: string;
    }>(
      `SELECT description, quantity, unit_price, total, source
       FROM invoice_items
       WHERE invoice_id = ANY($1::uuid[])
       ORDER BY created_at ASC`,
      [legacyInvoiceIds],
    );
    for (const li of legacyItems) {
      const src = li.source === "repair_part" ? "repair_part" : "repair_work";
      const key = legacyMatchKey(src, li.description, Number(li.unit_price));
      const existing = legacyPool.get(key);
      const qty = Number(li.quantity || 0);
      const amt = Number(li.total || 0);
      if (existing) {
        existing.remainingQty = round3(existing.remainingQty + qty);
        existing.remainingAmount = round2(existing.remainingAmount + amt);
      } else {
        legacyPool.set(key, {
          key,
          remainingQty: round3(qty),
          remainingAmount: round2(amt),
        });
      }
    }
  }

  const orderHasLegacyInvoice = new Set(legacyInvoices.map((r) => r.repair_order_id));

  for (const order of orders) {
    let orderTotal = 0;
    let orderUnbilled = 0;

    const orderWorks = works.filter((w) => w.repair_order_id === order.id);
    const orderParts = parts.filter((pt) => pt.repair_order_id === order.id);

    const sourceItems: RepairBillableSourceItem[] = [
      ...orderWorks.map((w) => ({
        kind: "work" as const,
        id: w.id,
        repairOrderId: order.id,
        ticketNumber: order.ticket_number,
        description: w.description,
        quantity: Number(w.quantity || 1),
        unitPrice: Number(w.unit_price != null ? w.unit_price : w.cost),
      })),
      ...orderParts.map((pt) => ({
        kind: "part" as const,
        id: pt.id,
        repairOrderId: order.id,
        ticketNumber: order.ticket_number,
        description: pt.name,
        quantity: Number(pt.quantity || 1),
        unitPrice: Number(pt.retail_price),
      })),
    ];

    for (const item of sourceItems) {
      const lineTotal = round2(item.quantity * item.unitPrice);
      orderTotal = round2(orderTotal + lineTotal);

      const alloc =
        item.kind === "work"
          ? workCoveredMap.get(item.id)
          : partCoveredMap.get(item.id);
      let coveredQty = alloc?.qty ?? 0;
      let coveredAmount = alloc?.amount ?? 0;

      if (coveredAmount < lineTotal && orderHasLegacyInvoice.has(order.id)) {
        const src: "repair_work" | "repair_part" =
          item.kind === "work" ? "repair_work" : "repair_part";
        const key = legacyMatchKey(src, item.description, item.unitPrice);
        const poolEntry = legacyPool.get(key);
        if (poolEntry && poolEntry.remainingQty > 0.0001) {
          const needQty = Math.max(0, round3(item.quantity - coveredQty));
          const takeQty = Math.min(needQty, poolEntry.remainingQty);
          const takeAmount = round2(takeQty * item.unitPrice);
          poolEntry.remainingQty = round3(poolEntry.remainingQty - takeQty);
          poolEntry.remainingAmount = round2(
            Math.max(0, poolEntry.remainingAmount - takeAmount),
          );
          coveredQty = round3(coveredQty + takeQty);
          coveredAmount = round2(coveredAmount + takeAmount);
        }
      }

      const delta = computeItemUnbilledDelta(item, coveredQty, coveredAmount);
      if (delta) {
        lines.push(delta);
        orderUnbilled = round2(orderUnbilled + delta.amount);
      }
    }

    totalByOrder.set(order.id, orderTotal);
    unbilledByOrder.set(order.id, orderUnbilled);
  }

  return { lines, unbilledByOrder, totalByOrder };
}

/**
 * Пересчитывает `repair_orders.payment_status` с учётом оплаченных/открытых счетов
 * и добавленных/изменённых позиций наряда.
 */
export async function recalculateRepairPaymentStatus(
  tenantId: string,
  repairOrderId: string,
  runner: QueryRunner | TransactionClient = defaultRunner,
): Promise<RepairPaymentStatus> {
  const order = await runner.queryOne<{
    id: string;
    payment_status: string;
    estimated_cost: string | number;
    final_cost: string | number | null;
  }>(
    `SELECT id, payment_status, estimated_cost, final_cost
     FROM repair_orders
     WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, repairOrderId],
  );
  if (!order) return "unpaid";

  const linkedInvoices = await runner.query<{ id: string; status: string }>(
    `SELECT DISTINCT i.id, i.status
     FROM invoices i
     JOIN (
       SELECT invoice_id, repair_order_id FROM invoice_repair_orders WHERE tenant_id = $1
       UNION
       SELECT id AS invoice_id, repair_order_id FROM invoices WHERE tenant_id = $1 AND repair_order_id IS NOT NULL
     ) l ON l.invoice_id = i.id
     WHERE i.tenant_id = $1
       AND l.repair_order_id = $2
       AND i.deleted_at IS NULL
       AND i.status <> 'cancelled'
       AND COALESCE(i.document_type, 'invoice') <> 'proposal'`,
    [tenantId, repairOrderId],
  );

  if (linkedInvoices.length === 0) {
    const nextStatus: RepairPaymentStatus =
      order.payment_status === "paid" ? "paid" : "unpaid";
    if (order.payment_status !== nextStatus) {
      await runner.query(
        `UPDATE repair_orders SET payment_status = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
        [tenantId, repairOrderId, nextStatus],
      );
    }
    return nextStatus;
  }

  // Если у наряда есть legacy-счёт, связанный с несколькими нарядами, вычисляем покрытие
  // по всему набору связанных нарядов в правильном порядке `created_at ASC`,
  // чтобы квоты из legacy-счёта распределялись консистентно.
  const allLinkedOrderIdsRows = await runner.query<{ repair_order_id: string }>(
    `SELECT DISTINCT repair_order_id
     FROM (
       SELECT repair_order_id FROM invoice_repair_orders WHERE tenant_id = $1 AND invoice_id = ANY($2::uuid[])
       UNION
       SELECT repair_order_id FROM invoices WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND repair_order_id IS NOT NULL
     ) t`,
    [tenantId, linkedInvoices.map((i) => i.id)],
  );
  const scopeOrderIds = Array.from(
    new Set([repairOrderId, ...allLinkedOrderIdsRows.map((r) => r.repair_order_id)]),
  );

  const { unbilledByOrder } = await getUnbilledRepairItemsForOrders(
    tenantId,
    scopeOrderIds,
    runner,
  );
  const unbilledTotal = unbilledByOrder.get(repairOrderId) ?? 0;

  const hasPaidInvoice = linkedInvoices.some((i) => i.status === "paid");
  const hasOpenInvoice = linkedInvoices.some((i) => i.status !== "paid");

  let nextStatus: RepairPaymentStatus;
  if (hasPaidInvoice) {
    nextStatus = unbilledTotal > 0.01 || hasOpenInvoice ? "partial" : "paid";
  } else if (hasOpenInvoice) {
    nextStatus = "invoiced";
  } else {
    nextStatus = "unpaid";
  }

  if (order.payment_status !== nextStatus) {
    await runner.query(
      `UPDATE repair_orders SET payment_status = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
      [tenantId, repairOrderId, nextStatus],
    );
  }

  return nextStatus;
}
