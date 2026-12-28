import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import InboxPage from "./(dashboard)/inbox/page";

const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccessMock(...args),
    error: (...args: unknown[]) => toastErrorMock(...args),
  },
}));

vi.mock("@/lib/api/use-crm-chat", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    usePresence: () => ({ data: undefined, isLoading: false }),
  };
});

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const DEFAULT_THREADS = [
  {
    dealId: "1",
    contactName: "Алексей Смирнов",
    dealTitle: "MacBook Pro 16",
    stageName: "Новый лид",
    channel: "telegram",
    lastMessage: "Здравствуйте",
    lastMessageAt: new Date().toISOString(),
    lastDirection: "inbound",
    unreadCount: 1,
  },
  {
    dealId: "2",
    contactName: "Елена Васильева",
    dealTitle: "iPhone 15",
    stageName: "В работе",
    channel: "telegram_bot",
    lastMessage: "Вопрос",
    lastMessageAt: new Date().toISOString(),
    lastDirection: "inbound",
    unreadCount: 0,
  },
];

vi.mock("@/lib/api/use-inbox", () => ({
  useInboxThreads: ({ search }: { search?: string } = {}) => ({
    data: search === "iPhone" ? [DEFAULT_THREADS[1]] : DEFAULT_THREADS,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    isFetching: false,
  }),
}));

vi.mock("@/components/crm/shared/CrmChatView", () => ({
  CrmChatView: ({ entityId }: { entityId: string }) => (
    <textarea data-testid={`chat-${entityId}`} placeholder="Написать ответ клиенту" />
  ),
}));

describe("Inbox Omnichannel Page (Block 5.4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, "", "/inbox");
  });

  it("renders threads, active conversation and context card", () => {
    renderWithQuery(<InboxPage />);
    expect(screen.getByText("Входящие")).toBeDefined();
    expect(screen.getAllByText("Алексей Смирнов").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/MacBook Pro 16/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByPlaceholderText(/Написать ответ клиенту/i)).toBeDefined();
    expect(screen.getByText("Telegram Бот")).toBeDefined();
  });

  it("filters threads by search query", () => {
    renderWithQuery(<InboxPage />);
    fireEvent.change(screen.getByPlaceholderText(/Поиск по диалогам и контактам/i), { target: { value: "iPhone" } });
    expect(screen.getAllByText("Елена Васильева").length).toBeGreaterThan(0);
    expect(screen.queryByText("MacBook Pro 16")).toBeNull();
  });

  it("blurs active element when selecting a thread to prevent accidental input takeover", () => {
    renderWithQuery(<InboxPage />);
    const searchInput = screen.getByPlaceholderText(/Поиск по диалогам и контактам/i);
    searchInput.focus();
    expect(document.activeElement).toBe(searchInput);

    const threadButton = screen.getAllByRole("button").find((btn) => btn.textContent?.includes("Алексей Смирнов"));
    expect(threadButton).toBeDefined();
    if (threadButton) {
      fireEvent.click(threadButton);
      expect(document.activeElement).not.toBe(searchInput);
    }
  });

  it("reads ?deal= from URL, updates URL on thread switch, and copies direct chat link", async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    window.history.replaceState(null, "", "/inbox?deal=2");
    renderWithQuery(<InboxPage />);

    await waitFor(() => {
      expect(screen.getByTestId("chat-2")).toBeDefined();
    });

    fireEvent.click(screen.getByRole("button", { name: /Ссылка на чат/i }));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith(`${window.location.origin}/inbox?deal=2`);
      expect(toastSuccessMock).toHaveBeenCalledWith("Ссылка на чат скопирована");
    });

    const firstThreadButton = screen.getAllByRole("button").find((btn) => btn.textContent?.includes("Алексей Смирнов"));
    expect(firstThreadButton).toBeDefined();
    if (firstThreadButton) {
      fireEvent.click(firstThreadButton);
      expect(window.location.search).toBe("?deal=1");
    }
  });
});
