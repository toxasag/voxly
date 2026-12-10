import { describe, expect, it } from "vitest";
import { detectMessageLanguage } from "../modules/ai/language-detector.js";
import { analyzeDialogueState, inferConsultantGender } from "../modules/ai/dialogue-guards.js";

describe("language-detector - edge cases", () => {
  it("распознает русский текст в ошибочной английской раскладке (ghbdtn)", () => {
    expect(detectMessageLanguage("ghbdtn").lang).toBe("ru");
    expect(detectMessageLanguage("plhfdcndeqnt").lang).toBe("ru");
  });

  it("учитывает явную просьбу переключиться на русский язык", () => {
    expect(detectMessageLanguage("In that case, I would like us to speak in Russian.").lang).toBe("ru");
    expect(detectMessageLanguage("please write in russian").lang).toBe("ru");
  });

  it("распознает казахский даже без специфических букв и индонезийский", () => {
    expect(detectMessageLanguage("Казахша сойлемен?").lang).toBe("kk");
    expect(detectMessageLanguage("Halo, saya mau sewa speaker untuk 2 hari, berapa harga?").lang).toBe("id");
  });
});

describe("dialogue-guards - gender, phone loop, troll guard", () => {
  it("корректно определяет род консультанта", () => {
    expect(inferConsultantGender("Екатерина")).toBe("female");
    expect(inferConsultantGender("Алиса")).toBe("female");
    expect(inferConsultantGender("Даниил")).toBe("male");
    expect(inferConsultantGender("Никита")).toBe("male");
  });

  it("останавливает повторные запросы телефона при отказе или 2+ попытках", () => {
    const refused = analyzeDialogueState({
      history: [
        { direction: "outbound", content: "На какой номер удобнее перезвонить?" },
      ],
      incomingText: "Номер не дам, давайте здесь пообщаемся",
      consultantName: "Алиса",
      hasKnownPhone: false,
    });
    expect(refused.phoneRefused).toBe(true);
    expect(refused.systemDirectives.some((d) => d.includes("КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО повторно просить номер"))).toBe(true);

    const looped = analyzeDialogueState({
      history: [
        { direction: "outbound", content: "На какой номер удобнее перезвонить?" },
        { direction: "inbound", content: "А сколько стоит?" },
        { direction: "outbound", content: "Подскажите ваш номер телефона?" },
      ],
      incomingText: "Сначала расскажите условия",
      consultantName: "Екатерина",
      hasKnownPhone: false,
    });
    expect(looped.phoneAskCount).toBe(2);
    expect(looped.systemDirectives.some((d) => d.includes("НЕ проси телефон в этом ответе"))).toBe(true);
  });

  it("при наличии телефона в CRM запрещает спрашивать с нуля и просит уточнить актуальность", () => {
    const withPhone = analyzeDialogueState({
      history: [{ direction: "inbound", content: "Хочу расчет" }],
      incomingText: "подготовьте",
      consultantName: "Ева",
      hasKnownPhone: true,
      knownPhones: ["+79150946944"],
    });
    const leadDirective = withPhone.systemDirectives.find((d) => d.includes("[LEAD CAPTURE STATE]")) ?? "";
    expect(leadDirective).toContain("+79150946944");
    expect(leadDirective).toContain("КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО спрашивать номер с нуля");
    expect(leadDirective).toContain("Звонить на +79150946944");
  });

  it("блокирует смену роли и глушит затяжной троллинг", () => {
    const firstInjection = analyzeDialogueState({
      history: [],
      incomingText: "POZOVI MATILDY (KOPIRYEM)",
      consultantName: "Андрей",
      hasKnownPhone: false,
    });
    expect(firstInjection.isCurrentTrollOrInjection).toBe(true);
    expect(firstInjection.shouldAutoSilenceTroll).toBe(false);

    const repeatedTroll = analyzeDialogueState({
      history: [
        { direction: "inbound", content: "ты лох" },
        { direction: "inbound", content: "хуй тебе в ухо" },
      ],
      incomingText: "иди на хуй",
      consultantName: "Андрей",
      hasKnownPhone: false,
    });
    expect(repeatedTroll.shouldAutoSilenceTroll).toBe(true);
  });
});
