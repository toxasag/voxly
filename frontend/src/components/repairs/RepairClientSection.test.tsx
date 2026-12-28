import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import React from "react";
import { useForm } from "react-hook-form";
import { RepairClientSection } from "./RepairClientSection";
import type { CreateRepairPayload } from "@/schemas/repair.schema";
import type { ClientLookupResultDTO, CompanyInnLookupResult } from "@/lib/api/use-repairs";

// Mock useRepairClientLookup
const mockLookupData: ClientLookupResultDTO = {
  found: true,
  client: {
    id: "contact-55",
    firstName: "Алексей",
    lastName: "Смирнов",
    middleName: "Иванович",
    phone: "+79997776655",
    email: "smirnov@test.ru",
    companyId: "comp-10",
    companyName: "ООО СпецСервис",
  },
  company: {
    id: "comp-10",
    name: "ООО СпецСервис",
    inn: "7701234567",
    ogrn: "1027700132195",
    bik: "044525225",
    accountNumber: "40702810000000000000",
    legalAddress: "г. Москва, ул. Складочная, д. 1",
  },
  activeDeals: [
    {
      id: "deal-101",
      title: "Ремонт iMac 27",
      description: "Замена матрицы и чистка от пыли",
      budget: 35000,
      currency: "RUB",
      stageId: "stage-1",
      stageName: "В работе",
      stageColor: "#4a38f5",
      pipelineId: "pipe-1",
      pipelineName: "Основная воронка",
      createdAt: "2026-11-01T10:00:00.000Z",
      ownerName: "Иван Мастер",
    },
  ],
};

let currentLookupResponse: {
  data: ClientLookupResultDTO | undefined;
  isLoading: boolean;
  isFetching: boolean;
} = {
  data: undefined,
  isLoading: false,
  isFetching: false,
};

let currentInnLookupResponse: {
  data: CompanyInnLookupResult | undefined;
  isLoading: boolean;
  isFetching: boolean;
} = {
  data: undefined,
  isLoading: false,
  isFetching: false,
};

const lookupSpy = vi.fn();

vi.mock("@/lib/api/use-repairs", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useRepairClientLookup: (params: unknown) => {
      lookupSpy(params);
      return currentLookupResponse;
    },
    useCompanyInnLookup: () => currentInnLookupResponse,
  };
});

function TestWrapper({ defaultValues }: { defaultValues?: Partial<CreateRepairPayload> }) {
  const form = useForm<CreateRepairPayload>({
    defaultValues: {
      deal_id: "",
      customer_id: "",
      customer_name: "",
      customer_phone: "",
      customer_email: "",
      company_id: "",
      company_name: "",
      company_inn: "",
      company_ogrn: "",
      company_bik: "",
      company_account_number: "",
      company_legal_address: "",
      equipment_type: "phone",
      equipment_brand: "Apple",
      equipment_model: "iPhone 15",
      defect_description: "Разбито стекло",
      master_id: "m-1",
      master_name: "Master",
      estimated_cost: 0,
      ...defaultValues,
    },
  });

  return (
    <div>
      <RepairClientSection form={form} />
      <div data-testid="form-deal-id">{form.watch("deal_id")}</div>
      <div data-testid="form-customer-id">{form.watch("customer_id")}</div>
      <div data-testid="form-customer-name">{form.watch("customer_name")}</div>
      <div data-testid="form-customer-phone">{form.watch("customer_phone")}</div>
      <div data-testid="form-customer-email">{form.watch("customer_email")}</div>
      <div data-testid="form-company-name">{form.watch("company_name")}</div>
      <div data-testid="form-company-id">{form.watch("company_id")}</div>
      <div data-testid="form-company-inn">{form.watch("company_inn")}</div>
      <div data-testid="form-company-bik">{form.watch("company_bik")}</div>
    </div>
  );
}

