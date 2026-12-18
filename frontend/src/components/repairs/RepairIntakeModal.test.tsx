import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import React from "react";
import { RepairIntakeModal } from "./RepairIntakeModal";
import type { DealDTO } from "@/lib/api/use-deals";
import type { EquipmentSearchSerialResultDTO } from "@/lib/api/use-repairs";

let mockDealData: DealDTO | undefined = undefined;
let mockSerialSearchData: EquipmentSearchSerialResultDTO | undefined = undefined;

const MOCK_USER = {
  id: "master-1",
  name: "Мастер Иван",
  email: "ivan@example.com",
  role: "technician",
  permissions: new Set(["service_center:write"]),
};

const MOCK_TEAM_RESULT = {
  data: {
    members: [
      { id: "master-1", fullName: "Мастер Иван", role: "technician", status: "active" },
    ],
  },
  isLoading: false,
};

const MOCK_MASTERS_RESULT = {
  data: [{ id: "master-1", fullName: "Мастер Иван", role: "technician" }],
  isLoading: false,
};

const MOCK_DICTIONARIES_RESULT = {
  data: {
    types: [
      { id: "type-1", name: "Смартфон" },
      { id: "type-2", name: "Пистолет монтажный" },
    ],
    brands: [
      { id: "brand-1", name: "Apple" },
      { id: "brand-2", name: "Toua" },
    ],
    models: [
      { id: "model-1", name: "iPhone 15 Pro", brandId: "brand-1", brandName: "Apple" },
      { id: "model-2", name: "GSN50", brandId: "brand-2", brandName: "Toua" },
    ],
    accessories: [
      { id: "acc-1", name: "Обойма" },
      { id: "acc-2", name: "2 АКБ" },
      { id: "acc-3", name: "Кейс" },
    ],
    malfunctions: [
      { id: "mal-1", name: "Не включается" },
      { id: "mal-2", name: "Профилактика" },
      { id: "mal-3", name: "Не стреляет" },
    ],
  },
  isLoading: false,
};

const MOCK_EMPTY_LOOKUP = {
  data: undefined,
  isLoading: false,
  isFetching: false,
};

vi.mock("@/lib/auth/use-auth", () => ({
  useCurrentUser: () => MOCK_USER,
}));

vi.mock("@/lib/api/use-team", () => ({
  useTeamMembers: () => MOCK_TEAM_RESULT,
}));

vi.mock("@/lib/api/use-deals", () => ({
  useDeals: () => ({
    data: { items: [], total: 0 },
    isLoading: false,
  }),
  useDeal: () => ({
    data: mockDealData,
    isLoading: false,
  }),
  useCreateDeal: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  usePipelines: () => ({
    data: [],
    isLoading: false,
  }),
  useKanban: () => ({
    data: [],
    isLoading: false,
  }),
}));

vi.mock("@/lib/api/use-contacts", () => ({
  useContacts: () => ({
    data: { items: [], total: 0 },
    isLoading: false,
  }),
  useContact: () => ({
    data: null,
    isLoading: false,
  }),
  useContactLookup: () => ({
    data: null,
    isFetching: false,
  }),
  useFindDuplicateContacts: () => ({
    data: [],
    isLoading: false,
  }),
}));

vi.mock("@/lib/api/use-companies", () => ({
  useCompanies: () => ({
    data: { items: [], total: 0 },
    isLoading: false,
  }),
  useCompany: () => ({
    data: null,
    isLoading: false,
  }),
}));

vi.mock("@/lib/api/use-repairs", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useRepairClientLookup: () => MOCK_EMPTY_LOOKUP,
    useCompanyInnLookup: () => MOCK_EMPTY_LOOKUP,
    useRepairDictionaries: () => MOCK_DICTIONARIES_RESULT,
    useAddRepairDictionaryItem: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useRenameRepairDictionaryItem: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useDeleteRepairDictionaryItem: () => ({
      mutateAsync: vi.fn(),
      isPending: false,
    }),
    useSearchEquipmentBySerial: (serial: string) => ({
      data: serial.trim().length >= 3 ? mockSerialSearchData : undefined,
      isLoading: false,
      isFetching: false,
    }),
    useRepairMasters: () => MOCK_MASTERS_RESULT,
  };
});

