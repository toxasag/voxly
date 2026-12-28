import { nullIfBlank } from "../../lib/string.utils.js";
import {
  getUnbilledRepairItemsForOrders,
  recalculateRepairPaymentStatus,
} from "../finance/invoice-allocations.service.js";
import { COURIER_DESCRIPTION_SQL_CONDITION } from "../finance/repair-payment-split.js";
import {
  appendExcludedIdsCondition,
  buildDigitMultisetPatterns,
  buildPhoneQueryVariants,
  buildSortOrderBy,
  buildSubsequenceLikePattern,
  extractAdditionalPhoneNumbers,
  matchBestContactPhone,
  normalizePhoneDigits,
  nullableTextExpr,
  resolveBulkTargetIds,
  type BulkActionPayload,
  type SortDirection,
} from "../../lib/table-query.js";
import type {
  ChangeStatusPayload,
  ClientLookupCandidateDTO,
  ClientLookupCompanyCandidateDTO,
  ClientLookupCompanyContactDTO,
  ClientLookupDealDTO,
  ClientLookupResultDTO,
  ClientMessengerSourceDTO,
  ExistingContactDTO,
  CreateBatchRepairPayload,
  CreateNotePayload,
  CreatePartPayload,
  CreatePhotoPayload,
  CreateRepairPayload,
  CreateRepairServiceCatalogPayload,
  CreateWorkPayload,
  DealActDTO,
  DiagnosticsData,
  EquipmentHistoryItemDTO,
  EquipmentHistoryNoteDTO,
  EquipmentHistoryPartDTO,
  EquipmentHistoryWorkDTO,
  EquipmentSearchSerialResultDTO,
  RepairMasterDTO,
  RepairNoteRow,
  RepairOrderDTO,
  RepairOrderDetailDTO,
  RepairOrderRow,
  RepairPartDTO,
  RepairPartRow,
  RepairPhotoRow,
  RepairPriority,
  RepairPaymentStatus,
  RepairServiceCatalogItemDTO,
  RepairServiceCatalogRow,
  RepairStatus,
  RepairWorkDTO,
  RepairWorkRow,
  ServiceDictionariesDTO,
  UpdatePartPayload,
  UpdateRepairPayload,
  UpdateWorkPayload,
} from "./repairs.types.js";
import {
  allowedTransitionsFrom,
  calculateTotals,
  canTransition,
  toRepairNoteDTO,
  toRepairOrderDTO,
  toRepairPartDTO,
  toRepairPhotoDTO,
  toRepairWorkDTO,
  toIso,
} from "./repairs.types.js";
import { warehouseService } from "../warehouse/warehouse.service.js";
import { financeService } from "../finance/finance.service.js";
import {
  query,
  queryOne,
  withTenant,
  type SqlParam,
  type TransactionClient,
} from "../../db/client.js";
import { AppError, NotFoundError, ValidationError } from "../../plugins/errorHandler.js";
import {
  formatContactFullName,
  liveContactFullNameSql,
  parseFullNameToContactParts,
  syncRepairOrdersFromContactInTx,
} from "../../lib/contact-name.js";
import { normalizePhoneToE164 } from "../crm/contacts/dedupe.service.js";
import { CrmEnrichmentService } from "../crm/enrichment.service.js";
import { ensureTenantDefaults } from "../tenant/tenant-defaults.js";
import { dealsService } from "../crm/deals/deals.service.js";

const ORDER_COLUMNS = `
  id, tenant_id, ticket_number, deal_id, customer_id, customer_name, customer_phone,
  equipment_type, equipment_brand, equipment_model, equipment_serial,
  package_contents, package_contents_items, appearance, defect_description, malfunctions, defect_photos,
  additional_contacts, status, payment_status, priority, master_id, master_name, estimated_cost, final_cost,
  warranty_days, is_warranty_repair,
  notes, diagnostics, received_at, completed_at, delivered_at, created_at, updated_at
`;

const WORK_COLUMNS = `id, repair_order_id, description, master_id, master_name, quantity, unit_price, cost, created_at`;
const PART_COLUMNS = `id, repair_order_id, warehouse_item_id, status, name, article, quantity, retail_price, cost_price, consumed_at, cost_source, created_at`;
const NOTE_COLUMNS = `id, repair_order_id, author_id, author_name, kind, content, from_status, to_status, created_at`;
const PHOTO_COLUMNS = `id, repair_order_id, url, caption, uploaded_by, created_at`;

/** 409 — the requested status is not reachable from the current one. */
export class InvalidStatusTransitionError extends AppError {
  constructor(from: RepairStatus, to: RepairStatus) {
    super(
      409,
      "INVALID_STATUS_TRANSITION",
      `Cannot move a repair order from "${from}" to "${to}"`,
      { status: [`Allowed from "${from}": ${allowedTransitionsFrom(from).join(", ") || "none"}`] },
    );
  }
}

export interface ListRepairsOptions {
  dealId?: string;
  status?: RepairStatus | "active";
  paymentStatus?: RepairPaymentStatus;
  priority?: RepairPriority;
  masterId?: string;
  customerId?: string;
  search?: string;
  limit: number;
  offset: number;
  sortBy?: string;
  sortDir?: SortDirection;
}

const DEAL_PAYMENT_STATUS_EXPR = `
  CASE
    WHEN d.id IS NULL THEN ro.payment_status
    WHEN EXISTS (
      SELECT 1 FROM repair_orders ro2
      WHERE ro2.deal_id = d.id AND ro2.tenant_id = ro.tenant_id AND ro2.deleted_at IS NULL AND ro2.payment_status = 'partial'
    ) OR (
      (
        EXISTS (SELECT 1 FROM transactions t WHERE t.deal_id = d.id AND t.tenant_id = ro.tenant_id AND t.direction = 'income')
        OR EXISTS (SELECT 1 FROM invoices i WHERE i.deal_id = d.id AND i.tenant_id = ro.tenant_id AND i.deleted_at IS NULL AND i.status = 'paid')
        OR EXISTS (SELECT 1 FROM repair_orders ro2 WHERE ro2.deal_id = d.id AND ro2.tenant_id = ro.tenant_id AND ro2.deleted_at IS NULL AND ro2.payment_status = 'paid')
      )
      AND EXISTS (
        SELECT 1 FROM repair_orders ro3
        WHERE ro3.deal_id = d.id AND ro3.tenant_id = ro.tenant_id AND ro3.deleted_at IS NULL AND ro3.payment_status != 'paid'
      )
    ) THEN 'partial'
    WHEN EXISTS (
      SELECT 1 FROM repair_orders ro2 WHERE ro2.deal_id = d.id AND ro2.tenant_id = ro.tenant_id AND ro2.deleted_at IS NULL AND ro2.payment_status = 'paid'
    ) AND NOT EXISTS (
      SELECT 1 FROM repair_orders ro3 WHERE ro3.deal_id = d.id AND ro3.tenant_id = ro.tenant_id AND ro3.deleted_at IS NULL AND ro3.payment_status != 'paid'
    ) THEN 'paid'
    WHEN EXISTS (
      SELECT 1 FROM transactions t WHERE t.deal_id = d.id AND t.tenant_id = ro.tenant_id AND t.direction = 'income'
    ) OR EXISTS (
      SELECT 1 FROM invoices i WHERE i.deal_id = d.id AND i.tenant_id = ro.tenant_id AND i.deleted_at IS NULL AND i.status = 'paid'
    ) THEN 'paid'
    WHEN EXISTS (
      SELECT 1 FROM invoices i WHERE i.deal_id = d.id AND i.tenant_id = ro.tenant_id AND i.deleted_at IS NULL AND i.status IN ('sent', 'draft', 'overdue')
    ) OR EXISTS (
      SELECT 1 FROM repair_orders ro2 WHERE ro2.deal_id = d.id AND ro2.tenant_id = ro.tenant_id AND ro2.deleted_at IS NULL AND ro2.payment_status = 'invoiced'
    ) THEN 'invoiced'
    ELSE 'unpaid'
  END AS deal_payment_status`;

const REPAIR_PAID_AMOUNT_CALC = `
  GREATEST(
    COALESCE((
      SELECT SUM(t.amount)
      FROM transactions t
      WHERE t.tenant_id = ro.tenant_id
        AND t.repair_order_id = ro.id
        AND t.direction = 'income'
    ), 0) +
    COALESCE((
      SELECT SUM(
        CASE
          WHEN EXISTS (
            SELECT 1 FROM invoice_item_allocations iia2
            WHERE iia2.tenant_id = ro.tenant_id AND iia2.invoice_id = i.id AND iia2.repair_order_id = ro.id
          ) THEN (
            SELECT COALESCE(SUM(iia2.billed_amount), 0)
            FROM invoice_item_allocations iia2
            WHERE iia2.tenant_id = ro.tenant_id AND iia2.invoice_id = i.id AND iia2.repair_order_id = ro.id
          )
          ELSE i.total
        END
      )
      FROM invoices i
      WHERE i.tenant_id = ro.tenant_id
        AND i.deleted_at IS NULL
        AND i.status = 'paid'
        AND COALESCE(i.document_type, 'invoice') <> 'proposal'
        AND (
          i.repair_order_id = ro.id
          OR EXISTS (
            SELECT 1 FROM invoice_item_allocations iia
            WHERE iia.tenant_id = ro.tenant_id AND iia.invoice_id = i.id AND iia.repair_order_id = ro.id
          )
        )
        AND NOT EXISTS (
          SELECT 1 FROM transactions t2
          WHERE t2.tenant_id = ro.tenant_id
            AND t2.invoice_id = i.id
            AND t2.direction = 'income'
            AND t2.repair_order_id = ro.id
        )
    ), 0),
    CASE
      WHEN ro.payment_status = 'paid' THEN COALESCE(
        ro.final_cost,
        NULLIF(
          (SELECT COALESCE(SUM(rw.cost), 0) FROM repair_works rw WHERE rw.tenant_id = ro.tenant_id AND rw.repair_order_id = ro.id) +
          (SELECT COALESCE(SUM(rp.retail_price * rp.quantity), 0) FROM repair_parts rp WHERE rp.tenant_id = ro.tenant_id AND rp.repair_order_id = ro.id),
          0
        ),
        ro.estimated_cost,
        0
      )
      ELSE 0
    END
  )`;

const REPAIR_PAID_AMOUNT_EXPR = `${REPAIR_PAID_AMOUNT_CALC} AS paid_amount`;

const DEAL_PAID_AMOUNT_EXPR = `
  CASE
    WHEN d.id IS NULL THEN ${REPAIR_PAID_AMOUNT_CALC}
    ELSE (
      COALESCE((
        SELECT SUM(t.amount)
        FROM transactions t
        WHERE t.tenant_id = ro.tenant_id
          AND t.direction = 'income'
          AND (
            t.deal_id = d.id
            OR t.repair_order_id IN (
              SELECT ro2.id FROM repair_orders ro2
              WHERE ro2.deal_id = d.id AND ro2.tenant_id = ro.tenant_id AND ro2.deleted_at IS NULL
            )
          )
      ), 0) +
      COALESCE((
        SELECT SUM(i.total)
        FROM invoices i
        WHERE i.tenant_id = ro.tenant_id
          AND i.deleted_at IS NULL
          AND i.status = 'paid'
          AND COALESCE(i.document_type, 'invoice') <> 'proposal'
          AND (
            i.deal_id = d.id
            OR i.repair_order_id IN (
              SELECT ro2.id FROM repair_orders ro2
              WHERE ro2.deal_id = d.id AND ro2.tenant_id = ro.tenant_id AND ro2.deleted_at IS NULL
            )
          )
          AND NOT EXISTS (
            SELECT 1 FROM transactions t2
            WHERE t2.tenant_id = ro.tenant_id
              AND t2.invoice_id = i.id
              AND t2.direction = 'income'
          )
      ), 0)
    )
  END AS deal_paid_amount`;

function splitSearchTokens(raw: string): string[] {
  return raw
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .slice(0, 6);
}

export class RepairsService {
  private buildRepairsWhereClause(
    tenantId: string,
    options: {
      dealId?: string;
      status?: RepairStatus | "active";
      paymentStatus?: RepairPaymentStatus;
      priority?: RepairPriority;
      masterId?: string;
      customerId?: string;
      search?: string;
      excludedIds?: string[];
    },
  ): { where: string; params: SqlParam[] } {
    const conditions: string[] = ["ro.tenant_id = $1", "ro.deleted_at IS NULL"];
    const params: SqlParam[] = [tenantId];

    if (options.dealId !== undefined) {
      params.push(options.dealId);
      conditions.push(`ro.deal_id = $${params.length}`);
    }

    if (options.status === "active") {
      conditions.push(`ro.status <> 'issued'`);
    } else if (options.status !== undefined) {
      params.push(options.status);
      conditions.push(`ro.status = $${params.length}`);
    }

    if (options.paymentStatus !== undefined) {
      params.push(options.paymentStatus);
      conditions.push(`ro.payment_status = $${params.length}`);
    }

    if (options.priority !== undefined) {
      params.push(options.priority);
      conditions.push(`ro.priority = $${params.length}`);
    }

    if (options.masterId !== undefined) {
      params.push(options.masterId);
      conditions.push(`ro.master_id = $${params.length}`);
    }

    if (options.customerId !== undefined) {
      params.push(options.customerId);
      conditions.push(`ro.customer_id = $${params.length}`);
    }

    if (options.search !== undefined && options.search.trim().length > 0) {
      const normalizedSearch = options.search.trim().replace(/\s+/g, " ");
      params.push(`%${normalizedSearch}%`);
      const placeholder = `$${params.length}`;
      conditions.push(
        `(ro.ticket_number ILIKE ${placeholder}
          OR ro.customer_name ILIKE ${placeholder}
          OR ct.first_name ILIKE ${placeholder}
          OR ct.last_name ILIKE ${placeholder}
          OR ct.middle_name ILIKE ${placeholder}
          OR ${liveContactFullNameSql("ct")} ILIKE ${placeholder}
          OR ro.customer_phone ILIKE ${placeholder}
          OR ct.company_name ILIKE ${placeholder}
          OR EXISTS (
            SELECT 1 FROM companies comp_s
            WHERE comp_s.tenant_id = ro.tenant_id
              AND comp_s.id = ct.company_id
              AND comp_s.deleted_at IS NULL
              AND (comp_s.name ILIKE ${placeholder} OR comp_s.inn ILIKE ${placeholder})
          )
          OR ro.equipment_brand ILIKE ${placeholder}
          OR ro.equipment_model ILIKE ${placeholder}
          OR ro.equipment_serial ILIKE ${placeholder})`,
      );
    }

    appendExcludedIdsCondition(conditions, params, "ro.id", options.excludedIds);
    return { where: conditions.join(" AND "), params };
  }

  private async resolveRepairTargetIds(
    tenantId: string,
    idsOrPayload: string[] | BulkActionPayload,
  ): Promise<string[]> {
    if (Array.isArray(idsOrPayload)) {
      return Array.from(new Set(idsOrPayload.filter(Boolean)));
    }
    return resolveBulkTargetIds({
      payload: idsOrPayload,
      buildFilteredQuery: (excludedIds) => {
        const filters = idsOrPayload.filters ?? {};
        const { where, params } = this.buildRepairsWhereClause(tenantId, {
          dealId: typeof filters.deal_id === "string" && filters.deal_id ? filters.deal_id : undefined,
          status:
            typeof filters.status === "string" && filters.status !== "all"
              ? (filters.status as RepairStatus | "active")
              : undefined,
          paymentStatus:
            typeof filters.payment_status === "string" && filters.payment_status !== "all"
              ? (filters.payment_status as RepairPaymentStatus)
              : undefined,
          priority:
            typeof filters.priority === "string" && filters.priority !== "all"
              ? (filters.priority as RepairPriority)
              : undefined,
          masterId: typeof filters.master_id === "string" && filters.master_id ? filters.master_id : undefined,
          customerId: typeof filters.customer_id === "string" && filters.customer_id ? filters.customer_id : undefined,
          search: typeof filters.search === "string" ? filters.search : undefined,
          excludedIds,
        });
        return {
          sql: `SELECT ro.id
                FROM repair_orders ro
                LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL
                WHERE ${where}
                ORDER BY ro.id DESC`,
          params,
        };
      },
    });
  }

  // -------------------------------------------------------------------------
  // Ticket numbering
  // -------------------------------------------------------------------------

  /**
   * Allocates the next ЗН-YYYY-NNNN number for the tenant. The upsert on
   * repair_counters serialises concurrent intakes, so two orders can never
   * share a number.
   */
  private async allocateTicketNumber(tx: TransactionClient, tenantId: string): Promise<string> {
    const year = new Date().getUTCFullYear();

    const row = await tx.queryOneOrThrow<{ last_number: number }>(
      `INSERT INTO repair_counters (tenant_id, counter_type, year, last_number)
       VALUES ($1, 'repair', $2, 1)
       ON CONFLICT (tenant_id, counter_type, year)
       DO UPDATE SET last_number = repair_counters.last_number + 1
       RETURNING last_number`,
      [tenantId, year],
    );

    return `№${String(row.last_number).padStart(4, "0")}`;
  }

