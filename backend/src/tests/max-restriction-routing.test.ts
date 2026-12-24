import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
const queryOneMock = vi.fn();
const getLiveMaxBridgeBotIdsMock = vi.fn();
const getLiveNativeBotIdsMock = vi.fn();
const getRestrictedNativeBotIdsMock = vi.fn();

vi.mock("../db/client.js", () => ({
  query: (...args: unknown[]) => queryMock(...args),
  queryOne: (...args: unknown[]) => queryOneMock(...args),
}));

vi.mock("../modules/channels/max-bridge.service.js", () => ({
  MaxBridgeService: class {
    getLiveBotIds(): Promise<Set<string>> {
      return getLiveMaxBridgeBotIdsMock();
    }
  },
}));

vi.mock("../modules/messaging/messaging-registry.js", () => ({
  messagingRegistry: {
    getMaxTsAdapter: () => ({
      getLiveBotIds: () => getLiveNativeBotIdsMock(),
      getRestrictedWriteFirstBotIds: () => getRestrictedNativeBotIdsMock(),
    }),
  },
}));

import { DealMessagingService } from "../modules/crm/deals/deal-messaging.service.js";
import type { CreateDealMessagePayload } from "../modules/crm/deals/deals.types.js";

const TENANT_ID = "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58";
const DEAL_ID = "ed22919b-cc28-4cc8-95f4-a618f1f054c1";
const CONTACT_ID = "4df1be4d-9dd2-485d-adb9-ac71406352f9";
const RESTRICTED_ACC = "98074187-f686-4514-b882-580d1854f4d3";
const HEALTHY_ACC = "021eb35f-2fd8-488c-bd64-6e14abfba252";

const ACTIVE_ACCOUNTS = [
  {
    id: RESTRICTED_ACC,
    channel: "max",
    label: "79918829870 (Ремонт Инструмент)",
    status: "connected",
    credentials: {
      provider: "native-ts",
      max_restrictions: {
        write_first_restricted: true,
        expiration_ms: 2110975910838,
      },
    },
  },
  {
    id: HEALTHY_ACC,
    channel: "max",
    label: "79776282049 (Ремонт) Дэн",
    status: "connected",
    credentials: {
      provider: "native-ts",
    },
  },
];

