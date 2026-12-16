import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import React from "react";
import { BatchPaymentModal } from "./BatchPaymentModal";
import type { DealActDTO } from "@/lib/api/use-repairs";
import type { FinanceCategoryDTO } from "@/lib/api/use-invoices";

const mutateAsyncMock = vi.fn();
let mockActs: DealActDTO[] = [];

const CATEGORIES: FinanceCategoryDTO[] = [
  {
    id: "e9d5cd7d-a2aa-4cfc-8bee-bc1a061203bd",
    name: "Курьерские услуги",
    type: "income",
    parentId: null,
    createdAt: "2026-12-01T00:00:00Z",
  },
  {
    id: "d7dd5e29-b1ba-4047-939e-7e754e4407e5",
    name: "Оплата выполненных работ",
    type: "income",
    parentId: null,
    createdAt: "2026-12-01T00:00:00Z",
  },
  {
    id: "59f66d22-f6e2-495c-b01b-34310a7f6042",
    name: "Продажа запчастей",
    type: "income",
    parentId: null,
    createdAt: "2026-12-01T00:00:00Z",
  },
  {
    id: "9698ce2f-7071-4945-ba1a-9b30240e8dcd",
    name: "Продажа оборудования",
    type: "income",
    parentId: null,
    createdAt: "2026-12-01T00:00:00Z",
  },
];

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div>{children}</div> : null,
  SheetHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/lib/api/use-repairs", () => ({
  useDealActs: () => ({
    data: mockActs,
    isLoading: false,
  }),
}));

vi.mock("@/lib/api/use-invoices", () => ({
  useAccounts: () => ({
    data: [
      {
        id: "0c43c521-0314-482e-b7f5-9afb8cc2ad38",
        name: "Касса (нал)",
        balance: 0,
        currency: "RUB",
        isDefault: true,
      },
    ],
    isLoading: false,
  }),
  useFinanceCategories: () => ({
    data: CATEGORIES,
    isLoading: false,
  }),
  useBatchPayment: () => ({
    mutateAsync: mutateAsyncMock,
    isPending: false,
  }),
}));

