import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoriesService, enumerateDates, zonedDateTimeToUtc } from "../modules/stories/stories.service.js";
import * as dbClient from "../db/client.js";
import { queueManager } from "../infrastructure/queue.js";
import {
  clearOutboundSenders,
  registerStoryDeleter,
  registerStoryPublisher,
} from "../modules/channels/outbound-registry.js";
import {
  signInstagramOAuthState,
  verifyInstagramOAuthState,
} from "../modules/stories/instagram-stories.service.js";
import {
  signVkOAuthState,
  verifyVkOAuthState,
} from "../modules/stories/vk-stories.service.js";
import {
  buildMaxAndroidUserAgent,
  buildMaxDesktopUserAgent,
  buildMaxStorySettingsBitmask,
  MaxStorySettingBit,
  resolveMaxClientMode,
} from "../modules/messaging/adapters/max/max-protocol.js";

function makeStoryRow(overrides: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  return {
    id: "story-1",
    tenant_id: "11111111-1111-1111-1111-111111111111",
    channel_account_id: "acc-tg-1",
    channel_account_label: "Основной TG",
    channel: "telegram",
    media_url: "https://storage.getvoxly.ru/stories/photo1.jpg",
    burned_media_url: null,
    media_type: "photo",
    text: "Скидка на ремонт 20%!",
    link_url: "https://getvoxly.ru/promo",
    link_text: "Записаться",
    styling: {},
    ttl_seconds: 86400,
    auto_delete_after_minutes: null,
    delete_at: null,
    deleted_at: null,
    external_story_id: null,
    external_meta: {},
    error_message: null,
    batch_id: null,
    slot_index: null,
    timezone: "Europe/Moscow",
    views_count: 0,
    reactions_count: 0,
    status: "scheduled",
    scheduled_at: null,
    posted_at: now,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

describe("StoriesService", () => {
  const service = new StoriesService();
  const tenantId = "11111111-1111-1111-1111-111111111111";

  beforeEach(() => {
    vi.restoreAllMocks();
    clearOutboundSenders();
    vi.spyOn(queueManager, "enqueue").mockResolvedValue("job-1" as unknown as never);
  });

  it("немедленно публикует сторис через адаптер и сохраняет externalStoryId", async () => {
    const insertedRow = makeStoryRow({ id: "story-imm-1", status: "scheduled" });
    const publishedRow = makeStoryRow({
      id: "story-imm-1",
      status: "published",
      external_story_id: "777",
    });

    const publishedPayloads: unknown[] = [];
    registerStoryPublisher("telegram", async (payload) => {
      publishedPayloads.push(payload);
      return { ok: true, externalId: "777", externalMeta: { peer: "me" } };
    });

    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO story_posts")) {
        return insertedRow as unknown as never;
      }
      if (sql.includes("SELECT sp.*") && sql.includes("FROM story_posts sp")) {
        return insertedRow as unknown as never;
      }
      if (sql.includes("UPDATE story_posts") && sql.includes("status = 'published'")) {
        return publishedRow as unknown as never;
      }
      return null as unknown as never;
    });

    const created = await service.create(tenantId, {
      channelAccountId: "acc-tg-1",
      channel: "telegram",
      mediaUrl: "https://storage.getvoxly.ru/stories/photo1.jpg",
      text: "Скидка на ремонт 20%!",
      linkUrl: "https://getvoxly.ru/promo",
      linkText: "Записаться",
    });

    expect(created.id).toBe("story-imm-1");
    expect(created.status).toBe("published");
    expect(created.externalStoryId).toBe("777");
    expect(publishedPayloads).toHaveLength(1);
    expect(publishedPayloads[0]).toMatchObject({
      tenantId,
      channelAccountId: "acc-tg-1",
      caption: "Скидка на ремонт 20%!",
    });
  });

  it("честно помечает сторис как failed, если площадка не поддерживает публикацию (MAX)", async () => {
    const insertedRow = makeStoryRow({
      id: "story-max-1",
      channel: "max",
      status: "scheduled",
    });
    let updatedFailedSql = "";

    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO story_posts")) {
        return insertedRow as unknown as never;
      }
      if (sql.includes("SELECT sp.*") && sql.includes("FROM story_posts sp")) {
        return insertedRow as unknown as never;
      }
      if (sql.includes("UPDATE story_posts") && sql.includes("status = 'failed'")) {
        updatedFailedSql = sql;
        return { ...insertedRow, status: "failed" } as unknown as never;
      }
      return null as unknown as never;
    });

    await expect(
      service.create(tenantId, {
        channelAccountId: "acc-max-1",
        channel: "max",
        mediaUrl: "https://storage.getvoxly.ru/stories/max.jpg",
        text: "Пост в MAX",
      }),
    ).rejects.toThrow();

    expect(updatedFailedSql).toContain("status = 'failed'");
  });

  it("ставит отложенную сторис в BullMQ без синхронного вызова издателя", async () => {
    const scheduledAt = new Date(Date.now() + 86_400_000).toISOString();
    const mockRow = makeStoryRow({
      id: "story-scheduled",
      channel: "telegram",
      media_type: "video",
      media_url: "https://storage.getvoxly.ru/stories/video1.mp4",
      text: "Премьера новинок",
      status: "scheduled",
      scheduled_at: scheduledAt,
    });

    const publisherSpy = vi.fn(async () => ({ ok: true as const, externalId: "999" }));
    registerStoryPublisher("telegram", publisherSpy);

    vi.spyOn(dbClient, "queryOne").mockResolvedValueOnce(mockRow as unknown as never);

    const created = await service.create(tenantId, {
      channel: "telegram",
      mediaUrl: "https://storage.getvoxly.ru/stories/video1.mp4",
      mediaType: "video",
      text: "Премьера новинок",
      scheduledAt,
    });

    expect(created.status).toBe("scheduled");
    expect(created.scheduledAt).toBe(scheduledAt);
    expect(publisherSpy).not.toHaveBeenCalled();
    expect(queueManager.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        queue: "stories",
        tenantId,
        name: "publish-story",
        data: { tenantId, storyId: "story-scheduled" },
      }),
    );
  });

  it("планирует задачу delete-story при публикации сторис с autoDeleteAfterMinutes", async () => {
    const mockStory = makeStoryRow({
      id: "story-autodel-1",
      status: "scheduled",
      auto_delete_after_minutes: 60,
    });
    const publishedStory = makeStoryRow({
      id: "story-autodel-1",
      status: "published",
      external_story_id: "555",
      auto_delete_after_minutes: 60,
      delete_at: new Date(Date.now() + 3_600_000).toISOString(),
    });

    registerStoryPublisher("telegram", async () => ({ ok: true, externalId: "555" }));

    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT sp.*") && sql.includes("FROM story_posts sp")) {
        return mockStory as unknown as never;
      }
      if (sql.includes("UPDATE story_posts") && sql.includes("status = 'published'")) {
        return publishedStory as unknown as never;
      }
      return null as unknown as never;
    });

    const published = await service.publish(tenantId, "story-autodel-1");
    expect(published.status).toBe("published");
    expect(queueManager.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        queue: "stories",
        tenantId,
        name: "delete-story",
        data: { tenantId, storyId: "story-autodel-1" },
      }),
    );
  });

  it("processDeleteJob вызывает StoryDeleter и переводит сторис в deleted", async () => {
    const publishedStory = makeStoryRow({
      id: "story-del-1",
      status: "published",
      external_story_id: "555",
    });
    const deletedStory = makeStoryRow({
      id: "story-del-1",
      status: "deleted",
      external_story_id: "555",
      deleted_at: new Date().toISOString(),
    });

    const deleterSpy = vi.fn(async () => ({ ok: true as const }));
    registerStoryDeleter("telegram", deleterSpy);

    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("status = 'deleting'")) {
        return publishedStory as unknown as never;
      }
      if (sql.includes("SELECT sp.*") && sql.includes("FROM story_posts sp")) {
        return publishedStory as unknown as never;
      }
      if (sql.includes("status = 'deleted'")) {
        return deletedStory as unknown as never;
      }
      return null as unknown as never;
    });

    await service.processDeleteJob(tenantId, "story-del-1");
    expect(deleterSpy).toHaveBeenCalledTimes(1);
    expect(deleterSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId,
        channelAccountId: "acc-tg-1",
        externalStoryId: "555",
      }),
    );
  });

  it("возвращает список сторис тенанта с пагинацией", async () => {
    vi.spyOn(dbClient, "queryOne").mockResolvedValueOnce({ total: "1" } as unknown as never);
    vi.spyOn(dbClient, "query").mockResolvedValueOnce([
      makeStoryRow({ status: "published", views_count: 42, reactions_count: 5 }),
    ] as unknown as never);

    const result = await service.list(tenantId, { limit: 10, offset: 0 });
    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.viewsCount).toBe(42);
  });

  it("previewBatch строит сетку слотов и предупреждает о нарушении антиспама (лимит/пауза/MAX)", async () => {
    vi.spyOn(dbClient, "query").mockResolvedValueOnce([
      { id: "acc-wa", channel: "whatsapp", label: "WA Магазин" },
      { id: "acc-max", channel: "max", label: "MAX Канал" },
    ] as unknown as never);

    const preview = await service.previewBatch(tenantId, {
      name: "Недельный план",
      startDate: "2026-12-29",
      endDate: "2026-12-30",
      postsPerDay: 3,
      slotTimes: ["10:00", "10:05", "18:00"],
      channelAccountIds: ["acc-wa", "acc-max"],
      rotationMode: "all_accounts",
      dailyLimitOverride: 2,
      jitterMinutes: 2,
      timezone: "Europe/Moscow",
      creatives: [
        { mediaUrl: "https://storage.getvoxly.ru/stories/c1.jpg", text: "Креатив 1" },
      ],
    });

    expect(preview.blockedReasons).toHaveLength(0);
    expect(preview.daysCount).toBe(2);
    expect(preview.totalSlots).toBe(12); // 2 дня × 3 слота × 2 аккаунта
    expect(preview.warnings.some((w) => w.includes("мягком лимите"))).toBe(true);
    expect(preview.warnings.some((w) => w.includes("Пауза между слотами"))).toBe(true);
    expect(preview.warnings.some((w) => w.includes("MAX"))).toBe(true);
  });

  it("previewBatch не предупреждает о суточном лимите при overrideAntiSpam = true", async () => {
    vi.spyOn(dbClient, "query").mockResolvedValueOnce([
      { id: "acc-tg", channel: "telegram", label: "TG" },
    ] as unknown as never);

    const preview = await service.previewBatch(tenantId, {
      name: "План с переопределением",
      startDate: "2026-12-29",
      endDate: "2026-12-29",
      postsPerDay: 3,
      slotTimes: ["09:00", "12:00", "15:00"],
      channelAccountIds: ["acc-tg"],
      dailyLimitOverride: 2,
      overrideAntiSpam: true,
      jitterMinutes: 0,
      timezone: "Europe/Moscow",
      creatives: [{ mediaUrl: "https://storage.getvoxly.ru/stories/c1.jpg" }],
    });

    expect(preview.totalSlots).toBe(3);
    expect(preview.warnings.some((w) => w.includes("мягком лимите"))).toBe(false);
    expect(preview.warnings.some((w) => w.includes("Пауза между слотами"))).toBe(false);
  });

  it("createBatch создаёт батч, слоты в story_posts и ставит задачи в очередь", async () => {
    vi.spyOn(dbClient, "query").mockResolvedValueOnce([
      { id: "acc-tg", channel: "telegram", label: "TG" },
    ] as unknown as never);

    let insertCalls = 0;
    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO story_schedule_batches")) {
        return {
          id: "batch-1",
          tenant_id: tenantId,
          name: "Пакет на 2 дня",
          start_date: "2026-12-29",
          end_date: "2026-12-30",
          posts_per_day: 2,
          slot_times: ["10:00", "16:00"],
          channel_account_ids: ["acc-tg"],
          rotation_mode: "all_accounts",
          ttl_seconds: 86400,
          auto_delete_after_minutes: 720,
          daily_limit_override: 10,
          min_interval_minutes: null,
          jitter_minutes: 2,
          timezone: "Europe/Moscow",
          status: "active",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as unknown as never;
      }
      if (sql.includes("INSERT INTO story_posts")) {
        insertCalls += 1;
        return { id: `story-batch-${insertCalls}` } as unknown as never;
      }
      return null as unknown as never;
    });

    const result = await service.createBatch(tenantId, {
      name: "Пакет на 2 дня",
      startDate: "2026-12-29",
      endDate: "2026-12-30",
      postsPerDay: 2,
      slotTimes: ["10:00", "16:00"],
      channelAccountIds: ["acc-tg"],
      autoDeleteAfterMinutes: 720,
      timezone: "Europe/Moscow",
      creatives: [{ mediaUrl: "https://storage.getvoxly.ru/stories/c1.jpg", text: "Акция" }],
    });

    expect(result.batch.id).toBe("batch-1");
    expect(result.createdCount).toBe(4);
    expect(insertCalls).toBe(4);
    expect(queueManager.enqueue).toHaveBeenCalledTimes(4);
  });

  it("корректно перечисляет даты и учитывает часовой пояс Europe/Moscow", () => {
    expect(enumerateDates("2026-12-29", "2027-01-02")).toEqual([
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
    const utc = zonedDateTimeToUtc("2026-12-29", "12:00", "Europe/Moscow");
    expect(utc.toISOString()).toBe("2026-12-29T09:00:00.000Z");
  });
});

