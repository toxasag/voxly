import type { TransactionClient } from "../db/client.js";

export interface ContactNameParts {
  firstName?: string | null;
  lastName?: string | null;
  middleName?: string | null;
}

export interface ParsedContactNameParts {
  firstName: string;
  lastName: string;
  middleName: string;
}

/**
 * Собирает полное ФИО контакта в каноническом порядке проекта: «Фамилия Имя Отчество».
 */
export function formatContactFullName(parts: ContactNameParts): string {
  return [parts.lastName, parts.firstName, parts.middleName]
    .map((part) => (part ?? "").trim())
    .filter((part) => part.length > 0)
    .join(" ");
}

/**
 * SQL-выражение для чтения актуального ФИО контакта из таблицы `contacts`
 * (с опциональным fallback-выражением, например `ro.customer_name`).
 */
export function liveContactFullNameSql(contactAlias: string, fallbackExpr?: string): string {
  const fullNameExpr = `NULLIF(TRIM(CONCAT_WS(' ', NULLIF(TRIM(COALESCE(${contactAlias}.last_name, '')), ''), NULLIF(TRIM(COALESCE(${contactAlias}.first_name, '')), ''), NULLIF(TRIM(COALESCE(${contactAlias}.middle_name, '')), ''))), '')`;
  return fallbackExpr ? `COALESCE(${fullNameExpr}, ${fallbackExpr})` : fullNameExpr;
}

/**
 * Разбирает строку имени на части `firstName` / `lastName` / `middleName`.
 * - 1 слово -> `{ firstName, lastName: "", middleName: "" }`
 * - 2 слова -> `{ firstName: parts[0], lastName: parts[1], middleName: "" }`
 * - 3+ слова -> «Фамилия Имя Отчество»
 */
export function parseFullNameToContactParts(rawName: string): ParsedContactNameParts {
  const parts = rawName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return { firstName: "", lastName: "", middleName: "" };
  }
  if (parts.length === 1) {
    return { firstName: parts[0]!, lastName: "", middleName: "" };
  }
  if (parts.length === 2) {
    return { firstName: parts[0]!, lastName: parts[1]!, middleName: "" };
  }
  return {
    lastName: parts[0]!,
    firstName: parts[1]!,
    middleName: parts.slice(2).join(" "),
  };
}

export interface SyncRepairOrdersFromContactOptions {
  fullName?: string;
  phone?: string | null;
  previousPhone?: string | null;
  excludeRepairOrderId?: string;
}

export type ContactSyncQueryExecutor = Pick<TransactionClient, "query">;

/**
 * Синхронизирует денормализованное имя (и при необходимости основной телефон)
 * во всех не удалённых нарядах тенанта, привязанных к `contactId`.
 */
export async function syncRepairOrdersFromContactInTx(
  tx: ContactSyncQueryExecutor,
  tenantId: string,
  contactId: string,
  opts: SyncRepairOrdersFromContactOptions,
): Promise<void> {
  const trimmedName = opts.fullName?.trim();
  if (trimmedName) {
    if (opts.excludeRepairOrderId) {
      await tx.query(
        `UPDATE repair_orders
         SET customer_name = $3, updated_at = now()
         WHERE tenant_id = $1 AND customer_id = $2 AND id <> $4 AND deleted_at IS NULL
           AND customer_name IS DISTINCT FROM $3`,
        [tenantId, contactId, trimmedName, opts.excludeRepairOrderId],
      );
    } else {
      await tx.query(
        `UPDATE repair_orders
         SET customer_name = $3, updated_at = now()
         WHERE tenant_id = $1 AND customer_id = $2 AND deleted_at IS NULL
           AND customer_name IS DISTINCT FROM $3`,
        [tenantId, contactId, trimmedName],
      );
    }
  }

  if (opts.phone !== undefined && opts.phone !== null && opts.previousPhone !== undefined) {
    const trimmedPhone = opts.phone.trim();
    const prevDigits = (opts.previousPhone ?? "").replace(/\D/g, "");
    const nextDigits = trimmedPhone.replace(/\D/g, "");
    if (trimmedPhone.length > 0 && nextDigits.length > 0 && nextDigits !== prevDigits) {
      if (opts.excludeRepairOrderId) {
        await tx.query(
          `UPDATE repair_orders
           SET customer_phone = $3, updated_at = now()
           WHERE tenant_id = $1 AND customer_id = $2 AND id <> $5 AND deleted_at IS NULL
             AND (
               TRIM(COALESCE(customer_phone, '')) = ''
               OR ($4 <> '' AND regexp_replace(customer_phone, '\\D', '', 'g') = $4)
             )`,
          [tenantId, contactId, trimmedPhone, prevDigits, opts.excludeRepairOrderId],
        );
      } else {
        await tx.query(
          `UPDATE repair_orders
           SET customer_phone = $3, updated_at = now()
           WHERE tenant_id = $1 AND customer_id = $2 AND deleted_at IS NULL
             AND (
               TRIM(COALESCE(customer_phone, '')) = ''
               OR ($4 <> '' AND regexp_replace(customer_phone, '\\D', '', 'g') = $4)
             )`,
          [tenantId, contactId, trimmedPhone, prevDigits],
        );
      }
    }
  }
}
