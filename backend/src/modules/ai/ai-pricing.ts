// ---------------------------------------------------------------------------
// Тарификация вызовов ИИ.
//
// Единственное место, где токены превращаются в деньги. Каталог живёт на сервере,
// а не на фронтенде: цена — основание для списания с баланса, и клиент не должен
// иметь возможности её задать. Фронтенд получает готовые суммы.
//
// Все денежные величины — целые копейки. NUMERIC с плавающей точкой здесь
// недопустим: 0.1 + 0.2 ≠ 0.3, и остаток баланса со временем расходился бы с
// суммой операций.
// ---------------------------------------------------------------------------

export type AiModelId =
  | "qwen-plus"
  | "qwen-plus-latest"
  | "qwen3.6-27b"
  | "qwen-max"
  | "qwen-long"
  | "glm-5.3-flash-cc"
  | "deepseek-v3.2-guiji-cc"
  | "claude-sonnet-5"
  | "claude-haiku-5-5"
  | "gpt-5.5"
  | "gemini-3.8-flash"
  | "deepseek-v4.1-flash"
  | "glm-5.3-flash"
  | "qwen3.8-flash"
  | "glm-4.5"
  | "glm-5.3"
  | "qwen3.8-27b"
  | "qwen-omni-plus"
  | "nemotron-super"
  | "agnes-3.0-flash"
  | "gpt-4o"
  | "gpt-4o-mini"
  | "claude-sonnet-4"
  | "claude-opus-4"
  | "deepseek-v3"
  | "gemini-1.5-pro"
  | "gemini-3.5-flash"
  | "gemini-3.5-flash-lite"
  | "gemini-2.5-flash"
  | "gemini-2.5-pro"
  | (string & {});

export const AI_MODEL_IDS: readonly string[] = [
  "qwen-plus",
  "qwen-plus-latest",
  "qwen3.6-27b",
  "qwen-max",
  "qwen-long",
  "glm-5.3-flash-cc",
  "deepseek-v3.2-guiji-cc",
  "claude-sonnet-5",
  "claude-haiku-5-5",
  "gpt-5.5",
  "gemini-3.8-flash",
  "deepseek-v4.1-flash",
  "glm-5.3-flash",
  "qwen3.8-flash",
  "glm-4.5",
  "qwen3.8-27b",
  "glm-5.3",
  "qwen-omni-plus",
  "nemotron-super",
  "agnes-3.0-flash",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gpt-4o",
  "gpt-4o-mini",
  "claude-sonnet-4",
  "claude-opus-4",
  "deepseek-v3",
  "gemini-1.5-pro",
];

export interface AiModelPricing {
  id: AiModelId;
  label: string;
  provider: "openai" | "anthropic" | "deepseek" | "google" | "custom";
  contextWindow: number;
  /** Себестоимость входных токенов у провайдера, копеек за 1000 токенов. */
  costInPer1k: number;
  /** Себестоимость выходных токенов у провайдера, копеек за 1000 токенов. */
  costOutPer1k: number;
}

/**
 * Себестоимость в копейках за 1000 токенов.
 *
 * Значения соответствуют каталогу фронтенда (`lib/ai-bots/ai-bots.types.ts`),
 * переведённому из рублей в копейки: там 0.45 ₽ — это 45 копеек.
 */
