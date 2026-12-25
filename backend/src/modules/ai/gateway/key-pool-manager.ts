import crypto from "node:crypto";
import { maskApiKey as maskApiKeyShared } from "../../../lib/mask.utils.js";
import { getEnv } from "../../../config/env.js";
import { platformConfigService } from "../../admin/platform-config.service.js";
import { redisLuaLimiter, getSecondsUntilUtcMidnight } from "./redis-lua-limiter.js";
import type { ModelLimits, AcquiredSlot, ProviderKeySlot } from "./gateway.types.js";

export function hashApiKey(key: string, provider = "llm"): string {
  const hash = crypto.createHash("sha256").update(key.trim()).digest("hex").slice(0, 8);
  return `${provider.slice(0, 2)}k_${hash}`;
}

export function maskApiKey(key: string): string {
  return maskApiKeyShared(key, 7);
}

export interface AcquireKeySlotOptions {
  tenantId?: string;
  estimatedTokens?: number;
  excludeKeyIds?: string[];
}

export class KeyPoolManager {
  constructor(private readonly limiter = redisLuaLimiter) {}

  /**
   * Сбор всех сконфигурированных ключей для указанного провайдера.
   * Источники:
   * 1. База данных платформы (platform_integrations_config.llmProviders)
   * 2. Переменные окружения (GEMINI_API_KEYS, OPENAI_API_KEYS, DEEPSEEK_API_KEYS, LLM_API_KEY)
   * 3. Тенант-специфичные настройки (при передаче tenantId)
   */
  async getKeysForProvider(provider: string, tenantId?: string): Promise<ProviderKeySlot[]> {
    const rawKeys: string[] = [];

    let hasActiveDbProviderKeys = false;
    let hasCustomGeminiBaseUrl = false;

    // 1. Читаем из платформенной конфигурации в БД
    try {
      const integrations = await platformConfigService.getEffectiveIntegrations();
      const isAggregatorGateway = (p: { providerType: string; baseUrl?: string }): boolean =>
        Boolean(
          p.baseUrl &&
            ((p.providerType === "openai" && !p.baseUrl.includes("api.openai.com")) ||
              (p.providerType === "openrouter" && p.baseUrl.includes("openrouter.ai"))),
        );

      const matchedProviders = integrations.llmProviders.filter((p) => {
        if (!p.isActive || !p.apiKeys || p.apiKeys.length === 0) return false;
        if (provider === "gemini") {
          return (
            p.providerType === "gemini" ||
            p.id.includes("gemini") ||
            (p.baseUrl && p.baseUrl.includes("googleapis.com")) ||
            isAggregatorGateway(p)
          );
        }
        if (provider === "openai") return p.providerType === "openai" || p.id.includes("openai") || (p.baseUrl && p.baseUrl.includes("openai.com"));
        if (provider === "deepseek") {
          return (
            p.providerType === "deepseek" ||
            p.id.includes("deepseek") ||
            (p.baseUrl && p.baseUrl.includes("deepseek.com")) ||
            isAggregatorGateway(p)
          );
        }
        if (provider === "anthropic") {
          return (p.providerType === "custom" && p.baseUrl.includes("anthropic")) || isAggregatorGateway(p);
        }
        if (provider === "openrouter") return p.providerType === "openrouter" || p.id.includes("openrouter") || (p.baseUrl && p.baseUrl.includes("openrouter.ai"));
        if (provider === "custom") return p.providerType === "custom" || p.id.includes("custom") || (p.baseUrl && p.baseUrl.includes("noirlight"));
        return p.providerType === provider || p.id === provider;
      });

      for (const prov of matchedProviders) {
        if (prov.apiKeys && prov.apiKeys.length > 0) {
          hasActiveDbProviderKeys = true;
          rawKeys.push(...prov.apiKeys);
          if (provider === "gemini" && prov.baseUrl && !prov.baseUrl.includes("googleapis.com")) {
            hasCustomGeminiBaseUrl = true;
          }
        }
      }

      if (!hasActiveDbProviderKeys) {
        const config = await platformConfigService.getRotatedLlmConfig();
        if (config) {
          const isMatch =
            (provider === "gemini" && (config.baseUrl.includes("googleapis.com") || config.providerId?.includes("gemini"))) ||
            (provider === "openai" && (config.baseUrl.includes("openai.com") || config.providerId?.includes("openai"))) ||
            (provider === "deepseek" && (config.baseUrl.includes("deepseek.com") || config.providerId?.includes("deepseek"))) ||
            (provider === "openrouter" && (config.baseUrl.includes("openrouter.ai") || config.providerId?.includes("openrouter"))) ||
            (provider === "custom" && (config.providerId?.includes("custom") || (config.baseUrl && config.baseUrl.includes("noirlight"))));
          if (isMatch) {
            if (config.allKeys && config.allKeys.length > 0) {
              rawKeys.push(...config.allKeys);
            } else if (config.apiKey) {
              rawKeys.push(config.apiKey);
            }
          }
        }
      }
    } catch {}

    // 2. Читаем из переменных окружения (только при строгом совпадении домена или отсутствии активного пула в БД)
    try {
      const env = getEnv();
      if (provider === "gemini" && env.GEMINI_API_KEYS) {
        rawKeys.push(...env.GEMINI_API_KEYS.split(/[\r\n,]+/).map((k) => k.trim()));
      }
      if (provider === "gemini" && env.LLM_API_KEY && (env.LLM_API_KEY.startsWith("AIza") || env.LLM_API_KEY.startsWith("AQ."))) {
        rawKeys.push(env.LLM_API_KEY.trim());
      }
      if (provider === "openai" && process.env.OPENAI_API_KEYS) {
        rawKeys.push(...process.env.OPENAI_API_KEYS.split(/[\r\n,]+/).map((k) => k.trim()));
      }
      if (provider === "deepseek" && process.env.DEEPSEEK_API_KEYS) {
        rawKeys.push(...process.env.DEEPSEEK_API_KEYS.split(/[\r\n,]+/).map((k) => k.trim()));
      }
      if (env.LLM_API_KEY && !rawKeys.includes(env.LLM_API_KEY.trim())) {
        // Не подмешиваем env.LLM_API_KEY в сторонние провайдеры (устраняет 401/ложные слоты для openai/deepseek/custom)
        const baseUrl = (env.LLM_API_BASE_URL || "").toLowerCase();
        const isKnownExternal =
          baseUrl.includes("googleapis.com") ||
          baseUrl.includes("openai.com") ||
          baseUrl.includes("deepseek.com") ||
          baseUrl.includes("openrouter.ai");
        const isMatch =
          (provider === "gemini" && baseUrl.includes("googleapis.com")) ||
          (provider === "openai" && baseUrl.includes("openai.com")) ||
          (provider === "deepseek" && baseUrl.includes("deepseek.com")) ||
          (provider === "openrouter" && baseUrl.includes("openrouter.ai")) ||
          (provider === "custom" && !hasActiveDbProviderKeys && Boolean(baseUrl) && !isKnownExternal);
        if (isMatch) {
          rawKeys.push(env.LLM_API_KEY.trim());
        }
      }
    } catch {
      if (!hasActiveDbProviderKeys && process.env.LLM_API_KEY) {
        rawKeys.push(process.env.LLM_API_KEY.trim());
      }
    }

    // Дедупликация и фильтрация мусорных/невалидных ключей (email, пароли, кириллица, пробелы)
    const isPlausibleApiKey = (k: string): boolean => {
      if (k.length < 12 || /[\s@]/.test(k) || !/^[\x21-\x7E]+$/.test(k)) return false;
      if (provider === "gemini") {
        if (k.startsWith("AIza") || k.startsWith("AQ.")) return true;
        return hasCustomGeminiBaseUrl && k.startsWith("sk-");
      }
      return true;
    };
    const uniqueRaw = Array.from(new Set(rawKeys.map((k) => k.trim()).filter(isPlausibleApiKey)));
    const validKeys = uniqueRaw.filter((k) => !platformConfigService.isKeyInvalid(k));

    // Карта провайдеров для привязки правильного baseUrl к слоту
    const keyMetaMap = new Map<string, { baseUrl?: string; providerId?: string }>();
    try {
      const integrations = await platformConfigService.getEffectiveIntegrations();
      for (const p of integrations.llmProviders) {
        if (p.apiKeys) {
          for (const k of p.apiKeys) {
            const clean = k.trim();
            if (clean && !keyMetaMap.has(clean)) {
              keyMetaMap.set(clean, { baseUrl: p.baseUrl, providerId: p.id });
            }
          }
        }
      }
    } catch {}

    return validKeys.map((key) => {
      const id = hashApiKey(key, provider);
      const meta = keyMetaMap.get(key);
      const isPending = platformConfigService.isKeyPendingActivation(key);

      return {
        id,
        provider,
        key,
        maskedKey: maskApiKey(key),
        status: isPending ? "cooldown" : "active",
        tenantId,
        cooldownUntil: isPending ? Date.now() + 90_000 : 0,
        cooldownReason: isPending ? "GOOGLE_IAM_PROPAGATION_PENDING" : undefined,
        loadScore: isPending ? 9999 : 0,
        baseUrl: meta?.baseUrl,
        providerId: meta?.providerId,
      };
    });
  }

