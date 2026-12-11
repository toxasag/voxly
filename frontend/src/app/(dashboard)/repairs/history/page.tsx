"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Download, Plus, History } from "lucide-react";
import { toast } from "sonner";
import { Guard } from "@/components/shared/Guard";
import { EquipmentRepairHistorySheet } from "@/components/repairs/EquipmentRepairHistorySheet";
import {
  RepairIntakeModal,
  type InitialRepairEquipment,
} from "@/components/repairs/RepairIntakeModal";
import { EquipmentHistoryKpiStrip } from "@/components/repairs/history/EquipmentHistoryKpiStrip";
import {
  EquipmentHistoryFiltersBar,
  type EquipmentHistoryFiltersState,
  type EquipmentHistoryViewMode,
  type EquipmentPeriodPreset,
} from "@/components/repairs/history/EquipmentHistoryFiltersBar";
import { EquipmentUnitsTable } from "@/components/repairs/history/EquipmentUnitsTable";
import { EquipmentLogTable } from "@/components/repairs/history/EquipmentLogTable";
import { useAuth } from "@/lib/auth/use-auth";
import { useRecordParam } from "@/lib/utils/use-record-param";
import {
  enumField,
  stringField,
  usePersistedFilters,
  type FilterSchema,
} from "@/lib/hooks/use-persisted-filters";
import {
  downloadEquipmentHistoryCsv,
  useCreateBatchRepair,
  useCreateRepair,
  useEquipmentHistoryLog,
  useEquipmentRegistry,
  useEquipmentUnitHistory,
  useRepairDictionaries,
  useRepairMasters,
  type CreateBatchRepairPayload,
  type EquipmentHistoryQueryParams,
  type EquipmentRegistryUnitDTO,
  type RepairPaymentStatus,
} from "@/lib/api/use-repairs";
import type { CreateRepairPayload } from "@/schemas/repair.schema";

type PersistedHistoryFilters = {
  view: EquipmentHistoryViewMode;
  search: string;
  period: EquipmentPeriodPreset;
  dateFrom: string;
  dateTo: string;
  status: string;
  paymentStatus: RepairPaymentStatus | "all";
  equipmentType: string;
  equipmentBrand: string;
  masterId: string;
  serialMode: "all" | "with_serial" | "without_serial";
  onlyRepeat: "0" | "1";
  onlyWarranty: "0" | "1";
  onlyDebt: "0" | "1";
};

const HISTORY_FILTER_SCHEMA: FilterSchema<PersistedHistoryFilters> = {
  view: enumField({
    queryParam: "view",
    defaultValue: "units",
    allowed: ["units", "log"] as const,
  }),
  search: stringField({ queryParam: "q" }),
  period: enumField({
    queryParam: "period",
    defaultValue: "all",
    allowed: ["30d", "90d", "365d", "all", "custom"] as const,
  }),
  dateFrom: stringField({ queryParam: "from" }),
  dateTo: stringField({ queryParam: "to" }),
  status: stringField({ queryParam: "status", defaultValue: "all" }),
  paymentStatus: enumField({
    queryParam: "payment",
    defaultValue: "all",
    allowed: ["all", "paid", "partial", "invoiced", "unpaid"] as const,
  }),
  equipmentType: stringField({ queryParam: "type" }),
  equipmentBrand: stringField({ queryParam: "brand" }),
  masterId: stringField({ queryParam: "master" }),
  serialMode: enumField({
    queryParam: "serial_mode",
    defaultValue: "all",
    allowed: ["all", "with_serial", "without_serial"] as const,
  }),
  onlyRepeat: enumField({
    queryParam: "repeat",
    defaultValue: "0",
    allowed: ["0", "1"] as const,
  }),
  onlyWarranty: enumField({
    queryParam: "warranty",
    defaultValue: "0",
    allowed: ["0", "1"] as const,
  }),
  onlyDebt: enumField({
    queryParam: "debt",
    defaultValue: "0",
    allowed: ["0", "1"] as const,
  }),
};

function computePresetRange(period: EquipmentPeriodPreset, customFrom: string, customTo: string) {
  if (period === "custom") {
    return { dateFrom: customFrom || undefined, dateTo: customTo || undefined };
  }
  if (period === "all") {
    return { dateFrom: undefined, dateTo: undefined };
  }
  const days = period === "30d" ? 30 : period === "90d" ? 90 : 365;
  const from = new Date(Date.now() - days * 86400 * 1000).toISOString().slice(0, 10);
  return { dateFrom: from, dateTo: undefined };
}