describe("RepairClientSection Component (Unified Reactive Flow)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentLookupResponse = {
      data: undefined,
      isLoading: false,
      isFetching: false,
    };
    currentInnLookupResponse = {
      data: undefined,
      isLoading: false,
      isFetching: false,
    };
  });

  it("renders unified inputs without 3 mode-switching buttons", () => {
    render(<TestWrapper />);

    // Header and unified inputs
    expect(screen.getByText("Клиент и сделка")).toBeDefined();
    expect(screen.getByPlaceholderText("+7 (999) 000-00-00")).toBeDefined();
    expect(screen.getByPlaceholderText("Иванов Иван Иванович")).toBeDefined();
    expect(screen.getByPlaceholderText("client@example.ru")).toBeDefined();

    // The old mode buttons MUST NOT exist
    expect(screen.queryByText("Выбрать сделку")).toBeNull();
    expect(screen.queryByText("Новый клиент / сделка")).toBeNull();

    // Default note about auto-creation
    expect(
      screen.getByText("Новый заказ: контакт и сделка будут созданы в CRM при сохранении"),
    ).toBeDefined();
  });

  it("auto-populates client, company, requisites, and lists active deals when customer is found", async () => {
    currentLookupResponse = {
      data: mockLookupData,
      isLoading: false,
      isFetching: false,
    };

    render(<TestWrapper />);

    // Client badge
    await waitFor(() => {
      expect(screen.getByText("Клиент в CRM")).toBeDefined();
      expect(screen.getByTestId("form-customer-id").textContent).toBe("contact-55");
      expect(screen.getByTestId("form-customer-name").textContent).toBe(
        "Смирнов Алексей Иванович",
      );
      expect(screen.getByTestId("form-customer-email").textContent).toBe("smirnov@test.ru");
      expect(screen.getByTestId("form-company-id").textContent).toBe("comp-10");
      expect(screen.getByTestId("form-company-name").textContent).toBe("ООО СпецСервис");
      expect(screen.getByTestId("form-company-inn").textContent).toBe("7701234567");
      expect(screen.getByTestId("form-company-bik").textContent).toBe("044525225");
    });

    // Active deals list should show the deal
    expect(screen.getByText("Ремонт iMac 27")).toBeDefined();
    expect(screen.getByText("В работе")).toBeDefined();
    expect(screen.getByText("35 000 ₽")).toBeDefined();

    // Click on active deal to bind deal_id
    fireEvent.click(screen.getByText("Ремонт iMac 27"));

    await waitFor(() => {
      expect(screen.getByTestId("form-deal-id").textContent).toBe("deal-101");
      expect(screen.getByText("Выбрана сделка для привязки")).toBeDefined();
    });

    // Option to create a new deal instead
    const newDealOption = screen.getByText(
      "+ Создать отдельную новую сделку под данный ремонт",
    );
    fireEvent.click(newDealOption);

    await waitFor(() => {
      expect(screen.getByTestId("form-deal-id").textContent).toBe("");
      expect(screen.getByText("Будет создана новая сделка под ремонт")).toBeDefined();
    });
  });

  it("allows toggling legal company and requisites fields manually", async () => {
    render(<TestWrapper />);

    const companyCheckbox = screen.getByRole("checkbox");
    expect(companyCheckbox).toBeDefined();

    // Toggle on
    fireEvent.click(companyCheckbox);

    await waitFor(() => {
      expect(screen.getByPlaceholderText("ООО «Вектор», ИП Иванов")).toBeDefined();
      expect(
        screen.getByText("Указать реквизиты (ОГРН, БИК, Р/с, Адрес)"),
      ).toBeDefined();
    });

    // Expand requisites
    fireEvent.click(screen.getByText("Указать реквизиты (ОГРН, БИК, Р/с, Адрес)"));

    await waitFor(() => {
      expect(screen.getByPlaceholderText("7701234567")).toBeDefined();
      expect(screen.getByPlaceholderText("1027700132195")).toBeDefined();
      expect(screen.getByPlaceholderText("044525225")).toBeDefined();
      expect(screen.getByPlaceholderText("40702810000000000000")).toBeDefined();
    });

    // Fill INN
    const innInput = screen.getByPlaceholderText("7701234567");
    fireEvent.change(innInput, { target: { value: "7701234567" } });

    await waitFor(() => {
      expect(screen.getByTestId("form-company-inn").textContent).toBe("7701234567");
    });
  });

  it("allows adding and removing multiple additional contacts", async () => {
    render(<TestWrapper />);

    expect(screen.getByText("Добавить контакт для связи")).toBeDefined();

    // Click add contact
    fireEvent.click(screen.getByText("Добавить контакт для связи"));

    await waitFor(() => {
      expect(screen.getByPlaceholderText("Имя контакта / ФИО *")).toBeDefined();
      expect(screen.getByPlaceholderText("Роль (прораб, мастер...)")).toBeDefined();
    });

    const nameInput = screen.getByPlaceholderText("Имя контакта / ФИО *");
    const roleInput = screen.getByPlaceholderText("Роль (прораб, мастер...)");

    fireEvent.change(nameInput, { target: { value: "Сергей Прораб" } });
    fireEvent.change(roleInput, { target: { value: "Прораб" } });

    expect(screen.getByDisplayValue("Сергей Прораб")).toBeDefined();
    expect(screen.getByDisplayValue("Прораб")).toBeDefined();

    // Remove contact
    const deleteBtn = screen.getByTitle("Удалить контакт");
    fireEvent.click(deleteBtn);

    await waitFor(() => {
      expect(screen.queryByPlaceholderText("Имя контакта / ФИО *")).toBeNull();
    });
  });

  it("decouples INN lookup from customer name and provides 1-click button to transfer entrepreneur name", async () => {
    currentInnLookupResponse = {
      data: {
        inn: "505030516451",
        name: "ИП САГАЙДАК АНТОН ГЕННАДЬЕВИЧ",
        ogrn: "319508100012345",
        legalAddress: "Московская обл, г Щелково",
        directorName: "САГАЙДАК АНТОН ГЕННАДЬЕВИЧ",
        type: "INDIVIDUAL",
      },
      isLoading: false,
      isFetching: false,
    };

    render(
      <TestWrapper
        defaultValues={{
          customer_name: "Алексей (Снабжение)",
          is_company: true,
          company_inn: "505030516451",
        }}
      />,
    );

    // Company requisites populated
    await waitFor(() => {
      expect(screen.getByTestId("form-company-name").textContent).toBe("ИП САГАЙДАК АНТОН ГЕННАДЬЕВИЧ");
    });

    // Customer name MUST NOT be overwritten by INN lookup!
    expect(screen.getByTestId("form-customer-name").textContent).toBe("Алексей (Снабжение)");

    // Suggestion badge for entrepreneur name is displayed with explicit action button
    expect(screen.getByText("Владелец ИП (ЕГРИП):")).toBeDefined();
    expect(screen.getAllByText("САГАЙДАК АНТОН ГЕННАДЬЕВИЧ").length).toBeGreaterThan(0);
    const useBtn = screen.getByText("Использовать имя ИП для контакта");
    expect(useBtn).toBeDefined();

    // Clicking button explicitly copies entrepreneur name to customer name
    fireEvent.click(useBtn);

    await waitFor(() => {
      expect(screen.getByTestId("form-customer-name").textContent).toBe("САГАЙДАК АНТОН ГЕННАДЬЕВИЧ");
      expect(screen.getByText("Контакт совпадает с владельцем ИП")).toBeDefined();
    });
  });

  it("handles existingContact match, populates all contact fields on bind, and renders name suggestion", async () => {
    currentLookupResponse = {
      data: {
        found: true,
        client: null,
        company: null,
        activeDeals: [],
        repairsCount: 3,
        suggestedName: "Плахов Сергей",
        suggestedSource: "telegram",
        sources: [],
        channelsChecked: ["telegram"],
        messengerLookupStatus: "found",
        existsInCrm: true,
        existingContact: {
          contactId: "contact-99",
          fullName: "Плахов Сергей Николаевич",
          phone: "+7 (964) 562-40-20",
          email: "plakhov@example.com",
          companyId: "comp-99",
          companyName: "ООО ПлаховТрейд",
          repairsCount: 3,
          activeDealsCount: 1,
          matchedBy: "phone",
        },
      },
      isLoading: false,
      isFetching: false,
    };

    render(<TestWrapper />);

    // Telegram suggested name is rendered with full text without truncation
    expect(screen.getAllByText("Плахов Сергей").length).toBeGreaterThan(0);
    expect(screen.getByText("Использовать")).toBeDefined();

    // Existing contact banner is rendered
    expect(screen.getByText("Клиент уже есть в базе CRM")).toBeDefined();
    expect(screen.getAllByText("Плахов Сергей Николаевич").length).toBeGreaterThan(0);
    expect(screen.getAllByText("+7 (964) 562-40-20").length).toBeGreaterThan(0);

    // Existing contact is auto-bound on phone match (or bound via explicit button if present)
    const bindBtn = screen.queryByText("Привязать");
    if (bindBtn) {
      fireEvent.click(bindBtn);
    } else {
      expect(screen.getByText("Привязан к клиенту")).toBeDefined();
    }

    await waitFor(() => {
      expect(screen.getByTestId("form-customer-id").textContent).toBe("contact-99");
      expect(screen.getByTestId("form-customer-name").textContent).toBe("Плахов Сергей Николаевич");
      expect(screen.getByTestId("form-customer-phone").textContent).toContain("964");
      expect(screen.getByTestId("form-customer-email").textContent).toBe("plakhov@example.com");
      expect(screen.getByTestId("form-company-id").textContent).toBe("comp-99");
      expect(screen.getByTestId("form-company-name").textContent).toBe("ООО ПлаховТрейд");
    });
  });

  it("syncs visible phone input when lookupData.client provides phone and form resets", async () => {
    currentLookupResponse = {
      data: mockLookupData,
      isLoading: false,
      isFetching: false,
    };

    render(<TestWrapper />);

    const phoneInput = screen.getByPlaceholderText("+7 (999) 000-00-00") as HTMLInputElement;

    await waitFor(() => {
      expect(phoneInput.value).toContain("999");
      expect(phoneInput.value).toContain("777");
      expect(screen.getByTestId("form-customer-phone").textContent).toContain("999");
    });

    fireEvent.click(screen.getByText("Сбросить"));

    await waitFor(() => {
      expect(phoneInput.value).toBe("");
      expect(screen.getByTestId("form-customer-phone").textContent).toBe("");
    });
  });

  it("triggers lookup on 4-digit fragment, preserves manual input, and displays additional_phones candidate dropdown", async () => {
    currentLookupResponse = {
      data: {
        found: false,
        client: null,
        company: null,
        activeDeals: [],
        candidates: [
          {
            id: "contact-pavel",
            firstName: "Павел",
            lastName: "Кузнецов",
            middleName: "",
            fullName: "Кузнецов Павел",
            phone: "+7 900 000-00-00",
            additionalPhones: ["+7 917 512-89-55"],
            matchedPhone: "+7 917 512-89-55",
            email: "pavel@megastroy.ru",
            companyId: "comp-mega",
            companyName: 'ООО "Мега-Строй"',
            matchKind: "substring",
            score: 85,
          },
        ],
      },
      isLoading: false,
      isFetching: false,
    };

    render(<TestWrapper />);

    const phoneInput = screen.getByPlaceholderText("+7 (999) 000-00-00") as HTMLInputElement;
    fireEvent.change(phoneInput, { target: { value: "5128" } });

    expect(phoneInput.value).toBe("5128");
    expect(screen.getByTestId("form-customer-name").textContent).toBe("");

    await waitFor(() => {
      expect(lookupSpy).toHaveBeenCalledWith(
        expect.objectContaining({ phone: "5128", enabled: true }),
      );
      expect(screen.getByRole("listbox", { name: "Подходящие контакты" })).toBeDefined();
      expect(screen.getByText("Кузнецов Павел")).toBeDefined();
      expect(screen.getByText("Доп. номер")).toBeDefined();
      expect(screen.getByText("Фрагмент")).toBeDefined();
      expect(screen.getByText('ООО "Мега-Строй"')).toBeDefined();
    });
  });

  it("shows unordered digit suggestion and populates customer/company on candidate click", async () => {
    currentLookupResponse = {
      data: {
        found: false,
        client: null,
        company: null,
        activeDeals: [],
        candidates: [
          {
            id: "contact-pavel",
            firstName: "Павел",
            lastName: "Кузнецов",
            middleName: "",
            fullName: "Кузнецов Павел",
            phone: "+79175128955",
            additionalPhones: [],
            matchedPhone: "+79175128955",
            email: "pavel@megastroy.ru",
            companyId: "comp-mega",
            companyName: 'ООО "Мега-Строй"',
            matchKind: "unordered",
            score: 43,
          },
        ],
      },
      isLoading: false,
      isFetching: false,
    };

    render(<TestWrapper />);

    const phoneInput = screen.getByPlaceholderText("+7 (999) 000-00-00") as HTMLInputElement;
    fireEvent.change(phoneInput, { target: { value: "5598" } });

    expect(phoneInput.value).toBe("5598");

    const option = await screen.findByRole("option");
    expect(screen.getByText("Похожий")).toBeDefined();

    fireEvent.mouseDown(option);

    await waitFor(() => {
      expect(screen.getByTestId("form-customer-id").textContent).toBe("contact-pavel");
      expect(screen.getByTestId("form-customer-name").textContent).toBe("Кузнецов Павел");
      expect(screen.getByTestId("form-customer-phone").textContent).toContain("917");
      expect(screen.getByTestId("form-customer-email").textContent).toBe("pavel@megastroy.ru");
      expect(screen.getByTestId("form-company-id").textContent).toBe("comp-mega");
      expect(screen.getByTestId("form-company-name").textContent).toBe('ООО "Мега-Строй"');
    });
  });

  it("searches companies by partial name and auto-fills requisites plus single linked contact", async () => {
    currentLookupResponse = {
      data: {
        found: false,
        client: null,
        company: null,
        activeDeals: [],
        companyCandidates: [
          {
            id: "comp-vs",
            name: 'ООО "ВС-ИНЖИНИРИНГ"',
            inn: "7714939575",
            ogrn: "1027700000001",
            bik: "044525225",
            accountNumber: "40702810000000000001",
            legalAddress: "г. Москва, ул. Тестовая, 1",
            phone: "",
            email: "",
            contacts: [
              {
                id: "c-vlad",
                firstName: "Владимир",
                lastName: "Смогоржевский",
                middleName: "",
                fullName: "Смогоржевский Владимир",
                phone: "79169570329",
                email: "vs@example.ru",
              },
            ],
          },
        ],
      },
      isLoading: false,
      isFetching: false,
    };

    render(<TestWrapper defaultValues={{ is_company: true }} />);

    const companyInput = screen.getByPlaceholderText("ООО «Вектор», ИП Иванов");
    fireEvent.change(companyInput, { target: { value: "Инжини" } });

    await waitFor(() => {
      expect(lookupSpy).toHaveBeenCalledWith(
        expect.objectContaining({ companyQuery: "Инжини", enabled: true }),
      );
      expect(screen.getByRole("listbox", { name: "Подходящие компании" })).toBeDefined();
      expect(screen.getByText('ООО "ВС-ИНЖИНИРИНГ"')).toBeDefined();
    });

    const option = screen.getByRole("option");
    fireEvent.mouseDown(option);

    await waitFor(() => {
      expect(screen.getByTestId("form-company-id").textContent).toBe("comp-vs");
      expect(screen.getByTestId("form-company-name").textContent).toBe('ООО "ВС-ИНЖИНИРИНГ"');
      expect(screen.getByTestId("form-company-inn").textContent).toBe("7714939575");
      expect(screen.getByTestId("form-customer-id").textContent).toBe("c-vlad");
      expect(screen.getByTestId("form-customer-name").textContent).toBe("Смогоржевский Владимир");
      expect(screen.getByTestId("form-customer-phone").textContent).toContain("916");
      expect(screen.getByTestId("form-customer-email").textContent).toBe("vs@example.ru");
    });
  });

  it("shows contact chooser when selected company has multiple linked contacts", async () => {
    currentLookupResponse = {
      data: {
        found: false,
        client: null,
        company: null,
        activeDeals: [],
        companyCandidates: [
          {
            id: "comp-multi",
            name: 'ООО "ИНЖИНИРИНГ ГРУПП"',
            inn: "7700000002",
            ogrn: "",
            bik: "",
            accountNumber: "",
            legalAddress: "",
            phone: "",
            email: "",
            contacts: [
              {
                id: "c-1",
                firstName: "Иван",
                lastName: "Иванов",
                middleName: "",
                fullName: "Иванов Иван",
                phone: "79001112233",
                email: null,
              },
              {
                id: "c-2",
                firstName: "Пётр",
                lastName: "Петров",
                middleName: "",
                fullName: "Петров Пётр",
                phone: "79004445566",
                email: null,
              },
            ],
          },
        ],
      },
      isLoading: false,
      isFetching: false,
    };

    render(<TestWrapper defaultValues={{ is_company: true }} />);

    fireEvent.change(screen.getByPlaceholderText("ООО «Вектор», ИП Иванов"), {
      target: { value: "Инжини" },
    });

    const option = await screen.findByRole("option");
    fireEvent.mouseDown(option);

    await waitFor(() => {
      expect(screen.getByText("Выберите контактное лицо организации:")).toBeDefined();
      expect(screen.getByText("Петров Пётр")).toBeDefined();
    });

    fireEvent.click(screen.getByText("Петров Пётр"));

    await waitFor(() => {
      expect(screen.getByTestId("form-customer-id").textContent).toBe("c-2");
      expect(screen.getByTestId("form-customer-name").textContent).toBe("Петров Пётр");
    });
  });

  it("shows dropdown of matching clients when searching partial company name in customer name input", async () => {
    currentLookupResponse = {
      data: {
        found: false,
        client: null,
        company: null,
        activeDeals: [],
        candidates: [
          {
            id: "c-vlad",
            firstName: "Владимир",
            lastName: "Смогоржевский",
            middleName: "",
            fullName: "Смогоржевский Владимир",
            phone: "79169570329",
            additionalPhones: [],
            matchedPhone: "79169570329",
            email: null,
            companyId: "comp-vs",
            companyName: 'ООО "ВС-ИНЖИНИРИНГ"',
            matchKind: "substring",
            score: 85,
          },
        ],
      },
      isLoading: false,
      isFetching: false,
    };

    render(<TestWrapper />);

    fireEvent.change(screen.getByPlaceholderText("Иванов Иван Иванович"), {
      target: { value: "Инжини" },
    });

    await waitFor(() => {
      expect(screen.getByRole("listbox", { name: "Подходящие клиенты" })).toBeDefined();
      expect(screen.getByText('ООО "ВС-ИНЖИНИРИНГ"')).toBeDefined();
    });

    fireEvent.mouseDown(screen.getByRole("option"));

    await waitFor(() => {
      expect(screen.getByTestId("form-customer-id").textContent).toBe("c-vlad");
      expect(screen.getByTestId("form-company-id").textContent).toBe("comp-vs");
      expect(screen.getByTestId("form-company-name").textContent).toBe('ООО "ВС-ИНЖИНИРИНГ"');
    });
  });
});
