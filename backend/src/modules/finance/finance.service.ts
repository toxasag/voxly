import {
  computeNetProfitSummary,
  type AccountDTO,
  type AccountType,
  type BatchPaymentPayload,
  type CreateCategoryPayload,
  type CreateTransactionPayload,
  type DealEconomicsDTO,
  type DirectExpenseItemDTO,
  type FinanceCategoryDTO,
  type PnlDTO,
  type RepairEconomicsDTO,
  type TransactionDTO,
  type TransferPayload,
  type UpdateCategoryPayload,
  type UpdateTransactionPayload,
} from "./finance.types.js";
import { query, queryOne, withTenant, type SqlParam, type TransactionClient } from "../../db/client.js";
import { NotFoundError, ValidationError } from "../../plugins/errorHandler.js";
import { liveContactFullNameSql } from "../../lib/contact-name.js";
import { dealsService } from "../crm/deals/deals.service.js";
import {
  appendExcludedIdsCondition,
  buildSortOrderBy,
  nullableTextExpr,
  resolveBulkTargetIds,
  type BulkActionPayload,
  type SortDirection,
} from "../../lib/table-query.js";
import {
  COURIER_DESCRIPTION_SQL_CONDITION,
  pickIncomeCategoryByRole,
  splitRepairPaymentAmounts,
} from "./repair-payment-split.js";

interface AccountRow {
  id: string;
  name: string;
  account_type?: string;
  account_number?: string;
  organization_id?: string | null;
  currency: string;
  balance: string;
  is_default: boolean;
}
interface TxRow {
  id: string;
  direction: "income" | "expense";
  amount: string;
  currency: string;
  category_id: string | null;
  category_name: string;
  description: string;
  cash_account_id: string;
  account_name: string;
  deal_id: string | null;
  deal_title?: string | null;
  repair_order_id: string | null;
  repair_ticket_number?: string | null;
  invoice_id: string | null;
  supplier_order_id?: string | null;
  is_capitalized_cost?: boolean;
  counterparty_name: string;
  counterparty_inn: string;
  occurred_at: Date | string;
  created_by_id?: string | null;
  created_by_name?: string | null;
}
const round2 = (value: number): number => Math.round(value * 100) / 100;

const iso = (value: Date | string) => value instanceof Date ? value.toISOString() : value;
const blank = (v: string | undefined) => v === undefined || v === "" ? null : v;
const isUuid = (v: string | undefined | null): boolean =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim());
const safeUuid = (v: string | undefined | null): string | null => (isUuid(v) ? v!.trim() : null);
const safeDate = (v: string | undefined | null): string | null => {
  if (!v || !v.trim()) return null;
  const d = new Date(v);
  return !isNaN(d.getTime()) ? d.toISOString() : null;
};

export class FinanceService {
  /**
   * Пересчитывает и фиксирует баланс счёта строго как сумму активных операций
   * (SUM(income) - SUM(expense) WHERE deleted_at IS NULL).
   */
  private async recalculateAccountBalanceInTx(
    tx: TransactionClient,
    tenantId: string,
    accountId: string,
  ): Promise<number> {
    const row = await tx.queryOne<{ balance: string }>(
      `UPDATE cash_accounts
       SET balance = COALESCE((
         SELECT SUM(CASE WHEN direction = 'income' THEN amount ELSE -amount END)
         FROM transactions
         WHERE tenant_id = $1 AND cash_account_id = $2 AND deleted_at IS NULL
       ), 0)
       WHERE tenant_id = $1 AND id = $2
       RETURNING balance::text`,
      [tenantId, accountId],
    );
    return Number(row?.balance ?? 0);
  }

  async createAccount(
    tenantId: string,
    p: { name: string; account_type?: AccountType; currency: string; opening_balance: number; is_default: boolean },
    userId?: string,
  ): Promise<AccountDTO> {
    const accType = p.account_type ?? "cash";
    const opening = Number(p.opening_balance ?? 0);

    return withTenant(tenantId, async (tx) => {
      const row = await tx.queryOne<AccountRow>(
        `INSERT INTO cash_accounts (tenant_id, name, account_type, currency, balance, is_default)
         VALUES ($1, $2, $3, $4, 0, $5)
         RETURNING id, name, account_type, currency, balance, is_default`,
        [tenantId, p.name, accType, p.currency, p.is_default],
      );
      if (!row) throw new Error("Account creation failed");

      let balance = 0;
      if (opening > 0) {
        await tx.query(
          `INSERT INTO transactions
             (tenant_id, cash_account_id, category_id, category_name, amount, currency, direction, description, occurred_at, created_by)
           VALUES ($1, $2, NULL, 'Начальный остаток', $3, $4, 'income', $5, now(), $6)`,
          [tenantId, row.id, opening, p.currency, `Начальный остаток при открытии счёта «${p.name}»`, safeUuid(userId)],
        );
        balance = await this.recalculateAccountBalanceInTx(tx, tenantId, row.id);
      }

      return {
        id: row.id,
        name: row.name,
        accountType: (row.account_type as AccountType) || "cash",
        currency: row.currency,
        balance,
        isDefault: row.is_default,
      };
    });
  }