  /**
   * Safely synchronises equipment brand, model, type, accessories, and malfunctions
   * with tenant dictionaries within an open transaction without aborting the transaction.
   */
  private async syncEquipmentDictionaries(
    tx: TransactionClient,
    tenantId: string,
    item: {
      equipment_type?: string | null;
      equipment_brand?: string | null;
      equipment_model?: string | null;
      malfunctions?: string[] | null;
      accessories?: string[] | null;
    },
  ): Promise<void> {
    const eqType = item.equipment_type?.trim() ?? "";
    const eqBrand = item.equipment_brand?.trim() ?? "";
    const eqModel = item.equipment_model?.trim() ?? "";

    if (eqType) {
      await tx.query(
        `INSERT INTO equipment_types (tenant_id, name)
         VALUES ($1, $2)
         ON CONFLICT (tenant_id, name) DO NOTHING`,
        [tenantId, eqType],
      );
    }

    let brandId: string | null = null;
    let canonicalBrandName = eqBrand;
    if (eqBrand) {
      const brandRow = await tx.queryOne<{ id: string; name: string }>(
        `INSERT INTO equipment_brands (tenant_id, name)
         VALUES ($1, $2)
         ON CONFLICT (tenant_id, name) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, name`,
        [tenantId, eqBrand],
      );
      if (brandRow) {
        brandId = brandRow.id;
        canonicalBrandName = brandRow.name;
      }
    }

    if (brandId && eqModel) {
      await tx.query(
        `INSERT INTO equipment_models (tenant_id, brand_id, brand_name, name)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [tenantId, brandId, canonicalBrandName, eqModel],
      );
    }

    if (eqType && eqBrand && eqModel) {
      await tx.query(
        `INSERT INTO device_models (tenant_id, equipment_type, brand, model)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, brand, model) DO NOTHING`,
        [tenantId, eqType, canonicalBrandName, eqModel],
      );
    }

    if (item.malfunctions) {
      for (const m of item.malfunctions) {
        const trimmed = m?.trim();
        if (trimmed) {
          await tx.query(
            `INSERT INTO equipment_malfunctions (tenant_id, name)
             VALUES ($1, $2)
             ON CONFLICT (tenant_id, name) DO NOTHING`,
            [tenantId, trimmed],
          );
        }
      }
    }

    if (item.accessories) {
      for (const a of item.accessories) {
        const trimmed = a?.trim();
        if (trimmed) {
          await tx.query(
            `INSERT INTO equipment_accessories (tenant_id, name)
             VALUES ($1, $2)
             ON CONFLICT (tenant_id, name) DO NOTHING`,
            [tenantId, trimmed],
          );
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  async list(
    tenantId: string,
    options: ListRepairsOptions,
  ): Promise<{
    items: RepairOrderDTO[];
    total: number;
    inProgressCount: number;
    readyCount: number;
    paidAmount: number;
    paidCount: number;
    unpaidAmount: number;
    unpaidCount: number;
  }> {
    const { where, params } = this.buildRepairsWhereClause(tenantId, options);

    const effectiveCostExpr = `COALESCE(
      ro.final_cost,
      NULLIF(
        (SELECT COALESCE(SUM(rw.cost), 0) FROM repair_works rw WHERE rw.tenant_id = ro.tenant_id AND rw.repair_order_id = ro.id) +
        (SELECT COALESCE(SUM(rp.retail_price * rp.quantity), 0) FROM repair_parts rp WHERE rp.tenant_id = ro.tenant_id AND rp.repair_order_id = ro.id),
        0
      ),
      ro.estimated_cost,
      0
    )`;

    const countRow = await queryOne<{
      total: string;
      in_progress_cnt: string;
      ready_cnt: string;
      paid_cnt: string;
      paid_amount: string;
      unpaid_cnt: string;
      unpaid_amount: string;
    }>(
      `SELECT
         COUNT(*)::text AS total,
         COUNT(*) FILTER (WHERE ro.status IN ('intake', 'waiting_parts', 'diagnostics', 'approval', 'in_progress'))::text AS in_progress_cnt,
         COUNT(*) FILTER (WHERE ro.status = 'ready')::text AS ready_cnt,
         COUNT(*) FILTER (WHERE ro.payment_status = 'paid')::text AS paid_cnt,
         COALESCE(SUM(${effectiveCostExpr}) FILTER (WHERE ro.payment_status = 'paid'), 0)::text AS paid_amount,
         COUNT(*) FILTER (WHERE ro.payment_status <> 'paid' AND ro.status <> 'rejected')::text AS unpaid_cnt,
         COALESCE(SUM(${effectiveCostExpr}) FILTER (WHERE ro.payment_status <> 'paid' AND ro.status <> 'rejected'), 0)::text AS unpaid_amount
       FROM repair_orders ro
       LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL
       WHERE ${where}`,
      params,
    );

    params.push(options.limit, options.offset);

    const orderBy = buildSortOrderBy({
      sortBy: options.sortBy,
      sortDir: options.sortDir,
      columns: {
        ticket_number: nullableTextExpr("ro.ticket_number"),
        equipment: {
          expr: nullableTextExpr("ro.equipment_brand"),
          secondaryExpr: nullableTextExpr("ro.equipment_model"),
          nullable: true,
        },
        customer_name: nullableTextExpr(liveContactFullNameSql("ct", "ro.customer_name")),
        deal: { expr: nullableTextExpr("d.title"), nullable: true },
        deal_title: { expr: nullableTextExpr("d.title"), nullable: true },
        status: "ro.status",
        payment_status: "ro.payment_status",
        priority: "CASE ro.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END",
        team: { expr: nullableTextExpr("ro.master_name"), nullable: true },
        master_name: { expr: nullableTextExpr("ro.master_name"), nullable: true },
        cost: effectiveCostExpr,
        final_cost: effectiveCostExpr,
        received_at: "ro.received_at",
        created_at: "ro.created_at",
      },
      defaultOrderBy: `CASE ro.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC, ro.received_at DESC`,
      tieBreaker: "ro.id DESC",
    });

    const rows = await query<RepairOrderRow>(
      `SELECT
         ro.id, ro.tenant_id, ro.ticket_number, ro.deal_id, ro.customer_id,
         ${liveContactFullNameSql("ct", "ro.customer_name")} AS customer_name, ro.customer_phone,
         ro.equipment_type, ro.equipment_brand, ro.equipment_model, ro.equipment_serial,
         ro.package_contents, ro.package_contents_items, ro.appearance, ro.defect_description, ro.malfunctions, ro.defect_photos,
         ro.additional_contacts, ro.status, ro.payment_status, ro.priority, ro.master_id, ro.master_name,
         COALESCE(
           ro.final_cost,
           NULLIF(
             (SELECT COALESCE(SUM(rw.cost), 0) FROM repair_works rw WHERE rw.tenant_id = ro.tenant_id AND rw.repair_order_id = ro.id) +
             (SELECT COALESCE(SUM(rp.retail_price * rp.quantity), 0) FROM repair_parts rp WHERE rp.tenant_id = ro.tenant_id AND rp.repair_order_id = ro.id),
             0
           ),
           ro.estimated_cost
         ) AS estimated_cost,
         ro.final_cost,
         ro.warranty_days, ro.is_warranty_repair,
         ro.notes, ro.diagnostics, ro.received_at, ro.completed_at, ro.delivered_at, ro.created_at, ro.updated_at,
         d.title AS deal_title,
         d.budget AS deal_budget,
         st.name AS deal_stage_name,
         ${DEAL_PAYMENT_STATUS_EXPR},
         ${REPAIR_PAID_AMOUNT_EXPR},
         ${DEAL_PAID_AMOUNT_EXPR},
         COALESCE((SELECT body FROM notes WHERE deal_id = d.id AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1), '') AS deal_notes,
         c.id AS company_id,
         c.name AS company_name,
         c.inn AS company_inn,
         ct.email AS customer_email
       FROM repair_orders ro
       LEFT JOIN deals d ON d.id = ro.deal_id AND d.tenant_id = ro.tenant_id AND d.deleted_at IS NULL
       LEFT JOIN stages st ON st.id = d.stage_id
       LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL
       LEFT JOIN companies c ON c.id = COALESCE(d.company_id, ct.company_id) AND c.tenant_id = ro.tenant_id
       WHERE ${where}
       ORDER BY ${orderBy}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    return {
      items: rows.map(toRepairOrderDTO),
      total: Number(countRow?.total ?? 0),
      inProgressCount: Number(countRow?.in_progress_cnt ?? 0),
      readyCount: Number(countRow?.ready_cnt ?? 0),
      paidAmount: Math.round(Number(countRow?.paid_amount ?? 0) * 100) / 100,
      paidCount: Number(countRow?.paid_cnt ?? 0),
      unpaidAmount: Math.round(Number(countRow?.unpaid_amount ?? 0) * 100) / 100,
      unpaidCount: Number(countRow?.unpaid_cnt ?? 0),
    };
  }

  async syncDealBudgetFromRepairs(tenantId: string, dealId: string | null | undefined): Promise<void> {
    if (!dealId) return;
    try {
      await withTenant(tenantId, async (tx) => {
        const sumRows = await tx.query<{ total: string }>(
          `WITH order_totals AS (
             SELECT
               ro.id,
               ro.final_cost,
               ro.estimated_cost,
               COALESCE((SELECT SUM(cost) FROM repair_works WHERE repair_order_id = ro.id), 0) +
               COALESCE((SELECT SUM(retail_price * quantity) FROM repair_parts WHERE repair_order_id = ro.id), 0) AS calc_total
             FROM repair_orders ro
             WHERE ro.tenant_id = $1 AND ro.deal_id = $2 AND ro.deleted_at IS NULL
           )
           SELECT (
             COALESCE((SELECT SUM(total_amount) FROM deal_items WHERE tenant_id = $1 AND deal_id = $2), 0) +
             COALESCE((
               SELECT SUM(
                 CASE
                   WHEN final_cost IS NOT NULL AND final_cost > 0 THEN final_cost
                   WHEN calc_total > 0 THEN calc_total
                   ELSE COALESCE(estimated_cost, 0)
                 END
               )
               FROM order_totals
             ), 0)
           )::text AS total`,
          [tenantId, dealId],
        );

        const totalBudget = parseFloat(sumRows[0]?.total ?? "0") || 0;

        await tx.query(
          `UPDATE deals
           SET budget = $1, updated_at = NOW()
           WHERE tenant_id = $2 AND id = $3`,
          [totalBudget, tenantId, dealId],
        );
      });
    } catch (err) {
      console.error("[repairs.service] Failed to sync deal budget:", err);
    }
  }

  async recalculateOrderCost(tenantId: string, orderId: string): Promise<number> {
    const row = await queryOne<{ total: string }>(
      `SELECT (
         COALESCE((SELECT SUM(cost) FROM repair_works WHERE tenant_id = $1 AND repair_order_id = $2), 0) +
         COALESCE((SELECT SUM(retail_price * quantity) FROM repair_parts WHERE tenant_id = $1 AND repair_order_id = $2), 0)
       )::text AS total`,
      [tenantId, orderId],
    );
    const total = parseFloat(row?.total ?? "0") || 0;
    await query(
      `UPDATE repair_orders
       SET estimated_cost = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND (final_cost IS NULL OR final_cost = 0)`,
      [tenantId, orderId, total],
    );
    await recalculateRepairPaymentStatus(tenantId, orderId);
    return total;
  }

  private async getOrderDealId(tenantId: string, orderId: string): Promise<string | null> {
    const row = await queryOne<{ deal_id: string | null }>(
      `SELECT deal_id FROM repair_orders WHERE tenant_id = $1 AND id = $2`,
      [tenantId, orderId],
    );
    return row?.deal_id ?? null;
  }

  async get(tenantId: string, id: string): Promise<RepairOrderDTO | null> {
    await recalculateRepairPaymentStatus(tenantId, id);
    const row = await queryOne<RepairOrderRow>(
      `SELECT
         ro.id, ro.tenant_id, ro.ticket_number, ro.deal_id, ro.customer_id,
         ${liveContactFullNameSql("ct", "ro.customer_name")} AS customer_name, ro.customer_phone,
         ro.equipment_type, ro.equipment_brand, ro.equipment_model, ro.equipment_serial,
         ro.package_contents, ro.package_contents_items, ro.appearance, ro.defect_description, ro.malfunctions, ro.defect_photos,
         ro.additional_contacts, ro.status, ro.payment_status, ro.priority, ro.master_id, ro.master_name,
         COALESCE(
           ro.final_cost,
           NULLIF(
             (SELECT COALESCE(SUM(rw.cost), 0) FROM repair_works rw WHERE rw.tenant_id = ro.tenant_id AND rw.repair_order_id = ro.id) +
             (SELECT COALESCE(SUM(rp.retail_price * rp.quantity), 0) FROM repair_parts rp WHERE rp.tenant_id = ro.tenant_id AND rp.repair_order_id = ro.id),
             0
           ),
           ro.estimated_cost
         ) AS estimated_cost,
         ro.final_cost,
         ro.warranty_days, ro.is_warranty_repair,
         ro.notes, ro.diagnostics, ro.received_at, ro.completed_at, ro.delivered_at, ro.created_at, ro.updated_at,
         d.title AS deal_title,
         d.budget AS deal_budget,
         st.name AS deal_stage_name,
         ${DEAL_PAYMENT_STATUS_EXPR},
         ${REPAIR_PAID_AMOUNT_EXPR},
         ${DEAL_PAID_AMOUNT_EXPR},
         COALESCE((SELECT body FROM notes WHERE deal_id = d.id AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1), '') AS deal_notes,
         c.id AS company_id,
         c.name AS company_name,
         c.inn AS company_inn,
         ct.email AS customer_email
       FROM repair_orders ro
       LEFT JOIN deals d ON d.id = ro.deal_id AND d.tenant_id = ro.tenant_id AND d.deleted_at IS NULL
       LEFT JOIN stages st ON st.id = d.stage_id
       LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL
       LEFT JOIN companies c ON c.id = COALESCE(d.company_id, ct.company_id) AND c.tenant_id = ro.tenant_id
       WHERE ro.tenant_id = $1 AND ro.id = $2 AND ro.deleted_at IS NULL`,
      [tenantId, id],
    );

    return row === null ? null : toRepairOrderDTO(row);
  }

  /** Full order with works, parts, notes, photos and the money breakdown. */
  async getDetail(tenantId: string, id: string): Promise<RepairOrderDetailDTO | null> {
    const order = await this.get(tenantId, id);
    if (order === null) return null;

    const [works, parts, notesLog, photos] = await Promise.all([
      this.listWorks(tenantId, id),
      this.listParts(tenantId, id),
      this.listNotes(tenantId, id),
      this.listPhotos(tenantId, id),
    ]);

    return {
      ...order,
      works,
      parts,
      notes_log: notesLog,
      photos,
      totals: calculateTotals(works, parts),
    };
  }

  async listWorks(tenantId: string, orderId: string): Promise<RepairWorkDTO[]> {
    const rows = await query<RepairWorkRow>(
      `SELECT ${WORK_COLUMNS}
       FROM repair_works
       WHERE tenant_id = $1 AND repair_order_id = $2
       ORDER BY created_at ASC`,
      [tenantId, orderId],
    );

    return rows.map(toRepairWorkDTO);
  }

  async listParts(tenantId: string, orderId: string): Promise<RepairPartDTO[]> {
    return withTenant(tenantId, async (tx) => {
      const rows = await tx.query<RepairPartRow>(
        `SELECT ${PART_COLUMNS}
         FROM repair_parts
         WHERE tenant_id = $1 AND repair_order_id = $2
         ORDER BY created_at ASC`,
        [tenantId, orderId],
      );

      if (rows.length === 0) return [];

      const allocRows = await tx.query<{
        repair_part_id: string;
        batch_id: string | null;
        batch_number: string | null;
        supplier_name: string | null;
        quantity: string | number;
        unit_cost: string | number;
        total_cost: string | number;
      }>(
        `SELECT a.repair_part_id, a.batch_id, b.batch_number, b.supplier_name,
                a.quantity, a.unit_cost, a.total_cost
         FROM repair_part_batch_allocations a
         LEFT JOIN warehouse_batches b ON b.id = a.batch_id AND b.tenant_id = a.tenant_id
         WHERE a.tenant_id = $1 AND a.repair_order_id = $2
         ORDER BY a.created_at ASC`,
        [tenantId, orderId],
      );

      const allocMap = new Map<string, Array<{
        batchId: string | null;
        batchNumber: string;
        supplierName: string;
        quantity: number;
        unitCost: number;
        totalCost: number;
      }>>();

      for (const a of allocRows) {
        const list = allocMap.get(a.repair_part_id) ?? [];
        list.push({
          batchId: a.batch_id,
          batchNumber: a.batch_number ?? "",
          supplierName: a.supplier_name ?? "",
          quantity: Number(a.quantity),
          unitCost: Number(a.unit_cost),
          totalCost: Number(a.total_cost),
        });
        allocMap.set(a.repair_part_id, list);
      }

      const reservedRows = await tx.query<{ item_id: string }>(
        `SELECT DISTINCT item_id
         FROM warehouse_reservations
         WHERE tenant_id = $1 AND repair_order_id = $2 AND status = 'reserved'`,
        [tenantId, orderId],
      );
      const reservedItemIds = new Set(reservedRows.map((r) => r.item_id));

      return rows.map((r) =>
        toRepairPartDTO(
          {
            ...r,
            is_reserved: Boolean(r.warehouse_item_id && reservedItemIds.has(r.warehouse_item_id)),
          },
          allocMap.get(r.id) ?? [],
        ),
      );
    });
  }

  async listNotes(tenantId: string, orderId: string) {
    const rows = await query<RepairNoteRow & { deal_id: string | null }>(
      `SELECT n.id, n.repair_order_id, n.author_id, n.author_name, n.kind, n.content,
              n.from_status, n.to_status, n.created_at,
              ro.deal_id
       FROM repair_notes n
       JOIN repair_orders ro ON ro.id = n.repair_order_id AND ro.tenant_id = n.tenant_id
       WHERE n.tenant_id = $1 AND n.repair_order_id = $2
       ORDER BY n.created_at DESC`,
      [tenantId, orderId],
    );

    return rows.map(toRepairNoteDTO);
  }

  async listPhotos(tenantId: string, orderId: string) {
    const rows = await query<RepairPhotoRow>(
      `SELECT ${PHOTO_COLUMNS}
       FROM repair_photos
       WHERE tenant_id = $1 AND repair_order_id = $2
       ORDER BY created_at ASC`,
      [tenantId, orderId],
    );

    return rows.map(toRepairPhotoDTO);
  }

  /** Recomputes totals from the current works/parts rows. */
  async totals(tenantId: string, orderId: string) {
    const [works, parts] = await Promise.all([
      this.listWorks(tenantId, orderId),
      this.listParts(tenantId, orderId),
    ]);

    return calculateTotals(works, parts);
  }

  // -------------------------------------------------------------------------
  // Intake
  // -------------------------------------------------------------------------

  /**
   * Registers a new order: allocates the ticket number, stores the equipment
   * and package details, seeds the photo rows and writes the opening log entry.
   */
  async create(
    tenantId: string,
    author: { id: string; name: string },
    payload: CreateRepairPayload,
  ): Promise<RepairOrderDTO> {
    return withTenant(tenantId, async (tx) => {
      const ticketNumber = await this.allocateTicketNumber(tx, tenantId);
      const photos = payload.defect_photos ?? [];

      let customerId = payload.customer_id ? payload.customer_id.trim() : "";
      let dealId = payload.deal_id ? payload.deal_id.trim() : "";
      let companyId: string | null = payload.company_id ? payload.company_id.trim() : null;

      const isCompanyRequested = Boolean(
        payload.is_company ||
        (payload.company_inn && payload.company_inn.trim()) ||
        (payload.company_ogrn && payload.company_ogrn.trim()) ||
        (payload.company_bik && payload.company_bik.trim()) ||
        (payload.company_account_number && payload.company_account_number.trim()) ||
        (payload.company_legal_address && payload.company_legal_address.trim())
      );
      if (isCompanyRequested && (!payload.company_name || !payload.company_name.trim())) {
        throw new ValidationError("Укажите название компании", { company_name: ["Укажите название компании"] });
      }

      // 0. Обработка реквизитов компании (дедупликация по ИНН или названию)
      if (!companyId && payload.company_inn && payload.company_inn.trim()) {
        const inn = payload.company_inn.trim();
        const existingByInn = await tx.queryOne<{ id: string }>(
          `SELECT id FROM companies WHERE tenant_id = $1 AND inn = $2 AND deleted_at IS NULL LIMIT 1`,
          [tenantId, inn],
        );
        if (existingByInn) {
          companyId = existingByInn.id;
        }
      }

      if (!companyId && payload.company_name && payload.company_name.trim()) {
        const compName = payload.company_name.trim();
        const existingComp = await tx.queryOne<{ id: string }>(
          `SELECT id FROM companies WHERE tenant_id = $1 AND lower(btrim(name)) = lower($2) AND deleted_at IS NULL LIMIT 1`,
          [tenantId, compName],
        );
        if (existingComp) {
          companyId = existingComp.id;
        } else {
          const newComp = await tx.queryOneOrThrow<{ id: string }>(
            `INSERT INTO companies (tenant_id, name, inn, ogrn, bik, account_number, legal_address, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'Создана автоматически при приёмке оборудования в ремонт')
             RETURNING id`,
            [
              tenantId,
              compName,
              payload.company_inn?.trim() ?? "",
              payload.company_ogrn?.trim() ?? "",
              payload.company_bik?.trim() ?? "",
              payload.company_account_number?.trim() ?? "",
              payload.company_legal_address?.trim() ?? "",
            ],
          );
          companyId = newComp.id;
        }
      }

      // 1. Если передана сделка (Режим 1: Выбор существующей активной сделки)
      if (dealId) {
        const deal = await tx.queryOne<{ id: string; contact_id: string | null; company_id: string | null }>(
          `SELECT id, contact_id, company_id FROM deals WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [tenantId, dealId],
        );
        if (deal === null) throw new NotFoundError("Выбранная сделка не найдена");
        dealId = deal.id;
        if (!companyId && deal.company_id) {
          companyId = deal.company_id;
        }
        if (!customerId && deal.contact_id) {
          customerId = deal.contact_id;
        }
      }

      // 2. Если сделка не выбрана или требуется верификация контакта (Режим 2: Новый клиент / сделка)
      if (!customerId) {
        // Проверяем дедупликацию по номеру телефона
        const canonicalPhone = normalizePhoneToE164(payload.customer_phone);
        const rawDigits = payload.customer_phone.replace(/\D/g, "");
        const searchSuffix = rawDigits.length >= 10 ? rawDigits.slice(-10) : rawDigits;

        if (searchSuffix.length >= 6) {
          const existingContact = await tx.queryOne<{ id: string; company_id: string | null }>(
            `SELECT id, company_id FROM contacts
             WHERE tenant_id = $1 AND deleted_at IS NULL
               AND (
                 regexp_replace(phone, '[^0-9]', '', 'g') LIKE '%' || $2
                 OR regexp_replace(COALESCE(whatsapp, ''), '[^0-9]', '', 'g') LIKE '%' || $2
                 OR additional_phones::text LIKE '%' || $2 || '%'
               )
             ORDER BY created_at ASC LIMIT 1`,
            [tenantId, searchSuffix],
          );
          if (existingContact) {
            customerId = existingContact.id;
            if (!companyId && existingContact.company_id) companyId = existingContact.company_id;
          }
        }

        // Если контакт так и не найден — создаём новый контакт
        if (!customerId) {
          const rawName = payload.customer_name.trim();
          const parts = rawName.split(/\s+/);
          const firstName = parts[0] || rawName;
          const lastName = parts.slice(1).join(" ");

          const newContact = await tx.queryOneOrThrow<{ id: string }>(
            `INSERT INTO contacts (tenant_id, first_name, last_name, phone, email, company_name, company_id, channel, notes, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'direct', 'Создан автоматически при приёмке оборудования в ремонт', $8)
             RETURNING id`,
            [
              tenantId,
              firstName,
              lastName,
              canonicalPhone || payload.customer_phone,
              payload.customer_email || null,
              payload.company_name ?? "",
              companyId,
              author.id,
            ],
          );
          customerId = newContact.id;
        }
      } else {
        // Если клиент передан явно, проверяем его компанию
        if (!companyId) {
          const existingContact = await tx.queryOne<{ id: string; company_id: string | null }>(
            `SELECT id, company_id FROM contacts WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
            [tenantId, customerId],
          );
          if (existingContact?.company_id) {
            companyId = existingContact.company_id;
          }
        }
      }

      // Обновляем email контакта, если он был пустым, но передан в форме приёмки
      if (customerId && payload.customer_email && payload.customer_email.trim()) {
        await tx.query(
          `UPDATE contacts
           SET email = $1, updated_at = now()
           WHERE tenant_id = $2 AND id = $3 AND (email IS NULL OR email = '')`,
          [payload.customer_email.trim(), tenantId, customerId],
        );
      }

      // 2.1. Если у контакта еще нет компании, или пользователь ввел новую/другую компанию, привязываем контакт к компании
      if (customerId && companyId) {
        await tx.query(
          `UPDATE contacts
           SET company_id = $1,
               company_name = COALESCE(NULLIF($2, ''), company_name),
               updated_at = now()
           WHERE tenant_id = $3 AND id = $4
             AND (company_id IS NULL OR company_id <> $1 OR company_name IS NULL OR company_name = '')`,
          [companyId, payload.company_name?.trim() ?? "", tenantId, customerId],
        );
      }

      // 2.2. Если была выбрана существующая сделка, дополняем её привязками к компании и контакту
      if (dealId && (companyId || customerId)) {
        await tx.query(
          `UPDATE deals
           SET company_id = COALESCE(company_id, $1::uuid),
               contact_id = COALESCE(contact_id, $2::uuid),
               updated_at = now()
           WHERE tenant_id = $3 AND id = $4
             AND ((company_id IS NULL AND $1::uuid IS NOT NULL) OR (contact_id IS NULL AND $2::uuid IS NOT NULL))`,
          [companyId || null, customerId || null, tenantId, dealId],
        );
      }

      // 3. Если сделки всё ещё нет — создаём её автоматически в CRM на стартовом этапе воронки
      if (!dealId) {
        let pipelineRow = await tx.queryOne<{ id: string }>(
          `SELECT id FROM pipelines WHERE tenant_id = $1 ORDER BY sort_order ASC, created_at ASC LIMIT 1`,
          [tenantId],
        );
        if (!pipelineRow) {
          await ensureTenantDefaults(tenantId);
          pipelineRow = await tx.queryOneOrThrow<{ id: string }>(
            `SELECT id FROM pipelines WHERE tenant_id = $1 ORDER BY sort_order ASC, created_at ASC LIMIT 1`,
            [tenantId],
          );
        }

        let stageRow = await tx.queryOne<{ id: string }>(
          `SELECT id FROM stages
           WHERE pipeline_id = $1 AND is_won = false AND is_lost = false
             AND (lower(name) = 'новый лид' OR name ILIKE '%новый лид%')
           ORDER BY sort_order ASC LIMIT 1`,
          [pipelineRow.id],
        );
        if (!stageRow) {
          stageRow = await tx.queryOne<{ id: string }>(
            `SELECT id FROM stages
             WHERE pipeline_id = $1 AND is_won = false AND is_lost = false
               AND lower(name) <> 'первый контакт'
             ORDER BY sort_order ASC LIMIT 1`,
            [pipelineRow.id],
          );
        }
        if (!stageRow) {
          stageRow = await tx.queryOneOrThrow<{ id: string }>(
            `SELECT id FROM stages
             WHERE pipeline_id = $1 AND is_won = false AND is_lost = false
             ORDER BY sort_order ASC LIMIT 1`,
            [pipelineRow.id],
          );
        }

        const defectDesc =
          (payload.defect_description && payload.defect_description.trim()) ||
          (payload.malfunctions && payload.malfunctions.length > 0
            ? payload.malfunctions.join(", ")
            : "Заявленная неисправность");

        const dealTitle = `Ремонт: ${payload.equipment_brand} ${payload.equipment_model}`;
        const dealDesc = `Приёмка оборудования в ремонт ${ticketNumber}: ${payload.equipment_type} ${payload.equipment_brand} ${payload.equipment_model}${payload.equipment_serial ? ` (S/N: ${payload.equipment_serial})` : ""}.\nНеисправность: ${defectDesc}`;

        const newDeal = await tx.queryOneOrThrow<{ id: string }>(
          `INSERT INTO deals (tenant_id, pipeline_id, stage_id, contact_id, company_id, title, description, budget, currency, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'RUB', $9)
           RETURNING id`,
          [
            tenantId,
            pipelineRow.id,
            stageRow.id,
            customerId,
            companyId,
            dealTitle,
            dealDesc,
            payload.estimated_cost,
            author.id,
          ],
        );
        dealId = newDeal.id;
      }

      const finalDefectDescription =
        (payload.defect_description && payload.defect_description.trim()) ||
        (payload.malfunctions && payload.malfunctions.length > 0
          ? payload.malfunctions.join(", ")
          : "Заявленная неисправность");

      const finalPackageContents =
        (payload.package_contents && payload.package_contents.trim()) ||
        (payload.package_contents_items && payload.package_contents_items.length > 0
          ? payload.package_contents_items.join(", ")
          : "");

      const additionalContactsJson = JSON.stringify(payload.additional_contacts ?? []);
      const packageContentsItems = payload.package_contents_items ?? [];
      const malfunctionsItems = payload.malfunctions ?? [];

      const masterId = payload.master_id && payload.master_id.trim() ? payload.master_id.trim() : author.id;
      const masterName = payload.master_name && payload.master_name.trim() ? payload.master_name.trim() : author.name;

      const row = await tx.queryOneOrThrow<RepairOrderRow>(
        `INSERT INTO repair_orders
           (tenant_id, ticket_number, deal_id, customer_id, customer_name, customer_phone,
            equipment_type, equipment_brand, equipment_model, equipment_serial,
            package_contents, package_contents_items, appearance, defect_description, malfunctions, defect_photos,
            additional_contacts, status, payment_status, priority, master_id, master_name, estimated_cost, warranty_days, is_warranty_repair, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                 $17, 'intake', $18, $19, $20, $21, $22, $23, $24, $25)
         RETURNING ${ORDER_COLUMNS}`,
        [
          tenantId,
          ticketNumber,
          dealId || null,
          customerId,
          payload.customer_name,
          payload.customer_phone,
          payload.equipment_type,
          payload.equipment_brand,
          payload.equipment_model,
          payload.equipment_serial ?? "",
          finalPackageContents,
          packageContentsItems,
          payload.appearance ?? "",
          finalDefectDescription,
          malfunctionsItems,
          photos,
          additionalContactsJson,
          payload.payment_status ?? "unpaid",
          payload.priority,
          masterId,
          masterName,
          payload.estimated_cost,
          payload.warranty_days ?? 30,
          payload.is_warranty_repair ?? false,
          payload.notes ?? "",
        ],
      );

      for (const url of photos) {
        await tx.query(
          `INSERT INTO repair_photos (tenant_id, repair_order_id, url, caption, uploaded_by)
           VALUES ($1, $2, $3, '', $4)`,
          [tenantId, row.id, url, author.id],
        );
      }

      await tx.query(
        `INSERT INTO repair_notes
           (tenant_id, repair_order_id, author_id, author_name, kind, content, to_status)
         VALUES ($1, $2, $3, $4, 'status', $5, 'intake')`,
        [tenantId, row.id, author.id, author.name, `Order ${ticketNumber} registered at intake`],
      );

      await this.syncEquipmentDictionaries(tx, tenantId, {
        equipment_type: payload.equipment_type,
        equipment_brand: payload.equipment_brand,
        equipment_model: payload.equipment_model,
        malfunctions: malfunctionsItems,
        accessories: packageContentsItems,
      });

      if (dealId) {
        await dealsService.advanceDealToInProgressInTx(tx, tenantId, dealId, author.id);
      }

      const dto = toRepairOrderDTO(row);
      return { dto, customerId, dealId: dto.dealId };
    }).then((res) => {
      if (res.dealId) void this.syncDealBudgetFromRepairs(tenantId, res.dealId);
      if (res.customerId) {
        void new CrmEnrichmentService()
          .enrichContact(tenantId, res.customerId, {
            dealId: res.dealId ?? undefined,
            skipIfAlreadyChecked: true,
          })
          .catch(() => {});
      }
      return res.dto;
    });
  }


