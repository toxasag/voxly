import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import EquipmentHistoryPage from "./page";

const getMock = vi.fn();
const pushMock = vi.fn();
const replaceMock = vi.fn();
let currentParams = new URLSearchParams();
let mockPermissions = new Set(["service_center:read", "service_center:write"]);

vi.mock("@/lib/api/apiClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/apiClient")>();
  return {
    ...actual,
    apiClient: {
      get: (path: string, options?: unknown) => getMock(path, options) as unknown,
      post: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
      downloadBlob: vi.fn(async () => ({ blob: new Blob(["test"]), filename: "export.csv" })),
    },
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: replaceMock }),
  usePathname: () => "/repairs/history",
  useSearchParams: () => currentParams,
}));

vi.mock("@/lib/auth/use-auth", () => ({
  useAuth: () => ({
    user: {
      id: "user-1",
      role: "manager" as const,
      name: "Менеджер",
      email: "mgr@remtoua.ru",
      phone: "+79000000000",
      platform_role: null,
      permissions: mockPermissions,
    },
    tenant: {
      tenantId: "tenant-1",
      tenantName: "remtoua",
      slug: "remtoua",
      installedModules: [
        { slug: "service_center", name: "Сервисный центр", installed_at: "2026-01-01" },
      ],
    },
    isLoading: false,
  }),
  useCurrentUser: () => ({
    id: "user-1",
    role: "manager" as const,
    name: "Менеджер",
    email: "mgr@remtoua.ru",
    phone: "+79000000000",
    platform_role: null,
    permissions: mockPermissions,
  }),
  useHasPermission: () => true,
  useIsModuleInstalled: () => true,
}));

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function makeRegistryResponse(canViewMargin: boolean) {
  return {
    data: [
      {
        equipmentKey: "sn:7w1250466517",
        groupKind: "serial",
        equipmentType: "Пистолет монтажный",
        equipmentBrand: "Toua",
        equipmentModel: "GSN50",
        equipmentSerial: "7w1250466517",
        visitsCount: 3,
        issuedVisitsCount: 2,
        activeVisitsCount: 1,
        rejectedVisitsCount: 0,
        warrantyRepairsCount: 1,
        repeatWithinWarrantyCount: 1,
        firstReceivedAt: "2026-09-01T10:00:00.000Z",
        lastReceivedAt: "2026-12-01T10:00:00.000Z",
        lastDeliveredAt: null,
        lastOrderId: "ord-3",
        lastTicketNumber: "№0103",
        lastStatus: "ready",
        lastPaymentStatus: "unpaid",
        lastDefectDescription: "Осечка",
        lastMalfunctions: ["Осечка"],
        lastWorksSummary: "Замена поршня",
        lastMasterName: "Даниил",
        daysSincePreviousDelivery: 12,
        activeWarrantyUntil: "2027-01-02T10:00:00.000Z",
        isUnderWarranty: true,
        customerId: "cust-1",
        customerName: "Павел Кузнецов",
        customerPhone: "+79175128955",
        customerCompanyName: 'ООО "Мега-Строй"',
        ownersCount: 1,
        previousOwners: [],
        worksTotal: 9000,
        partsRetailTotal: 6000,
        ltvTotal: 15000,
        paidTotal: 10000,
        unpaidTotal: 5000,
        avgRepairDays: 2.5,
        ...(canViewMargin ? { partsCostTotal: 3000, margin: 12000, marginPercent: 80 } : {}),
      },
    ],
    meta: {
      total: 1,
      limit: 25,
      offset: 0,
      uniqueUnitsCount: 1,
      unitsWithRepeatsCount: 1,
      totalRepairsCount: 3,
      issuedRepairsCount: 2,
      activeRepairsCount: 1,
      repeatWarrantyCount: 1,
      totalLtv: 15000,
      totalWorks: 9000,
      totalPartsRetail: 6000,
      totalPaid: 10000,
      totalUnpaid: 5000,
      avgRepairDays: 2.5,
      avgCheck: 5000,
      canViewMargin,
    },
  };
}

