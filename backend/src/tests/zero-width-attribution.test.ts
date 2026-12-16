import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db/client.js", () => ({
  query: vi.fn(async () => []),
  queryOne: vi.fn(async () => null),
}));

import { query, queryOne } from "../db/client.js";
import {
  AttributionMatcherService,
  computeTextSimilarity,
  namesMatch,
  type AnalyticsSessionMatchRow,
} from "../modules/analytics/attribution-matcher.service.js";
import {
  ZW_FRAME,
  ZW_ONE,
  ZW_ZERO,
  encodeZeroWidth,
  extractZeroWidth,
  generateZwToken,
  stripZeroWidth,
} from "../modules/analytics/zero-width.utils.js";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";

function makeSession(overrides: Partial<AnalyticsSessionMatchRow> = {}): AnalyticsSessionMatchRow {
  const now = new Date("2026-04-10T10:00:00.000Z");
  return {
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    tenant_id: TENANT_ID,
    session_token: "ref_session_01",
    ga_client_id: "123456.7890",
    ym_client_id: "1794309270387294568",
    yandexuid: null,
    gclid: null,
    yclid: null,
    fbclid: null,
    vkclid: null,
    utm_source: "yandex",
    utm_medium: "cpc",
    utm_campaign: "repair_msk",
    utm_content: null,
    utm_term: null,
    referrer: "https://yandex.ru/",
    page_url: "https://remtoua.ru/",
    channel_account_id: "22222222-2222-2222-2222-222222222222",
    messenger_type: "whatsapp",
    messenger_user_id: null,
    messenger_username: null,
    messenger_chat_id: null,
    status: "clicked",
    prechat_name: "Денис",
    prechat_phone: null,
    prechat_lead_code: "vx-1a2b",
    prechat_message: "Здравствуйте, интересует ремонт перфоратора Bosch",
    zw_token: "a1b2c3",
    ab_variant: null,
    is_pasted: false,
    has_url: false,
    clicked_at: now,
    created_at: now,
    ...overrides,
  };
}

describe("Zero-Width Steganography Utils", () => {
  it("encodes and extracts hex token round-trip while preserving text and ZWJ emoji", () => {
    const token = generateZwToken();
    expect(token).toMatch(/^[0-9a-f]{6}$/);

    const hidden = encodeZeroWidth(token);
    expect(hidden.startsWith(ZW_FRAME)).toBe(true);
    expect(hidden.endsWith(ZW_FRAME)).toBe(true);
    expect(hidden.length).toBe(26);
    expect([...hidden.slice(1, -1)].every((ch) => ch === ZW_ZERO || ch === ZW_ONE)).toBe(true);

    const payloadText = `Здравствуйте, подскажите цену 👨‍👩‍👧${hidden}`;
    expect(extractZeroWidth(payloadText)).toBe(token);
    expect(stripZeroWidth(payloadText)).toBe("Здравствуйте, подскажите цену 👨‍👩‍👧");
  });

  it("does not misinterpret ordinary ZWJ emoji or empty inputs as zero-width token", () => {
    const plain = "Привет 👨‍👩‍👧 хотите оформить заявку?";
    expect(extractZeroWidth(plain)).toBeNull();
    expect(stripZeroWidth(plain)).toBe(plain);
    expect(extractZeroWidth(null)).toBeNull();
    expect(extractZeroWidth("")).toBeNull();
  });
});

describe("Text Similarity and Person Name Matching", () => {
  it("computes high similarity for identical and slightly edited messages", () => {
    const original = "Добрый день, нужно отремонтировать болгарку Makita!";
    const slightlyEdited = "Добрый день нужно отремонтировать болгарку макита";
    expect(computeTextSimilarity(original, original)).toBe(1);
    expect(computeTextSimilarity(original, slightlyEdited)).toBeGreaterThanOrEqual(0.75);
    expect(computeTextSimilarity(original, "Совсем другой вопрос про доставку")).toBeLessThan(0.5);
  });

  it("matches Russian diminutives and Cyrillic/Latin transliterations", () => {
    expect(namesMatch("Дэн", ["Денис"])).toBe(true);
    expect(namesMatch("Дэн", ["Denis Ivanov"])).toBe(true);
    expect(namesMatch("Иван", ["Ivan"])).toBe(true);
    expect(namesMatch("Саша", ["Александр Петров"])).toBe(true);
    expect(namesMatch("Саша", ["Alexander"])).toBe(true);
    expect(namesMatch("Елена", ["Мария Сидорова"])).toBe(false);
    expect(namesMatch("Посетитель", ["Иван"])).toBe(false);
  });
});