describe("DealMessagingService MAX write-first restriction routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getLiveMaxBridgeBotIdsMock.mockResolvedValue(new Set());
    getLiveNativeBotIdsMock.mockReturnValue(new Set([RESTRICTED_ACC, HEALTHY_ACC]));
    getRestrictedNativeBotIdsMock.mockReturnValue(new Set([RESTRICTED_ACC]));
  });

  it("marks restricted MAX account unavailable for write-first deal and defaults to unrestricted account", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deals d")) {
        return [
          {
            contact_id: CONTACT_ID,
            telegram_chat_id: null,
            telegram_username: null,
            whatsapp: null,
            phone: "+79167036612",
            additional_phones: [],
            socials: [],
            custom_fields: { max_user_id: "227752420", max_chat_id: "45734081" },
          },
        ];
      }
      if (sql.includes("FROM channel_accounts")) {
        return ACTIVE_ACCOUNTS;
      }
      if (sql.includes("SELECT channel_account_id, channel FROM deal_messages")) {
        return [];
      }
      if (sql.includes("SELECT DISTINCT dm.channel_account_id")) {
        return [];
      }
      return [];
    });

    const svc = new DealMessagingService();
    const options = await svc.getSendFromOptions(TENANT_ID, DEAL_ID);

    expect(options).toHaveLength(2);
    expect(options[0]).toMatchObject({
      channelAccountId: RESTRICTED_ACC,
      available: false,
      isDefault: false,
      unavailableReason: expect.stringContaining("Профиль MAX ограничен"),
    });
    expect(options[1]).toMatchObject({
      channelAccountId: HEALTHY_ACC,
      available: true,
      isDefault: true,
    });
  });

  it("keeps restricted MAX account available and default when replying in an existing dialog on that account", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM deals d")) {
        return [
          {
            contact_id: CONTACT_ID,
            telegram_chat_id: null,
            telegram_username: null,
            whatsapp: null,
            phone: "+79368886820",
            additional_phones: [],
            socials: [],
            custom_fields: { max_user_id: "165171366", max_chat_id: "490960096" },
          },
        ];
      }
      if (sql.includes("FROM channel_accounts")) {
        return ACTIVE_ACCOUNTS;
      }
      if (sql.includes("SELECT channel_account_id, channel FROM deal_messages")) {
        return [{ channel_account_id: RESTRICTED_ACC, channel: "max" }];
      }
      if (sql.includes("SELECT DISTINCT dm.channel_account_id")) {
        return [{ channel_account_id: RESTRICTED_ACC }];
      }
      return [];
    });

    const svc = new DealMessagingService();
    const options = await svc.getSendFromOptions(TENANT_ID, DEAL_ID);

    expect(options[0]).toMatchObject({
      channelAccountId: RESTRICTED_ACC,
      available: true,
      isDefault: true,
    });
    expect(options[1]).toMatchObject({
      channelAccountId: HEALTHY_ACC,
      available: true,
      isDefault: false,
    });
  });

  it("resolveRoute ignores failed prior attempts and picks unrestricted MAX account on write-first fallback", async () => {
    const queriesExecuted: string[] = [];
    queryMock.mockImplementation(async (sql: string) => {
      queriesExecuted.push(sql);
      if (sql.includes("FROM deals d")) {
        return [
          {
            channel_account_id: null,
            telegram_chat_id: null,
            telegram_username: null,
            whatsapp: null,
            phone: "+79167036612",
            socials: [],
            custom_fields: { max_user_id: "227752420", max_chat_id: "45734081" },
          },
        ];
      }
      if (sql.includes("FROM channel_accounts")) {
        return ACTIVE_ACCOUNTS;
      }
      return [];
    });

    const svc = new DealMessagingService() as unknown as {
      resolveRoute: (
        tenantId: string,
        dealId: string,
        payload: CreateDealMessagePayload,
      ) => Promise<{ channelAccountId: string; recipient: string } | null>;
    };

    const route = await svc.resolveRoute(TENANT_ID, DEAL_ID, {
      channel: "max",
      content: "Добрый день",
      direction: "outbound",
      source: "manager",
    });

    expect(queriesExecuted[0]).toContain("m.delivery_status != 'failed'");
    expect(route).toEqual({
      channelAccountId: HEALTHY_ACC,
      recipient: "user:227752420",
      username: undefined,
      phone: "+79167036612",
    });
  });

  it("getContactSendFromOptions applies write-first restriction check consistently", async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM contacts c")) {
        return [
          {
            telegram_chat_id: null,
            telegram_username: null,
            whatsapp: null,
            phone: "+79055235915",
            additional_phones: [],
            socials: [],
            custom_fields: { max_user_id: "164401871", max_chat_id: "115766250" },
          },
        ];
      }
      if (sql.includes("FROM channel_accounts")) {
        return ACTIVE_ACCOUNTS;
      }
      if (sql.includes("SELECT dm.channel_account_id, dm.channel")) {
        return [];
      }
      if (sql.includes("SELECT DISTINCT dm.channel_account_id")) {
        return [{ channel_account_id: HEALTHY_ACC }];
      }
      return [];
    });

    const svc = new DealMessagingService();
    const options = await svc.getContactSendFromOptions(TENANT_ID, CONTACT_ID);

    expect(options[0]).toMatchObject({
      channelAccountId: RESTRICTED_ACC,
      available: false,
      isDefault: false,
    });
    expect(options[1]).toMatchObject({
      channelAccountId: HEALTHY_ACC,
      available: true,
      isDefault: true,
    });
  });
});
