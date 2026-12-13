import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnalyticsOAuthService,
  buildGoogleAdsConversionRows,
  formatGoogleAdsCsvTimeInZone,
  normalizeFeedSiteHost,
  renderGoogleAdsCsv,
  resolveGoogleAdsFeedOptions,
  resolveValidTimeZone,
  type GoogleAdsDealCandidateRow,
} from "../modules/analytics/analytics-oauth.service.js";

const mockTxQuery = vi.fn();

vi.mock("../db/client.js", () => ({
  withTenant: vi.fn(async (_tenantId: string, cb: (tx: { query: typeof mockTxQuery }) => Promise<unknown>) =>
    cb({ query: mockTxQuery }),
  ),
}));

describe("Universal Google Ads HTTPS CSV Feed", () => {
  const fixedNowMs = Date.parse("2026-12-13T16:00:00.000Z");

  beforeEach(() => {
    mockTxQuery.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("normalizes site hosts and validates IANA timezones with UTC fallback", () => {
    expect(normalizeFeedSiteHost("https://www.atlas10pro.site/relokant?gclid=123")).toBe(
      "atlas10pro.site",
    );
    expect(normalizeFeedSiteHost("atlas10pro.site/")).toBe("atlas10pro.site");
    expect(normalizeFeedSiteHost("https://maps3455.pro:8443/chat")).toBe("maps3455.pro");
    expect(normalizeFeedSiteHost("   ")).toBe("");

    expect(resolveValidTimeZone("Asia/Dubai")).toBe("Asia/Dubai");
    expect(resolveValidTimeZone("Europe/Moscow")).toBe("Europe/Moscow");
    expect(resolveValidTimeZone("America/New_York")).toBe("America/New_York");
    expect(resolveValidTimeZone("Invalid/Zone_Name")).toBe("UTC");
  });

  it("formats conversion timestamps accurately across timezones including DST", () => {
    expect(formatGoogleAdsCsvTimeInZone("2026-12-13T15:44:24.000Z", "Asia/Dubai")).toBe(
      "2026-12-13 19:44:24+0400",
    );
    expect(formatGoogleAdsCsvTimeInZone("2026-12-13T15:44:24.000Z", "Europe/Moscow")).toBe(
      "2026-12-13 18:44:24+0300",
    );
    expect(formatGoogleAdsCsvTimeInZone("2026-12-13T15:44:24.000Z", "UTC")).toBe(
      "2026-12-13 15:44:24+0000",
    );
    // DST checks for America/New_York (winter EST -0500 vs summer EDT -0400)
    expect(formatGoogleAdsCsvTimeInZone("2026-01-15T15:00:00.000Z", "America/New_York")).toBe(
      "2026-01-15 10:00:00-0500",
    );
    expect(formatGoogleAdsCsvTimeInZone("2026-07-15T15:00:00.000Z", "America/New_York")).toBe(
      "2026-07-15 11:00:00-0400",
    );
  });

  it("emits Chat, Lead, and Purchase milestones for webchat deals and only Lead/Purchase for web_form deals", () => {
    const candidates: GoogleAdsDealCandidateRow[] = [
      {
        deal_id: "deal-chat-won-1",
        gclid: "Cj0KCQiA_CHAT_WON",
        budget: "2500.50",
        currency: "RUB",
        is_won: true,
        stage_name: "Успешно реализовано",
        created_at: "2026-12-10T10:00:00.000Z",
        updated_at: "2026-12-12T12:00:00.000Z",
        closed_at: "2026-12-12T14:30:00.000Z",
        has_widget: true,
        contact_channel: "webchat",
        has_contact: true,
        webchat_inbound_count: 3,
        first_webchat_msg_at: "2026-12-10T10:00:05.000Z",
        first_lead_stage_at: "2026-12-10T10:05:00.000Z",
        won_stage_at: "2026-12-12T14:30:00.000Z",
        page_url: "https://www.atlas10pro.site/relokant",
      },
      {
        deal_id: "deal-form-lead-2",
        gclid: "Cj0KCQiA_FORM_LEAD",
        budget: "0",
        currency: "USD",
        is_won: false,
        stage_name: "Новый лид",
        created_at: "2026-12-13T11:00:00.000Z",
        updated_at: "2026-12-13T11:00:00.000Z",
        has_widget: false,
        contact_channel: "web_form",
        has_contact: true,
        webchat_inbound_count: 0,
        site_url: "https://www.atlas10pro.site/",
      },
      {
        deal_id: "deal-other-site-3",
        gclid: "Cj0KCQiA_OTHER_SITE",
        budget: "9900",
        currency: "RUB",
        is_won: true,
        stage_name: "Успешно реализовано",
        created_at: "2026-12-11T09:00:00.000Z",
        has_widget: true,
        has_contact: true,
        page_domain: "www.maps3455.pro",
      },
      {
        deal_id: "deal-gbraid-only-4",
        gclid: null,
        gbraid: "0AAAAAB_GBRAID_ONLY",
        budget: "100",
        currency: "AED",
        is_won: false,
        stage_name: "Новый лид",
        created_at: "2026-12-13T12:00:00.000Z",
        has_widget: false,
        contact_channel: "web_form",
        has_contact: true,
        site_url: "atlas10pro.site",
      },
    ];

    const resolved = resolveGoogleAdsFeedOptions(
      {},
      {
        site: "https://www.atlas10pro.site/relokant",
        tz: "Asia/Dubai",
        currency: "AED",
        days: 30,
      },
    );

    const rows = buildGoogleAdsConversionRows(candidates, resolved, fixedNowMs);

    // deal-chat-won-1 -> 3 rows (Chat, Lead, Purchase), deal-form-lead-2 -> 1 row (Lead)
    // deal-other-site-3 excluded by site, deal-gbraid-only-4 excluded when includeBraid=false
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => [r.orderId, r.conversionName, r.conversionValue, r.currency])).toEqual([
      ["deal-chat-won-1_chat", "CRM Chat", "0", "AED"],
      ["deal-chat-won-1_lead", "CRM Lead", "0", "AED"],
      ["deal-chat-won-1_purchase", "CRM Purchase", "2500.5", "AED"],
      ["deal-form-lead-2_lead", "CRM Lead", "0", "AED"],
    ]);
    expect(rows[0]?.conversionTime).toBe("2026-12-10 14:00:05+0400");
    expect(rows[1]?.conversionTime).toBe("2026-12-10 14:05:00+0400");
    expect(rows[2]?.conversionTime).toBe("2026-12-12 18:30:00+0400");

    const csv = renderGoogleAdsCsv(rows, resolved, fixedNowMs);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("Parameters:TimeZone=Asia/Dubai");
    expect(lines[1]).toBe(
      "Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID",
    );
    expect(lines[2]).toBe(
      "Cj0KCQiA_CHAT_WON,CRM Chat,2026-12-10 14:00:05+0400,0,AED,deal-chat-won-1_chat",
    );
  });

  it("supports separate GBRAID and WBRAID columns when includeBraid is enabled without leaking them into Google Click ID", () => {
    const resolved = resolveGoogleAdsFeedOptions(
      {},
      { tz: "Europe/Berlin", includeBraid: true },
    );

    const rows = buildGoogleAdsConversionRows(
      [
        {
          deal_id: "deal-ios-1",
          gclid: null,
          gbraid: "0AAAA_IOS_GBRAID",
          budget: "420",
          currency: "EUR",
          is_won: false,
          stage_name: "Новый лид",
          created_at: "2026-12-13T10:00:00.000Z",
          contact_channel: "web_form",
          has_contact: true,
        },
      ],
      resolved,
      fixedNowMs,
    );

    expect(rows).toHaveLength(1);
    const csv = renderGoogleAdsCsv(rows, resolved, fixedNowMs);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("Parameters:TimeZone=Europe/Berlin");
    expect(lines[1]).toBe(
      "Google Click ID,GBRAID,WBRAID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID",
    );
    expect(lines[2]).toBe(
      ",0AAAA_IOS_GBRAID,,CRM Lead,2026-12-13 11:00:00+0100,0,EUR,deal-ios-1_lead",
    );
  });

  it("outputs headers only when empty by default, and emits a formatted sample row only when sample=true", () => {
    const emptyNoSample = resolveGoogleAdsFeedOptions(
      {},
      { tz: "Asia/Dubai", currency: "AED" },
    );
    const csvNoSample = renderGoogleAdsCsv([], emptyNoSample, fixedNowMs);
    expect(csvNoSample.split("\n")).toEqual([
      "Parameters:TimeZone=Asia/Dubai",
      "Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID",
    ]);

    const emptyWithSample = resolveGoogleAdsFeedOptions(
      {},
      { tz: "Asia/Dubai", currency: "AED", sample: true },
    );
    const csvSample = renderGoogleAdsCsv([], emptyWithSample, fixedNowMs);
    const lines = csvSample.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe(
      "EAIaIQobChMI00000000000000000000000000,CRM Lead,2026-12-13 20:00:00+0400,0,AED,sample-deal-0001_lead",
    );
  });

  it("is idempotent across repeated GET calls and never inserts destructive export rows", async () => {
    const service = new AnalyticsOAuthService();
    const { feedUrl } = service.getGoogleAdsFeedUrl("713552dc-dfa2-4521-b733-5c98d2c8dd1c", {
      site: "atlas10pro.site",
      tz: "Asia/Dubai",
      currency: "AED",
    });

    const parsed = new URL(feedUrl);
    expect(parsed.searchParams.get("site")).toBe("atlas10pro.site");
    expect(parsed.searchParams.get("tz")).toBe("Asia/Dubai");
    expect(parsed.searchParams.get("currency")).toBe("AED");

    const token = parsed.pathname.split("/").pop() || "";

    mockTxQuery.mockResolvedValue([
      {
        deal_id: "d-100",
        gclid: "GCLID_PERSISTENT_100",
        gbraid: null,
        wbraid: null,
        budget: "1000",
        currency: "RUB",
        is_won: false,
        stage_name: "Первый контакт",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        closed_at: null,
        has_widget: true,
        contact_channel: "phone",
        source_channel: "webchat",
        has_contact: false,
        webchat_inbound_count: 1,
        first_webchat_msg_at: new Date().toISOString(),
        first_lead_stage_at: null,
        won_stage_at: null,
        site_url: "https://www.atlas10pro.site/relokant",
        page_url: null,
        meta_url: null,
        page_domain: null,
        page_meta_url: null,
        deal_page_url: null,
        contact_page_url: null,
      },
    ]);

    const csvFirst = await service.generateGoogleAdsCsv(token, {
      site: "atlas10pro.site",
      tz: "Asia/Dubai",
      currency: "AED",
    });
    const csvSecond = await service.generateGoogleAdsCsv(token, {
      site: "atlas10pro.site",
      tz: "Asia/Dubai",
      currency: "AED",
    });

    expect(csvFirst).toBe(csvSecond);
    expect(csvFirst).toContain("GCLID_PERSISTENT_100,CRM Chat,");
    expect(csvFirst).toContain(",0,AED,d-100_chat");
    const insertCalls = mockTxQuery.mock.calls.filter(
      (call) => typeof call[0] === "string" && call[0].toUpperCase().includes("INSERT INTO"),
    );
    expect(insertCalls).toHaveLength(0);
  });
});