describe("AttributionMatcherService (4-level cascade)", () => {
  const matcher = new AttributionMatcherService();
  const mockedQuery = vi.mocked(query);
  const mockedQueryOne = vi.mocked(queryOne);

  beforeEach(() => {
    mockedQuery.mockReset();
    mockedQuery.mockResolvedValue([]);
    mockedQueryOne.mockReset();
    mockedQueryOne.mockResolvedValue(null);
  });

  it("Level 1a: matches by Zero-Width token and cleans message text", async () => {
    const zwToken = "f0e1d2";
    const session = makeSession({ zw_token: zwToken });
    mockedQueryOne.mockResolvedValueOnce(session);

    const result = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "whatsapp",
      text: `Хочу ремонт дрели${encodeZeroWidth(zwToken)}`,
      externalUserId: "79991112233",
      now: new Date("2026-04-10T10:00:45.000Z"),
    });

    expect(result).not.toBeNull();
    expect(result?.matchMethod).toBe("zw_token");
    expect(result?.matchConfidence).toBe(1);
    expect(result?.delaySeconds).toBe(45);
    expect(result?.cleanedText).toBe("Хочу ремонт дрели");
    expect(mockedQuery).toHaveBeenCalledTimes(1);
  });

  it("Level 1b/c/d/e: matches by start_token, lead_code, bot_start_user, and phone_exact", async () => {
    // 1. start_token
    const startSession = makeSession({ session_token: "ref_abc999" });
    mockedQueryOne.mockResolvedValueOnce(startSession);
    const startRes = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "telegram",
      text: "/start ref_abc999",
    });
    expect(startRes?.matchMethod).toBe("start_token");

    // 2. lead_code
    mockedQueryOne.mockReset();
    const leadSession = makeSession({ prechat_lead_code: "vx-9z1k" });
    mockedQueryOne.mockResolvedValueOnce(leadSession);
    const leadRes = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "whatsapp",
      text: "Привет! (код: vx-9z1k)",
    });
    expect(leadRes?.matchMethod).toBe("lead_code");

    // 3. bot_start_user (no ref_ in text, externalUserId matches previously opened /start session)
    mockedQueryOne.mockReset();
    const botSession = makeSession({
      messenger_type: "telegram",
      messenger_user_id: "tg_user_42",
      status: "opened",
    });
    mockedQueryOne.mockResolvedValueOnce(botSession);
    const botRes = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "telegram",
      text: "Подскажите по ценам",
      externalUserId: "tg_user_42",
    });
    expect(botRes?.matchMethod).toBe("bot_start_user");

    // 4. phone_exact (with externalUserId query returning null first, then phone query matching)
    mockedQueryOne.mockReset();
    const phoneSession = makeSession({ prechat_phone: "+7 (926) 555-44-33" });
    mockedQueryOne.mockResolvedValueOnce(null).mockResolvedValueOnce(phoneSession);
    const phoneRes = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "whatsapp",
      text: "Здравствуйте",
      externalUserId: "79265554433",
      senderPhone: "89265554433",
    });
    expect(phoneRes?.matchMethod).toBe("phone_exact");
  });

  it("Level 2: matches by text similarity within 10 min and ignores generic greetings", async () => {
    const now = new Date("2026-04-10T10:02:00.000Z");
    const clickedAt = new Date("2026-04-10T10:00:00.000Z");

    const session = makeSession({
      messenger_type: "max",
      prechat_message: "Нужна замена щёток на УШМ Bosch 125",
      prechat_name: "Алексей",
      clicked_at: clickedAt,
      created_at: clickedAt,
    });

    // Сначала проверяем, что generic greeting не даёт ложной склейки по тексту (попадёт только если имя/окно пройдёт, здесь ставим 2 кандидатов с другим именем)
    const otherSession = makeSession({
      id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      messenger_type: "max",
      prechat_message: "Привет",
      prechat_name: "Олег",
      clicked_at: clickedAt,
      created_at: clickedAt,
    });

    mockedQuery.mockResolvedValueOnce([session, otherSession]);
    const genericRes = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "max",
      text: "Привет",
      senderName: "Сергей",
      now,
    });
    expect(genericRes).toBeNull();

    // Теперь отправляем осмысленный текст с небольшой опечаткой
    mockedQuery.mockReset();
    mockedQuery.mockResolvedValueOnce([otherSession, session]).mockResolvedValueOnce([]);
    const textRes = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "max",
      text: "Нужна замена щеток на УШМ Bosch 125!",
      senderName: "User",
      now,
    });
    expect(textRes?.matchMethod).toBe("text_similarity");
    expect(textRes?.session.id).toBe(session.id);
    expect(textRes?.matchConfidence).toBeGreaterThanOrEqual(0.9);
  });

  it("Level 3: matches MAX inbound by sender name + time window when text was modified", async () => {
    const now = new Date("2026-04-10T10:01:30.000Z");
    const clickedAt = new Date("2026-04-10T10:00:00.000Z");

    const session = makeSession({
      id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
      messenger_type: "max",
      prechat_name: "Дэн",
      prechat_message: "Сколько стоит диагностика?",
      clicked_at: clickedAt,
      created_at: clickedAt,
    });

    mockedQuery.mockResolvedValueOnce([session]).mockResolvedValueOnce([]);
    const res = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "max",
      text: "Отправил в МАКС новый текст вопроса про запчасти",
      firstName: "Денис",
      lastName: "Смирнов",
      now,
    });

    expect(res).not.toBeNull();
    expect(res?.matchMethod).toBe("name_time_window");
    expect(res?.matchConfidence).toBe(0.94);
    expect(res?.session.id).toBe("cccccccc-cccc-cccc-cccc-cccccccccccc");
  });

  it("Level 4: matches unique click within 3 min, and rejects ambiguous 2+ clicks or mismatched names", async () => {
    const now = new Date("2026-04-10T10:02:00.000Z");
    const clickedAt = new Date("2026-04-10T10:00:30.000Z");

    // Случай 1: 1 уникальный клик <= 3 мин, отправитель без имени ("Посетитель") -> склейка time_window_unique
    const singleSession = makeSession({
      id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
      messenger_type: "max",
      prechat_name: "Егор",
      prechat_message: "Вопрос с сайта",
      clicked_at: clickedAt,
      created_at: clickedAt,
    });
    mockedQuery.mockResolvedValueOnce([singleSession]).mockResolvedValueOnce([]);
    const uniqueRes = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "max",
      text: "Совершенно другое сообщение",
      senderName: "Гость",
      now,
    });
    expect(uniqueRes?.matchMethod).toBe("time_window_unique");
    expect(uniqueRes?.matchConfidence).toBe(0.85);

    // Случай 2: 1 клик <= 3 мин, но имена явно разных людей ("Егор" vs "Мария") -> отказ
    mockedQuery.mockReset();
    mockedQuery.mockResolvedValueOnce([singleSession]);
    const conflictNameRes = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "max",
      text: "Совершенно другое сообщение",
      firstName: "Мария",
      now,
    });
    expect(conflictNameRes).toBeNull();

    // Случай 3: 2 клика в окне 3 минут -> неоднозначно -> отказ
    const secondSession = makeSession({
      id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
      messenger_type: "max",
      prechat_name: "Антон",
      prechat_message: "Второй вопрос",
      clicked_at: clickedAt,
      created_at: clickedAt,
    });
    mockedQuery.mockReset();
    mockedQuery.mockResolvedValueOnce([singleSession, secondSession]);
    const ambiguousRes = await matcher.matchInboundToSession(TENANT_ID, {
      messengerType: "max",
      text: "Совершенно другое сообщение",
      senderName: "Гость",
      now,
    });
    expect(ambiguousRes).toBeNull();
  });
});
