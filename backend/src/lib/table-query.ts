import { z } from "zod";
import { query, type SqlParam, type TransactionClient } from "../db/client.js";

export const sortDirSchema = z.enum(["asc", "desc"]);
export type SortDirection = z.infer<typeof sortDirSchema>;

export const bulkModeSchema = z.enum(["ids", "all"]);
export type BulkActionMode = z.infer<typeof bulkModeSchema>;

/**
 * Единый контракт пакетных операций для всех таблиц GETVOXLY:
 * - `mode: "ids"` — явный список UUID выбранных строк;
 * - `mode: "all"` — все строки, удовлетворяющие активным `filters`, кроме `excluded_ids`.
 */
export const bulkActionSchema = z.object({
  mode: bulkModeSchema.default("ids"),
  ids: z.array(z.string().uuid()).optional(),
  excluded_ids: z.array(z.string().uuid()).optional(),
  filters: z.record(z.unknown()).optional(),
});

export type BulkActionPayload = z.infer<typeof bulkActionSchema>;

export interface SortColumnSpec {
  /** Безопасное SQL-выражение (строго из whitelist на сервере). */
  expr: string;
  /** Если true — добавляется NULLS LAST при любом направлении сортировки. */
  nullable?: boolean;
  /** Дополнительное выражение того же направления (например, фамилия после имени). */
  secondaryExpr?: string;
}

/**
 * Приводит опциональный/пустой текст к NULL и нижнему регистру для корректной
 * регистронезависимой сортировки с NULLS LAST.
 */
export function nullableTextExpr(columnExpr: string): string {
  return `LOWER(NULLIF(BTRIM(${columnExpr}), ''))`;
}

/**
 * Формирует безопасный SQL-фрагмент для ORDER BY строго по белому списку колонок
 * и всегда добавляет детерминированный tie-breaker (`id`), чтобы строки не
 * прыгали между страницами при пагинации.
 */
export function buildSortOrderBy(options: {
  sortBy?: string;
  sortDir?: SortDirection;
  columns: Record<string, SortColumnSpec | string>;
  defaultOrderBy: string;
  tieBreaker: string;
}): string {
  const { sortBy, sortDir, columns, defaultOrderBy, tieBreaker } = options;

  if (!sortBy || !Object.prototype.hasOwnProperty.call(columns, sortBy)) {
    const normalizedDefault = defaultOrderBy.trim();
    if (normalizedDefault.toLowerCase().includes(tieBreaker.trim().toLowerCase())) {
      return normalizedDefault;
    }
    return `${normalizedDefault}, ${tieBreaker}`;
  }

  const rawSpec = columns[sortBy];
  if (!rawSpec) {
    const normalizedDefault = defaultOrderBy.trim();
    if (normalizedDefault.toLowerCase().includes(tieBreaker.trim().toLowerCase())) {
      return normalizedDefault;
    }
    return `${normalizedDefault}, ${tieBreaker}`;
  }
  const spec: SortColumnSpec = typeof rawSpec === "string" ? { expr: rawSpec } : rawSpec;
  const dir = sortDir === "asc" ? "ASC" : "DESC";
  const nullsClause = spec.nullable ? " NULLS LAST" : "";

  const parts = [`${spec.expr} ${dir}${nullsClause}`];
  if (spec.secondaryExpr) {
    parts.push(`${spec.secondaryExpr} ${dir}${nullsClause}`);
  }
  parts.push(tieBreaker);

  return parts.join(", ");
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Добавляет фильтр исключения снятых строк при `mode: "all"`.
 */
export function appendExcludedIdsCondition(
  conditions: string[],
  params: SqlParam[],
  idExpr: string,
  excludedIds?: string[],
): void {
  const uniqueExcluded = normalizeUuidArray(excludedIds);
  if (uniqueExcluded.length === 0) {
    return;
  }
  params.push(uniqueExcluded);
  conditions.push(`NOT (${idExpr} = ANY($${params.length}::uuid[]))`);
}

/**
 * Извлекает уникальные валидные UUID из массива или одного ID.
 */
export function normalizeUuidArray(raw: unknown): string[] {
  if (!raw) return [];
  const candidates: string[] = Array.isArray(raw)
    ? raw.filter((v): v is string => typeof v === "string").map((v) => v.trim())
    : typeof raw === "string"
    ? raw.split(",").map((v) => v.trim())
    : [];

  return Array.from(new Set(candidates.filter((v) => UUID_REGEX.test(v))));
}

/**
 * Унифицированный резолвер ID целевых записей для транзакционных
 * массовых операций (ремонтные наряды с FSM, заказы поставщикам, партии, счета).
 */
export async function resolveBulkTargetIds(options: {
  executor?: Pick<TransactionClient, "query">;
  payload: BulkActionPayload;
  buildFilteredQuery: (excludedIds?: string[]) => { sql: string; params: SqlParam[] };
}): Promise<string[]> {
  const { payload, buildFilteredQuery } = options;
  if (payload.mode === "ids") {
    return Array.from(
      new Set((payload.ids ?? []).filter((id) => typeof id === "string" && id.length > 0)),
    );
  }

  const { sql, params } = buildFilteredQuery(payload.excluded_ids);
  const rows: Array<{ id: string }> = options.executor
    ? await options.executor.query<{ id: string }>(sql, params)
    : await query<{ id: string }>(sql, params);
  return rows.map((r: { id: string }) => r.id);
}

/**
 * Извлекает варианты цифрового поиска для телефонных запросов (`79855014040`,
 * `+7 (985) 501-40-40`, `89855014040`, `985-501-40-40`), чтобы поиск в CRM
 * не зависел от ведущей 7/8 и форматирования.
 */
export function extractPhoneSearchPatterns(rawQuery: string): string[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const hasLetters = /[a-zA-Zа-яА-ЯёЁ]/.test(trimmed);
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 4) return [];
  if (hasLetters && digits.length < 6) return [];

  const patterns: string[] = [digits];
  if (digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8"))) {
    const withSeven = `7${digits.slice(1)}`;
    if (!patterns.includes(withSeven)) patterns.push(withSeven);
    const last10 = digits.slice(-10);
    if (!patterns.includes(last10)) patterns.push(last10);
  }
  return patterns;
}

