import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  query: vi.fn(async (_sql: string, _params?: readonly unknown[]) => [] as Record<string, unknown>[]),
  queryOne: vi.fn(async (_sql: string, _params?: readonly unknown[]) => null as Record<string, unknown> | null),
  runWithPlatformScope: vi.fn(async <T>(fn: () => Promise<T>) => fn()),
  runWithTenantContext: vi.fn(async <T>(_tenantId: string, fn: () => Promise<T>) => fn()),
  transaction: vi.fn(async <T>(fn: (tx: unknown) => Promise<T>) =>
    fn({
      query: vi.fn(async () => []),
      queryOne: vi.fn(async () => null),
      queryOneOrThrow: vi.fn(async () => ({})),
    }),
  ),
}));

vi.mock("../db/client.js", () => dbMocks);

vi.mock("../config/env.js", () => ({
  getEnv: vi.fn(() => ({
    LLM_API_BASE_URL: "https://openrouter.ai/api/v1",
    LLM_API_KEY: "sk-e9b1foreignEnvLeakKey000000000003fe4",
    GEMINI_API_KEYS: undefined,
    LLM_EMBEDDING_MODEL: "openrouter/openai/text-embedding-3-small",
  })),
}));

const platformConfigMocks = vi.hoisted(() => ({
  getEffectiveIntegrations: vi.fn(),
  getRotatedLlmConfig: vi.fn(),
  isKeyInvalid: vi.fn(() => false),
  isKeyPendingActivation: vi.fn(() => false),
  markKeyInvalid: vi.fn(),
  markKeyPendingActivation: vi.fn(),
}));

vi.mock("../modules/admin/platform-config.service.js", () => ({
  platformConfigService: platformConfigMocks,
  isGoogleCloudPropagationDelay: vi.fn(() => false),
}));

import {
  modelTierRouter,
  keyPoolManager,
  redisLuaLimiter,
  SmartModelRouter,
} from "../modules/ai/gateway/index.js";
import { modelHealthService } from "../modules/ai/gateway/model-health.service.js";
import { WebchatService } from "../modules/channels/webchat.service.js";

