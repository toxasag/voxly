import type { SqlParam } from "../../db/client.js";
import { withTenant } from "../../db/client.js";
import { liveContactFullNameSql } from "../../lib/contact-name.js";
import type { SortDirection } from "../../lib/table-query.js";
import type {
  DiagnosticsData,
  EquipmentGroupKind,
  EquipmentHistoryItemDTO,
  EquipmentHistoryKpiMetaDTO,
  EquipmentHistoryLogItemDTO,
  EquipmentHistoryNoteDTO,
  EquipmentHistoryPartDTO,
  EquipmentHistoryWorkDTO,
  EquipmentRegistryUnitDTO,
  EquipmentUnitHistoryResultDTO,
  RepairPaymentStatus,
} from "./repairs.types.js";
import { toIso } from "./repairs.types.js";

export interface EquipmentHistoryFilterOptions {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  status?: string;
  paymentStatus?: RepairPaymentStatus;
  equipmentType?: string;
  equipmentBrand?: string;
  masterId?: string;
  serialMode?: "all" | "with_serial" | "without_serial";
  onlyRepeat?: boolean;
  onlyWarranty?: boolean;
  onlyDebt?: boolean;
  limit: number;
  offset: number;
  sortBy?: string;
  sortDir?: SortDirection;
}

const VALID_SERIAL_SQL = `(
  btrim(ro.equipment_serial) <> ''
  AND length(btrim(ro.equipment_serial)) >= 3
  AND lower(btrim(ro.equipment_serial)) NOT IN ('б/н', 'б\\н', 'бн', 'нет', 'none', 'n/a', 'na', '---', '000', '0000')
)`;

const EQUIPMENT_KEY_SQL = `CASE
  WHEN ${VALID_SERIAL_SQL} THEN 'sn:' || lower(btrim(ro.equipment_serial))
  ELSE 'cm:' || COALESCE(ro.customer_id::text, NULLIF(lower(btrim(ro.customer_phone)), ''), 'unknown')
    || ':' || lower(btrim(ro.equipment_brand))
    || ':' || lower(btrim(ro.equipment_model))
END`;

const GROUP_KIND_SQL = `CASE
  WHEN ${VALID_SERIAL_SQL} THEN 'serial'
  ELSE 'client_model'
END`;