  /**
   * Атомарный выбор наименее загруженного ключа (Least-Loaded) из пула для целевой модели.
   */
  async acquireKeySlot(
    provider: string,
    model: string,
    limits: ModelLimits,
    options: AcquireKeySlotOptions = {},
  ): Promise<AcquiredSlot | null> {
    const keys = await this.getKeysForProvider(provider, options.tenantId);
    if (keys.length === 0) {
      return null;
    }

    const estimatedTokens = options.estimatedTokens ?? 1000;
    const excluded = new Set(options.excludeKeyIds ?? []);

    interface CandidateSlot {
      slot: ProviderKeySlot;
      loadScore: number;
    }

    const availableCandidates: CandidateSlot[] = [];

    for (const keySlot of keys) {
      if (excluded.has(keySlot.id)) continue;

      // Атомарная проверка слота через Redis Lua скрипт
      const reservation = await this.limiter.reserveSlot(
        keySlot.id,
        provider,
        model,
        limits,
        estimatedTokens,
      );

      if (reservation.allowed) {
        availableCandidates.push({
          slot: keySlot,
          loadScore: reservation.loadScore,
        });
      }
    }

    if (availableCandidates.length === 0) {
      return null;
    }

    // Сортируем кандидатов по возрастанию индекса нагрузки (наименее нагруженный ключ первым)
    availableCandidates.sort((a, b) => a.loadScore - b.loadScore);
    const chosen = availableCandidates[0]!;

    return {
      keyId: chosen.slot.id,
      apiKey: chosen.slot.key,
      maskedKey: chosen.slot.maskedKey,
      provider,
      model,
      originalModel: model,
      tier: "FAST_CHEAP",
      isFallback: false,
      loadScore: chosen.loadScore,
      baseUrl: chosen.slot.baseUrl,
      providerId: chosen.slot.providerId,
    };
  }