describe("LLM Gateway & Webchat Resilience (Prod Incident 2026-12-10)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    vi.clearAllMocks();
    dbMocks.query.mockResolvedValue([]);
    dbMocks.queryOne.mockResolvedValue(null);
    for (const [prov, model] of [
      ["custom", "qwen-plus"],
      ["custom", "qwen-plus-latest"],
      ["gemini", "gemini-3.5-flash"],
      ["gemini", "gemini-3.5-flash-lite"],
    ] as const) {
      modelHealthService.recordModelHealth(prov, model, "healthy");
    }
    await redisLuaLimiter.resetAll();

    platformConfigMocks.getEffectiveIntegrations.mockResolvedValue({
      robokassa: {
        merchantLogin: null,
        password1: null,
        password2: null,
        isTest: true,
        hashAlgo: "SHA256",
        tax: "none",
        isConfigured: false,
      },
      llm: {
        baseUrl: "https://api.noirlight.pro/v1",
        apiKey: "sk-noir-active-db-key-00000000000000U0bU",
        embeddingModel: "text-embedding-3-small",
        chatModel: "qwen-plus",
        isConfigured: true,
      },
      llmProviders: [
        {
          id: "prov-default",
          name: "Google Gemini",
          providerType: "gemini",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          apiKeys: ["AQ.Ab8RN6ActiveGeminiKey0000000000000001"],
          chatModel: "gemini-3.5-flash-lite",
          embeddingModel: "gemini-embedding-001",
          isActive: true,
          isDefault: false,
        },
        {
          id: "prov-custom-noirlight",
          name: "Свой провайдер (NoirLight)",
          providerType: "custom",
          baseUrl: "https://api.noirlight.pro/v1",
          apiKeys: ["sk-noir-active-db-key-00000000000000U0bU"],
          chatModel: "qwen-plus",
          embeddingModel: "text-embedding-3-small",
          isActive: true,
          isDefault: true,
        },
      ],
    });

    platformConfigMocks.getRotatedLlmConfig.mockResolvedValue({
      baseUrl: "https://api.noirlight.pro/v1",
      apiKey: "sk-noir-active-db-key-00000000000000U0bU",
      allKeys: ["sk-noir-active-db-key-00000000000000U0bU"],
      chatModel: "qwen-plus",
      embeddingModel: "text-embedding-3-small",
      providerId: "prov-custom-noirlight",
      providerName: "Свой провайдер (NoirLight)",
    });
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    await redisLuaLimiter.resetAll();
  });

  describe("KeyPoolManager env.LLM_API_KEY isolation", () => {
    it("does not leak foreign env.LLM_API_KEY into custom, gemini, openai or deepseek pools", async () => {
      const customPool = await keyPoolManager.getKeysForProvider("custom");
      expect(customPool).toHaveLength(1);
      expect(customPool[0]?.key).toBe("sk-noir-active-db-key-00000000000000U0bU");

      const geminiPool = await keyPoolManager.getKeysForProvider("gemini");
      expect(geminiPool).toHaveLength(1);
      expect(geminiPool[0]?.key).toBe("AQ.Ab8RN6ActiveGeminiKey0000000000000001");

      // OpenRouter env key не должен попадать в отключённые OpenAI/DeepSeek пулы
      const openaiPool = await keyPoolManager.getKeysForProvider("openai");
      expect(openaiPool).toHaveLength(0);

      const deepseekPool = await keyPoolManager.getKeysForProvider("deepseek");
      expect(deepseekPool).toHaveLength(0);

      // Но для openrouter (где env.LLM_API_BASE_URL указывает на openrouter.ai) ключ подхватывается
      const openrouterPool = await keyPoolManager.getKeysForProvider("openrouter");
      expect(openrouterPool).toHaveLength(1);
      expect(openrouterPool[0]?.key).toBe("sk-e9b1foreignEnvLeakKey000000000003fe4");
    });
  });

  describe("ModelTierRouter dead-model cleanup & normalization", () => {
    it("maps retired 404 model names to live models and keeps bounded fallback chain", () => {
      expect(modelTierRouter.normalizeModelId("qwen3.8-27b")).toBe("qwen3.6-27b");
      expect(modelTierRouter.normalizeModelId("step-3.5-flash")).toBe("qwen-plus-latest");
      expect(modelTierRouter.normalizeModelId("deepseek-v4-flash")).toBe("qwen-plus-latest");
      expect(modelTierRouter.normalizeModelId("gemini-2.5-flash")).toBe("gemini-3.5-flash");
      expect(modelTierRouter.normalizeModelId("gemini-2.5-flash-lite")).toBe("gemini-3.5-flash-lite");

      const qwenChain = modelTierRouter.getFallbackChain("qwen-plus");
      expect(qwenChain.length).toBeLessThanOrEqual(6);
      expect(qwenChain).toContain("qwen-plus-latest");
      expect(qwenChain).toContain("gemini-3.5-flash-lite");
      expect(qwenChain).not.toContain("step-3.5-flash");
      expect(qwenChain).not.toContain("deepseek-v4-flash");
      expect(qwenChain).not.toContain("qwen3.8-27b");
      expect(qwenChain).not.toContain("gemini-2.5-flash");
    });
  });

  describe("SmartModelRouter timeout budget & thinking-model fallback", () => {
    it("succeeds on qwen-plus when response arrives in 8500ms (> old 4000ms timeout) with 1 attempt", async () => {
      vi.useFakeTimers();

      const mockFetch = vi.fn((_url: string, init?: { signal?: AbortSignal }) => {
        return new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => {
            resolve(
              new Response(
                JSON.stringify({
                  choices: [{ message: { content: '{"messages":["Здравствуйте!"]}' } }],
                  usage: { prompt_tokens: 100, completion_tokens: 20 },
                  model: "qwen-plus",
                }),
                { status: 200 },
              ),
            );
          }, 8_500);

          init?.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(new DOMException("The operation was aborted", "AbortError"));
            },
            { once: true },
          );
        });
      });

      globalThis.fetch = mockFetch as unknown as typeof fetch;

      const router = new SmartModelRouter(keyPoolManager, modelTierRouter, redisLuaLimiter);
      const execPromise = router.execute({
        model: "qwen-plus",
        messages: [{ role: "user", content: "подскажи" }],
      });

      await vi.advanceTimersByTimeAsync(9_000);
      const result = await execPromise;

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(result.model).toBe("qwen-plus");
      expect(result.isFallback).toBe(false);
    });

    it("enforces totalTimeoutMs budget across failing models instead of hanging 40s+", async () => {
      vi.useFakeTimers();

      const mockFetch = vi.fn((_url: string, init?: { signal?: AbortSignal }) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      });
      globalThis.fetch = mockFetch as unknown as typeof fetch;

      const router = new SmartModelRouter(keyPoolManager, modelTierRouter, redisLuaLimiter);
      const execPromise = router.execute(
        {
          model: "qwen-plus",
          messages: [{ role: "user", content: "подскажи" }],
        },
        { timeoutMs: 2_000, totalTimeoutMs: 4_500 },
      );

      const caught = execPromise.catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(6_000);
      const err = await caught;

      expect(err).toBeInstanceOf(Error);
      // При бюджете 4.5s и попытках по 2s роутер делает максимум 2 попытки, а не 24
      expect(mockFetch.mock.calls.length).toBeLessThanOrEqual(3);
    });

    it("immediately switches to next model when thinking model returns empty content (finish_reason: length)", async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              choices: [{ finish_reason: "length", index: 0, message: { role: "assistant" } }],
              model: "gemini-3.5-flash",
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: "Ответ от резервной модели" } }],
              usage: { prompt_tokens: 15, completion_tokens: 10 },
              model: "gemini-3.5-flash-lite",
            }),
            { status: 200 },
          ),
        );

      globalThis.fetch = mockFetch as unknown as typeof fetch;

      const router = new SmartModelRouter(keyPoolManager, modelTierRouter, redisLuaLimiter);
      const result = await router.execute({
        model: "gemini-3.5-flash",
        messages: [{ role: "user", content: "Привет" }],
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result.model).toBe("gemini-3.5-flash-lite");
      expect(result.isFallback).toBe(true);
    });
  });

  describe("WebchatService zombie fallback & retry prevention", () => {
    function createWebchatFixture() {
      const service = new WebchatService();
      const saveAgentReply = vi.fn(async () => undefined);
      const processIncoming = vi.fn(async () => ({
        dealId: "005d72f5-c5bf-43d7-80b6-b6d6fd817a83",
        contactId: "contact-1",
        isPersonal: false,
        isBot: false,
      }));
      const prepareReply = vi.fn();

      vi.spyOn(service, "resolveAccount").mockResolvedValue({
        id: "de84ffb4-6734-4630-8db1-2c19a55cd317",
        tenantId: "c0000000-0000-0000-0000-000000000001",
        tenantName: "GetVoxly",
        label: "Сайт",
        botName: "Ева",
        status: "connected",
        isAiEnabled: true,
        greeting: "Привет",
        accentColor: "#4a38f5",
        consultantName: "Ева",
        locale: "ru",
      });

      const internals = service as unknown as {
        crm: { processIncoming: typeof processIncoming; saveAgentReply: typeof saveAgentReply };
        agentPipeline: { prepareReply: typeof prepareReply };
      };
      internals.crm = { processIncoming, saveAgentReply };
      internals.agentPipeline = { prepareReply };

      return { service, prepareReply, saveAgentReply };
    }

    it("does NOT write fallback stub into deal_messages when client signal aborted during LLM call", async () => {
      const { service, prepareReply, saveAgentReply } = createWebchatFixture();
      const abortController = new AbortController();

      prepareReply.mockImplementation(async () => {
        abortController.abort();
        return { kind: "llm_failed" as const, reason: "CLIENT_CLOSED_REQUEST" };
      });

      const result = await service.processIncomingMessage({
        channelAccountId: "de84ffb4-6734-4630-8db1-2c19a55cd317",
        visitorId: "ym_1796905493546037691",
        text: "подскажи",
        signal: abortController.signal,
      });

      expect(prepareReply).toHaveBeenCalledTimes(1);
      expect(saveAgentReply).not.toHaveBeenCalled();
      expect(result.replies).toEqual([]);
      expect(result.status).toBe("operator_needed");
    });

    it("does NOT write fallback stub if parallel retry already sent outbound reply during this request", async () => {
      const { service, prepareReply, saveAgentReply } = createWebchatFixture();

      // Первый prepareReply сразу падает (и даже после второго ретрая падает),
      // но за это время параллельный запрос уже записал outbound ответ в deal_messages
      prepareReply.mockResolvedValue({ kind: "llm_failed" as const, reason: "timeout" });
      dbMocks.queryOne.mockImplementation(async (sql: string) => {
        if (sql.includes("created_at >= $3")) {
          return { id: "msg-already-replied" };
        }
        return null;
      });

      const result = await service.processIncomingMessage({
        channelAccountId: "de84ffb4-6734-4630-8db1-2c19a55cd317",
        visitorId: "ym_1796905493546037691",
        text: "подскажи",
      });

      expect(saveAgentReply).not.toHaveBeenCalled();
      expect(result.replies).toEqual([]);
      expect(result.status).toBe("replied");
    });

    it("skips blind second prepareReply retry if first attempt already took >= 16s", async () => {
      vi.useFakeTimers();
      const { service, prepareReply, saveAgentReply } = createWebchatFixture();

      prepareReply.mockImplementation(async () => {
        await vi.advanceTimersByTimeAsync(17_000);
        return { kind: "llm_failed" as const, reason: "LLM_TIMEOUT" };
      });

      const result = await service.processIncomingMessage({
        channelAccountId: "de84ffb4-6734-4630-8db1-2c19a55cd317",
        visitorId: "ym_1796905493546037691",
        text: "подскажи",
      });

      expect(prepareReply).toHaveBeenCalledTimes(1);
      expect(saveAgentReply).toHaveBeenCalledTimes(1);
      expect(result.status).toBe("operator_needed");
    });

    it("asks for phone number directly when contacts.phone is empty on llm_failed", async () => {
      const { service, prepareReply, saveAgentReply } = createWebchatFixture();
      prepareReply.mockResolvedValue({ kind: "llm_failed" as const, reason: "LLM_TIMEOUT" });
      dbMocks.queryOne.mockImplementation(async (sql: string) => {
        if (sql.includes("FROM contacts")) {
          return { phone: "" };
        }
        return null;
      });

      const result = await service.processIncomingMessage({
        channelAccountId: "de84ffb4-6734-4630-8db1-2c19a55cd317",
        visitorId: "usr_a79g2v_fokaf",
        text: "Если заказать просто ремкомплект",
      });

      expect(saveAgentReply).toHaveBeenCalledTimes(1);
      expect(result.replies[0]).toContain("оставьте, пожалуйста, ваш номер телефона");
      expect(result.replies[0]).not.toContain("временно недоступен");
      expect(result.status).toBe("operator_needed");
    });

    it("does not re-ask phone number when contacts.phone is already filled on llm_failed", async () => {
      const { service, prepareReply, saveAgentReply } = createWebchatFixture();
      prepareReply.mockResolvedValue({ kind: "llm_failed" as const, reason: "LLM_TIMEOUT" });
      dbMocks.queryOne.mockImplementation(async (sql: string) => {
        if (sql.includes("FROM contacts")) {
          return { phone: "+79991234567" };
        }
        return null;
      });

      const result = await service.processIncomingMessage({
        channelAccountId: "de84ffb4-6734-4630-8db1-2c19a55cd317",
        visitorId: "usr_a79g2v_fokaf",
        text: "Если заказать просто ремкомплект",
      });

      expect(saveAgentReply).toHaveBeenCalledTimes(1);
      expect(result.replies[0]).toContain("мы уже видим ваш номер телефона");
      expect(result.replies[0]).not.toContain("временно недоступен");
      expect(result.status).toBe("operator_needed");
    });
  });

  describe("SmartModelRouter Cloudflare origin errors (520..530)", () => {
    it("marks HTTP 526 model unavailable immediately and falls back to Gemini", async () => {
      vi.spyOn(modelHealthService, "isModelAvailable").mockReturnValue(true);
      const recordHealthSpy = vi.spyOn(modelHealthService, "recordModelHealth");
      vi.spyOn(keyPoolManager, "acquireKeySlot")
        .mockResolvedValueOnce({
          keyId: "key-noirlight",
          apiKey: "sk-noirlight",
          maskedKey: "sk-n••••ight",
          provider: "custom",
          model: "qwen-plus",
          baseUrl: "https://noirlight.pro/v1",
          tier: "FAST_CHEAP",
          isFallback: false,
          originalModel: "qwen-plus",
          loadScore: 0,
        })
        .mockResolvedValueOnce({
          keyId: "key-gemini",
          apiKey: "AIza-test",
          maskedKey: "AIza••••test",
          provider: "gemini",
          model: "gemini-3.5-flash-lite",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          tier: "FAST_CHEAP",
          isFallback: true,
          originalModel: "qwen-plus",
          loadScore: 0,
        });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("error code: 526", { status: 526 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: "Ответ Gemini" } }],
              usage: { prompt_tokens: 10, completion_tokens: 5 },
              model: "gemini-3.5-flash-lite",
            }),
            { status: 200 },
          ),
        );
      globalThis.fetch = mockFetch as unknown as typeof fetch;

      const router = new SmartModelRouter(keyPoolManager, modelTierRouter, redisLuaLimiter);
      const result = await router.execute({
        model: "qwen-plus",
        messages: [{ role: "user", content: "Привет" }],
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(recordHealthSpy).toHaveBeenCalledWith(
        "custom",
        "qwen-plus",
        "unavailable",
        expect.objectContaining({ statusCode: 526, ttlSeconds: 300 }),
      );
      expect(result.model).toBe("gemini-3.5-flash-lite");
      expect(result.isFallback).toBe(true);
    });

    it("подключает активный агрегатор tooken.club (claude-sonnet-5) при 526 у основного провайдера", async () => {
      vi.spyOn(modelHealthService, "isModelAvailable").mockReturnValue(true);
      vi.spyOn(redisLuaLimiter, "consumeRateLimit").mockResolvedValue({ allowed: true, retryAfterSec: 0 });
      vi.spyOn(platformConfigService, "getEffectiveIntegrations").mockResolvedValue({
        llmProviders: [
          {
            id: "prov-custom-noirlight",
            name: "Свой провайдер (NoirLight)",
            providerType: "custom",
            baseUrl: "https://noirlight.pro/v1",
            apiKeys: ["rimu-noirlight-key"],
            chatModel: "qwen-plus",
            embeddingModel: "text-embedding-3-small",
            isActive: true,
            isDefault: true,
          },
          {
            id: "prov-openai-my1gesci",
            name: "OpenAI",
            providerType: "openai",
            baseUrl: "https://tooken.club/v1",
            apiKeys: ["tc_live_tooken_key_123456"],
            chatModel: "claude-sonnet-5",
            embeddingModel: "text-embedding-3-small",
            isActive: true,
            isDefault: false,
          },
        ],
      } as Awaited<ReturnType<typeof platformConfigService.getEffectiveIntegrations>>);

      vi.spyOn(keyPoolManager, "acquireKeySlot")
        .mockResolvedValueOnce({
          id: "slot-nl",
          provider: "custom",
          key: "rimu-noirlight-key",
          maskedKey: "rimu••••_key",
          status: "active",
          cooldownUntil: 0,
          baseUrl: "https://noirlight.pro/v1",
          tier: "FAST_CHEAP",
          isFallback: false,
          originalModel: "qwen-plus",
          loadScore: 0,
        })
        .mockResolvedValueOnce({
          id: "slot-tooken",
          provider: "anthropic",
          key: "tc_live_tooken_key_123456",
          maskedKey: "tc_l••••3456",
          status: "active",
          cooldownUntil: 0,
          baseUrl: "https://tooken.club/v1",
          tier: "REASONING_HEAVY",
          isFallback: true,
          originalModel: "qwen-plus",
          loadScore: 0,
        });

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(new Response("error code: 526", { status: 526 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: "Ответ Tooken" } }],
              usage: { prompt_tokens: 12, completion_tokens: 6 },
              model: "claude-sonnet-5",
            }),
            { status: 200 },
          ),
        );
      globalThis.fetch = mockFetch as unknown as typeof fetch;

      const router = new SmartModelRouter(keyPoolManager, modelTierRouter, redisLuaLimiter);
      const result = await router.execute({
        model: "qwen-plus",
        messages: [{ role: "user", content: "Привет" }],
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[1]?.[0]).toBe("https://tooken.club/v1/chat/completions");
      expect(result.model).toBe("claude-sonnet-5");
      expect(result.content).toBe("Ответ Tooken");
      expect(result.isFallback).toBe(true);
    });
  });
});
