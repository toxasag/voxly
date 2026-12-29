import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockCapabilities = {
  accounts: [
    {
      accountId: "acc-tg-1",
      channel: "telegram",
      label: "Основной TG",
      externalId: "+79990001122",
      status: "connected",
      usedToday: 1,
      scheduledToday: 2,
      dailyLimit: 10,
      capabilities: {
        channel: "telegram",
        label: "Telegram (MTProto)",
        supported: true,
        supportsMediaPhoto: true,
        supportsMediaVideo: true,
        supportsTextOnly: false,
        supportsClickableLink: true,
        supportsStickers: true,
        supportsPolls: false,
        supportsGeo: true,
        supportsWeather: true,
        supportsReactions: true,
        supportsMentions: true,
        supportsHashtags: true,
        supportsCaptionEntities: true,
        supportsPrivacy: true,
        supportsPin: true,
        supportsNoForwards: true,
        supportsDeleteBeforeTtl: true,
        supportsBurnInOverlay: false,
        supportedTtlSeconds: [21600, 43200, 86400, 172800],
        defaultDailyLimit: 10,
        defaultMinIntervalMinutes: 10,
        maxCaptionLength: 2048,
      },
    },
    {
      accountId: "acc-max-1",
      channel: "max",
      label: "MAX Канал",
      externalId: "max-1",
      status: "connected",
      usedToday: 0,
      scheduledToday: 0,
      dailyLimit: 0,
      capabilities: {
        channel: "max",
        label: "MAX",
        supported: false,
        unsupportedReason: "У MAX пока нет публичного API для сторис",
        supportsMediaPhoto: false,
        supportsMediaVideo: false,
        supportsTextOnly: false,
        supportsClickableLink: false,
        supportsStickers: false,
        supportsPolls: false,
        supportsGeo: false,
        supportsWeather: false,
        supportsReactions: false,
        supportsMentions: false,
        supportsHashtags: false,
        supportsCaptionEntities: false,
        supportsPrivacy: false,
        supportsPin: false,
        supportsNoForwards: false,
        supportsDeleteBeforeTtl: false,
        supportsBurnInOverlay: false,
        supportedTtlSeconds: [],
        defaultDailyLimit: 0,
        defaultMinIntervalMinutes: 0,
        maxCaptionLength: 0,
      },
    },
  ],
  channels: [],
  oauthConfigured: {
    instagram: false,
    vk: false,
  },
  defaults: {
    dailyLimit: 10,
    minIntervalMinutesDefault: 10,
    minIntervalMinutesWhatsapp: 15,
    jitterMinutes: 2,
  },
};

const mockStories = {
  items: [
    {
      id: "story-1",
      tenantId: "t-1",
      channelAccountId: "acc-tg-1",
      channelAccountLabel: "Основной TG",
      channel: "telegram",
      mediaUrl: "https://storage.getvoxly.ru/stories/photo1.jpg",
      burnedMediaUrl: null,
      mediaType: "photo",
      text: "Акция выходного дня",
      linkUrl: "https://getvoxly.ru",
      linkText: "Перейти",
      styling: {},
      ttlSeconds: 86400,
      autoDeleteAfterMinutes: 720,
      deleteAt: "2026-12-30T12:00:00.000Z",
      deletedAt: null,
      externalStoryId: null,
      externalMeta: {},
      errorMessage: null,
      batchId: null,
      slotIndex: null,
      timezone: "Europe/Moscow",
      viewsCount: 0,
      reactionsCount: 0,
      status: "scheduled",
      scheduledAt: "2026-12-29T12:00:00.000Z",
      postedAt: "2026-12-29T09:00:00.000Z",
      createdAt: "2026-12-29T09:00:00.000Z",
      updatedAt: "2026-12-29T09:00:00.000Z",
    },
  ],
  total: 1,
};

const noopMutation = () => ({
  mutateAsync: vi.fn().mockResolvedValue({}),
  mutate: vi.fn(),
  isPending: false,
});

