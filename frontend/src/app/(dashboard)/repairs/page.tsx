"use client";

import { useState, useCallback, useMemo, useEffect, Suspense } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Plus, Wrench, Clock, CheckCircle2, Wallet, CreditCard } from "lucide-react";
import { RepairsTable } from "@/components/repairs/RepairsTable";
import { RepairIntakeModal } from "@/components/repairs/RepairIntakeModal";
import { RepairReceiptModal } from "@/components/repairs/RepairReceiptModal";
import { RepairWorkOrderModal } from "@/components/repairs/RepairWorkOrderModal";
import { Guard } from "@/components/shared/Guard";
import type { RepairTicket, RepairFilterStatus, RepairPaymentStatus } from "@/lib/repairs/repairs.types";
import type { RepairOrderDTO, EquipmentIntakeItem, CreateBatchRepairPayload } from "@/lib/api/use-repairs";
import { useRepairs, useCreateRepair, useCreateBatchRepair } from "@/lib/api/use-repairs";
import type { CreateRepairPayload } from "@/schemas/repair.schema";
import {
  enumField,
  stringField,
  usePersistedFilters,
  type FilterSchema,
} from "@/lib/hooks/use-persisted-filters";
import type { WarehouseLimit } from "@/components/warehouse/WarehousePagination";
import { cn } from "@/lib/utils";

type RepairsPageFilters = {
  status: RepairFilterStatus;
  paymentStatus: RepairPaymentStatus | "all";
  search: string;
};

const formatCurrency = (amount: number): string =>
  new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(amount);

const REPAIR_STATUS_VALUES: readonly RepairFilterStatus[] = [
  "all",
  "active",
  "intake",
  "waiting_parts",
  "parts_order",
  "ready",
  "issued",
  "diagnostics",
  "approval",
  "in_progress",
  "rejected",
];

const REPAIR_PAYMENT_VALUES: readonly (RepairPaymentStatus | "all")[] = [
  "all",
  "unpaid",
  "invoiced",
  "paid",
];

const REPAIRS_FILTER_SCHEMA: FilterSchema<RepairsPageFilters> = {
  status: enumField({
    queryParam: "status",
    defaultValue: "all",
    allowed: REPAIR_STATUS_VALUES,
  }),
  paymentStatus: enumField({
    queryParam: "payment",
    defaultValue: "all",
    allowed: REPAIR_PAYMENT_VALUES,
  }),
  search: stringField({ queryParam: "q" }),
};

export default function RepairsPage() {
  return (
    <Suspense fallback={null}>
      <RepairsPageContent />
    </Suspense>
  );
}