describe("RepairIntakeModal Component", () => {
  const mockOnClose = vi.fn();
  const mockOnSubmit = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockDealData = undefined;
    mockSerialSearchData = undefined;
  });

  it("does not render when open is false", () => {
    render(
      <RepairIntakeModal
        open={false}
        onClose={mockOnClose}
        onSubmit={mockOnSubmit}
      />,
    );

    expect(screen.queryByText("Приёмка оборудования")).toBeNull();
  });

  it("renders modal with Client section and Equipment fields when open is true", () => {
    render(
      <RepairIntakeModal
        open={true}
        onClose={mockOnClose}
        onSubmit={mockOnSubmit}
      />,
    );

    expect(screen.getByText("Приёмка оборудования")).toBeDefined();
    expect(screen.getByText("Клиент и сделка")).toBeDefined();
    expect(screen.getByText("Оборудование")).toBeDefined();
    expect(screen.getByText("Тип оборудования")).toBeDefined();
    expect(screen.getByText("Бренд")).toBeDefined();
    expect(screen.getByText("Модель")).toBeDefined();
    expect(screen.getByText("Комплектация")).toBeDefined();
    expect(screen.getByText("Заявленные неисправности")).toBeDefined();
    expect(screen.getByText("Внешний вид")).toBeDefined();
  });

  it("populates ФИО, Телефон, and company inputs when initialDeal loads asynchronously", async () => {
    const { rerender } = render(
      <RepairIntakeModal
        open={true}
        initialDealId="deal-async-1"
        onClose={mockOnClose}
        onSubmit={mockOnSubmit}
      />,
    );

    const phoneInput = screen.getByPlaceholderText("+7 (999) 000-00-00") as HTMLInputElement;
    const nameInput = screen.getByPlaceholderText("Иванов Иван Иванович") as HTMLInputElement;
    expect(phoneInput.value).toBe("");
    expect(nameInput.value).toBe("");

    mockDealData = {
      id: "deal-async-1",
      pipelineId: "pipe-1",
      stageId: "stage-1",
      contactId: "contact-1",
      companyId: "company-1",
      title: "Заявка от Михаил (MAX)",
      description: "",
      budget: 0,
      currency: "RUB",
      customFields: {},
      createdBy: "user-1",
      ownerId: "user-1",
      closeDate: null,
      position: 0,
      closedAt: null,
      createdAt: "2026-11-26T07:20:00.000Z",
      updatedAt: "2026-11-26T07:20:00.000Z",
      companyName: "Фирма Михаила",
      contactName: "Михаил",
      contactPhone: "+79321283877",
      contactEmail: null,
      ownerName: "Мастер",
    };

    rerender(
      <RepairIntakeModal
        open={true}
        initialDealId="deal-async-1"
        onClose={mockOnClose}
        onSubmit={mockOnSubmit}
      />,
    );

    await waitFor(() => {
      expect(nameInput.value).toBe("Михаил");
      expect(phoneInput.value).toContain("932");
      expect(phoneInput.value).toContain("128");
      const companyCheckbox = screen.getByRole("checkbox") as HTMLInputElement;
      expect(companyCheckbox.checked).toBe(true);
      const companyNameInput = screen.getByPlaceholderText("ООО «Вектор», ИП Иванов") as HTMLInputElement;
      expect(companyNameInput.value).toBe("Фирма Михаила");
    });
  });

  it("auto-populates customer and company fields when equipment is found by serial number", async () => {
    mockSerialSearchData = {
      found: true,
      equipment: {
        type: "Пистолет монтажный",
        brand: "Toua",
        model: "GSN50",
        serial: "7w1250466517",
        packageContents: ["Обойма"],
      },
      customer: {
        id: "755542cb-cd75-4ed9-b485-9afd19042cae",
        name: "Павел Кузнецов",
        phone: "79175128955",
        email: "pavel@megastroy.ru",
        company: {
          id: "4a847b63-a9fe-49ad-a07a-70aa63da29d4",
          name: 'ООО "Мега-Строй"',
          inn: "2367016930",
          ogrn: "1202300067001",
          bik: "044525225",
          accountNumber: "40702810000000000000",
          legalAddress: "Краснодарский край",
        },
      },
      historyCount: 1,
      history: [],
    };

    render(
      <RepairIntakeModal
        open={true}
        onClose={mockOnClose}
        onSubmit={mockOnSubmit}
      />,
    );

    const serialInput = screen.getByPlaceholderText("R58N90L2AX") as HTMLInputElement;
    fireEvent.change(serialInput, { target: { value: "7w1250466517" } });

    const nameInput = screen.getByPlaceholderText("Иванов Иван Иванович") as HTMLInputElement;
    const phoneInput = screen.getByPlaceholderText("+7 (999) 000-00-00") as HTMLInputElement;

    await waitFor(() => {
      expect(nameInput.value).toBe("Павел Кузнецов");
      expect(phoneInput.value).toContain("917");
      expect(phoneInput.value).toContain("512");
      const companyCheckbox = screen.getByRole("checkbox") as HTMLInputElement;
      expect(companyCheckbox.checked).toBe(true);
      const companyNameInput = screen.getByPlaceholderText("ООО «Вектор», ИП Иванов") as HTMLInputElement;
      expect(companyNameInput.value).toBe('ООО "Мега-Строй"');
    });
  });

  it("does not overwrite manually entered customer when serial lookup matches a device", async () => {
    mockSerialSearchData = {
      found: true,
      equipment: {
        type: "Пистолет монтажный",
        brand: "Toua",
        model: "GSN50",
        serial: "7w1250466517",
        packageContents: [],
      },
      customer: {
        id: "755542cb-cd75-4ed9-b485-9afd19042cae",
        name: "Павел Кузнецов",
        phone: "79175128955",
      },
      historyCount: 1,
      history: [],
    };

    render(
      <RepairIntakeModal
        open={true}
        onClose={mockOnClose}
        onSubmit={mockOnSubmit}
      />,
    );

    const nameInput = screen.getByPlaceholderText("Иванов Иван Иванович") as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: "Алексей Смирнов" } });

    const serialInput = screen.getByPlaceholderText("R58N90L2AX") as HTMLInputElement;
    fireEvent.change(serialInput, { target: { value: "7w1250466517" } });

    await waitFor(() => {
      expect(screen.getByText(/История ремонта \(найдено 1\)/)).toBeDefined();
    });
    expect(nameInput.value).toBe("Алексей Смирнов");
  });

  it("renders customer, works, parts, comments, and localized status inside Repair History sheet", async () => {
    mockSerialSearchData = {
      found: true,
      equipment: {
        type: "Пистолет монтажный",
        brand: "Toua",
        model: "GSN50",
        serial: "7w1250466517",
        packageContents: ["Обойма"],
      },
      customer: {
        id: "755542cb-cd75-4ed9-b485-9afd19042cae",
        name: "Павел Кузнецов",
        phone: "+7 917 512 89 55",
      },
      historyCount: 1,
      history: [
        {
          id: "a1e36bfe-9b8e-4f78-8cc3-a876fa585015",
          ticketNumber: "№0045",
          dealId: "7e8accdc-f994-4b67-9559-c7964c0aa181",
          dealTitle: "Ремонт: Toua GSN50",
          customerName: "Павел Кузнецов",
          customerPhone: "+7 917 512 89 55",
          customerCompanyName: 'ООО "Мега-Строй"',
          receivedAt: "2026-11-30T10:33:05.684Z",
          completedAt: "2026-11-30T14:48:57.816Z",
          deliveredAt: "2026-12-01T13:08:01.170Z",
          status: "issued",
          paymentStatus: "paid",
          defectDescription: "Профилактика",
          malfunctions: ["Профилактика"],
          estimatedCost: 6600,
          finalCost: 6600,
          masterName: "Даниил Доносов",
          orderNotes: "Проверить подачу газа",
          works: [
            {
              id: "w-1",
              description: "Очистка и смазка деталей",
              cost: 1000,
              masterName: "Даниил Доносов",
            },
          ],
          parts: [
            {
              id: "p-1",
              name: "GSN50 поз.69 Ствол Электромонтажный",
              article: "Б/А",
              quantity: 1,
              retailPrice: 2500,
              total: 2500,
              status: "used",
            },
          ],
          notes: [
            {
              id: "n-1",
              authorName: "Даниил Доносов",
              kind: "note",
              content: "Клиент просил чек",
              fromStatus: null,
              toStatus: null,
              createdAt: "2026-11-30T12:00:00.000Z",
            },
          ],
        },
      ],
    };

    render(
      <RepairIntakeModal
        open={true}
        onClose={mockOnClose}
        onSubmit={mockOnSubmit}
      />,
    );

    const serialInput = screen.getByPlaceholderText("R58N90L2AX") as HTMLInputElement;
    fireEvent.change(serialInput, { target: { value: "7w1250466517" } });

    const historyBtn = await screen.findByText(/История ремонта \(найдено 1\)/);
    fireEvent.click(historyBtn);

    await waitFor(() => {
      expect(screen.getByText("История ремонтов оборудования")).toBeDefined();
      expect(screen.getByText("Выдан")).toBeDefined();
      expect(screen.queryByText("issued")).toBeNull();
      expect(screen.getByText("Павел Кузнецов")).toBeDefined();
      expect(screen.getByText('ООО "Мега-Строй"')).toBeDefined();
      expect(screen.getByText("Очистка и смазка деталей")).toBeDefined();
      expect(screen.getByText("GSN50 поз.69 Ствол Электромонтажный")).toBeDefined();
      expect(screen.getByText("Проверить подачу газа")).toBeDefined();
      expect(screen.getByText("Клиент просил чек")).toBeDefined();
    });
  });
});
