import { afterEach, describe, expect, it, vi } from "vitest";
import type { IncomingEvent, OutboundAttachment, SendMessageParams } from "../modules/messaging/adapters/IMessagingAdapter.js";
import {
  MaxProtocolError,
  MaxTsAdapter,
  selectMaxVideoPlayUrl,
} from "../modules/messaging/adapters/max/MaxTsAdapter.js";
import {
  MAX_DEFAULT_HEADER_UA,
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
  ws: { readyState: number; send: (buf: Buffer | Uint8Array) => void; close: () => void };
  wsClosed?: boolean;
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
  contacts: Map<
    string,
    {
      id?: number | string | bigint;
      phone?: string;
      names?: Array<{ firstName?: string; lastName?: string; type?: string }>;
      username?: string;
      isBot?: boolean;
      options?: Array<string | { value?: string }>;
    }
  >;
  pendingRequests: Map<number, unknown>;
  retryQueue: unknown[];
  attachWaiters: Map<string, { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>;
  photoUrlCache: Map<string, string>;
  reconnectAttempts: number;
  connected: boolean;
  authorized: boolean;
  manuallyClosed: boolean;
  fatalError: boolean;
  writeFirstRestricted?: boolean;
  restrictionExpirationMs?: number | null;
  restrictionCodes?: string[];
}

function createFakeSession(selfUserId = "345711686"): {
  session: FakeSession;
  sentFrames: SentWsFrame[];
} {
  const sentFrames: SentWsFrame[] = [];
  const session: FakeSession = {
    wsClosed: false,
    ws: {
      readyState: 1, // WebSocket.OPEN
      send: (buf: Buffer | Uint8Array) => {
        sentFrames.push(unpackMaxFrame<Record<string, unknown>>(buf));
      },
      close: () => {
        session.wsClosed = true;
        session.ws.readyState = 3;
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
  sessions: Map<string, FakeSession>;
  getOrCreateSession: (tenantId: string, channelAccountId: string) => Promise<FakeSession>;
  resolveTargetChatId: (session: FakeSession, recipient: string) => Promise<number | bigint>;
  applyLoginState: (session: FakeSession, resp: Record<string, unknown>) => void;
  handleRawFrame: (session: FakeSession, rawData: Buffer) => void;
  lookupContactInfo: (
    session: FakeSession,
    userId: string,
    forceRefresh?: boolean,
  ) => Promise<{
    firstName?: string;
    lastName?: string;
    senderName: string;
    phone?: string;
    username?: string;
    link?: string;
    isBot?: boolean;
  } | null>;
  uploadAttachment: (
    session: FakeSession,
    att: OutboundAttachment,
  ) => Promise<Record<string, unknown>>;
  persistSessionUpdate: (
    session: FakeSession,
    updates: {
      token?: string;
      status?: "connected" | "error";
      statusMessage?: string;
      clearSession?: boolean;
      maxUserId?: string | null;
    },
  ) => Promise<void>;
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
    vi.unstubAllEnvs();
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
      internal.handleRawFrame(
        session,
        packMaxFrame({
          cmd: MaxCommand.REQUEST,
          seq: 10,
          opcode: MaxOpcode.NOTIF_ATTACH,
          payload: { fileId: 777111 },
        }),
      );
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
    vi.stubEnv("DATABASE_URL", "postgres://postgres:postgres@127.0.0.1:5432/getvoxly_test");
    vi.stubEnv("JWT_SECRET", "test-jwt-secret-at-least-32-chars-long-for-vitest");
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

  it("downloadMedia uses AUDIO_PLAY (301) for audio attachments", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession();

    internal.getOrCreateSession = async () => session;
    const rpcCalls: Array<{ opcode: number; payload: unknown }> = [];
    internal.sendRpc = async (_sess, opcode, payload) => {
      rpcCalls.push({ opcode, payload });
      return { opus: "https://cdn.example.test/voice.ogg" };
    };

    const audioBytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00]);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(audioBytes, {
        status: 200,
        headers: { "Content-Type": "application/octet-stream" },
      }),
    );

    const res = await adapter.downloadMedia(
      session.tenantId,
      session.channelAccountId,
      "max:207081125:117727828719703320:audio:998877",
    );

    expect(res.ok).toBe(true);
    expect(res.mimeType).toBe("audio/ogg");
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]?.opcode).toBe(MaxOpcode.AUDIO_PLAY);
    expect(rpcCalls[0]?.payload).toEqual({
      audioId: 998877,
      chatId: 207081125,
      messageId: 117727828719703320n,
    });
  });

  it("downloadMedia uses PHOTO_URL_REFRESH (203) on cache miss and on 403 expired URL", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession();
    const fileId = "max:207081125:117727828719703320:photo:60257021032";
    session.photoUrlCache.set(fileId, "https://cdn.example.test/expired.jpg");

    internal.getOrCreateSession = async () => session;
    const rpcCalls: Array<{ opcode: number; payload: unknown }> = [];
    internal.sendRpc = async (_sess, opcode, payload) => {
      rpcCalls.push({ opcode, payload });
      return { media: [{ baseUrl: "https://cdn.example.test/fresh.jpg" }] };
    };

    const fetchUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      fetchUrls.push(url);
      if (url.includes("expired")) {
        return new Response("Forbidden", { status: 403 });
      }
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      });
    });

    const res = await adapter.downloadMedia(session.tenantId, session.channelAccountId, fileId);
    expect(res.ok).toBe(true);
    expect(res.mimeType).toBe("image/jpeg");
    expect(fetchUrls).toEqual([
      "https://cdn.example.test/expired.jpg",
      "https://cdn.example.test/fresh.jpg",
    ]);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]?.opcode).toBe(MaxOpcode.PHOTO_URL_REFRESH);
    expect(session.photoUrlCache.get(fileId)).toBe("https://cdn.example.test/fresh.jpg");
  });

  it("handleRawFrame handles LOGOUT (20), delete (140/142), transcription (293) and reactions (155)", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession();

    const persistCalls: Array<Record<string, unknown>> = [];
    internal.persistSessionUpdate = async (_sess, updates) => {
      persistCalls.push(updates);
    };

    const events: IncomingEvent[] = [];
    adapter.subscribeToEvents((ev) => events.push(ev));

    internal.handleRawFrame(
      session,
      packMaxFrame({
        cmd: MaxCommand.REQUEST,
        seq: 1,
        opcode: MaxOpcode.NOTIF_MSG_DELETE,
        payload: { chat: { id: 207081125 }, messageIds: [111n, 222n] },
      }),
    );
    internal.handleRawFrame(
      session,
      packMaxFrame({
        cmd: MaxCommand.REQUEST,
        seq: 2,
        opcode: MaxOpcode.NOTIF_MSG_DELETE_RANGE,
        payload: { chatId: 207081125, startTime: 1000, endTime: 2000 },
      }),
    );
    internal.handleRawFrame(
      session,
      packMaxFrame({
        cmd: MaxCommand.REQUEST,
        seq: 3,
        opcode: MaxOpcode.NOTIF_TRANSCRIPTION,
        payload: {
          chatId: 207081125,
          messageId: 333n,
          mediaId: 444,
          transcription: "Привет, проверьте статус заказа",
          transcriptionStatus: 2,
        },
      }),
    );
    internal.handleRawFrame(
      session,
      packMaxFrame({
        cmd: MaxCommand.REQUEST,
        seq: 4,
        opcode: MaxOpcode.NOTIF_REACTIONS_CHANGED,
        payload: { chatId: 207081125, messageId: 333n, reactionInfo: { totalCount: 1 } },
      }),
    );

    expect(events).toHaveLength(4);
    expect(events[0]?.eventType).toBe("message_deleted");
    expect(events[0]?.deletedMessageIds).toEqual(["111", "222"]);
    expect(events[1]?.deletedRange).toEqual({ startTime: 1000, endTime: 2000 });
    expect(events[2]?.eventType).toBe("transcription");
    expect(events[2]?.transcription?.text).toBe("Привет, проверьте статус заказа");
    expect(events[3]?.eventType).toBe("reaction");
    expect(events[3]?.reaction?.messageId).toBe("333");

    internal.handleRawFrame(
      session,
      packMaxFrame({ cmd: MaxCommand.REQUEST, seq: 5, opcode: MaxOpcode.LOGOUT }),
    );
    expect(session.fatalError).toBe(true);
    expect(session.authorized).toBe(false);
    expect(session.wsClosed).toBe(true);
    expect(persistCalls[0]?.clearSession).toBe(true);
    expect(persistCalls[0]?.status).toBe("error");
  });

  it("sendMessage splits text and FILE attachment into two messages (allow_message_text_with_files=false)", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession();

    internal.getOrCreateSession = async () => session;
    internal.resolveTargetChatId = async () => 207081125;
    internal.uploadAttachment = async () => ({ _type: "FILE", fileId: 555001 });

    const sentMessages: Array<{ text: unknown; attaches: unknown }> = [];
    internal.sendRpc = async (_sess, opcode, payload) => {
      if (opcode === MaxOpcode.MSG_SEND) {
        const msg = (payload as { message: { text: unknown; attaches: unknown } }).message;
        sentMessages.push({ text: msg.text, attaches: msg.attaches });
        return { message: { id: 9001n, time: Date.now() } };
      }
      return {};
    };

    const params: SendMessageParams = {
      tenantId: session.tenantId,
      channelAccountId: session.channelAccountId,
      recipient: "user:58535808",
      text: "Счёт на оплату № СЧ-17",
      attachments: [
        {
          type: "document",
          buffer: Buffer.from("%PDF"),
          fileName: "Invoice.pdf",
          mimeType: "application/pdf",
        },
      ],
    };

    const res = await adapter.sendMessage(params);
    expect(res.ok).toBe(true);
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[0]).toEqual({ text: "Счёт на оплату № СЧ-17", attaches: [] });
    expect(sentMessages[1]).toEqual({ text: null, attaches: [{ _type: "FILE", fileId: 555001 }] });
  });

  it("transcribeMedia (202) and reactToMessage (178/179) send valid RPC payloads", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession();

    internal.getOrCreateSession = async () => session;
    const rpcCalls: Array<{ opcode: number; payload: unknown }> = [];
    internal.sendRpc = async (_sess, opcode, payload) => {
      rpcCalls.push({ opcode, payload });
      if (opcode === MaxOpcode.TRANSCRIBE_MEDIA) {
        return { transcription: "Готово", transcriptionStatus: 2 };
      }
      return {};
    };

    const tr = await adapter.transcribeMedia(
      session.tenantId,
      session.channelAccountId,
      "207081125",
      "117727828719703320",
      "998877",
    );
    expect(tr).toEqual({ transcription: "Готово", status: 2 });

    await adapter.reactToMessage(
      session.tenantId,
      session.channelAccountId,
      "207081125",
      "117727828719703320",
      "👍",
    );
    await adapter.reactToMessage(
      session.tenantId,
      session.channelAccountId,
      "207081125",
      "117727828719703320",
      null,
    );

    expect(rpcCalls.map((c) => c.opcode)).toEqual([
      MaxOpcode.TRANSCRIBE_MEDIA,
      MaxOpcode.MSG_REACT,
      MaxOpcode.MSG_CANCEL_REACTION,
    ]);
    expect(rpcCalls[1]?.payload).toEqual({
      chatId: 207081125,
      messageId: 117727828719703320n,
      reaction: { reactionType: "EMOJI", id: "👍" },
    });
    expect(rpcCalls[2]?.payload).toEqual({
      chatId: 207081125,
      messageId: 117727828719703320n,
    });
  });

  it("lookupProfileByPhone falls back to session.contacts on not.found and excludes self/bots", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession("254468389");
    session.selfPhone = "+79776282049";

    session.contacts.set("254468389", {
      id: 254468389,
      phone: "+79776282049",
      names: [{ firstName: "Дэн", type: "ONEME" }],
    });
    session.contacts.set("999000111", {
      id: 999000111,
      phone: "+79164735257",
      names: [{ firstName: "Bot", type: "ONEME" }],
      isBot: true,
    });
    session.contacts.set("256269133", {
      id: 256269133,
      phone: "+79164735257",
      names: [{ firstName: "Станислав", lastName: "Дьяков", type: "ONEME" }],
    });

    internal.getOrCreateSession = async () => session;
    internal.sendRpc = async (_sess, opcode) => {
      if (opcode === MaxOpcode.CONTACT_INFO_BY_PHONE) {
        throw new MaxProtocolError("contact.not.found", "not.found", opcode);
      }
      return {};
    };

    const res = await adapter.lookupProfileByPhone(
      session.tenantId,
      session.channelAccountId,
      "+79164735257",
    );

    expect(res.exists).toBe(true);
    expect(res.userId).toBe("256269133");
    expect(res.firstName).toBe("Станислав");
    expect(res.lastName).toBe("Дьяков");
    expect(res.phone).toBe("+79164735257");
  });

  it("selectMaxVideoPlayUrl picks highest MP4_<quality> and falls back to dynamicUrl/url", () => {
    expect(
      selectMaxVideoPlayUrl({
        MP4_360: "https://cdn.example/360.mp4",
        MP4_720: "https://cdn.example/720.mp4",
        MP4_480: "https://cdn.example/480.mp4",
        HLS: "https://cdn.example/playlist.m3u8",
        EXTERNAL: "https://m.ok.ru/video/123",
      }),
    ).toBe("https://cdn.example/720.mp4");

    expect(
      selectMaxVideoPlayUrl({
        dynamicUrl: "https://cdn.example/dynamic.mp4",
      }),
    ).toBe("https://cdn.example/dynamic.mp4");

    expect(
      selectMaxVideoPlayUrl({
        url: "https://cdn.example/direct.mp4",
      }),
    ).toBe("https://cdn.example/direct.mp4");
  });

  it("downloadMedia sends Chrome User-Agent without Origin when fetching MAX video from okcdn.ru", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession("254468389");
    internal.getOrCreateSession = async () => session;

    const rpcCalls: Array<{ opcode: number; payload: unknown }> = [];
    internal.sendRpc = async (_sess, opcode, payload) => {
      rpcCalls.push({ opcode, payload });
      if (opcode === MaxOpcode.VIDEO_PLAY) {
        return {
          MP4_360: "https://maxvd370.okcdn.ru/?id=360",
          MP4_720: "https://maxvd370.okcdn.ru/?id=720&srcAg=CHROME",
          HLS: "https://maxvd370.okcdn.ru/hls",
        };
      }
      return {};
    };

    const mp4Bytes = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    let fetchedUrl = "";
    let fetchedHeaders: Record<string, string> = {};
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      fetchedUrl = typeof input === "string" ? input : input.toString();
      const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
      fetchedHeaders = { ...rawHeaders };
      return new Response(new Uint8Array(mp4Bytes), {
        status: 200,
        headers: { "content-type": "video/mp4" },
      });
    });

    const result = await adapter.downloadMedia(
      session.tenantId,
      session.channelAccountId,
      "max:7125608:117750827600998198:video:17001392660372",
    );

    expect(rpcCalls[0]?.opcode).toBe(MaxOpcode.VIDEO_PLAY);
    expect(rpcCalls[0]?.payload).toEqual({
      chatId: 7125608,
      messageId: 117750827600998198n,
      videoId: 17001392660372,
    });
    expect(fetchedUrl).toBe("https://maxvd370.okcdn.ru/?id=720&srcAg=CHROME");
    expect(fetchedHeaders["User-Agent"]).toBe(MAX_DEFAULT_HEADER_UA);
    expect(fetchedHeaders["Accept"]).toBe("*/*");
    expect(fetchedHeaders["Origin"]).toBeUndefined();
    expect(fetchedHeaders["origin"]).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.mimeType).toBe("video/mp4");
    expect(result.buffer).toEqual(mp4Bytes);
  });

  it("lookupContactInfo uses short TTL when phone is missing and picks up numeric phone 79850996780 on retry", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession("345711686");
    session.selfPhone = "+79918829870";

    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);

    let rpcCount = 0;
    internal.sendRpc = async (_sess, opcode) => {
      if (opcode === MaxOpcode.CONTACT_INFO) {
        rpcCount++;
        if (rpcCount === 1) {
          return {
            contacts: [
              {
                id: 165171366,
                names: [{ firstName: "Евгений", lastName: "", type: "ONEME" }],
              },
            ],
          };
        }
        return {
          contacts: [
            {
              id: 165171366,
              phone: 79850996780,
              names: [{ firstName: "Евгений", lastName: "", type: "ONEME" }],
            },
          ],
        };
      }
      return {};
    };

    const first = await internal.lookupContactInfo(session, "165171366");
    expect(first?.firstName).toBe("Евгений");
    expect(first?.phone).toBeUndefined();
    expect(rpcCount).toBe(1);

    // Через 4 секунды кэш без телефона должен протухнуть и перезапросить CONTACT_INFO (32)
    nowMs += 4_000;
    const second = await internal.lookupContactInfo(session, "165171366");
    expect(second?.phone).toBe("+79850996780");
    expect(rpcCount).toBe(2);
  });

  it("handleRawFrame emits contact_updated on NOTIF_CONTACT (131), NOTIF_CHAT (135) and NOTIF_MARK (130)", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession("345711686");
    session.selfPhone = "+79918829870";

    const events: IncomingEvent[] = [];
    adapter.subscribeToEvents((ev) => events.push(ev));

    // 1. NOTIF_CONTACT (131) с inline-телефоном
    internal.handleRawFrame(
      session,
      packMaxFrame({
        cmd: MaxCommand.REQUEST,
        seq: 1,
        opcode: MaxOpcode.NOTIF_CONTACT,
        payload: {
          contact: {
            id: 165171366,
            phone: 79850996780,
            names: [{ firstName: "Евгений", lastName: "", type: "ONEME" }],
          },
        },
      }),
    );

    await vi.waitFor(() => {
      expect(events).toHaveLength(1);
    });
    expect(events[0]?.eventType).toBe("contact_updated");
    expect(events[0]?.contactUpdate).toMatchObject({
      userId: "165171366",
      chatId: "490960096",
      firstName: "Евгений",
      phone: "+79850996780",
    });

    // 2. NOTIF_CHAT (135) для контакта без закэшированного телефона -> дозапрос CONTACT_INFO (32)
    session.contacts.delete("165171366");
    // Сбрасываем contactCache через NOTIF_CONTACT без телефона, затем проверяем NOTIF_CHAT
    const events2: IncomingEvent[] = [];
    const adapter2 = new MaxTsAdapter();
    const internal2 = adapter2 as unknown as TestableMaxAdapter;
    const { session: session2 } = createFakeSession("345711686");
    session2.selfPhone = "+79918829870";
    adapter2.subscribeToEvents((ev) => events2.push(ev));

    internal2.sendRpc = async (_sess, opcode) => {
      if (opcode === MaxOpcode.CONTACT_INFO) {
        return {
          contacts: [
            {
              id: 165171366,
              phone: 79850996780,
              names: [{ firstName: "Евгений", lastName: "", type: "ONEME" }],
            },
          ],
        };
      }
      return {};
    };

    internal2.handleRawFrame(
      session2,
      packMaxFrame({
        cmd: MaxCommand.REQUEST,
        seq: 2,
        opcode: MaxOpcode.NOTIF_CHAT,
        payload: {
          chat: {
            id: 490960096,
            type: "DIALOG",
            participants: { "165171366": 1796885626525, "345711686": 1796894137728 },
          },
        },
      }),
    );

    await vi.waitFor(() => {
      expect(events2).toHaveLength(1);
    });
    expect(session2.chats.has("490960096")).toBe(true);
    expect(events2[0]?.eventType).toBe("contact_updated");
    expect(events2[0]?.contactUpdate?.phone).toBe("+79850996780");

    // 3. NOTIF_MARK (130) для третьего адаптера без кэша телефона -> дозапрос CONTACT_INFO (32)
    const events3: IncomingEvent[] = [];
    const adapter3 = new MaxTsAdapter();
    const internal3 = adapter3 as unknown as TestableMaxAdapter;
    const { session: session3 } = createFakeSession("345711686");
    session3.selfPhone = "+79918829870";
    adapter3.subscribeToEvents((ev) => events3.push(ev));

    internal3.sendRpc = async (_sess, opcode) => {
      if (opcode === MaxOpcode.CONTACT_INFO) {
        return {
          contacts: [
            {
              id: 165171366,
              phone: 79850996780,
              names: [{ firstName: "Евгений", lastName: "", type: "ONEME" }],
            },
          ],
        };
      }
      return {};
    };

    internal3.handleRawFrame(
      session3,
      packMaxFrame({
        cmd: MaxCommand.REQUEST,
        seq: 3,
        opcode: MaxOpcode.NOTIF_MARK,
        payload: { chatId: 490960096 },
      }),
    );

    await vi.waitFor(() => {
      expect(events3).toHaveLength(1);
    });
    expect(events3[0]?.eventType).toBe("contact_updated");
    expect(events3[0]?.contactUpdate).toMatchObject({
      userId: "165171366",
      chatId: "490960096",
      phone: "+79850996780",
    });
  });

  it("records LOGIN profile.restrictions[1] and preserves connected session on MSG_SEND error.user.blocked.send", async () => {
    const adapter = new MaxTsAdapter();
    const internal = adapter as unknown as TestableMaxAdapter;
    const { session } = createFakeSession("345711686");
    internal.sessions.set(`${session.tenantId}:${session.channelAccountId}`, session);

    internal.applyLoginState(session, {
      profile: {
        contact: { id: 345711686, phone: 79918829870 },
        restrictions: { "1": { expiration: 2110975910838 } },
        profileOptions: [2, 3, 4],
      },
    });
    expect(session.writeFirstRestricted).toBe(true);
    expect(session.restrictionExpirationMs).toBe(2110975910838);
    expect(adapter.isAccountWriteFirstRestricted(session.channelAccountId)).toBe(true);
    expect(adapter.getRestrictedWriteFirstBotIds().has(session.channelAccountId)).toBe(true);

    // Если ограничение снято при следующем LOGIN — сбрасываем флаг
    internal.applyLoginState(session, {
      profile: {
        contact: { id: 345711686, phone: 79918829870 },
        profileOptions: [2, 3],
      },
    });
    expect(session.writeFirstRestricted).toBe(false);
    expect(adapter.isAccountWriteFirstRestricted(session.channelAccountId)).toBe(false);

    // Ошибка MSG_SEND error.user.blocked.send должна помечать writeFirstRestricted, но не отключать WS
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const persistSpy = vi.fn(async () => {});
    internal.persistSessionUpdate = persistSpy;

    const pendingPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
      session.pendingRequests.set(77, {
        opcode: MaxOpcode.MSG_SEND,
        payload: {},
        retryable: true,
        resolve,
        reject,
        timer: setTimeout(() => {}, 5000),
      });
    });

    internal.handleRawFrame(
      session,
      packMaxFrame({
        cmd: MaxCommand.ERROR,
        seq: 77,
        opcode: MaxOpcode.MSG_SEND,
        payload: {
          error: "error.user.blocked.send",
          localizedMessage: "Начать диалог не получится. Возможности профиля ограничены",
        },
      }),
    );

    await expect(pendingPromise).rejects.toThrow("Начать диалог не получится. Возможности профиля ограничены");
    expect(session.fatalError).toBe(false);
    expect(session.wsClosed).toBe(false);
    expect(session.writeFirstRestricted).toBe(true);
    expect(adapter.isAccountWriteFirstRestricted(session.channelAccountId)).toBe(true);
    expect(persistSpy).toHaveBeenCalledWith(
      session,
      expect.objectContaining({
        status: "connected",
        statusMessage: expect.stringContaining("Ограничение MAX"),
      }),
    );
    warnSpy.mockRestore();
  });
});