/**
 * Канонический цифровой суффикс для LIKE-сравнения через `regexp_replace(..., '\D', '', 'g')`.
 * Для российских 11-значных номеров возвращает 10 цифр без ведущей 7/8.
 */
export function extractCanonicalPhoneNeedle(rawQuery: string): string | null {
  const patterns = extractPhoneSearchPatterns(rawQuery);
  if (patterns.length === 0) return null;
  const trimmedDigits = rawQuery.replace(/\D/g, "");
  if (trimmedDigits.length === 11 && (trimmedDigits.startsWith("7") || trimmedDigits.startsWith("8"))) {
    return trimmedDigits.slice(-10);
  }
  return patterns[0] ?? null;
}

export type PhoneMatchKind = "exact" | "substring" | "subsequence" | "unordered";

export interface PhoneMatchResult {
  matched: boolean;
  kind: PhoneMatchKind | null;
  score: number;
  matchedPhone: string;
}

/** Оставляет в телефонной строке только цифры. */
export function normalizePhoneDigits(raw: string): string {
  return raw.replace(/\D/g, "");
}

/**
 * Формирует цифровые варианты запроса от 3 цифр:
 * учитывает российский префикс 7/8 при длине 7–11 цифр, сохраняя короткие фрагменты как есть.
 */
export function buildPhoneQueryVariants(rawQuery: string): string[] {
  const digits = normalizePhoneDigits(rawQuery);
  if (digits.length < 3) return [];

  const variants: string[] = [digits];
  if (digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8"))) {
    const withSeven = `7${digits.slice(1)}`;
    if (!variants.includes(withSeven)) variants.push(withSeven);
    const last10 = digits.slice(-10);
    if (!variants.includes(last10)) variants.push(last10);
  } else if (
    digits.length >= 7 &&
    digits.length <= 10 &&
    (digits.startsWith("79") || digits.startsWith("89"))
  ) {
    const withoutPrefix = digits.slice(1);
    if (!variants.includes(withoutPrefix)) variants.push(withoutPrefix);
  }

  return variants;
}

/**
 * Строит набор LIKE-шаблонов для SQL-префильтра по мультимножеству цифр:
 * каждая уникальная цифра `d`, встреченная `c` раз, даёт `%d%d%...%`.
 */
export function buildDigitMultisetPatterns(digits: string): string[] {
  const clean = normalizePhoneDigits(digits);
  if (!clean) return [];

  const counts = new Map<string, number>();
  for (const ch of clean) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }

  const patterns: string[] = [];
  for (const [digit, count] of counts.entries()) {
    patterns.push(`%${Array(count).fill(digit).join("%")}%`);
  }
  return patterns;
}

/** Строит LIKE-шаблон подпоследовательности `%d1%d2%...%` (цифры в том же порядке с пропусками). */
export function buildSubsequenceLikePattern(digits: string): string {
  const clean = normalizePhoneDigits(digits);
  if (!clean) return "";
  return `%${clean.split("").join("%")}%`;
}

/** Безопасно извлекает телефонные номера из JSONB-поля `additional_phones`. */
export function extractAdditionalPhoneNumbers(raw: unknown): string[] {
  if (!raw) return [];
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("[")) return [];
    try {
      return extractAdditionalPhoneNumbers(JSON.parse(trimmed));
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];

  const result: string[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const val = item.trim();
      if (val) result.push(val);
    } else if (item && typeof item === "object" && "number" in item) {
      const num = (item as { number?: unknown }).number;
      if (typeof num === "string" && num.trim()) {
        result.push(num.trim());
      }
    }
  }
  return result;
}

