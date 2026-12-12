export const YANDEX_DEFAULT_GOALS = [
  { name: "Лид (CRM)", identifier: "lead" },
  { name: "Продажа (CRM)", identifier: "purchase" },
  { name: "Чат на сайте", identifier: "chat" },
  { name: "Telegram", identifier: "telegram" },
  { name: "WhatsApp", identifier: "whatsapp" },
  { name: "VK", identifier: "vk" },
  { name: "MAX", identifier: "max" },
] as const;

/**
 * Создаёт отсутствующие базовые JS/офлайн-цели в счётчике Яндекс.Метрики.
 */
export async function ensureYandexDefaultGoals(
  counterId: string,
  oauthToken: string,
): Promise<string[]> {
  const headers = {
    Authorization: `OAuth ${oauthToken}`,
    "Content-Type": "application/json",
  };

  const createdGoals: string[] = [];
  const existingIdentifiers = new Set<string>();
  try {
    const goalsRes = await fetch(
      `https://api-metrika.yandex.net/management/v1/counter/${encodeURIComponent(counterId)}/goals`,
      { headers, signal: AbortSignal.timeout(6000) },
    );
    if (goalsRes.ok) {
      const goalsJson = (await goalsRes.json()) as {
        goals?: Array<{ conditions?: Array<{ url?: string }> }>;
      };
      for (const g of goalsJson.goals || []) {
        for (const cond of g.conditions || []) {
          if (cond.url) existingIdentifiers.add(cond.url);
        }
      }
    }
  } catch {
    // Продолжаем создание целей даже если список не удалось прочитать
  }

  for (const goal of YANDEX_DEFAULT_GOALS) {
    if (existingIdentifiers.has(goal.identifier)) continue;
    try {
      const createRes = await fetch(
        `https://api-metrika.yandex.net/management/v1/counter/${encodeURIComponent(counterId)}/goals`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            goal: {
              name: goal.name,
              type: "action",
              conditions: [{ type: "exact", url: goal.identifier }],
            },
          }),
          signal: AbortSignal.timeout(5000),
        },
      );
      if (createRes.ok) {
        createdGoals.push(goal.identifier);
      }
    } catch {
      // Игнорируем ошибку отдельной цели
    }
  }

  return createdGoals;
}