export default function EquipmentHistoryPage() {
  return (
    <Suspense fallback={null}>
      <EquipmentHistoryPageContent />
    </Suspense>
  );
}

function EquipmentHistoryPageContent() {
  const { user } = useAuth();
  const canViewMargin = Boolean(
    user?.permissions.has("finance:read") || user?.permissions.has("tenant:admin"),
  );

  const {
    filters,
    isHydrated,
    hasActiveFilters,
    setFilter,
    resetFilters,
  } = usePersistedFilters({
    pageKey: "repairs_history",
    schema: HISTORY_FILTER_SCHEMA,
  });

  const [searchInput, setSearchInput] = useState(filters.search);
  useEffect(() => {
    setSearchInput(filters.search);
  }, [filters.search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchInput !== filters.search) {
        setPage(1);
        setFilter("search", searchInput);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, filters.search, setFilter]);

  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const sortColumn = searchParams.get("sort") || null;
  const sortAsc = searchParams.get("order") === "asc";

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [isExporting, setIsExporting] = useState(false);

  const [intakeOpen, setIntakeOpen] = useState(false);
  const [initialEquipment, setInitialEquipment] = useState<InitialRepairEquipment | null>(null);

  const {
    recordId: activeUnitKey,
    openRecord: openUnitDrawer,
    closeRecord: closeUnitDrawer,
  } = useRecordParam("unit");

  const handleSortChange = useCallback(
    (columnId: string | null, asc: boolean) => {
      const next = new URLSearchParams(searchParams.toString());
      if (columnId) {
        next.set("sort", columnId);
        next.set("order", asc ? "asc" : "desc");
      } else {
        next.delete("sort");
        next.delete("order");
      }
      setPage(1);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const range = useMemo(
    () => computePresetRange(filters.period, filters.dateFrom, filters.dateTo),
    [filters.period, filters.dateFrom, filters.dateTo],
  );

  const queryParams = useMemo<EquipmentHistoryQueryParams>(
    () => ({
      search: filters.search || undefined,
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
      status: filters.status && filters.status !== "all" ? filters.status : undefined,
      paymentStatus:
        filters.paymentStatus && filters.paymentStatus !== "all"
          ? filters.paymentStatus
          : undefined,
      equipmentType: filters.equipmentType || undefined,
      equipmentBrand: filters.equipmentBrand || undefined,
      masterId: filters.masterId || undefined,
      serialMode: filters.serialMode !== "all" ? filters.serialMode : undefined,
      onlyRepeat: filters.onlyRepeat === "1",
      onlyWarranty: filters.onlyWarranty === "1",
      onlyDebt: filters.onlyDebt === "1",
      limit,
      offset: (page - 1) * limit,
      sortBy: sortColumn ?? undefined,
      sortDir: sortColumn ? (sortAsc ? "asc" : "desc") : undefined,
    }),
    [filters, range, limit, page, sortColumn, sortAsc],
  );

  const registryQuery = useEquipmentRegistry(queryParams, {
    enabled: isHydrated && filters.view === "units",
  });
  const logQuery = useEquipmentHistoryLog(queryParams, {
    enabled: isHydrated && filters.view === "log",
  });
  const unitHistoryQuery = useEquipmentUnitHistory(activeUnitKey);
  const dictionariesQuery = useRepairDictionaries();
  const mastersQuery = useRepairMasters();

  const createMutation = useCreateRepair();
  const createBatchMutation = useCreateBatchRepair();

  const activeMeta =
    filters.view === "units" ? registryQuery.data?.meta : logQuery.data?.meta;

  const uiFiltersState = useMemo<EquipmentHistoryFiltersState>(
    () => ({
      view: filters.view,
      search: filters.search,
      period: filters.period,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      status: filters.status || "all",
      paymentStatus: filters.paymentStatus,
      equipmentType: filters.equipmentType,
      equipmentBrand: filters.equipmentBrand,
      masterId: filters.masterId,
      serialMode: filters.serialMode,
      onlyRepeat: filters.onlyRepeat === "1",
      onlyWarranty: filters.onlyWarranty === "1",
      onlyDebt: filters.onlyDebt === "1",
    }),
    [filters],
  );

  const handleOpenCreateForUnit = useCallback((unit: EquipmentRegistryUnitDTO) => {
    setInitialEquipment({
      type: unit.equipmentType,
      brand: unit.equipmentBrand,
      model: unit.equipmentModel,
      serial: unit.equipmentSerial,
      customerId: unit.customerId ?? undefined,
      customerName: unit.customerName || undefined,
      customerPhone: unit.customerPhone || undefined,
      isWarrantyRepair: unit.isUnderWarranty,
    });
    setIntakeOpen(true);
  }, []);

  const handleOpenCreateFromSheet = useCallback(() => {
    const unitData = unitHistoryQuery.data;
    if (!unitData?.equipment) return;
    setInitialEquipment({
      type: unitData.equipment.type,
      brand: unitData.equipment.brand,
      model: unitData.equipment.model,
      serial: unitData.equipment.serial,
      customerId: unitData.customer?.id || undefined,
      customerName: unitData.customer?.name || undefined,
      customerPhone: unitData.customer?.phone || undefined,
      isWarrantyRepair: unitData.summary.isUnderWarranty,
    });
    setIntakeOpen(true);
  }, [unitHistoryQuery.data]);

  const handleCreateRepair = useCallback(
    async (
      payload: CreateRepairPayload & { equipments?: CreateBatchRepairPayload["equipments"] },
    ) => {
      if (payload.equipments && payload.equipments.length > 1) {
        const batchPayload: CreateBatchRepairPayload = {
          customer_id: payload.customer_id,
          customer_name: payload.customer_name,
          customer_phone: payload.customer_phone,
          customer_email: payload.customer_email,
          additional_contacts: payload.additional_contacts,
          company_id: payload.company_id,
          company_name: payload.company_name,
          company_inn: payload.company_inn,
          company_ogrn: payload.company_ogrn,
          company_bik: payload.company_bik,
          company_account_number: payload.company_account_number,
          company_legal_address: payload.company_legal_address,
          deal_id: payload.deal_id,
          priority: payload.priority,
          payment_status: payload.payment_status,
          master_id: payload.master_id,
          master_name: payload.master_name,
          estimated_cost: payload.estimated_cost,
          warranty_days: payload.warranty_days,
          is_warranty_repair: payload.is_warranty_repair,
          notes: payload.notes,
          equipments: payload.equipments,
        };
        await createBatchMutation.mutateAsync(batchPayload);
        toast.success(`Принято единиц оборудования: ${payload.equipments.length}`);
      } else {
        await createMutation.mutateAsync(payload);
        toast.success("Наряд-заказ создан");
      }
      setIntakeOpen(false);
      setInitialEquipment(null);
    },
    [createBatchMutation, createMutation],
  );

  const handleExportCsv = useCallback(async () => {
    setIsExporting(true);
    try {
      await downloadEquipmentHistoryCsv(filters.view, queryParams);
      toast.success("Выгрузка CSV готова");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Не удалось экспортировать CSV";
      toast.error(msg);
    } finally {
      setIsExporting(false);
    }
  }, [filters.view, queryParams]);

  const handleReset = useCallback(() => {
    setPage(1);
    setSearchInput("");
    resetFilters();
  }, [resetFilters]);

  const effectiveCanViewMargin = activeMeta?.canViewMargin ?? canViewMargin;

  return (
    <Guard requiredModule="service_center" requiredPermission="service_center:read">
      <div className="space-y-4">
        {/* Шапка страницы */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#e5e5e5] bg-white text-cyan-600 shadow-2xs">
              <History className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[15px] font-semibold text-[#111111] leading-tight">
                История ремонта оборудования
              </h1>
              <p className="text-xs text-[#666666] truncate">
                Сквозной реестр техники по S/N и клиентам, гарантия, повторные заходы и LTV
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              disabled={isExporting}
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-medium text-[#111111] shadow-2xs transition-colors hover:border-[#cccccc] hover:bg-[#fafafa] disabled:opacity-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#666666]" />
              {isExporting ? "Экспорт..." : "Экспорт CSV"}
            </button>

            <Guard requiredPermission="service_center:write">
              <button
                type="button"
                onClick={() => {
                  setInitialEquipment(null);
                  setIntakeOpen(true);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[#4a38f5] px-3 text-xs font-medium text-white shadow-xs transition-colors hover:bg-[#3d2ee0] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Принять в ремонт
              </button>
            </Guard>
          </div>
        </div>

        {/* KPI-карточки */}
        <EquipmentHistoryKpiStrip
          meta={activeMeta}
          isLoading={
            !isHydrated ||
            (filters.view === "units" ? registryQuery.isLoading : logQuery.isLoading)
          }
        />

        {/* Панель фильтров и переключатель вида */}
        <EquipmentHistoryFiltersBar
          filters={uiFiltersState}
          searchInput={searchInput}
          onSearchInputChange={setSearchInput}
          onViewChange={(nextView) => {
            setPage(1);
            setFilter("view", nextView);
          }}
          onPeriodChange={(nextPeriod) => {
            setPage(1);
            setFilter("period", nextPeriod);
          }}
          onDateRangeChange={(from, to) => {
            setPage(1);
            setFilter("dateFrom", from);
            setFilter("dateTo", to);
          }}
          onStatusChange={(nextStatus) => {
            setPage(1);
            setFilter("status", nextStatus);
          }}
          onPaymentStatusChange={(nextPayment) => {
            setPage(1);
            setFilter("paymentStatus", nextPayment);
          }}
          onEquipmentTypeChange={(nextType) => {
            setPage(1);
            setFilter("equipmentType", nextType);
          }}
          onEquipmentBrandChange={(nextBrand) => {
            setPage(1);
            setFilter("equipmentBrand", nextBrand);
          }}
          onMasterChange={(nextMaster) => {
            setPage(1);
            setFilter("masterId", nextMaster);
          }}
          onSerialModeChange={(nextMode) => {
            setPage(1);
            setFilter("serialMode", nextMode);
          }}
          onToggleChip={(chip) => {
            setPage(1);
            const current = filters[chip] === "1";
            setFilter(chip, current ? "0" : "1");
          }}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={handleReset}
          dictionaries={dictionariesQuery.data}
          masters={mastersQuery.data}
          totalCount={activeMeta?.total ?? 0}
        />

        {/* Таблица */}
        {filters.view === "units" ? (
          <EquipmentUnitsTable
            units={registryQuery.data?.items ?? []}
            totalCount={registryQuery.data?.meta.total ?? 0}
            page={page}
            limit={limit}
            onPageChange={setPage}
            onLimitChange={(newLimit) => {
              setLimit(newLimit);
              setPage(1);
            }}
            sortColumn={sortColumn}
            sortAsc={sortAsc}
            onSortChange={handleSortChange}
            canViewMargin={effectiveCanViewMargin}
            isLoading={!isHydrated || registryQuery.isLoading}
            isError={registryQuery.isError}
            error={registryQuery.error}
            onOpenUnit={openUnitDrawer}
            onCreateRepairForUnit={handleOpenCreateForUnit}
          />
        ) : (
          <EquipmentLogTable
            items={logQuery.data?.items ?? []}
            totalCount={logQuery.data?.meta.total ?? 0}
            page={page}
            limit={limit}
            onPageChange={setPage}
            onLimitChange={(newLimit) => {
              setLimit(newLimit);
              setPage(1);
            }}
            sortColumn={sortColumn}
            sortAsc={sortAsc}
            onSortChange={handleSortChange}
            canViewMargin={effectiveCanViewMargin}
            isLoading={!isHydrated || logQuery.isLoading}
            isError={logQuery.isError}
            error={logQuery.error}
            onOpenUnit={openUnitDrawer}
          />
        )}

        {/* Боковая шторка паспорта устройства */}
        <EquipmentRepairHistorySheet
          open={Boolean(activeUnitKey)}
          onClose={closeUnitDrawer}
          equipment={unitHistoryQuery.data?.equipment ?? null}
          history={unitHistoryQuery.data?.history ?? []}
          isLoading={unitHistoryQuery.isLoading}
          groupKind={unitHistoryQuery.data?.groupKind}
          summary={unitHistoryQuery.data?.summary}
          ownersCount={unitHistoryQuery.data?.ownersCount}
          previousOwners={unitHistoryQuery.data?.previousOwners}
          onCreateRepair={handleOpenCreateFromSheet}
        />

        {/* Модалка приёмки в ремонт */}
        <RepairIntakeModal
          open={intakeOpen}
          onClose={() => {
            setIntakeOpen(false);
            setInitialEquipment(null);
          }}
          initialEquipment={initialEquipment}
          onSubmit={handleCreateRepair}
          isSubmitting={createMutation.isPending || createBatchMutation.isPending}
        />
      </div>
    </Guard>
  );
}
