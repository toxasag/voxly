import { describe, it, expect, beforeEach, vi } from "vitest";
import { getApiKeyFingerprint, maskApiKey } from "../lib/mask.utils.js";
import {
  dedupeKeys,
  filterOutInvalidStoredKeys,
  isValidAsciiApiKeyFormat,
  legacyMaskWithIndex,
  resolveMaskedKey,
} from "../modules/admin/api-key-pool.utils.js";

const mockDbRowRef: { row: Record<string, unknown> | null } = { row: null };
const mockTxQueries: Array<{ sql: string; params: readonly unknown[] }> = [];

vi.mock("../config/env.js", () => ({
  getEnv: vi.fn(() => ({
    ROBOKASSA_MERCHANT_LOGIN: undefined,
    ROBOKASSA_PASSWORD_1: undefined,
    ROBOKASSA_PASSWORD_2: undefined,
    ROBOKASSA_IS_TEST: true,
    ROBOKASSA_HASH_ALGO: "SHA256",
    ROBOKASSA_TAX: "none",
    LLM_API_BASE_URL: undefined,
    LLM_API_KEY: undefined,
    LLM_EMBEDDING_MODEL: "gemini-embedding-001",
    GEMINI_API_KEYS: undefined,
  })),
}));

vi.mock("../db/client.js", () => {
  const tx = {
    query: vi.fn(async (sql: string, params: readonly unknown[] = []) => {
      mockTxQueries.push({ sql, params });
      return [];
    }),
    queryOne: vi.fn(async (sql: string, params: readonly unknown[] = []) => {
      mockTxQueries.push({ sql, params });
      if (sql.includes("SELECT * FROM platform_integrations_config")) {
        return mockDbRowRef.row;
      }
      return null;
    }),
    queryOneOrThrow: vi.fn(async () => {
      throw new Error("not used");
    }),
  };

  return {
    query: vi.fn(async () => []),
    queryOne: vi.fn(async (sql: string) => {
      if (sql.includes("SELECT updated_at FROM platform_integrations_config")) {
        return { updated_at: new Date("2026-12-04T12:00:00.000Z") };
      }
      if (sql.includes("SELECT * FROM platform_integrations_config")) {
        return mockDbRowRef.row;
      }
      return null;
    }),
    runWithPlatformScope: vi.fn(async <T>(fn: () => Promise<T>) => fn()),
    transaction: vi.fn(async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx)),
  };
});

import { PlatformConfigService } from "../modules/admin/platform-config.service.js";

function makeFakeKeys(count: number, prefix = "AQ.Ab8RN6"): string[] {
  return Array.from({ length: count }, (_, i) => {
    const suffix = String(i + 1).padStart(4, "0");
    return `${prefix}TestSecretKeyValue${suffix}XYZ${suffix}`;
  });
}