let mockUserPermissions = new Set([
  "stories:read",
  "stories:write",
  "stories:publish",
  "tenant:admin",
]);

vi.mock("@/lib/auth/use-auth", () => ({
  useAuth: () => ({
    user: {
      id: "u-1",
      email: "admin@getvoxly.ru",
      name: "Admin",
      role: "owner",
      permissions: mockUserPermissions,
    },
    tenant: {
      id: "t-1",
      name: "Test Tenant",
      installedModules: [],
    },
  }),
}));

vi.mock("@/lib/api/use-stories", () => ({
  useStoryCapabilities: () => ({ data: mockCapabilities, isLoading: false }),
  useStories: () => ({ data: mockStories, isLoading: false }),
  useCreateStory: noopMutation,
  useUpdateStory: noopMutation,
  usePublishStory: noopMutation,
  useDeleteStory: noopMutation,
  useDeleteStoryRemote: noopMutation,
  usePreviewStoryBatch: noopMutation,
  useCreateStoryBatch: noopMutation,
  useUploadStoryMedia: noopMutation,
  useStartStoryOAuth: noopMutation,
  useConnectInstagramManual: noopMutation,
  useConnectVkManual: noopMutation,
}));

import MarketingStoriesPage from "./(dashboard)/marketing/stories/page";

function renderStories(ui: React.ReactElement) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );
}

describe("Marketing Stories Page v2", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUserPermissions = new Set([
      "stories:read",
      "stories:write",
      "stories:publish",
      "tenant:admin",
    ]);
  });

  it("рендерит страницу для пользователя с правом tenant:admin без явного stories:read", () => {
    mockUserPermissions = new Set(["tenant:admin"]);
    renderStories(<MarketingStoriesPage />);

    expect(screen.getByText("Истории (Stories)")).toBeDefined();
    expect(screen.getByRole("tab", { name: /Календарь/i })).toBeDefined();
  });

  it("рендерит шапку, вкладки Календарь / Пакетный планировщик / Журнал", () => {
    renderStories(<MarketingStoriesPage />);

    expect(screen.getByText("Истории (Stories)")).toBeDefined();
    expect(screen.getByRole("tab", { name: /Календарь/i })).toBeDefined();
    expect(screen.getByRole("tab", { name: /Пакетный планировщик/i })).toBeDefined();
    expect(screen.getByRole("tab", { name: /Журнал \(1\)/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /Новая сторис/i })).toBeDefined();
  });

  it("переключает режимы календаря День / Неделя / Месяц", () => {
    renderStories(<MarketingStoriesPage />);

    expect(screen.getByRole("button", { name: "День" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Неделя" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Месяц" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Неделя" }));
    fireEvent.click(screen.getByRole("button", { name: "День" }));
  });

  it("открывает пакетный планировщик с ползунком 1–10 сторис/день и горизонтами", () => {
    renderStories(<MarketingStoriesPage />);

    fireEvent.click(screen.getByRole("tab", { name: /Пакетный планировщик/i }));
    expect(screen.getByText(/Горизонт планирования/i)).toBeDefined();
    expect(screen.getByText(/Сторис в день:/i)).toBeDefined();
    const slider = screen.getByRole("slider");
    expect(slider.getAttribute("min")).toBe("1");
    expect(slider.getAttribute("max")).toBe("10");
  });

  it("открывает вкладку Журнал со списком сторис", () => {
    renderStories(<MarketingStoriesPage />);

    fireEvent.click(screen.getByRole("tab", { name: /Журнал \(1\)/i }));
    expect(screen.getByText("Акция выходного дня")).toBeDefined();
    expect(screen.getByText("Запланировано")).toBeDefined();
  });

  it("открывает StoryEditorSheet при нажатии «Новая сторис»", () => {
    renderStories(<MarketingStoriesPage />);

    fireEvent.click(screen.getByRole("button", { name: /Новая сторис/i }));
    expect(screen.getByText(/Автоудаление/i)).toBeDefined();
    expect(screen.getByText(/Предпросмотр/i)).toBeDefined();
  });
});