const PAID_AMOUNT_SUBQUERY_SQL = `GREATEST(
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
      NULLIF(
        (SELECT COALESCE(SUM(rw.cost), 0) FROM repair_works rw WHERE rw.tenant_id = ro.tenant_id AND rw.repair_order_id = ro.id) +
        (SELECT COALESCE(SUM(rp.retail_price * rp.quantity), 0) FROM repair_parts rp WHERE rp.tenant_id = ro.tenant_id AND rp.repair_order_id = ro.id),
        0
      ),
      ro.final_cost,
      0
    )
    ELSE 0
  END
)`;

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function toNum(value: number | string | null | undefined, fallback = 0): number {
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toNullableNum(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return toIso(value);
}

function buildFilterWhere(
  options: EquipmentHistoryFilterOptions,
  startParamIndex: number,
): { clauses: string[]; params: SqlParam[] } {
  const clauses: string[] = [];
  const params: SqlParam[] = [];
  let idx = startParamIndex;

  if (options.search && options.search.trim().length > 0) {
    const pattern = `%${options.search.trim()}%`;
    params.push(pattern);
    const p = `$${idx++}`;
    clauses.push(`(
      eo.equipment_serial ILIKE ${p}
      OR eo.equipment_brand ILIKE ${p}
      OR eo.equipment_model ILIKE ${p}
      OR eo.equipment_type ILIKE ${p}
      OR eo.ticket_number ILIKE ${p}
      OR eo.customer_name ILIKE ${p}
      OR eo.customer_phone ILIKE ${p}
      OR COALESCE(eo.company_name, '') ILIKE ${p}
      OR eo.defect_description ILIKE ${p}
      OR EXISTS (
        SELECT 1 FROM repair_works rw
        WHERE rw.tenant_id = eo.tenant_id AND rw.repair_order_id = eo.id AND rw.description ILIKE ${p}
      )
      OR EXISTS (
        SELECT 1 FROM repair_parts rp
        WHERE rp.tenant_id = eo.tenant_id AND rp.repair_order_id = eo.id
          AND (rp.name ILIKE ${p} OR rp.article ILIKE ${p})
      )
    )`);
  }

  if (options.dateFrom && options.dateFrom.trim().length > 0) {
    params.push(options.dateFrom.trim());
    clauses.push(`eo.received_at >= $${idx++}::timestamptz`);
  }

  if (options.dateTo && options.dateTo.trim().length > 0) {
    const raw = options.dateTo.trim();
    const boundary = raw.length === 10 ? `${raw}T23:59:59.999Z` : raw;
    params.push(boundary);
    clauses.push(`eo.received_at <= $${idx++}::timestamptz`);
  }

  if (options.status && options.status !== "all") {
    if (options.status === "active") {
      clauses.push(`eo.status IN ('intake', 'waiting_parts', 'parts_order', 'diagnostics', 'approval', 'in_progress')`);
    } else if (options.status === "completed") {
      clauses.push(`eo.status IN ('ready', 'issued')`);
    } else {
      params.push(options.status);
      clauses.push(`eo.status = $${idx++}`);
    }
  }

  if (options.paymentStatus) {
    params.push(options.paymentStatus);
    clauses.push(`eo.payment_status = $${idx++}`);
  }

  if (options.equipmentType && options.equipmentType.trim().length > 0) {
    params.push(options.equipmentType.trim());
    clauses.push(`lower(btrim(eo.equipment_type)) = lower(btrim($${idx++}))`);
  }

  if (options.equipmentBrand && options.equipmentBrand.trim().length > 0) {
    params.push(options.equipmentBrand.trim());
    clauses.push(`lower(btrim(eo.equipment_brand)) = lower(btrim($${idx++}))`);
  }

  if (options.masterId) {
    params.push(options.masterId);
    clauses.push(`eo.master_id = $${idx++}`);
  }

  if (options.serialMode === "with_serial") {
    clauses.push(`eo.group_kind = 'serial'`);
  } else if (options.serialMode === "without_serial") {
    clauses.push(`eo.group_kind = 'client_model'`);
  }

  return { clauses, params };
}

function enrichedOrdersCteSql(): string {
  return `
    base_orders AS (
      SELECT
        ro.id,
        ro.tenant_id,
        ro.ticket_number,
        ro.deal_id,
        d.title AS deal_title,
        ro.customer_id,
        ${liveContactFullNameSql("ct", "ro.customer_name")} AS customer_name,
        COALESCE(NULLIF(btrim(ct.phone), ''), ro.customer_phone) AS customer_phone,
        ct.email AS customer_email,
        c.id AS company_id,
        c.name AS company_name,
        ro.equipment_type,
        ro.equipment_brand,
        ro.equipment_model,
        btrim(ro.equipment_serial) AS equipment_serial,
        (${EQUIPMENT_KEY_SQL}) AS equipment_key,
        (${GROUP_KIND_SQL}) AS group_kind,
        ro.defect_description,
        COALESCE(ro.malfunctions, '{}'::text[]) AS malfunctions,
        ro.status,
        COALESCE(ro.payment_status, CASE WHEN ro.status = 'issued' THEN 'paid' ELSE 'unpaid' END) AS payment_status,
        COALESCE(ro.warranty_days, 30) AS warranty_days,
        COALESCE(ro.is_warranty_repair, false) AS is_warranty_repair,
        ro.master_id,
        ro.master_name,
        ro.estimated_cost,
        ro.final_cost,
        ro.notes,
        ro.diagnostics,
        ro.received_at,
        ro.completed_at,
        ro.delivered_at,
        COALESCE((SELECT SUM(rw.cost) FROM repair_works rw WHERE rw.tenant_id = ro.tenant_id AND rw.repair_order_id = ro.id), 0) AS works_total,
        COALESCE((SELECT COUNT(*)::int FROM repair_works rw WHERE rw.tenant_id = ro.tenant_id AND rw.repair_order_id = ro.id), 0) AS works_count,
        COALESCE((SELECT STRING_AGG(rw.description, ', ' ORDER BY rw.created_at ASC) FROM repair_works rw WHERE rw.tenant_id = ro.tenant_id AND rw.repair_order_id = ro.id), '') AS works_summary,
        COALESCE((SELECT SUM(rp.retail_price * rp.quantity) FROM repair_parts rp WHERE rp.tenant_id = ro.tenant_id AND rp.repair_order_id = ro.id), 0) AS parts_retail_total,
        COALESCE((SELECT SUM(rp.cost_price * rp.quantity) FROM repair_parts rp WHERE rp.tenant_id = ro.tenant_id AND rp.repair_order_id = ro.id), 0) AS parts_cost_total,
        COALESCE((SELECT COUNT(*)::int FROM repair_parts rp WHERE rp.tenant_id = ro.tenant_id AND rp.repair_order_id = ro.id), 0) AS parts_count,
        COALESCE((SELECT STRING_AGG(rp.name, ', ' ORDER BY rp.created_at ASC) FROM repair_parts rp WHERE rp.tenant_id = ro.tenant_id AND rp.repair_order_id = ro.id), '') AS parts_summary,
        ${PAID_AMOUNT_SUBQUERY_SQL} AS raw_paid_amount
      FROM repair_orders ro
      LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL
      LEFT JOIN deals d ON d.id = ro.deal_id AND d.tenant_id = ro.tenant_id AND d.deleted_at IS NULL
      LEFT JOIN companies c ON c.id = COALESCE(d.company_id, ct.company_id) AND c.tenant_id = ro.tenant_id AND c.deleted_at IS NULL
      WHERE ro.tenant_id = $1 AND ro.deleted_at IS NULL
    ),
    windowed_orders AS (
      SELECT
        bo.*,
        CASE
          WHEN bo.status = 'rejected' THEN 0::numeric
          WHEN (bo.works_total + bo.parts_retail_total) > 0 THEN (bo.works_total + bo.parts_retail_total)
          ELSE COALESCE(bo.final_cost, 0)
        END AS effective_total,
        ROW_NUMBER() OVER (PARTITION BY bo.equipment_key ORDER BY bo.received_at ASC, bo.id ASC)::int AS visit_number,
        COUNT(*) OVER (PARTITION BY bo.equipment_key)::int AS unit_total_visits,
        LAG(COALESCE(bo.delivered_at, bo.completed_at)) OVER (PARTITION BY bo.equipment_key ORDER BY bo.received_at ASC, bo.id ASC) AS prev_delivered_at,
        LAG(bo.warranty_days) OVER (PARTITION BY bo.equipment_key ORDER BY bo.received_at ASC, bo.id ASC) AS prev_warranty_days,
        CASE
          WHEN COALESCE(bo.completed_at, bo.delivered_at) IS NOT NULL THEN
            GREATEST(0, ROUND((EXTRACT(EPOCH FROM (COALESCE(bo.completed_at, bo.delivered_at) - bo.received_at)) / 86400.0)::numeric, 1))
          ELSE NULL
        END AS repair_duration_days
      FROM base_orders bo
    ),
    enriched_orders AS (
      SELECT
        wo.*,
        CASE
          WHEN wo.status = 'rejected' THEN 0::numeric
          WHEN wo.payment_status = 'paid' THEN GREATEST(wo.raw_paid_amount, wo.effective_total)
          ELSE LEAST(wo.raw_paid_amount, wo.effective_total)
        END AS paid_amount,
        GREATEST(
          wo.effective_total - (
            CASE
              WHEN wo.status = 'rejected' THEN 0::numeric
              WHEN wo.payment_status = 'paid' THEN GREATEST(wo.raw_paid_amount, wo.effective_total)
              ELSE LEAST(wo.raw_paid_amount, wo.effective_total)
            END
          ),
          0::numeric
        ) AS unpaid_amount,
        CASE
          WHEN wo.prev_delivered_at IS NOT NULL THEN
            GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (wo.received_at - wo.prev_delivered_at)) / 86400.0))::int
          ELSE NULL
        END AS days_since_prev_delivery,
        (
          wo.is_warranty_repair = true
          OR (
            wo.prev_delivered_at IS NOT NULL
            AND EXTRACT(EPOCH FROM (wo.received_at - wo.prev_delivered_at)) / 86400.0 <= COALESCE(wo.prev_warranty_days, 30)
          )
        ) AS is_repeat_within_warranty
      FROM windowed_orders wo
    )
  `;
}

function buildRegistrySortSql(
  sortBy: string | undefined,
  sortDir: SortDirection | undefined,
  includeMargin: boolean,
): string {
  const dir = sortDir === "asc" ? "ASC" : "DESC";
  switch (sortBy) {
    case "equipment":
      return `lower(equipment_brand) ${dir}, lower(equipment_model) ${dir}, last_received_at DESC`;
    case "visits_count":
      return `visits_count ${dir}, last_received_at DESC`;
    case "customer_name":
      return `lower(customer_name) ${dir}, last_received_at DESC`;
    case "ltv_total":
      return `ltv_total ${dir}, last_received_at DESC`;
    case "unpaid_total":
      return `unpaid_total ${dir}, last_received_at DESC`;
    case "margin":
      return includeMargin
        ? `margin ${dir}, last_received_at DESC`
        : `last_received_at DESC`;
    case "last_received_at":
    default:
      return `last_received_at ${dir}, last_order_id DESC`;
  }
}

function buildLogSortSql(
  sortBy: string | undefined,
  sortDir: SortDirection | undefined,
  includeMargin: boolean,
): string {
  const dir = sortDir === "asc" ? "ASC" : "DESC";
  switch (sortBy) {
    case "ticket_number":
      return `ticket_number ${dir}, received_at DESC`;
    case "equipment":
      return `lower(equipment_brand) ${dir}, lower(equipment_model) ${dir}, received_at DESC`;
    case "customer_name":
      return `lower(customer_name) ${dir}, received_at DESC`;
    case "effective_total":
      return `effective_total ${dir}, received_at DESC`;
    case "status":
      return `status ${dir}, received_at DESC`;
    case "master_name":
      return `lower(master_name) ${dir}, received_at DESC`;
    case "margin":
      return includeMargin ? `(effective_total - parts_cost_total) ${dir}, received_at DESC` : `received_at DESC`;
    case "received_at":
    default:
      return `received_at ${dir}, id DESC`;
  }
}

function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  // Защита от CSV-инъекции формул в Excel/Google Sheets
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

export class EquipmentHistoryService {
  async listEquipmentRegistry(
    tenantId: string,
    options: EquipmentHistoryFilterOptions,
    includeMargin: boolean,
  ): Promise<{ items: EquipmentRegistryUnitDTO[]; meta: EquipmentHistoryKpiMetaDTO }> {
    return withTenant(tenantId, async (tx) => {
      const { clauses, params } = buildFilterWhere(options, 2);
      const filterWhere = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

      const postClauses: string[] = [];
      if (options.onlyRepeat) {
        postClauses.push(`visits_count >= 2`);
      }
      if (options.onlyWarranty) {
        postClauses.push(`(repeat_within_warranty_count > 0 OR warranty_repairs_count > 0)`);
      }
      if (options.onlyDebt) {
        postClauses.push(`unpaid_total > 0`);
      }
      const postWhere = postClauses.length > 0 ? `WHERE ${postClauses.join(" AND ")}` : "";

      const cteBlock = `
        WITH ${enrichedOrdersCteSql()},
        filtered_orders AS (
          SELECT * FROM enriched_orders eo
          ${filterWhere}
        ),
        latest_per_unit AS (
          SELECT DISTINCT ON (fo.equipment_key)
            fo.equipment_key,
            fo.group_kind,
            fo.equipment_type,
            fo.equipment_brand,
            fo.equipment_model,
            fo.equipment_serial,
            fo.id AS last_order_id,
            fo.ticket_number AS last_ticket_number,
            fo.status AS last_status,
            fo.payment_status AS last_payment_status,
            fo.defect_description AS last_defect_description,
            fo.malfunctions AS last_malfunctions,
            fo.works_summary AS last_works_summary,
            fo.master_name AS last_master_name,
            fo.days_since_prev_delivery AS last_days_since_prev_delivery,
            fo.warranty_days AS last_warranty_days,
            fo.received_at AS last_received_at,
            fo.delivered_at AS last_delivered_at,
            fo.completed_at AS last_completed_at,
            fo.customer_id,
            fo.customer_name,
            fo.customer_phone,
            fo.company_name AS customer_company_name
          FROM filtered_orders fo
          ORDER BY fo.equipment_key, fo.received_at DESC, fo.id DESC
        ),
        grouped_units AS (
          SELECT
            lpu.equipment_key,
            lpu.group_kind,
            lpu.equipment_type,
            lpu.equipment_brand,
            lpu.equipment_model,
            lpu.equipment_serial,
            COUNT(*)::int AS visits_count,
            COUNT(*) FILTER (WHERE fo.status = 'issued')::int AS issued_visits_count,
            COUNT(*) FILTER (WHERE fo.status IN ('intake', 'waiting_parts', 'parts_order', 'diagnostics', 'approval', 'in_progress'))::int AS active_visits_count,
            COUNT(*) FILTER (WHERE fo.status = 'rejected')::int AS rejected_visits_count,
            COUNT(*) FILTER (WHERE fo.is_warranty_repair = true)::int AS warranty_repairs_count,
            COUNT(*) FILTER (WHERE fo.is_repeat_within_warranty = true)::int AS repeat_within_warranty_count,
            MIN(fo.received_at) AS first_received_at,
            lpu.last_received_at,
            lpu.last_delivered_at,
            lpu.last_order_id,
            lpu.last_ticket_number,
            lpu.last_status,
            lpu.last_payment_status,
            lpu.last_defect_description,
            lpu.last_malfunctions,
            lpu.last_works_summary,
            lpu.last_master_name,
            lpu.last_days_since_prev_delivery,
            CASE
              WHEN COALESCE(lpu.last_delivered_at, lpu.last_completed_at) IS NOT NULL AND lpu.last_warranty_days > 0
                THEN COALESCE(lpu.last_delivered_at, lpu.last_completed_at) + (lpu.last_warranty_days || ' days')::interval
              ELSE NULL
            END AS active_warranty_until,
            lpu.customer_id,
            lpu.customer_name,
            lpu.customer_phone,
            lpu.customer_company_name,
            COUNT(DISTINCT COALESCE(fo.customer_id::text, fo.customer_phone))::int AS owners_count,
            ARRAY_REMOVE(ARRAY_AGG(DISTINCT NULLIF(btrim(fo.customer_name), '')), NULLIF(btrim(lpu.customer_name), '')) AS previous_owners,
            COALESCE(SUM(fo.works_total) FILTER (WHERE fo.status <> 'rejected'), 0) AS works_total,
            COALESCE(SUM(fo.parts_retail_total) FILTER (WHERE fo.status <> 'rejected'), 0) AS parts_retail_total,
            COALESCE(SUM(fo.effective_total), 0) AS ltv_total,
            COALESCE(SUM(fo.paid_amount), 0) AS paid_total,
            COALESCE(SUM(fo.unpaid_amount), 0) AS unpaid_total,
            COALESCE(SUM(fo.parts_cost_total) FILTER (WHERE fo.status <> 'rejected'), 0) AS parts_cost_total,
            COALESCE(SUM(fo.effective_total), 0) - COALESCE(SUM(fo.parts_cost_total) FILTER (WHERE fo.status <> 'rejected'), 0) AS margin,
            ROUND(AVG(fo.repair_duration_days)::numeric, 1) AS avg_repair_days
          FROM filtered_orders fo
          JOIN latest_per_unit lpu ON lpu.equipment_key = fo.equipment_key
          GROUP BY
            lpu.equipment_key, lpu.group_kind, lpu.equipment_type, lpu.equipment_brand, lpu.equipment_model,
            lpu.equipment_serial, lpu.last_received_at, lpu.last_delivered_at, lpu.last_completed_at,
            lpu.last_order_id, lpu.last_ticket_number, lpu.last_status, lpu.last_payment_status,
            lpu.last_defect_description, lpu.last_malfunctions, lpu.last_works_summary, lpu.last_master_name,
            lpu.last_days_since_prev_delivery, lpu.last_warranty_days,
            lpu.customer_id, lpu.customer_name, lpu.customer_phone, lpu.customer_company_name
        ),
        final_units AS (
          SELECT * FROM grouped_units
          ${postWhere}
        )
      `;

      const baseParams: SqlParam[] = [tenantId, ...params];

      const kpiRow = await tx.queryOne<{
        total: string;
        units_with_repeats: string;
        total_repairs: string;
        issued_repairs: string;
        active_repairs: string;
        repeat_warranty_cnt: string;
        total_ltv: string;
        total_works: string;
        total_parts_retail: string;
        total_paid: string;
        total_unpaid: string;
        avg_repair_days: string | null;
      }>(
        `${cteBlock}
         SELECT
           COUNT(*)::text AS total,
           COUNT(*) FILTER (WHERE visits_count >= 2)::text AS units_with_repeats,
           COALESCE(SUM(visits_count), 0)::text AS total_repairs,
           COALESCE(SUM(issued_visits_count), 0)::text AS issued_repairs,
           COALESCE(SUM(active_visits_count), 0)::text AS active_repairs,
           COALESCE(SUM(repeat_within_warranty_count), 0)::text AS repeat_warranty_cnt,
           COALESCE(SUM(ltv_total), 0)::text AS total_ltv,
           COALESCE(SUM(works_total), 0)::text AS total_works,
           COALESCE(SUM(parts_retail_total), 0)::text AS total_parts_retail,
           COALESCE(SUM(paid_total), 0)::text AS total_paid,
           COALESCE(SUM(unpaid_total), 0)::text AS total_unpaid,
           ROUND(AVG(avg_repair_days)::numeric, 1)::text AS avg_repair_days
         FROM final_units`,
        baseParams,
      );

      const orderBy = buildRegistrySortSql(options.sortBy, options.sortDir, includeMargin);
      const pageParams: SqlParam[] = [...baseParams, options.limit, options.offset];
      const limitIdx = baseParams.length + 1;
      const offsetIdx = baseParams.length + 2;

      const rows = await tx.query<{
        equipment_key: string;
        group_kind: EquipmentGroupKind;
        equipment_type: string;
        equipment_brand: string;
        equipment_model: string;
        equipment_serial: string;
        visits_count: number;
        issued_visits_count: number;
        active_visits_count: number;
        rejected_visits_count: number;
        warranty_repairs_count: number;
        repeat_within_warranty_count: number;
        first_received_at: Date | string;
        last_received_at: Date | string;
        last_delivered_at: Date | string | null;
        last_order_id: string;
        last_ticket_number: string;
        last_status: string;
        last_payment_status: string;
        last_defect_description: string;
        last_malfunctions: string[] | null;
        last_works_summary: string;
        last_master_name: string;
        last_days_since_prev_delivery: number | null;
        active_warranty_until: Date | string | null;
        customer_id: string | null;
        customer_name: string;
        customer_phone: string;
        customer_company_name: string | null;
        owners_count: number;
        previous_owners: string[] | null;
        works_total: string | number;
        parts_retail_total: string | number;
        ltv_total: string | number;
        paid_total: string | number;
        unpaid_total: string | number;
        parts_cost_total: string | number;
        margin: string | number;
        avg_repair_days: string | number | null;
      }>(
        `${cteBlock}
         SELECT *
         FROM final_units
         ORDER BY ${orderBy}
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        pageParams,
      );

      const nowMs = Date.now();
      const items: EquipmentRegistryUnitDTO[] = rows.map((r) => {
        const ltvTotal = roundMoney(toNum(r.ltv_total));
        const activeWarrantyUntil = toIsoOrNull(r.active_warranty_until);
        const isUnderWarranty = activeWarrantyUntil ? new Date(activeWarrantyUntil).getTime() >= nowMs : false;

        const dto: EquipmentRegistryUnitDTO = {
          equipmentKey: r.equipment_key,
          groupKind: r.group_kind,
          equipmentType: r.equipment_type,
          equipmentBrand: r.equipment_brand,
          equipmentModel: r.equipment_model,
          equipmentSerial: r.equipment_serial,
          visitsCount: Number(r.visits_count || 0),
          issuedVisitsCount: Number(r.issued_visits_count || 0),
          activeVisitsCount: Number(r.active_visits_count || 0),
          rejectedVisitsCount: Number(r.rejected_visits_count || 0),
          warrantyRepairsCount: Number(r.warranty_repairs_count || 0),
          repeatWithinWarrantyCount: Number(r.repeat_within_warranty_count || 0),
          firstReceivedAt: toIso(r.first_received_at),
          lastReceivedAt: toIso(r.last_received_at),
          lastDeliveredAt: toIsoOrNull(r.last_delivered_at),
          lastOrderId: r.last_order_id,
          lastTicketNumber: r.last_ticket_number,
          lastStatus: r.last_status,
          lastPaymentStatus: r.last_payment_status,
          lastDefectDescription: r.last_defect_description ?? "",
          lastMalfunctions: Array.isArray(r.last_malfunctions) ? r.last_malfunctions : [],
          lastWorksSummary: r.last_works_summary ?? "",
          lastMasterName: r.last_master_name ?? "",
          daysSincePreviousDelivery: r.last_days_since_prev_delivery ?? null,
          activeWarrantyUntil,
          isUnderWarranty,
          customerId: r.customer_id ?? null,
          customerName: r.customer_name ?? "",
          customerPhone: r.customer_phone ?? "",
          customerCompanyName: r.customer_company_name ?? null,
          ownersCount: Number(r.owners_count || 1),
          previousOwners: Array.isArray(r.previous_owners) ? r.previous_owners.filter(Boolean) : [],
          worksTotal: roundMoney(toNum(r.works_total)),
          partsRetailTotal: roundMoney(toNum(r.parts_retail_total)),
          ltvTotal,
          paidTotal: roundMoney(toNum(r.paid_total)),
          unpaidTotal: roundMoney(toNum(r.unpaid_total)),
          avgRepairDays: toNullableNum(r.avg_repair_days),
        };

        if (includeMargin) {
          const partsCostTotal = roundMoney(toNum(r.parts_cost_total));
          const margin = roundMoney(ltvTotal - partsCostTotal);
          dto.partsCostTotal = partsCostTotal;
          dto.margin = margin;
          dto.marginPercent = ltvTotal > 0 ? Math.round((margin / ltvTotal) * 1000) / 10 : 0;
        }

        return dto;
      });

      const total = Number(kpiRow?.total ?? 0);
      const totalRepairs = Number(kpiRow?.total_repairs ?? 0);
      const totalLtv = roundMoney(toNum(kpiRow?.total_ltv));

      return {
        items,
        meta: {
          total,
          limit: options.limit,
          offset: options.offset,
          uniqueUnitsCount: total,
          unitsWithRepeatsCount: Number(kpiRow?.units_with_repeats ?? 0),
          totalRepairsCount: totalRepairs,
          issuedRepairsCount: Number(kpiRow?.issued_repairs ?? 0),
          activeRepairsCount: Number(kpiRow?.active_repairs ?? 0),
          repeatWarrantyCount: Number(kpiRow?.repeat_warranty_cnt ?? 0),
          totalLtv,
          totalWorks: roundMoney(toNum(kpiRow?.total_works)),
          totalPartsRetail: roundMoney(toNum(kpiRow?.total_parts_retail)),
          totalPaid: roundMoney(toNum(kpiRow?.total_paid)),
          totalUnpaid: roundMoney(toNum(kpiRow?.total_unpaid)),
          avgRepairDays: toNullableNum(kpiRow?.avg_repair_days),
          avgCheck: totalRepairs > 0 ? roundMoney(totalLtv / totalRepairs) : 0,
          canViewMargin: includeMargin,
        },
      };
    });
  }

  async listEquipmentHistoryLog(
    tenantId: string,
    options: EquipmentHistoryFilterOptions,
    includeMargin: boolean,
  ): Promise<{ items: EquipmentHistoryLogItemDTO[]; meta: EquipmentHistoryKpiMetaDTO }> {
    return withTenant(tenantId, async (tx) => {
      const { clauses, params } = buildFilterWhere(options, 2);
      if (options.onlyRepeat) {
        clauses.push(`eo.unit_total_visits >= 2`);
      }
      if (options.onlyWarranty) {
        clauses.push(`eo.is_repeat_within_warranty = true`);
      }
      if (options.onlyDebt) {
        clauses.push(`eo.unpaid_amount > 0`);
      }
      const filterWhere = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

      const cteBlock = `
        WITH ${enrichedOrdersCteSql()},
        filtered_orders AS (
          SELECT * FROM enriched_orders eo
          ${filterWhere}
        )
      `;

      const baseParams: SqlParam[] = [tenantId, ...params];

      const kpiRow = await tx.queryOne<{
        total: string;
        unique_units: string;
        units_with_repeats: string;
        issued_repairs: string;
        active_repairs: string;
        repeat_warranty_cnt: string;
        total_ltv: string;
        total_works: string;
        total_parts_retail: string;
        total_paid: string;
        total_unpaid: string;
        avg_repair_days: string | null;
      }>(
        `${cteBlock}
         SELECT
           COUNT(*)::text AS total,
           COUNT(DISTINCT equipment_key)::text AS unique_units,
           COUNT(DISTINCT equipment_key) FILTER (WHERE unit_total_visits >= 2)::text AS units_with_repeats,
           COUNT(*) FILTER (WHERE status = 'issued')::text AS issued_repairs,
           COUNT(*) FILTER (WHERE status IN ('intake', 'waiting_parts', 'parts_order', 'diagnostics', 'approval', 'in_progress'))::text AS active_repairs,
           COUNT(*) FILTER (WHERE is_repeat_within_warranty = true)::text AS repeat_warranty_cnt,
           COALESCE(SUM(effective_total), 0)::text AS total_ltv,
           COALESCE(SUM(works_total) FILTER (WHERE status <> 'rejected'), 0)::text AS total_works,
           COALESCE(SUM(parts_retail_total) FILTER (WHERE status <> 'rejected'), 0)::text AS total_parts_retail,
           COALESCE(SUM(paid_amount), 0)::text AS total_paid,
           COALESCE(SUM(unpaid_amount), 0)::text AS total_unpaid,
           ROUND(AVG(repair_duration_days)::numeric, 1)::text AS avg_repair_days
         FROM filtered_orders`,
        baseParams,
      );

      const orderBy = buildLogSortSql(options.sortBy, options.sortDir, includeMargin);
      const pageParams: SqlParam[] = [...baseParams, options.limit, options.offset];
      const limitIdx = baseParams.length + 1;
      const offsetIdx = baseParams.length + 2;

      const rows = await tx.query<{
        id: string;
        ticket_number: string;
        deal_id: string | null;
        deal_title: string | null;
        customer_id: string | null;
        customer_name: string;
        customer_phone: string;
        company_name: string | null;
        equipment_key: string;
        group_kind: EquipmentGroupKind;
        equipment_type: string;
        equipment_brand: string;
        equipment_model: string;
        equipment_serial: string;
        received_at: Date | string;
        completed_at: Date | string | null;
        delivered_at: Date | string | null;
        status: string;
        payment_status: string;
        warranty_days: number;
        is_warranty_repair: boolean;
        defect_description: string;
        malfunctions: string[] | null;
        estimated_cost: string | number;
        final_cost: string | number | null;
        works_total: string | number;
        parts_retail_total: string | number;
        parts_cost_total: string | number;
        effective_total: string | number;
        paid_amount: string | number;
        unpaid_amount: string | number;
        visit_number: number;
        days_since_prev_delivery: number | null;
        is_repeat_within_warranty: boolean;
        repair_duration_days: string | number | null;
        master_name: string;
        notes: string | null;
        diagnostics: DiagnosticsData | string | null;
        works_count: number;
        parts_count: number;
        works_summary: string;
        parts_summary: string;
      }>(
        `${cteBlock}
         SELECT *
         FROM filtered_orders
         ORDER BY ${orderBy}
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        pageParams,
      );

      const items: EquipmentHistoryLogItemDTO[] = rows.map((r) => {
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

        const effectiveTotal = roundMoney(toNum(r.effective_total));
        const dto: EquipmentHistoryLogItemDTO = {
          id: r.id,
          ticketNumber: r.ticket_number,
          dealId: r.deal_id ?? null,
          dealTitle: r.deal_title ?? null,
          customerId: r.customer_id ?? null,
          customerName: r.customer_name,
          customerPhone: r.customer_phone,
          customerCompanyName: r.company_name ?? null,
          equipmentKey: r.equipment_key,
          groupKind: r.group_kind,
          equipmentType: r.equipment_type,
          equipmentBrand: r.equipment_brand,
          equipmentModel: r.equipment_model,
          equipmentSerial: r.equipment_serial,
          receivedAt: toIso(r.received_at),
          completedAt: toIsoOrNull(r.completed_at),
          deliveredAt: toIsoOrNull(r.delivered_at),
          status: r.status,
          paymentStatus: r.payment_status,
          warrantyDays: Number(r.warranty_days ?? 30),
          isWarrantyRepair: Boolean(r.is_warranty_repair),
          defectDescription: r.defect_description ?? "",
          malfunctions: Array.isArray(r.malfunctions) ? r.malfunctions : [],
          estimatedCost: roundMoney(toNum(r.estimated_cost)),
          finalCost: r.final_cost !== null ? roundMoney(toNum(r.final_cost)) : null,
          worksTotal: roundMoney(toNum(r.works_total)),
          partsRetailTotal: roundMoney(toNum(r.parts_retail_total)),
          effectiveTotal,
          paidAmount: roundMoney(toNum(r.paid_amount)),
          unpaidAmount: roundMoney(toNum(r.unpaid_amount)),
          visitNumber: Number(r.visit_number || 1),
          daysSincePreviousDelivery: r.days_since_prev_delivery ?? null,
          isRepeatWithinWarranty: Boolean(r.is_repeat_within_warranty),
          repairDurationDays: toNullableNum(r.repair_duration_days),
          masterName: r.master_name ?? "",
          orderNotes: r.notes ?? "",
          diagnostics: parsedDiagnostics,
          worksCount: Number(r.works_count || 0),
          partsCount: Number(r.parts_count || 0),
          worksSummary: r.works_summary ?? "",
          partsSummary: r.parts_summary ?? "",
        };

        if (includeMargin) {
          const partsCostTotal = r.status === "rejected" ? 0 : roundMoney(toNum(r.parts_cost_total));
          const margin = roundMoney(effectiveTotal - partsCostTotal);
          dto.partsCostTotal = partsCostTotal;
          dto.margin = margin;
          dto.marginPercent = effectiveTotal > 0 ? Math.round((margin / effectiveTotal) * 1000) / 10 : 0;
        }

        return dto;
      });

      const total = Number(kpiRow?.total ?? 0);
      const totalLtv = roundMoney(toNum(kpiRow?.total_ltv));

      return {
        items,
        meta: {
          total,
          limit: options.limit,
          offset: options.offset,
          uniqueUnitsCount: Number(kpiRow?.unique_units ?? 0),
          unitsWithRepeatsCount: Number(kpiRow?.units_with_repeats ?? 0),
          totalRepairsCount: total,
          issuedRepairsCount: Number(kpiRow?.issued_repairs ?? 0),
          activeRepairsCount: Number(kpiRow?.active_repairs ?? 0),
          repeatWarrantyCount: Number(kpiRow?.repeat_warranty_cnt ?? 0),
          totalLtv,
          totalWorks: roundMoney(toNum(kpiRow?.total_works)),
          totalPartsRetail: roundMoney(toNum(kpiRow?.total_parts_retail)),
          totalPaid: roundMoney(toNum(kpiRow?.total_paid)),
          totalUnpaid: roundMoney(toNum(kpiRow?.total_unpaid)),
          avgRepairDays: toNullableNum(kpiRow?.avg_repair_days),
          avgCheck: total > 0 ? roundMoney(totalLtv / total) : 0,
          canViewMargin: includeMargin,
        },
      };
    });
  }

  async getEquipmentUnitHistory(
    tenantId: string,
    params: { equipmentKey?: string; serial?: string; limit?: number; offset?: number },
    includeMargin: boolean,
  ): Promise<EquipmentUnitHistoryResultDTO> {
    const key = params.equipmentKey?.trim()
      || (params.serial?.trim() ? `sn:${params.serial.trim().toLowerCase()}` : "");

    if (!key) {
      return {
        found: false,
        equipmentKey: "",
        groupKind: "serial",
        equipment: null,
        customer: null,
        ownersCount: 0,
        previousOwners: [],
        summary: {
          visitsCount: 0,
          repeatWarrantyCount: 0,
          warrantyRepairsCount: 0,
          ltvTotal: 0,
          worksTotal: 0,
          partsRetailTotal: 0,
          paidTotal: 0,
          unpaidTotal: 0,
          avgRepairDays: null,
          activeWarrantyUntil: null,
          isUnderWarranty: false,
        },
        historyCount: 0,
        history: [],
      };
    }

    const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
    const offset = Math.max(params.offset ?? 0, 0);

    return withTenant(tenantId, async (tx) => {
      const rows = await tx.query<{
        id: string;
        ticket_number: string;
        deal_id: string | null;
        deal_title: string | null;
        customer_id: string | null;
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
        equipment_key: string;
        group_kind: EquipmentGroupKind;
        equipment_type: string;
        equipment_brand: string;
        equipment_model: string;
        equipment_serial: string;
        package_contents: string;
        package_contents_items: string[] | null;
        defect_description: string;
        malfunctions: string[] | null;
        status: string;
        payment_status: string;
        warranty_days: number;
        is_warranty_repair: boolean;
        master_name: string;
        estimated_cost: string | number;
        final_cost: string | number | null;
        works_total: string | number;
        parts_retail_total: string | number;
        parts_cost_total: string | number;
        effective_total: string | number;
        paid_amount: string | number;
        unpaid_amount: string | number;
        visit_number: number;
        days_since_prev_delivery: number | null;
        is_repeat_within_warranty: boolean;
        repair_duration_days: string | number | null;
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
        `WITH ${enrichedOrdersCteSql()}
         SELECT
           eo.*,
           ro_extra.package_contents,
           ro_extra.package_contents_items,
           c.inn AS company_inn,
           c.ogrn AS company_ogrn,
           c.bik AS company_bik,
           c.account_number AS company_account_number,
           c.legal_address AS company_legal_address,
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
              WHERE rw.tenant_id = eo.tenant_id AND rw.repair_order_id = eo.id),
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
              WHERE rp.tenant_id = eo.tenant_id AND rp.repair_order_id = eo.id),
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
              WHERE rn.tenant_id = eo.tenant_id AND rn.repair_order_id = eo.id),
             '[]'::json
           ) AS notes_log
         FROM enriched_orders eo
         JOIN repair_orders ro_extra ON ro_extra.id = eo.id AND ro_extra.tenant_id = eo.tenant_id
         LEFT JOIN companies c ON c.id = eo.company_id AND c.tenant_id = eo.tenant_id AND c.deleted_at IS NULL
         WHERE eo.equipment_key = $2
         ORDER BY eo.received_at DESC, eo.id DESC
         LIMIT $3 OFFSET $4`,
        [tenantId, key, limit, offset],
      );

      const latest = rows[0];
      if (!latest) {
        return {
          found: false,
          equipmentKey: key,
          groupKind: key.startsWith("cm:") ? "client_model" : "serial",
          equipment: null,
          customer: null,
          ownersCount: 0,
          previousOwners: [],
          summary: {
            visitsCount: 0,
            repeatWarrantyCount: 0,
            warrantyRepairsCount: 0,
            ltvTotal: 0,
            worksTotal: 0,
            partsRetailTotal: 0,
            paidTotal: 0,
            unpaidTotal: 0,
            avgRepairDays: null,
            activeWarrantyUntil: null,
            isUnderWarranty: false,
          },
          historyCount: 0,
          history: [],
        };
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

        const effectiveTotal = roundMoney(toNum(r.effective_total));
        const item: EquipmentHistoryItemDTO = {
          id: r.id,
          ticketNumber: r.ticket_number,
          dealId: r.deal_id ?? null,
          dealTitle: r.deal_title ?? null,
          customerId: r.customer_id ?? null,
          customerName: r.customer_name,
          customerPhone: r.customer_phone,
          customerCompanyName: r.company_name ?? null,
          equipmentType: r.equipment_type,
          equipmentBrand: r.equipment_brand,
          equipmentModel: r.equipment_model,
          equipmentSerial: r.equipment_serial,
          receivedAt: toIso(r.received_at),
          completedAt: toIsoOrNull(r.completed_at),
          deliveredAt: toIsoOrNull(r.delivered_at),
          status: r.status,
          paymentStatus: r.payment_status,
          warrantyDays: Number(r.warranty_days ?? 30),
          isWarrantyRepair: Boolean(r.is_warranty_repair),
          defectDescription: r.defect_description ?? "",
          malfunctions: Array.isArray(r.malfunctions) ? r.malfunctions : [],
          estimatedCost: roundMoney(toNum(r.estimated_cost)),
          finalCost: r.final_cost !== null ? roundMoney(toNum(r.final_cost)) : null,
          worksTotal: roundMoney(toNum(r.works_total)),
          partsRetailTotal: roundMoney(toNum(r.parts_retail_total)),
          effectiveTotal,
          paidAmount: roundMoney(toNum(r.paid_amount)),
          unpaidAmount: roundMoney(toNum(r.unpaid_amount)),
          visitNumber: Number(r.visit_number || 1),
          daysSincePreviousDelivery: r.days_since_prev_delivery ?? null,
          isRepeatWithinWarranty: Boolean(r.is_repeat_within_warranty),
          repairDurationDays: toNullableNum(r.repair_duration_days),
          masterName: r.master_name ?? "",
          orderNotes: r.notes ?? "",
          diagnostics: parsedDiagnostics,
          works,
          parts,
          notes,
        };

        if (includeMargin) {
          const partsCostTotal = r.status === "rejected" ? 0 : roundMoney(toNum(r.parts_cost_total));
          const margin = roundMoney(effectiveTotal - partsCostTotal);
          item.partsCostTotal = partsCostTotal;
          item.margin = margin;
          item.marginPercent = effectiveTotal > 0 ? Math.round((margin / effectiveTotal) * 1000) / 10 : 0;
        }

        return item;
      });

      const ownerSet = new Set(
        history.map((h) => h.customerName?.trim()).filter((n): n is string => Boolean(n)),
      );
      const latestOwner = latest.customer_name?.trim() ?? "";
      const previousOwners = Array.from(ownerSet).filter((name) => name !== latestOwner);

      const nonRejected = history.filter((h) => h.status !== "rejected");
      const worksTotal = roundMoney(nonRejected.reduce((sum, h) => sum + (h.worksTotal ?? 0), 0));
      const partsRetailTotal = roundMoney(nonRejected.reduce((sum, h) => sum + (h.partsRetailTotal ?? 0), 0));
      const ltvTotal = roundMoney(history.reduce((sum, h) => sum + (h.effectiveTotal ?? 0), 0));
      const paidTotal = roundMoney(history.reduce((sum, h) => sum + (h.paidAmount ?? 0), 0));
      const unpaidTotal = roundMoney(history.reduce((sum, h) => sum + (h.unpaidAmount ?? 0), 0));
      const durations = history
        .map((h) => h.repairDurationDays)
        .filter((d): d is number => d !== null && d !== undefined);
      const avgRepairDays =
        durations.length > 0
          ? Math.round((durations.reduce((s, d) => s + d, 0) / durations.length) * 10) / 10
          : null;

      const latestAnchorDate = latest.delivered_at ?? latest.completed_at;
      const latestWarrantyDays = Number(latest.warranty_days ?? 30);
      let activeWarrantyUntil: string | null = null;
      let isUnderWarranty = false;
      if (latestAnchorDate && latestWarrantyDays > 0) {
        const until = new Date(new Date(latestAnchorDate).getTime() + latestWarrantyDays * 86400 * 1000);
        activeWarrantyUntil = until.toISOString();
        isUnderWarranty = until.getTime() >= Date.now();
      }

      const summary: EquipmentUnitHistoryResultDTO["summary"] = {
        visitsCount: history.length,
        repeatWarrantyCount: history.filter((h) => h.isRepeatWithinWarranty).length,
        warrantyRepairsCount: history.filter((h) => h.isWarrantyRepair).length,
        ltvTotal,
        worksTotal,
        partsRetailTotal,
        paidTotal,
        unpaidTotal,
        avgRepairDays,
        activeWarrantyUntil,
        isUnderWarranty,
      };

      if (includeMargin) {
        const partsCostTotal = roundMoney(
          nonRejected.reduce((sum, h) => sum + (h.partsCostTotal ?? 0), 0),
        );
        const margin = roundMoney(ltvTotal - partsCostTotal);
        summary.partsCostTotal = partsCostTotal;
        summary.margin = margin;
        summary.marginPercent = ltvTotal > 0 ? Math.round((margin / ltvTotal) * 1000) / 10 : 0;
      }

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
        equipmentKey: latest.equipment_key,
        groupKind: latest.group_kind,
        equipment: {
          type: latest.equipment_type,
          brand: latest.equipment_brand,
          model: latest.equipment_model,
          serial: latest.equipment_serial,
          packageContents:
            Array.isArray(latest.package_contents_items) && latest.package_contents_items.length > 0
              ? latest.package_contents_items
              : latest.package_contents
                ? latest.package_contents.split(/,\s*/).filter(Boolean)
                : [],
        },
        customer: {
          id: latest.customer_id ?? "",
          name: latest.customer_name,
          phone: latest.customer_phone,
          email: latest.customer_email ?? null,
          company: latestCompany,
        },
        ownersCount: Math.max(ownerSet.size, 1),
        previousOwners,
        summary,
        historyCount: history.length,
        history,
      };
    });
  }

  async exportEquipmentHistoryCsv(
    tenantId: string,
    mode: "units" | "log",
    options: EquipmentHistoryFilterOptions,
    includeMargin: boolean,
  ): Promise<string> {
    const exportOptions: EquipmentHistoryFilterOptions = {
      ...options,
      limit: 2000,
      offset: 0,
    };

    if (mode === "log") {
      const { items } = await this.listEquipmentHistoryLog(tenantId, exportOptions, includeMargin);
      const headers = [
        "Номер наряда",
        "Дата приёма",
        "Дата выдачи",
        "Срок (дн.)",
        "Тип",
        "Бренд",
        "Модель",
        "Серийный номер",
        "Группировка",
        "Визит №",
        "Гарантийный",
        "Повтор (дн.)",
        "Неисправность",
        "Работы",
        "Запчасти",
        "Клиент",
        "Телефон",
        "Компания",
        "Мастер",
        "Статус",
        "Оплата",
        "Работы (₽)",
        "Запчасти (₽)",
        "Итого (₽)",
        "Оплачено (₽)",
        "Долг (₽)",
        ...(includeMargin ? ["Себестоимость запчастей (₽)", "Маржа (₽)", "Маржа (%)"] : []),
      ];

      const lines = [headers.map(csvCell).join(";")];
      for (const item of items) {
        lines.push(
          [
            item.ticketNumber,
            item.receivedAt,
            item.deliveredAt ?? "",
            item.repairDurationDays ?? "",
            item.equipmentType,
            item.equipmentBrand,
            item.equipmentModel,
            item.equipmentSerial || "Без S/N",
            item.groupKind === "serial" ? "Серийный номер" : "Клиент + Модель",
            item.visitNumber ?? 1,
            item.isWarrantyRepair ? "Да" : "Нет",
            item.daysSincePreviousDelivery ?? "",
            item.defectDescription,
            item.worksSummary,
            item.partsSummary,
            item.customerName ?? "",
            item.customerPhone ?? "",
            item.customerCompanyName ?? "",
            item.masterName,
            item.status,
            item.paymentStatus ?? "",
            item.worksTotal ?? 0,
            item.partsRetailTotal ?? 0,
            item.effectiveTotal ?? 0,
            item.paidAmount ?? 0,
            item.unpaidAmount ?? 0,
            ...(includeMargin
              ? [item.partsCostTotal ?? 0, item.margin ?? 0, item.marginPercent ?? 0]
              : []),
          ]
            .map(csvCell)
            .join(";"),
        );
      }
      return `\uFEFF${lines.join("\n")}`;
    }

    const { items } = await this.listEquipmentRegistry(tenantId, exportOptions, includeMargin);
    const headers = [
      "Тип",
      "Бренд",
      "Модель",
      "Серийный номер",
      "Группировка",
      "Визитов",
      "Повторов в гарантии",
      "Гарантийных нарядов",
      "Последний приём",
      "Последний акт",
      "Статус",
      "Неисправность",
      "Последний клиент",
      "Телефон",
      "Компания",
      "Смен владельцев",
      "Работы (₽)",
      "Запчасти (₽)",
      "LTV Итого (₽)",
      "Оплачено (₽)",
      "Долг (₽)",
      "Ср. срок (дн.)",
      ...(includeMargin ? ["Себестоимость запчастей (₽)", "Маржа (₽)", "Маржа (%)"] : []),
    ];

    const lines = [headers.map(csvCell).join(";")];
    for (const unit of items) {
      lines.push(
        [
          unit.equipmentType,
          unit.equipmentBrand,
          unit.equipmentModel,
          unit.equipmentSerial || "Без S/N",
          unit.groupKind === "serial" ? "Серийный номер" : "Клиент + Модель",
          unit.visitsCount,
          unit.repeatWithinWarrantyCount,
          unit.warrantyRepairsCount,
          unit.lastReceivedAt,
          unit.lastTicketNumber,
          unit.lastStatus,
          unit.lastDefectDescription,
          unit.customerName,
          unit.customerPhone,
          unit.customerCompanyName ?? "",
          unit.ownersCount,
          unit.worksTotal,
          unit.partsRetailTotal,
          unit.ltvTotal,
          unit.paidTotal,
          unit.unpaidTotal,
          unit.avgRepairDays ?? "",
          ...(includeMargin
            ? [unit.partsCostTotal ?? 0, unit.margin ?? 0, unit.marginPercent ?? 0]
            : []),
        ]
          .map(csvCell)
          .join(";"),
      );
    }
    return `\uFEFF${lines.join("\n")}`;
  }
}

export const equipmentHistoryService = new EquipmentHistoryService();
