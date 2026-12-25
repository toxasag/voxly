import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const queryOneMock = vi.fn();
const queryMock = vi.fn();
const resolveOutboundSenderMock = vi.fn();

vi.mock("../db/client.js", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  queryOne: (...args: unknown[]) => queryOneMock(...args),
  withTenant: vi.fn(async (_t: string, fn: (tx: { query: typeof queryMock; queryOne: typeof queryOneMock }) => Promise<unknown>) =>
    fn({ query: queryMock, queryOne: queryOneMock }),
  ),
  runWithTenantContext: vi.fn(async (_t: string, fn: () => Promise<unknown>) => fn()),
  runWithPlatformScope: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}));

vi.mock("../config/env.js", () => ({
  getEnv: () => ({
    PUBLIC_API_URL: "https://api.getvoxly.ru",
    PUBLIC_APP_URL: "https://getvoxly.ru",
    DATABASE_URL: "postgres://test:test@localhost:5432/test",
    JWT_SECRET: "test-secret-key-for-unit-tests-only",
  }),
}));

vi.mock("../modules/auth/telegram.service.js", () => ({
  TelegramService: class {},
}));

vi.mock("../modules/channels/outbound-registry.js", () => ({
  resolveOutboundSender: (...args: unknown[]) => resolveOutboundSenderMock(...args),
  resolveTelegramHistorySyncer: () => null,
}));

import { TelegramBotService } from "../modules/channels/telegram-bot.service.js";
import { DealMessagingService } from "../modules/crm/deals/deal-messaging.service.js";
import type { DealMessageDTO } from "../modules/crm/deals/deals.types.js";
import type { DealsService } from "../modules/crm/deals/deals.service.js";

const TENANT_ID = "c0000000-0000-0000-0000-000000000001";
const BOT_ACC_ID = "7c3e7432-8740-4b49-9472-08edfdd2877d";
const DEAL_ALYA = "8332109b-884e-4657-9823-854d61c86a38";
const DEFAULT_BIZ = "_5YvgKh9KEgWHwAAk4-4iY7_drI";
const ALYA_BIZ = "TSsWGWC7KUgEHQAAJJt6EbIMg_Y";

const ACCOUNT_ROW = {
  credentials: {
    token: "123456:TEST_TOKEN",
    business_connection_id: DEFAULT_BIZ,
    business_connections: {
      [ALYA_BIZ]: {
        id: ALYA_BIZ,
        user_id: "8201434585",
        username: "Genadich5181",
        first_name: "Geh",
        can_reply: false,
        is_enabled: true,
      },
      [DEFAULT_BIZ]: {
        id: DEFAULT_BIZ,
        user_id: "7800017741",
        username: "Genadich5271",
        first_name: "Geha",
        can_reply: false,
        is_enabled: true,
      },
    },
  },
};