function countDigitsMap(digits: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const ch of digits) {
    map.set(ch, (map.get(ch) ?? 0) + 1);
  }
  return map;
}

function containsMultiset(haystackCounts: Map<string, number>, needleCounts: Map<string, number>): boolean {
  for (const [digit, need] of needleCounts.entries()) {
    if ((haystackCounts.get(digit) ?? 0) < need) {
      return false;
    }
  }
  return true;
}

function findMinSubsequenceGaps(haystack: string, needle: string): number | null {
  if (!needle || needle.length > haystack.length) return null;
  let bestGaps: number | null = null;

  for (let start = 0; start < haystack.length; start++) {
    if (haystack[start] !== needle[0]) continue;
    let needleIdx = 1;
    let pos = start + 1;
    while (needleIdx < needle.length && pos < haystack.length) {
      if (haystack[pos] === needle[needleIdx]) {
        needleIdx++;
      }
      pos++;
    }
    if (needleIdx === needle.length) {
      const span = pos - start;
      const gaps = span - needle.length;
      if (bestGaps === null || gaps < bestGaps) {
        bestGaps = gaps;
      }
    }
  }

  return bestGaps;
}

/**
 * Оценивает совпадение номера `haystackRaw` с поисковым вводом `rawQuery`:
 * `exact` (100) > `substring` (84–95) > `subsequence` (60–78) > `unordered` (35–59).
 */
export function scorePhoneDigitsMatch(
  haystackRaw: string,
  rawQuery: string,
): { kind: PhoneMatchKind; score: number } | null {
  const haystack = normalizePhoneDigits(haystackRaw);
  const variants = buildPhoneQueryVariants(rawQuery);
  if (!haystack || variants.length === 0) return null;

  const haystackNational =
    haystack.length === 11 && (haystack.startsWith("7") || haystack.startsWith("8"))
      ? haystack.slice(1)
      : haystack;
  const haystackCounts = countDigitsMap(haystack);
  const nationalCounts = countDigitsMap(haystackNational);

  let best: { kind: PhoneMatchKind; score: number } | null = null;
  const pickBetter = (kind: PhoneMatchKind, score: number) => {
    if (!best || score > best.score) {
      best = { kind, score };
    }
  };

  for (const variant of variants) {
    const variantNational =
      variant.length === 11 && (variant.startsWith("7") || variant.startsWith("8"))
        ? variant.slice(1)
        : variant;

    if (
      haystack === variant ||
      (variant.length >= 10 && haystackNational === variantNational)
    ) {
      pickBetter("exact", 100);
      continue;
    }

    if (haystack.endsWith(variant)) {
      pickBetter("substring", Math.min(95, 92 + Math.min(3, Math.floor(variant.length / 4))));
      continue;
    }

    if (haystack.startsWith(variant) || haystackNational.startsWith(variant)) {
      pickBetter("substring", Math.min(93, 89 + Math.min(3, Math.floor(variant.length / 4))));
      continue;
    }

    if (haystack.includes(variant)) {
      pickBetter("substring", Math.min(89, 84 + Math.min(4, Math.floor(variant.length / 3))));
      continue;
    }

    const minGaps = findMinSubsequenceGaps(haystack, variant);
    if (minGaps !== null) {
      pickBetter("subsequence", Math.max(60, 78 - minGaps * 2));
      continue;
    }

    const variantCounts = countDigitsMap(variant);
    if (containsMultiset(haystackCounts, variantCounts)) {
      let bigramHits = 0;
      for (let i = 0; i < variant.length - 1; i++) {
        const bg = variant.slice(i, i + 2);
        if (haystackNational.includes(bg) || haystack.includes(bg)) {
          bigramHits++;
        }
      }
      const fitsNationalBonus = containsMultiset(nationalCounts, variantCounts) ? 5 : 0;
      const lengthBonus = Math.min(10, variant.length * 2);
      const score = Math.min(59, 30 + lengthBonus + fitsNationalBonus + Math.min(14, bigramHits * 3));
      pickBetter("unordered", score);
    }
  }

  return best;
}

/**
 * Находит лучшее совпадение среди основного и дополнительных номеров одного контакта,
 * не смешивая цифры из разных телефонов.
 */
export function matchBestContactPhone(
  phones: ReadonlyArray<string | null | undefined>,
  rawQuery: string,
): PhoneMatchResult {
  let best: PhoneMatchResult = {
    matched: false,
    kind: null,
    score: 0,
    matchedPhone: "",
  };

  for (let idx = 0; idx < phones.length; idx++) {
    const raw = phones[idx]?.trim() ?? "";
    if (!raw) continue;
    const hit = scorePhoneDigitsMatch(raw, rawQuery);
    if (!hit) continue;

    // Небольшое предпочтение основному номеру (idx === 0) при равном score
    if (!best.matched || hit.score > best.score) {
      best = {
        matched: true,
        kind: hit.kind,
        score: hit.score,
        matchedPhone: raw,
      };
    }
  }

  return best;
}
