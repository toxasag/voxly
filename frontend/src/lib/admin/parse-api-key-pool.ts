import type { LlmProviderType } from "@/lib/api/use-admin";

export interface ParsedKeyBatchResult {
  keys: string[];
  duplicatesRemoved: number;
  skippedFragments: number;
  maskedIgnored: number;
}

const KNOWN_KEY_PREFIX_RE = /^(?:AIza[A-Za-z0-9_-]{16,}|AQ\.[A-Za-z0-9_.-]{16,}|sk-(?:proj-|svcacct-|ant-|or-v1-)?[A-Za-z0-9_.-]{16,}|gsk_[A-Za-z0-9_-]{16,}|or-[A-Za-z0-9_.-]{16,}|xai-[A-Za-z0-9_.-]{16,})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ASCII_KEY_CHARS_RE = /^[A-Za-z0-9._\-+=/]+$/;
const ENV_PAIR_RE = /^([A-Z0-9_]+)\s*=\s*(.+)$/;
const LIST_INDEX_RE = /^(?:#?\d+[.):]?|[-*])$/;
const STOP_LABELS = new Set(["bearer", "token", "key", "api_key", "apikey", "api", "secret"]);

function stripInvisibleChars(value: string): string {
  return value.replace(/[\uFEFF\u200B-\u200D\u2060]/g, "").replace(/\u00A0/g, " ").trim();
}

function stripWrappingQuotes(value: string): string {
  let result = stripInvisibleChars(value);
  let prev = "";
  while (result !== prev && result.length >= 2) {
    prev = result;
    if (
      (result.startsWith('"') && result.endsWith('"')) ||
      (result.startsWith("'") && result.endsWith("'")) ||
      (result.startsWith("`") && result.endsWith("`")) ||
      (result.startsWith("(") && result.endsWith(")")) ||
      (result.startsWith("[") && result.endsWith("]"))
    ) {
      result = result.slice(1, -1).trim();
    }
  }
  return result;
}

function isLikelyStandaloneApiKey(token: string, providerType: LlmProviderType): boolean {
  if (!token || token.includes("•")) return false;
  if (EMAIL_RE.test(token)) return false;
  if (!ASCII_KEY_CHARS_RE.test(token)) return false;
  if (KNOWN_KEY_PREFIX_RE.test(token)) return true;

  const minLen = providerType === "custom" ? 8 : 12;
  if (token.length < minLen) return false;
  // Отсекаем доменные имена вида `example.com` в одиночных строках без префиксов ключа
  if (/^[a-z0-9-]+\.[a-z]{2,6}$/i.test(token)) return false;
  return true;
}

/**
 * Очищает одиночный ввод API-ключа (убирает BOM, кавычки, префикс `Bearer `, крайние пробелы).
 */
export function sanitizeSingleApiKeyInput(raw: string): string {
  let clean = stripInvisibleChars(raw);
  clean = clean.replace(/^bearer\s+/i, "");
  clean = stripWrappingQuotes(clean);
  const envMatch = clean.match(ENV_PAIR_RE);
  if (envMatch && envMatch[2]) {
    clean = stripWrappingQuotes(envMatch[2]);
  }
  return clean;
}

/**
 * Парсит массовую вставку ключей из буфера обмена / текстового блока:
 * - поддерживает разделители `\n`, `\r\n`, `,`, `;`, `\t`, `|`
 * - убирает нумерацию (`1.`, `#1`), кавычки, `ENV_KEY=...`, `Bearer `
 * - из строк вида `email password API_KEY` извлекает только реальный ключ
 * - отбрасывает email, пароли, кириллицу и уже замаскированные строки (`•`)
 * - удаляет дубликаты внутри пачки и относительно существующих ключей пула
 */
export function parseApiKeyBatch(
  rawText: string,
  providerType: LlmProviderType,
  existingRawKeys: readonly string[] = [],
): ParsedKeyBatchResult {
  const normalizedText = rawText
    .replace(/[\uFEFF\u200B-\u200D\u2060]/g, "")
    .replace(/\u00A0/g, " ");

  const existingSet = new Set(
    existingRawKeys.map((k) => stripInvisibleChars(k)).filter((k) => k.length > 0),
  );
  const seenInBatch = new Set<string>();

  const keys: string[] = [];
  let duplicatesRemoved = 0;
  let skippedFragments = 0;
  let maskedIgnored = 0;

  const lines = normalizedText.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = stripInvisibleChars(rawLine);
    if (!line) continue;
    if (line.startsWith("//")) continue;
    if (line.startsWith("#") && !/^#\d+\s+\S+/.test(line)) continue;

    // Если строка имеет вид `ENV_VAR=VALUE` целиком (без запятых/табов)
    const directEnvMatch = line.match(ENV_PAIR_RE);
    if (directEnvMatch && directEnvMatch[2] && !/[,\t;|]/.test(directEnvMatch[2])) {
      const candidate = stripWrappingQuotes(directEnvMatch[2]);
      if (candidate.includes("•")) {
        maskedIgnored++;
        continue;
      }
      if (isLikelyStandaloneApiKey(candidate, providerType)) {
        if (existingSet.has(candidate) || seenInBatch.has(candidate)) {
          duplicatesRemoved++;
        } else {
          seenInBatch.add(candidate);
          keys.push(candidate);
        }
        continue;
      }
    }

    // Разбиваем по запятым, точкам с запятой, табам, вертикальным чертам и пробелам
    const rawTokens = line
      .split(/[,\t;|]+|\s+/)
      .map((t) => stripWrappingQuotes(t))
      .filter((t) => t.length > 0);

    if (rawTokens.length === 0) continue;

    const meaningfulTokens: string[] = [];
    for (const token of rawTokens) {
      if (LIST_INDEX_RE.test(token)) continue;
      if (STOP_LABELS.has(token.toLowerCase())) continue;

      const tokenEnv = token.match(ENV_PAIR_RE);
      const unwrapped = tokenEnv && tokenEnv[2] ? stripWrappingQuotes(tokenEnv[2]) : token;
      if (!unwrapped) continue;

      if (unwrapped.includes("•")) {
        maskedIgnored++;
        continue;
      }
      meaningfulTokens.push(unwrapped);
    }

    if (meaningfulTokens.length === 0) continue;

    // Если в одной строке несколько фрагментов (например `email password API_KEY` или список через запятую)
    if (meaningfulTokens.length > 1) {
      const recognizedKeys = meaningfulTokens.filter((t) => KNOWN_KEY_PREFIX_RE.test(t));
      if (recognizedKeys.length > 0) {
        skippedFragments += meaningfulTokens.length - recognizedKeys.length;
        for (const validKey of recognizedKeys) {
          if (existingSet.has(validKey) || seenInBatch.has(validKey)) {
            duplicatesRemoved++;
          } else {
            seenInBatch.add(validKey);
            keys.push(validKey);
          }
        }
        continue;
      }

      // Если строка содержит разделители-списки (`,`, `;`, `\t`, `|`) и нет email — проверяем каждый токен
      const hasListDelimiter = /[,\t;|]/.test(line);
      const hasEmail = meaningfulTokens.some((t) => EMAIL_RE.test(t));
      if (hasListDelimiter && !hasEmail) {
        for (const token of meaningfulTokens) {
          if (!isLikelyStandaloneApiKey(token, providerType)) {
            skippedFragments++;
            continue;
          }
          if (existingSet.has(token) || seenInBatch.has(token)) {
            duplicatesRemoved++;
          } else {
            seenInBatch.add(token);
            keys.push(token);
          }
        }
        continue;
      }

      // Строка вида `email password ...` без распознанного API-ключа — отбрасываем целиком
      skippedFragments += meaningfulTokens.length;
      continue;
    }

    const single = meaningfulTokens[0]!;
    if (!isLikelyStandaloneApiKey(single, providerType)) {
      skippedFragments++;
      continue;
    }

    if (existingSet.has(single) || seenInBatch.has(single)) {
      duplicatesRemoved++;
    } else {
      seenInBatch.add(single);
      keys.push(single);
    }
  }

  return {
    keys,
    duplicatesRemoved,
    skippedFragments,
    maskedIgnored,
  };
}
