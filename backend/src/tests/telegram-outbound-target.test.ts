import bigInt from "big-integer";
import { describe, expect, it, vi } from "vitest";
import {
  classifyTelegramRecipient,
  TelegramTransportService,
} from "../modules/channels/telegram-transport.service.js";

const loggerStub = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

type TestableConnection = {
  accountId: string;
  tenantId: string;
  client: {
    sendMessage: (target: unknown, opts: { message: string }) => Promise<{ id: number }>;
    sendFile: (target: unknown, opts: Record<string, unknown>) => Promise<{ id: number }>;
    getDialogs: (opts: { limit: number }) => Promise<unknown[]>;
    getEntity: (name: string) => Promise<unknown>;
  };
};

describe("classifyTelegramRecipient", () => {
  it("treats 10-digit Telegram user IDs as numeric peerIds, not phones", () => {
    expect(classifyTelegramRecipient("5987039544", null)).toEqual({
      isPhoneTarget: false,
      phoneToResolve: undefined,
      numericPeerId: "5987039544",
    });

    expect(classifyTelegramRecipient("5100911579", "+79159903697")).toEqual({
      isPhoneTarget: false,
      phoneToResolve: "+79159903697",
      numericPeerId: "5100911579",
    });
  });

  it("classifies explicit phones, formatted phones, bare RU mobiles, and contact-matching digits as phones", () => {
    expect(classifyTelegramRecipient("+79164735257", null)).toEqual({
      isPhoneTarget: true,
      phoneToResolve: "+79164735257",
      numericPeerId: undefined,
    });

    expect(classifyTelegramRecipient("+7 (916) 473-52-57", null)).toEqual({
      isPhoneTarget: true,
      phoneToResolve: "+7 (916) 473-52-57",
      numericPeerId: undefined,
    });

    expect(classifyTelegramRecipient("79263870442", null)).toEqual({
      isPhoneTarget: true,
      phoneToResolve: "79263870442",
      numericPeerId: undefined,
    });

    expect(classifyTelegramRecipient("89161234567", null)).toEqual({
      isPhoneTarget: true,
      phoneToResolve: "89161234567",
      numericPeerId: undefined,
    });

    expect(classifyTelegramRecipient("79161234567", "+79161234567")).toEqual({
      isPhoneTarget: true,
      phoneToResolve: "+79161234567",
      numericPeerId: undefined,
    });
  });

  it("keeps negative group/channel IDs and @usernames as non-phone targets", () => {
    expect(classifyTelegramRecipient("-1001234567890", null)).toEqual({
      isPhoneTarget: false,
      phoneToResolve: undefined,
      numericPeerId: "-1001234567890",
    });

    expect(classifyTelegramRecipient("@remtoua_client", null)).toEqual({
      isPhoneTarget: false,
      phoneToResolve: undefined,
      numericPeerId: undefined,
    });
  });
});

describe("TelegramTransportService.sendOutbound target resolution", () => {
  it("sends directly via bigInt(peerId) for 10-digit Telegram userId without calling resolveUserByPhone (deal c10e3391)", async () => {
    const svc = new TelegramTransportService(loggerStub);
    const sendMessage = vi.fn(async () => ({ id: 958 }));
    const sendFile = vi.fn(async () => ({ id: 959 }));
    const getDialogs = vi.fn(async () => []);
    const getEntity = vi.fn(async () => null);

    const internal = svc as unknown as {
      connections: Map<string, TestableConnection>;
    };
    internal.connections.set("b62bf3eb-1ed2-4599-9853-6330a9786a89", {
      accountId: "b62bf3eb-1ed2-4599-9853-6330a9786a89",
      tenantId: "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58",
      client: { sendMessage, sendFile, getDialogs, getEntity },
    });

    const resolvePhoneSpy = vi.spyOn(svc, "resolveUserByPhone");

    const res = await svc.sendOutbound({
      channelAccountId: "b62bf3eb-1ed2-4599-9853-6330a9786a89",
      recipient: "5987039544",
      text: "Добрый день, да, ремонтируем",
    });

    expect(res).toEqual({ ok: true, externalMessageId: "958" });
    expect(resolvePhoneSpy).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const sentTarget = (sendMessage.mock.calls[0] as unknown[])[0];
    expect(bigInt.isInstance(sentTarget)).toBe(true);
    expect(String(sentTarget)).toBe("5987039544");
  });

  it("warms dialogs cache on entity-not-found and retries with bigInt(peerId) without phone lookup", async () => {
    const svc = new TelegramTransportService(loggerStub);
    const sendMessage = vi
      .fn()
      .mockRejectedValueOnce(new Error("Could not find the input entity for PeerUser"))
      .mockResolvedValueOnce({ id: 960 });
    const getDialogs = vi.fn(async () => []);

    const internal = svc as unknown as {
      connections: Map<string, TestableConnection>;
    };
    internal.connections.set("b62bf3eb-1ed2-4599-9853-6330a9786a89", {
      accountId: "b62bf3eb-1ed2-4599-9853-6330a9786a89",
      tenantId: "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58",
      client: {
        sendMessage,
        sendFile: vi.fn(),
        getDialogs,
        getEntity: vi.fn(),
      },
    });

    const resolvePhoneSpy = vi.spyOn(svc, "resolveUserByPhone");

    const res = await svc.sendOutbound({
      channelAccountId: "b62bf3eb-1ed2-4599-9853-6330a9786a89",
      recipient: "5987039544",
      text: "Привет",
    });

    expect(res).toEqual({ ok: true, externalMessageId: "960" });
    expect(getDialogs).toHaveBeenCalledWith({ limit: 100 });
    expect(resolvePhoneSpy).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledTimes(2);
    const retryTarget = (sendMessage.mock.calls[1] as unknown[])[0];
    expect(bigInt.isInstance(retryTarget)).toBe(true);
    expect(String(retryTarget)).toBe("5987039544");
  });

  it("uses resolveUserByPhone for explicit write-first phone targets and sends to resolved bigInt(userId)", async () => {
    const svc = new TelegramTransportService(loggerStub);
    const sendMessage = vi.fn(async () => ({ id: 961 }));

    const internal = svc as unknown as {
      connections: Map<string, TestableConnection>;
    };
    internal.connections.set("b62bf3eb-1ed2-4599-9853-6330a9786a89", {
      accountId: "b62bf3eb-1ed2-4599-9853-6330a9786a89",
      tenantId: "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58",
      client: {
        sendMessage,
        sendFile: vi.fn(),
        getDialogs: vi.fn(),
        getEntity: vi.fn(),
      },
    });

    const resolvePhoneSpy = vi.spyOn(svc, "resolveUserByPhone").mockResolvedValue({
      exists: true,
      userId: "5100911579",
    });

    const res = await svc.sendOutbound({
      channelAccountId: "b62bf3eb-1ed2-4599-9853-6330a9786a89",
      recipient: "+79164735257",
      text: "Добрый день",
    });

    expect(res).toEqual({ ok: true, externalMessageId: "961" });
    expect(resolvePhoneSpy).toHaveBeenCalledTimes(1);
    const sentTarget = (sendMessage.mock.calls[0] as unknown[])[0];
    expect(bigInt.isInstance(sentTarget)).toBe(true);
    expect(String(sentTarget)).toBe("5100911579");
  });
});