  /**
   * Batch creates multiple repair orders in a single transaction,
   * linked to the same customer and single CRM deal.
   */
  async createBatch(
    tenantId: string,
    author: { id: string; name: string },
    payload: CreateBatchRepairPayload,
  ): Promise<RepairOrderDTO[]> {
    return withTenant(tenantId, async (tx) => {
      let customerId = payload.customer_id ? payload.customer_id.trim() : "";
      let dealId = payload.deal_id ? payload.deal_id.trim() : "";
      let companyId: string | null = payload.company_id ? payload.company_id.trim() : null;

      const isCompanyRequested = Boolean(
        payload.is_company ||
        (payload.company_inn && payload.company_inn.trim()) ||
        (payload.company_ogrn && payload.company_ogrn.trim()) ||
        (payload.company_bik && payload.company_bik.trim()) ||
        (payload.company_account_number && payload.company_account_number.trim()) ||
        (payload.company_legal_address && payload.company_legal_address.trim())
      );
      if (isCompanyRequested && (!payload.company_name || !payload.company_name.trim())) {
        throw new ValidationError("Укажите название компании", { company_name: ["Укажите название компании"] });
      }

      // 0. Обработка компании
      if (!companyId && payload.company_inn && payload.company_inn.trim()) {
        const inn = payload.company_inn.trim();
        const existingByInn = await tx.queryOne<{ id: string }>(
          `SELECT id FROM companies WHERE tenant_id = $1 AND inn = $2 AND deleted_at IS NULL LIMIT 1`,
          [tenantId, inn],
        );
        if (existingByInn) {
          companyId = existingByInn.id;
        }
      }

      if (!companyId && payload.company_name && payload.company_name.trim()) {
        const compName = payload.company_name.trim();
        const existingComp = await tx.queryOne<{ id: string }>(
          `SELECT id FROM companies WHERE tenant_id = $1 AND lower(btrim(name)) = lower($2) AND deleted_at IS NULL LIMIT 1`,
          [tenantId, compName],
        );
        if (existingComp) {
          companyId = existingComp.id;
        } else {
          const newComp = await tx.queryOneOrThrow<{ id: string }>(
            `INSERT INTO companies (tenant_id, name, inn, ogrn, bik, account_number, legal_address, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'Создана автоматически при пакетной приёмке оборудования')
             RETURNING id`,
            [
              tenantId,
              compName,
              payload.company_inn?.trim() ?? "",
              payload.company_ogrn?.trim() ?? "",
              payload.company_bik?.trim() ?? "",
              payload.company_account_number?.trim() ?? "",
              payload.company_legal_address?.trim() ?? "",
            ],
          );
          companyId = newComp.id;
        }
      }

      // 1. Клиент
      if (!customerId) {
        const canonicalPhone = normalizePhoneToE164(payload.customer_phone);
        const rawDigits = payload.customer_phone.replace(/\D/g, "");
        const searchSuffix = rawDigits.length >= 10 ? rawDigits.slice(-10) : rawDigits;

        if (searchSuffix.length >= 6) {
          const existingContact = await tx.queryOne<{ id: string; company_id: string | null }>(
            `SELECT id, company_id FROM contacts
             WHERE tenant_id = $1 AND deleted_at IS NULL
               AND (
                 regexp_replace(phone, '[^0-9]', '', 'g') LIKE '%' || $2
                 OR regexp_replace(COALESCE(whatsapp, ''), '[^0-9]', '', 'g') LIKE '%' || $2
                 OR additional_phones::text LIKE '%' || $2 || '%'
               )
             ORDER BY created_at ASC LIMIT 1`,
            [tenantId, searchSuffix],
          );
          if (existingContact) {
            customerId = existingContact.id;
            if (!companyId && existingContact.company_id) companyId = existingContact.company_id;
          }
        }

        if (!customerId) {
          const rawName = payload.customer_name.trim();
          const parts = rawName.split(/\s+/);
          const firstName = parts[0] || rawName;
          const lastName = parts.slice(1).join(" ");

          const newContact = await tx.queryOneOrThrow<{ id: string }>(
            `INSERT INTO contacts (tenant_id, first_name, last_name, phone, email, company_name, company_id, channel, notes, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'direct', 'Создан автоматически при пакетной приёмке', $8)
             RETURNING id`,
            [
              tenantId,
              firstName,
              lastName,
              canonicalPhone || payload.customer_phone,
              payload.customer_email || null,
              payload.company_name ?? "",
              companyId,
              author.id,
            ],
          );
          customerId = newContact.id;
        }
      } else if (!companyId) {
        const existingContact = await tx.queryOne<{ id: string; company_id: string | null }>(
          `SELECT id, company_id FROM contacts WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [tenantId, customerId],
        );
        if (existingContact?.company_id) {
          companyId = existingContact.company_id;
        }
      }

      // Обновляем email контакта, если он был пустым, но передан в форме пакетной приёмки
      if (customerId && payload.customer_email && payload.customer_email.trim()) {
        await tx.query(
          `UPDATE contacts
           SET email = $1, updated_at = now()
           WHERE tenant_id = $2 AND id = $3 AND (email IS NULL OR email = '')`,
          [payload.customer_email.trim(), tenantId, customerId],
        );
      }

      // 1.1. Привязываем контакт к компании при наличии обоих идентификаторов
      if (customerId && companyId) {
        await tx.query(
          `UPDATE contacts
           SET company_id = $1,
               company_name = COALESCE(NULLIF($2, ''), company_name),
               updated_at = now()
           WHERE tenant_id = $3 AND id = $4
             AND (company_id IS NULL OR company_id <> $1 OR company_name IS NULL OR company_name = '')`,
          [companyId, payload.company_name?.trim() ?? "", tenantId, customerId],
        );
      }

      // 2. Сделка
      if (dealId) {
        const deal = await tx.queryOne<{ id: string; contact_id: string | null; company_id: string | null }>(
          `SELECT id, contact_id, company_id FROM deals WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [tenantId, dealId],
        );
        if (!deal) throw new NotFoundError("Выбранная сделка не найдена");
        if (!companyId && deal.company_id) companyId = deal.company_id;
        if (!customerId && deal.contact_id) customerId = deal.contact_id;
        if (companyId || customerId) {
          await tx.query(
            `UPDATE deals
             SET company_id = COALESCE(company_id, $1::uuid),
                 contact_id = COALESCE(contact_id, $2::uuid),
                 updated_at = now()
             WHERE tenant_id = $3 AND id = $4
               AND ((company_id IS NULL AND $1::uuid IS NOT NULL) OR (contact_id IS NULL AND $2::uuid IS NOT NULL))`,
            [companyId || null, customerId || null, tenantId, dealId],
          );
        }
      } else {
        let pipelineRow = await tx.queryOne<{ id: string }>(
          `SELECT id FROM pipelines WHERE tenant_id = $1 ORDER BY sort_order ASC, created_at ASC LIMIT 1`,
          [tenantId],
        );
        if (!pipelineRow) {
          await ensureTenantDefaults(tenantId);
          pipelineRow = await tx.queryOneOrThrow<{ id: string }>(
            `SELECT id FROM pipelines WHERE tenant_id = $1 ORDER BY sort_order ASC, created_at ASC LIMIT 1`,
            [tenantId],
          );
        }

        let stageRow = await tx.queryOne<{ id: string }>(
          `SELECT id FROM stages
           WHERE pipeline_id = $1 AND is_won = false AND is_lost = false
             AND (lower(name) = 'новый лид' OR name ILIKE '%новый лид%')
           ORDER BY sort_order ASC LIMIT 1`,
          [pipelineRow.id],
        );
        if (!stageRow) {
          stageRow = await tx.queryOne<{ id: string }>(
            `SELECT id FROM stages
             WHERE pipeline_id = $1 AND is_won = false AND is_lost = false
               AND lower(name) <> 'первый контакт'
             ORDER BY sort_order ASC LIMIT 1`,
            [pipelineRow.id],
          );
        }
        if (!stageRow) {
          stageRow = await tx.queryOneOrThrow<{ id: string }>(
            `SELECT id FROM stages
             WHERE pipeline_id = $1 AND is_won = false AND is_lost = false
             ORDER BY sort_order ASC LIMIT 1`,
            [pipelineRow.id],
          );
        }

        const totalCost = payload.equipments.reduce((sum, e) => sum + (e.estimated_cost || 0), 0) || (payload.estimated_cost ?? 0);
        const firstEq = payload.equipments[0];
        const dealTitle = payload.equipments.length === 1 && firstEq
          ? `Ремонт: ${firstEq.equipment_brand} ${firstEq.equipment_model}`
          : `Пакетный ремонт (${payload.equipments.length} шт.): ${firstEq ? `${firstEq.equipment_brand} ${firstEq.equipment_model}` : "Оборудование"}`;

        const dealDesc = `Пакетная приёмка (${payload.equipments.length} шт.):\n` +
          payload.equipments.map((e, idx) => `${idx + 1}. ${e.equipment_type} ${e.equipment_brand} ${e.equipment_model}${e.equipment_serial ? ` (S/N: ${e.equipment_serial})` : ""}. Неисправность: ${e.defect_description || e.malfunctions?.join(", ") || "—"}`).join("\n");

        const newDeal = await tx.queryOneOrThrow<{ id: string }>(
          `INSERT INTO deals (tenant_id, pipeline_id, stage_id, contact_id, company_id, title, description, budget, currency, owner_id, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'RUB', $9, $9)
           RETURNING id`,
          [
            tenantId,
            pipelineRow.id,
            stageRow.id,
            customerId,
            companyId,
            dealTitle,
            dealDesc,
            totalCost,
            author.id,
          ],
        );
        dealId = newDeal.id;
      }

      // 3. Создаем наряд-заказ на каждую единицу оборудования
      const createdOrders: RepairOrderDTO[] = [];
      const defaultMasterId = payload.master_id && payload.master_id.trim() ? payload.master_id.trim() : author.id;
      const defaultMasterName = payload.master_name && payload.master_name.trim() ? payload.master_name.trim() : author.name;

      for (const eq of payload.equipments) {
        const ticketNumber = await this.allocateTicketNumber(tx, tenantId);
        const packageContents = (eq.package_contents ?? "").trim();
        const packageContentsItems = eq.package_contents_items ?? (packageContents ? packageContents.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean) : []);
        const defectDescription = (eq.defect_description ?? "").trim();
        const malfunctions = eq.malfunctions ?? (defectDescription ? [defectDescription] : []);
        const defectPhotos = eq.defect_photos ?? payload.defect_photos ?? [];

        const additionalContactsJson = JSON.stringify(payload.additional_contacts ?? []);
        const itemMasterId = (eq.master_id && eq.master_id.trim()) || defaultMasterId;
        const itemMasterName = (eq.master_name && eq.master_name.trim()) || defaultMasterName;

        const row = await tx.queryOneOrThrow<RepairOrderRow>(
          `INSERT INTO repair_orders (
             tenant_id, ticket_number, deal_id, customer_id, customer_name, customer_phone,
             equipment_type, equipment_brand, equipment_model, equipment_serial,
             package_contents, package_contents_items, appearance, defect_description, malfunctions,
             defect_photos, status, payment_status, priority, master_id, master_name, estimated_cost, warranty_days, is_warranty_repair, notes, additional_contacts, received_at
           )
           VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9, $10,
             $11, $12, $13, $14, $15,
             $16, 'intake', $17, $18, $19, $20, $21, $22, $23, $24, $25, now()
           )
           RETURNING ${ORDER_COLUMNS}`,
          [
            tenantId,
            ticketNumber,
            dealId,
            customerId,
            payload.customer_name.trim(),
            payload.customer_phone.trim(),
            eq.equipment_type.trim(),
            eq.equipment_brand.trim(),
            eq.equipment_model.trim(),
            (eq.equipment_serial ?? "").trim(),
            packageContents,
            packageContentsItems,
            (eq.appearance ?? "").trim(),
            defectDescription,
            malfunctions,
            defectPhotos,
            payload.payment_status ?? "unpaid",
            payload.priority ?? "normal",
            itemMasterId,
            itemMasterName,
            eq.estimated_cost ?? 0,
            eq.warranty_days ?? 30,
            eq.is_warranty_repair ?? false,
            payload.notes ?? "",
            additionalContactsJson,
          ],
        );

        await tx.query(
          `INSERT INTO repair_notes
             (tenant_id, repair_order_id, author_id, author_name, kind, content, from_status, to_status)
           VALUES ($1, $2, $3, $4, 'status', 'Приёмка оборудования (пакетная)', null, 'intake')`,
          [tenantId, row.id, author.id, author.name],
        );

        await this.syncEquipmentDictionaries(tx, tenantId, {
          equipment_type: eq.equipment_type,
          equipment_brand: eq.equipment_brand,
          equipment_model: eq.equipment_model,
          malfunctions,
          accessories: packageContentsItems,
        });

        createdOrders.push(toRepairOrderDTO(row));
      }

      if (dealId) {
        await dealsService.advanceDealToInProgressInTx(tx, tenantId, dealId, author.id);
      }

      return { createdOrders, customerId, dealId };
    }).then((res) => {
      if (res.dealId) void this.syncDealBudgetFromRepairs(tenantId, res.dealId);
      if (res.customerId) {
        void new CrmEnrichmentService()
          .enrichContact(tenantId, res.customerId, {
            dealId: res.dealId || undefined,
            skipIfAlreadyChecked: true,
          })
          .catch(() => {});
      }
      return res.createdOrders;
    });
  }

  async update(
    tenantId: string,
    id: string,
    payload: UpdateRepairPayload,
  ): Promise<RepairOrderDTO | null> {
    const existing = await queryOne<{
      deal_id: string | null;
      equipment_type: string;
      equipment_brand: string;
      equipment_model: string;
      package_contents: string;
      package_contents_items: string[] | null;
      defect_description: string;
      malfunctions: string[] | null;
    }>(
      `SELECT deal_id, equipment_type, equipment_brand, equipment_model,
              package_contents, package_contents_items,
              defect_description, malfunctions
       FROM repair_orders
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [tenantId, id],
    );

    if (!existing) return null;

    const assignments: string[] = [];
    const params: SqlParam[] = [tenantId, id];

    const push = (column: string, value: SqlParam): void => {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    };

    if (payload.customer_name !== undefined) push("customer_name", payload.customer_name);
    if (payload.customer_phone !== undefined) push("customer_phone", payload.customer_phone);
    if (payload.deal_id !== undefined) {
      const nextDealId = nullIfBlank(payload.deal_id);
      if (nextDealId !== null) {
        const targetDeal = await queryOne<{ id: string }>(
          `SELECT id FROM deals WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [tenantId, nextDealId],
        );
        if (targetDeal === null) {
          throw new NotFoundError("Выбранная сделка не найдена");
        }
      }
      push("deal_id", nextDealId);
    }
    if (payload.customer_id !== undefined) {
      const custId = nullIfBlank(payload.customer_id);
      if (custId !== null) {
        push("customer_id", custId);
        const contact = await queryOne<{
          first_name: string;
          last_name: string | null;
          middle_name: string | null;
          phone: string;
        }>(
          `SELECT first_name, last_name, middle_name, phone FROM contacts WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [tenantId, custId],
        );
        if (contact) {
          const fullName = formatContactFullName({
            firstName: contact.first_name,
            lastName: contact.last_name,
            middleName: contact.middle_name,
          });
          if (fullName && payload.customer_name === undefined) {
            push("customer_name", fullName);
          }
          if (contact.phone && payload.customer_phone === undefined) {
            push("customer_phone", contact.phone);
          }
        }
      }
    }

    let syncedPackageItems: string[] | undefined;
    let syncedMalfunctions: string[] | undefined;

    if (payload.equipment_type !== undefined) push("equipment_type", payload.equipment_type.trim());
    if (payload.equipment_brand !== undefined) push("equipment_brand", payload.equipment_brand.trim());
    if (payload.equipment_model !== undefined) push("equipment_model", payload.equipment_model.trim());
    if (payload.equipment_serial !== undefined) push("equipment_serial", payload.equipment_serial.trim());

    // Двусторонняя синхронизация комплектации (package_contents TEXT <-> package_contents_items TEXT[])
    if (payload.package_contents_items !== undefined) {
      const normalizedItems = Array.from(
        new Set(payload.package_contents_items.map((item) => item.trim()).filter(Boolean)),
      );
      syncedPackageItems = normalizedItems;
      params.push(normalizedItems);
      assignments.push(`package_contents_items = $${params.length}`);
      const derivedString =
        payload.package_contents !== undefined && payload.package_contents.trim().length > 0
          ? payload.package_contents.trim()
          : normalizedItems.join(", ");
      push("package_contents", derivedString);
    } else if (payload.package_contents !== undefined) {
      const trimmedPkg = payload.package_contents.trim();
      const derivedItems = trimmedPkg
        ? Array.from(new Set(trimmedPkg.split(/,\s*/).map((item) => item.trim()).filter(Boolean)))
        : [];
      syncedPackageItems = derivedItems;
      push("package_contents", trimmedPkg);
      params.push(derivedItems);
      assignments.push(`package_contents_items = $${params.length}`);
    }

    if (payload.appearance !== undefined) push("appearance", payload.appearance.trim());

    // Согласованная синхронизация неисправностей (malfunctions TEXT[] <-> defect_description TEXT)
    const existingMalfunctions = Array.isArray(existing.malfunctions) ? existing.malfunctions : [];
    if (payload.malfunctions !== undefined) {
      const normalizedMalfunctions = Array.from(
        new Set(payload.malfunctions.map((item) => item.trim()).filter(Boolean)),
      );
      syncedMalfunctions = normalizedMalfunctions;
      params.push(normalizedMalfunctions);
      assignments.push(`malfunctions = $${params.length}`);

      if (payload.defect_description !== undefined) {
        const trimmedDesc = payload.defect_description.trim();
        const finalDesc =
          trimmedDesc.length > 0
            ? trimmedDesc
            : normalizedMalfunctions.length > 0
              ? normalizedMalfunctions.join(", ")
              : "";
        push("defect_description", finalDesc);
      } else {
        const existingDesc = (existing.defect_description ?? "").trim();
        const existingJoined = existingMalfunctions.join(", ").trim();
        if (!existingDesc || existingDesc === existingJoined) {
          push("defect_description", normalizedMalfunctions.join(", "));
        }
      }
    } else if (payload.defect_description !== undefined) {
      const trimmedDesc = payload.defect_description.trim();
      push("defect_description", trimmedDesc);
      if (existingMalfunctions.length > 0 && trimmedDesc !== (existing.defect_description ?? "").trim()) {
        syncedMalfunctions = [];
        params.push([]);
        assignments.push(`malfunctions = $${params.length}`);
      }
    }

    if (payload.priority !== undefined) push("priority", payload.priority);
    if (payload.master_id !== undefined) {
      const masterId = nullIfBlank(payload.master_id);
      if (masterId !== null) {
        push("master_id", masterId);
        if (payload.master_name !== undefined && payload.master_name !== "") {
          push("master_name", payload.master_name);
        } else {
          const u = await queryOne<{ name: string }>(
            `SELECT name FROM users WHERE tenant_id = $1 AND id = $2`,
            [tenantId, masterId],
          );
          if (u?.name) push("master_name", u.name);
        }
      }
    } else if (payload.master_name !== undefined && payload.master_name !== "") {
      push("master_name", payload.master_name);
    }
    if (payload.estimated_cost !== undefined) push("estimated_cost", payload.estimated_cost);
    if (payload.final_cost !== undefined) push("final_cost", payload.final_cost);
    if (payload.warranty_days !== undefined) push("warranty_days", payload.warranty_days);
    if (payload.is_warranty_repair !== undefined) push("is_warranty_repair", payload.is_warranty_repair);
    if (payload.payment_status !== undefined) push("payment_status", payload.payment_status);
    if (payload.notes !== undefined) push("notes", payload.notes);

    if (assignments.length > 0) {
      await query(
        `UPDATE repair_orders SET ${assignments.join(", ")}
         WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        params,
      );
    }

    const equipmentChanged =
      payload.equipment_type !== undefined ||
      payload.equipment_brand !== undefined ||
      payload.equipment_model !== undefined ||
      syncedPackageItems !== undefined ||
      syncedMalfunctions !== undefined;

    if (equipmentChanged) {
      await withTenant(tenantId, async (tx) => {
        await this.syncEquipmentDictionaries(tx, tenantId, {
          equipment_type: payload.equipment_type !== undefined ? payload.equipment_type.trim() : existing.equipment_type,
          equipment_brand: payload.equipment_brand !== undefined ? payload.equipment_brand.trim() : existing.equipment_brand,
          equipment_model: payload.equipment_model !== undefined ? payload.equipment_model.trim() : existing.equipment_model,
          malfunctions: syncedMalfunctions,
          accessories: syncedPackageItems,
        });
      });
    }

    const current = await this.get(tenantId, id);
    if (!current) return null;

    // Синхронизация данных связанного контакта и остальных нарядов клиента
    if (current.customerId && (payload.customer_name || payload.customer_phone || payload.customer_email !== undefined)) {
      const contactAssignments: string[] = [];
      const contactParams: SqlParam[] = [tenantId, current.customerId];
      let syncedFullName: string | undefined;
      if (payload.customer_name) {
        const parsedName = parseFullNameToContactParts(payload.customer_name);
        contactParams.push(parsedName.firstName || payload.customer_name.trim());
        contactAssignments.push(`first_name = $${contactParams.length}`);
        contactParams.push(parsedName.lastName);
        contactAssignments.push(`last_name = $${contactParams.length}`);
        contactParams.push(parsedName.middleName);
        contactAssignments.push(`middle_name = $${contactParams.length}`);
        syncedFullName = formatContactFullName(parsedName) || payload.customer_name.trim();
      }
      if (payload.customer_phone) {
        contactParams.push(payload.customer_phone.trim());
        contactAssignments.push(`phone = $${contactParams.length}`);
      }
      if (payload.customer_email !== undefined) {
        contactParams.push(payload.customer_email.trim() || null);
        contactAssignments.push(`email = $${contactParams.length}`);
      }
      if (contactAssignments.length > 0) {
        await query(
          `UPDATE contacts SET ${contactAssignments.join(", ")} WHERE tenant_id = $1 AND id = $2`,
          contactParams,
        ).catch(() => {});
      }
      if (syncedFullName) {
        await syncRepairOrdersFromContactInTx(
          { query },
          tenantId,
          current.customerId,
          {
            fullName: syncedFullName,
            excludeRepairOrderId: id,
          },
        ).catch(() => {});
      }
    }

    // Синхронизация данных компании
    if (payload.company_id !== undefined) {
      const compId = nullIfBlank(payload.company_id);
      if (compId !== null) {
        const comp = await queryOne<{ id: string; name: string; inn: string }>(
          `SELECT id, name, inn FROM companies WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [tenantId, compId],
        );
        if (comp) {
          if (current.customerId) {
            await query(
              `UPDATE contacts SET company_id = $1, company_name = $2, updated_at = now() WHERE tenant_id = $3 AND id = $4`,
              [comp.id, comp.name, tenantId, current.customerId],
            );
          }
          if (current.dealId) {
            await query(
              `UPDATE deals SET company_id = $1, updated_at = now() WHERE tenant_id = $2 AND id = $3`,
              [comp.id, tenantId, current.dealId],
            );
          }
        }
      } else {
        if (current.customerId) {
          await query(
            `UPDATE contacts SET company_id = NULL, company_name = '', updated_at = now() WHERE tenant_id = $1 AND id = $2`,
            [tenantId, current.customerId],
          );
        }
        if (current.dealId) {
          await query(
            `UPDATE deals SET company_id = NULL, updated_at = now() WHERE tenant_id = $1 AND id = $2`,
            [tenantId, current.dealId],
          );
        }
      }
    } else if (payload.company_name !== undefined || payload.company_inn !== undefined) {
      if (current.companyId) {
        const compAssignments: string[] = [];
        const compParams: SqlParam[] = [tenantId, current.companyId];
        if (payload.company_name !== undefined) {
          compParams.push(payload.company_name.trim());
          compAssignments.push(`name = $${compParams.length}`);
        }
        if (payload.company_inn !== undefined) {
          compParams.push(payload.company_inn.trim());
          compAssignments.push(`inn = $${compParams.length}`);
        }
        if (compAssignments.length > 0) {
          await query(
            `UPDATE companies SET ${compAssignments.join(", ")} WHERE tenant_id = $1 AND id = $2`,
            compParams,
          ).catch(() => {});
        }
      } else if (payload.company_name && payload.company_name.trim()) {
        const newComp = await queryOne<{ id: string }>(
          `INSERT INTO companies (tenant_id, name, inn) VALUES ($1, $2, $3) RETURNING id`,
          [tenantId, payload.company_name.trim(), payload.company_inn?.trim() ?? ""],
        ).catch(() => null);
        if (newComp && current.customerId) {
          await query(
            `UPDATE contacts SET company_id = $1, company_name = $2 WHERE tenant_id = $3 AND id = $4`,
            [newComp.id, payload.company_name.trim(), tenantId, current.customerId],
          ).catch(() => {});
        }
      }
    }

    // Синхронизация названия и заметки сделки CRM
    const isSameDeal =
      payload.deal_id === undefined || nullIfBlank(payload.deal_id) === existing.deal_id;
    if (isSameDeal && current.dealId && payload.deal_title && payload.deal_title.trim()) {
      await query(
        `UPDATE deals SET title = $1 WHERE tenant_id = $2 AND id = $3`,
        [payload.deal_title.trim(), tenantId, current.dealId],
      ).catch(() => {});
    }

    if (current.dealId && payload.deal_note !== undefined) {
      const trimmedNote = (payload.deal_note ?? "").trim();
      if (trimmedNote) {
        await query(
          `INSERT INTO notes (tenant_id, deal_id, title, body)
           VALUES ($1, $2, 'Заметка к заказу', $3)`,
          [tenantId, current.dealId, trimmedNote],
        ).catch(() => {});
      } else {
        await query(
          `UPDATE notes SET deleted_at = now()
           WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL`,
          [tenantId, current.dealId],
        ).catch(() => {});
      }
    }

    const updated = await this.get(tenantId, id);
    if (existing.deal_id && existing.deal_id !== updated?.dealId) {
      void this.syncDealBudgetFromRepairs(tenantId, existing.deal_id);
      void dealsService.syncDealCompletionFromRepairs(tenantId, existing.deal_id);
    }
    if (updated?.dealId) {
      void this.syncDealBudgetFromRepairs(tenantId, updated.dealId);
      if (updated.status !== "rejected" && updated.status !== "issued") {
        void dealsService.syncDealProgressFromRepairs(tenantId, updated.dealId);
      }
      void dealsService.syncDealCompletionFromRepairs(tenantId, updated.dealId);
    }
    return updated;
  }

  // -------------------------------------------------------------------------
  // Status workflow
  // -------------------------------------------------------------------------

  /**
   * Advances the order through the workflow. Validates the transition, requires
   * diagnostics before approval, stamps completed_at/delivered_at, freezes
   * final_cost on issue and appends a log entry.
   */
  async changeStatus(
    tenantId: string,
    id: string,
    author: { id: string; name: string },
    payload: ChangeStatusPayload,
  ): Promise<RepairOrderDTO | null> {
    const result = await withTenant(tenantId, async (tx) => {
      const current = await tx.queryOne<RepairOrderRow>(
        `SELECT ${ORDER_COLUMNS}
         FROM repair_orders
         WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
         FOR UPDATE`,
        [tenantId, id],
      );

      if (current === null) return null;

      const from = current.status;
      const to = payload.status;

      if (from === to) {
        return { dto: toRepairOrderDTO(current), changed: false, to };
      }

      if (!canTransition(from, to)) {
        throw new InvalidStatusTransitionError(from, to);
      }

      const assignments: string[] = ["status = $3"];
      const params: SqlParam[] = [tenantId, id, to];

      if (payload.diagnostics !== undefined) {
        const diagnostics = {
          performed_at: new Date().toISOString(),
          performed_by: author.name,
          findings: payload.diagnostics.findings,
          recommended_action: payload.diagnostics.recommended_action,
          condition_notes: payload.diagnostics.condition_notes ?? "",
        };
        params.push(JSON.stringify(diagnostics));
        assignments.push(`diagnostics = $${params.length}::jsonb`);
      }

      if (to === "ready") {
        assignments.push("completed_at = COALESCE(completed_at, now())");
      }

      if (to === "issued") {
        assignments.push("delivered_at = COALESCE(delivered_at, now())");
        // Атомарное списание запчастей со склада FIFO до расчёта итогов и фиксации себестоимости
        await warehouseService.consumePartsForOrderInTx(tx, tenantId, id, author.id);
        // Freeze the amount actually charged from the works + parts totals.
        const totals = await this.totalsInTx(tx, tenantId, id);
        params.push(totals.grandTotal);
        assignments.push(`final_cost = $${params.length}`);
      }

      if (to === "rejected") {
        void warehouseService.releaseReservationsForOrder(tenantId, id).catch((err) => {
          console.error("Failed to release warehouse reservations on order rejection", { err, orderId: id });
        });
      }

      const row = await tx.queryOneOrThrow<RepairOrderRow>(
        `UPDATE repair_orders SET ${assignments.join(", ")}
         WHERE tenant_id = $1 AND id = $2
         RETURNING ${ORDER_COLUMNS}`,
        params,
      );

      const comment = nullIfBlank(payload.comment) ?? `Status changed: ${from} → ${to}`;

      await tx.query(
        `INSERT INTO repair_notes
           (tenant_id, repair_order_id, author_id, author_name, kind, content, from_status, to_status)
         VALUES ($1, $2, $3, $4, 'status', $5, $6, $7)`,
        [tenantId, id, author.id, author.name, comment, from, to],
      );

      return { dto: toRepairOrderDTO(row), changed: true, to };
    });

    if (!result) return null;

    if (result.changed && result.dto.dealId) {
      void this.syncDealBudgetFromRepairs(tenantId, result.dto.dealId);
      if (result.to !== "rejected" && result.to !== "issued") {
        void dealsService.syncDealProgressFromRepairs(tenantId, result.dto.dealId, author.id);
      }
      void dealsService.syncDealCompletionFromRepairs(tenantId, result.dto.dealId, author.id);
    }

    return result.dto;
  }

  /** Totals computed inside an open transaction (used when issuing). */
  private async totalsInTx(tx: TransactionClient, tenantId: string, orderId: string) {
    const workRows = await tx.query<RepairWorkRow>(
      `SELECT ${WORK_COLUMNS} FROM repair_works WHERE tenant_id = $1 AND repair_order_id = $2`,
      [tenantId, orderId],
    );
    const partRows = await tx.query<RepairPartRow>(
      `SELECT ${PART_COLUMNS} FROM repair_parts WHERE tenant_id = $1 AND repair_order_id = $2`,
      [tenantId, orderId],
    );

    return calculateTotals(workRows.map(toRepairWorkDTO), partRows.map((p) => toRepairPartDTO(p)));
  }

  /** Rejects that the order exists and is still editable. */
  private async assertEditable(tenantId: string, orderId: string): Promise<void> {
    const row = await queryOne<{ status: RepairStatus }>(
      `SELECT status FROM repair_orders
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [tenantId, orderId],
    );

    if (row === null) {
      throw new NotFoundError("Repair order not found");
    }

    if (row.status === "issued" || row.status === "rejected") {
      throw new AppError(
        409,
        "REPAIR_ORDER_CLOSED",
        `Repair order is ${row.status} and can no longer be modified`,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Works
  // -------------------------------------------------------------------------

  private async upsertWorkInTx(
    tx: TransactionClient,
    tenantId: string,
    orderId: string,
    payload: CreateWorkPayload,
  ): Promise<{ work: RepairWorkDTO; merged: boolean }> {
    const quantity = payload.quantity ?? 1;
    const unitPrice =
      payload.unit_price ?? (payload.cost != null ? payload.cost / quantity : 0);
    const cost = payload.cost ?? Math.round(quantity * unitPrice * 100) / 100;
    const normalizedDescription = payload.description.trim();

    // Дедупликация: если в наряде уже есть услуга с таким же названием (без учёта
    // регистра/пробелов) и ценой за единицу (независимо от мастера) — увеличиваем количество.
    const existing = await tx.queryOne<RepairWorkRow>(
      `SELECT ${WORK_COLUMNS}
       FROM repair_works
       WHERE tenant_id = $1
         AND repair_order_id = $2
         AND lower(btrim(description)) = lower(btrim($3))
         AND ABS(COALESCE(unit_price, cost) - $4) < 0.01
       ORDER BY created_at ASC
       LIMIT 1
       FOR UPDATE`,
      [tenantId, orderId, normalizedDescription, unitPrice],
    );

    let row: RepairWorkRow;
    let merged = false;
    if (existing) {
      merged = true;
      const prevQty = Number(existing.quantity ?? 1);
      const newQty = Math.round((prevQty + quantity) * 1000) / 1000;
      const resolvedUnitPrice = Number(existing.unit_price ?? unitPrice);
      const newCost = Math.round(newQty * resolvedUnitPrice * 100) / 100;

      row = await tx.queryOneOrThrow<RepairWorkRow>(
        `UPDATE repair_works
         SET quantity = $3, unit_price = $4, cost = $5
         WHERE tenant_id = $1 AND id = $2
         RETURNING ${WORK_COLUMNS}`,
        [tenantId, existing.id, newQty, resolvedUnitPrice, newCost],
      );
    } else {
      row = await tx.queryOneOrThrow<RepairWorkRow>(
        `INSERT INTO repair_works
           (tenant_id, repair_order_id, description, master_id, master_name, quantity, unit_price, cost)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ${WORK_COLUMNS}`,
        [
          tenantId,
          orderId,
          normalizedDescription,
          payload.master_id,
          payload.master_name,
          quantity,
          unitPrice,
          cost,
        ],
      );
    }

    return { work: toRepairWorkDTO(row), merged };
  }

  async addWork(
    tenantId: string,
    orderId: string,
    payload: CreateWorkPayload,
  ): Promise<RepairWorkDTO> {
    await this.assertEditable(tenantId, orderId);

    const { work } = await withTenant(tenantId, async (tx) =>
      this.upsertWorkInTx(tx, tenantId, orderId, payload),
    );

    void this.recalculateOrderCost(tenantId, orderId).then(() => {
      void this.getOrderDealId(tenantId, orderId).then((dealId) => {
        if (dealId) void this.syncDealBudgetFromRepairs(tenantId, dealId);
      });
    });

    return work;
  }

  async addWorksBatch(
    tenantId: string,
    orderId: string,
    items: CreateWorkPayload[],
  ): Promise<{ items: RepairWorkDTO[]; addedCount: number; mergedCount: number }> {
    await this.assertEditable(tenantId, orderId);

    const batchResult = await withTenant(tenantId, async (tx) => {
      const resultById = new Map<string, RepairWorkDTO>();
      let addedCount = 0;
      let mergedCount = 0;

      for (const payload of items) {
        const { work, merged } = await this.upsertWorkInTx(tx, tenantId, orderId, payload);
        resultById.set(work.id, work);
        if (merged) {
          mergedCount += 1;
        } else {
          addedCount += 1;
        }
      }

      return {
        items: Array.from(resultById.values()),
        addedCount,
        mergedCount,
      };
    });

    await this.recalculateOrderCost(tenantId, orderId);
    void this.getOrderDealId(tenantId, orderId).then((dealId) => {
      if (dealId) void this.syncDealBudgetFromRepairs(tenantId, dealId);
    });

    return batchResult;
  }

  async updateWork(
    tenantId: string,
    orderId: string,
    workId: string,
    payload: UpdateWorkPayload,
  ): Promise<RepairWorkDTO | null> {
    const assignments: string[] = [];
    const params: SqlParam[] = [tenantId, orderId, workId];

    const push = (column: string, value: SqlParam): void => {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    };

    if (payload.description !== undefined) push("description", payload.description);
    if (payload.master_id !== undefined) push("master_id", payload.master_id);
    if (payload.master_name !== undefined) push("master_name", payload.master_name);
    if (payload.quantity !== undefined) push("quantity", payload.quantity);
    if (payload.unit_price !== undefined) push("unit_price", payload.unit_price);
    if (payload.cost !== undefined) {
      push("cost", payload.cost);
    } else if (payload.quantity !== undefined || payload.unit_price !== undefined) {
      // Авто-пересчет cost = quantity * unit_price
      const current = await queryOne<RepairWorkRow>(
        `SELECT quantity, unit_price, cost FROM repair_works
         WHERE tenant_id = $1 AND repair_order_id = $2 AND id = $3`,
        [tenantId, orderId, workId],
      );
      if (current) {
        const q = payload.quantity ?? Number(current.quantity ?? 1);
        const p = payload.unit_price ?? Number(current.unit_price ?? 0);
        push("cost", Math.round(q * p * 100) / 100);
      }
    }

    if (assignments.length === 0) {
      const existing = await queryOne<RepairWorkRow>(
        `SELECT ${WORK_COLUMNS} FROM repair_works
         WHERE tenant_id = $1 AND repair_order_id = $2 AND id = $3`,
        [tenantId, orderId, workId],
      );
      return existing === null ? null : toRepairWorkDTO(existing);
    }

    const row = await queryOne<RepairWorkRow>(
      `UPDATE repair_works SET ${assignments.join(", ")}
       WHERE tenant_id = $1 AND repair_order_id = $2 AND id = $3
       RETURNING ${WORK_COLUMNS}`,
      params,
    );

    if (row !== null) {
      void this.recalculateOrderCost(tenantId, orderId).then(() => {
        void this.getOrderDealId(tenantId, orderId).then((dealId) => {
          if (dealId) void this.syncDealBudgetFromRepairs(tenantId, dealId);
        });
      });
    }

    return row === null ? null : toRepairWorkDTO(row);
  }

  async deleteWork(tenantId: string, orderId: string, workId: string): Promise<boolean> {
    const row = await queryOne<{ id: string }>(
      `DELETE FROM repair_works
       WHERE tenant_id = $1 AND repair_order_id = $2 AND id = $3
       RETURNING id`,
      [tenantId, orderId, workId],
    );

    if (row !== null) {
      void this.recalculateOrderCost(tenantId, orderId).then(() => {
        void this.getOrderDealId(tenantId, orderId).then((dealId) => {
          if (dealId) void this.syncDealBudgetFromRepairs(tenantId, dealId);
        });
      });
    }

    return row !== null;
  }

  // -------------------------------------------------------------------------
  // Parts
  // -------------------------------------------------------------------------

  private async syncWarehouseRetailPriceInTx(
    tx: TransactionClient,
    tenantId: string,
    warehouseItemId: string,
    retailPrice: number,
  ): Promise<void> {
    if (!(retailPrice > 0)) return;
    await tx.query(
      `UPDATE warehouse_items
       SET retail_price = $1, updated_at = now()
       WHERE tenant_id = $2
         AND id = $3
         AND deleted_at IS NULL
         AND retail_price IS DISTINCT FROM $1`,
      [retailPrice, tenantId, warehouseItemId],
    );
  }

  async addPart(
    tenantId: string,
    orderId: string,
    payload: CreatePartPayload,
  ): Promise<RepairPartDTO> {
    await this.assertEditable(tenantId, orderId);

    const { part, shouldRecalculate } = await withTenant(tenantId, async (tx) => {
      // 0. Idempotency / Duplicate check:
      // If a part with identical name, article, quantity, retail_price was created within last 15 seconds, return it
      const recentDuplicate = await tx.queryOne<RepairPartRow>(
        `SELECT ${PART_COLUMNS}
         FROM repair_parts
         WHERE tenant_id = $1 AND repair_order_id = $2
           AND lower(trim(name)) = lower(trim($3))
           AND lower(trim(article)) = lower(trim($4))
           AND quantity = $5
           AND retail_price = $6
           AND created_at > now() - interval '15 seconds'
         ORDER BY created_at DESC
         LIMIT 1`,
        [tenantId, orderId, payload.name, payload.article ?? "", payload.quantity, payload.retail_price],
      );
      if (recentDuplicate) {
        return { part: toRepairPartDTO(recentDuplicate), shouldRecalculate: false };
      }

      let resolvedWarehouseItemId = payload.warehouse_item_id ?? null;

      // 1. If not explicitly linked to warehouse, match existing item by SKU or exact name
      const articleClean = (payload.article ?? "").trim();
      if (!resolvedWarehouseItemId && articleClean && articleClean !== "Б/А") {
        const existingItem = await tx.queryOne<{ id: string }>(
          `SELECT id FROM warehouse_items
           WHERE tenant_id = $1 AND lower(trim(sku)) = lower($2) AND deleted_at IS NULL
           LIMIT 1`,
          [tenantId, articleClean],
        );
        if (existingItem) {
          resolvedWarehouseItemId = existingItem.id;
        }
      }

      if (!resolvedWarehouseItemId && payload.name.trim()) {
        const existingByName = await tx.queryOne<{ id: string }>(
          `SELECT id FROM warehouse_items
           WHERE tenant_id = $1 AND lower(btrim(name)) = lower(btrim($2)) AND deleted_at IS NULL
           ORDER BY updated_at DESC
           LIMIT 1`,
          [tenantId, payload.name.trim()],
        );
        if (existingByName) {
          resolvedWarehouseItemId = existingByName.id;
        }
      }

      // 2. If save_to_catalog is requested and still not in warehouse, create catalog item
      let createdWarehouseItem = false;
      if (payload.save_to_catalog && !resolvedWarehouseItemId) {
        const newWarehouseRow = await tx.queryOne<{ id: string }>(
          `INSERT INTO warehouse_items
             (tenant_id, sku, name, unit, retail_price, cost_price)
           VALUES ($1, $2, $3, 'шт', $4, $5)
           RETURNING id`,
          [
            tenantId,
            articleClean === "Б/А" ? "" : articleClean,
            payload.name.trim(),
            payload.retail_price,
            payload.cost_price,
          ],
        );
        if (newWarehouseRow) {
          resolvedWarehouseItemId = newWarehouseRow.id;
          createdWarehouseItem = true;
        }
      }

      // 2.5. Сохраняем установленную в наряде розничную цену в карточке товара на складе
      if (resolvedWarehouseItemId && !createdWarehouseItem && payload.retail_price > 0) {
        await this.syncWarehouseRetailPriceInTx(
          tx,
          tenantId,
          resolvedWarehouseItemId,
          payload.retail_price,
        );
      }

      // 3. Проверка остатка на складе, если отключена продажа в минус
      if (resolvedWarehouseItemId) {
        const settings = await warehouseService.getSettings(tenantId);
        if (!settings.allowNegativeStock) {
          const stockRow = await tx.queryOne<{ available: string | number }>(
            `SELECT (
               COALESCE((SELECT SUM(remaining_quantity) FROM warehouse_batches WHERE tenant_id = $1 AND item_id = $2), 0)
               - COALESCE((SELECT SUM(quantity) FROM warehouse_reservations WHERE tenant_id = $1 AND item_id = $2 AND status = 'reserved'), 0)
             ) AS available`,
            [tenantId, resolvedWarehouseItemId],
          );
          const available = Number(stockRow?.available ?? 0);
          if (available < payload.quantity) {
            throw new ValidationError("Недостаточно товара на складе. Продажа в минус отключена.", {});
          }
        }
      }

      const partStatus =
        payload.status ??
        (payload.add_to_purchase_request
          ? "needs_purchase"
          : resolvedWarehouseItemId
            ? "reserved"
            : "used");

      let resolvedCostPrice = payload.cost_price;
      let costSource = "manual";

      if (resolvedWarehouseItemId) {
        const fifoEstimate = await warehouseService.estimateFifoUnitCost(
          tx,
          tenantId,
          resolvedWarehouseItemId,
          payload.quantity,
        );
        if (
          fifoEstimate.hasBatches &&
          (payload.cost_price === 0 || Math.abs(payload.cost_price - fifoEstimate.itemCostPrice) < 0.01)
        ) {
          resolvedCostPrice = fifoEstimate.unitCost;
          costSource = "estimated_fifo";
        }
      }

      const row = await tx.queryOneOrThrow<RepairPartRow>(
        `INSERT INTO repair_parts
           (tenant_id, repair_order_id, warehouse_item_id, status, name, article, quantity, retail_price, cost_price, cost_source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING ${PART_COLUMNS}`,
        [
          tenantId,
          orderId,
          resolvedWarehouseItemId,
          partStatus,
          payload.name,
          payload.article ?? "",
          payload.quantity,
          payload.retail_price,
          resolvedCostPrice,
          costSource,
        ],
      );

      // Если деталь привязана к складу, фиксируем резервирование
      if (resolvedWarehouseItemId) {
        await tx.query(
          `INSERT INTO warehouse_reservations
             (tenant_id, repair_order_id, item_id, quantity, status)
           VALUES ($1, $2, $3, $4, 'reserved')`,
          [tenantId, orderId, resolvedWarehouseItemId, payload.quantity],
        );

        await tx.query(
          `INSERT INTO warehouse_movements
             (tenant_id, item_id, repair_order_id, repair_part_id, type, quantity, cost_price, description)
           VALUES ($1, $2, $3, $4, 'reserve', $5, $6, $7)`,
          [
            tenantId,
            resolvedWarehouseItemId,
            orderId,
            row.id,
            payload.quantity,
            resolvedCostPrice,
            `Резерв под наряд №${orderId.slice(0, 8)} (${payload.name})`,
          ],
        );
      }

      // Если установлен флаг «Добавить в заявку на закупку»
      if (payload.add_to_purchase_request) {
        await warehouseService.createPurchaseRequest(tenantId, null, {
          repair_order_id: orderId,
          item_id: resolvedWarehouseItemId ?? undefined,
          item_name: payload.name,
          sku: payload.article ?? "",
          quantity: payload.quantity,
          unit: "шт",
          estimated_price: payload.cost_price ?? 0,
          comment: `Автоматически из наряда №${orderId.slice(0, 8)}`,
        });
      }

      return { part: toRepairPartDTO(row), shouldRecalculate: true };
    });

    if (shouldRecalculate) {
      void this.recalculateOrderCost(tenantId, orderId).then(() => {
        void this.getOrderDealId(tenantId, orderId).then((dealId) => {
          if (dealId) void this.syncDealBudgetFromRepairs(tenantId, dealId);
        });
      });
    }

    return part;
  }

  async updatePart(
    tenantId: string,
    orderId: string,
    partId: string,
    payload: UpdatePartPayload,
  ): Promise<RepairPartDTO | null> {
    await this.assertEditable(tenantId, orderId);

    const assignments: string[] = [];
    const params: SqlParam[] = [tenantId, orderId, partId];

    const push = (column: string, value: SqlParam): void => {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    };

    if (payload.name !== undefined) push("name", payload.name);
    if (payload.article !== undefined) push("article", payload.article);
    if (payload.quantity !== undefined) push("quantity", payload.quantity);
    if (payload.retail_price !== undefined) push("retail_price", payload.retail_price);
    if (payload.cost_price !== undefined) push("cost_price", payload.cost_price);

    const updated = await withTenant(tenantId, async (tx) => {
      if (assignments.length === 0) {
        const existing = await tx.queryOne<RepairPartRow>(
          `SELECT ${PART_COLUMNS} FROM repair_parts
           WHERE tenant_id = $1 AND repair_order_id = $2 AND id = $3`,
          [tenantId, orderId, partId],
        );
        return existing === null ? null : toRepairPartDTO(existing);
      }

      const row = await tx.queryOne<RepairPartRow>(
        `UPDATE repair_parts SET ${assignments.join(", ")}
         WHERE tenant_id = $1 AND repair_order_id = $2 AND id = $3
         RETURNING ${PART_COLUMNS}`,
        params,
      );

      if (
        row !== null &&
        row.warehouse_item_id &&
        payload.retail_price !== undefined &&
        payload.retail_price > 0
      ) {
        await this.syncWarehouseRetailPriceInTx(
          tx,
          tenantId,
          row.warehouse_item_id,
          payload.retail_price,
        );
      }

      return row === null ? null : toRepairPartDTO(row);
    });

    if (updated !== null && assignments.length > 0) {
      void this.recalculateOrderCost(tenantId, orderId).then(() => {
        void this.getOrderDealId(tenantId, orderId).then((dealId) => {
          if (dealId) void this.syncDealBudgetFromRepairs(tenantId, dealId);
        });
      });
    }

    return updated;
  }

  async deletePart(tenantId: string, orderId: string, partId: string): Promise<boolean> {
    const deleted = await withTenant(tenantId, async (tx) => {
      const row = await tx.queryOne<{
        id: string;
        warehouse_item_id: string | null;
        quantity: number;
        consumed_at: Date | string | null;
      }>(
        `DELETE FROM repair_parts
         WHERE tenant_id = $1 AND repair_order_id = $2 AND id = $3
         RETURNING id, warehouse_item_id, quantity, consumed_at`,
        [tenantId, orderId, partId],
      );

      if (row && row.warehouse_item_id && row.consumed_at === null) {
        await tx.query(
          `UPDATE warehouse_reservations
           SET status = 'released', updated_at = now()
           WHERE id = (
             SELECT id FROM warehouse_reservations
             WHERE tenant_id = $1 AND repair_order_id = $2 AND item_id = $3 AND status = 'reserved'
             ORDER BY created_at DESC
             LIMIT 1
           )`,
          [tenantId, orderId, row.warehouse_item_id],
        );
      }

      return row !== null;
    });

    if (deleted) {
      void this.recalculateOrderCost(tenantId, orderId).then(() => {
        void this.getOrderDealId(tenantId, orderId).then((dealId) => {
          if (dealId) void this.syncDealBudgetFromRepairs(tenantId, dealId);
        });
      });
    }

    return deleted;
  }

  // -------------------------------------------------------------------------
  // Notes & photos
  // -------------------------------------------------------------------------

  async addNote(
    tenantId: string,
    orderId: string,
    author: { id: string; name: string },
    payload: CreateNotePayload,
  ) {
    return withTenant(tenantId, async (tx) => {
      const order = await tx.queryOne<{ id: string; deal_id: string | null; ticket_number: string }>(
        `SELECT id, deal_id, ticket_number FROM repair_orders
         WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, orderId],
      );

      if (order === null) {
        throw new NotFoundError("Repair order not found");
      }

      const row = await tx.queryOneOrThrow<RepairNoteRow>(
        `INSERT INTO repair_notes
           (tenant_id, repair_order_id, author_id, author_name, kind, content)
         VALUES ($1, $2, $3, $4, 'note', $5)
         RETURNING ${NOTE_COLUMNS}`,
        [tenantId, orderId, author.id, author.name, payload.content],
      );

      // Сквозная синхронизация со сделкой (Dual-Entity Activity Sync)
      if (order.deal_id) {
        const userExists = await tx.queryOne<{ id: string }>(
          `SELECT id FROM users WHERE tenant_id = $1 AND id = $2`,
          [tenantId, author.id],
        );
        const createdByUserId = userExists ? author.id : null;

        const noteTitle = `Наряд №${order.ticket_number}`;
        const dealNoteRow = await tx.queryOne<{ id: string }>(
          `INSERT INTO notes (tenant_id, title, body, deal_id, repair_order_id, created_by)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [tenantId, noteTitle, payload.content, order.deal_id, order.id, createdByUserId],
        );

        if (dealNoteRow) {
          await tx.query(
            `INSERT INTO note_targets (tenant_id, note_id, target_type, target_id)
             VALUES ($1, $2, 'deal', $3)
             ON CONFLICT (note_id, target_type, target_id) DO NOTHING`,
            [tenantId, dealNoteRow.id, order.deal_id],
          );
        }
      }

      return toRepairNoteDTO({ ...row, deal_id: order.deal_id });
    });
  }

  async deleteNote(tenantId: string, orderId: string, noteId: string): Promise<boolean> {
    return withTenant(tenantId, async (tx) => {
      const existing = await tx.queryOne<{ id: string; content: string; kind: string }>(
        `SELECT id, content, kind FROM repair_notes
         WHERE tenant_id = $1 AND repair_order_id = $2 AND id = $3`,
        [tenantId, orderId, noteId],
      );

      if (existing === null) return false;

      await tx.query(
        `DELETE FROM repair_notes
         WHERE tenant_id = $1 AND repair_order_id = $2 AND id = $3`,
        [tenantId, orderId, noteId],
      );

      // Clean up synced note in CRM notes table if exists
      await tx.query(
        `UPDATE notes SET deleted_at = now()
         WHERE tenant_id = $1
           AND (repair_order_id = $2 OR (body = $3 AND deal_id = (SELECT deal_id FROM repair_orders WHERE id = $2)))
           AND deleted_at IS NULL`,
        [tenantId, orderId, existing.content],
      );

      return true;
    });
  }

  async addPhoto(
    tenantId: string,
    orderId: string,
    uploadedBy: string,
    payload: CreatePhotoPayload,
  ) {
    return withTenant(tenantId, async (tx) => {
      const order = await tx.queryOne<{ id: string }>(
        `SELECT id FROM repair_orders
         WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, orderId],
      );

      if (order === null) {
        throw new NotFoundError("Repair order not found");
      }

      const row = await tx.queryOneOrThrow<RepairPhotoRow>(
        `INSERT INTO repair_photos (tenant_id, repair_order_id, url, caption, uploaded_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING ${PHOTO_COLUMNS}`,
        [tenantId, orderId, payload.url, payload.caption ?? "", uploadedBy],
      );

      // Mirror the url into the denormalised array the list view reads.
      await tx.query(
        `UPDATE repair_orders
         SET defect_photos = array_append(defect_photos, $3)
         WHERE tenant_id = $1 AND id = $2 AND NOT ($3 = ANY(defect_photos))`,
        [tenantId, orderId, payload.url],
      );

      return toRepairPhotoDTO(row);
    });
  }

  async softDelete(tenantId: string, id: string): Promise<boolean> {
    const row = await queryOne<{ id: string; deal_id: string | null }>(
      `UPDATE repair_orders SET deleted_at = now()
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
       RETURNING id, deal_id`,
      [tenantId, id],
    );

    if (row?.deal_id) {
      void this.syncDealBudgetFromRepairs(tenantId, row.deal_id);
      void dealsService.syncDealCompletionFromRepairs(tenantId, row.deal_id);
    }

    return row !== null;
  }

  /**
   * Пакетное удаление наряд-заказов (soft-delete).
   */
  async batchDelete(
    tenantId: string,
    idsOrPayload: string[] | BulkActionPayload,
  ): Promise<{ count: number; ids: string[] }> {
    const ids = await this.resolveRepairTargetIds(tenantId, idsOrPayload);
    if (ids.length === 0) return { count: 0, ids: [] };
    const rows = await query<{ id: string; deal_id: string | null }>(
      `UPDATE repair_orders SET deleted_at = now()
       WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL
       RETURNING id, deal_id`,
      [tenantId, ids],
    );
    const dealIds = Array.from(new Set(rows.map((r) => r.deal_id).filter((d): d is string => Boolean(d))));
    for (const dealId of dealIds) {
      void this.syncDealBudgetFromRepairs(tenantId, dealId);
      void dealsService.syncDealCompletionFromRepairs(tenantId, dealId);
    }
    return { count: rows.length, ids: rows.map((r) => r.id) };
  }

  /**
   * Пакетная смена статуса наряд-заказов.
   */
  async batchUpdateStatus(
    tenantId: string,
    idsOrPayload: string[] | BulkActionPayload,
    status: RepairStatus,
    author: { id: string; name: string },
    comment?: string,
  ): Promise<{ updated: number; ids: string[]; errors: { id: string; error: string }[] }> {
    const ids = await this.resolveRepairTargetIds(tenantId, idsOrPayload);
    const updatedIds: string[] = [];
    const errors: { id: string; error: string }[] = [];

    for (const id of ids) {
      try {
        await this.changeStatus(tenantId, id, author, {
          status,
          comment: comment || `Пакетное изменение статуса на «${status}»`,
        });
        updatedIds.push(id);
      } catch {
        // Если штатный FSM-переход требует промежуточных этапов,
        // администратор/менеджер в пакете переводит принудительно с сохранением аудита
        try {
          await withTenant(tenantId, async (tx) => {
            const current = await tx.queryOne<RepairOrderRow>(
              `SELECT ${ORDER_COLUMNS} FROM repair_orders WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
              [tenantId, id],
            );
            if (!current) return;

            const from = current.status;
            if (from === status) {
              updatedIds.push(id);
              return;
            }

            const row = await tx.queryOne<RepairOrderRow>(
              `UPDATE repair_orders
               SET status = $3,
                   completed_at = CASE WHEN $3 = 'ready' THEN COALESCE(completed_at, now()) ELSE completed_at END,
                   delivered_at = CASE WHEN $3 = 'issued' THEN COALESCE(delivered_at, now()) ELSE delivered_at END
               WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
               RETURNING ${ORDER_COLUMNS}`,
              [tenantId, id, status],
            );

            if (row) {
              await tx.query(
                `INSERT INTO repair_notes
                   (tenant_id, repair_order_id, author_id, author_name, kind, content, from_status, to_status)
                 VALUES ($1, $2, $3, $4, 'status', $5, $6, $7)`,
                [
                  tenantId,
                  id,
                  author.id,
                  author.name,
                  comment || `Пакетное обновление статуса: ${from} → ${status}`,
                  from,
                  status,
                ],
              );
              updatedIds.push(id);
            }
          });
        } catch (fallbackErr: unknown) {
          const msg = fallbackErr instanceof Error ? fallbackErr.message : "Не удалось обновить статус";
          errors.push({ id, error: msg });
        }
      }
    }

    if (updatedIds.length > 0) {
      void (async () => {
        try {
          const dealRows = await query<{ deal_id: string }>(
            `SELECT DISTINCT deal_id FROM repair_orders WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND deal_id IS NOT NULL AND deleted_at IS NULL`,
            [tenantId, updatedIds],
          );
          for (const { deal_id } of dealRows) {
            void this.syncDealBudgetFromRepairs(tenantId, deal_id);
            if (status !== "rejected") {
              void dealsService.syncDealProgressFromRepairs(tenantId, deal_id, author.id);
            }
            void dealsService.syncDealCompletionFromRepairs(tenantId, deal_id, author.id);
          }
        } catch (e) {
          console.error("Failed to sync deals after batch status update", e);
        }
      })();
    }

    return { updated: updatedIds.length, ids: updatedIds, errors };
  }

  /**
   * Смена статуса оплаты наряда (unpaid, invoiced, paid).
   */
  async updatePaymentStatus(
    tenantId: string,
    id: string,
    paymentStatus: RepairPaymentStatus,
  ): Promise<RepairOrderDTO> {
    const current = await this.get(tenantId, id);
    if (!current) {
      throw new NotFoundError("Repair order not found");
    }

    await query(
      `UPDATE repair_orders
       SET payment_status = $1, updated_at = now()
       WHERE tenant_id = $2 AND id = $3 AND deleted_at IS NULL`,
      [paymentStatus, tenantId, id],
    );

    // Автоматическая фиксация ДДС сплита при оплате
    if (paymentStatus === "paid" && current.paymentStatus !== "paid") {
      void (async () => {
        try {
          const [totals, splitRow] = await Promise.all([
            this.totals(tenantId, id),
            queryOne<{ works_total: string; courier_total: string }>(
              `SELECT
                 COALESCE(SUM(cost) FILTER (WHERE NOT (${COURIER_DESCRIPTION_SQL_CONDITION})), 0)::text AS works_total,
                 COALESCE(SUM(cost) FILTER (WHERE ${COURIER_DESCRIPTION_SQL_CONDITION}), 0)::text AS courier_total
               FROM repair_works
               WHERE tenant_id = $1 AND repair_order_id = $2`,
              [tenantId, id],
            ),
          ]);
          const worksAmount = splitRow ? Math.round(Number(splitRow.works_total || 0) * 100) / 100 : totals.worksTotal;
          const courierAmount = splitRow ? Math.round(Number(splitRow.courier_total || 0) * 100) / 100 : 0;
          await financeService.recordRepairOrderPayment(
            tenantId,
            id,
            current.ticketNumber,
            current.customerName,
            worksAmount,
            totals.partsRetailTotal,
            undefined,
            courierAmount,
          );
        } catch (err) {
          console.error("Failed to record ДДС payment in finance", { err, orderId: id });
        }
      })();
    }

    const updated = await this.get(tenantId, id);
    if (!updated) {
      throw new NotFoundError("Repair order not found after update");
    }
    if (updated.dealId) {
      void dealsService.syncDealCompletionFromRepairs(tenantId, updated.dealId);
    }
    return updated;
  }

  /**
   * Пакетная смена статуса оплаты наряд-заказов.
   */
  async batchUpdatePaymentStatus(
    tenantId: string,
    idsOrPayload: string[] | BulkActionPayload,
    paymentStatus: RepairPaymentStatus,
  ): Promise<{ updated: number; ids: string[] }> {
    const ids = await this.resolveRepairTargetIds(tenantId, idsOrPayload);
    if (ids.length === 0) {
      return { updated: 0, ids: [] };
    }
    await query(
      `UPDATE repair_orders
       SET payment_status = $1, updated_at = now()
       WHERE tenant_id = $2 AND id = ANY($3::uuid[]) AND deleted_at IS NULL`,
      [paymentStatus, tenantId, ids],
    );

    if (ids.length > 0) {
      void (async () => {
        try {
          const dealRows = await query<{ deal_id: string }>(
            `SELECT DISTINCT deal_id FROM repair_orders WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND deal_id IS NOT NULL AND deleted_at IS NULL`,
            [tenantId, ids],
          );
          for (const { deal_id } of dealRows) {
            void dealsService.syncDealCompletionFromRepairs(tenantId, deal_id);
          }
        } catch (e) {
          console.error("Failed to sync deals after batch payment status update", e);
        }
      })();
    }

    return { updated: ids.length, ids };
  }

  /**
   * Reactive lookup for customer identification during repair intake.
   * Searches contacts by phone (normalized digits match) or query (name/company).
   * Also asynchronously researches messenger profiles (Telegram, WhatsApp, MAX)
   * with ranking of name confidence and circuit-breaker timeout <= 2.5s.
   * If customer found, also loads their company requisites and active CRM deals.
   */
  async clientLookup(
    tenantId: string,
    params: { phone?: string; query?: string; companyQuery?: string },
  ): Promise<ClientLookupResultDTO> {
    const rawPhone = params.phone?.trim() ?? "";
    const rawQuery = (params.query ?? "").trim().replace(/\s+/g, " ");
    const rawCompanyQuery = (params.companyQuery ?? "").trim().replace(/\s+/g, " ");

    if (!rawPhone && !rawQuery && !rawCompanyQuery) {
      return {
        found: false,
        client: null,
        company: null,
        activeDeals: [],
        candidates: [],
        companyCandidates: [],
        suggestedName: null,
        suggestedSource: null,
        sources: [],
        channelsChecked: [],
        messengerLookupStatus: "idle",
        repairsCount: 0,
        existsInCrm: false,
        existingContact: null,
      };
    }

    const phoneDigits = normalizePhoneDigits(rawPhone);
    const shouldResearchMessengers = phoneDigits.length >= 10 && phoneDigits.length <= 15;

    // Параллельный запуск поиска по мессенджерам вне длительной блокировки DB-соединения
    const enrichmentService = new CrmEnrichmentService();
    const messengerPromise = shouldResearchMessengers
      ? enrichmentService.lookupClientByPhone(tenantId, rawPhone, { timeoutMs: 2300 }).catch(() => null)
      : Promise.resolve(null);

    const dbResult = await withTenant(tenantId, async (tx) => {
      type ContactLookupRow = {
        id: string;
        first_name: string;
        last_name: string | null;
        middle_name: string | null;
        phone: string | null;
        additional_phones?: unknown;
        email: string | null;
        company_id: string | null;
        company_name: string | null;
      };

      let contact: ContactLookupRow | null = null;
      let matchedBy: "phone" | "name" | null = null;
      const candidates: ClientLookupCandidateDTO[] = [];
      const companyCandidates: ClientLookupCompanyCandidateDTO[] = [];
      const seenContactIds = new Set<string>();
      const seenGuestPhones = new Set<string>();

      const buildFullName = (row: Pick<ContactLookupRow, "first_name" | "last_name" | "middle_name">) =>
        [row.last_name, row.first_name, row.middle_name].filter(Boolean).join(" ").trim() || row.first_name;

      // 1. Поиск кандидатов по цифрам телефона (от 3 цифр: подстрока, подпоследовательность, неупорядоченные цифры)
      if (phoneDigits.length >= 3) {
        const variants = buildPhoneQueryVariants(rawPhone);
        const primaryDigits = variants[0] ?? phoneDigits;
        const phoneParams: SqlParam[] = [tenantId];
        const phoneExpr = `regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g')`;
        const extraExpr = `regexp_replace(COALESCE(extra ->> 'number', ''), '[^0-9]', '', 'g')`;

        const phoneVariantGroups: string[] = [];
        const extraVariantGroups: string[] = [];

        for (const variant of variants) {
          const multisetPatterns = buildDigitMultisetPatterns(variant);
          if (multisetPatterns.length === 0) continue;
          const pConds: string[] = [];
          const eConds: string[] = [];
          for (const pat of multisetPatterns) {
            phoneParams.push(pat);
            const ph = `$${phoneParams.length}`;
            pConds.push(`${phoneExpr} LIKE ${ph}`);
            eConds.push(`${extraExpr} LIKE ${ph}`);
          }
          phoneVariantGroups.push(`(${pConds.join(" AND ")})`);
          extraVariantGroups.push(`(${eConds.join(" AND ")})`);
        }

        if (phoneVariantGroups.length > 0) {
          phoneParams.push(`%${primaryDigits}%`);
          const substrPh = `$${phoneParams.length}`;
          phoneParams.push(buildSubsequenceLikePattern(primaryDigits));
          const subseqPh = `$${phoneParams.length}`;

          const contactRows = await tx.query<ContactLookupRow>(
            `SELECT id, first_name, last_name, middle_name, phone, additional_phones, email, company_id, company_name
             FROM contacts
             WHERE tenant_id = $1 AND deleted_at IS NULL
               AND (
                 (${phoneVariantGroups.join(" OR ")})
                 OR EXISTS (
                   SELECT 1
                   FROM jsonb_array_elements(
                     CASE WHEN jsonb_typeof(additional_phones) = 'array' THEN additional_phones ELSE '[]'::jsonb END
                   ) AS extra
                   WHERE (${extraVariantGroups.join(" OR ")})
                 )
               )
             ORDER BY
               CASE
                 WHEN ${phoneExpr} LIKE ${substrPh} THEN 0
                 WHEN ${phoneExpr} LIKE ${subseqPh} THEN 1
                 ELSE 2
               END,
               updated_at DESC
             LIMIT 100`,
            phoneParams,
          );

          for (const row of contactRows) {
            const additionalPhones = extractAdditionalPhoneNumbers(row.additional_phones);
            const match = matchBestContactPhone([row.phone, ...additionalPhones], rawPhone);
            if (!match.matched || !match.kind) continue;

            seenContactIds.add(row.id);
            candidates.push({
              id: row.id,
              firstName: row.first_name,
              lastName: row.last_name ?? "",
              middleName: row.middle_name ?? "",
              fullName: buildFullName(row),
              phone: row.phone ?? "",
              additionalPhones,
              matchedPhone: match.matchedPhone,
              email: row.email ?? null,
              companyId: row.company_id ?? null,
              companyName: row.company_name ?? null,
              matchKind: match.kind,
              score: match.score,
            });
          }

          candidates.sort((a, b) => b.score - a.score);
        }
      }

      // 2. Поиск контактов по ФИО/названию компании/ИНН, если не введены 3+ цифр телефона.
      if (candidates.length === 0 && phoneDigits.length < 3 && rawQuery.length >= 2) {
        const queryTokens = splitSearchTokens(rawQuery);
        if (queryTokens.length > 0) {
          const textParams: SqlParam[] = [tenantId];
          const tokenConds: string[] = [];
          const haystackExpr = `CONCAT_WS(' ', c.first_name, c.last_name, c.middle_name, c.company_name, comp.name, comp.inn)`;
          for (const token of queryTokens) {
            textParams.push(`%${token}%`);
            tokenConds.push(`${haystackExpr} ILIKE $${textParams.length}`);
          }
          textParams.push(`%${rawQuery}%`);
          const fullSubstrPh = `$${textParams.length}`;
          textParams.push(`${rawQuery}%`);
          const prefixPh = `$${textParams.length}`;

          const matchedRows = await tx.query<
            ContactLookupRow & { joined_company_name: string | null }
          >(
            `SELECT c.id, c.first_name, c.last_name, c.middle_name, c.phone, c.additional_phones,
                    c.email, c.company_id, c.company_name, comp.name AS joined_company_name
             FROM contacts c
             LEFT JOIN companies comp
               ON comp.id = c.company_id
              AND comp.tenant_id = c.tenant_id
              AND comp.deleted_at IS NULL
             WHERE c.tenant_id = $1 AND c.deleted_at IS NULL
               AND ${tokenConds.join(" AND ")}
             ORDER BY
               CASE
                 WHEN COALESCE(comp.name, c.company_name, '') ILIKE ${prefixPh}
                   OR CONCAT_WS(' ', c.last_name, c.first_name) ILIKE ${prefixPh}
                   OR CONCAT_WS(' ', c.first_name, c.last_name) ILIKE ${prefixPh} THEN 0
                 WHEN COALESCE(comp.name, c.company_name, '') ILIKE ${fullSubstrPh}
                   OR CONCAT_WS(' ', c.last_name, c.first_name, c.middle_name) ILIKE ${fullSubstrPh} THEN 1
                 ELSE 2
               END,
               c.updated_at DESC
             LIMIT 15`,
            textParams,
          );

          const lowerQuery = rawQuery.toLowerCase();
          for (const row of matchedRows) {
            if (seenContactIds.has(row.id)) continue;
            seenContactIds.add(row.id);
            const resolvedCompanyName = row.joined_company_name ?? row.company_name ?? null;
            const fullName = buildFullName(row);
            const isExactOrPrefix =
              (resolvedCompanyName ?? "").toLowerCase().startsWith(lowerQuery) ||
              fullName.toLowerCase().startsWith(lowerQuery);
            candidates.push({
              id: row.id,
              firstName: row.first_name,
              lastName: row.last_name ?? "",
              middleName: row.middle_name ?? "",
              fullName,
              phone: row.phone ?? "",
              additionalPhones: extractAdditionalPhoneNumbers(row.additional_phones),
              matchedPhone: row.phone ?? "",
              email: row.email ?? null,
              companyId: row.company_id ?? null,
              companyName: resolvedCompanyName,
              matchKind: isExactOrPrefix ? "exact" : "substring",
              score: isExactOrPrefix ? 95 : 85,
            });
          }

          // Обратная совместимость: автоподставляем только при единственном точном совпадении
          if (matchedRows.length === 1 && rawQuery.length >= 3) {
            const only = matchedRows[0]!;
            const resolvedCompanyName = (only.joined_company_name ?? only.company_name ?? "").trim().toLowerCase();
            const fullNameLower = buildFullName(only).toLowerCase();
            if (resolvedCompanyName === lowerQuery || fullNameLower === lowerQuery) {
              matchedBy = "name";
              contact = {
                ...only,
                company_name: only.joined_company_name ?? only.company_name ?? null,
              };
            }
          }
        }
      }

      // 2б. Поиск компаний (частичный, без учёта регистра и лишних пробелов) с batch-загрузкой контактов
      const companyNeedle =
        rawCompanyQuery.length >= 2
          ? rawCompanyQuery
          : phoneDigits.length < 3 && rawQuery.length >= 2
            ? rawQuery
            : "";

      if (companyNeedle.length >= 2) {
        const companyTokens = splitSearchTokens(companyNeedle);
        if (companyTokens.length > 0) {
          const compParams: SqlParam[] = [tenantId];
          const compConds: string[] = [];
          const compHaystack = `CONCAT_WS(' ', c.name, c.inn, c.legal_address, c.phone)`;
          for (const token of companyTokens) {
            compParams.push(`%${token}%`);
            compConds.push(`${compHaystack} ILIKE $${compParams.length}`);
          }
          compParams.push(`${companyNeedle}%`);
          const compPrefixPh = `$${compParams.length}`;
          compParams.push(`%${companyNeedle}%`);
          const compSubstrPh = `$${compParams.length}`;

          const compRows = await tx.query<{
            id: string;
            name: string;
            inn: string | null;
            ogrn: string | null;
            bik: string | null;
            account_number: string | null;
            legal_address: string | null;
            phone: string | null;
            email: string | null;
          }>(
            `SELECT c.id, c.name, c.inn, c.ogrn, c.bik, c.account_number, c.legal_address, c.phone, c.email
             FROM companies c
             WHERE c.tenant_id = $1 AND c.deleted_at IS NULL
               AND ${compConds.join(" AND ")}
             ORDER BY
               CASE
                 WHEN c.name ILIKE ${compPrefixPh} THEN 0
                 WHEN c.name ILIKE ${compSubstrPh} THEN 1
                 ELSE 2
               END,
               c.updated_at DESC
             LIMIT 15`,
            compParams,
          );

          const contactsByCompanyId = new Map<string, ClientLookupCompanyContactDTO[]>();
          const companyIds = compRows.map((r) => r.id);
          if (companyIds.length > 0) {
            const linkedContacts = await tx.query<{
              id: string;
              first_name: string;
              last_name: string | null;
              middle_name: string | null;
              phone: string | null;
              email: string | null;
              company_id: string;
            }>(
              `SELECT id, first_name, last_name, middle_name, phone, email, company_id
               FROM contacts
               WHERE tenant_id = $1
                 AND company_id = ANY($2::uuid[])
                 AND deleted_at IS NULL
               ORDER BY updated_at DESC
               LIMIT 100`,
              [tenantId, companyIds],
            );

            for (const lc of linkedContacts) {
              const list = contactsByCompanyId.get(lc.company_id) ?? [];
              list.push({
                id: lc.id,
                firstName: lc.first_name,
                lastName: lc.last_name ?? "",
                middleName: lc.middle_name ?? "",
                fullName: buildFullName(lc),
                phone: lc.phone ?? "",
                email: lc.email ?? null,
              });
              contactsByCompanyId.set(lc.company_id, list);
            }
          }

          const seenCompanyNames = new Set<string>();
          for (const cr of compRows) {
            seenCompanyNames.add(cr.name.trim().toLowerCase());
            companyCandidates.push({
              id: cr.id,
              name: cr.name,
              inn: cr.inn ?? "",
              ogrn: cr.ogrn ?? "",
              bik: cr.bik ?? "",
              accountNumber: cr.account_number ?? "",
              legalAddress: cr.legal_address ?? "",
              phone: cr.phone ?? "",
              email: cr.email ?? "",
              contacts: contactsByCompanyId.get(cr.id) ?? [],
            });
          }

          // Контакты без company_id, но с заполненным строковым company_name
          if (companyCandidates.length < 15) {
            const orphanParams: SqlParam[] = [tenantId];
            const orphanConds: string[] = [];
            for (const token of companyTokens) {
              orphanParams.push(`%${token}%`);
              orphanConds.push(`company_name ILIKE $${orphanParams.length}`);
            }
            const orphanRows = await tx.query<{
              id: string;
              first_name: string;
              last_name: string | null;
              middle_name: string | null;
              phone: string | null;
              email: string | null;
              company_name: string;
            }>(
              `SELECT id, first_name, last_name, middle_name, phone, email, company_name
               FROM contacts
               WHERE tenant_id = $1
                 AND deleted_at IS NULL
                 AND company_id IS NULL
                 AND company_name IS NOT NULL
                 AND btrim(company_name) <> ''
                 AND ${orphanConds.join(" AND ")}
               ORDER BY updated_at DESC
               LIMIT 10`,
              orphanParams,
            );

            const groupedOrphans = new Map<string, ClientLookupCompanyCandidateDTO>();
            for (const row of orphanRows) {
              const cleanName = row.company_name.trim();
              const key = cleanName.toLowerCase();
              if (seenCompanyNames.has(key)) continue;
              const existing = groupedOrphans.get(key);
              const contactItem: ClientLookupCompanyContactDTO = {
                id: row.id,
                firstName: row.first_name,
                lastName: row.last_name ?? "",
                middleName: row.middle_name ?? "",
                fullName: buildFullName(row),
                phone: row.phone ?? "",
                email: row.email ?? null,
              };
              if (existing) {
                existing.contacts.push(contactItem);
              } else {
                groupedOrphans.set(key, {
                  id: "",
                  name: cleanName,
                  inn: "",
                  ogrn: "",
                  bik: "",
                  accountNumber: "",
                  legalAddress: "",
                  phone: "",
                  email: "",
                  contacts: [contactItem],
                });
              }
            }

            for (const orphanComp of groupedOrphans.values()) {
              if (companyCandidates.length >= 15) break;
              companyCandidates.push(orphanComp);
            }
          }
        }
      }

      // 3. Дополнение кандидатов из прошлых нарядов repair_orders, если в contacts найдено меньше 10
      if (phoneDigits.length >= 3 && candidates.length < 10) {
        const variants = buildPhoneQueryVariants(rawPhone);
        const roParams: SqlParam[] = [tenantId];
        const roPhoneExpr = `regexp_replace(COALESCE(customer_phone, ''), '[^0-9]', '', 'g')`;
        const roVariantGroups: string[] = [];

        for (const variant of variants) {
          const multisetPatterns = buildDigitMultisetPatterns(variant);
          if (multisetPatterns.length === 0) continue;
          const conds: string[] = [];
          for (const pat of multisetPatterns) {
            roParams.push(pat);
            conds.push(`${roPhoneExpr} LIKE $${roParams.length}`);
          }
          roVariantGroups.push(`(${conds.join(" AND ")})`);
        }

        if (roVariantGroups.length > 0) {
          const roRows = await tx.query<{
            customer_id: string | null;
            customer_name: string;
            customer_phone: string;
          }>(
            `SELECT customer_id, customer_name, customer_phone
             FROM repair_orders
             WHERE tenant_id = $1 AND deleted_at IS NULL
               AND (${roVariantGroups.join(" OR ")})
             ORDER BY created_at DESC
             LIMIT 30`,
            roParams,
          );

          for (const ro of roRows) {
            const match = matchBestContactPhone([ro.customer_phone], rawPhone);
            if (!match.matched || !match.kind) continue;
            if (ro.customer_id && seenContactIds.has(ro.customer_id)) continue;

            const roDigits = normalizePhoneDigits(ro.customer_phone);
            if (!ro.customer_id && roDigits && seenGuestPhones.has(roDigits)) continue;

            let linkedContact: ContactLookupRow | null = null;
            if (ro.customer_id) {
              linkedContact = await tx.queryOne<ContactLookupRow>(
                `SELECT id, first_name, last_name, middle_name, phone, additional_phones, email, company_id, company_name
                 FROM contacts
                 WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
                [tenantId, ro.customer_id],
              );
            }

            if (linkedContact) {
              seenContactIds.add(linkedContact.id);
              const additionalPhones = extractAdditionalPhoneNumbers(linkedContact.additional_phones);
              const bestMatch = matchBestContactPhone(
                [linkedContact.phone, ...additionalPhones, ro.customer_phone],
                rawPhone,
              );
              candidates.push({
                id: linkedContact.id,
                firstName: linkedContact.first_name,
                lastName: linkedContact.last_name ?? "",
                middleName: linkedContact.middle_name ?? "",
                fullName: buildFullName(linkedContact),
                phone: linkedContact.phone ?? ro.customer_phone,
                additionalPhones,
                matchedPhone: bestMatch.matched ? bestMatch.matchedPhone : ro.customer_phone,
                email: linkedContact.email ?? null,
                companyId: linkedContact.company_id ?? null,
                companyName: linkedContact.company_name ?? null,
                matchKind: bestMatch.kind ?? match.kind,
                score: bestMatch.matched ? bestMatch.score : match.score,
              });
            } else if (ro.customer_name) {
              if (roDigits) seenGuestPhones.add(roDigits);
              const parts = ro.customer_name.trim().split(/\s+/);
              const firstName = parts[0] || ro.customer_name;
              const lastName = parts.slice(1).join(" ");
              candidates.push({
                id: ro.customer_id ?? "",
                firstName,
                lastName,
                middleName: "",
                fullName: ro.customer_name.trim(),
                phone: ro.customer_phone,
                additionalPhones: [],
                matchedPhone: ro.customer_phone,
                email: null,
                companyId: null,
                companyName: null,
                matchKind: match.kind,
                score: match.score,
              });
            }
          }

          candidates.sort((a, b) => b.score - a.score);
        }
      }

      const topCandidates = candidates.slice(0, 10);

      // Автопривязка контакта — только при длине >= 6 и точном/подстрочном совпадении (не перезаписывать на фрагменте/не по порядку)
      if (!contact && phoneDigits.length >= 6) {
        const directMatch = topCandidates.find(
          (c) => c.matchKind === "exact" || c.matchKind === "substring",
        );
        if (directMatch) {
          matchedBy = "phone";
          contact = {
            id: directMatch.id,
            first_name: directMatch.firstName,
            last_name: directMatch.lastName || null,
            middle_name: directMatch.middleName || null,
            phone: directMatch.phone || directMatch.matchedPhone,
            email: directMatch.email,
            company_id: directMatch.companyId,
            company_name: directMatch.companyName,
          };
        }
      }

      // 4. Find company requisites if company_id is present
      let company: ClientLookupResultDTO["company"] = null;
      if (contact && contact.company_id) {
        const compRow = await tx.queryOne<{
          id: string;
          name: string;
          inn: string | null;
          ogrn: string | null;
          bik: string | null;
          account_number: string | null;
          legal_address: string | null;
        }>(
          `SELECT id, name, inn, ogrn, bik, account_number, legal_address
           FROM companies
           WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [tenantId, contact.company_id],
        );
        if (compRow) {
          company = {
            id: compRow.id,
            name: compRow.name,
            inn: compRow.inn ?? "",
            ogrn: compRow.ogrn ?? "",
            bik: compRow.bik ?? "",
            accountNumber: compRow.account_number ?? "",
            legalAddress: compRow.legal_address ?? "",
          };
        }
      }

      // 5. Find active deals associated with this contact or company
      let activeDeals: ClientLookupDealDTO[] = [];
      if (contact && contact.id) {
        const dealRows = await tx.query<{
          id: string;
          title: string;
          description: string | null;
          budget: string | number | null;
          currency: string | null;
          stage_id: string;
          stage_name: string;
          stage_color: string | null;
          pipeline_id: string;
          pipeline_name: string;
          created_at: Date | string;
          owner_name: string | null;
        }>(
          `SELECT
             d.id,
             d.title,
             d.description,
             d.budget,
             d.currency,
             d.stage_id,
             s.name AS stage_name,
             s.color AS stage_color,
             d.pipeline_id,
             p.name AS pipeline_name,
             d.created_at,
             u.name AS owner_name
           FROM deals d
           JOIN stages s ON s.id = d.stage_id
           JOIN pipelines p ON p.id = d.pipeline_id
           LEFT JOIN users u ON u.id = d.owner_id
           WHERE d.tenant_id = $1
             AND d.deleted_at IS NULL
             AND d.closed_at IS NULL
             AND COALESCE(d.status, 'active') NOT IN ('won', 'lost', 'closed')
             AND s.is_won = false
             AND s.is_lost = false
             AND NOT (
               EXISTS (
                 SELECT 1
                 FROM repair_orders ro_any
                 WHERE ro_any.tenant_id = d.tenant_id
                   AND ro_any.deal_id = d.id
                   AND ro_any.deleted_at IS NULL
               )
               AND NOT EXISTS (
                 SELECT 1
                 FROM repair_orders ro_open
                 WHERE ro_open.tenant_id = d.tenant_id
                   AND ro_open.deal_id = d.id
                   AND ro_open.deleted_at IS NULL
                   AND ro_open.status NOT IN ('issued', 'delivered', 'cancelled', 'rejected')
               )
             )
             AND (
               d.contact_id = $2
               ${contact.company_id ? "OR d.company_id = $3" : ""}
             )
           ORDER BY d.created_at DESC
           LIMIT 20`,
          contact.company_id ? [tenantId, contact.id, contact.company_id] : [tenantId, contact.id],
        );

        activeDeals = dealRows.map((d) => ({
          id: d.id,
          title: d.title,
          description: d.description ?? "",
          budget: typeof d.budget === "number" ? d.budget : (parseFloat(String(d.budget || 0)) || 0),
          currency: d.currency || "RUB",
          stageId: d.stage_id,
          stageName: d.stage_name,
          stageColor: d.stage_color || "#4a38f5",
          pipelineId: d.pipeline_id,
          pipelineName: d.pipeline_name,
          createdAt: d.created_at instanceof Date ? d.created_at.toISOString() : String(d.created_at),
          ownerName: d.owner_name ?? null,
        }));
      }

      // 6. Calculate total number of repairs for this client/phone
      let repairsCount = 0;
      const searchSuffix = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
      if (contact || phoneDigits.length >= 6) {
        const countRow = await tx.queryOne<{ count: string | number }>(
          `SELECT count(*)::int AS count
           FROM repair_orders
           WHERE tenant_id = $1
             AND (
               ($2::uuid IS NOT NULL AND customer_id = $2::uuid)
               OR (
                 $3::text <> '' AND (
                   regexp_replace(customer_phone, '[^0-9]', '', 'g') LIKE '%' || $3
                   OR regexp_replace(customer_phone, '[^0-9]', '', 'g') = $4
                 )
               )
             )`,
          [tenantId, (contact && contact.id) ? contact.id : null, searchSuffix, phoneDigits],
        );
        repairsCount = typeof countRow?.count === "number" ? countRow.count : (parseInt(String(countRow?.count || 0), 10) || 0);
      }

      if (!contact && repairsCount === 0) {
        return {
          contact: null,
          company: null,
          activeDeals: [],
          candidates: topCandidates,
          companyCandidates,
          repairsCount: 0,
          matchedBy: null,
        };
      }

      return {
        contact,
        company,
        activeDeals,
        candidates: topCandidates,
        companyCandidates,
        repairsCount,
        matchedBy,
      };
    });

    const messengerRes = await messengerPromise;

    let contact = dbResult.contact;
    const company = dbResult.company;
    const activeDeals = dbResult.activeDeals;
    const candidates = dbResult.candidates;
    const companyCandidates = dbResult.companyCandidates;
    const repairsCount = dbResult.repairsCount;
    let matchedBy = dbResult.matchedBy;

    // Если контакт не найден по прямому запросу, но найден через глубокий поиск мессенджеров
    if (!contact && messengerRes?.existingClient) {
      const ec = messengerRes.existingClient;
      matchedBy = "phone";
      contact = {
        id: ec.id,
        first_name: ec.firstName,
        last_name: ec.lastName,
        middle_name: ec.middleName,
        phone: ec.phone,
        email: ec.email,
        company_id: ec.companyId,
        company_name: ec.companyName,
      };
    }

    const fullName = contact
      ? [contact.last_name, contact.first_name, contact.middle_name].filter(Boolean).join(" ").trim() || contact.first_name
      : "";

    const existingContact: ExistingContactDTO | null = (contact || repairsCount > 0)
      ? {
          contactId: (contact && contact.id) ? contact.id : null,
          fullName: fullName || "Клиент",
          phone: contact?.phone ?? (rawPhone || null),
          email: contact?.email ?? null,
          companyId: contact?.company_id ?? null,
          companyName: contact?.company_name ?? (company?.name ?? null),
          repairsCount,
          activeDealsCount: activeDeals.length,
          matchedBy,
        }
      : null;

    const sources: ClientMessengerSourceDTO[] = messengerRes?.sources ?? [];
    const suggestedName: string | null = messengerRes?.suggestedName ?? null;
    const suggestedSource = messengerRes?.suggestedSource ?? (contact ? "crm" : null);
    const channelsChecked: string[] = messengerRes?.channelsChecked ?? (contact ? ["crm"] : []);
    const messengerLookupStatus = shouldResearchMessengers
      ? (sources.length > 0 ? "found" : "not_found")
      : "idle";

    return {
      found: Boolean(contact || (messengerRes && messengerRes.found) || repairsCount > 0),
      client: contact
        ? {
            id: contact.id,
            firstName: contact.first_name,
            lastName: contact.last_name ?? "",
            middleName: contact.middle_name ?? "",
            phone: contact.phone ?? "",
            email: contact.email ?? null,
            companyId: contact.company_id ?? null,
            companyName: contact.company_name ?? null,
          }
        : null,
      company,
      activeDeals,
      candidates,
      companyCandidates,
      suggestedName,
      suggestedSource,
      sources,
      channelsChecked,
      messengerLookupStatus,
      repairsCount,
      existsInCrm: Boolean((contact && contact.id) || repairsCount > 0),
      existingContact,
    };
  }

  /**
   * Translates category slug to actual table name
   */
  private getDictionaryTable(category: string): string {
    switch (category.toLowerCase()) {
      case "type":
      case "types":
        return "equipment_types";
      case "brand":
      case "brands":
        return "equipment_brands";
      case "model":
      case "models":
        return "equipment_models";
      case "accessory":
      case "accessories":
        return "equipment_accessories";
      case "malfunction":
      case "malfunctions":
        return "equipment_malfunctions";
      case "category":
      case "categories":
        return "warehouse_categories";
      default:
        throw new ValidationError(`Unknown dictionary category: ${category}`, {});
    }
  }

  /**
   * Retrieves all dictionary items for the tenant: types, brands, models, accessories, malfunctions.
   */
  async getDictionaries(tenantId: string): Promise<ServiceDictionariesDTO> {
    return withTenant(tenantId, async (tx) => {
      const types = await tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM equipment_types WHERE tenant_id = $1 ORDER BY name ASC`,
        [tenantId],
      );
      const brands = await tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM equipment_brands WHERE tenant_id = $1 ORDER BY name ASC`,
        [tenantId],
      );
      const models = await tx.query<{ id: string; name: string; brand_id: string; brand_name: string }>(
        `SELECT em.id, em.name, em.brand_id, COALESCE(eb.name, em.brand_name) AS brand_name
         FROM equipment_models em
         LEFT JOIN equipment_brands eb ON em.brand_id = eb.id
         WHERE em.tenant_id = $1
         ORDER BY em.name ASC`,
        [tenantId],
      );
      const accessories = await tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM equipment_accessories WHERE tenant_id = $1 ORDER BY name ASC`,
        [tenantId],
      );
      const malfunctions = await tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM equipment_malfunctions WHERE tenant_id = $1 ORDER BY name ASC`,
        [tenantId],
      );

      // Загружаем категории из warehouse_categories
      let categoryRows = await tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM warehouse_categories WHERE tenant_id = $1 ORDER BY name ASC`,
        [tenantId],
      );

      if (categoryRows.length === 0) {
        const defaultCategoryNames = [
          "Запчасти",
          "Расходники",
          "Дисплеи",
          "Аккумуляторы",
          "Корпуса",
          "Шлейфы",
          "Инструменты",
          "Оборудование",
          "Аксессуары",
          "Химия и пайка",
        ];
        for (const defName of defaultCategoryNames) {
          await tx.query(
            `INSERT INTO warehouse_categories (tenant_id, name) VALUES ($1, $2) ON CONFLICT (tenant_id, name) DO NOTHING`,
            [tenantId, defName],
          );
        }
        categoryRows = await tx.query<{ id: string; name: string }>(
          `SELECT id, name FROM warehouse_categories WHERE tenant_id = $1 ORDER BY name ASC`,
          [tenantId],
        );
      }

      return {
        types: types.map((r) => ({ id: r.id, name: r.name })),
        brands: brands.map((r) => ({ id: r.id, name: r.name })),
        models: models.map((r) => ({ id: r.id, name: r.name, brandId: r.brand_id, brandName: r.brand_name })),
        accessories: accessories.map((r) => ({ id: r.id, name: r.name })),
        malfunctions: malfunctions.map((r) => ({ id: r.id, name: r.name })),
        categories: categoryRows.map((r) => ({ id: r.id, name: r.name })),
      };
    });
  }

  /**
   * Retrieves all equipment brands for the tenant.
   */
  async listBrands(tenantId: string): Promise<Array<{ id: string; name: string }>> {
    return withTenant(tenantId, async (tx) => {
      return tx.query<{ id: string; name: string }>(
        `SELECT id, name FROM equipment_brands WHERE tenant_id = $1 ORDER BY name ASC`,
        [tenantId],
      );
    });
  }

  /**
   * Creates a new brand for the tenant.
   */
  async createBrand(tenantId: string, name: string): Promise<{ id: string; name: string }> {
    const trimmed = name.trim();
    if (!trimmed) throw new ValidationError("Brand name cannot be empty", {});

    return withTenant(tenantId, async (tx) => {
      return tx.queryOneOrThrow<{ id: string; name: string }>(
        `INSERT INTO equipment_brands (tenant_id, name)
         VALUES ($1, $2)
         ON CONFLICT (tenant_id, name) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, name`,
        [tenantId, trimmed],
      );
    });
  }

  /**
   * Retrieves models for a specific brand in the tenant.
   */
  async listBrandModels(
    tenantId: string,
    brandId: string,
  ): Promise<Array<{ id: string; name: string; brandId: string; brandName: string }>> {
    return withTenant(tenantId, async (tx) => {
      const brand = await tx.queryOne<{ id: string; name: string }>(
        `SELECT id, name FROM equipment_brands WHERE tenant_id = $1 AND id = $2`,
        [tenantId, brandId],
      );
      if (!brand) {
        throw new NotFoundError("Бренд не найден");
      }

      const rows = await tx.query<{ id: string; name: string; brand_id: string }>(
        `SELECT id, name, brand_id
         FROM equipment_models
         WHERE tenant_id = $1 AND brand_id = $2
         ORDER BY name ASC`,
        [tenantId, brandId],
      );

      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        brandId: r.brand_id,
        brandName: brand.name,
      }));
    });
  }

  /**
   * Creates a model under a specific brand.
   */
  async createBrandModel(
    tenantId: string,
    brandId: string,
    name: string,
  ): Promise<{ id: string; name: string; brandId: string; brandName: string }> {
    const trimmed = name.trim();
    if (!trimmed) throw new ValidationError("Model name cannot be empty", {});

    return withTenant(tenantId, async (tx) => {
      const brand = await tx.queryOne<{ id: string; name: string }>(
        `SELECT id, name FROM equipment_brands WHERE tenant_id = $1 AND id = $2`,
        [tenantId, brandId],
      );
      if (!brand) {
        throw new NotFoundError("Бренд не найден");
      }

      const row = await tx.queryOneOrThrow<{ id: string; name: string; brand_id: string }>(
        `INSERT INTO equipment_models (tenant_id, brand_id, brand_name, name)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, brand_id, lower(name)) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, name, brand_id`,
        [tenantId, brand.id, brand.name, trimmed],
      );

      return {
        id: row.id,
        name: row.name,
        brandId: row.brand_id,
        brandName: brand.name,
      };
    });
  }

  /**
   * Adds a new item to the tenant's dictionary.
   */
  async addDictionaryItem(
    tenantId: string,
    category: string,
    name: string,
    brandName?: string,
    brandId?: string,
  ): Promise<{ id: string; name: string; brandId?: string; brandName?: string }> {
    const trimmedName = name.trim();
    if (!trimmedName) throw new ValidationError("Name cannot be empty", {});

    return withTenant(tenantId, async (tx) => {
      const table = this.getDictionaryTable(category);

      if (table === "equipment_models") {
        let targetBrandId = brandId;
        let targetBrandName = brandName?.trim();

        if (targetBrandId) {
          const brandRow = await tx.queryOne<{ id: string; name: string }>(
            `SELECT id, name FROM equipment_brands WHERE tenant_id = $1 AND id = $2`,
            [tenantId, targetBrandId],
          );
          if (!brandRow) {
            throw new NotFoundError("Указанный бренд не найден");
          }
          targetBrandName = brandRow.name;
        } else if (targetBrandName) {
          let brandRow = await tx.queryOne<{ id: string; name: string }>(
            `SELECT id, name FROM equipment_brands WHERE tenant_id = $1 AND lower(name) = lower($2)`,
            [tenantId, targetBrandName],
          );
          if (!brandRow) {
            brandRow = await tx.queryOneOrThrow<{ id: string; name: string }>(
              `INSERT INTO equipment_brands (tenant_id, name)
               VALUES ($1, $2)
               ON CONFLICT (tenant_id, name) DO UPDATE SET name = EXCLUDED.name
               RETURNING id, name`,
              [tenantId, targetBrandName],
            );
          }
          targetBrandId = brandRow.id;
          targetBrandName = brandRow.name;
        } else {
          throw new ValidationError("Для добавления модели необходимо указать бренд", {});
        }

        const row = await tx.queryOneOrThrow<{ id: string; name: string; brand_id: string }>(
          `INSERT INTO equipment_models (tenant_id, brand_id, brand_name, name)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, brand_id, lower(name)) DO UPDATE SET name = EXCLUDED.name
           RETURNING id, name, brand_id`,
          [tenantId, targetBrandId, targetBrandName, trimmedName],
        );
        return {
          id: row.id,
          name: row.name,
          brandId: row.brand_id,
          brandName: targetBrandName,
        };
      }

      const row = await tx.queryOneOrThrow<{ id: string; name: string }>(
        `INSERT INTO ${table} (tenant_id, name)
         VALUES ($1, $2)
         ON CONFLICT (tenant_id, name) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, name`,
        [tenantId, trimmedName],
      );
      return row;
    });
  }

  /**
   * Renames an existing dictionary item and cascades the update to linked records
   * (warehouse_items, equipment_models, repair_orders, device_models) so stale
   * values never reappear alongside the renamed entry.
   */
  async renameDictionaryItem(
    tenantId: string,
    category: string,
    id: string,
    newName: string,
  ): Promise<{ id: string; name: string }> {
    const trimmed = newName.trim();
    if (!trimmed) throw new ValidationError("Name cannot be empty", {});

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

    return withTenant(tenantId, async (tx) => {
      const table = this.getDictionaryTable(category);

      if (table === "warehouse_categories") {
        const existingCat = await tx.queryOne<{ id: string; name: string }>(
          isUuid
            ? `SELECT id, name FROM warehouse_categories WHERE tenant_id = $1 AND id = $2`
            : `SELECT id, name FROM warehouse_categories WHERE tenant_id = $1 AND lower(name) = lower($2)`,
          [tenantId, id],
        );

        const existingEqType = !existingCat
          ? await tx.queryOne<{ id: string; name: string }>(
              isUuid
                ? `SELECT id, name FROM equipment_types WHERE tenant_id = $1 AND id = $2`
                : `SELECT id, name FROM equipment_types WHERE tenant_id = $1 AND lower(name) = lower($2)`,
              [tenantId, id],
            )
          : await tx.queryOne<{ id: string; name: string }>(
              `SELECT id, name FROM equipment_types WHERE tenant_id = $1 AND lower(name) = lower($2)`,
              [tenantId, existingCat.name],
            );

        if (isUuid && !existingCat && !existingEqType) {
          throw new NotFoundError("Категория не найдена");
        }

        const oldName = existingCat?.name ?? existingEqType?.name ?? id;
        let resultRow: { id: string; name: string } | null = null;

        // Обновляем или сливаем запись в warehouse_categories
        if (existingCat) {
          const conflictCat = await tx.queryOne<{ id: string; name: string }>(
            `SELECT id, name FROM warehouse_categories WHERE tenant_id = $1 AND lower(name) = lower($2) AND id <> $3`,
            [tenantId, trimmed, existingCat.id],
          );
          if (conflictCat) {
            await tx.query(
              `DELETE FROM warehouse_categories WHERE tenant_id = $1 AND id = $2`,
              [tenantId, existingCat.id],
            );
            resultRow = conflictCat;
          } else {
            resultRow = await tx.queryOne<{ id: string; name: string }>(
              `UPDATE warehouse_categories SET name = $1, updated_at = now() WHERE tenant_id = $2 AND id = $3 RETURNING id, name`,
              [trimmed, tenantId, existingCat.id],
            );
          }
        } else if (!existingEqType) {
          // Строковая категория из warehouse_items без записи в справочнике
          resultRow = await tx.queryOne<{ id: string; name: string }>(
            `INSERT INTO warehouse_categories (tenant_id, name) VALUES ($1, $2)
             ON CONFLICT (tenant_id, name) DO UPDATE SET updated_at = now()
             RETURNING id, name`,
            [tenantId, trimmed],
          );
        }

        // Если категория также/только существует в equipment_types — синхронно переименовываем её
        if (existingEqType) {
          const conflictType = await tx.queryOne<{ id: string; name: string }>(
            `SELECT id, name FROM equipment_types WHERE tenant_id = $1 AND lower(name) = lower($2) AND id <> $3`,
            [tenantId, trimmed, existingEqType.id],
          );
          if (conflictType) {
            await tx.query(
              `DELETE FROM equipment_types WHERE tenant_id = $1 AND id = $2`,
              [tenantId, existingEqType.id],
            );
            if (!resultRow) resultRow = conflictType;
          } else {
            const updatedType = await tx.queryOne<{ id: string; name: string }>(
              `UPDATE equipment_types SET name = $1 WHERE tenant_id = $2 AND id = $3 RETURNING id, name`,
              [trimmed, tenantId, existingEqType.id],
            );
            if (!resultRow && updatedType) resultRow = updatedType;
          }

          await tx.query(
            `UPDATE repair_orders SET equipment_type = $1, updated_at = now()
             WHERE tenant_id = $2 AND equipment_type = $3 AND deleted_at IS NULL`,
            [trimmed, tenantId, oldName],
          );
          await tx.query(
            `UPDATE device_models SET equipment_type = $1
             WHERE tenant_id = $2 AND equipment_type = $3`,
            [trimmed, tenantId, oldName],
          );
        }

        // Синхронизируем переименование категории в товарах на складе
        await tx.query(
          `UPDATE warehouse_items SET category = $1, updated_at = now()
           WHERE tenant_id = $2 AND category = $3 AND deleted_at IS NULL`,
          [trimmed, tenantId, oldName],
        );

        return resultRow ?? { id, name: trimmed };
      }

      if (table === "equipment_brands") {
        const existingBrand = await tx.queryOne<{ id: string; name: string }>(
          isUuid
            ? `SELECT id, name FROM equipment_brands WHERE tenant_id = $1 AND id = $2`
            : `SELECT id, name FROM equipment_brands WHERE tenant_id = $1 AND lower(name) = lower($2)`,
          [tenantId, id],
        );

        if (isUuid && !existingBrand) {
          throw new NotFoundError("Элемент справочника не найден");
        }

        const oldName = existingBrand?.name ?? id;
        let resultRow: { id: string; name: string } | null = null;

        if (existingBrand) {
          const conflictBrand = await tx.queryOne<{ id: string; name: string }>(
            `SELECT id, name FROM equipment_brands WHERE tenant_id = $1 AND lower(name) = lower($2) AND id <> $3`,
            [tenantId, trimmed, existingBrand.id],
          );
          if (conflictBrand) {
            // Переносим модели без дублей на целевой бренд и удаляем старый
            await tx.query(
              `DELETE FROM equipment_models em
               WHERE em.tenant_id = $1 AND em.brand_id = $2
                 AND EXISTS (
                   SELECT 1 FROM equipment_models em2
                   WHERE em2.tenant_id = $1 AND em2.brand_id = $3 AND lower(em2.name) = lower(em.name)
                 )`,
              [tenantId, existingBrand.id, conflictBrand.id],
            );
            await tx.query(
              `UPDATE equipment_models SET brand_id = $1, brand_name = $2
               WHERE tenant_id = $3 AND brand_id = $4`,
              [conflictBrand.id, conflictBrand.name, tenantId, existingBrand.id],
            );
            await tx.query(
              `DELETE FROM equipment_brands WHERE tenant_id = $1 AND id = $2`,
              [tenantId, existingBrand.id],
            );
            resultRow = conflictBrand;
          } else {
            resultRow = await tx.queryOne<{ id: string; name: string }>(
              `UPDATE equipment_brands SET name = $1 WHERE tenant_id = $2 AND id = $3 RETURNING id, name`,
              [trimmed, tenantId, existingBrand.id],
            );
            await tx.query(
              `UPDATE equipment_models SET brand_name = $1 WHERE tenant_id = $2 AND brand_id = $3`,
              [trimmed, tenantId, existingBrand.id],
            );
          }
        } else {
          // Строковый бренд из warehouse_items без записи в equipment_brands
          resultRow = await tx.queryOne<{ id: string; name: string }>(
            `INSERT INTO equipment_brands (tenant_id, name) VALUES ($1, $2)
             ON CONFLICT (tenant_id, name) DO UPDATE SET name = EXCLUDED.name
             RETURNING id, name`,
            [tenantId, trimmed],
          );
        }

        // Каскадно обновляем бренд на складе, в нарядах и device_models
        await tx.query(
          `UPDATE warehouse_items SET brand = $1, updated_at = now()
           WHERE tenant_id = $2 AND brand = $3 AND deleted_at IS NULL`,
          [trimmed, tenantId, oldName],
        );
        await tx.query(
          `UPDATE repair_orders SET equipment_brand = $1, updated_at = now()
           WHERE tenant_id = $2 AND equipment_brand = $3 AND deleted_at IS NULL`,
          [trimmed, tenantId, oldName],
        );
        await tx.query(
          `DELETE FROM device_models dm
           WHERE dm.tenant_id = $1 AND dm.brand = $2
             AND EXISTS (
               SELECT 1 FROM device_models dm2
               WHERE dm2.tenant_id = $1 AND dm2.brand = $3 AND dm2.model = dm.model
             )`,
          [tenantId, oldName, trimmed],
        );
        await tx.query(
          `UPDATE device_models SET brand = $1 WHERE tenant_id = $2 AND brand = $3`,
          [trimmed, tenantId, oldName],
        );

        return resultRow ?? { id, name: trimmed };
      }

      if (table === "equipment_types") {
        const existingType = await tx.queryOne<{ id: string; name: string }>(
          `SELECT id, name FROM equipment_types WHERE tenant_id = $1 AND id = $2`,
          [tenantId, id],
        );
        if (!existingType) {
          throw new NotFoundError("Элемент справочника не найден");
        }
        const row = await tx.queryOne<{ id: string; name: string }>(
          `UPDATE equipment_types SET name = $1 WHERE tenant_id = $2 AND id = $3 RETURNING id, name`,
          [trimmed, tenantId, id],
        );
        if (!row) {
          throw new NotFoundError("Элемент справочника не найден");
        }
        await tx.query(
          `UPDATE repair_orders SET equipment_type = $1, updated_at = now()
           WHERE tenant_id = $2 AND equipment_type = $3 AND deleted_at IS NULL`,
          [trimmed, tenantId, existingType.name],
        );
        await tx.query(
          `UPDATE device_models SET equipment_type = $1
           WHERE tenant_id = $2 AND equipment_type = $3`,
          [trimmed, tenantId, existingType.name],
        );
        await tx.query(
          `UPDATE warehouse_items SET category = $1, updated_at = now()
           WHERE tenant_id = $2 AND category = $3 AND deleted_at IS NULL`,
          [trimmed, tenantId, existingType.name],
        );
        return row;
      }

      const row = await tx.queryOne<{ id: string; name: string }>(
        `UPDATE ${table} SET name = $1 WHERE tenant_id = $2 AND id = $3 RETURNING id, name`,
        [trimmed, tenantId, id],
      );
      if (!row) {
        throw new NotFoundError("Элемент справочника не найден");
      }
      return row;
    });
  }

  /**
   * Deletes a dictionary item with integrity protection:
   * Rejects with 409 Conflict if used in any existing repair order.
   */
  async deleteDictionaryItem(
    tenantId: string,
    category: string,
    id: string,
  ): Promise<{ success: boolean; id: string }> {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

    return withTenant(tenantId, async (tx) => {
      const table = this.getDictionaryTable(category);

      if (table === "warehouse_categories") {
        const existing = await tx.queryOne<{ id: string; name: string }>(
          isUuid
            ? `SELECT id, name FROM warehouse_categories WHERE tenant_id = $1 AND id = $2`
            : `SELECT id, name FROM warehouse_categories WHERE tenant_id = $1 AND lower(name) = lower($2)`,
          [tenantId, id],
        );

        const existingEqType = !existing
          ? await tx.queryOne<{ id: string; name: string }>(
              isUuid
                ? `SELECT id, name FROM equipment_types WHERE tenant_id = $1 AND id = $2`
                : `SELECT id, name FROM equipment_types WHERE tenant_id = $1 AND lower(name) = lower($2)`,
              [tenantId, id],
            )
          : null;

        if (existingEqType) {
          const usedRes = await tx.queryOne<{ count: string }>(
            `SELECT count(*)::text AS count FROM repair_orders WHERE tenant_id = $1 AND equipment_type = $2 AND deleted_at IS NULL`,
            [tenantId, existingEqType.name],
          );
          const usedCount = Number(usedRes?.count ?? 0);
          if (usedCount > 0) {
            throw new AppError(
              409,
              "DICTIONARY_ITEM_IN_USE",
              `Нельзя удалить «${existingEqType.name}»: используется в ${usedCount} нарядах на ремонт`,
            );
          }
          await tx.query(
            `DELETE FROM equipment_types WHERE tenant_id = $1 AND id = $2`,
            [tenantId, existingEqType.id],
          );
          await tx.query(
            `UPDATE warehouse_items SET category = '', updated_at = now()
             WHERE tenant_id = $1 AND category = $2 AND deleted_at IS NULL`,
            [tenantId, existingEqType.name],
          );
          return { success: true, id: existingEqType.id };
        }

        const targetId = existing ? existing.id : id;
        const categoryName = existing ? existing.name : id;

        await tx.query(
          isUuid
            ? `DELETE FROM warehouse_categories WHERE tenant_id = $1 AND (id = $2 OR lower(name) = lower($3))`
            : `DELETE FROM warehouse_categories WHERE tenant_id = $1 AND lower(name) = lower($2)`,
          isUuid ? [tenantId, targetId, categoryName] : [tenantId, categoryName],
        );

        // Безопасное отвязывание: у связанных товаров категория сбрасывается в пустую
        await tx.query(
          `UPDATE warehouse_items SET category = '', updated_at = now()
           WHERE tenant_id = $1 AND category = $2 AND deleted_at IS NULL`,
          [tenantId, categoryName],
        );

        return { success: true, id: targetId };
      }

      if (table === "equipment_brands" && !isUuid) {
        const existingByName = await tx.queryOne<{ id: string; name: string }>(
          `SELECT id, name FROM equipment_brands WHERE tenant_id = $1 AND lower(name) = lower($2)`,
          [tenantId, id],
        );
        const brandName = existingByName?.name ?? id;
        const usedRes = await tx.queryOne<{ count: string }>(
          `SELECT count(*)::text AS count FROM repair_orders WHERE tenant_id = $1 AND equipment_brand = $2 AND deleted_at IS NULL`,
          [tenantId, brandName],
        );
        const usedCount = Number(usedRes?.count ?? 0);
        if (usedCount > 0) {
          throw new AppError(
            409,
            "DICTIONARY_ITEM_IN_USE",
            `Нельзя удалить «${brandName}»: используется в ${usedCount} нарядах на ремонт`,
          );
        }
        if (existingByName) {
          await tx.query(
            `DELETE FROM equipment_brands WHERE tenant_id = $1 AND id = $2`,
            [tenantId, existingByName.id],
          );
        }
        await tx.query(
          `UPDATE warehouse_items SET brand = '', updated_at = now()
           WHERE tenant_id = $1 AND brand = $2 AND deleted_at IS NULL`,
          [tenantId, brandName],
        );
        return { success: true, id: existingByName?.id ?? id };
      }

      const existing = await tx.queryOne<{ id: string; name: string }>(
        `SELECT id, name FROM ${table} WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id],
      );
      if (!existing) {
        throw new NotFoundError("Элемент справочника не найден");
      }

      const itemName = existing.name;
      let count = 0;

      const normCategory = category.toLowerCase();
      if (normCategory === "type" || normCategory === "types") {
        const res = await tx.queryOne<{ count: string }>(
          `SELECT count(*)::text AS count FROM repair_orders WHERE tenant_id = $1 AND equipment_type = $2 AND deleted_at IS NULL`,
          [tenantId, itemName],
        );
        count = Number(res?.count ?? 0);
      } else if (normCategory === "brand" || normCategory === "brands") {
        const res = await tx.queryOne<{ count: string }>(
          `SELECT count(*)::text AS count FROM repair_orders WHERE tenant_id = $1 AND equipment_brand = $2 AND deleted_at IS NULL`,
          [tenantId, itemName],
        );
        count = Number(res?.count ?? 0);
      } else if (normCategory === "model" || normCategory === "models") {
        const res = await tx.queryOne<{ count: string }>(
          `SELECT count(*)::text AS count FROM repair_orders WHERE tenant_id = $1 AND equipment_model = $2 AND deleted_at IS NULL`,
          [tenantId, itemName],
        );
        count = Number(res?.count ?? 0);
      } else if (normCategory === "accessory" || normCategory === "accessories") {
        const res = await tx.queryOne<{ count: string }>(
          `SELECT count(*)::text AS count FROM repair_orders
           WHERE tenant_id = $1 AND ($2 = ANY(package_contents_items) OR package_contents ILIKE '%' || $2 || '%') AND deleted_at IS NULL`,
          [tenantId, itemName],
        );
        count = Number(res?.count ?? 0);
      } else if (normCategory === "malfunction" || normCategory === "malfunctions") {
        const res = await tx.queryOne<{ count: string }>(
          `SELECT count(*)::text AS count FROM repair_orders
           WHERE tenant_id = $1 AND ($2 = ANY(malfunctions) OR defect_description ILIKE '%' || $2 || '%') AND deleted_at IS NULL`,
          [tenantId, itemName],
        );
        count = Number(res?.count ?? 0);
      } else if (normCategory === "category" || normCategory === "categories") {
        const res = await tx.queryOne<{ count: string }>(
          `SELECT count(*)::text AS count FROM warehouse_items
           WHERE tenant_id = $1 AND category = $2 AND deleted_at IS NULL`,
          [tenantId, itemName],
        );
        count = Number(res?.count ?? 0);
      }

      if (count > 0) {
        throw new AppError(
          409,
          "DICTIONARY_ITEM_IN_USE",
          `Нельзя удалить, так как используется в ${count} ремонтах. Переименуйте или отвяжите от оборудования.`,
          { count: [String(count)], name: [itemName] },
        );
      }

      await tx.query(`DELETE FROM ${table} WHERE tenant_id = $1 AND id = $2`, [tenantId, id]);
      return { success: true, id };
    });
  }

  /**
   * Searches equipment by serial number across tenant's past repair orders.
   * If found, returns last known equipment details, customer, and full repair history.
   */
  async searchEquipmentBySerial(
    tenantId: string,
    serial: string,
  ): Promise<EquipmentSearchSerialResultDTO> {
    const trimmedSerial = serial.trim();
    if (!trimmedSerial || trimmedSerial.length < 3) {
      return { found: false, equipment: null, customer: null, historyCount: 0, history: [] };
    }

    return withTenant(tenantId, async (tx) => {
      const rows = await tx.query<{
        id: string;
        ticket_number: string;
        deal_id: string | null;
        deal_title: string | null;
        customer_id: string;
        customer_name: string;
        customer_phone: string;
        customer_email: string | null;
        company_id: string | null;
        company_name: string | null;
        company_inn: string | null;
        company_ogrn: string | null;
        company_bik: string | null;
        company_account_number: string | null;
        company_legal_address: string | null;
        equipment_type: string;
        equipment_brand: string;
        equipment_model: string;
        equipment_serial: string;
        package_contents: string;
        package_contents_items: string[] | null;
        defect_description: string;
        malfunctions: string[] | null;
        status: string;
        payment_status: string | null;
        warranty_days?: number | null;
        is_warranty_repair?: boolean | null;
        master_name: string;
        estimated_cost: number | string;
        final_cost: number | string | null;
        notes: string | null;
        diagnostics: DiagnosticsData | string | null;
        received_at: Date | string;
        completed_at: Date | string | null;
        delivered_at: Date | string | null;
        works: Array<{
          id: string;
          description: string;
          quantity?: number | string;
          unitPrice?: number | string;
          cost: number | string;
          masterName: string;
        }> | null;
        parts: Array<{
          id: string;
          name: string;
          article: string | null;
          quantity: number | string;
          retailPrice: number | string;
          total: number | string;
          status: string | null;
        }> | null;
        notes_log: Array<{
          id: string;
          authorName: string;
          kind: string;
          content: string;
          fromStatus: string | null;
          toStatus: string | null;
          createdAt: Date | string;
        }> | null;
      }>(
        `SELECT
           ro.id, ro.ticket_number, ro.deal_id, d.title AS deal_title,
           ro.customer_id, ${liveContactFullNameSql("ct", "ro.customer_name")} AS customer_name,
           COALESCE(NULLIF(btrim(ct.phone), ''), ro.customer_phone) AS customer_phone,
           ct.email AS customer_email,
           c.id AS company_id,
           c.name AS company_name,
           c.inn AS company_inn,
           c.ogrn AS company_ogrn,
           c.bik AS company_bik,
           c.account_number AS company_account_number,
           c.legal_address AS company_legal_address,
           ro.equipment_type, ro.equipment_brand, ro.equipment_model, ro.equipment_serial,
           ro.package_contents, ro.package_contents_items, ro.defect_description, ro.malfunctions,
           ro.status, ro.payment_status, ro.warranty_days, ro.is_warranty_repair, ro.master_name, ro.estimated_cost, ro.final_cost,
           ro.notes, ro.diagnostics,
           ro.received_at, ro.completed_at, ro.delivered_at,
           COALESCE(
             (SELECT json_agg(json_build_object(
                'id', rw.id,
                'description', rw.description,
                'quantity', rw.quantity,
                'unitPrice', rw.unit_price,
                'cost', rw.cost,
                'masterName', rw.master_name
              ) ORDER BY rw.created_at ASC)
              FROM repair_works rw
              WHERE rw.tenant_id = ro.tenant_id AND rw.repair_order_id = ro.id),
             '[]'::json
           ) AS works,
           COALESCE(
             (SELECT json_agg(json_build_object(
                'id', rp.id,
                'name', rp.name,
                'article', rp.article,
                'quantity', rp.quantity,
                'retailPrice', rp.retail_price,
                'total', (rp.quantity * rp.retail_price),
                'status', rp.status
              ) ORDER BY rp.created_at ASC)
              FROM repair_parts rp
              WHERE rp.tenant_id = ro.tenant_id AND rp.repair_order_id = ro.id),
             '[]'::json
           ) AS parts,
           COALESCE(
             (SELECT json_agg(json_build_object(
                'id', rn.id,
                'authorName', rn.author_name,
                'kind', rn.kind,
                'content', rn.content,
                'fromStatus', rn.from_status,
                'toStatus', rn.to_status,
                'createdAt', rn.created_at
              ) ORDER BY rn.created_at ASC)
              FROM repair_notes rn
              WHERE rn.tenant_id = ro.tenant_id AND rn.repair_order_id = ro.id),
             '[]'::json
           ) AS notes_log
         FROM repair_orders ro
         LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL
         LEFT JOIN companies c ON c.id = ct.company_id AND c.tenant_id = ro.tenant_id AND c.deleted_at IS NULL
         LEFT JOIN deals d ON d.id = ro.deal_id AND d.tenant_id = ro.tenant_id
         WHERE ro.tenant_id = $1
           AND lower(btrim(ro.equipment_serial)) = lower($2)
           AND ro.deleted_at IS NULL
         ORDER BY ro.received_at DESC
         LIMIT 50`,
        [tenantId, trimmedSerial],
      );

      const latest = rows[0];
      if (!latest) {
        return { found: false, equipment: null, customer: null, historyCount: 0, history: [] };
      }

      const history: EquipmentHistoryItemDTO[] = rows.map((r) => {
        let parsedDiagnostics: DiagnosticsData | null = null;
        if (r.diagnostics && typeof r.diagnostics === "object") {
          parsedDiagnostics = r.diagnostics;
        } else if (typeof r.diagnostics === "string" && r.diagnostics.trim()) {
          try {
            parsedDiagnostics = JSON.parse(r.diagnostics) as DiagnosticsData;
          } catch {
            parsedDiagnostics = null;
          }
        }

        const works: EquipmentHistoryWorkDTO[] = Array.isArray(r.works)
          ? r.works.map((w) => ({
              id: w.id,
              description: w.description,
              quantity: w.quantity !== undefined ? Number(w.quantity) : undefined,
              unitPrice: w.unitPrice !== undefined ? Number(w.unitPrice) : undefined,
              cost: Number(w.cost || 0),
              masterName: w.masterName ?? "",
            }))
          : [];

        const parts: EquipmentHistoryPartDTO[] = Array.isArray(r.parts)
          ? r.parts.map((p) => ({
              id: p.id,
              name: p.name,
              article: p.article ?? "",
              quantity: Number(p.quantity || 0),
              retailPrice: Number(p.retailPrice || 0),
              total: Number(p.total || 0),
              status: p.status ?? "used",
            }))
          : [];

        const notes: EquipmentHistoryNoteDTO[] = Array.isArray(r.notes_log)
          ? r.notes_log.map((n) => ({
              id: n.id,
              authorName: n.authorName ?? "",
              kind: n.kind ?? "note",
              content: n.content ?? "",
              fromStatus: n.fromStatus ?? null,
              toStatus: n.toStatus ?? null,
              createdAt: n.createdAt instanceof Date ? n.createdAt.toISOString() : String(n.createdAt ?? ""),
            }))
          : [];

        return {
          id: r.id,
          ticketNumber: r.ticket_number,
          dealId: r.deal_id ?? null,
          dealTitle: r.deal_title ?? null,
          customerId: r.customer_id ?? null,
          customerName: r.customer_name,
          customerPhone: r.customer_phone,
          customerCompanyName: r.company_name ?? null,
          receivedAt: r.received_at instanceof Date ? r.received_at.toISOString() : String(r.received_at),
          completedAt: r.completed_at ? (r.completed_at instanceof Date ? r.completed_at.toISOString() : String(r.completed_at)) : null,
          deliveredAt: r.delivered_at ? (r.delivered_at instanceof Date ? r.delivered_at.toISOString() : String(r.delivered_at)) : null,
          status: r.status,
          paymentStatus: (r.payment_status as RepairPaymentStatus) || (r.status === "issued" ? "paid" : "unpaid"),
          warrantyDays: r.warranty_days != null ? Number(r.warranty_days) : 30,
          isWarrantyRepair: Boolean(r.is_warranty_repair ?? false),
          defectDescription: r.defect_description,
          malfunctions: Array.isArray(r.malfunctions) ? r.malfunctions : [],
          estimatedCost: typeof r.estimated_cost === "number" ? r.estimated_cost : (parseFloat(String(r.estimated_cost || 0)) || 0),
          finalCost: r.final_cost !== null ? (typeof r.final_cost === "number" ? r.final_cost : parseFloat(String(r.final_cost))) : null,
          masterName: r.master_name,
          orderNotes: r.notes ?? "",
          diagnostics: parsedDiagnostics,
          works,
          parts,
          notes,
        };
      });

      const latestCompany =
        latest.company_id && latest.company_name
          ? {
              id: latest.company_id,
              name: latest.company_name,
              inn: latest.company_inn ?? "",
              ogrn: latest.company_ogrn ?? "",
              bik: latest.company_bik ?? "",
              accountNumber: latest.company_account_number ?? "",
              legalAddress: latest.company_legal_address ?? "",
            }
          : null;

      return {
        found: true,
        equipment: {
          type: latest.equipment_type,
          brand: latest.equipment_brand,
          model: latest.equipment_model,
          serial: latest.equipment_serial,
          packageContents: Array.isArray(latest.package_contents_items) && latest.package_contents_items.length > 0
            ? latest.package_contents_items
            : latest.package_contents ? latest.package_contents.split(/,\s*/).filter(Boolean) : [],
        },
        customer: {
          id: latest.customer_id,
          name: latest.customer_name,
          phone: latest.customer_phone,
          email: latest.customer_email ?? null,
          company: latestCompany,
        },
        historyCount: history.length,
        history,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Services Catalog
  // -------------------------------------------------------------------------

  async listServicesCatalog(tenantId: string): Promise<RepairServiceCatalogItemDTO[]> {
    return withTenant(tenantId, async (tx) => {
      const rows = await tx.query<RepairServiceCatalogRow>(
        `SELECT id, tenant_id, name, description, default_price, unit, duration_minutes, created_at
         FROM repair_services_catalog
         WHERE tenant_id = $1
         ORDER BY name ASC`,
        [tenantId],
      );

      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description ?? "",
        defaultPrice: Number(r.default_price),
        unit: r.unit ?? "усл",
        durationMinutes: r.duration_minutes !== null && r.duration_minutes !== undefined ? Number(r.duration_minutes) : null,
        createdAt: toIso(r.created_at),
      }));
    });
  }

  async addServiceToCatalog(
    tenantId: string,
    payload: CreateRepairServiceCatalogPayload,
  ): Promise<RepairServiceCatalogItemDTO> {
    const trimmed = payload.name.trim();
    if (!trimmed) throw new ValidationError("Название услуги не может быть пустым", {});

    return withTenant(tenantId, async (tx) => {
      const row = await tx.queryOneOrThrow<RepairServiceCatalogRow>(
        `INSERT INTO repair_services_catalog (tenant_id, name, description, default_price, unit, duration_minutes)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (tenant_id, name)
         DO UPDATE SET default_price = EXCLUDED.default_price,
                       description = COALESCE(EXCLUDED.description, repair_services_catalog.description),
                       unit = COALESCE(EXCLUDED.unit, repair_services_catalog.unit),
                       duration_minutes = COALESCE(EXCLUDED.duration_minutes, repair_services_catalog.duration_minutes),
                       updated_at = now()
         RETURNING id, tenant_id, name, description, default_price, unit, duration_minutes, created_at`,
        [
          tenantId,
          trimmed,
          payload.description?.trim() ?? "",
          payload.default_price ?? 0,
          payload.unit?.trim() ?? "усл",
          payload.duration_minutes ?? null,
        ],
      );

      return {
        id: row.id,
        name: row.name,
        description: row.description ?? "",
        defaultPrice: Number(row.default_price),
        unit: row.unit ?? "усл",
        durationMinutes: row.duration_minutes !== null && row.duration_minutes !== undefined ? Number(row.duration_minutes) : null,
        createdAt: toIso(row.created_at),
      };
    });
  }

  async deleteServiceFromCatalog(
    tenantId: string,
    id: string,
  ): Promise<{ success: boolean; id: string }> {
    return withTenant(tenantId, async (tx) => {
      await tx.query(
        `DELETE FROM repair_services_catalog WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id],
      );
      return { success: true, id };
    });
  }

  async getDealActs(tenantId: string, repairOrderId: string): Promise<DealActDTO[]> {
    const currentOrder = await queryOne<{
      id: string;
      deal_id: string | null;
      customer_id: string | null;
      company_id: string | null;
    }>(
      `SELECT ro.id, ro.deal_id, ro.customer_id,
              COALESCE(d.company_id, ct.company_id) AS company_id
       FROM repair_orders ro
       LEFT JOIN deals d ON d.id = ro.deal_id AND d.tenant_id = ro.tenant_id AND d.deleted_at IS NULL
       LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id
       WHERE ro.tenant_id = $1 AND ro.id = $2 AND ro.deleted_at IS NULL`,
      [tenantId, repairOrderId],
    );

    if (!currentOrder) {
      throw new NotFoundError("Repair order not found");
    }

    const rows = await query<{
      id: string;
      ticket_number: string;
      deal_id: string | null;
      customer_id: string;
      customer_name: string;
      customer_phone: string;
      equipment_type: string;
      equipment_brand: string;
      equipment_model: string;
      equipment_serial: string;
      status: string;
      payment_status: string;
      estimated_cost: number | string;
      final_cost: number | string | null;
      created_at: Date | string;
    }>(
      `SELECT DISTINCT ON (ro.id)
              ro.id, ro.ticket_number, ro.deal_id, ro.customer_id,
              ${liveContactFullNameSql("ct", "ro.customer_name")} AS customer_name, ro.customer_phone,
              ro.equipment_type, ro.equipment_brand, ro.equipment_model, ro.equipment_serial,
              ro.status, ro.payment_status, ro.estimated_cost, ro.final_cost, ro.created_at
       FROM repair_orders ro
       LEFT JOIN deals d ON d.id = ro.deal_id AND d.tenant_id = ro.tenant_id AND d.deleted_at IS NULL
       LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL
       WHERE ro.tenant_id = $1
         AND ro.deleted_at IS NULL
         AND (
           ro.id = $2
           OR ($3::uuid IS NOT NULL AND ro.deal_id = $3)
           OR (
             ro.status <> 'rejected'
             AND ro.payment_status <> 'paid'
             AND (
               ($4::uuid IS NOT NULL AND ro.customer_id = $4)
               OR ($5::uuid IS NOT NULL AND COALESCE(d.company_id, ct.company_id) = $5)
             )
           )
         )
       ORDER BY ro.id, ro.created_at ASC`,
      [
        tenantId,
        repairOrderId,
        currentOrder.deal_id,
        currentOrder.customer_id,
        currentOrder.company_id,
      ],
    );

    rows.sort((a, b) => {
      const aSameDeal =
        a.id === repairOrderId ||
        (currentOrder.deal_id !== null && a.deal_id === currentOrder.deal_id);
      const bSameDeal =
        b.id === repairOrderId ||
        (currentOrder.deal_id !== null && b.deal_id === currentOrder.deal_id);
      if (aSameDeal !== bSameDeal) return aSameDeal ? -1 : 1;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });

    const orderIds = rows.map((r) => r.id);
    const worksTotals = await query<{
      repair_order_id: string;
      works_total: string;
      courier_total: string;
    }>(
      `SELECT repair_order_id,
              COALESCE(SUM(cost) FILTER (WHERE NOT (${COURIER_DESCRIPTION_SQL_CONDITION})), 0)::text AS works_total,
              COALESCE(SUM(cost) FILTER (WHERE ${COURIER_DESCRIPTION_SQL_CONDITION}), 0)::text AS courier_total
       FROM repair_works
       WHERE tenant_id = $1 AND repair_order_id = ANY($2)
       GROUP BY repair_order_id`,
      [tenantId, orderIds],
    );
    const partsTotals = await query<{ repair_order_id: string; total: string }>(
      `SELECT repair_order_id, COALESCE(SUM(retail_price * quantity), 0)::text AS total
       FROM repair_parts
       WHERE tenant_id = $1 AND repair_order_id = ANY($2)
       GROUP BY repair_order_id`,
      [tenantId, orderIds],
    );
    const paidRows = await query<{ repair_order_id: string; paid_amount: string }>(
      `SELECT ro.id AS repair_order_id,
              ${REPAIR_PAID_AMOUNT_CALC}::text AS paid_amount
       FROM repair_orders ro
       WHERE ro.tenant_id = $1 AND ro.id = ANY($2)`,
      [tenantId, orderIds],
    );
    const { unbilledByOrder } = await getUnbilledRepairItemsForOrders(tenantId, orderIds);

    const worksMap = new Map<string, number>();
    const courierMap = new Map<string, number>();
    for (const w of worksTotals) {
      worksMap.set(w.repair_order_id, Math.round(Number(w.works_total || 0) * 100) / 100);
      courierMap.set(w.repair_order_id, Math.round(Number(w.courier_total || 0) * 100) / 100);
    }
    const partsMap = new Map<string, number>();
    for (const p of partsTotals) {
      partsMap.set(p.repair_order_id, Math.round(Number(p.total || 0) * 100) / 100);
    }
    const paidMap = new Map<string, number>();
    for (const p of paidRows) {
      paidMap.set(p.repair_order_id, Math.round(Number(p.paid_amount || 0) * 100) / 100);
    }

    return rows.map((r) => {
      const worksTotal = worksMap.get(r.id) ?? 0;
      const courierTotal = courierMap.get(r.id) ?? 0;
      const partsTotal = partsMap.get(r.id) ?? 0;
      let totalAmount = Math.round((worksTotal + courierTotal + partsTotal) * 100) / 100;
      if (totalAmount === 0) {
        totalAmount = Number(r.final_cost ?? r.estimated_cost ?? 0);
      }
      const paidAmount = paidMap.get(r.id) ?? 0;
      const remainingAmount = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100);
      const unbilledAmount = Math.round((unbilledByOrder.get(r.id) ?? totalAmount) * 100) / 100;
      const sameDeal =
        r.id === repairOrderId ||
        (currentOrder.deal_id !== null && r.deal_id === currentOrder.deal_id);
      return {
        id: r.id,
        ticketNumber: r.ticket_number,
        dealId: r.deal_id,
        equipmentType: r.equipment_type,
        equipmentBrand: r.equipment_brand,
        equipmentModel: r.equipment_model,
        equipmentSerial: r.equipment_serial,
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        status: r.status,
        paymentStatus: r.payment_status || "unpaid",
        worksTotal,
        courierTotal,
        partsTotal,
        totalAmount,
        paidAmount,
        remainingAmount,
        unbilledAmount,
        sameDeal,
        isCurrent: r.id === repairOrderId,
        createdAt: toIso(r.created_at),
      };
    });
  }

  /**
   * Retrieves active masters (employees) of the tenant for assignment in repair orders.
   * Only includes active users (activated_at IS NOT NULL, deleted_at IS NULL)
   * with eligible roles ('owner', 'admin', 'technician', 'manager').
   */
  async listMasters(tenantId: string): Promise<RepairMasterDTO[]> {
    return withTenant(tenantId, async (tx) => {
      const rows = await tx.query<{
        id: string;
        name: string;
        email: string | null;
        phone: string | null;
        role: string;
      }>(
        `SELECT id, name, email, phone, role
         FROM users
         WHERE tenant_id = $1
           AND deleted_at IS NULL
           AND activated_at IS NOT NULL
           AND role IN ('owner', 'admin', 'technician', 'manager')
         ORDER BY
           CASE role
             WHEN 'technician' THEN 0
             WHEN 'admin' THEN 1
             WHEN 'owner' THEN 2
             ELSE 3
           END,
           name ASC`,
        [tenantId],
      );

      return rows.map((r) => ({
        id: r.id,
        fullName: r.name,
        email: r.email,
        phone: r.phone,
        role: r.role,
      }));
    });
  }
}
