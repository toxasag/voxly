import { beforeEach, describe, expect, it, vi } from "vitest";

const txQueryMock = vi.fn();
const txQueryOneMock = vi.fn();
const resolveOutboundSenderMock = vi.fn();

vi.mock("../db/client.js", () => ({
  query: vi.fn(async () => []),
  queryOne: vi.fn(async () => null),
  transaction: vi.fn(async (fn: (tx: { query: typeof txQueryMock; queryOne: typeof txQueryOneMock }) => Promise<unknown>) =>
    fn({ query: txQueryMock, queryOne: txQueryOneMock }),
  ),
  withTenant: vi.fn(async (_tenantId: string, fn: (tx: { query: typeof txQueryMock; queryOne: typeof txQueryOneMock }) => Promise<unknown>) =>
    fn({ query: txQueryMock, queryOne: txQueryOneMock }),
  ),
  runWithTenantContext: vi.fn(async (_tenantId: string, fn: () => Promise<unknown>) => fn()),
}));

vi.mock("../modules/channels/outbound-registry.js", () => ({
  resolveOutboundSender: (...args: unknown[]) => resolveOutboundSenderMock(...args),
  resolveTelegramHistorySyncer: () => null,
}));

vi.mock("../modules/analytics/conversion-dispatcher.service.js", () => ({
  ConversionDispatcherService: {
    getInstance: () => ({
      handleFirstMessage: vi.fn(async () => undefined),
      handleDealCreated: vi.fn(async () => undefined),
    }),
  },
}));

import { CrmPipelineService } from "../modules/crm/crm-pipeline.service.js";
import { DealMessagingService } from "../modules/crm/deals/deal-messaging.service.js";
import type { DealMessageDTO } from "../modules/crm/deals/deals.types.js";
import type { DealsService } from "../modules/crm/deals/deals.service.js";

