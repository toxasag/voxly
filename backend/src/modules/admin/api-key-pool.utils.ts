import { getApiKeyFingerprint, maskApiKey } from "../../lib/mask.utils.js";

/**
 * Очищает API-ключ от BOM, невидимых символов и крайних пробелов.
 */
export function sanitizeApiKey(raw: string): string {
  return raw.replace(/[\uFEFF\u200B-\u200D\u2060]/g, "").trim();
}

/**
 * Проверяет, что строка состоит только из печатных ASCII-символов без пробелов
 * и не является замаскированным ключом (без `•`).
 */
export function isValidAsciiApiKeyFormat(key: string): boolean {
  const clean = sanitizeApiKey(key);
  if (!clean || clean.includes("•")) return false;
  return /^[!-~]+$/.test(clean);
}

/**
 * Дедупликация списка ключей с сохранением порядка первого вхождения.
 */
export function dedupeKeys(keys: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of keys) {
    const clean = sanitizeApiKey(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
  }
  return result;
}

/**
 * Воспроизводит прежнюю ошибочную маску, возникавшую при `p.apiKeys.map(maskApiKey)`
 * (где индекс передавался как `prefixLen`), для совместимости с открытыми вкладками UI.
 */
export function legacyMaskWithIndex(key: string, index: number): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, index)}••••${trimmed.slice(-4)}`;
}

function matchesStoredKeyMask(storedKey: string, maskOrRaw: string, index: number): boolean {
  const cleanStored = sanitizeApiKey(storedKey);
  const cleanCandidate = sanitizeApiKey(maskOrRaw);
  if (!cleanStored || !cleanCandidate) return false;
  if (cleanStored === cleanCandidate) return true;
  if (maskApiKey(cleanStored) === cleanCandidate) return true;
  if (legacyMaskWithIndex(cleanStored, index) === cleanCandidate) return true;
  return false;
}

export interface ResolveMaskedKeyOptions {
  rawKey: string;
  index: number;
  fingerprint?: string | null;
  storedKeys: readonly string[];
  usedIndices?: Set<number>;
}

/**
 * Безопасно восстанавливает реальный ключ из хранилища по отпечатку или маске,
 * не допуская слепого восстановления по индексу без проверки совпадения.
 */
export function resolveMaskedKey(options: ResolveMaskedKeyOptions): string | null {
  const { rawKey, index, fingerprint, storedKeys, usedIndices } = options;
  const cleanRaw = sanitizeApiKey(rawKey);
  const cleanFp = fingerprint ? fingerprint.trim() : "";

  if (cleanFp) {
    // Сначала пробуем неиспользованный индекс с точным отпечатком
    for (let j = 0; j < storedKeys.length; j++) {
      if (usedIndices?.has(j)) continue;
      const orig = storedKeys[j];
      if (orig && getApiKeyFingerprint(orig) === cleanFp) {
        usedIndices?.add(j);
        return sanitizeApiKey(orig);
      }
    }
    // Если все экземпляры такого же ключа уже были отмечены (дубль в старой БД), берём любое совпадение
    for (let j = 0; j < storedKeys.length; j++) {
      const orig = storedKeys[j];
      if (orig && getApiKeyFingerprint(orig) === cleanFp) {
        return sanitizeApiKey(orig);
      }
    }
  }

  if (!cleanRaw.includes("•")) {
    return cleanRaw || null;
  }

  if (index >= 0 && index < storedKeys.length && !usedIndices?.has(index)) {
    const candidate = storedKeys[index];
    if (candidate && matchesStoredKeyMask(candidate, cleanRaw, index)) {
      usedIndices?.add(index);
      return sanitizeApiKey(candidate);
    }
  }

  for (let j = 0; j < storedKeys.length; j++) {
    if (usedIndices?.has(j)) continue;
    const orig = storedKeys[j];
    if (orig && matchesStoredKeyMask(orig, cleanRaw, j)) {
      usedIndices?.add(j);
      return sanitizeApiKey(orig);
    }
  }

  return null;
}

export interface FilterInvalidStoredKeysOptions {
  storedKeys: readonly string[];
  invalidKeys?: readonly string[];
  invalidFingerprints?: readonly string[];
  invalidIndices?: readonly number[];
  isProtected?: (realKey: string) => boolean;
}

/**
 * Точечно фильтрует нерабочие ключи из сохранённого пула.
 * Никогда не удаляет ключи при пустом критерии удаления и уважает `isProtected`
 * (например, ключи в статусе `pending_activation`) по реальному ключу из БД.
 */
export function filterOutInvalidStoredKeys(options: FilterInvalidStoredKeysOptions): {
  remainingKeys: string[];
  removedKeys: string[];
} {
  const { storedKeys, isProtected } = options;
  const cleanFingerprints = (options.invalidFingerprints ?? [])
    .map((f) => f.trim())
    .filter((f) => f.length > 0);
  const cleanIndices = (options.invalidIndices ?? []).filter(
    (i) => Number.isInteger(i) && i >= 0 && i < storedKeys.length,
  );
  const cleanInvalidKeys = (options.invalidKeys ?? [])
    .map((k) => sanitizeApiKey(k))
    .filter((k) => k.length > 0);

  if (cleanFingerprints.length === 0 && cleanIndices.length === 0 && cleanInvalidKeys.length === 0) {
    return {
      remainingKeys: [...storedKeys],
      removedKeys: [],
    };
  }

  const fingerprintSet = new Set(cleanFingerprints);
  const indexSet = new Set(cleanIndices);
  const rawInvalidSet = new Set(cleanInvalidKeys.filter((k) => !k.includes("•")));
  const maskInvalidSet = new Set(cleanInvalidKeys.filter((k) => k.includes("•")));

  const remainingKeys: string[] = [];
  const removedKeys: string[] = [];

  for (let idx = 0; idx < storedKeys.length; idx++) {
    const realKey = storedKeys[idx]!;
    const cleanReal = sanitizeApiKey(realKey);

    if (isProtected?.(cleanReal)) {
      remainingKeys.push(realKey);
      continue;
    }

    let shouldRemove = false;

    if (fingerprintSet.size > 0) {
      shouldRemove =
        fingerprintSet.has(getApiKeyFingerprint(cleanReal)) || rawInvalidSet.has(cleanReal);
    } else if (indexSet.size > 0) {
      if (indexSet.has(idx)) {
        if (cleanInvalidKeys.length === 0) {
          shouldRemove = true;
        } else {
          shouldRemove = cleanInvalidKeys.some((candidate) =>
            matchesStoredKeyMask(cleanReal, candidate, idx),
          );
        }
      }
    } else {
      const normalMask = maskApiKey(cleanReal);
      const legacyMask = legacyMaskWithIndex(cleanReal, idx);
      const isShortMaskMatch =
        cleanReal.length <= 8 && maskInvalidSet.has("••••••••");
      const isLongMaskMatch =
        cleanReal.length > 8 &&
        ((normalMask !== "••••••••" && maskInvalidSet.has(normalMask)) ||
          (legacyMask !== "••••••••" && maskInvalidSet.has(legacyMask)));

      shouldRemove = rawInvalidSet.has(cleanReal) || isShortMaskMatch || isLongMaskMatch;
    }

    if (shouldRemove) {
      removedKeys.push(realKey);
    } else {
      remainingKeys.push(realKey);
    }
  }

  return { remainingKeys, removedKeys };
}