describe("BatchPaymentModal: разбивка Работы / Запчасти / Курьерские услуги", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mutateAsyncMock.mockResolvedValue({
      success: true,
      totalPaid: 12800,
      count: 2,
      transactionsCount: 5,
    });
  });

  it("отображает 3 статьи доходов для №0074+№0075 и отправляет courier_category_id", async () => {
    mockActs = [
      {
        id: "60dcbe4b-8670-406b-835c-4418105ddb69",
        ticketNumber: "№0074",
        dealId: "b35d8563-1345-41e0-b351-fc14a3e47f74",
        equipmentType: "Пистолет",
        equipmentBrand: "TOUA",
        equipmentModel: "GSN50",
        equipmentSerial: "SN74",
        customerName: "Рожков Роман",
        customerPhone: "+79000000000",
        status: "ready",
        paymentStatus: "unpaid",
        worksTotal: 3600,
        courierTotal: 4000,
        partsTotal: 1400,
        totalAmount: 9000,
        paidAmount: 0,
        remainingAmount: 9000,
        unbilledAmount: 9000,
        sameDeal: true,
        isCurrent: false,
        createdAt: "2026-12-16T10:00:00Z",
      },
      {
        id: "e11c9ddc-cb00-4980-9827-e99f87e86e48",
        ticketNumber: "№0075",
        dealId: "b35d8563-1345-41e0-b351-fc14a3e47f74",
        equipmentType: "Пистолет",
        equipmentBrand: "TOUA",
        equipmentModel: "GSN65",
        equipmentSerial: "SN75",
        customerName: "Рожков Роман",
        customerPhone: "+79000000000",
        status: "issued",
        paymentStatus: "unpaid",
        worksTotal: 3600,
        courierTotal: 0,
        partsTotal: 200,
        totalAmount: 3800,
        paidAmount: 0,
        remainingAmount: 3800,
        unbilledAmount: 3800,
        sameDeal: true,
        isCurrent: true,
        createdAt: "2026-12-16T10:05:00Z",
      },
    ];

    const onClose = vi.fn();
    render(
      <BatchPaymentModal
        open
        onClose={onClose}
        repairOrderId="e11c9ddc-cb00-4980-9827-e99f87e86e48"
      />,
    );

    const worksSelect = await screen.findByLabelText("Статья для работ") as HTMLSelectElement;
    const partsSelect = screen.getByLabelText("Статья для запчастей") as HTMLSelectElement;
    const courierSelect = screen.getByLabelText("Статья для курьерских услуг") as HTMLSelectElement;

    expect(worksSelect.value).toBe("d7dd5e29-b1ba-4047-939e-7e754e4407e5");
    expect(partsSelect.value).toBe("59f66d22-f6e2-495c-b01b-34310a7f6042");
    expect(courierSelect.value).toBe("e9d5cd7d-a2aa-4cfc-8bee-bc1a061203bd");
    expect(screen.getByText("3 операции в ДДС")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Принять оплату/i }));

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledTimes(1);
    });
    expect(mutateAsyncMock).toHaveBeenCalledWith({
      repair_order_ids: [
        "60dcbe4b-8670-406b-835c-4418105ddb69",
        "e11c9ddc-cb00-4980-9827-e99f87e86e48",
      ],
      cash_account_id: "0c43c521-0314-482e-b7f5-9afb8cc2ad38",
      category_id: "d7dd5e29-b1ba-4047-939e-7e754e4407e5",
      works_category_id: "d7dd5e29-b1ba-4047-939e-7e754e4407e5",
      parts_category_id: "59f66d22-f6e2-495c-b01b-34310a7f6042",
      courier_category_id: "e9d5cd7d-a2aa-4cfc-8bee-bc1a061203bd",
      split_works_and_parts: true,
      description: undefined,
    });
  });

  it("кейс №0034 (запчасти + курьер, 0 работ): включает разбивку на 2 операции без селектора работ", async () => {
    mockActs = [
      {
        id: "dc43ef29-ea29-4989-a506-2633b627076c",
        ticketNumber: "№0034",
        dealId: "a30cfbd7-0000-0000-0000-000000000000",
        equipmentType: "Пистолет",
        equipmentBrand: "TOUA",
        equipmentModel: "GSN50",
        equipmentSerial: "SN34",
        customerName: "Клиент",
        customerPhone: "+79000000001",
        status: "ready",
        paymentStatus: "unpaid",
        worksTotal: 0,
        courierTotal: 5000,
        partsTotal: 6500,
        totalAmount: 11500,
        paidAmount: 0,
        remainingAmount: 11500,
        unbilledAmount: 11500,
        sameDeal: true,
        isCurrent: true,
        createdAt: "2026-12-10T10:00:00Z",
      },
    ];

    render(
      <BatchPaymentModal
        open
        onClose={vi.fn()}
        repairOrderId="dc43ef29-ea29-4989-a506-2633b627076c"
      />,
    );

    expect(screen.queryByLabelText("Статья для работ")).toBeNull();
    expect(await screen.findByLabelText("Статья для запчастей")).toBeTruthy();
    expect(screen.getByLabelText("Статья для курьерских услуг")).toBeTruthy();
    expect(screen.getByText("2 операции в ДДС")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Принять оплату/i }));

    await waitFor(() => {
      expect(mutateAsyncMock).toHaveBeenCalledTimes(1);
    });
    expect(mutateAsyncMock).toHaveBeenCalledWith({
      repair_order_ids: ["dc43ef29-ea29-4989-a506-2633b627076c"],
      cash_account_id: "0c43c521-0314-482e-b7f5-9afb8cc2ad38",
      category_id: "d7dd5e29-b1ba-4047-939e-7e754e4407e5",
      works_category_id: undefined,
      parts_category_id: "59f66d22-f6e2-495c-b01b-34310a7f6042",
      courier_category_id: "e9d5cd7d-a2aa-4cfc-8bee-bc1a061203bd",
      split_works_and_parts: true,
      description: undefined,
    });
  });
});
