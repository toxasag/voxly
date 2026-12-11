import { describe, expect, it } from "vitest";
import { hashEmail, hashPhone } from "../modules/analytics/conversion-hash.utils.js";
import {
  FIRST_MESSAGE_CHANNEL_EVENTS,
  channelToFirstMessageEvent,
  hasLeadContactDetails,
} from "../modules/analytics/conversion-dispatcher.service.js";

describe("Analytics Conversion Hash Utils", () => {
  it("hashes email correctly with sha256 after trimming and lowercase", () => {
    const raw = "  Test.User@example.com ";
    const hashed = hashEmail(raw);
    expect(hashed).toBeDefined();
    expect(hashed).toHaveLength(64);
    // test.user@example.com sha256:
    // echo -n "test.user@example.com" | sha256sum
    expect(hashEmail("test.user@example.com")).toBe(hashed);
  });

  it("handles empty or invalid emails safely", () => {
    expect(hashEmail(null)).toBeNull();
    expect(hashEmail("")).toBeNull();
    expect(hashEmail("   ")).toBeNull();
  });

  it("hashes phone normalized without extra characters", () => {
    const phone1 = "+7 (999) 123-45-67";
    const phone2 = "79991234567";
    expect(hashPhone(phone1)).toBe(hashPhone(phone2));
    expect(hashPhone(phone1)).toHaveLength(64);
  });

  it("normalizes Russian 8 leading digit to 7", () => {
    const phoneWith8 = "8 (999) 123-45-67";
    const phoneWith7 = "+7 (999) 123-45-67";
    expect(hashPhone(phoneWith8)).toBe(hashPhone(phoneWith7));
  });
});

describe("Channel First-Message & Lead Eligibility Rules", () => {
  it("maps webchat to Chat and messengers to specific channel event names", () => {
    expect(channelToFirstMessageEvent("webchat")).toBe("Chat");
    expect(channelToFirstMessageEvent("telegram")).toBe("Telegram");
    expect(channelToFirstMessageEvent("telegram_bot")).toBe("Telegram");
    expect(channelToFirstMessageEvent("whatsapp")).toBe("WhatsApp");
    expect(channelToFirstMessageEvent("vk")).toBe("VK");
    expect(channelToFirstMessageEvent("max")).toBe("MAX");
    expect(channelToFirstMessageEvent("max_bot")).toBe("MAX");
    expect(channelToFirstMessageEvent(undefined)).toBe("Chat");
  });

  it("includes all channel first-message events in onFirstMessage rule set", () => {
    for (const ev of ["Chat", "Telegram", "WhatsApp", "VK", "MAX"]) {
      expect(FIRST_MESSAGE_CHANNEL_EVENTS.has(ev)).toBe(true);
    }
    expect(FIRST_MESSAGE_CHANNEL_EVENTS.has("Lead")).toBe(false);
    expect(FIRST_MESSAGE_CHANNEL_EVENTS.has("Purchase")).toBe(false);
  });

  it("requires phone or email to qualify for Lead conversion", () => {
    expect(hasLeadContactDetails({ phone: null, email: null })).toBe(false);
    expect(hasLeadContactDetails({ phone: "   ", email: "" })).toBe(false);
    expect(hasLeadContactDetails({ phone: "+66987403360", email: null })).toBe(true);
    expect(hasLeadContactDetails({ phone: null, email: "lead@vertexsiam.com" })).toBe(true);
  });
});
