import { afterEach, describe, expect, it, vi } from "vitest";
import { MaxTsAdapter } from "../modules/messaging/adapters/max/MaxTsAdapter.js";
import {
  MaxCommand,
  MaxOpcode,
  packMaxFrame,
  unpackMaxFrame,
} from "../modules/messaging/adapters/max/max-protocol.js";
import { DealMessagingService } from "../modules/crm/deals/deal-messaging.service.js";
import { MaxBridgeService } from "../modules/channels/max-bridge.service.js";

interface SentWsFrame {
  ver: number;
  cmd: number;
  seq: number;
  opcode: number;
  payloadLen: number;
  payload: Record<string, unknown>;
}

interface FakeSession {
  ws: { readyState: number; send: (buf: Buffer | Uint8Array) => void };
  channelAccountId: string;
  tenantId: string;
  token: string;
  deviceId: string;
  userAgent: Record<string, unknown> | null;
  chatsSync: number;
  contactsSync: number;
  draftsSync: number;
  presenceSync: number;
  seq: number;
  lastInSeq: number;
  lastRecvAt: number;
  selfUserId: string | null;
  selfPhone: string | null;
  chats: Map<string, { id: number | string | bigint; type?: string; participants?: Record<string, unknown> }>;
  contacts: Map<string, { id?: number | string | bigint; phone?: string }>;
  pendingRequests: Map<number, unknown>;
  retryQueue: unknown[];
  attachWaiters: Map<string, { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>;
  photoUrlCache: Map<string, string>;
  reconnectAttempts: number;
  connected: boolean;
  authorized: boolean;
  manuallyClosed: boolean;
  fatalError: boolean;
}

function createFakeSession(selfUserId = "345711686"): {
  session: FakeSession;
  sentFrames: SentWsFrame[];
} {
  const sentFrames: SentWsFrame[] = [];
  const session: FakeSession = {
    ws: {
      readyState: 1, // WebSocket.OPEN
      send: (buf: Buffer | Uint8Array) => {
        sentFrames.push(unpackMaxFrame<Record<string, unknown>>(buf));
      },
    },
    channelAccountId: "98074187-f686-4514-b882-580d1854f4d3",
    tenantId: "b9ea05c5-a1af-4ecd-86a6-ad75db68fe58",
    token: "test-token",
    deviceId: "df496905-57ab-46f3-95fd-4a741a3a39ea",
    userAgent: null,
    chatsSync: -1,
    contactsSync: -1,
    draftsSync: -1,
    presenceSync: -1,
    seq: 0,
    lastInSeq: 0,
    lastRecvAt: Date.now(),
    selfUserId,
    selfPhone: "+79918829870",
    chats: new Map(),
    contacts: new Map(),
    pendingRequests: new Map(),
    retryQueue: [],
    attachWaiters: new Map(),
    photoUrlCache: new Map(),
    reconnectAttempts: 0,
    connected: true,
    authorized: true,
    manuallyClosed: false,
    fatalError: false,
  };
  return { session, sentFrames };
}

type TestableMaxAdapter = {
  resolveTargetChatId: (session: FakeSession, recipient: string) => Promise<number | bigint>;
  handleRawFrame: (session: FakeSession, rawData: Buffer) => void;
  uploadAttachment: (
    session: FakeSession,
    att: { type: "image" | "document"; buffer: Buffer; fileName: string; mimeType: string },
  ) => Promise<Record<string, unknown>>;
  sendRpc: (
    session: FakeSession,
    opcode: number,
    payload: unknown,
    opts?: { retryable?: boolean },
  ) => Promise<Record<string, unknown>>;
};

type TestableDealMessaging = {
  recipientFor: (
    channel: string,
    contact: {
      telegram_chat_id: string | null;
      telegram_username: string | null;
      whatsapp: string | null;
      phone: string;
      socials?: Array<{ kind: string; value: string }>;
      custom_fields?: Record<string, unknown> | null;
    },
  ) => string | null;
};

describe("MAX adapter & routing fixes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolveTargetChatId computes XOR chatId for user:<id> and uses CONTACT_UPDATE (34)", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession("345711686");

    const rpcCalls: Array<{ opcode: number; payload: unknown }> = [];
    internal.sendRpc = async (_sess, opcode, payload) => {
      rpcCalls.push({ opcode, payload });
      return {};
    };

    const resolved = await internal.resolveTargetChatId(session, "user:58535808");
    expect(resolved).toBe(BigInt("345711686") ^ BigInt("58535808"));
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]?.opcode).toBe(MaxOpcode.CONTACT_UPDATE);
    expect(rpcCalls[0]?.payload).toEqual({ contactId: 58535808, action: "ADD" });
  });

  it("resolveTargetChatId checks CHAT_INFO (48) before falling back to CONTACT_INFO for bare numeric chatId", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession("254468389");

    const rpcCalls: number[] = [];
    internal.sendRpc = async (_sess, opcode) => {
      rpcCalls.push(opcode);
      if (opcode === MaxOpcode.CHAT_INFO) {
        return { chats: [{ id: 207081125, type: "DIALOG" }] };
      }
      return {};
    };

    const resolved = await internal.resolveTargetChatId(session, "207081125");
    expect(resolved).toBe(207081125);
    expect(rpcCalls).toEqual([MaxOpcode.CHAT_INFO]);
    expect(session.chats.has("207081125")).toBe(true);
  });

  it("handleRawFrame sends ACK only for 1/128/137 and rejects waiter on NOTIF_ATTACH error", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session, sentFrames } = createFakeSession();

    // 1. PING -> ACK с пустым payload (0 байт)
    internal.handleRawFrame(
      session,
      packMaxFrame({ cmd: MaxCommand.REQUEST, seq: 1, opcode: MaxOpcode.PING }),
    );
    expect(sentFrames).toHaveLength(1);
    expect(sentFrames[0]?.opcode).toBe(MaxOpcode.PING);
    expect(sentFrames[0]?.cmd).toBe(MaxCommand.ACK);
    expect(sentFrames[0]?.payloadLen).toBe(0);

    // 2. NOTIF_TYPING (129) -> без ACK
    internal.handleRawFrame(
      session,
      packMaxFrame({ cmd: MaxCommand.REQUEST, seq: 2, opcode: MaxOpcode.NOTIF_TYPING, payload: { chatId: 1 } }),
    );
    expect(sentFrames).toHaveLength(1);

    // 3. NOTIF_CALL_START (137) -> ACK с callerId & conversationId
    internal.handleRawFrame(
      session,
      packMaxFrame({
        cmd: MaxCommand.REQUEST,
        seq: 3,
        opcode: MaxOpcode.NOTIF_CALL_START,
        payload: { callerId: 111, conversationId: "conv-1" },
      }),
    );
    expect(sentFrames).toHaveLength(2);
    expect(sentFrames[1]?.opcode).toBe(MaxOpcode.NOTIF_CALL_START);
    expect(sentFrames[1]?.payload).toEqual({ callerId: 111, conversationId: "conv-1" });

    // 4. NOTIF_ATTACH (136) с ошибкой -> без ACK и с reject waiter
    const attachPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), 1000);
      session.attachWaiters.set("999001", { resolve, reject, timer });
    });
    internal.handleRawFrame(
      session,
      packMaxFrame({
        cmd: MaxCommand.REQUEST,
        seq: 4,
        opcode: MaxOpcode.NOTIF_ATTACH,
        payload: { fileId: 999001, error: "file.virus" },
      }),
    );
    expect(sentFrames).toHaveLength(2);
    await expect(attachPromise).rejects.toThrow("file.virus");
  });

  it("uploadAttachment uses web.max.ru schemas for FILE_UPLOAD (87) and PHOTO_UPLOAD (80)", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession();

    const rpcPayloads: Array<{ opcode: number; payload: unknown }> = [];
    internal.sendRpc = async (_sess, opcode, payload) => {
      rpcPayloads.push({ opcode, payload });
      if (opcode === MaxOpcode.FILE_UPLOAD) {
        queueMicrotask(() => {
          internal.handleRawFrame(
            session,
            packMaxFrame({
              cmd: MaxCommand.REQUEST,
              seq: 10,
              opcode: MaxOpcode.NOTIF_ATTACH,
              payload: { fileId: 777111 },
            }),
          );
        });
        return { info: [{ fileId: 777111, url: "https://upload.example.test/file" }] };
      }
      return { url: "https://upload.example.test/photo" };
    };

    const fetchCalls: Array<{ url: string; headers?: Record<string, string> }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      fetchCalls.push({
        url,
        headers: (init?.headers as Record<string, string> | undefined) ?? undefined,
      });
      if (url.includes("photo")) {
        return new Response(JSON.stringify({ photos: { p1: { token: "photo-tok" } } }), { status: 200 });
      }
      return new Response("", { status: 200 });
    });

    const pdfBuf = Buffer.from("%PDF-1.4\nhello");
    const fileRes = await internal.uploadAttachment(session, {
      type: "document",
      buffer: pdfBuf,
      fileName: "Invoice.pdf",
      mimeType: "application/pdf",
    });
    expect(fileRes).toEqual({ _type: "FILE", fileId: 777111 });
    expect(rpcPayloads[0]?.opcode).toBe(MaxOpcode.FILE_UPLOAD);
    expect(rpcPayloads[0]?.payload).toEqual({ count: 1, length: BigInt(pdfBuf.length) });
    expect(fetchCalls[0]?.headers?.["Content-Type"]).toBe("application/pdf");
    expect(fetchCalls[0]?.headers?.["Content-Range"]).toBe(`bytes 0-${pdfBuf.length - 1}/${pdfBuf.length}`);

    const photoRes = await internal.uploadAttachment(session, {
      type: "image",
      buffer: Buffer.from([0xff, 0xd8, 0xff]),
      fileName: "pic.jpg",
      mimeType: "image/jpeg",
    });
    expect(photoRes).toEqual({ _type: "PHOTO", photoToken: "photo-tok" });
    expect(rpcPayloads[1]?.opcode).toBe(MaxOpcode.PHOTO_UPLOAD);
    expect(rpcPayloads[1]?.payload).toEqual({ count: 1, profile: false });
  });

  it("DealMessagingService.recipientFor prioritizes max_user_id and enrichment userId over max_chat_id", () => {
    const svc = new DealMessagingService() as unknown as TestableDealMessaging;

    const byCustomUserId = svc.recipientFor("max", {
      telegram_chat_id: null,
      telegram_username: null,
      whatsapp: null,
      phone: "+79257653726",
      socials: [{ kind: "max", value: "207081125" }],
      custom_fields: { max_chat_id: "207081125", max_user_id: "58535808" },
    });
    expect(byCustomUserId).toBe("user:58535808");

    const byEnrichmentUserId = svc.recipientFor("max", {
      telegram_chat_id: null,
      telegram_username: null,
      whatsapp: null,
      phone: "+79257653726",
      socials: [{ kind: "max", value: "207081125" }],
      custom_fields: {
        max_chat_id: "207081125",
        enrichment: { channels: { max: { exists: true, userId: "58535808" } } },
      },
    });
    expect(byEnrichmentUserId).toBe("user:58535808");

    const legacyChatFallback = svc.recipientFor("max", {
      telegram_chat_id: null,
      telegram_username: null,
      whatsapp: null,
      phone: "+79257653726",
      socials: [],
      custom_fields: { max_chat_id: "207081125" },
    });
    expect(legacyChatFallback).toBe("207081125");
  });

  it("MaxBridgeService.sendMessage strips user: prefix into peerUserId", async () => {
    const bridge = new MaxBridgeService();
    const capturedBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response(JSON.stringify({ ok: true, messageId: "m-1" }), { status: 200 });
    });

    const res = await bridge.sendMessage({
      tenantId: "t-1",
      botId: "b-1",
      recipient: "user:58535808",
      text: "Тест",
    });

    expect(res.ok).toBe(true);
    expect(capturedBodies).toHaveLength(1);
    expect(capturedBodies[0]?.peerUserId).toBe("58535808");
    expect(capturedBodies[0]?.resolvePhone).toBeUndefined();
  });
});