describe("Admin Integrations Key Pool — Masking, Parsing, Verification & Selective Removal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTxQueries.length = 0;
    mockDbRowRef.row = null;
  });

  describe("maskApiKey & .map() safety (zero secret leakage)", () => {
    it("masks all 60 keys safely without leaking secrets even when passed directly to .map()", () => {
      const keys = makeFakeKeys(60);
      // Проверяем старый бажный вызов .map(maskApiKey): зажим prefixLen не даёт ключу утечь целиком
      const mappedDirect = keys.map(maskApiKey);
      for (let i = 0; i < keys.length; i++) {
        expect(mappedDirect[i]).not.toBe(keys[i]);
        expect(mappedDirect[i]).toContain("••••");
        expect(mappedDirect[i]!.length).toBeLessThanOrEqual(16);
      }

      // Проверяем штатное маскирование с prefixLen=4
      const mappedExplicit = keys.map((k) => maskApiKey(k));
      for (let i = 0; i < keys.length; i++) {
        expect(mappedExplicit[i]).toBe(`${keys[i]!.slice(0, 4)}••••${keys[i]!.slice(-4)}`);
      }
    });

    it("preserves existing maskApiKey behavior for explicit prefixLen", () => {
      expect(maskApiKey("AIzaSyABCDEF1234")).toBe("AIza••••1234");
      expect(maskApiKey("AIzaSyABCDEF1234", 7)).toBe("AIzaSyA••••1234");
      expect(maskApiKey("short")).toBe("••••••••");
      expect(maskApiKey("")).toBe("");
    });
  });

  describe("resolveMaskedKey & dedupeKeys", () => {
    it("restores keys by fingerprint even after deletions shift indices", () => {
      const keys = makeFakeKeys(5);
      // Пользователь удалил ключ #1 и #3 на фронтенде и прислал оставшиеся [0, 2, 4]
      const remainingIndices = [0, 2, 4];
      const usedIndices = new Set<number>();
      const restored = remainingIndices.map((origIdx, newIdx) =>
        resolveMaskedKey({
          rawKey: maskApiKey(keys[origIdx]!),
          index: newIdx,
          fingerprint: getApiKeyFingerprint(keys[origIdx]!),
          storedKeys: keys,
          usedIndices,
        }),
      );

      expect(restored).toEqual([keys[0], keys[2], keys[4]]);
    });

    it("restores a single key at index 15 without confusing it with index 0", () => {
      const keys = makeFakeKeys(20);
      const targetKey = keys[15]!;
      const resolved = resolveMaskedKey({
        rawKey: maskApiKey(targetKey),
        index: 0,
        fingerprint: getApiKeyFingerprint(targetKey),
        storedKeys: keys,
      });
      expect(resolved).toBe(targetKey);
    });

    it("deduplicates keys while preserving order and checks ASCII format", () => {
      const k1 = "AIzaSyValidKey0000000000000001";
      const k2 = "AQ.Ab8RN6ValidKey00000000000002";
      expect(dedupeKeys([` \uFEFF${k1} `, k2, k1, "", "  "])).toEqual([k1, k2]);
      expect(isValidAsciiApiKeyFormat(k1)).toBe(true);
      expect(isValidAsciiApiKeyFormat("genadich2030@gmail.com Abrakadabra варя")).toBe(false);
      expect(isValidAsciiApiKeyFormat("AQ.A••••SX-Q")).toBe(false);
    });
  });

  describe("filterOutInvalidStoredKeys", () => {
    it("removes ONLY the 24 invalid keys out of 55 and preserves all 31 working keys", () => {
      const allKeys = makeFakeKeys(55);
      const invalidIndices = Array.from({ length: 24 }, (_, i) => i + 9); // индексы 9..32
      const invalidFingerprints = invalidIndices.map((idx) => getApiKeyFingerprint(allKeys[idx]!));
      const invalidMasks = invalidIndices.map((idx) => maskApiKey(allKeys[idx]!));

      const { remainingKeys, removedKeys } = filterOutInvalidStoredKeys({
        storedKeys: allKeys,
        invalidKeys: invalidMasks,
        invalidFingerprints,
        invalidIndices,
      });

      expect(removedKeys).toHaveLength(24);
      expect(remainingKeys).toHaveLength(31);
      for (const idx of invalidIndices) {
        expect(remainingKeys).not.toContain(allKeys[idx]);
      }
      for (let idx = 0; idx < 55; idx++) {
        if (!invalidIndices.includes(idx)) {
          expect(remainingKeys).toContain(allKeys[idx]);
        }
      }
    });

    it("protects pending_activation keys by comparing the REAL key from DB (not mask)", () => {
      const keys = makeFakeKeys(5);
      const pendingRealKey = keys[2]!;
      const invalidRealKey = keys[3]!;

      const { remainingKeys, removedKeys } = filterOutInvalidStoredKeys({
        storedKeys: keys,
        invalidKeys: [maskApiKey(pendingRealKey), maskApiKey(invalidRealKey)],
        invalidFingerprints: [
          getApiKeyFingerprint(pendingRealKey),
          getApiKeyFingerprint(invalidRealKey),
        ],
        isProtected: (realKey) => realKey === pendingRealKey,
      });

      expect(removedKeys).toEqual([invalidRealKey]);
      expect(remainingKeys).toContain(pendingRealKey);
      expect(remainingKeys).toHaveLength(4);
    });

    it("never deletes anything when invalidKeys and invalidFingerprints are empty", () => {
      const keys = makeFakeKeys(10);
      const { remainingKeys, removedKeys } = filterOutInvalidStoredKeys({
        storedKeys: keys,
        invalidKeys: [],
        invalidFingerprints: [],
        invalidIndices: [],
      });
      expect(removedKeys).toHaveLength(0);
      expect(remainingKeys).toEqual(keys);
    });

    it("does not let short mask '••••••••' wipe long working keys", () => {
      const longWorkingKey = "AIzaSyVeryLongWorkingKey1234567890";
      const shortBrokenKey = "bad";
      const { remainingKeys, removedKeys } = filterOutInvalidStoredKeys({
        storedKeys: [longWorkingKey, shortBrokenKey],
        invalidKeys: ["••••••••"],
      });

      expect(removedKeys).toEqual([shortBrokenKey]);
      expect(remainingKeys).toEqual([longWorkingKey]);
    });

    it("handles legacy index-mangled masks when called without fingerprints", () => {
      const keys = makeFakeKeys(15);
      const legacyMaskAt12 = legacyMaskWithIndex(keys[12]!, 12);
      const { remainingKeys, removedKeys } = filterOutInvalidStoredKeys({
        storedKeys: keys,
        invalidKeys: [legacyMaskAt12],
      });

      expect(removedKeys).toEqual([keys[12]]);
      expect(remainingKeys).toHaveLength(14);
    });
  });

  describe("PlatformConfigService integration behavior", () => {
    it("getIntegrationsConfig returns consistent 4-char masks and keyFingerprints for 55 keys", async () => {
      const keys = makeFakeKeys(55);
      mockDbRowRef.row = {
        id: "default",
        robokassa_login: null,
        robokassa_password_1: null,
        robokassa_password_2: null,
        robokassa_is_test: true,
        robokassa_hash_algo: "SHA256",
        robokassa_tax: "none",
        llm_api_base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
        llm_api_key: keys[0],
        llm_embedding_model: "gemini-embedding-001",
        llm_chat_model: "gemini-3.5-flash-lite",
        llm_providers: [
          {
            id: "prov-gemini",
            name: "Google Gemini",
            providerType: "gemini",
            baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
            apiKeys: keys,
            chatModel: "gemini-3.5-flash-lite",
            embeddingModel: "gemini-embedding-001",
            isActive: true,
            isDefault: true,
          },
        ],
        updated_at: new Date("2026-12-04T12:00:00.000Z"),
      };

      const service = new PlatformConfigService();
      const dto = await service.getIntegrationsConfig();
      const prov = dto.llmProviders[0]!;

      expect(prov.apiKeysCount).toBe(55);
      expect(prov.maskedKeys).toHaveLength(55);
      expect(prov.keyFingerprints).toHaveLength(55);

      for (let i = 0; i < 55; i++) {
        expect(prov.maskedKeys[i]).toBe(maskApiKey(keys[i]!));
        expect(prov.maskedKeys[i]).not.toBe(keys[i]);
        expect(prov.keyFingerprints[i]).toBe(getApiKeyFingerprint(keys[i]!));
      }
    });

    it("removeInvalidKeys removes only invalid keys in transaction and syncs llm_api_key", async () => {
      const keys = makeFakeKeys(5);
      mockDbRowRef.row = {
        id: "default",
        llm_providers: [
          {
            id: "prov-gemini",
            name: "Google Gemini",
            providerType: "gemini",
            baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
            apiKeys: keys,
            chatModel: "gemini-3.5-flash-lite",
            embeddingModel: "gemini-embedding-001",
            isActive: true,
            isDefault: true,
          },
        ],
      };

      const service = new PlatformConfigService();
      // Ключ #2 в статусе pending_activation — защищён от удаления
      service.markKeyPendingActivation(keys[2]!, 60_000);

      const res = await service.removeInvalidKeys(
        "prov-gemini",
        [maskApiKey(keys[0]!), maskApiKey(keys[2]!)],
        {
          invalidFingerprints: [
            getApiKeyFingerprint(keys[0]!),
            getApiKeyFingerprint(keys[2]!),
          ],
          invalidIndices: [0, 2],
        },
      );

      expect(res.removedCount).toBe(1);
      expect(res.remainingCount).toBe(4);
      expect(res.remainingKeyFingerprints).toEqual([
        getApiKeyFingerprint(keys[1]!),
        getApiKeyFingerprint(keys[2]!),
        getApiKeyFingerprint(keys[3]!),
        getApiKeyFingerprint(keys[4]!),
      ]);

      const updateCall = mockTxQueries.find((q) =>
        q.sql.includes("UPDATE platform_integrations_config"),
      );
      expect(updateCall).toBeDefined();
      const savedProviders = JSON.parse(String(updateCall!.params[0])) as Array<{
        apiKeys: string[];
      }>;
      expect(savedProviders[0]!.apiKeys).toEqual([keys[1], keys[2], keys[3], keys[4]]);
      // llm_api_key синхронизирован на новый первый ключ (keys[1])
      expect(updateCall!.params[1]).toBe(true);
      expect(updateCall!.params[2]).toBe(keys[1]);
    });

    it("updateIntegrationsConfig deletes middle keys and deduplicates without restoring deleted keys", async () => {
      const keys = makeFakeKeys(4);
      const newKey = "AIzaSyBrandNewKey00000000000000099";
      mockDbRowRef.row = {
        id: "default",
        llm_providers: [
          {
            id: "prov-gemini",
            name: "Google Gemini",
            providerType: "gemini",
            baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
            apiKeys: keys,
            chatModel: "gemini-3.5-flash-lite",
            embeddingModel: "gemini-embedding-001",
            isActive: true,
            isDefault: true,
          },
        ],
      };

      const service = new PlatformConfigService();
      // Пользователь удалил keys[1], оставил [0, 2, 3] и добавил newKey + дубликат newKey
      await service.updateIntegrationsConfig({
        llmProviders: [
          {
            id: "prov-gemini",
            name: "Google Gemini",
            providerType: "gemini",
            baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
            apiKeys: [
              maskApiKey(keys[0]!),
              maskApiKey(keys[2]!),
              maskApiKey(keys[3]!),
              newKey,
              newKey,
            ],
            keyFingerprints: [
              getApiKeyFingerprint(keys[0]!),
              getApiKeyFingerprint(keys[2]!),
              getApiKeyFingerprint(keys[3]!),
              null,
              null,
            ],
            chatModel: "gemini-3.5-flash-lite",
            embeddingModel: "gemini-embedding-001",
            isActive: true,
            isDefault: true,
          },
        ],
      });

      const insertCall = mockTxQueries.find((q) =>
        q.sql.includes("INSERT INTO platform_integrations_config"),
      );
      expect(insertCall).toBeDefined();
      const savedProviders = JSON.parse(String(insertCall!.params[10])) as Array<{
        apiKeys: string[];
      }>;
      expect(savedProviders[0]!.apiKeys).toEqual([keys[0], keys[2], keys[3], newKey]);
    });

    it("verifyProviderKeys checks key #15 accurately, rejects non-ASCII without crashing fetch, and treats 429 as rate_limited", async () => {
      const keys = makeFakeKeys(20);
      mockDbRowRef.row = {
        id: "default",
        llm_providers: [
          {
            id: "prov-gemini",
            name: "Google Gemini",
            providerType: "gemini",
            baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
            apiKeys: keys,
            chatModel: "gemini-3.5-flash-lite",
            embeddingModel: "gemini-embedding-001",
            isActive: true,
            isDefault: true,
          },
        ],
      };

      const fetchMock = vi.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
        const auth = init?.headers?.Authorization ?? "";
        if (auth === `Bearer ${keys[15]}`) {
          return new Response(JSON.stringify({ data: [{ id: "gemini-3.5-flash-lite" }] }), {
            status: 200,
          });
        }
        if (auth === "Bearer AIzaSyRateLimitedKey1234567890") {
          return new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), {
            status: 429,
          });
        }
        return new Response(JSON.stringify({ error: { message: "API key not valid" } }), {
          status: 401,
        });
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      try {
        const service = new PlatformConfigService();

        // 1. Одиночная проверка ключа #15 (в payload index=0, но fingerprint от keys[15])
        const singleRes = await service.verifyProviderKeys({
          providerId: "prov-gemini",
          keys: [maskApiKey(keys[15]!)],
          keyFingerprints: [getApiKeyFingerprint(keys[15]!)],
        });
        expect(singleRes.results[0]?.status).toBe("valid");
        expect(fetchMock).toHaveBeenCalledWith(
          expect.stringContaining("/models"),
          expect.objectContaining({
            headers: { Authorization: `Bearer ${keys[15]}` },
          }),
        );

        // 2. Проверка не-ASCII строки с кириллицей (не должна ронять undici fetch) и HTTP 429
        fetchMock.mockClear();
        const batchRes = await service.verifyProviderKeys({
          providerId: "prov-gemini",
          keys: [
            "genadich2030@gmail.com Abrakadabra варя",
            "AIzaSyRateLimitedKey1234567890",
          ],
        });
        expect(batchRes.results[0]?.status).toBe("invalid");
        expect(batchRes.results[0]?.statusCode).toBe(400);
        expect(batchRes.results[1]?.status).toBe("rate_limited");
        expect(batchRes.results[1]?.isTemporary).toBe(true);
        expect(batchRes.summary.invalid).toBe(1);
        expect(batchRes.summary.rateLimited).toBe(1);
        // Для не-ASCII строки fetch вообще не должен был вызываться
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });
});