export const AI_MODEL_CATALOG: Record<AiModelId, AiModelPricing> = {
  "qwen-plus": {
    id: "qwen-plus",
    label: "Qwen Plus (NoirLight) — Рекомендуемая",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "qwen-plus-latest": {
    id: "qwen-plus-latest",
    label: "Qwen Plus Latest (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "qwen3.6-27b": {
    id: "qwen3.6-27b",
    label: "Qwen 3.6 27B (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "qwen-max": {
    id: "qwen-max",
    label: "Qwen Max (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 20,
    costOutPer1k: 60,
  },
  "qwen-long": {
    id: "qwen-long",
    label: "Qwen Long (NoirLight)",
    provider: "custom",
    contextWindow: 256_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "glm-5.3-flash-cc": {
    id: "glm-5.3-flash-cc",
    label: "GLM 5.3 Flash (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "deepseek-v3.2-guiji-cc": {
    id: "deepseek-v3.2-guiji-cc",
    label: "DeepSeek V3.2 (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "claude-sonnet-5": {
    id: "claude-sonnet-5",
    label: "Claude Sonnet 5 (Tooken.club)",
    provider: "openai",
    contextWindow: 200_000,
    costInPer1k: 20,
    costOutPer1k: 60,
  },
  "claude-haiku-5-5": {
    id: "claude-haiku-5-5",
    label: "Claude Haiku 5.5 (Tooken.club)",
    provider: "openai",
    contextWindow: 200_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "gpt-5.5": {
    id: "gpt-5.5",
    label: "GPT-5.5 (Tooken.club)",
    provider: "openai",
    contextWindow: 128_000,
    costInPer1k: 15,
    costOutPer1k: 45,
  },
  "gemini-3.8-flash": {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    provider: "google",
    contextWindow: 1_000_000,
    costInPer1k: 10,
    costOutPer1k: 40,
  },
  "deepseek-v4.1-flash": {
    id: "deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash (Tooken.club)",
    provider: "openai",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "glm-5.3-flash": {
    id: "glm-5.3-flash",
    label: "GLM 5.3 Flash (Tooken.club)",
    provider: "openai",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "qwen3.8-flash": {
    id: "qwen3.8-flash",
    label: "Qwen 3.8 Flash (Tooken.club)",
    provider: "openai",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "glm-4.5": {
    id: "glm-4.5",
    label: "GLM 4.5 (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "qwen3.8-27b": {
    id: "qwen3.8-27b",
    label: "Qwen 3.8 27B (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "glm-5.3": {
    id: "glm-5.3",
    label: "GLM 5.3 (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 10,
    costOutPer1k: 30,
  },
  "qwen-omni-plus": {
    id: "qwen-omni-plus",
    label: "Qwen Omni Plus (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 20,
  },
  "nemotron-super": {
    id: "nemotron-super",
    label: "Nemotron Super (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 10,
    costOutPer1k: 30,
  },
  "agnes-3.0-flash": {
    id: "agnes-3.0-flash",
    label: "Agnes 3.0 Flash (NoirLight)",
    provider: "custom",
    contextWindow: 128_000,
    costInPer1k: 3,
    costOutPer1k: 10,
  },
  "gpt-4o": {
    id: "gpt-4o",
    label: "GPT-4o",
    provider: "openai",
    contextWindow: 128_000,
    costInPer1k: 45,
    costOutPer1k: 135,
  },
  "gpt-4o-mini": {
    id: "gpt-4o-mini",
    label: "GPT-4o mini",
    provider: "openai",
    contextWindow: 128_000,
    costInPer1k: 3,
    costOutPer1k: 11,
  },
  "claude-sonnet-4": {
    id: "claude-sonnet-4",
    label: "Claude Sonnet 4",
    provider: "anthropic",
    contextWindow: 200_000,
    costInPer1k: 27,
    costOutPer1k: 135,
  },
  "claude-opus-4": {
    id: "claude-opus-4",
    label: "Claude Opus 4",
    provider: "anthropic",
    contextWindow: 200_000,
    costInPer1k: 135,
    costOutPer1k: 675,
  },
  "deepseek-v3": {
    id: "deepseek-v3",
    label: "DeepSeek V3",
    provider: "deepseek",
    contextWindow: 64_000,
    costInPer1k: 2,
    costOutPer1k: 9,
  },
  "gemini-1.5-pro": {
    id: "gemini-1.5-pro",
    label: "Gemini 1.5 Pro",
    provider: "google",
    contextWindow: 1_000_000,
    costInPer1k: 11,
    costOutPer1k: 45,
  },
  "gemini-3.5-flash": {
    id: "gemini-3.5-flash",
    label: "Gemini 3.5 Flash",
    provider: "google",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 15,
  },
  "gemini-3.5-flash-lite": {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    provider: "google",
    contextWindow: 128_000,
    costInPer1k: 3,
    costOutPer1k: 10,
  },
  "gemini-2.5-flash": {
    id: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    provider: "google",
    contextWindow: 128_000,
    costInPer1k: 5,
    costOutPer1k: 15,
  },
  "gemini-2.5-pro": {
    id: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    provider: "google",
    contextWindow: 128_000,
    costInPer1k: 11,
    costOutPer1k: 45,
  },
};

export function isAiModelId(value: string): value is AiModelId {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 100) return false;
  return /^[a-zA-Z0-9._-]+$/.test(trimmed);
}

export interface AiChargeBreakdown {
  /** Себестоимость у провайдера, копейки. */
  providerCostKopecks: number;
  /** Сумма к списанию с арендатора с учётом наценки, копейки. */
  chargedKopecks: number;
}

/**
 * Считает себестоимость и сумму списания.
 *
 * Округление вверх (`ceil`) на итоговой сумме, а не на промежуточных: иначе
 * тысячи мелких вызовов по 0.4 копейки списывались бы как ноль, и расход ИИ был
 * бы бесплатным для арендатора при реальных затратах платформы.
 */
export function calculateAiCharge(input: {
  model: AiModelId | string;
  tokensIn: number;
  tokensOut: number;
  markupPercent: number;
}): AiChargeBreakdown {
  const pricing =
    (AI_MODEL_CATALOG as Record<string, AiModelPricing>)[input.model] ?? {
      id: input.model as AiModelId,
      label: input.model,
      provider: "google" as const,
      contextWindow: 128_000,
      costInPer1k: 5,
      costOutPer1k: 15,
    };

  const providerCost =
    (input.tokensIn / 1000) * pricing.costInPer1k +
    (input.tokensOut / 1000) * pricing.costOutPer1k;

  const charged = providerCost * (1 + input.markupPercent / 100);

  return {
    providerCostKopecks: Math.ceil(providerCost),
    // max(0): наценка ниже -100% запрещена на уровне БД, но отрицательная сумма
    // списания превратила бы расход в пополнение — страхуемся и здесь.
    chargedKopecks: Math.max(0, Math.ceil(charged)),
  };
}

/**
 * Сколько токенов остаётся при текущем балансе для заданной модели.
 *
 * Нужно интерфейсу: «12 400 ₽» само по себе не отвечает на вопрос, надолго ли
 * этого хватит. Оценка по соотношению 1:1 между входом и выходом — усреднение,
 * а не гарантия.
 */
export function estimateRemainingTokens(input: {
  balanceKopecks: number;
  model: AiModelId | string;
  markupPercent: number;
}): number {
  const pricing =
    (AI_MODEL_CATALOG as Record<string, AiModelPricing>)[input.model] ?? {
      id: input.model as AiModelId,
      label: input.model,
      provider: "google" as const,
      contextWindow: 128_000,
      costInPer1k: 5,
      costOutPer1k: 15,
    };
  const per1k = (pricing.costInPer1k + pricing.costOutPer1k) * (1 + input.markupPercent / 100);

  if (per1k <= 0) return 0;

  return Math.max(0, Math.floor((input.balanceKopecks / per1k) * 1000));
}

/** Копейки в рубли для отображения. Деление только на выходе из домена. */
export function kopecksToRubles(kopecks: number): number {
  return Math.round(kopecks) / 100;
}

export function rublesToKopecks(rubles: number): number {
  return Math.round(rubles * 100);
}
