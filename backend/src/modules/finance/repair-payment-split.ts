export const COURIER_DESCRIPTION_REGEX = /курьер|доставк/i;

export const COURIER_DESCRIPTION_SQL_CONDITION =
  "COALESCE(description, '') ~* '(курьер|доставк)'";

export function isCourierWorkDescription(description: string | null | undefined): boolean {
  return COURIER_DESCRIPTION_REGEX.test(description ?? "");
}

export interface IncomeCategoryOption {
  id: string;
  name: string;
}

export type RepairIncomeRole = "works" | "parts" | "courier";

const WORKS_ROLE_PATTERNS: RegExp[] = [/выполненн/i, /работ/i, /ремонт/i, /услуг/i];
const PARTS_ROLE_PATTERNS: RegExp[] = [/запчаст/i, /детал/i, /товар/i, /продаж/i, /оборудован/i];

/**
 * Picks the best matching income category from tenant's finance_categories by role.
 * Excludes courier/delivery categories when resolving works or parts roles so
 * "Курьерские услуги" never hijacks generic /услуг/ matching.
 */
export function pickIncomeCategoryByRole(
  categories: readonly IncomeCategoryOption[],
  role: RepairIncomeRole,
): IncomeCategoryOption | null {
  if (role === "courier") {
    return categories.find((c) => COURIER_DESCRIPTION_REGEX.test(c.name)) ?? null;
  }

  const nonCourier = categories.filter((c) => !COURIER_DESCRIPTION_REGEX.test(c.name));
  const patterns = role === "works" ? WORKS_ROLE_PATTERNS : PARTS_ROLE_PATTERNS;

  for (const pattern of patterns) {
    const found = nonCourier.find((c) => pattern.test(c.name));
    if (found) return found;
  }

  return null;
}

export interface SplitRepairPaymentInput {
  worksTotal: number;
  partsTotal: number;
  courierTotal: number;
  remainingToCharge: number;
}

export interface SplitRepairPaymentResult {
  effWorks: number;
  effParts: number;
  effCourier: number;
}

/**
 * Splits remainingToCharge proportionally across works, parts, and courier buckets
 * using integer kopek arithmetic so effWorks + effParts + effCourier === remainingToCharge.
 */
export function splitRepairPaymentAmounts(
  input: SplitRepairPaymentInput,
): SplitRepairPaymentResult {
  const wCents = Math.max(0, Math.round(input.worksTotal * 100));
  const pCents = Math.max(0, Math.round(input.partsTotal * 100));
  const cCents = Math.max(0, Math.round(input.courierTotal * 100));
  const remainingCents = Math.max(0, Math.round(input.remainingToCharge * 100));
  const baseTotalCents = wCents + pCents + cCents;

  if (remainingCents === 0 || baseTotalCents === 0) {
    return { effWorks: 0, effParts: 0, effCourier: 0 };
  }

  if (remainingCents === baseTotalCents) {
    return {
      effWorks: wCents / 100,
      effParts: pCents / 100,
      effCourier: cCents / 100,
    };
  }

  const buckets: Array<{ key: "effWorks" | "effParts" | "effCourier"; cents: number }> = [];
  if (wCents > 0) buckets.push({ key: "effWorks", cents: wCents });
  if (pCents > 0) buckets.push({ key: "effParts", cents: pCents });
  if (cCents > 0) buckets.push({ key: "effCourier", cents: cCents });

  const out: SplitRepairPaymentResult = { effWorks: 0, effParts: 0, effCourier: 0 };
  let allocated = 0;

  for (let i = 0; i < buckets.length; i += 1) {
    const bucket = buckets[i];
    if (!bucket) continue;
    if (i === buckets.length - 1) {
      out[bucket.key] = Math.max(0, remainingCents - allocated) / 100;
    } else {
      const share = Math.round((bucket.cents * remainingCents) / baseTotalCents);
      allocated += share;
      out[bucket.key] = share / 100;
    }
  }

  return out;
}