describe("OAuth HMAC state (Instagram & VK)", () => {
  const tenantId = "11111111-1111-1111-1111-111111111111";

  it("Instagram: подписывает и проверяет валидный state, отклоняет подделку и просроченный", () => {
    const valid = signInstagramOAuthState(tenantId, "/marketing/stories");
    const decoded = verifyInstagramOAuthState(valid);
    expect(decoded.tenantId).toBe(tenantId);
    expect(decoded.provider).toBe("instagram");
    expect(decoded.returnUrl).toBe("/marketing/stories");

    const [encoded, sig] = valid.split(".");
    const tampered = `${encoded}.${sig?.slice(0, -1)}X`;
    expect(() => verifyInstagramOAuthState(tampered)).toThrow();
    expect(() => verifyInstagramOAuthState("broken")).toThrow();

    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValueOnce(1_000);
    const oldState = signInstagramOAuthState(tenantId, "/marketing/stories");
    nowSpy.mockReturnValueOnce(1_000 + 16 * 60 * 1000);
    expect(() => verifyInstagramOAuthState(oldState)).toThrow();
    nowSpy.mockRestore();
  });

  it("VK: подписывает и проверяет валидный state, отклоняет подделку и просроченный", () => {
    const valid = signVkOAuthState(tenantId, "/marketing/stories");
    const decoded = verifyVkOAuthState(valid);
    expect(decoded.tenantId).toBe(tenantId);
    expect(decoded.provider).toBe("vk");

    const [encoded, sig] = valid.split(".");
    const tampered = `${encoded}.${sig?.slice(0, -1)}Z`;
    expect(() => verifyVkOAuthState(tampered)).toThrow();

    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValueOnce(2_000);
    const oldState = signVkOAuthState(tenantId, "/marketing/stories");
    nowSpy.mockReturnValueOnce(2_000 + 16 * 60 * 1000);
    expect(() => verifyVkOAuthState(oldState)).toThrow();
    nowSpy.mockRestore();
  });
});

