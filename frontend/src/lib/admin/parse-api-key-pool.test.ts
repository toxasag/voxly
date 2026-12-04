import { describe, it, expect } from "vitest";
import { parseApiKeyBatch, sanitizeSingleApiKeyInput } from "./parse-api-key-pool";

describe("parseApiKeyBatch & sanitizeSingleApiKeyInput", () => {
  it("parses newline, CRLF, comma, semicolon, tab and pipe separated keys", () => {
    const k1 = "AIzaSyAlphaKey0000000000000000001";
    const k2 = "AIzaSyBetaKey00000000000000000002";
    const k3 = "AQ.Ab8RN6GammaKey0000000000000003";
    const k4 = "AQ.Ab8RN6DeltaKey0000000000000004";
    const k5 = "AIzaSyEpsilonKey00000000000000005";

    const raw = `\uFEFF${k1}\r\n${k2}, ${k3};${k4}\t${k5}|`;
    const res = parseApiKeyBatch(raw, "gemini");

    expect(res.keys).toEqual([k1, k2, k3, k4, k5]);
    expect(res.duplicatesRemoved).toBe(0);
    expect(res.skippedFragments).toBe(0);
  });

  it("extracts API keys from email+password+key lines and rejects emails/cyrillic from screenshot", () => {
    const validFromRow = "AQ.Ab8RN6IYILEp35KFRHwrp2RiTestValidKey";
    const validAiZa = "AIzaSyValidGoogleStudioKey1234567890";

    const raw = [
      "# Список аккаунтов Google",
      "genadich2031@gmail.com",
      `genadich2030@gmail.com Abrakadabraваря ${validFromRow}`,
      "genadich2030@gmail.com Abrakadaваря",
      `1. "${validAiZa}"`,
      `GEMINI_API_KEY='${validAiZa}'`,
      "Bearer sk-proj-OpenAiTestKeyValue1234567890abcdef",
      "AQ.Ab8R••••5X1Q",
    ].join("\n");

    const res = parseApiKeyBatch(raw, "gemini");

    expect(res.keys).toEqual([
      validFromRow,
      validAiZa,
      "sk-proj-OpenAiTestKeyValue1234567890abcdef",
    ]);
    expect(res.duplicatesRemoved).toBe(1); // дубль validAiZa
    expect(res.maskedIgnored).toBe(1); // AQ.Ab8R••••5X1Q
    expect(res.skippedFragments).toBeGreaterThan(0);
  });

  it("deduplicates against existing pool keys", () => {
    const existing = ["AIzaSyExistingKey0000000000000001"];
    const raw = [
      "AIzaSyExistingKey0000000000000001",
      "AIzaSyNewKey000000000000000000002",
      "AIzaSyNewKey000000000000000000002",
    ].join("\n");

    const res = parseApiKeyBatch(raw, "gemini", existing);
    expect(res.keys).toEqual(["AIzaSyNewKey000000000000000000002"]);
    expect(res.duplicatesRemoved).toBe(2);
  });

  it("sanitizes single API key input", () => {
    expect(sanitizeSingleApiKeyInput('  Bearer "AIzaSySingleKey1234567890" \u200B')).toBe(
      "AIzaSySingleKey1234567890",
    );
    expect(sanitizeSingleApiKeyInput("LLM_API_KEY='sk-test-1234567890123456'")).toBe(
      "sk-test-1234567890123456",
    );
  });
});