describe("Telegram Business Bot routing and can_reply diagnostics", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    queryMock.mockResolvedValue([]);
    queryOneMock.mockResolvedValue(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("DealMessagingService.sendManagerMessage passes dealId to outbound sender", async () => {
    const baseMessage: DealMessageDTO = {
      id: "msg-1",
      dealId: DEAL_ALYA,
      channelAccountId: BOT_ACC_ID,
      source: "manager",
      direction: "outbound",
      senderName: "Антон",
      content: "Здравствуйте",
      channel: "telegram_bot",
      attachment: null,
      attachmentType: null,
      deliveryStatus: "pending",
      deliveryError: null,
      metadata: {},
      deliveredAt: null,
      readAt: null,
      createdAt: "2026-12-25T11:39:38.000Z",
    };

    const dealsStub = {
      createMessage: vi.fn(async () => baseMessage),
      markMessageDelivery: vi.fn(async () => ({ ...baseMessage, deliveryStatus: "sent" as const })),
    } as unknown as DealsService;

    const senderMock = vi.fn(async () => ({ ok: true as const, externalMessageId: "433" }));
    resolveOutboundSenderMock.mockReturnValue(senderMock);

    const svc = new DealMessagingService(dealsStub);
    vi.spyOn(
      svc as unknown as {
        resolveRoute: () => Promise<{ channelAccountId: string; recipient: string }>;
      },
      "resolveRoute",
    ).mockResolvedValue({
      channelAccountId: BOT_ACC_ID,
      recipient: "9263011511",
    });

    await svc.sendManagerMessage({
      tenantId: TENANT_ID,
      dealId: DEAL_ALYA,
      senderName: "Антон",
      payload: {
        content: "Здравствуйте",
        channel: "telegram_bot",
        source: "manager",
        direction: "outbound",
      },
    });

    expect(senderMock).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT_ID,
        channelAccountId: BOT_ACC_ID,
        recipient: "9263011511",
        dealId: DEAL_ALYA,
      }),
    );
  });

  it("uses deal business_connection_id instead of account default and returns externalMessageId", async () => {
    queryOneMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM channel_accounts")) return ACCOUNT_ROW;
      if (sql.includes("FROM deals")) return { conn_id: ALYA_BIZ };
      return null;
    });

    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, result: { message_id: 433 } }), { status: 200 }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const svc = new TelegramBotService();
    const res = await svc.sendOutbound({
      tenantId: TENANT_ID,
      channelAccountId: BOT_ACC_ID,
      recipient: "9263011511",
      text: "Здравствуйте",
      dealId: DEAL_ALYA,
    });

    expect(res).toEqual({ ok: true, externalMessageId: "433" });
    const reqInit = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(reqInit.body))).toMatchObject({
      chat_id: "9263011511",
      business_connection_id: ALYA_BIZ,
    });
  });

  it("falls back to deal_messages.metadata.business_connection_id when deal custom_fields lacks it", async () => {
    queryOneMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM channel_accounts")) return ACCOUNT_ROW;
      if (sql.includes("FROM deals")) return { conn_id: null };
      if (sql.includes("FROM deal_messages")) return { conn_id: ALYA_BIZ };
      return null;
    });

    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, result: { message_id: 434 } }), { status: 200 }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const svc = new TelegramBotService();
    const res = await svc.sendOutbound({
      tenantId: TENANT_ID,
      channelAccountId: BOT_ACC_ID,
      recipient: "9263011511",
      text: "Здравствуйте",
      dealId: DEAL_ALYA,
    });

    expect(res).toEqual({ ok: true, externalMessageId: "434" });
    const reqInit = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(reqInit.body))).toMatchObject({
      business_connection_id: ALYA_BIZ,
    });
  });

  it("returns actionable Russian error when Telegram Business connection has can_reply = false", async () => {
    queryOneMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM channel_accounts")) return ACCOUNT_ROW;
      if (sql.includes("FROM deals")) return { conn_id: ALYA_BIZ };
      return null;
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: PEER_ID_INVALID" }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            result: {
              id: ALYA_BIZ,
              user: { id: 8201434585, is_bot: false, first_name: "Антон", username: "Genadich5181" },
              user_chat_id: 8201434585,
              date: 1795480175,
              is_enabled: true,
              can_reply: false,
              rights: {},
            },
          }),
          { status: 200 },
        ),
      );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const svc = new TelegramBotService();
    const res = await svc.sendOutbound({
      tenantId: TENANT_ID,
      channelAccountId: BOT_ACC_ID,
      recipient: "9263011511",
      text: "Здравствуйте",
      dealId: DEAL_ALYA,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain("@Genadich5181");
      expect(res.reason).toContain("can_reply = false");
    }
  });

  it("explains Telegram Business 24-hour reply window when can_reply is true and last inbound > 24h ago", async () => {
    const accountWithRights = {
      credentials: {
        token: "123456:TEST_TOKEN",
        business_connection_id: DEFAULT_BIZ,
        business_connections: {
          [ALYA_BIZ]: {
            id: ALYA_BIZ,
            user_id: "8201434585",
            username: "Genadich5181",
            first_name: "Антон",
            can_reply: true,
            is_enabled: true,
          },
        },
      },
    };
    queryOneMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM channel_accounts")) return accountWithRights;
      if (sql.includes("FROM deals")) return { conn_id: ALYA_BIZ };
      if (sql.includes("MAX(created_at)")) return { last_inbound_at: "2026-12-22T11:32:08.000Z" };
      return null;
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: PEER_ID_INVALID" }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            result: {
              id: ALYA_BIZ,
              user: { id: 8201434585, is_bot: false, first_name: "Антон", username: "Genadich5181" },
              user_chat_id: 8201434585,
              date: 1795480175,
              is_enabled: true,
              can_reply: true,
              rights: { can_reply: true },
            },
          }),
          { status: 200 },
        ),
      );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const svc = new TelegramBotService();
    const res = await svc.sendOutbound({
      tenantId: TENANT_ID,
      channelAccountId: BOT_ACC_ID,
      recipient: "9263011511",
      text: "Здравствуйте",
      dealId: DEAL_ALYA,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain("24 часов");
      expect(res.reason).toContain("@Genadich5181");
      expect(res.reason).toContain("прошло");
    }
  });

  it("explains chat exclusion when can_reply is true and last inbound is within 24h", async () => {
    const accountWithRights = {
      credentials: {
        token: "123456:TEST_TOKEN",
        business_connection_id: DEFAULT_BIZ,
        business_connections: {
          [ALYA_BIZ]: {
            id: ALYA_BIZ,
            user_id: "8201434585",
            username: "Genadich5181",
            first_name: "Антон",
            can_reply: true,
            is_enabled: true,
          },
        },
      },
    };
    const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    queryOneMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM channel_accounts")) return accountWithRights;
      if (sql.includes("FROM deals")) return { conn_id: ALYA_BIZ };
      if (sql.includes("MAX(created_at)")) return { last_inbound_at: twoHoursAgo };
      return null;
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: PEER_ID_INVALID" }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            result: {
              id: ALYA_BIZ,
              user: { id: 8201434585, is_bot: false, first_name: "Антон", username: "Genadich5181" },
              user_chat_id: 8201434585,
              date: 1795480175,
              is_enabled: true,
              can_reply: true,
              rights: { can_reply: true },
            },
          }),
          { status: 200 },
        ),
      );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const svc = new TelegramBotService();
    const res = await svc.sendOutbound({
      tenantId: TENANT_ID,
      channelAccountId: BOT_ACC_ID,
      recipient: "9263011511",
      text: "Здравствуйте",
      dealId: DEAL_ALYA,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain("@Genadich5181");
      expect(res.reason).toContain("не исключён");
    }
  });

  it("formats telegram_bot account label as 'Telegram Бот' in getSendFromOptions", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deals d")) {
        return [
          {
            contact_id: "contact-1",
            telegram_chat_id: "9263011511",
            telegram_username: "NkoyiBet_aff",
            whatsapp: null,
            phone: "",
            socials: [],
            custom_fields: {},
          },
        ];
      }
      if (sql.includes("FROM channel_accounts")) {
        return [
          {
            id: BOT_ACC_ID,
            channel: "telegram_bot",
            label: "фрилансхантер2",
            status: "connected",
            credentials: {},
          },
        ];
      }
      if (sql.includes("FROM deal_messages")) {
        return [{ channel_account_id: BOT_ACC_ID, channel: "telegram_bot" }];
      }
      return [];
    });

    const svc = new DealMessagingService();
    const options = await svc.getSendFromOptions(TENANT_ID, DEAL_ALYA);

    expect(options).toHaveLength(1);
    expect(options[0]?.label).toBe("Telegram Бот — фрилансхантер2");
  });
});
