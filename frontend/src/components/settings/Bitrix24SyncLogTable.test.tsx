import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Bitrix24SyncLogTable } from "@/components/settings/Bitrix24SyncLogTable";
import type { Bitrix24LogsResponse, Bitrix24SyncLogDTO } from "@/lib/api/use-bitrix24";

const useBitrix24LogsMock = vi.fn();
const retryMutateAsyncMock = vi.fn();
const replayMutateAsyncMock = vi.fn();

vi.mock("@/lib/api/use-bitrix24", () => ({
  useBitrix24Logs: (params: unknown) => useBitrix24LogsMock(params),
  useRetryBitrix24Sync: () => ({
    mutateAsync: retryMutateAsyncMock,
    isPending: false,
  }),
  useReplayFailedBitrixSync: () => ({
    mutateAsync: replayMutateAsyncMock,
    isPending: false,
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

const SAMPLE_LOGS: Bitrix24SyncLogDTO[] = [
  {
    id: "log-sent-1",
    deal_id: "deal-sent-1",
    deal_title: "Заявка от +79001112233",
    contact_name: "Иван Петров",
    contact_phone: "+79001112233",
    stage_name: "Новый лид",
    status: "success",
    delivery_status: "sent",
    bitrix_lead_id: "1018565",
    response_status: 200,
    error_message: null,
    lead_source: "site_widget",
    widget_name: "МФЦ Нск(601)",
    source_id: "UC_0Q8JM0",
    channel_domain: "bankirromsk.ru",
    request_payload: { fields: { SOURCE_ID: "UC_0Q8JM0" } },
    response_body: { result: 1018565 },
    created_at: "2026-12-11T14:09:34.854Z",
  },
  {
    id: "log-failed-1",
    deal_id: "deal-failed-1",
    deal_title: "Заявка от +79165321806 (Онлайн-чат)",
    contact_name: "Клиент +79165321806",
    contact_phone: "+79165321806",
    stage_name: "Новый лид",
    status: "error",
    delivery_status: "failed",
    bitrix_lead_id: null,
    response_status: null,
    error_message: "Таймаут соединения с Битрикс24 (25 с)",
    lead_source: "site_widget",
    widget_name: "МФЦ",
    source_id: "UC_VWN1ZK",
    channel_domain: "bankirromsk.ru",
    request_payload: { fields: { SOURCE_ID: "UC_VWN1ZK" } },
    response_body: null,
    created_at: "2026-12-09T06:38:42.799Z",
  },
];

function buildResponse(logs: Bitrix24SyncLogDTO[]): Bitrix24LogsResponse {
  return {
    data: logs,
    logs,
    total: logs.length,
    summary: {
      total: 79,
      sent: 65,
      failed: 13,
      pending: 1,
      skipped: 299,
    },
    limit: 25,
    offset: 0,
  };
}

describe("Bitrix24SyncLogTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useBitrix24LogsMock.mockReturnValue({
      data: buildResponse(SAMPLE_LOGS),
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });
    retryMutateAsyncMock.mockResolvedValue({ success: true, leadId: 1018999 });
    replayMutateAsyncMock.mockResolvedValue({ processed: 0, success: 0, failed: 0, results: [] });
  });

  it("renders summary KPI tiles, explicit sent/failed badges, Bitrix lead ID, and inline error message", () => {
    render(<Bitrix24SyncLogTable defaultSourceId="UC_VWN1ZK" channelLabel="bankirromsk.ru" />);

    expect(screen.getByText("Отправлено в Б24")).toBeDefined();
    expect(screen.getByText("Не отправлено (ошибки)")).toBeDefined();
    expect(screen.getAllByText("В очереди").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Лид #1018565")).toBeDefined();
    expect(screen.getByText("Таймаут соединения с Битрикс24 (25 с)")).toBeDefined();
    expect(screen.getByText("Повторить ошибки (13)")).toBeDefined();
  });

  it("switches status filter tab to failed and passes status='failed' to hook", async () => {
    const user = userEvent.setup();
    render(<Bitrix24SyncLogTable />);

    await user.click(screen.getByRole("button", { name: /Не отправлены/i }));

    await waitFor(() => {
      const lastCall = useBitrix24LogsMock.mock.calls.at(-1)?.[0] as { status?: string } | undefined;
      expect(lastCall?.status).toBe("failed");
    });
  });

  it("retries failed lead and opens details modal with payload", async () => {
    const user = userEvent.setup();
    render(<Bitrix24SyncLogTable />);

    const retryButtons = screen.getAllByRole("button", { name: "Повторить" });
    await user.click(retryButtons[1]!);

    expect(retryMutateAsyncMock).toHaveBeenCalledWith("log-failed-1");

    const detailButtons = screen.getAllByRole("button", { name: "Детали" });
    await user.click(detailButtons[1]!);

    expect(screen.getByText("Детали отправки лида в Битрикс24")).toBeDefined();
    expect(screen.getByText("Сообщение / Ошибка:")).toBeDefined();
  });

  it("sorts server-side by clicked column and toggles direction", async () => {
    const user = userEvent.setup();
    render(<Bitrix24SyncLogTable />);

    const lastParams = () =>
      useBitrix24LogsMock.mock.calls.at(-1)?.[0] as { sortBy?: string; sortDir?: string } | undefined;

    expect(lastParams()).toMatchObject({ sortBy: "created_at", sortDir: "desc" });

    await user.click(screen.getByRole("button", { name: "Статус в Битрикс24" }));
    await waitFor(() => expect(lastParams()).toMatchObject({ sortBy: "status", sortDir: "asc" }));

    await user.click(screen.getByRole("button", { name: "Статус в Битрикс24" }));
    await waitFor(() => expect(lastParams()).toMatchObject({ sortBy: "status", sortDir: "desc" }));

    await user.click(screen.getByRole("button", { name: "Время попытки" }));
    await waitFor(() => expect(lastParams()).toMatchObject({ sortBy: "created_at", sortDir: "desc" }));
  });

  it("marks a failed attempt as resolved when the same deal was sent later", () => {
    const resolved: Bitrix24SyncLogDTO = {
      ...SAMPLE_LOGS[1]!,
      id: "log-failed-resolved",
      resolved_lead_id: "1018597",
    };
    useBitrix24LogsMock.mockReturnValue({
      data: buildResponse([resolved]),
      isLoading: false,
      isFetching: false,
      refetch: vi.fn(),
    });

    render(<Bitrix24SyncLogTable />);

    expect(screen.getByText("Попытка не удалась")).toBeDefined();
    expect(screen.getByText("позже отправлено, Лид #1018597")).toBeDefined();
    expect(screen.queryByText("Не отправлено")).toBeNull();
  });
});
