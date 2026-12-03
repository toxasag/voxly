import { query, withTenant, type SqlParam, type TransactionClient } from "../../db/client.js";
import { NotFoundError, ValidationError } from "../../plugins/errorHandler.js";
import { financeOrganizationsService } from "../finance/finance-organizations.service.js";
import { financeService } from "../finance/finance.service.js";
import { warehouseService } from "./warehouse.service.js";

export type SalePaymentStatus = "unpaid" | "invoiced" | "partial" | "paid";
export type SaleRealizationStatus = "not_realized" | "partial" | "realized";

export interface WarehouseSaleItemDTO {
  id: string;
  itemType: "product" | "service";
  itemId: string | null;
  name: string;
  sku: string;
  unit: string;
  quantity: number;
  price: number;
  totalAmount: number;
  consumedAt: string | null;
}

export interface WarehouseSaleDTO {
  dealId: string;
  orderNumber: string;
  saleDate: string;
  dealTitle: string;
  dealStageName: string;
  contactId: string | null;
  contactName: string;
  contactPhone: string;
  companyId: string | null;
  companyName: string;
  companyInn: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: string | null;
  invoiceTotal: number;
  paidAmount: number;
  remainingAmount: number;
  paymentStatus: SalePaymentStatus;
  realizationId: string | null;
  realizationNumber: string | null;
  realizationStatus: SaleRealizationStatus;
  realizedAt: string | null;
  notes: string;
  totalAmount: number;
  itemsCount: number;
  consumedItemsCount: number;
  items: WarehouseSaleItemDTO[];
}

export interface ListWarehouseSalesParams {
  page?: number;
  limit?: number;
  search?: string;
  paymentStatus?: string;
  realizationStatus?: string;
}

export interface UpdateWarehouseSaleItemInput {
  id?: string;
  item_type?: "product" | "service";
  item_id?: string | null;
  name: string;
  sku?: string;
  unit?: string;
  quantity: number;
  price: number;
}

export interface CreateWarehouseSalePayload {
  deal_id?: string | null;
  title?: string;
  contact_id?: string | null;
  company_id?: string | null;
  notes?: string;
  realize_now?: boolean;
  items: UpdateWarehouseSaleItemInput[];
}

export interface UpdateWarehouseSalePayload {
  notes?: string;
  items: UpdateWarehouseSaleItemInput[];
}

export interface PayWarehouseSalePayload {
  account_id: string;
  amount: number;
  occurred_at?: string;
  description?: string;
  invoice_id?: string | null;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatMoneyRu(value: number): string {
  return new Intl.NumberFormat("ru-RU", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatDateRu(iso: string | Date | null): string {
  if (!iso) return "—";
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function shortDealOrderNumber(dealId: string, createdAt: Date | string): string {
  const d = createdAt instanceof Date ? createdAt : new Date(createdAt);
  const year = Number.isNaN(d.getTime()) ? new Date().getFullYear() : d.getFullYear();
  return `СД-${year}-${dealId.slice(0, 6).toUpperCase()}`;
}

async function markDealWonInTx(
  tx: TransactionClient,
  tenantId: string,
  dealId: string,
  userId: string | null,
): Promise<void> {
  const deal = await tx.queryOne<{
    id: string;
    pipeline_id: string;
    stage_id: string;
    is_won: boolean;
  }>(
    `SELECT d.id, d.pipeline_id, d.stage_id, COALESCE(s.is_won, false) AS is_won
     FROM deals d
     LEFT JOIN stages s ON s.id = d.stage_id
     WHERE d.tenant_id = $1 AND d.id = $2 AND d.deleted_at IS NULL`,
    [tenantId, dealId],
  );
  if (!deal || deal.is_won) return;

  const wonStage = await tx.queryOne<{ id: string }>(
    `SELECT id
     FROM stages
     WHERE pipeline_id = $1 AND is_won = true
     ORDER BY sort_order ASC
     LIMIT 1`,
    [deal.pipeline_id],
  );
  if (!wonStage) return;

  await tx.query(
    `UPDATE deals
     SET stage_id = $3, status = 'won', closed_at = COALESCE(closed_at, now()), updated_at = now()
     WHERE tenant_id = $1 AND id = $2`,
    [tenantId, dealId, wonStage.id],
  );
  await tx.query(
    `INSERT INTO deal_stage_history (tenant_id, deal_id, from_stage_id, to_stage_id, changed_by)
     VALUES ($1, $2, $3, $4, $5)`,
    [tenantId, dealId, deal.stage_id, wonStage.id, userId],
  );
}

async function generateRealizationNumberInTx(tx: TransactionClient, tenantId: string): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `РН-${year}-`;
  const row = await tx.queryOne<{ max_num: string | null }>(
    `SELECT MAX(
       CASE
         WHEN realization_number ~ $2
         THEN substring(realization_number from '[0-9]+$')::int
         ELSE 0
       END
     )::text AS max_num
     FROM warehouse_realizations
     WHERE tenant_id = $1`,
    [tenantId, `^РН-${year}-[0-9]+$`],
  );
  const next = (parseInt(row?.max_num ?? "0", 10) || 0) + 1;
  return `${prefix}${String(next).padStart(4, "0")}`;
}

async function recalculateDealBudgetInTx(
  tx: TransactionClient,
  tenantId: string,
  dealId: string,
): Promise<void> {
  const row = await tx.queryOne<{ total: string }>(
    `SELECT (
       COALESCE((SELECT SUM(total_amount) FROM deal_items WHERE tenant_id = $1 AND deal_id = $2), 0) +
       COALESCE((
         SELECT SUM(COALESCE(final_cost, NULLIF(estimated_cost, 0), 0))
         FROM repair_orders
         WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL
       ), 0)
     )::text AS total`,
    [tenantId, dealId],
  );
  const total = Math.round((parseFloat(row?.total ?? "0") || 0) * 100) / 100;
  await tx.query(
    `UPDATE deals SET budget = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
    [tenantId, dealId, total],
  );
}

async function rollbackDealItemFifoInTx(
  tx: TransactionClient,
  tenantId: string,
  dealItemId: string,
): Promise<void> {
  const allocs = await tx.query<{
    id: string;
    batch_id: string | null;
    quantity: string | number;
  }>(
    `SELECT id, batch_id, quantity
     FROM deal_item_batch_allocations
     WHERE tenant_id = $1 AND deal_item_id = $2
     FOR UPDATE`,
    [tenantId, dealItemId],
  );

  for (const alloc of allocs) {
    if (alloc.batch_id) {
      const qty = Number(alloc.quantity || 0);
      if (qty > 0) {
        await tx.query(
          `UPDATE warehouse_batches
           SET remaining_quantity = remaining_quantity + $3, updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, alloc.batch_id, qty],
        );
      }
    }
  }

  await tx.query(
    `DELETE FROM deal_item_batch_allocations WHERE tenant_id = $1 AND deal_item_id = $2`,
    [tenantId, dealItemId],
  );

  await tx.query(
    `DELETE FROM warehouse_movements WHERE tenant_id = $1 AND deal_item_id = $2`,
    [tenantId, dealItemId],
  );
}