describe("EquipmentHistoryPage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    currentParams = new URLSearchParams();
    mockPermissions = new Set(["service_center:read", "service_center:write"]);
    getMock.mockReset();
    pushMock.mockReset();
    replaceMock.mockReset();

    getMock.mockImplementation(async (path: string) => {
      if (path.includes("/equipment/registry")) {
        return makeRegistryResponse(mockPermissions.has("finance:read"));
      }
      if (path.includes("/equipment/log")) {
        return {
          data: [
            {
              id: "ord-3",
              ticketNumber: "№0103",
              equipmentKey: "sn:7w1250466517",
              groupKind: "serial",
              equipmentType: "Пистолет монтажный",
              equipmentBrand: "Toua",
              equipmentModel: "GSN50",
              equipmentSerial: "7w1250466517",
              receivedAt: "2026-12-01T10:00:00.000Z",
              completedAt: null,
              deliveredAt: null,
              status: "ready",
              paymentStatus: "unpaid",
              warrantyDays: 30,
              isWarrantyRepair: true,
              defectDescription: "Осечка",
              malfunctions: ["Осечка"],
              estimatedCost: 5000,
              finalCost: null,
              worksTotal: 3000,
              partsRetailTotal: 2000,
              effectiveTotal: 5000,
              paidAmount: 0,
              unpaidAmount: 5000,
              visitNumber: 3,
              daysSincePreviousDelivery: 12,
              isRepeatWithinWarranty: true,
              repairDurationDays: null,
              masterName: "Даниил",
              worksCount: 1,
              partsCount: 1,
              worksSummary: "Замена поршня",
              partsSummary: "Поршень",
            },
          ],
          meta: makeRegistryResponse(mockPermissions.has("finance:read")).meta,
        };
      }
      if (path.includes("/equipment/unit-history")) {
        return {
          data: {
            found: true,
            equipmentKey: "sn:7w1250466517",
            groupKind: "serial",
            equipment: {
              type: "Пистолет монтажный",
              brand: "Toua",
              model: "GSN50",
              serial: "7w1250466517",
              packageContents: ["Кейс"],
            },
            customer: {
              id: "cust-1",
              name: "Павел Кузнецов",
              phone: "+79175128955",
            },
            ownersCount: 1,
            previousOwners: [],
            summary: {
              visitsCount: 3,
              repeatWarrantyCount: 1,
              warrantyRepairsCount: 1,
              ltvTotal: 15000,
              worksTotal: 9000,
              partsRetailTotal: 6000,
              paidTotal: 10000,
              unpaidTotal: 5000,
              avgRepairDays: 2.5,
              activeWarrantyUntil: "2027-01-02T10:00:00.000Z",
              isUnderWarranty: true,
            },
            historyCount: 1,
            history: [
              {
                id: "ord-3",
                ticketNumber: "№0103",
                receivedAt: "2026-12-01T10:00:00.000Z",
                completedAt: null,
                deliveredAt: null,
                status: "ready",
                paymentStatus: "unpaid",
                warrantyDays: 30,
                isWarrantyRepair: true,
                defectDescription: "Осечка",
                malfunctions: ["Осечка"],
                estimatedCost: 5000,
                finalCost: null,
                worksTotal: 3000,
                partsRetailTotal: 2000,
                effectiveTotal: 5000,
                paidAmount: 0,
                unpaidAmount: 5000,
                daysSincePreviousDelivery: 12,
                isRepeatWithinWarranty: true,
                masterName: "Даниил",
              },
            ],
          },
        };
      }
      if (path.includes("/dictionaries")) {
        return { data: { types: [], brands: [], models: [], accessories: [], malfunctions: [] } };
      }
      if (path.includes("/masters")) {
        return { data: [] };
      }
      return { data: [] };
    });
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("renders units registry by default, hides margin without finance:read, and switches to log view", async () => {
    const user = userEvent.setup();
    renderWithQuery(<EquipmentHistoryPage />);

    await waitFor(() => {
      expect(screen.getByText("Toua GSN50")).toBeDefined();
    });
    expect(screen.getByText("S/N: 7w1250466517")).toBeDefined();
    expect(screen.queryByText("Маржа")).toBeNull();

    await user.click(screen.getByRole("tab", { name: /Журнал ремонтов/i }));

    await waitFor(() => {
      expect(getMock).toHaveBeenCalledWith(
        expect.stringContaining("/equipment/log"),
        expect.anything(),
      );
    });
  });

  it("exposes margin column toggle when user has finance:read and opens unit drawer on click", async () => {
    mockPermissions = new Set(["service_center:read", "finance:read"]);
    const user = userEvent.setup();
    renderWithQuery(<EquipmentHistoryPage />);

    await waitFor(() => {
      expect(screen.getByText("Toua GSN50")).toBeDefined();
    });

    // В RecordTable кнопка настройки колонок открывает список, где "Маржа" доступна при finance:read
    const columnsButton = screen.getByRole("button", { name: /Колонки|Столбцы/i });
    await user.click(columnsButton);
    expect(screen.getByText("Маржа")).toBeDefined();

    // Клик по кнопке истории строки открывает шторку
    await user.click(screen.getByRole("button", { name: /История Toua GSN50/i }));
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith(
        expect.stringContaining("unit=sn%3A7w1250466517"),
        expect.anything(),
      );
    });
  });
});