  /**
   * Обработка ошибки превышения квоты (HTTP 429) с парсингом заголовков retry-after и x-ratelimit-reset.
   */
  async handleRateLimit(
    keyId: string,
    provider: string,
    model: string,
    headers: Headers,
    bodyText = "",
  ): Promise<number> {
    const retryAfterHeader = headers.get("retry-after");
    const resetRequestsHeader = headers.get("x-ratelimit-reset-requests");
    const resetHeader = headers.get("x-ratelimit-reset");

    let cooloffSeconds = 60;

    if (retryAfterHeader) {
      const parsedInt = parseInt(retryAfterHeader, 10);
      if (!Number.isNaN(parsedInt)) {
        cooloffSeconds = parsedInt;
      } else {
        // Парсинг HTTP Date
        const dateMs = Date.parse(retryAfterHeader);
        if (!Number.isNaN(dateMs)) {
          cooloffSeconds = Math.max(5, Math.ceil((dateMs - Date.now()) / 1000));
        }
      }
    } else if (resetRequestsHeader) {
      const parsed = parseFloat(resetRequestsHeader);
      if (!Number.isNaN(parsed)) cooloffSeconds = Math.ceil(parsed);
    } else if (resetHeader) {
      const parsed = parseFloat(resetHeader);
      if (!Number.isNaN(parsed)) {
        if (parsed > 1_000_000_000) {
          cooloffSeconds = Math.max(5, Math.ceil((parsed * 1000 - Date.now()) / 1000));
        } else {
          cooloffSeconds = Math.ceil(parsed);
        }
      }
    }

    const lowerBody = bodyText.toLowerCase();
    const isDaily =
      lowerBody.includes("per day") ||
      lowerBody.includes("requestsperday") ||
      lowerBody.includes("requests per day") ||
      lowerBody.includes("day limit") ||
      (lowerBody.includes("quota exceeded") && lowerBody.includes("day"));

    if (isDaily) {
      cooloffSeconds = getSecondsUntilUtcMidnight();
    } else {
      cooloffSeconds = Math.min(Math.max(cooloffSeconds, 10), 60); // 10s .. 60s
    }

    const reason = isDaily ? `DAILY_RPD_EXHAUSTED_${provider.toUpperCase()}` : "RATE_LIMIT_429";
    await this.limiter.setCooldown(keyId, model, cooloffSeconds, reason);

    return cooloffSeconds;
  }

  /**
   * Фиксация израсходованных токенов после успешного завершения запроса.
   */
  async reportUsage(keyId: string, model: string, actualTokens: number): Promise<void> {
    await this.limiter.recordTokens(keyId, model, actualTokens);
  }
}

export const keyPoolManager = new KeyPoolManager();