  async accounts(tenantId: string): Promise<AccountDTO[]> {
    const rows = await query<AccountRow>(
      `SELECT a.id,
              a.name,
              COALESCE(a.account_type, 'cash') AS account_type,
              COALESCE(a.account_number, '') AS account_number,
              a.organization_id,
              a.currency,
              COALESCE((
                SELECT SUM(CASE WHEN t.direction = 'income' THEN t.amount ELSE -t.amount END)
                FROM transactions t
                WHERE t.tenant_id = a.tenant_id AND t.cash_account_id = a.id AND t.deleted_at IS NULL
              ), 0)::text AS balance,
              a.is_default
       FROM cash_accounts a
       WHERE a.tenant_id = $1 AND a.deleted_at IS NULL
       ORDER BY a.is_default DESC, a.created_at ASC, a.name`,
      [tenantId],
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      accountType: (r.account_type as AccountType) || "cash",
      accountNumber: r.account_number || "",
      organizationId: r.organization_id ?? null,
      currency: r.currency,
      balance: Number(r.balance),
      isDefault: r.is_default,
    }));
  }

  private buildTransactionsWhereClause(
    tenantId: string,
    options?: {
      search?: string;
      type?: "income" | "expense";
      dealId?: string;
      repairOrderId?: string;
      from?: string;
      to?: string;
      excludedIds?: string[];
    },
  ): { whereSql: string; params: SqlParam[] } {
    const conditions: string[] = ["t.tenant_id = $1", "t.deleted_at IS NULL"];
    const params: SqlParam[] = [tenantId];

    if (options?.from) {
      params.push(options.from);
      conditions.push(`t.occurred_at >= $${params.length}`);
    }

    if (options?.to) {
      params.push(options.to);
      conditions.push(`t.occurred_at <= $${params.length}`);
    }

    if (options?.type) {
      params.push(options.type);
      conditions.push(`t.direction = $${params.length}`);
    }

    if (options?.dealId && isUuid(options.dealId)) {
      params.push(options.dealId.trim());
      conditions.push(
        `(t.deal_id = $${params.length} OR t.repair_order_id IN (SELECT ro2.id FROM repair_orders ro2 WHERE ro2.tenant_id = $1 AND ro2.deal_id = $${params.length} AND ro2.deleted_at IS NULL))`,
      );
    }

    if (options?.repairOrderId && isUuid(options.repairOrderId)) {
      params.push(options.repairOrderId.trim());
      conditions.push(`t.repair_order_id = $${params.length}`);
    }

    if (options?.search && options.search.trim()) {
      params.push(`%${options.search.trim()}%`);
      conditions.push(
        `(t.description ILIKE $${params.length} OR t.counterparty_name ILIKE $${params.length} OR COALESCE(NULLIF(BTRIM(t.category_name), ''), fc.name, '') ILIKE $${params.length} OR a.name ILIKE $${params.length} OR u.name ILIKE $${params.length} OR COALESCE(d.title, '') ILIKE $${params.length} OR COALESCE(ro.ticket_number, '') ILIKE $${params.length})`,
      );
    }

    appendExcludedIdsCondition(conditions, params, "t.id", options?.excludedIds);
    return { whereSql: conditions.join(" AND "), params };
  }

  async transactions(
    tenantId: string,
    limit: number,
    offset: number,
    options?: {
      search?: string;
      type?: "income" | "expense";
      dealId?: string;
      repairOrderId?: string;
      from?: string;
      to?: string;
      sortBy?: string;
      sortDir?: SortDirection;
    },
  ): Promise<{ items: TransactionDTO[]; total: number }> {
    const { whereSql, params } = this.buildTransactionsWhereClause(tenantId, options);

    const countSql = `SELECT COUNT(*)::text AS total
                      FROM transactions t
                      JOIN cash_accounts a ON a.id = t.cash_account_id AND a.tenant_id = t.tenant_id
                      LEFT JOIN finance_categories fc ON fc.id = t.category_id AND fc.tenant_id = t.tenant_id
                      LEFT JOIN users u ON u.id = t.created_by AND u.tenant_id = t.tenant_id
                      LEFT JOIN deals d ON d.id = t.deal_id AND d.tenant_id = t.tenant_id AND d.deleted_at IS NULL
                      LEFT JOIN repair_orders ro ON ro.id = t.repair_order_id AND ro.tenant_id = t.tenant_id AND ro.deleted_at IS NULL
                      WHERE ${whereSql}`;
    const total = await queryOne<{ total: string }>(countSql, params);

    const orderBy = buildSortOrderBy({
      sortBy: options?.sortBy,
      sortDir: options?.sortDir,
      columns: {
        date: "t.occurred_at",
        occurred_at: "t.occurred_at",
        type: "t.direction",
        direction: "t.direction",
        category: { expr: "LOWER(COALESCE(NULLIF(BTRIM(t.category_name), ''), NULLIF(BTRIM(fc.name), '')))", nullable: true },
        description: { expr: nullableTextExpr("t.description"), nullable: true },
        amount: "t.amount",
        account: { expr: nullableTextExpr("a.name"), nullable: true },
        account_name: { expr: nullableTextExpr("a.name"), nullable: true },
        counterparty: { expr: nullableTextExpr("t.counterparty_name"), nullable: true },
        author: { expr: "LOWER(NULLIF(BTRIM(COALESCE(u.name, u.email, '')), ''))", nullable: true },
      },
      defaultOrderBy: "t.occurred_at DESC",
      tieBreaker: "t.id DESC",
    });

    const selectParams: SqlParam[] = [...params, limit, offset];
    const rowsSql = `SELECT t.id, t.direction, t.amount, t.currency, t.category_id,
                            COALESCE(NULLIF(BTRIM(t.category_name), ''), fc.name, '') AS category_name,
                            t.description,
                            COALESCE(t.counterparty_name, '') AS counterparty_name,
                            COALESCE(t.counterparty_inn, '') AS counterparty_inn,
                            t.cash_account_id, a.name AS account_name,
                            t.deal_id,
                            d.title AS deal_title,
                            t.repair_order_id,
                            ro.ticket_number AS repair_ticket_number,
                            t.invoice_id, t.supplier_order_id,
                            COALESCE(t.is_capitalized_cost, false) AS is_capitalized_cost,
                            t.occurred_at,
                            t.created_by AS created_by_id,
                            COALESCE(u.name, u.email, '') AS created_by_name
                     FROM transactions t
                     JOIN cash_accounts a ON a.id = t.cash_account_id AND a.tenant_id = t.tenant_id
                     LEFT JOIN finance_categories fc ON fc.id = t.category_id AND fc.tenant_id = t.tenant_id
                     LEFT JOIN users u ON u.id = t.created_by AND u.tenant_id = t.tenant_id
                     LEFT JOIN deals d ON d.id = t.deal_id AND d.tenant_id = t.tenant_id AND d.deleted_at IS NULL
                     LEFT JOIN repair_orders ro ON ro.id = t.repair_order_id AND ro.tenant_id = t.tenant_id AND ro.deleted_at IS NULL
                     WHERE ${whereSql}
                     ORDER BY ${orderBy}
                     LIMIT $${selectParams.length - 1} OFFSET $${selectParams.length}`;

    const rows = await query<TxRow>(rowsSql, selectParams);
    return { items: rows.map(this.toTx), total: Number(total?.total ?? 0) };
  }

  private toTx(row: TxRow): TransactionDTO {
    return {
      id: row.id,
      type: row.direction,
      amount: Number(row.amount),
      currency: row.currency,
      categoryId: row.category_id,
      categoryName: row.category_name,
      description: row.description,
      accountId: row.cash_account_id,
      accountName: row.account_name,
      dealId: row.deal_id,
      dealTitle: row.deal_title ?? null,
      repairOrderId: row.repair_order_id,
      repairTicketNumber: row.repair_ticket_number ?? null,
      invoiceId: row.invoice_id,
      supplierOrderId: row.supplier_order_id ?? null,
      isCapitalizedCost: Boolean(row.is_capitalized_cost),
      counterpartyName: row.counterparty_name || "",
      counterpartyInn: row.counterparty_inn || "",
      occurredAt: iso(row.occurred_at),
      createdById: row.created_by_id || null,
      createdByName: row.created_by_name || null,
    };
  }

  private async syncRepairOrderPaymentStatusInTx(
    tx: TransactionClient,
    tenantId: string,
    orderId: string,
  ): Promise<void> {
    // 1. Проверяем, есть ли активные оплаченные счета (status = 'paid')
    const paidInvoice = await tx.queryOne<{ id: string }>(
      `SELECT i.id
       FROM invoices i
       LEFT JOIN invoice_repair_orders iro ON iro.invoice_id = i.id AND iro.tenant_id = i.tenant_id
       WHERE i.tenant_id = $1
         AND i.deleted_at IS NULL
         AND i.status = 'paid'
         AND (i.repair_order_id = $2 OR iro.repair_order_id = $2)
       LIMIT 1`,
      [tenantId, orderId],
    );

    if (paidInvoice) {
      const updatedOrder = await tx.queryOne<{ deal_id: string | null }>(
        `UPDATE repair_orders SET payment_status = 'paid', updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
         RETURNING deal_id`,
        [tenantId, orderId],
      );
      if (updatedOrder?.deal_id) {
        void dealsService.syncDealCompletionFromRepairs(tenantId, updatedOrder.deal_id);
      }
      return;
    }

    // 2. Проверяем прямые активные транзакции оплаты наряда
    const directPaid = await tx.queryOne<{ total_paid: string }>(
      `SELECT COALESCE(SUM(amount), 0)::text AS total_paid
       FROM transactions
       WHERE tenant_id = $1 AND repair_order_id = $2 AND direction = 'income' AND deleted_at IS NULL`,
      [tenantId, orderId],
    );
    const orderCost = await tx.queryOne<{ cost: string }>(
      `SELECT COALESCE(final_cost, estimated_cost, 0)::text AS cost
       FROM repair_orders
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [tenantId, orderId],
    );
    if (
      orderCost &&
      Number(directPaid?.total_paid ?? 0) >= Number(orderCost.cost) &&
      Number(orderCost.cost) > 0
    ) {
      const updatedOrder = await tx.queryOne<{ deal_id: string | null }>(
        `UPDATE repair_orders SET payment_status = 'paid', updated_at = now()
         WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
         RETURNING deal_id`,
        [tenantId, orderId],
      );
      if (updatedOrder?.deal_id) {
        void dealsService.syncDealCompletionFromRepairs(tenantId, updatedOrder.deal_id);
      }
      return;
    }

    // 3. Проверяем, есть ли активные выставленные счета (sent / overdue / draft)
    const activeInvoice = await tx.queryOne<{ id: string }>(
      `SELECT i.id
       FROM invoices i
       LEFT JOIN invoice_repair_orders iro ON iro.invoice_id = i.id AND iro.tenant_id = i.tenant_id
       WHERE i.tenant_id = $1
         AND i.deleted_at IS NULL
         AND i.status IN ('sent', 'overdue', 'draft')
         AND (i.repair_order_id = $2 OR iro.repair_order_id = $2)
       LIMIT 1`,
      [tenantId, orderId],
    );

    const targetStatus = activeInvoice ? 'invoiced' : 'unpaid';
    await tx.query(
      `UPDATE repair_orders SET payment_status = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
      [tenantId, orderId, targetStatus],
    );
  }

  private async resolveTransactionIdsInTx(
    tx: TransactionClient,
    tenantId: string,
    idsOrPayload: string[] | BulkActionPayload,
  ): Promise<string[]> {
    if (Array.isArray(idsOrPayload)) {
      return Array.from(new Set(idsOrPayload.filter(Boolean)));
    }
    return resolveBulkTargetIds({
      executor: tx,
      payload: idsOrPayload,
      buildFilteredQuery: (excludedIds) => {
        const filters = idsOrPayload.filters ?? {};
        const validType =
          filters.type === "income" || filters.type === "expense" ? filters.type : undefined;
        const { whereSql, params } = this.buildTransactionsWhereClause(tenantId, {
          search: typeof filters.search === "string" ? filters.search : undefined,
          type: validType,
          excludedIds,
        });
        return {
          sql: `SELECT t.id
                FROM transactions t
                JOIN cash_accounts a ON a.id = t.cash_account_id AND a.tenant_id = t.tenant_id
                LEFT JOIN finance_categories fc ON fc.id = t.category_id AND fc.tenant_id = t.tenant_id
                LEFT JOIN users u ON u.id = t.created_by AND u.tenant_id = t.tenant_id
                LEFT JOIN deals d ON d.id = t.deal_id AND d.tenant_id = t.tenant_id AND d.deleted_at IS NULL
                LEFT JOIN repair_orders ro ON ro.id = t.repair_order_id AND ro.tenant_id = t.tenant_id AND ro.deleted_at IS NULL
                WHERE ${whereSql}
                ORDER BY t.id DESC`,
          params,
        };
      },
    });
  }

  async bulkDeleteTransactions(
    tenantId: string,
    idsOrPayload: string[] | BulkActionPayload,
  ): Promise<{ count: number }> {
    return withTenant(tenantId, async (tx) => {
      const ids = await this.resolveTransactionIdsInTx(tx, tenantId, idsOrPayload);
      if (ids.length === 0) return { count: 0 };
      const deleted = await tx.query<{
        id: string;
        cash_account_id: string;
        direction: "income" | "expense";
        amount: string;
        invoice_id: string | null;
        repair_order_id: string | null;
        supplier_order_id: string | null;
      }>(
        `UPDATE transactions
         SET deleted_at = now()
         WHERE tenant_id = $1 AND id = ANY($2) AND deleted_at IS NULL
         RETURNING id, cash_account_id, direction, amount, invoice_id, repair_order_id, supplier_order_id`,
        [tenantId, ids],
      );

      const affectedAccountIds = Array.from(new Set(deleted.map((r) => r.cash_account_id)));
      for (const accId of affectedAccountIds) {
        await this.recalculateAccountBalanceInTx(tx, tenantId, accId);
      }

      // Собираем затронутые счета и наряд-заказы
      const affectedInvoiceIds = Array.from(
        new Set(deleted.map((r) => r.invoice_id).filter((id): id is string => Boolean(id))),
      );
      const affectedOrderIds = new Set<string>(
        deleted.map((r) => r.repair_order_id).filter((id): id is string => Boolean(id)),
      );

      for (const invId of affectedInvoiceIds) {
        const inv = await tx.queryOne<{
          id: string;
          total: string;
          status: string;
          due_date: Date | string;
          repair_order_id: string | null;
        }>(
          `SELECT id, total, status, due_date, repair_order_id
           FROM invoices
           WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [tenantId, invId],
        );
        if (!inv) continue;

        if (inv.repair_order_id) {
          affectedOrderIds.add(inv.repair_order_id);
        }
        const linkedOrders = await tx.query<{ repair_order_id: string }>(
          `SELECT repair_order_id FROM invoice_repair_orders WHERE tenant_id = $1 AND invoice_id = $2`,
          [tenantId, invId],
        );
        for (const lo of linkedOrders) {
          affectedOrderIds.add(lo.repair_order_id);
        }

        // Проверяем оставшиеся активные оплаченные операции по этому счёту
        const paidActive = await tx.queryOne<{ total_paid: string }>(
          `SELECT COALESCE(SUM(amount), 0)::text AS total_paid
           FROM transactions
           WHERE tenant_id = $1 AND invoice_id = $2 AND direction = 'income' AND deleted_at IS NULL`,
          [tenantId, invId],
        );

        const totalPaid = Number(paidActive?.total_paid ?? 0);
        if (totalPaid < Number(inv.total)) {
          const isOverdue = inv.due_date ? new Date(inv.due_date).getTime() < Date.now() : false;
          const revertedStatus = isOverdue ? 'overdue' : 'sent';
          await tx.query(
            `UPDATE invoices
             SET status = $3, paid_at = NULL, paid_account_id = NULL, updated_at = now()
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, invId, revertedStatus],
          );
        }
      }

      // Синхронизируем статус оплаты каждого затронутого наряд-заказа
      for (const orderId of Array.from(affectedOrderIds)) {
        await this.syncRepairOrderPaymentStatusInTx(tx, tenantId, orderId);
      }

      // Синхронизируем связанные заказы поставщикам: при удалении расходной проводки
      // снимаем оплату и возвращаем статус из 'paid' обратно в 'pending_payment'
      const deletedTxIds = deleted.map((r) => r.id);
      const affectedSupplierOrderIds = Array.from(
        new Set(deleted.map((r) => r.supplier_order_id).filter((sid): sid is string => Boolean(sid))),
      );
      if (deletedTxIds.length > 0 || affectedSupplierOrderIds.length > 0) {
        await tx.query(
          `UPDATE supplier_orders
           SET status = CASE WHEN status = 'paid' THEN 'pending_payment' ELSE status END,
               paid_at = NULL,
               finance_transaction_id = NULL,
               updated_at = now()
           WHERE tenant_id = $1
             AND (
               finance_transaction_id = ANY($2::uuid[])
               OR id = ANY($3::uuid[])
             )`,
          [tenantId, deletedTxIds, affectedSupplierOrderIds],
        );
      }

      return { count: deleted.length };
    });
  }

  async bulkDuplicateTransactions(
    tenantId: string,
    idsOrPayload: string[] | BulkActionPayload,
    userId?: string,
  ): Promise<TransactionDTO[]> {
    return withTenant(tenantId, async (tx) => {
      const ids = await this.resolveTransactionIdsInTx(tx, tenantId, idsOrPayload);
      if (ids.length === 0) return [];
      const sources = await tx.query<TxRow>(
        `SELECT t.id, t.direction, t.amount, t.currency, t.category_id,
                COALESCE(NULLIF(BTRIM(t.category_name), ''), fc.name, '') AS category_name,
                t.description,
                COALESCE(t.counterparty_name, '') AS counterparty_name,
                COALESCE(t.counterparty_inn, '') AS counterparty_inn,
                t.cash_account_id, a.name AS account_name,
                t.deal_id, t.repair_order_id, t.invoice_id, t.occurred_at,
                t.created_by AS created_by_id
         FROM transactions t
         JOIN cash_accounts a ON a.id = t.cash_account_id AND a.tenant_id = t.tenant_id
         LEFT JOIN finance_categories fc ON fc.id = t.category_id AND fc.tenant_id = t.tenant_id
         WHERE t.tenant_id = $1 AND t.id = ANY($2) AND t.deleted_at IS NULL`,
        [tenantId, ids],
      );

      const resolvedAuthorId = safeUuid(userId);
      const results: TransactionDTO[] = [];
      for (const src of sources) {
        const authorId = resolvedAuthorId ?? safeUuid(src.created_by_id);
        const row = await tx.queryOneOrThrow<TxRow>(
          `INSERT INTO transactions
             (tenant_id, cash_account_id, category_id, category_name, amount, currency, direction,
              description, counterparty_name, counterparty_inn, deal_id, repair_order_id, invoice_id, occurred_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now(), $14)
           RETURNING id, direction, amount, currency, category_id, category_name, description,
                     counterparty_name, counterparty_inn, cash_account_id,
                     (SELECT name FROM cash_accounts WHERE id = $2) AS account_name,
                     deal_id, repair_order_id, invoice_id, supplier_order_id, occurred_at,
                     created_by AS created_by_id,
                     (SELECT COALESCE(name, email, '') FROM users WHERE id = created_by AND tenant_id = $1) AS created_by_name`,
          [
            tenantId,
            src.cash_account_id,
            src.category_id,
            src.category_name,
            src.amount,
            src.currency,
            src.direction,
            src.description,
            src.counterparty_name,
            src.counterparty_inn,
            src.deal_id,
            src.repair_order_id,
            src.invoice_id,
            authorId,
          ],
        );

        await this.recalculateAccountBalanceInTx(tx, tenantId, src.cash_account_id);

        results.push(this.toTx(row));
      }

      return results;
    });
  }

  async counterparties(tenantId: string, search?: string, limit = 20): Promise<{
    contacts: Array<{ id: string; name: string; phone: string; email: string }>;
    companies: Array<{ id: string; name: string; inn: string; phone: string }>;
  }> {
    const q = search?.trim() ? `%${search.trim()}%` : null;

    const contactsQuery = q
      ? `SELECT id, first_name, last_name, middle_name, phone, email
         FROM contacts
         WHERE tenant_id = $1 AND deleted_at IS NULL
           AND (first_name ILIKE $2 OR last_name ILIKE $2 OR phone ILIKE $2 OR email ILIKE $2)
         ORDER BY last_name, first_name
         LIMIT $3`
      : `SELECT id, first_name, last_name, middle_name, phone, email
         FROM contacts
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY updated_at DESC
         LIMIT $2`;

    const contactsParams = q ? [tenantId, q, limit] : [tenantId, limit];
    const contactsRows = await query<{
      id: string;
      first_name: string;
      last_name: string;
      middle_name: string;
      phone: string;
      email: string;
    }>(contactsQuery, contactsParams);

    const companiesQuery = q
      ? `SELECT id, name, inn, phone
         FROM companies
         WHERE tenant_id = $1 AND deleted_at IS NULL
           AND (name ILIKE $2 OR inn ILIKE $2 OR phone ILIKE $2)
         ORDER BY name
         LIMIT $3`
      : `SELECT id, name, inn, phone
         FROM companies
         WHERE tenant_id = $1 AND deleted_at IS NULL
         ORDER BY updated_at DESC
         LIMIT $2`;

    const companiesParams = q ? [tenantId, q, limit] : [tenantId, limit];
    const companiesRows = await query<{
      id: string;
      name: string;
      inn: string;
      phone: string;
    }>(companiesQuery, companiesParams);

    return {
      contacts: contactsRows.map((c) => ({
        id: c.id,
        name: [c.last_name, c.first_name, c.middle_name].filter(Boolean).join(" ").trim() || "Без имени",
        phone: c.phone || "",
        email: c.email || "",
      })),
      companies: companiesRows.map((co) => ({
        id: co.id,
        name: co.name || "Без названия",
        inn: co.inn || "",
        phone: co.phone || "",
      })),
    };
  }
  private async account(tx: TransactionClient, tenantId: string, id: string): Promise<AccountRow> {
    const row = await tx.queryOne<AccountRow>(
      `SELECT id, name, COALESCE(account_type, 'cash') AS account_type, currency, balance, is_default
       FROM cash_accounts
       WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [tenantId, id],
    );
    if (!row) throw new NotFoundError("Cash account not found");
    return row;
  }

  private async resolveEntityLinksInTx(
    tx: TransactionClient,
    tenantId: string,
    rawDealId: string | undefined | null,
    rawRepairOrderId: string | undefined | null,
  ): Promise<{ dealId: string | null; repairOrderId: string | null }> {
    let dealId = safeUuid(rawDealId);
    let repairOrderId = safeUuid(rawRepairOrderId);

    if (repairOrderId) {
      const repair = await tx.queryOne<{ id: string; deal_id: string | null }>(
        `SELECT id, deal_id FROM repair_orders WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, repairOrderId],
      );
      if (!repair) {
        repairOrderId = null;
      } else if (!dealId && repair.deal_id) {
        dealId = repair.deal_id;
      }
    }

    if (dealId) {
      const deal = await tx.queryOne<{ id: string }>(
        `SELECT id FROM deals WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, dealId],
      );
      if (!deal) {
        dealId = null;
      }
    }

    return { dealId, repairOrderId };
  }

  async createTransaction(tenantId: string, p: CreateTransactionPayload, userId?: string): Promise<TransactionDTO> {
    return withTenant(tenantId, async (tx) => {
      const a = await this.account(tx, tenantId, p.account_id);
      if (a.currency !== p.currency) throw new ValidationError("Account currency differs from transaction currency");
      const { dealId, repairOrderId } = await this.resolveEntityLinksInTx(
        tx,
        tenantId,
        p.deal_id,
        p.repair_order_id,
      );
      // Разрешено списание в минус (овердрафт / отрицательный остаток кассы) согласно бизнес-требованию
      const row = await tx.queryOneOrThrow<TxRow>(
        `INSERT INTO transactions
           (tenant_id, cash_account_id, category_id, category_name, amount, currency, direction,
            description, counterparty_name, counterparty_inn, deal_id, repair_order_id, invoice_id, occurred_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, COALESCE($14::timestamptz, now()), $15)
         RETURNING id, direction, amount, currency, category_id, category_name, description,
                   COALESCE(counterparty_name, '') AS counterparty_name,
                   COALESCE(counterparty_inn, '') AS counterparty_inn,
                   cash_account_id, (SELECT name FROM cash_accounts WHERE id = $2) AS account_name,
                   deal_id,
                   (SELECT title FROM deals WHERE id = deal_id AND tenant_id = $1 AND deleted_at IS NULL) AS deal_title,
                   repair_order_id,
                   (SELECT ticket_number FROM repair_orders WHERE id = repair_order_id AND tenant_id = $1 AND deleted_at IS NULL) AS repair_ticket_number,
                   invoice_id, occurred_at,
                   created_by AS created_by_id,
                   (SELECT COALESCE(name, email, '') FROM users WHERE id = $15 AND tenant_id = $1) AS created_by_name`,
        [
          tenantId,
          p.account_id,
          safeUuid(p.category_id),
          p.category_name,
          p.amount,
          p.currency,
          p.type,
          p.description ?? "",
          p.counterparty_name ?? "",
          p.counterparty_inn ?? "",
          dealId,
          repairOrderId,
          safeUuid(p.invoice_id),
          safeDate(p.occurred_at),
          blank(userId),
        ],
      );
      await this.recalculateAccountBalanceInTx(tx, tenantId, p.account_id);
      return this.toTx(row);
    });
  }

  async updateTransaction(
    tenantId: string,
    id: string,
    p: UpdateTransactionPayload,
    userId?: string,
  ): Promise<TransactionDTO> {
    return withTenant(tenantId, async (tx) => {
      const current = await tx.queryOne<TxRow>(
        `SELECT t.id, t.direction, t.amount, t.currency, t.category_id, t.category_name, t.description,
                COALESCE(t.counterparty_name, '') AS counterparty_name,
                COALESCE(t.counterparty_inn, '') AS counterparty_inn,
                t.cash_account_id, a.name AS account_name,
                t.deal_id, t.repair_order_id, t.invoice_id, t.supplier_order_id, t.occurred_at,
                t.created_by AS created_by_id
         FROM transactions t
         JOIN cash_accounts a ON a.id = t.cash_account_id AND a.tenant_id = t.tenant_id
         WHERE t.tenant_id = $1 AND t.id = $2 AND t.deleted_at IS NULL
         FOR UPDATE`,
        [tenantId, id],
      );
      if (!current) throw new NotFoundError("Transaction not found");

      const newAccountId = p.account_id ?? current.cash_account_id;

      if (newAccountId !== current.cash_account_id) {
        const targetAcc = await this.account(tx, tenantId, newAccountId);
        if (targetAcc.currency !== (p.currency ?? current.currency)) {
          throw new ValidationError("Account currency differs from transaction currency");
        }
      }

      const resolvedCategoryId = p.category_id !== undefined ? safeUuid(p.category_id) : undefined;
      let resolvedCategoryName = p.category_name;
      if (resolvedCategoryId && (!resolvedCategoryName || !resolvedCategoryName.trim())) {
        const catRow = await tx.queryOne<{ name: string }>(
          `SELECT name FROM finance_categories WHERE tenant_id = $1 AND id = $2`,
          [tenantId, resolvedCategoryId],
        );
        if (catRow?.name) {
          resolvedCategoryName = catRow.name;
        }
      }

      // Не затираем существующий category_id пустой строкой из формы, если пользователь не менял категорию
      const shouldUpdateCategoryId =
        p.category_id !== undefined && (p.category_id === null || resolvedCategoryId !== null);

      const shouldUpdateLinks = p.deal_id !== undefined || p.repair_order_id !== undefined;
      let resolvedDealId = current.deal_id;
      let resolvedRepairOrderId = current.repair_order_id;
      if (shouldUpdateLinks) {
        const nextLinks = await this.resolveEntityLinksInTx(
          tx,
          tenantId,
          p.deal_id !== undefined ? p.deal_id : current.deal_id,
          p.repair_order_id !== undefined ? p.repair_order_id : current.repair_order_id,
        );
        resolvedDealId = nextLinks.dealId;
        resolvedRepairOrderId = nextLinks.repairOrderId;
      }

      const updated = await tx.queryOneOrThrow<TxRow>(
        `UPDATE transactions
         SET cash_account_id = COALESCE($3, cash_account_id),
             direction = COALESCE($4, direction),
             amount = COALESCE($5, amount),
             currency = COALESCE($6, currency),
             category_id = CASE WHEN $7::boolean THEN $8 ELSE category_id END,
             category_name = COALESCE($9, category_name),
             description = CASE WHEN $10::boolean THEN $11 ELSE description END,
             counterparty_name = CASE WHEN $12::boolean THEN $13 ELSE counterparty_name END,
             counterparty_inn = CASE WHEN $14::boolean THEN $15 ELSE counterparty_inn END,
             deal_id = CASE WHEN $16::boolean THEN $17 ELSE deal_id END,
             repair_order_id = CASE WHEN $18::boolean THEN $19 ELSE repair_order_id END,
             invoice_id = CASE WHEN $20::boolean THEN $21 ELSE invoice_id END,
             occurred_at = COALESCE($22::timestamptz, occurred_at),
             created_by = COALESCE(created_by, $23)
         WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
         RETURNING id, direction, amount, currency, category_id,
                   COALESCE(
                     NULLIF(BTRIM(category_name), ''),
                     (SELECT name FROM finance_categories WHERE id = category_id AND tenant_id = $1),
                     ''
                   ) AS category_name,
                   description,
                   COALESCE(counterparty_name, '') AS counterparty_name,
                   COALESCE(counterparty_inn, '') AS counterparty_inn,
                   cash_account_id, (SELECT name FROM cash_accounts WHERE id = cash_account_id) AS account_name,
                   deal_id,
                   (SELECT title FROM deals WHERE id = deal_id AND tenant_id = $1 AND deleted_at IS NULL) AS deal_title,
                   repair_order_id,
                   (SELECT ticket_number FROM repair_orders WHERE id = repair_order_id AND tenant_id = $1 AND deleted_at IS NULL) AS repair_ticket_number,
                   invoice_id, supplier_order_id, occurred_at,
                   created_by AS created_by_id,
                   (SELECT COALESCE(name, email, '') FROM users WHERE id = created_by AND tenant_id = $1) AS created_by_name`,
        [
          tenantId,
          id,
          p.account_id ?? null,
          p.type ?? null,
          p.amount !== undefined ? p.amount : null,
          p.currency ?? null,
          shouldUpdateCategoryId,
          resolvedCategoryId ?? null,
          resolvedCategoryName ?? null,
          p.description !== undefined,
          p.description ?? "",
          p.counterparty_name !== undefined,
          p.counterparty_name ?? "",
          p.counterparty_inn !== undefined,
          p.counterparty_inn ?? "",
          shouldUpdateLinks,
          resolvedDealId,
          shouldUpdateLinks,
          resolvedRepairOrderId,
          p.invoice_id !== undefined,
          safeUuid(p.invoice_id),
          safeDate(p.occurred_at),
          safeUuid(userId),
        ],
      );

      await this.recalculateAccountBalanceInTx(tx, tenantId, current.cash_account_id);
      if (newAccountId !== current.cash_account_id) {
        await this.recalculateAccountBalanceInTx(tx, tenantId, newAccountId);
      }

      return this.toTx(updated);
    });
  }

  async transfer(
    tenantId: string,
    p: TransferPayload,
    userId?: string,
  ): Promise<{ from: AccountDTO; to: AccountDTO }> {
    return withTenant(tenantId, async (tx) => {
      const from = await this.account(tx, tenantId, p.from_account_id);
      const to = await this.account(tx, tenantId, p.to_account_id);
      if (from.currency !== to.currency) throw new ValidationError("Cross-currency transfers are not supported");
      // Разрешено списание в минус при переводах
      const occurred = safeDate(p.occurred_at) ?? new Date().toISOString();
      const authorId = safeUuid(userId);
      for (const [accountId, direction, description] of [
        [from.id, "expense", `Transfer to ${to.name}`],
        [to.id, "income", `Transfer from ${from.name}`],
      ] as const) {
        await tx.query(
          `INSERT INTO transactions (tenant_id, cash_account_id, category_id, category_name, amount, currency, direction, description, occurred_at, created_by)
           VALUES ($1, $2, NULL, 'Internal transfer', $3, $4, $5, $6, $7, $8)`,
          [tenantId, accountId, p.amount, from.currency, direction, p.description || description, occurred, authorId],
        );
      }
      const fromBalance = await this.recalculateAccountBalanceInTx(tx, tenantId, from.id);
      const toBalance = await this.recalculateAccountBalanceInTx(tx, tenantId, to.id);
      return {
        from: {
          id: from.id,
          name: from.name,
          accountType: (from.account_type as AccountType) || "cash",
          currency: from.currency,
          balance: fromBalance,
          isDefault: from.is_default,
        },
        to: {
          id: to.id,
          name: to.name,
          accountType: (to.account_type as AccountType) || "cash",
          currency: to.currency,
          balance: toBalance,
          isDefault: to.is_default,
        },
      };
    });
  }
  async pnl(tenantId: string, from: string, to: string, tz = "Europe/Moscow"): Promise<PnlDTO> {
    const safeTz = /^[A-Za-z0-9_/+.-]+$/.test(tz) ? tz : "Europe/Moscow";
    return withTenant(tenantId, async (tx) => {
      // Исключаем технические движения между счетами и начальные остатки, чтобы не искажать ДДС/P&L.
      const operatingTxFilter = `(t.category_id IS NOT NULL OR COALESCE(t.category_name, '') NOT IN ('Internal transfer', 'Начальный остаток'))`;
      const rows = await tx.query<{
        direction: "income" | "expense";
        category_name: string;
        amount: string;
        is_capitalized_cost: boolean;
      }>(
        `SELECT t.direction,
                COALESCE(NULLIF(BTRIM(t.category_name), ''), fc.name, 'Без категории') AS category_name,
                COALESCE(t.is_capitalized_cost, false) AS is_capitalized_cost,
                SUM(t.amount)::text AS amount
         FROM transactions t
         LEFT JOIN finance_categories fc ON fc.id = t.category_id AND fc.tenant_id = t.tenant_id
         WHERE t.tenant_id = $1 AND t.deleted_at IS NULL AND t.occurred_at >= $2 AND t.occurred_at <= $3
           AND ${operatingTxFilter}
         GROUP BY t.direction, COALESCE(NULLIF(BTRIM(t.category_name), ''), fc.name, 'Без категории'), COALESCE(t.is_capitalized_cost, false)`,
        [tenantId, from, to],
      );
      const incomeRows = rows.filter((r) => r.direction === "income");
      // Капитализированные доп. расходы (Landed Cost) уже включены в себестоимость партий (FIFO COGS)
      // и не дублируются в операционных расходах P&L, но возвращаются отдельно справочно.
      const operatingExpenseRows = rows.filter((r) => r.direction === "expense" && !r.is_capitalized_cost);
      const capitalizedCosts = rows
        .filter((r) => r.direction === "expense" && r.is_capitalized_cost)
        .reduce((s, r) => s + Number(r.amount), 0);
      const income = incomeRows.reduce((s, r) => s + Number(r.amount), 0);
      const expenses = operatingExpenseRows.reduce((s, r) => s + Number(r.amount), 0);
      const map = (items: typeof rows, total: number) =>
        items.map((r) => ({
          categoryName: r.category_name,
          amount: Number(r.amount),
          percentage: total === 0 ? 0 : Math.round((Number(r.amount) / total) * 1000) / 10,
        }));

      // Партионная себестоимость списания (FIFO COGS) за период
      const cogsTotals = await tx.queryOne<{ parts_cogs: string; write_offs_count: string }>(
        `SELECT
           COALESCE(SUM(m.quantity * m.cost_price), 0)::numeric(14,2)::text AS parts_cogs,
           COUNT(*)::text AS write_offs_count
         FROM warehouse_movements m
         WHERE m.tenant_id = $1
           AND m.type = 'write_off'
           AND m.created_at >= $2
           AND m.created_at <= $3`,
        [tenantId, from, to],
      );

      // Выручка по запчастям (наряды СЦ) и прямым продажам товаров (сделки CRM) за период
      const repairPartsRevRow = await tx.queryOne<{ parts_revenue: string }>(
        `SELECT COALESCE(SUM(rp.quantity * rp.retail_price), 0)::numeric(14,2)::text AS parts_revenue
         FROM repair_parts rp
         JOIN repair_orders ro ON ro.id = rp.repair_order_id AND ro.tenant_id = rp.tenant_id
         WHERE rp.tenant_id = $1
           AND ro.deleted_at IS NULL
           AND (
             (rp.consumed_at IS NOT NULL AND rp.consumed_at >= $2 AND rp.consumed_at <= $3)
             OR (rp.consumed_at IS NULL AND ro.status = 'issued' AND ro.delivered_at >= $2 AND ro.delivered_at <= $3)
           )`,
        [tenantId, from, to],
      );

      const dealProductsRevRow = await tx.queryOne<{ deal_products_revenue: string }>(
        `SELECT COALESCE(SUM(di.total_amount), 0)::numeric(14,2)::text AS deal_products_revenue
         FROM deal_items di
         JOIN deals d ON d.id = di.deal_id AND d.tenant_id = di.tenant_id
         JOIN stages s ON s.id = d.stage_id
         WHERE di.tenant_id = $1
           AND di.item_type = 'product'
           AND d.deleted_at IS NULL
           AND (
             (di.consumed_at IS NOT NULL AND di.consumed_at >= $2 AND di.consumed_at <= $3)
             OR (di.consumed_at IS NULL AND s.is_won = true AND d.closed_at >= $2 AND d.closed_at <= $3)
           )`,
        [tenantId, from, to],
      );

      const worksRevRow = await tx.queryOne<{ works_revenue: string }>(
        `SELECT COALESCE(SUM(rw.cost), 0)::numeric(14,2)::text AS works_revenue
         FROM repair_works rw
         JOIN repair_orders ro ON ro.id = rw.repair_order_id AND ro.tenant_id = rw.tenant_id
         WHERE rw.tenant_id = $1
           AND ro.deleted_at IS NULL
           AND ro.status = 'issued'
           AND ro.delivered_at >= $2
           AND ro.delivered_at <= $3`,
        [tenantId, from, to],
      );

      const stockValRow = await tx.queryOne<{ stock_valuation: string }>(
        `SELECT COALESCE(SUM(b.remaining_quantity * b.purchase_price), 0)::numeric(14,2)::text AS stock_valuation
         FROM warehouse_batches b
         JOIN warehouse_items wi ON wi.id = b.item_id AND wi.tenant_id = b.tenant_id AND wi.deleted_at IS NULL
         WHERE b.tenant_id = $1 AND b.remaining_quantity > 0`,
        [tenantId],
      );

      const breakdownRows = await tx.query<{
        movement_id: string;
        item_name: string;
        batch_number: string | null;
        supplier_name: string | null;
        ticket_number: string | null;
        deal_id: string | null;
        deal_title: string | null;
        quantity: string;
        unit_cost: string;
        total_cost: string;
        occurred_at: Date | string;
      }>(
        `SELECT m.id AS movement_id,
                COALESCE(wi.name, m.description) AS item_name,
                b.batch_number,
                b.supplier_name,
                ro.ticket_number,
                m.deal_id,
                d.title AS deal_title,
                m.quantity::text AS quantity,
                m.cost_price::text AS unit_cost,
                (m.quantity * m.cost_price)::numeric(14,2)::text AS total_cost,
                m.created_at AS occurred_at
         FROM warehouse_movements m
         LEFT JOIN warehouse_items wi ON wi.id = m.item_id AND wi.tenant_id = m.tenant_id
         LEFT JOIN warehouse_batches b ON b.id = m.batch_id AND b.tenant_id = m.tenant_id
         LEFT JOIN repair_orders ro ON ro.id = m.repair_order_id AND ro.tenant_id = m.tenant_id
         LEFT JOIN deals d ON d.id = m.deal_id AND d.tenant_id = m.tenant_id
         WHERE m.tenant_id = $1
           AND m.type = 'write_off'
           AND m.created_at >= $2
           AND m.created_at <= $3
         ORDER BY m.created_at DESC
         LIMIT 50`,
        [tenantId, from, to],
      );

      const partsCogs = Math.round(Number(cogsTotals?.parts_cogs ?? 0) * 100) / 100;
      const repairPartsRevenue = Math.round(Number(repairPartsRevRow?.parts_revenue ?? 0) * 100) / 100;
      const dealProductsRevenue = Math.round(Number(dealProductsRevRow?.deal_products_revenue ?? 0) * 100) / 100;
      const partsRevenue = Math.round((repairPartsRevenue + dealProductsRevenue) * 100) / 100;
      const worksRevenue = Math.round(Number(worksRevRow?.works_revenue ?? 0) * 100) / 100;
      const partsGrossProfit = Math.round((partsRevenue - partsCogs) * 100) / 100;
      const partsMarkupPercent =
        partsCogs > 0 ? Math.round((partsGrossProfit / partsCogs) * 1000) / 10 : 0;
      const partsMarginPercent =
        partsRevenue > 0 ? Math.round((partsGrossProfit / partsRevenue) * 1000) / 10 : 0;
      const accrualGrossProfit = Math.round((partsRevenue + worksRevenue - partsCogs) * 100) / 100;
      const stockValuation = Math.round(Number(stockValRow?.stock_valuation ?? 0) * 100) / 100;

      const monthlyRows = await tx.query<{
        month_key: string;
        income: string;
        expenses: string;
        capitalized_costs: string;
        tx_count: string;
      }>(
        `SELECT
           to_char(date_trunc('month', t.occurred_at AT TIME ZONE $4), 'YYYY-MM') AS month_key,
           COALESCE(SUM(t.amount) FILTER (WHERE t.direction = 'income'), 0)::text AS income,
           COALESCE(SUM(t.amount) FILTER (WHERE t.direction = 'expense' AND COALESCE(t.is_capitalized_cost, false) = false), 0)::text AS expenses,
           COALESCE(SUM(t.amount) FILTER (WHERE t.direction = 'expense' AND COALESCE(t.is_capitalized_cost, false) = true), 0)::text AS capitalized_costs,
           COUNT(*)::text AS tx_count
         FROM transactions t
         WHERE t.tenant_id = $1
           AND t.deleted_at IS NULL
           AND t.occurred_at >= $2
           AND t.occurred_at <= $3
           AND ${operatingTxFilter}
         GROUP BY 1
         ORDER BY 1 ASC`,
        [tenantId, from, to, safeTz],
      );

      const RU_MONTHS = [
        "Январь",
        "Февраль",
        "Март",
        "Апрель",
        "Май",
        "Июнь",
        "Июль",
        "Август",
        "Сентябрь",
        "Октябрь",
        "Ноябрь",
        "Декабрь",
      ];

      const monthly = monthlyRows.map((mr) => {
        const [yearStr, monthStr] = mr.month_key.split("-");
        const mIdx = Number(monthStr) - 1;
        const label =
          mIdx >= 0 && mIdx < 12 ? `${RU_MONTHS[mIdx]} ${yearStr}` : mr.month_key;
        const mIncome = Math.round(Number(mr.income) * 100) / 100;
        const mExpenses = Math.round(Number(mr.expenses) * 100) / 100;
        const mNetProfit = Math.round((mIncome - mExpenses) * 100) / 100;
        const mCap = Math.round(Number(mr.capitalized_costs) * 100) / 100;
        const mMargin = mIncome > 0 ? Math.round((mNetProfit / mIncome) * 1000) / 10 : 0;
        return {
          month: mr.month_key,
          label,
          income: mIncome,
          expenses: mExpenses,
          netProfit: mNetProfit,
          capitalizedCosts: mCap,
          transactionsCount: parseInt(mr.tx_count, 10) || 0,
          marginPercent: mMargin,
        };
      });

      return {
        from,
        to,
        income,
        expenses,
        netProfit: income - expenses,
        capitalizedCosts: Math.round(capitalizedCosts * 100) / 100,
        incomeByCategory: map(incomeRows, income),
        expensesByCategory: map(operatingExpenseRows, expenses),
        monthly,
        cogs: {
          partsRevenue,
          repairPartsRevenue,
          dealProductsRevenue,
          worksRevenue,
          partsCogs,
          partsGrossProfit,
          partsMarkupPercent,
          partsMarginPercent,
          accrualGrossProfit,
          stockValuation,
          writeOffsCount: Number(cogsTotals?.write_offs_count ?? 0),
          breakdown: breakdownRows.map((b) => ({
            movementId: b.movement_id,
            itemName: b.item_name,
            batchNumber: b.batch_number ?? "",
            supplierName: b.supplier_name ?? "",
            ticketNumber: b.ticket_number ?? null,
            dealId: b.deal_id ?? null,
            dealTitle: b.deal_title ?? null,
            quantity: Number(b.quantity),
            unitCost: Number(b.unit_cost),
            totalCost: Number(b.total_cost),
            occurredAt: iso(b.occurred_at),
          })),
        },
      };
    });
  }
  async recordRepairOrderPayment(
    tenantId: string,
    repairOrderId: string,
    ticketNumber: string,
    customerName: string,
    worksAmount: number,
    partsAmount: number,
    accountId?: string,
    courierAmount = 0,
  ): Promise<void> {
    const total = worksAmount + partsAmount + courierAmount;
    if (total <= 0) return;
    let targetAccount = accountId;
    if (!targetAccount) {
      const defaultAcc = await queryOne<{ id: string }>(
        `SELECT id FROM cash_accounts WHERE tenant_id=$1 AND is_default=true LIMIT 1`,
        [tenantId],
      );
      if (defaultAcc) {
        targetAccount = defaultAcc.id;
      } else {
        const anyAcc = await queryOne<{ id: string }>(
          `SELECT id FROM cash_accounts WHERE tenant_id=$1 LIMIT 1`,
          [tenantId],
        );
        if (anyAcc) targetAccount = anyAcc.id;
      }
    }
    if (!targetAccount) return;

    const incomeCategories = await query<{ id: string; name: string }>(
      `SELECT id, name
       FROM finance_categories
       WHERE tenant_id = $1 AND type = 'income'
       ORDER BY created_at ASC`,
      [tenantId],
    );
    const worksCat = pickIncomeCategoryByRole(incomeCategories, "works");
    const partsCat = pickIncomeCategoryByRole(incomeCategories, "parts");
    const courierCat = pickIncomeCategoryByRole(incomeCategories, "courier") ?? worksCat;

    if (worksAmount > 0) {
      await this.createTransaction(tenantId, {
        account_id: targetAccount,
        type: "income",
        amount: worksAmount,
        currency: "RUB",
        category_id: worksCat?.id,
        category_name: worksCat?.name ?? "Оплата выполненных работ",
        description: `Оплата работ по наряду №${ticketNumber}`,
        counterparty_name: customerName,
        repair_order_id: repairOrderId,
      });
    }
    if (partsAmount > 0) {
      await this.createTransaction(tenantId, {
        account_id: targetAccount,
        type: "income",
        amount: partsAmount,
        currency: "RUB",
        category_id: partsCat?.id,
        category_name: partsCat?.name ?? "Оплата запчастей клиентом",
        description: `Оплата запчастей по наряду №${ticketNumber}`,
        counterparty_name: customerName,
        repair_order_id: repairOrderId,
      });
    }
    if (courierAmount > 0) {
      await this.createTransaction(tenantId, {
        account_id: targetAccount,
        type: "income",
        amount: courierAmount,
        currency: "RUB",
        category_id: courierCat?.id,
        category_name: courierCat?.name ?? "Курьерские услуги",
        description: `Оплата курьерских услуг по наряду №${ticketNumber}`,
        counterparty_name: customerName,
        repair_order_id: repairOrderId,
      });
    }
  }

  async batchPayment(
    tenantId: string,
    _user: string,
    payload: BatchPaymentPayload,
  ): Promise<{ success: boolean; totalPaid: number; count: number; transactionsCount: number }> {
    return withTenant(tenantId, async (tx) => {
      const account = await this.account(tx, tenantId, payload.cash_account_id);

      const incomeCategories = await tx.query<{ id: string; name: string }>(
        `SELECT id, name
         FROM finance_categories
         WHERE tenant_id = $1 AND type = 'income'
         ORDER BY created_at ASC`,
        [tenantId],
      );

      const resolveCategory = async (
        catId: string | undefined | null,
        fallbackName: string,
      ): Promise<{ id: string | null; name: string }> => {
        if (catId && catId.trim().length > 0) {
          const cached = incomeCategories.find((c) => c.id === catId);
          if (cached) return { id: cached.id, name: cached.name };
          const cat = await tx.queryOne<{ id: string; name: string }>(
            `SELECT id, name FROM finance_categories WHERE tenant_id = $1 AND id = $2`,
            [tenantId, catId],
          );
          if (cat) return { id: cat.id, name: cat.name };
        }
        return { id: null, name: fallbackName };
      };

      const defaultCat = await resolveCategory(payload.category_id, "Оплата по наряд-заказу");
      const autoWorksCat = pickIncomeCategoryByRole(incomeCategories, "works");
      const autoPartsCat = pickIncomeCategoryByRole(incomeCategories, "parts");
      const autoCourierCat = pickIncomeCategoryByRole(incomeCategories, "courier");

      const worksCat = payload.works_category_id
        ? await resolveCategory(payload.works_category_id, "Оплата выполненных работ")
        : autoWorksCat
          ? { id: autoWorksCat.id, name: autoWorksCat.name }
          : defaultCat;
      const partsCat = payload.parts_category_id
        ? await resolveCategory(payload.parts_category_id, "Продажа запчастей")
        : autoPartsCat
          ? { id: autoPartsCat.id, name: autoPartsCat.name }
          : defaultCat;
      const courierCat = payload.courier_category_id
        ? await resolveCategory(payload.courier_category_id, "Курьерские услуги")
        : autoCourierCat
          ? { id: autoCourierCat.id, name: autoCourierCat.name }
          : worksCat;

      const splitMode = payload.split_works_and_parts !== false;

      const orders = await tx.query<{
        id: string;
        ticket_number: string;
        deal_id: string | null;
        customer_name: string;
        customer_phone: string;
        estimated_cost: string | number;
        final_cost: string | number | null;
      }>(
        `SELECT ro.id, ro.ticket_number, ro.deal_id,
                ${liveContactFullNameSql("ct", "ro.customer_name")} AS customer_name,
                ro.customer_phone, ro.estimated_cost, ro.final_cost
         FROM repair_orders ro
         LEFT JOIN contacts ct ON ct.id = ro.customer_id AND ct.tenant_id = ro.tenant_id AND ct.deleted_at IS NULL
         WHERE ro.tenant_id = $1 AND ro.id = ANY($2) AND ro.deleted_at IS NULL`,
        [tenantId, payload.repair_order_ids],
      );

      if (orders.length === 0) {
        throw new ValidationError("No valid repair orders found for payment");
      }

      let totalPaid = 0;
      let transactionsCount = 0;
      const userNote = payload.description?.trim() ?? "";

      const insertIncomeTx = async (
        amount: number,
        cat: { id: string | null; name: string },
        desc: string,
        order: { id: string; deal_id: string | null; customer_name: string },
      ): Promise<void> => {
        if (amount <= 0) return;
        totalPaid += amount;
        transactionsCount += 1;
        await tx.query(
          `INSERT INTO transactions (tenant_id, cash_account_id, category_id, category_name, amount, currency, direction, description, counterparty_name, deal_id, repair_order_id, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, 'income', $7, $8, $9, $10, $11)`,
          [
            tenantId,
            account.id,
            cat.id,
            cat.name,
            amount,
            account.currency,
            desc,
            order.customer_name || "",
            order.deal_id,
            order.id,
            _user || null,
          ],
        );
      };

      const orderCalcs: {
        order: (typeof orders)[number];
        worksTotal: number;
        courierTotal: number;
        partsTotal: number;
        fallbackAmount: number;
      }[] = [];
      const zeroOrders: string[] = [];

      for (const order of orders) {
        const worksTotalRow = await tx.queryOne<{
          works_total: string;
          courier_total: string;
        }>(
          `SELECT
             COALESCE(SUM(cost) FILTER (WHERE NOT (${COURIER_DESCRIPTION_SQL_CONDITION})), 0)::text AS works_total,
             COALESCE(SUM(cost) FILTER (WHERE ${COURIER_DESCRIPTION_SQL_CONDITION}), 0)::text AS courier_total
           FROM repair_works
           WHERE tenant_id = $1 AND repair_order_id = $2`,
          [tenantId, order.id],
        );
        const partsTotalRow = await tx.queryOne<{ total: string }>(
          `SELECT COALESCE(SUM(retail_price * quantity), 0)::text AS total FROM repair_parts WHERE tenant_id = $1 AND repair_order_id = $2`,
          [tenantId, order.id],
        );

        const worksTotal = Math.round(Number(worksTotalRow?.works_total ?? 0) * 100) / 100;
        const courierTotal = Math.round(Number(worksTotalRow?.courier_total ?? 0) * 100) / 100;
        const partsTotal = Math.round(Number(partsTotalRow?.total ?? 0) * 100) / 100;
        const fallbackAmount =
          worksTotal + courierTotal + partsTotal > 0
            ? 0
            : Math.round(Number(order.final_cost ?? order.estimated_cost ?? 0) * 100) / 100;

        if (worksTotal + courierTotal + partsTotal + fallbackAmount <= 0) {
          zeroOrders.push(order.ticket_number);
        } else {
          orderCalcs.push({ order, worksTotal, courierTotal, partsTotal, fallbackAmount });
        }
      }

      if (zeroOrders.length > 0) {
        throw new ValidationError(
          `Нельзя принять оплату по актам без указанной стоимости (0 ₽): ${zeroOrders.join(", ")}`,
        );
      }

      for (const { order, worksTotal, courierTotal, partsTotal, fallbackAmount } of orderCalcs) {
        const alreadyPaidRow = await tx.queryOne<{ paid: string }>(
          `SELECT (
             COALESCE((
               SELECT SUM(t.amount)
               FROM transactions t
               WHERE t.tenant_id = $1 AND t.repair_order_id = $2 AND t.direction = 'income'
             ), 0) +
             COALESCE((
               SELECT SUM(
                 CASE
                   WHEN EXISTS (
                     SELECT 1 FROM invoice_item_allocations iia2
                     WHERE iia2.tenant_id = $1 AND iia2.invoice_id = i.id AND iia2.repair_order_id = $2
                   ) THEN (
                     SELECT COALESCE(SUM(iia2.billed_amount), 0)
                     FROM invoice_item_allocations iia2
                     WHERE iia2.tenant_id = $1 AND iia2.invoice_id = i.id AND iia2.repair_order_id = $2
                   )
                   ELSE i.total
                 END
               )
               FROM invoices i
               WHERE i.tenant_id = $1
                 AND i.deleted_at IS NULL
                 AND i.status = 'paid'
                 AND COALESCE(i.document_type, 'invoice') <> 'proposal'
                 AND (
                   i.repair_order_id = $2
                   OR EXISTS (
                     SELECT 1 FROM invoice_item_allocations iia
                     WHERE iia.tenant_id = $1 AND iia.invoice_id = i.id AND iia.repair_order_id = $2
                   )
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM transactions t2
                   WHERE t2.tenant_id = $1 AND t2.invoice_id = i.id AND t2.direction = 'income' AND t2.repair_order_id = $2
                 )
             ), 0)
           )::text AS paid`,
          [tenantId, order.id],
        );
        const alreadyPaid = Math.round(Number(alreadyPaidRow?.paid ?? 0) * 100) / 100;
        const fullOrderTotal =
          Math.round((worksTotal + courierTotal + partsTotal + fallbackAmount) * 100) / 100;
        const remainingToCharge = Math.max(0, Math.round((fullOrderTotal - alreadyPaid) * 100) / 100);

        if (remainingToCharge > 0.01) {
          if (worksTotal + courierTotal + partsTotal > 0) {
            const { effWorks, effParts, effCourier } = splitRepairPaymentAmounts({
              worksTotal,
              partsTotal,
              courierTotal,
              remainingToCharge,
            });

            const activeBuckets = [
              {
                key: "works" as const,
                amount: effWorks,
                cat: worksCat,
                label: "работы",
                defaultDesc: `Оплата работ по акту ${order.ticket_number}`,
              },
              {
                key: "parts" as const,
                amount: effParts,
                cat: partsCat,
                label: "запчасти",
                defaultDesc: `Оплата запчастей по акту ${order.ticket_number}`,
              },
              {
                key: "courier" as const,
                amount: effCourier,
                cat: courierCat,
                label: "курьерские услуги",
                defaultDesc: `Оплата курьерских услуг по акту ${order.ticket_number}`,
              },
            ].filter((b) => b.amount > 0);

            if (splitMode) {
              if (activeBuckets.length >= 2) {
                for (const bucket of activeBuckets) {
                  const desc = userNote
                    ? `${userNote} — ${bucket.label} (${order.ticket_number})`
                    : bucket.defaultDesc;
                  await insertIncomeTx(bucket.amount, bucket.cat, desc, order);
                }
              } else {
                const onlyBucket = activeBuckets[0];
                if (onlyBucket) {
                  const desc =
                    userNote ||
                    (onlyBucket.key === "courier"
                      ? onlyBucket.defaultDesc
                      : `Оплата по акту ${order.ticket_number}`);
                  await insertIncomeTx(remainingToCharge, onlyBucket.cat, desc, order);
                }
              }
            } else {
              const desc = userNote || `Оплата по акту ${order.ticket_number}`;
              await insertIncomeTx(remainingToCharge, defaultCat, desc, order);
            }
          } else if (fallbackAmount > 0) {
            const desc = userNote || `Оплата по акту ${order.ticket_number}`;
            await insertIncomeTx(remainingToCharge, splitMode ? worksCat : defaultCat, desc, order);
          }
        }

        await tx.query(
          `UPDATE repair_orders SET payment_status = 'paid', updated_at = now() WHERE tenant_id = $1 AND id = $2`,
          [tenantId, order.id],
        );
      }

      if (totalPaid > 0) {
        await this.recalculateAccountBalanceInTx(tx, tenantId, account.id);
      }

      const uniqueDealIds = Array.from(new Set(orders.map((o) => o.deal_id).filter((d): d is string => Boolean(d))));
      for (const dealId of uniqueDealIds) {
        void dealsService.syncDealCompletionFromRepairs(tenantId, dealId, _user);
      }

      return {
        success: true,
        totalPaid: Math.round(totalPaid * 100) / 100,
        count: orders.length,
        transactionsCount,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Categories CRUD
  // ---------------------------------------------------------------------------

  async categories(tenantId: string, type?: "income" | "expense"): Promise<FinanceCategoryDTO[]> {
    return withTenant(tenantId, async (tx) => {
      interface CatRow {
        id: string;
        name: string;
        type: "income" | "expense";
        parent_id: string | null;
        created_at: Date | string;
      }
      const rows = await tx.query<CatRow>(
        `SELECT id, name, type, parent_id, created_at
         FROM finance_categories
         WHERE tenant_id = $1 AND ($2::text IS NULL OR type = $2)
         ORDER BY name ASC`,
        [tenantId, type ?? null],
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        type: r.type,
        parentId: r.parent_id,
        createdAt: iso(r.created_at),
      }));
    });
  }

  async createCategory(tenantId: string, p: CreateCategoryPayload): Promise<FinanceCategoryDTO> {
    return withTenant(tenantId, async (tx) => {
      interface CatRow {
        id: string;
        name: string;
        type: "income" | "expense";
        parent_id: string | null;
        created_at: Date | string;
      }
      const parentId = p.parent_id && p.parent_id.trim().length > 0 ? p.parent_id : null;
      const row = await tx.queryOne<CatRow>(
        `INSERT INTO finance_categories (tenant_id, name, type, parent_id)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, type, parent_id, created_at`,
        [tenantId, p.name.trim(), p.type, parentId],
      );
      if (!row) throw new Error("Category creation failed");
      return {
        id: row.id,
        name: row.name,
        type: row.type,
        parentId: row.parent_id,
        createdAt: iso(row.created_at),
      };
    });
  }

  async updateCategory(tenantId: string, id: string, p: UpdateCategoryPayload): Promise<FinanceCategoryDTO> {
    return withTenant(tenantId, async (tx) => {
      interface CatRow {
        id: string;
        name: string;
        type: "income" | "expense";
        parent_id: string | null;
        created_at: Date | string;
      }
      const assignments: string[] = [];
      const params: (string | null)[] = [tenantId, id];

      if (p.name !== undefined) {
        params.push(p.name.trim());
        assignments.push(`name = $${params.length}`);
      }
      if (p.type !== undefined) {
        params.push(p.type);
        assignments.push(`type = $${params.length}`);
      }
      if (p.parent_id !== undefined) {
        const parentId = p.parent_id && p.parent_id.trim().length > 0 ? p.parent_id : null;
        params.push(parentId);
        assignments.push(`parent_id = $${params.length}`);
      }

      if (assignments.length === 0) {
        const existing = await tx.queryOne<CatRow>(
          `SELECT id, name, type, parent_id, created_at FROM finance_categories WHERE tenant_id = $1 AND id = $2`,
          [tenantId, id],
        );
        if (!existing) throw new NotFoundError("Category not found");
        return {
          id: existing.id,
          name: existing.name,
          type: existing.type,
          parentId: existing.parent_id,
          createdAt: iso(existing.created_at),
        };
      }

      const row = await tx.queryOne<CatRow>(
        `UPDATE finance_categories
         SET ${assignments.join(", ")}
         WHERE tenant_id = $1 AND id = $2
         RETURNING id, name, type, parent_id, created_at`,
        params,
      );
      if (!row) throw new NotFoundError("Category not found");
      return {
        id: row.id,
        name: row.name,
        type: row.type,
        parentId: row.parent_id,
        createdAt: iso(row.created_at),
      };
    });
  }

  async deleteCategory(tenantId: string, id: string): Promise<boolean> {
    return withTenant(tenantId, async (tx) => {
      await tx.query(
        `UPDATE transactions SET category_id = NULL WHERE tenant_id = $1 AND category_id = $2`,
        [tenantId, id],
      );
      const row = await tx.queryOne<{ id: string }>(
        `DELETE FROM finance_categories WHERE tenant_id = $1 AND id = $2 RETURNING id`,
        [tenantId, id],
      );
      return row !== null;
    });
  }

  async dealEconomics(tenantId: string, dealId: string): Promise<DealEconomicsDTO> {
    return withTenant(tenantId, async (tx) => {
      const deal = await tx.queryOne<{ id: string; budget: string }>(
        `SELECT id, budget::text AS budget FROM deals WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, dealId],
      );
      if (!deal) throw new NotFoundError("Deal not found");

      const itemsRow = await tx.queryOne<{ revenue: string; cogs: string }>(
        `SELECT COALESCE(SUM(total_amount), 0)::text AS revenue,
                COALESCE(SUM(COALESCE(cost_price, 0) * COALESCE(quantity, 1)), 0)::text AS cogs
         FROM deal_items
         WHERE tenant_id = $1 AND deal_id = $2`,
        [tenantId, dealId],
      );

      const repairWorksRow = await tx.queryOne<{ revenue: string }>(
        `SELECT COALESCE(SUM(rw.cost), 0)::text AS revenue
         FROM repair_works rw
         JOIN repair_orders ro ON ro.id = rw.repair_order_id AND ro.tenant_id = rw.tenant_id
         WHERE rw.tenant_id = $1 AND ro.deal_id = $2 AND ro.deleted_at IS NULL`,
        [tenantId, dealId],
      );

      const repairPartsRow = await tx.queryOne<{ revenue: string; cogs: string }>(
        `SELECT COALESCE(SUM(rp.retail_price * rp.quantity), 0)::text AS revenue,
                COALESCE(SUM(rp.cost_price * rp.quantity), 0)::text AS cogs
         FROM repair_parts rp
         JOIN repair_orders ro ON ro.id = rp.repair_order_id AND ro.tenant_id = rp.tenant_id
         WHERE rp.tenant_id = $1 AND ro.deal_id = $2 AND ro.deleted_at IS NULL`,
        [tenantId, dealId],
      );

      const expenseRows = await tx.query<{
        id: string;
        amount: string;
        currency: string;
        category_name: string;
        description: string;
        counterparty_name: string;
        account_name: string;
        occurred_at: Date | string;
        deal_id: string | null;
        repair_order_id: string | null;
        repair_ticket_number: string | null;
      }>(
        `SELECT t.id,
                t.amount::text AS amount,
                t.currency,
                COALESCE(NULLIF(BTRIM(t.category_name), ''), fc.name, 'Без категории') AS category_name,
                COALESCE(t.description, '') AS description,
                COALESCE(t.counterparty_name, '') AS counterparty_name,
                COALESCE(a.name, '') AS account_name,
                t.occurred_at,
                t.deal_id,
                t.repair_order_id,
                ro.ticket_number AS repair_ticket_number
         FROM transactions t
         JOIN cash_accounts a ON a.id = t.cash_account_id AND a.tenant_id = t.tenant_id
         LEFT JOIN finance_categories fc ON fc.id = t.category_id AND fc.tenant_id = t.tenant_id
         LEFT JOIN repair_orders ro ON ro.id = t.repair_order_id AND ro.tenant_id = t.tenant_id AND ro.deleted_at IS NULL
         WHERE t.tenant_id = $1
           AND t.deleted_at IS NULL
           AND t.direction = 'expense'
           AND COALESCE(t.is_capitalized_cost, false) = false
           AND t.supplier_order_id IS NULL
           AND (
             t.deal_id = $2
             OR t.repair_order_id IN (
               SELECT id FROM repair_orders WHERE tenant_id = $1 AND deal_id = $2 AND deleted_at IS NULL
             )
           )
         ORDER BY t.occurred_at DESC, t.id DESC`,
        [tenantId, dealId],
      );

      const itemsRevenue = round2(Number(itemsRow?.revenue ?? 0));
      const repairsRevenue = round2(
        Number(repairWorksRow?.revenue ?? 0) + Number(repairPartsRow?.revenue ?? 0),
      );
      const calculatedRevenue = round2(itemsRevenue + repairsRevenue);
      const revenue = calculatedRevenue > 0 ? calculatedRevenue : round2(Number(deal.budget ?? 0));
      const cogs = round2(Number(itemsRow?.cogs ?? 0) + Number(repairPartsRow?.cogs ?? 0));

      const expenses: DirectExpenseItemDTO[] = expenseRows.map((r) => ({
        id: r.id,
        amount: Number(r.amount),
        currency: r.currency,
        categoryName: r.category_name,
        description: r.description,
        counterpartyName: r.counterparty_name,
        accountName: r.account_name,
        occurredAt: iso(r.occurred_at),
        dealId: r.deal_id,
        repairOrderId: r.repair_order_id,
        repairTicketNumber: r.repair_ticket_number,
        scope: r.repair_order_id ? "repair" : "deal",
      }));

      const directExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);
      const totals = computeNetProfitSummary({ revenue, cogs, directExpenses });

      return {
        dealId,
        itemsRevenue,
        repairsRevenue,
        ...totals,
        expenses,
      };
    });
  }

  async repairEconomics(tenantId: string, repairOrderId: string): Promise<RepairEconomicsDTO> {
    return withTenant(tenantId, async (tx) => {
      const order = await tx.queryOne<{ id: string; deal_id: string | null }>(
        `SELECT id, deal_id FROM repair_orders WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, repairOrderId],
      );
      if (!order) throw new NotFoundError("Repair order not found");

      const worksRow = await tx.queryOne<{ revenue: string }>(
        `SELECT COALESCE(SUM(cost), 0)::text AS revenue
         FROM repair_works
         WHERE tenant_id = $1 AND repair_order_id = $2`,
        [tenantId, repairOrderId],
      );

      const partsRow = await tx.queryOne<{ revenue: string; cogs: string }>(
        `SELECT COALESCE(SUM(retail_price * quantity), 0)::text AS revenue,
                COALESCE(SUM(cost_price * quantity), 0)::text AS cogs
         FROM repair_parts
         WHERE tenant_id = $1 AND repair_order_id = $2`,
        [tenantId, repairOrderId],
      );

      const expenseRows = await tx.query<{
        id: string;
        amount: string;
        currency: string;
        category_name: string;
        description: string;
        counterparty_name: string;
        account_name: string;
        occurred_at: Date | string;
        deal_id: string | null;
        repair_order_id: string | null;
        repair_ticket_number: string | null;
      }>(
        `SELECT t.id,
                t.amount::text AS amount,
                t.currency,
                COALESCE(NULLIF(BTRIM(t.category_name), ''), fc.name, 'Без категории') AS category_name,
                COALESCE(t.description, '') AS description,
                COALESCE(t.counterparty_name, '') AS counterparty_name,
                COALESCE(a.name, '') AS account_name,
                t.occurred_at,
                t.deal_id,
                t.repair_order_id,
                ro.ticket_number AS repair_ticket_number
         FROM transactions t
         JOIN cash_accounts a ON a.id = t.cash_account_id AND a.tenant_id = t.tenant_id
         LEFT JOIN finance_categories fc ON fc.id = t.category_id AND fc.tenant_id = t.tenant_id
         LEFT JOIN repair_orders ro ON ro.id = t.repair_order_id AND ro.tenant_id = t.tenant_id AND ro.deleted_at IS NULL
         WHERE t.tenant_id = $1
           AND t.deleted_at IS NULL
           AND t.direction = 'expense'
           AND COALESCE(t.is_capitalized_cost, false) = false
           AND t.supplier_order_id IS NULL
           AND (
             t.repair_order_id = $2
             OR ($3::uuid IS NOT NULL AND t.deal_id = $3 AND t.repair_order_id IS NULL)
           )
         ORDER BY t.occurred_at DESC, t.id DESC`,
        [tenantId, repairOrderId, order.deal_id],
      );

      const revenue = round2(Number(worksRow?.revenue ?? 0) + Number(partsRow?.revenue ?? 0));
      const cogs = round2(Number(partsRow?.cogs ?? 0));

      const expenses: DirectExpenseItemDTO[] = expenseRows.map((r) => ({
        id: r.id,
        amount: Number(r.amount),
        currency: r.currency,
        categoryName: r.category_name,
        description: r.description,
        counterpartyName: r.counterparty_name,
        accountName: r.account_name,
        occurredAt: iso(r.occurred_at),
        dealId: r.deal_id,
        repairOrderId: r.repair_order_id,
        repairTicketNumber: r.repair_ticket_number,
        scope: r.repair_order_id === repairOrderId ? "repair" : "deal",
      }));

      const directRepairExpenses = round2(
        expenses.filter((e) => e.scope === "repair").reduce((s, e) => s + e.amount, 0),
      );
      const dealSharedExpenses = round2(
        expenses.filter((e) => e.scope === "deal").reduce((s, e) => s + e.amount, 0),
      );
      const directExpenses = round2(directRepairExpenses + dealSharedExpenses);
      const totals = computeNetProfitSummary({ revenue, cogs, directExpenses });

      return {
        repairOrderId,
        dealId: order.deal_id,
        directRepairExpenses,
        dealSharedExpenses,
        ...totals,
        expenses,
      };
    });
  }
}

export const financeService = new FinanceService();