describe("Outbound media echo deduplication", () => {
  const tenantId = "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58";
  const dealId = "9568b027-e6c0-4cfe-ae21-71bc680aed5b";
  const contactId = "9fbb3c8c-a11a-45eb-867a-2e2754be5a07";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deduplicates Telegram/MAX media echo against CRM filename row and backfills external_message_id", async () => {
    const executedQueries: Array<{ sql: string; params: unknown[] }> = [];

    txQueryOneMock.mockImplementation(async (sql: string, params: unknown[]) => {
      executedQueries.push({ sql, params });
      if (sql.includes("FROM contacts")) {
        return {
          id: contactId,
          first_name: "Александр",
          last_name: "",
          phone: "+79159903697",
          telegram_chat_id: "5100911579",
          telegram_username: null,
          whatsapp: "+79159903697",
          socials: [],
          custom_fields: {},
        };
      }
      if (sql.includes("FROM deals d")) {
        return {
          id: dealId,
          stage_id: "stage-1",
          title: "Ремонт: Toua DCFN3490",
        };
      }
      if (sql.includes("FROM deal_messages")) {
        // Проверяем, что SQL учитывает generic media echo (params[7]=mediaPrefix, params[8]=isGenericMediaEcho)
        expect(sql).toContain("$9::boolean = true");
        expect(params[7]).toBe("video");
        expect(params[8]).toBe(true);
        return { id: "crm-video-msg-1" };
      }
      return null;
    });

    txQueryMock.mockImplementation(async (sql: string, params: unknown[]) => {
      executedQueries.push({ sql, params });
      return [];
    });

    const pipeline = new CrmPipelineService();
    const res = await pipeline.processNativeOutbound({
      tenantId,
      channel: "telegram",
      channelAccountId: "b62bf3eb-1ed2-4599-9853-6330a9786a89",
      chatId: "5100911579",
      text: "Вложение",
      senderName: "Менеджер",
      attachment: "/uploads/new-echo-video.mp4",
      attachmentType: "video/mp4",
      externalMessageId: "945",
      messageTimestamp: new Date("2026-12-24T10:19:48Z"),
    });

    expect(res.messageId).toBe("crm-video-msg-1");
    expect(
      executedQueries.some((q) => q.sql.includes("INSERT INTO deal_messages")),
    ).toBe(false);
    expect(
      executedQueries.some(
        (q) =>
          q.sql.includes("UPDATE deal_messages") &&
          q.sql.includes("external_message_id") &&
          q.params[1] === "crm-video-msg-1" &&
          q.params[2] === "945",
      ),
    ).toBe(true);
  });

  it("does NOT set isGenericMediaEcho flag for normal text messages", async () => {
    let observedIsGenericEcho: unknown = null;
    txQueryOneMock.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.includes("FROM contacts")) {
        return {
          id: contactId,
          first_name: "Александр",
          last_name: "",
          phone: "+79159903697",
          telegram_chat_id: "5100911579",
          telegram_username: null,
          whatsapp: null,
          socials: [],
          custom_fields: {},
        };
      }
      if (sql.includes("FROM deals d")) {
        return { id: dealId, stage_id: "stage-1", title: "Ремонт" };
      }
      if (sql.includes("FROM deal_messages")) {
        observedIsGenericEcho = params[8];
        return null;
      }
      if (sql.includes("UPDATE deals")) {
        return { paused_until: "9999-12-31T23:59:59.000Z" };
      }
      if (sql.includes("INSERT INTO deal_messages")) {
        return { id: "new-text-msg", created_at: "2026-12-24T10:20:00.000Z" };
      }
      return null;
    });
    txQueryMock.mockResolvedValue([]);

    const pipeline = new CrmPipelineService();
    const res = await pipeline.processNativeOutbound({
      tenantId,
      channel: "telegram",
      channelAccountId: "b62bf3eb-1ed2-4599-9853-6330a9786a89",
      chatId: "5100911579",
      text: "Добрый день готово. Напишите адрес ПВЗ.",
      senderName: "Менеджер",
      externalMessageId: "939",
    });

    expect(observedIsGenericEcho).toBe(false);
    expect(res.messageId).toBe("new-text-msg");
  });

  it("DealMessagingService.sendManagerMessage passes externalMessageId to markMessageDelivery", async () => {
    const baseMessage: DealMessageDTO = {
      id: "msg-1",
      dealId,
      channelAccountId: "b62bf3eb-1ed2-4599-9853-6330a9786a89",
      source: "manager",
      direction: "outbound",
      senderName: "Даниил Доносов",
      content: "VID_20261224_131851.mp4",
      channel: "telegram",
      attachment: "/uploads/orig.mp4",
      attachmentType: "video/mp4",
      deliveryStatus: "pending",
      deliveryError: null,
      metadata: {},
      deliveredAt: null,
      readAt: null,
      createdAt: "2026-12-24T10:19:46.000Z",
    };

    const createMessageMock = vi.fn(async () => baseMessage);
    const markMessageDeliveryMock = vi.fn(async () => ({
      ...baseMessage,
      deliveryStatus: "sent" as const,
      metadata: { external_message_id: "945" },
    }));
    const dealsStub = {
      createMessage: createMessageMock,
      markMessageDelivery: markMessageDeliveryMock,
    } as unknown as DealsService;

    resolveOutboundSenderMock.mockReturnValue(async () => ({
      ok: true,
      externalMessageId: "945",
    }));

    const svc = new DealMessagingService(dealsStub);
    vi.spyOn(
      svc as unknown as {
        resolveRoute: () => Promise<{ channelAccountId: string; recipient: string }>;
      },
      "resolveRoute",
    ).mockResolvedValue({
      channelAccountId: "b62bf3eb-1ed2-4599-9853-6330a9786a89",
      recipient: "5100911579",
    });

    await svc.sendManagerMessage({
      tenantId,
      dealId,
      senderName: "Даниил Доносов",
      payload: {
        content: "VID_20261224_131851.mp4",
        channel: "telegram",
        source: "manager",
        direction: "outbound",
        attachment: "/uploads/orig.mp4",
        attachment_type: "video/mp4",
      },
    });

    expect(markMessageDeliveryMock).toHaveBeenCalledWith(
      tenantId,
      "msg-1",
      "sent",
      null,
      "945",
    );
  });
});
