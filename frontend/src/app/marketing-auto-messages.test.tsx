import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type {
  AutoMessageDeliveryDTO,
  StageRuleDTO,
} from "@/lib/api/use-stage-rules";

const MOCK_RULE: StageRuleDTO = {
  id: "rule-1",
  tenantId: "tenant-1",
  pipelineId: "pipe-1",
  stageId: "stage-won",
  channelAccountId: null,
  channel: "max",
  name: "Запрос отзыва после выдачи",
  delaySeconds: 0,
  templateText: "",
  mediaUrl: null,
  mediaType: null,
  isActive: true,
  triggerType: "stage_change",
  retentionDays: null,
  retentionStageFilter: "won",
  retentionCooldownDays: null,
  generationMode: "ai",
  aiPromptFormat: "Попроси оставить отзыв",
  externalLinkUrl: "https://yandex.ru/maps/test",
  externalLinkLabel: "Яндекс Карты",
  contextDepth: "last_deal_with_items",
  languageMode: "auto",
  channelMode: "all_connected",
  targetChannels: ["max", "telegram"],
  channelAccountOverrides: {},
  quietHoursStart: 21,
  quietHoursEnd: 9,
  timezone: "Europe/Moscow",
  sentCount: 12,
  failedCount: 1,
  createdAt: "2026-12-24T12:00:00.000Z",
  updatedAt: "2026-12-24T12:00:00.000Z",
};

const mockOptOutMutateAsync = vi.fn().mockResolvedValue({
  contactId: "contact-1",
  optOut: true,
  cancelledDeliveries: 1,
});

const MOCK_DELIVERY: AutoMessageDeliveryDTO = {
  id: "del-1",
  ruleId: "rule-1",
  ruleName: "Запрос отзыва после выдачи",
  dealId: "deal-1",
  dealTitle: "Ремонт Toua GSN50",
  contactId: "contact-1",
  contactName: "Максим",
  contactPhone: "+79991234567",
  contactIdentifier: "+79991234567",
  contactOptOut: false,
  dealClosedAt: "2026-12-10T10:00:00.000Z",
  daysSinceClosed: 15,
  triggerType: "stage_change",
  idempotencyKey: "stage:rule-1:deal-1:max",
  channel: "max",
  channelAccountId: "acc-1",
  recipient: "user:123",
  dealMessageId: "msg-1",
  generatedText: "Максим, здравствуйте! Спасибо за обращение.",
  generationSource: "ai",
  aiModel: "gemini-3.5-flash-lite",
  status: "sent",
  skipReason: null,
  errorMessage: null,
  isFallback: false,
  fallbackFromDeliveryId: null,
  fallbackSentChannels: [],
  fallbackCount: 0,
  scheduledFor: "2026-12-24T12:00:00.000Z",
  sentAt: "2026-12-24T12:01:00.000Z",
  createdAt: "2026-12-24T12:00:00.000Z",
};

const MOCK_FAILED_DELIVERY: AutoMessageDeliveryDTO = {
  ...MOCK_DELIVERY,
  id: "del-failed",
  contactId: "contact-2",
  contactName: "Алексей",
  contactIdentifier: "+79048018499",
  dealId: "deal-2",
  dealTitle: "Ремонт Toua DCCN40",
  channel: "max",
  generatedText: "Алексей, здравствуйте! Подскажите, как работает инструмент?",
  status: "failed",
  errorMessage: "Контакт не найден в MAX по номеру телефона",
  fallbackSentChannels: ["whatsapp"],
  fallbackCount: 2,
};

const MOCK_FALLBACK_DELIVERY: AutoMessageDeliveryDTO = {
  ...MOCK_DELIVERY,
  id: "del-fallback",
  contactId: "contact-2",
  contactName: "Алексей",
  contactIdentifier: "+79048018499",
  dealId: "deal-2",
  dealTitle: "Ремонт Toua DCCN40",
  channel: "whatsapp",
  status: "sent",
  isFallback: true,
  fallbackFromDeliveryId: "del-failed",
};