function RepairsPageContent() {
  const {
    filters,
    isHydrated: isFiltersHydrated,
    hasActiveFilters,
    setFilter,
    resetFilters,
  } = usePersistedFilters({
    pageKey: "repairs",
    schema: REPAIRS_FILTER_SCHEMA,
  });

  const {
    status: filterStatus,
    paymentStatus: filterPaymentStatus,
    search: searchQuery,
  } = filters;

  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const sortColumn = searchParams.get("sort") || null;
  const sortAsc = searchParams.get("order") === "asc";

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<WarehouseLimit>(25);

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

  const setFilterStatus = useCallback(
    (status: RepairFilterStatus) => {
      setPage(1);
      setFilter("status", status);
    },
    [setFilter],
  );
  const setFilterPaymentStatus = useCallback(
    (paymentStatus: RepairPaymentStatus | "all") => {
      setPage(1);
      setFilter("paymentStatus", paymentStatus);
    },
    [setFilter],
  );
  const setSearchQuery = useCallback(
    (search: string) => {
      setPage(1);
      setFilter("search", search);
    },
    [setFilter],
  );

  const handleResetFilters = useCallback(() => {
    setPage(1);
    resetFilters();
  }, [resetFilters]);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [copyTargetTicket, setCopyTargetTicket] = useState<RepairTicket | null>(null);
  const [receiptTarget, setReceiptTarget] = useState<RepairTicket | null>(null);
  const [workOrderTarget, setWorkOrderTarget] = useState<RepairTicket | null>(null);

  const { data, isLoading, isError, error } = useRepairs(
    {
      status: filterStatus === "all" ? undefined : filterStatus,
      paymentStatus: filterPaymentStatus === "all" ? undefined : filterPaymentStatus,
      search: searchQuery || undefined,
      limit,
      offset: (page - 1) * limit,
      sort: sortColumn ?? undefined,
      order: sortColumn ? (sortAsc ? "asc" : "desc") : undefined,
    },
    { enabled: isFiltersHydrated },
  );

  const createMutation = useCreateRepair();
  const createBatchMutation = useCreateBatchRepair();

  useEffect(() => {
    if (searchParams.get("create") === "1" || searchParams.get("action") === "intake") {
      setCreateModalOpen(true);
    }
  }, [searchParams]);

  const tickets = useMemo(() => {
    if (!data?.items) return [];
    return data.items.map((item: RepairOrderDTO): RepairTicket => ({
      id: item.id,
      ticket_number: item.ticketNumber,
      deal_id: item.dealId ?? null,
      deal_title: item.dealTitle ?? null,
      deal_note: item.dealNote ?? null,
      company_id: item.companyId ?? null,
      company_name: item.companyName ?? null,
      company_inn: item.companyInn ?? null,
      customer_name: item.customerName,
      customer_phone: item.customerPhone,
      customer_email: item.customerEmail ?? null,
      customer_id: item.customerId,
      additional_contacts: item.additionalContacts ?? [],
      equipment: {
        type: item.equipment.type,
        brand: item.equipment.brand,
        model: item.equipment.model,
        serial_number: item.equipment.serialNumber,
        package_contents: item.equipment.packageContents,
        package_contents_items: item.equipment.packageContentsItems ?? [],
        appearance: item.equipment.appearance,
      },
      defect_description: item.defectDescription,
      malfunctions: item.malfunctions ?? [],
      defect_photos: item.defectPhotos,
      status: item.status,
      payment_status: item.paymentStatus || (item.status === "issued" ? "paid" : "unpaid"),
      paid_amount: item.paidAmount ?? 0,
      deal_paid_amount: item.dealPaidAmount ?? item.paidAmount ?? 0,
      priority: item.priority,
      master_name: item.masterName,
      master_id: item.masterId,
      estimated_cost: item.estimatedCost,
      final_cost: item.finalCost,
      received_at: item.receivedAt,
      completed_at: item.completedAt,
      delivered_at: item.deliveredAt,
      notes: item.notes,
      diagnostics: item.diagnostics
        ? {
            performed_at: item.diagnostics.performed_at,
            performed_by: item.diagnostics.performed_by,
            findings: item.diagnostics.findings,
            recommended_action: item.diagnostics.recommended_action,
            condition_notes: item.diagnostics.condition_notes,
          }
        : null,
      work_items: [],
      parts_used: [],
      nextStatus: item.nextStatus,
      allowedTransitions: item.allowedTransitions,
    }));
  }, [data]);

  const statsTotal = data?.total ?? 0;
  const statsInProgress =
    data?.inProgressCount ??
    tickets.filter(
      (t) =>
        t.status === "intake" ||
        t.status === "waiting_parts" ||
        t.status === "diagnostics" ||
        t.status === "approval" ||
        t.status === "in_progress",
    ).length;
  const statsReady = data?.readyCount ?? tickets.filter((t) => t.status === "ready").length;
  const statsPaidCount =
    data?.paidCount ?? tickets.filter((t) => t.payment_status === "paid").length;
  const statsPaidAmount =
    data?.paidAmount ??
    tickets
      .filter((t) => t.payment_status === "paid")
      .reduce((sum, t) => sum + (t.final_cost ?? t.estimated_cost ?? 0), 0);
  const statsUnpaidCount =
    data?.unpaidCount ??
    tickets.filter((t) => t.payment_status !== "paid" && t.status !== "rejected").length;
  const statsUnpaidAmount =
    data?.unpaidAmount ??
    tickets
      .filter((t) => t.payment_status !== "paid" && t.status !== "rejected")
      .reduce((sum, t) => sum + (t.final_cost ?? t.estimated_cost ?? 0), 0);

  const handleCreateRepair = useCallback(
    async (payload: CreateRepairPayload & { equipments?: EquipmentIntakeItem[] }) => {
      try {
        let createdOrders: RepairOrderDTO[] = [];

        if (payload.equipments && payload.equipments.length > 0) {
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
            master_id: payload.master_id ?? "",
            master_name: payload.master_name,
            estimated_cost: payload.estimated_cost,
            notes: payload.notes,
            equipments: payload.equipments,
          };
          createdOrders = await createBatchMutation.mutateAsync(batchPayload);
        } else {
          const single = await createMutation.mutateAsync(payload);
          createdOrders = [single];
        }

        if (createdOrders.length > 0 && createdOrders[0]) {
          const created = createdOrders[0];
          toast.success(
            createdOrders.length > 1
              ? `Оформлен пакет ремонтов (${createdOrders.length} шт.)`
              : `Наряд-заказ ${created.ticketNumber} успешно создан`,
          );
        }
      } catch (err: unknown) {
        console.error("Ошибка при создании наряда:", err);
        const msg = err instanceof Error ? err.message : "Не удалось оформить наряд";
        toast.error(msg);
        throw err;
      }
    },
    [createBatchMutation, createMutation],
  );

  const handleCopyTicket = useCallback((ticket: RepairTicket) => {
    setCopyTargetTicket(ticket);
    setCreateModalOpen(true);
  }, []);

  return (
    <Guard requiredPermission="service_center:read" requiredModule="service_center">
      <div className="space-y-3.5">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[15px] font-semibold text-[#111111]">Сервисный центр</h1>
            <p className="mt-0.5 text-xs text-[#666666]">
              Приёмка оборудования в ремонт, диагностика и контроль
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className={cn(
              "flex shrink-0 whitespace-nowrap items-center gap-2 rounded-[8px] px-3.5 py-1.5 text-[13px] font-medium transition-colors shadow-2xs",
              "bg-[#4a38f5] text-white hover:bg-[#3d2ee0]",
            )}
          >
            <Plus className="h-4 w-4 shrink-0" />
            Новая приёмка
          </button>
        </div>

        {/* Компактный Stats Bar */}
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-5">
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 shadow-2xs min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="shrink-0 rounded-[4px] border border-sky-200 bg-sky-50 p-1">
                <Wrench className="h-3.5 w-3.5 text-sky-700" />
              </div>
              <span className="truncate text-[12px] font-medium text-[#666666]">Всего наряд-заказов</span>
            </div>
            <span className="shrink-0 font-mono text-[14px] font-semibold tabular-nums text-[#111111]">
              {statsTotal}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 shadow-2xs min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="shrink-0 rounded-[4px] border border-amber-200 bg-amber-50 p-1">
                <Clock className="h-3.5 w-3.5 text-amber-700" />
              </div>
              <span className="truncate text-[12px] font-medium text-[#666666]">В работе</span>
            </div>
            <span className="shrink-0 font-mono text-[14px] font-semibold tabular-nums text-[#111111]">
              {statsInProgress}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 shadow-2xs min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="shrink-0 rounded-[4px] border border-emerald-200 bg-emerald-50 p-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
              </div>
              <span className="truncate text-[12px] font-medium text-[#666666]">Готовы к выдаче</span>
            </div>
            <span className="shrink-0 font-mono text-[14px] font-semibold tabular-nums text-[#111111]">
              {statsReady}
            </span>
          </div>
          <div
            className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 shadow-2xs min-w-0"
            title={`Оплачено заказов: ${statsPaidCount}`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="shrink-0 rounded-[4px] border border-emerald-200 bg-emerald-50 p-1">
                <Wallet className="h-3.5 w-3.5 text-emerald-700" />
              </div>
              <span className="truncate text-[12px] font-medium text-[#666666]">Оплачено</span>
            </div>
            <div className="shrink-0 text-right leading-tight">
              <span className="block whitespace-nowrap font-mono text-[13px] font-semibold tabular-nums text-emerald-700">
                {formatCurrency(statsPaidAmount)}
              </span>
              <span className="block whitespace-nowrap font-mono text-[10px] tabular-nums text-[#888888]">
                {statsPaidCount} шт.
              </span>
            </div>
          </div>
          <div
            className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 shadow-2xs min-w-0"
            title={`Заказов к оплате: ${statsUnpaidCount}`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="shrink-0 rounded-[4px] border border-rose-200 bg-rose-50 p-1">
                <CreditCard className="h-3.5 w-3.5 text-rose-600" />
              </div>
              <span className="truncate text-[12px] font-medium text-[#666666]">К оплате</span>
            </div>
            <div className="shrink-0 text-right leading-tight">
              <span className="block whitespace-nowrap font-mono text-[13px] font-semibold tabular-nums text-[#111111]">
                {formatCurrency(statsUnpaidAmount)}
              </span>
              <span className="block whitespace-nowrap font-mono text-[10px] tabular-nums text-[#888888]">
                {statsUnpaidCount} шт.
              </span>
            </div>
          </div>
        </div>

        {/* Table */}
        <RepairsTable
          tickets={tickets}
          filterStatus={filterStatus}
          onFilterStatusChange={setFilterStatus}
          filterPaymentStatus={filterPaymentStatus}
          onFilterPaymentStatusChange={setFilterPaymentStatus}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={handleResetFilters}
          onPrintReceipt={(ticket) => setReceiptTarget(ticket)}
          onPrintWorkOrder={(ticket) => setWorkOrderTarget(ticket)}
          onCopyTicket={handleCopyTicket}
          totalCount={statsTotal}
          page={page}
          limit={limit}
          onPageChange={setPage}
          onLimitChange={(newLimit) => {
            setLimit(newLimit as WarehouseLimit);
            setPage(1);
          }}
          serverSort={true}
          sortColumn={sortColumn}
          sortAsc={sortAsc}
          onSortChange={handleSortChange}
          isLoading={!isFiltersHydrated || isLoading}
          isError={isError}
          error={error}
        />

        {/* Modals */}
        <RepairIntakeModal
          open={createModalOpen}
          onClose={() => {
            setCreateModalOpen(false);
            setCopyTargetTicket(null);
          }}
          onSubmit={handleCreateRepair}
          initialCustomerId={searchParams.get("customer_id") ?? undefined}
          initialDealId={searchParams.get("dealId") ?? undefined}
          copyFromTicket={copyTargetTicket}
          isSubmitting={createMutation.isPending || createBatchMutation.isPending}
        />
        <RepairReceiptModal
          open={!!receiptTarget}
          ticket={receiptTarget}
          onClose={() => setReceiptTarget(null)}
        />
        <RepairWorkOrderModal
          open={!!workOrderTarget}
          ticket={workOrderTarget}
          onClose={() => setWorkOrderTarget(null)}
        />
      </div>
    </Guard>
  );
}
