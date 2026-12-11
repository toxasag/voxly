import { describe, it } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/test";
process.env.JWT_SECRET = "channel-links-test-jwt-secret-123456789";

import { ChannelLinksService, normalizeMaxUrl } from "../modules/channels/channel-links.service.js";

describe("ChannelLinksService", () => {
  const service = new ChannelLinksService();

  it("resolves Telegram Bot links with /start support", () => {
    const links = service.resolveAccountLinks({
      id: "11111111-1111-1111-1111-111111111111",
      channel: "telegram_bot",
      external_id: "@voxly_sales_bot",
      label: "Sales Bot",
    });

    assert.equal(links.accountType, "bot");
    assert.equal(links.cleanIdentifier, "voxly_sales_bot");
    assert.equal(links.directUrl, "https://t.me/voxly_sales_bot");
    assert.ok(links.trackingUrl.includes("/to/11111111-1111-1111-1111-111111111111"));

    const customLinks = service.resolveAccountLinks(
      {
        id: "11111111-1111-1111-1111-111111111111",
        channel: "telegram_bot",
        external_id: "@voxly_sales_bot",
        label: "Sales Bot",
      },
      { startTag: "promo2026" },
    );
    assert.equal(customLinks.directUrl, "https://t.me/voxly_sales_bot?start=promo2026");
  });

  it("resolves Telegram MTProto user account with greeting text", () => {
    const links = service.resolveAccountLinks(
      {
        id: "22222222-2222-2222-2222-222222222222",
        channel: "telegram",
        external_id: "@artem_manager",
        label: "Artem",
        has_session: true,
      },
      { text: "Здравствуйте! Хочу консультацию" },
    );

    assert.equal(links.accountType, "user_api");
    assert.equal(links.cleanIdentifier, "artem_manager");
    assert.ok(links.directUrl.includes("https://t.me/artem_manager?text="));
    assert.ok(decodeURIComponent(links.directUrl).includes("Здравствуйте! Хочу консультацию"));
  });

  it("normalizes WhatsApp Russian 8-prefix phone numbers and formats direct link", () => {
    const links = service.resolveAccountLinks(
      {
        id: "33333333-3333-3333-3333-333333333333",
        channel: "whatsapp",
        external_id: "8 (926) 123-45-67",
        label: "WhatsApp Support",
      },
      { text: "Привет!" },
    );

    assert.equal(links.accountType, "whatsapp");
    assert.equal(links.cleanIdentifier, "79261234567");
    assert.equal(links.directUrl, `https://wa.me/79261234567?text=${encodeURIComponent("Привет!")}`);
  });

  it("resolves MAX messenger direct link", () => {
    const links = service.resolveAccountLinks({
      id: "44444444-4444-4444-4444-444444444444",
      channel: "max",
      external_id: "company_max_id",
      label: "MAX Official",
    });

    assert.equal(links.accountType, "max");
    assert.equal(links.cleanIdentifier, "company_max_id");
    assert.equal(links.directUrl, "https://max.ru/company_max_id");
  });

  it("builds destination deep links with tracking tokens and lead codes", () => {
    // 1. Bot receives /start with sessionToken
    const botDeep = service.buildDestinationDeepLink(
      {
        channel: "telegram_bot",
        external_id: "sales_bot",
        credentials: { botToken: "xyz" },
      },
      {
        sessionToken: "ref_123456abcdef",
        prechatLeadCode: "vx-7a9f",
      },
    );
    assert.equal(botDeep, "https://t.me/sales_bot?start=ref_123456abcdef");

    // 2. WhatsApp receives pre-filled message with lead code
    const waDeep = service.buildDestinationDeepLink(
      {
        channel: "whatsapp",
        external_id: "79990001122",
      },
      {
        sessionToken: "ref_123456abcdef",
        prechatLeadCode: "vx-7a9f",
        text: "Добрый день!",
      },
    );
    assert.ok(waDeep.includes("https://wa.me/79990001122?text="));
    assert.ok(decodeURIComponent(waDeep).includes("Добрый день! (код: vx-7a9f)"));
  });

  it("normalizes MAX profile URLs and rejects bare numeric user IDs", () => {
    assert.equal(normalizeMaxUrl("https://max.ru/u/test_hash"), "https://max.ru/u/test_hash");
    assert.equal(normalizeMaxUrl("max.ru/u/test_hash"), "https://max.ru/u/test_hash");
    assert.equal(normalizeMaxUrl("u/test_hash"), "https://max.ru/u/test_hash");
    assert.equal(normalizeMaxUrl("@company_max"), "https://max.ru/company_max");
    assert.equal(normalizeMaxUrl("254468389"), null);
    assert.equal(normalizeMaxUrl("id505030516451_bot"), null);
    assert.equal(normalizeMaxUrl(""), null);
  });

  it("resolves MAX directUrl from cred_max_link and returns empty directUrl for bare numeric external_id", () => {
    const withCredLink = service.resolveAccountLinks({
      id: "55555555-5555-5555-5555-555555555555",
      channel: "max",
      external_id: "254468389",
      cred_max_link: "https://max.ru/u/test_hash",
      label: "MAX Personal",
    });
    assert.equal(withCredLink.accountType, "max");
    assert.equal(withCredLink.directUrl, "https://max.ru/u/test_hash");

    const numericOnly = service.resolveAccountLinks({
      id: "66666666-6666-6666-6666-666666666666",
      channel: "max",
      external_id: "254468389",
      label: "MAX Without Link",
    });
    assert.equal(numericOnly.accountType, "max");
    assert.equal(numericOnly.directUrl, "");
  });

  it("builds MAX destination deep link without ?start= for personal max.ru/u/ and with ?start= for max_bot", () => {
    const personalDeep = service.buildDestinationDeepLink(
      {
        channel: "max",
        external_id: "254468389",
        cred_max_link: "https://max.ru/u/test_hash",
      },
      {
        sessionToken: "ref_123456abcdef",
        prechatLeadCode: "vx-7a9f",
      },
    );
    assert.equal(personalDeep, "https://max.ru/u/test_hash");

    const botDeep = service.buildDestinationDeepLink(
      {
        channel: "max_bot",
        external_id: "company_max_bot",
      },
      {
        sessionToken: "ref_123456abcdef",
        prechatLeadCode: "vx-7a9f",
      },
    );
    assert.equal(botDeep, "https://max.ru/company_max_bot?start=ref_123456abcdef");
  });
});