vi.mock("@/lib/auth/use-auth", () => ({
  useAuth: () => ({
    user: {
      id: "user-1",
      role: "owner",
      permissions: new Set(["deals:read", "deals:write", "tenant:admin"]),
    },
  }),
}));

vi.mock("@/lib/utils/use-record-param", () => ({
  useRecordParam: () => ({
    recordId: null,
    openRecord: vi.fn(),
    closeRecord: vi.fn(),
  }),
}));

vi.mock("@/lib/api/use-deals", () => ({
  usePipelines: () => ({ data: [{ id: "pipe-1", name: "Основная", sortOrder: 0 }] }),
  useKanban: () => ({
    data: [{ stageId: "stage-won", stageName: "Успешно реализовано" }],
  }),
}));

vi.mock("@/lib/api/use-stage-rules", () => ({
  useStageRules: () => ({ data: [MOCK_RULE], isLoading: false }),
  useToggleStageRule: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSetContactAutoMessageOptOut: () => ({
    mutateAsync: mockOptOutMutateAsync,
    isPending: false,
  }),
  useAutoMessageDeliveries: () => ({
    data: { items: [MOCK_DELIVERY, MOCK_FAILED_DELIVERY, MOCK_FALLBACK_DELIVERY], total: 3 },
    isLoading: false,
  }),
}));

vi.mock("@/components/marketing/AutoMessageRuleSheet", () => ({
  AutoMessageRuleSheet: () => null,
}));

import MarketingAutoMessagesPage from "./(dashboard)/marketing/auto-messages/page";

describe("MarketingAutoMessagesPage table cell spacing", () => {
  it("оборачивает все ячейки правил в RecordCellShell и выравнивает sentCount/isActive", () => {
    const { container } = render(<MarketingAutoMessagesPage />);

    const nameText = screen.getByText("Запрос отзыва после выдачи");
    expect(nameText.closest(".group\\/cell")?.className).toContain("px-1");

    const countText = screen.getByText("12");
    expect(countText.closest(".group\\/cell")?.className).toContain("justify-end");

    const toggle = container.querySelector('[role="switch"]');
    expect(toggle?.closest(".group\\/cell")?.className).toContain("justify-center");

    const cellWrappers = container.querySelectorAll(".group\\/cell");
    expect(cellWrappers.length).toBe(7);
    for (const wrapper of cellWrappers) {
      expect(wrapper.className).toContain("px-1");
      expect(wrapper.firstElementChild?.className).toContain("px-1.5");
    }
  });

  it("оборачивает все ячейки журнала доставок в RecordCellShell, показывает ссылки, закрытие сделки и opt-out", () => {
    const { container } = render(<MarketingAutoMessagesPage />);

    fireEvent.click(screen.getByText("Журнал отправок"));

    const dealLink = screen.getByText("Ремонт Toua GSN50").closest("a");
    expect(dealLink?.getAttribute("href")).toBe("/crm/deals?record=deal-1");

    const contactLink = screen.getByText("Максим").closest("a");
    expect(contactLink?.getAttribute("href")).toBe("/crm/contacts?record=contact-1");

    expect(screen.getByText("+79991234567")).toBeDefined();
    expect(screen.getByText("15 дн.")).toBeDefined();

    const cellWrappers = container.querySelectorAll(".group\\/cell");
    expect(cellWrappers.length).toBe(27);
    for (const wrapper of cellWrappers) {
      expect(wrapper.className).toContain("px-1");
      expect(wrapper.firstElementChild?.className).toContain("px-1.5");
    }

    expect(
      screen.getByText("Контакт не найден в MAX по номеру телефона"),
    ).toBeDefined();
    expect(screen.getByText("→ whatsapp")).toBeDefined();
    expect(screen.getByText("Резерв")).toBeDefined();

    const optOutSwitch = screen.getByRole("switch", { name: /Не писать контакту Максим/i });
    fireEvent.click(optOutSwitch);
    expect(mockOptOutMutateAsync).toHaveBeenCalledWith({
      contactId: "contact-1",
      optOut: true,
    });
  });
});