export class WarehouseSalesService {
  async listSales(
    tenantId: string,
    params: ListWarehouseSalesParams = {},
  ): Promise<{
    items: WarehouseSaleDTO[];
    meta: { total: number; page: number; limit: number; pages: number };
  }> {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 25));
    const offset = (page - 1) * limit;

    const conditions: string[] = [
      `d.tenant_id = $1`,
      `d.deleted_at IS NULL`,
      `(
        EXISTS (
          SELECT 1 FROM deal_items di0
          WHERE di0.tenant_id = d.tenant_id AND di0.deal_id = d.id AND di0.item_type = 'product'
        )
        OR wr.id IS NOT NULL
      )`,
    ];
    const sqlParams: SqlParam[] = [tenantId];

    if (params.search && params.search.trim()) {
      sqlParams.push(`%${params.search.trim()}%`);
      const idx = sqlParams.length;
      conditions.push(`(
        d.title ILIKE $${idx}
        OR COALESCE(ct.name, '') ILIKE $${idx}
        OR COALESCE(ct.phone, '') ILIKE $${idx}
        OR COALESCE(co.name, '') ILIKE $${idx}
        OR COALESCE(wr.realization_number, '') ILIKE $${idx}
        OR EXISTS (
          SELECT 1 FROM invoices inv_s
          WHERE inv_s.tenant_id = d.tenant_id
            AND inv_s.deal_id = d.id
            AND inv_s.deleted_at IS NULL
            AND inv_s.invoice_number ILIKE $${idx}
        )
        OR EXISTS (
          SELECT 1 FROM deal_items di_s
          WHERE di_s.tenant_id = d.tenant_id
            AND di_s.deal_id = d.id
            AND di_s.item_type = 'product'
            AND (di_s.name ILIKE $${idx} OR COALESCE(di_s.sku, '') ILIKE $${idx})
        )
      )`);
    }

    const baseWhere = conditions.join(" AND ");

    const rawRows = await query<{
      deal_id: string;
      deal_title: string;
      deal_created_at: Date | string;
      deal_stage_name: string | null;
      contact_id: string | null;
      contact_name: string | null;
      contact_phone: string | null;
      company_id: string | null;
      company_name: string | null;
      company_inn: string | null;
      realization_id: string | null;
      realization_number: string | null;
      realization_record_status: string | null;
      realized_at: Date | string | null;
      realization_notes: string | null;
      total_amount: string;
      items_count: string;
      consumed_items_count: string;
      latest_invoice_id: string | null;
      latest_invoice_number: string | null;
      latest_invoice_status: string | null;
      latest_invoice_total: string | null;
      paid_invoices_sum: string;
      active_invoices_count: string;
    }>(
      `SELECT
         d.id AS deal_id,
         d.title AS deal_title,
         d.created_at AS deal_created_at,
         st.name AS deal_stage_name,
         ct.id AS contact_id,
         ct.name AS contact_name,
         ct.phone AS contact_phone,
         co.id AS company_id,
         co.name AS company_name,
         co.inn AS company_inn,
         wr.id AS realization_id,
         wr.realization_number,
         wr.status AS realization_record_status,
         wr.realized_at,
         wr.notes AS realization_notes,
         COALESCE((
           SELECT SUM(di.total_amount)
           FROM deal_items di
           WHERE di.tenant_id = d.tenant_id AND di.deal_id = d.id
         ), 0)::text AS total_amount,
         (
           SELECT COUNT(*)::text
           FROM deal_items di
           WHERE di.tenant_id = d.tenant_id AND di.deal_id = d.id AND di.item_type = 'product'
         ) AS items_count,
         (
           SELECT COUNT(*)::text
           FROM deal_items di
           WHERE di.tenant_id = d.tenant_id AND di.deal_id = d.id AND di.item_type = 'product' AND di.consumed_at IS NOT NULL
         ) AS consumed_items_count,
         inv.id AS latest_invoice_id,
         inv.invoice_number AS latest_invoice_number,
         inv.status AS latest_invoice_status,
         inv.total::text AS latest_invoice_total,
         (
           COALESCE((
             SELECT SUM(t.amount)
             FROM transactions t
             WHERE t.tenant_id = d.tenant_id
               AND t.deal_id = d.id
               AND t.direction = 'income'
           ), 0) +
           COALESCE((
             SELECT SUM(inv_p.total)
             FROM invoices inv_p
             WHERE inv_p.tenant_id = d.tenant_id
               AND inv_p.deal_id = d.id
               AND inv_p.deleted_at IS NULL
               AND COALESCE(inv_p.document_type, 'invoice') <> 'proposal'
               AND inv_p.status = 'paid'
               AND NOT EXISTS (
                 SELECT 1 FROM transactions t2
                 WHERE t2.tenant_id = d.tenant_id
                   AND t2.invoice_id = inv_p.id
                   AND t2.direction = 'income'
               )
           ), 0)
         )::text AS paid_invoices_sum,
         COALESCE((
           SELECT COUNT(*)
           FROM invoices inv_a
           WHERE inv_a.tenant_id = d.tenant_id
             AND inv_a.deal_id = d.id
             AND inv_a.deleted_at IS NULL
             AND COALESCE(inv_a.document_type, 'invoice') <> 'proposal'
             AND inv_a.status <> 'cancelled'
         ), 0)::text AS active_invoices_count
       FROM deals d
       LEFT JOIN stages st ON st.id = d.stage_id
       LEFT JOIN contacts ct ON ct.id = d.contact_id AND ct.tenant_id = d.tenant_id
       LEFT JOIN companies co ON co.id = COALESCE(d.company_id, ct.company_id) AND co.tenant_id = d.tenant_id
       LEFT JOIN warehouse_realizations wr ON wr.tenant_id = d.tenant_id AND wr.deal_id = d.id AND wr.deleted_at IS NULL
       LEFT JOIN LATERAL (
         SELECT id, invoice_number, status, total
         FROM invoices
         WHERE tenant_id = d.tenant_id
           AND deal_id = d.id
           AND deleted_at IS NULL
           AND COALESCE(document_type, 'invoice') <> 'proposal'
           AND status <> 'cancelled'
         ORDER BY created_at DESC
         LIMIT 1
       ) inv ON true
       WHERE ${baseWhere}
       ORDER BY d.created_at DESC`,
      sqlParams,
    );

    const dealIds = rawRows.map((r) => r.deal_id);
    const itemsByDeal = new Map<string, WarehouseSaleItemDTO[]>();

    if (dealIds.length > 0) {
      const itemRows = await query<{
        id: string;
        deal_id: string;
        item_type: "product" | "service";
        item_id: string | null;
        name: string;
        sku: string | null;
        unit: string | null;
        quantity: string | number;
        price: string | number;
        total_amount: string | number;
        consumed_at: Date | string | null;
      }>(
        `SELECT id, deal_id, item_type, item_id, name, sku, unit, quantity, price, total_amount, consumed_at
         FROM deal_items
         WHERE tenant_id = $1 AND deal_id = ANY($2::uuid[])
         ORDER BY sort_order ASC, created_at ASC`,
        [tenantId, dealIds],
      );

      for (const ir of itemRows) {
        const list = itemsByDeal.get(ir.deal_id) ?? [];
        list.push({
          id: ir.id,
          itemType: ir.item_type === "service" ? "service" : "product",
          itemId: ir.item_id,
          name: ir.name,
          sku: ir.sku ?? "",
          unit: ir.unit ?? "шт",
          quantity: Number(ir.quantity),
          price: Number(ir.price),
          totalAmount: Number(ir.total_amount),
          consumedAt: ir.consumed_at
            ? ir.consumed_at instanceof Date
              ? ir.consumed_at.toISOString()
              : String(ir.consumed_at)
            : null,
        });
        itemsByDeal.set(ir.deal_id, list);
      }
    }

    let mapped: WarehouseSaleDTO[] = rawRows.map((r) => {
      const totalAmount = Number(r.total_amount || 0);
      const paidAmount = Number(r.paid_invoices_sum || 0);
      const activeInvoicesCount = parseInt(r.active_invoices_count || "0", 10);
      const itemsCount = parseInt(r.items_count || "0", 10);
      const consumedItemsCount = parseInt(r.consumed_items_count || "0", 10);

      let paymentStatus: SalePaymentStatus = "unpaid";
      if (paidAmount > 0 && paidAmount + 0.01 >= totalAmount && totalAmount > 0) {
        paymentStatus = "paid";
      } else if (paidAmount > 0) {
        paymentStatus = "partial";
      } else if (activeInvoicesCount > 0) {
        paymentStatus = "invoiced";
      }

      let realizationStatus: SaleRealizationStatus = "not_realized";
      if (itemsCount > 0 && consumedItemsCount >= itemsCount) {
        realizationStatus = "realized";
      } else if (consumedItemsCount > 0 || r.realization_record_status === "realized") {
        realizationStatus = consumedItemsCount > 0 ? "partial" : "not_realized";
      }

      const saleDateIso =
        r.deal_created_at instanceof Date
          ? r.deal_created_at.toISOString()
          : String(r.deal_created_at);

      return {
        dealId: r.deal_id,
        orderNumber: shortDealOrderNumber(r.deal_id, r.deal_created_at),
        saleDate: saleDateIso,
        dealTitle: r.deal_title,
        dealStageName: r.deal_stage_name ?? "",
        contactId: r.contact_id,
        contactName: r.contact_name ?? "",
        contactPhone: r.contact_phone ?? "",
        companyId: r.company_id,
        companyName: r.company_name ?? "",
        companyInn: r.company_inn ?? "",
        invoiceId: r.latest_invoice_id,
        invoiceNumber: r.latest_invoice_number,
        invoiceStatus: r.latest_invoice_status,
        invoiceTotal: Number(r.latest_invoice_total ?? 0),
        paidAmount,
        remainingAmount: Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100),
        paymentStatus,
        realizationId: r.realization_id,
        realizationNumber: r.realization_number,
        realizationStatus,
        realizedAt: r.realized_at
          ? r.realized_at instanceof Date
            ? r.realized_at.toISOString()
            : String(r.realized_at)
          : null,
        notes: r.realization_notes ?? "",
        totalAmount,
        itemsCount,
        consumedItemsCount,
        items: itemsByDeal.get(r.deal_id) ?? [],
      };
    });

    if (params.paymentStatus && params.paymentStatus !== "all") {
      mapped = mapped.filter((s) => s.paymentStatus === params.paymentStatus);
    }
    if (params.realizationStatus && params.realizationStatus !== "all") {
      mapped = mapped.filter((s) => s.realizationStatus === params.realizationStatus);
    }

    const total = mapped.length;
    const paged = mapped.slice(offset, offset + limit);

    return {
      items: paged,
      meta: {
        total,
        page,
        limit,
        pages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async realizeSale(
    tenantId: string,
    dealId: string,
    userId: string | null,
  ): Promise<{
    dealId: string;
    realizationId: string;
    realizationNumber: string;
    status: "draft" | "realized";
    consumedItemsCount: number;
    purchaseRequestsCreated: number;
  }> {
    return withTenant(tenantId, async (tx) => {
      const deal = await tx.queryOne<{ id: string }>(
        `SELECT id FROM deals WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [tenantId, dealId],
      );
      if (!deal) {
        throw new NotFoundError("Сделка не найдена");
      }

      const productCountRow = await tx.queryOne<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM deal_items
         WHERE tenant_id = $1 AND deal_id = $2 AND item_type = 'product'`,
        [tenantId, dealId],
      );
      const totalProducts = parseInt(productCountRow?.cnt ?? "0", 10);
      if (totalProducts === 0) {
        throw new ValidationError("В сделке нет товаров для реализации");
      }

      const fifoResult = await warehouseService.consumeDealItemsInTx(tx, tenantId, dealId, userId);

      const remainingRow = await tx.queryOne<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM deal_items
         WHERE tenant_id = $1 AND deal_id = $2 AND item_type = 'product' AND consumed_at IS NULL`,
        [tenantId, dealId],
      );
      const unconsumedCount = parseInt(remainingRow?.cnt ?? "0", 10);
      const nextStatus: "draft" | "realized" = unconsumedCount === 0 ? "realized" : "draft";

      const existing = await tx.queryOne<{ id: string; realization_number: string }>(
        `SELECT id, realization_number
         FROM warehouse_realizations
         WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL
         FOR UPDATE`,
        [tenantId, dealId],
      );

      let realizationId: string;
      let realizationNumber: string;

      if (existing) {
        realizationId = existing.id;
        realizationNumber = existing.realization_number;
        await tx.query(
          `UPDATE warehouse_realizations
           SET status = $3,
               realized_at = CASE WHEN $3 = 'realized' THEN COALESCE(realized_at, now()) ELSE realized_at END,
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, realizationId, nextStatus],
        );
      } else {
        realizationNumber = await generateRealizationNumberInTx(tx, tenantId);
        const inserted = await tx.queryOneOrThrow<{ id: string }>(
          `INSERT INTO warehouse_realizations (
             tenant_id, deal_id, realization_number, status, realized_at, created_by
           )
           VALUES ($1, $2, $3, $4, CASE WHEN $4 = 'realized' THEN now() ELSE NULL END, $5)
           RETURNING id`,
          [tenantId, dealId, realizationNumber, nextStatus, userId],
        );
        realizationId = inserted.id;
      }

      if (nextStatus === "realized") {
        await markDealWonInTx(tx, tenantId, dealId, userId);
      }

      return {
        dealId,
        realizationId,
        realizationNumber,
        status: nextStatus,
        consumedItemsCount: fifoResult.consumedItemsCount,
        purchaseRequestsCreated: fifoResult.purchaseRequestsCreated,
      };
    });
  }

  async createSale(
    tenantId: string,
    payload: CreateWarehouseSalePayload,
    userId: string | null,
  ): Promise<WarehouseSaleDTO> {
    if (!payload.items || payload.items.length === 0) {
      throw new ValidationError("Добавьте хотя бы одну позицию товара или услуги");
    }

    const dealId = await withTenant(tenantId, async (tx) => {
      let targetDealId = payload.deal_id?.trim() || null;

      if (targetDealId) {
        const existingDeal = await tx.queryOne<{ id: string }>(
          `SELECT id FROM deals WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
          [tenantId, targetDealId],
        );
        if (!existingDeal) {
          throw new NotFoundError("Выбранная сделка не найдена");
        }
      } else {
        const defaultPipeline = await tx.queryOne<{ pipeline_id: string; stage_id: string }>(
          `SELECT p.id AS pipeline_id, s.id AS stage_id
           FROM pipelines p
           JOIN stages s ON s.pipeline_id = p.id
           WHERE p.tenant_id = $1
           ORDER BY p.is_default DESC, p.created_at ASC, s.position ASC
           LIMIT 1`,
          [tenantId],
        );
        if (!defaultPipeline) {
          throw new ValidationError("Не найдена воронка продаж для создания сделки");
        }

        const title = payload.title?.trim() || `Продажа от ${new Date().toLocaleDateString("ru-RU")}`;
        const createdDeal = await tx.queryOneOrThrow<{ id: string }>(
          `INSERT INTO deals
             (tenant_id, pipeline_id, stage_id, contact_id, company_id, title, description, budget, currency, created_by, owner_id)
           VALUES ($1, $2, $3, $4, $5, $6, '', 0, 'RUB', $7, $7)
           RETURNING id`,
          [
            tenantId,
            defaultPipeline.pipeline_id,
            defaultPipeline.stage_id,
            payload.contact_id || null,
            payload.company_id || null,
            title,
            userId,
          ],
        );
        targetDealId = createdDeal.id;
      }

      let sortOrder = 0;
      for (const item of payload.items) {
        const itemType = item.item_type === "service" ? "service" : "product";
        const qty = Number(item.quantity);
        const price = Number(item.price);
        const totalAmount = Math.round(qty * price * 100) / 100;
        let costPrice = 0;
        let costSource: string = "manual";

        if (itemType === "product" && item.item_id) {
          const fifoEst = await warehouseService.estimateFifoUnitCost(tx, tenantId, item.item_id, qty);
          costPrice = fifoEst.unitCost;
          costSource = fifoEst.hasBatches ? "estimated_fifo" : "manual";
        }

        await tx.query(
          `INSERT INTO deal_items (
             tenant_id, deal_id, item_type, item_id, name, sku, unit, quantity, price, cost_price, cost_source, total_amount, sort_order
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            tenantId,
            targetDealId,
            itemType,
            item.item_id ?? null,
            item.name.trim(),
            item.sku ?? "",
            item.unit ?? "шт",
            qty,
            price,
            costPrice,
            costSource,
            totalAmount,
            sortOrder,
          ],
        );
        sortOrder += 1;
      }

      await recalculateDealBudgetInTx(tx, tenantId, targetDealId);

      const existingRealization = await tx.queryOne<{ id: string }>(
        `SELECT id FROM warehouse_realizations WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL`,
        [tenantId, targetDealId],
      );
      if (!existingRealization) {
        const num = await generateRealizationNumberInTx(tx, tenantId);
        await tx.query(
          `INSERT INTO warehouse_realizations (tenant_id, deal_id, realization_number, status, notes, created_by)
           VALUES ($1, $2, $3, 'draft', $4, $5)`,
          [tenantId, targetDealId, num, (payload.notes ?? "").trim(), userId],
        );
      } else if (payload.notes) {
        await tx.query(
          `UPDATE warehouse_realizations SET notes = $3, updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, existingRealization.id, payload.notes.trim()],
        );
      }

      if (payload.realize_now) {
        await warehouseService.consumeDealItemsInTx(tx, tenantId, targetDealId, userId);
        const remRow = await tx.queryOne<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt
           FROM deal_items
           WHERE tenant_id = $1 AND deal_id = $2 AND item_type = 'product' AND consumed_at IS NULL`,
          [tenantId, targetDealId],
        );
        const allConsumed = parseInt(remRow?.cnt ?? "0", 10) === 0;
        if (allConsumed) {
          await tx.query(
            `UPDATE warehouse_realizations
             SET status = 'realized', realized_at = COALESCE(realized_at, now()), updated_at = now()
             WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL`,
            [tenantId, targetDealId],
          );
          await markDealWonInTx(tx, tenantId, targetDealId, userId);
        }
      }

      return targetDealId;
    });

    const refreshed = await this.listSales(tenantId, { page: 1, limit: 100 });
    const found = refreshed.items.find((s) => s.dealId === dealId);
    if (!found) {
      throw new NotFoundError("Продажа не найдена после создания");
    }
    return found;
  }

  async paySale(
    tenantId: string,
    dealId: string,
    payload: PayWarehouseSalePayload,
    userId: string | null,
  ): Promise<{ transactionId: string; invoiceMarkedPaid: boolean }> {
    const dealInfo = await withTenant(tenantId, async (tx) => {
      const row = await tx.queryOne<{
        id: string;
        title: string;
        contact_name: string | null;
        company_name: string | null;
        company_inn: string | null;
      }>(
        `SELECT d.id, d.title, ct.name AS contact_name, co.name AS company_name, co.inn AS company_inn
         FROM deals d
         LEFT JOIN contacts ct ON ct.id = d.contact_id AND ct.tenant_id = d.tenant_id
         LEFT JOIN companies co ON co.id = COALESCE(d.company_id, ct.company_id) AND co.tenant_id = d.tenant_id
         WHERE d.tenant_id = $1 AND d.id = $2 AND d.deleted_at IS NULL`,
        [tenantId, dealId],
      );
      if (!row) {
        throw new NotFoundError("Сделка продажи не найдена");
      }
      return row;
    });

    const counterpartyName = dealInfo.company_name || dealInfo.contact_name || "";
    const counterpartyInn = dealInfo.company_inn || "";
    const description = payload.description?.trim() || `Оплата по продаже (${dealInfo.title})`;

    const createdTx = await financeService.createTransaction(
      tenantId,
      {
        account_id: payload.account_id,
        type: "income",
        amount: payload.amount,
        currency: "RUB",
        category_name: "Продажа товаров и услуг",
        description,
        counterparty_name: counterpartyName,
        counterparty_inn: counterpartyInn,
        deal_id: dealId,
        invoice_id: payload.invoice_id || undefined,
        occurred_at: payload.occurred_at,
      },
      userId ?? undefined,
    );

    let invoiceMarkedPaid = false;
    const invoiceId = payload.invoice_id;
    if (invoiceId) {
      await withTenant(tenantId, async (tx) => {
        const inv = await tx.queryOne<{ id: string; total: string | number; status: string }>(
          `SELECT id, total, status FROM invoices WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [tenantId, invoiceId],
        );
        if (inv && inv.status !== "paid") {
          const paidSumRow = await tx.queryOne<{ total_paid: string }>(
            `SELECT COALESCE(SUM(amount), 0)::text AS total_paid
             FROM transactions
             WHERE tenant_id = $1 AND invoice_id = $2 AND direction = 'income'`,
            [tenantId, inv.id],
          );
          const totalPaid = Number(paidSumRow?.total_paid ?? 0);
          if (totalPaid + 0.01 >= Number(inv.total)) {
            await tx.query(
              `UPDATE invoices SET status = 'paid', paid_at = now(), updated_at = now()
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, inv.id],
            );
            invoiceMarkedPaid = true;
          }
        }
      });
    }

    return {
      transactionId: createdTx.id,
      invoiceMarkedPaid,
    };
  }

  async updateSale(
    tenantId: string,
    dealId: string,
    payload: UpdateWarehouseSalePayload,
  ): Promise<WarehouseSaleDTO> {
    if (!payload.items || payload.items.length === 0) {
      throw new ValidationError("В продаже должна остаться хотя бы одна товарная позиция");
    }

    await withTenant(tenantId, async (tx) => {
      const deal = await tx.queryOne<{ id: string }>(
        `SELECT id FROM deals WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [tenantId, dealId],
      );
      if (!deal) {
        throw new NotFoundError("Сделка не найдена");
      }

      const existingItems = await tx.query<{
        id: string;
        item_type: string;
        quantity: string | number;
        consumed_at: Date | string | null;
      }>(
        `SELECT id, item_type, quantity, consumed_at
         FROM deal_items
         WHERE tenant_id = $1 AND deal_id = $2
         FOR UPDATE`,
        [tenantId, dealId],
      );
      const existingMap = new Map(existingItems.map((it) => [it.id, it]));
      const incomingIds = new Set(payload.items.map((it) => it.id).filter((id): id is string => Boolean(id)));

      // Удаляем позиции, убранные пользователем (с возвратом FIFO-партий, если были списаны)
      for (const oldItem of existingItems) {
        if (!incomingIds.has(oldItem.id)) {
          await rollbackDealItemFifoInTx(tx, tenantId, oldItem.id);
          await tx.query(
            `DELETE FROM purchase_requests WHERE tenant_id = $1 AND deal_item_id = $2 AND supplier_order_id IS NULL`,
            [tenantId, oldItem.id],
          );
          await tx.query(
            `DELETE FROM deal_items WHERE tenant_id = $1 AND id = $2`,
            [tenantId, oldItem.id],
          );
        }
      }

      let sortOrder = 0;
      for (const item of payload.items) {
        const qty = Number(item.quantity);
        const price = Number(item.price);
        const totalAmount = Math.round(qty * price * 100) / 100;

        if (item.id && existingMap.has(item.id)) {
          const prev = existingMap.get(item.id)!;
          const prevQty = Number(prev.quantity);
          // Если позиция уже была списана и количество изменилось — откатываем её FIFO-аллокации,
          // чтобы при повторной реализации списалось актуальное количество.
          if (prev.consumed_at && Math.abs(prevQty - qty) > 0.0001) {
            await rollbackDealItemFifoInTx(tx, tenantId, item.id);
            await tx.query(
              `UPDATE deal_items
               SET item_id = $3, name = $4, sku = $5, unit = $6, quantity = $7, price = $8,
                   total_amount = $9, consumed_at = NULL, cost_source = 'manual', sort_order = $10, updated_at = now()
               WHERE tenant_id = $1 AND id = $2`,
              [
                tenantId,
                item.id,
                item.item_id ?? null,
                item.name.trim(),
                item.sku ?? "",
                item.unit ?? "шт",
                qty,
                price,
                totalAmount,
                sortOrder,
              ],
            );
          } else {
            await tx.query(
              `UPDATE deal_items
               SET item_id = $3, name = $4, sku = $5, unit = $6, quantity = $7, price = $8,
                   total_amount = $9, sort_order = $10, updated_at = now()
               WHERE tenant_id = $1 AND id = $2`,
              [
                tenantId,
                item.id,
                item.item_id ?? null,
                item.name.trim(),
                item.sku ?? "",
                item.unit ?? "шт",
                qty,
                price,
                totalAmount,
                sortOrder,
              ],
            );
          }
        } else {
          const itemType = item.item_type === "service" ? "service" : "product";
          await tx.query(
            `INSERT INTO deal_items (
               tenant_id, deal_id, item_type, item_id, name, sku, unit, quantity, price, total_amount, sort_order
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              tenantId,
              dealId,
              itemType,
              item.item_id ?? null,
              item.name.trim(),
              item.sku ?? "",
              item.unit ?? "шт",
              qty,
              price,
              totalAmount,
              sortOrder,
            ],
          );
        }
        sortOrder += 1;
      }

      if (payload.notes !== undefined) {
        await tx.query(
          `UPDATE warehouse_realizations
           SET notes = $3, updated_at = now()
           WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL`,
          [tenantId, dealId, payload.notes.trim()],
        );
      }

      await recalculateDealBudgetInTx(tx, tenantId, dealId);
    });

    const refreshed = await this.listSales(tenantId, { page: 1, limit: 100 });
    const found = refreshed.items.find((s) => s.dealId === dealId);
    if (!found) {
      throw new NotFoundError("Продажа не найдена после обновления");
    }
    return found;
  }

  async deleteSale(tenantId: string, dealId: string): Promise<{ success: boolean; dealId: string }> {
    return withTenant(tenantId, async (tx) => {
      const paidInvoice = await tx.queryOne<{ invoice_number: string }>(
        `SELECT invoice_number
         FROM invoices
         WHERE tenant_id = $1
           AND deal_id = $2
           AND deleted_at IS NULL
           AND COALESCE(document_type, 'invoice') <> 'proposal'
           AND status = 'paid'
         LIMIT 1`,
        [tenantId, dealId],
      );
      if (paidInvoice) {
        throw new ValidationError(
          `Нельзя удалить продажу с оплаченным счётом ${paidInvoice.invoice_number}. Сначала отмените или удалите оплату.`,
        );
      }

      const productItems = await tx.query<{ id: string }>(
        `SELECT id FROM deal_items WHERE tenant_id = $1 AND deal_id = $2 AND item_type = 'product' FOR UPDATE`,
        [tenantId, dealId],
      );
      if (productItems.length === 0) {
        throw new NotFoundError("Товарные позиции в продаже не найдены");
      }

      for (const item of productItems) {
        await rollbackDealItemFifoInTx(tx, tenantId, item.id);
        await tx.query(
          `DELETE FROM purchase_requests WHERE tenant_id = $1 AND deal_item_id = $2 AND supplier_order_id IS NULL`,
          [tenantId, item.id],
        );
      }

      await tx.query(
        `DELETE FROM deal_items WHERE tenant_id = $1 AND deal_id = $2 AND item_type = 'product'`,
        [tenantId, dealId],
      );

      await tx.query(
        `UPDATE warehouse_realizations
         SET deleted_at = now(), status = 'cancelled', updated_at = now()
         WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL`,
        [tenantId, dealId],
      );

      await recalculateDealBudgetInTx(tx, tenantId, dealId);

      return { success: true, dealId };
    });
  }

  async getRealizationHtml(tenantId: string, dealId: string): Promise<string> {
    const list = await this.listSales(tenantId, { page: 1, limit: 100 });
    const sale = list.items.find((s) => s.dealId === dealId);
    if (!sale) {
      throw new NotFoundError("Продажа не найдена");
    }

    const org = await withTenant(tenantId, (tx) =>
      financeOrganizationsService.getDefaultOrByIdInTx(tx, tenantId, null),
    );
    const orgName = org?.shortName || org?.name || "Организация";
    const orgInn = org?.inn ? `ИНН ${org.inn}` : "";
    const orgKpp = org?.kpp ? `КПП ${org.kpp}` : "";
    const orgAddress = org?.legalAddress || "";

    const docNumber = sale.realizationNumber || sale.orderNumber;
    const docDate = formatDateRu(sale.realizedAt || sale.saleDate);
    const buyer = [sale.companyName, sale.companyInn ? `ИНН ${sale.companyInn}` : "", sale.contactName, sale.contactPhone]
      .filter(Boolean)
      .join(", ");

    const rowsHtml = sale.items
      .map(
        (it, idx) => `
        <tr>
          <td style="text-align:center">${idx + 1}</td>
          <td>${escapeHtml(it.name)}${it.sku ? ` <span style="color:#666;font-size:11px">(${escapeHtml(it.sku)})</span>` : ""}</td>
          <td style="text-align:center">${escapeHtml(it.unit)}</td>
          <td style="text-align:right">${it.quantity}</td>
          <td style="text-align:right">${formatMoneyRu(it.price)}</td>
          <td style="text-align:right;font-weight:600">${formatMoneyRu(it.totalAmount)}</td>
        </tr>`,
      )
      .join("");

    return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>Накладная реализации ${escapeHtml(docNumber)}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #111; margin: 28px; font-size: 13px; }
    h1 { font-size: 18px; margin: 0 0 6px; }
    .meta { color: #444; margin-bottom: 16px; line-height: 1.5; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th, td { border: 1px solid #d4d4d4; padding: 6px 8px; }
    th { background: #f5f5f5; font-weight: 600; text-align: left; }
    .total { margin-top: 12px; text-align: right; font-size: 15px; font-weight: 700; }
    .signs { margin-top: 36px; display: flex; justify-content: space-between; gap: 32px; }
    .sign-box { flex: 1; border-top: 1px solid #222; padding-top: 6px; font-size: 12px; color: #444; }
    @media print { body { margin: 12mm; } }
  </style>
</head>
<body>
  <h1>Расходная накладная (Реализация) № ${escapeHtml(docNumber)} от ${escapeHtml(docDate)}</h1>
  <div class="meta">
    <div><strong>Поставщик:</strong> ${escapeHtml([orgName, orgInn, orgKpp, orgAddress].filter(Boolean).join(", "))}</div>
    <div><strong>Покупатель:</strong> ${escapeHtml(buyer || sale.dealTitle)}</div>
    <div><strong>Основание:</strong> Сделка «${escapeHtml(sale.dealTitle)}» (${escapeHtml(sale.orderNumber)})${sale.invoiceNumber ? `, Счёт № ${escapeHtml(sale.invoiceNumber)}` : ""}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:36px;text-align:center">№</th>
        <th>Товар (наименование, артикул)</th>
        <th style="width:60px;text-align:center">Ед.</th>
        <th style="width:80px;text-align:right">Кол-во</th>
        <th style="width:110px;text-align:right">Цена, ₽</th>
        <th style="width:120px;text-align:right">Сумма, ₽</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="total">Итого к отгрузке: ${formatMoneyRu(sale.totalAmount)} ₽</div>
  <div class="signs">
    <div class="sign-box">Отпустил (подпись, ФИО)</div>
    <div class="sign-box">Получил (подпись, ФИО)</div>
  </div>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`;
  }
}

export const warehouseSalesService = new WarehouseSalesService();