describe("MAX protocol v11 app profiles & stories helpers", () => {
  const service = new StoriesService();
  const tenantId = "11111111-1111-1111-1111-111111111111";

  beforeEach(() => {
    vi.restoreAllMocks();
    clearOutboundSenders();
    vi.spyOn(queueManager, "enqueue").mockResolvedValue("job-1" as unknown as never);
  });

  it("resolveMaxClientMode корректно определяет android / desktop / web", () => {
    expect(resolveMaxClientMode({ deviceType: "ANDROID" })).toBe("android");
    expect(resolveMaxClientMode({ deviceType: "DESKTOP" })).toBe("desktop");
    expect(resolveMaxClientMode({ deviceType: "WEB" })).toBe("web");
    expect(resolveMaxClientMode(null)).toBe("web");
  });

  it("buildMaxAndroidUserAgent и buildMaxDesktopUserAgent формируют профили приложения v26.46.0", () => {
    const androidUa = buildMaxAndroidUserAgent(null);
    expect(androidUa.deviceType).toBe("ANDROID");
    expect(androidUa.appVersion).toBe("26.46.0");
    expect(androidUa.buildNumber).toBe(6964);
    expect(androidUa.pushDeviceType).toBe("GCM");

    const desktopUa = buildMaxDesktopUserAgent(null);
    expect(desktopUa.deviceType).toBe("DESKTOP");
    expect(desktopUa.appVersion).toBe("26.46.0");
    expect(desktopUa.deviceName).toBe("Desktop");
  });

  it("buildMaxStorySettingsBitmask кодирует приватность и запрет сохранения по StorySettingsModel", () => {
    const allWithSave = buildMaxStorySettingsBitmask("all", false);
    expect(allWithSave & MaxStorySettingBit.ALL).toBe(MaxStorySettingBit.ALL);
    expect(allWithSave & MaxStorySettingBit.CONTACTS_ONLY).toBe(0);
    expect(allWithSave & MaxStorySettingBit.CAN_SAVE).toBe(MaxStorySettingBit.CAN_SAVE);

    const contactsNoSave = buildMaxStorySettingsBitmask("contacts", true);
    expect(contactsNoSave & MaxStorySettingBit.CONTACTS_ONLY).toBe(MaxStorySettingBit.CONTACTS_ONLY);
    expect(contactsNoSave & MaxStorySettingBit.ALL).toBe(0);
    expect(contactsNoSave & MaxStorySettingBit.CAN_SAVE).toBe(0);
  });

  it("StoriesService.create публикует сторис в MAX через зарегистрированный publisher", async () => {
    const insertedRow = makeStoryRow({
      id: "story-max-pub-1",
      channelAccountId: "acc-max-1",
      channel_account_id: "acc-max-1",
      channel: "max",
      status: "scheduled",
    });
    const publishedRow = makeStoryRow({
      id: "story-max-pub-1",
      channel_account_id: "acc-max-1",
      channel: "max",
      status: "published",
      external_story_id: "987654321",
    });

    const maxPayloads: unknown[] = [];
    registerStoryPublisher("max", async (payload) => {
      maxPayloads.push(payload);
      return { ok: true, externalId: "987654321", externalMeta: { clientMode: "desktop" } };
    });

    vi.spyOn(dbClient, "queryOne").mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO story_posts")) return insertedRow as unknown as never;
      if (sql.includes("SELECT sp.*") && sql.includes("FROM story_posts sp")) {
        return insertedRow as unknown as never;
      }
      if (sql.includes("UPDATE story_posts") && sql.includes("status = 'published'")) {
        return publishedRow as unknown as never;
      }
      return null as unknown as never;
    });

    const created = await service.create(tenantId, {
      channelAccountId: "acc-max-1",
      channel: "max",
      mediaUrl: "https://storage.getvoxly.ru/stories/max.jpg",
      linkUrl: "https://remtoua.getvoxly.ru",
      text: "Сторис в MAX",
    });

    expect(created.status).toBe("published");
    expect(created.externalStoryId).toBe("987654321");
    expect(maxPayloads).toHaveLength(1);
    expect(maxPayloads[0]).toMatchObject({
      channelAccountId: "acc-max-1",
      linkUrl: "https://remtoua.getvoxly.ru",
    });
  });
});
