"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Wrench, ShieldCheck } from "lucide-react";
import { RecordTable, type RecordColumn } from "@/components/crm/shared/RecordTable";
import { RecordCellShell } from "@/components/crm/shared/RecordCell";
import { TagPill } from "@/components/ui/tag";
import { WarehousePagination } from "@/components/warehouse/WarehousePagination";
import type { EquipmentHistoryLogItemDTO } from "@/lib/api/use-repairs";
import {
  formatHistoryCurrency,
  formatHistoryDate,
  formatTicketBadge,
  getPaymentTagColor,
  getStatusTagColor,
} from "./history-format";

interface EquipmentLogTableProps {
  items: EquipmentHistoryLogItemDTO[];
  totalCount: number;
  page: number;
  limit: number;
  onPageChange: (page: number) => void;
  onLimitChange: (limit: number) => void;
  sortColumn: string | null;
  sortAsc: boolean;
  onSortChange: (columnId: string | null, asc: boolean) => void;
  canViewMargin: boolean;
  isLoading?: boolean;
  isError?: boolean;
  error?: Error | null;
  onOpenUnit: (equipmentKey: string) => void;
}

export function EquipmentLogTable({
  items,
  totalCount,
  page,
  limit,
  onPageChange,
  onLimitChange,
  sortColumn,
  sortAsc,
  onSortChange,
  canViewMargin,
  isLoading = false,
  isError = false,
  error = null,
  onOpenUnit,
}: EquipmentLogTableProps) {
  const router = useRouter();

  const columns = useMemo<RecordColumn<EquipmentHistoryLogItemDTO>[]>(() => {
    const base: RecordColumn<EquipmentHistoryLogItemDTO>[] = [
      {
        id: "ticket_number",
        header: "Наряд и даты",
        width: 165,
        sortable: true,
        render: (row) => (
          <RecordCellShell isLabelIdentifier>
            <div className="flex flex-col py-1 min-w-0 leading-tight">
              <Link
                href={`/repairs/${row.id}`}
                onClick={(e) => e.stopPropagation()}
                className="font-mono text-xs font-semibold text-[#4a38f5] hover:underline"
              >
                {formatTicketBadge(row.ticketNumber)}
              </Link>
              <span className="font-mono text-[10px] tabular-nums text-[#666666] mt-0.5">
                Приём: {formatHistoryDate(row.receivedAt)}
              </span>
              <span className="font-mono text-[10px] tabular-nums text-[#888888] mt-0.5">
                {row.deliveredAt
                  ? `Выдан: ${formatHistoryDate(row.deliveredAt)}`
                  : row.repairDurationDays != null
                    ? `Срок: ${row.repairDurationDays} дн.`
                    : "В работе"}
              </span>
            </div>
          </RecordCellShell>
        ),
      },
      {
        id: "equipment",
        header: "Оборудование и S/N",
        width: 240,
        sortable: true,
        render: (row) => {
          const brand = row.equipmentBrand.trim();
          const model = row.equipmentModel.trim();
          const title =
            brand && !model.toLowerCase().includes(brand.toLowerCase())
              ? `${brand} ${model}`
              : model || brand || "Оборудование";

          return (
            <RecordCellShell>
              <div className="flex flex-col py-1 min-w-0 leading-tight w-full">
                <span className="truncate text-xs font-semibold text-[#111111]" title={title}>
                  {title}
                </span>
                <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenUnit(row.equipmentKey);
                    }}
                    className="truncate font-mono text-[10px] tabular-nums text-[#4a38f5] hover:underline cursor-pointer"
                    title="Открыть всю историю этой единицы"
                  >
                    {row.groupKind === "serial" && row.equipmentSerial
                      ? `S/N: ${row.equipmentSerial}`
                      : "Без S/N (история)"}
                  </button>
                  <span className="shrink-0 font-mono text-[10px] text-[#888888]">
                    Визит #{row.visitNumber ?? 1}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1 mt-1">
                  {row.isWarrantyRepair && (
                    <TagPill color="amber">
                      <span className="inline-flex items-center gap-0.5">
                        <ShieldCheck className="h-2.5 w-2.5" />
                        Гарантийный
                      </span>
                    </TagPill>
                  )}
                  {row.isRepeatWithinWarranty && row.daysSincePreviousDelivery != null && (
                    <TagPill color={row.daysSincePreviousDelivery <= 14 ? "rose" : "amber"}>
                      +{row.daysSincePreviousDelivery} дн.
                    </TagPill>
                  )}
                </div>
              </div>
            </RecordCellShell>
          );
        },
      },
      {
        id: "defect",
        header: "Неисправность и диагностика",
        width: 230,
        hideable: true,
        render: (row) => {
          const diag = row.diagnostics?.findings?.trim();
          return (
            <RecordCellShell>
              <div className="flex flex-col py-1 min-w-0 leading-tight gap-1 w-full">
                <span
                  className="line-clamp-2 text-[11px] font-medium text-[#111111]"
                  title={row.defectDescription}
                >
                  {row.defectDescription || row.malfunctions.join(", ") || "—"}
                </span>
                {diag && (
                  <span className="truncate text-[10px] text-[#666666]" title={diag}>
                    Диагн.: {diag}
                  </span>
                )}
              </div>
            </RecordCellShell>
          );
        },
      },
      {
        id: "works_parts",
        header: "Работы и запчасти",
        width: 230,
        hideable: true,
        render: (row) => (
          <RecordCellShell>
            <div className="flex flex-col py-1 min-w-0 leading-tight gap-0.5 w-full">
              <span className="truncate text-[11px] text-[#111111]" title={row.worksSummary}>
                Работы ({row.worksCount}): {row.worksSummary || "—"}
              </span>
              <span className="truncate text-[10px] text-[#666666]" title={row.partsSummary}>
                Запчасти ({row.partsCount}): {row.partsSummary || "—"}
              </span>
            </div>
          </RecordCellShell>
        ),
      },
      {
        id: "customer_name",
        header: "Клиент и сделка",
        width: 200,
        sortable: true,
        hideable: true,
        render: (row) => (
          <RecordCellShell>
            <div className="flex flex-col py-1 min-w-0 leading-tight w-full">
              <span className="truncate text-xs font-semibold text-[#111111]">
                {row.customerName || "Без имени"}
              </span>
              {row.customerCompanyName && (
                <span className="truncate text-[10px] text-[#666666] mt-0.5">
                  {row.customerCompanyName}
                </span>
              )}
              {row.dealId && row.dealTitle ? (
                <Link
                  href={`/crm/deals?record=${row.dealId}`}
                  onClick={(e) => e.stopPropagation()}
                  className="truncate text-[10px] text-[#4a38f5] hover:underline mt-0.5"
                >
                  {row.dealTitle}
                </Link>
              ) : (
                <span className="font-mono text-[10px] text-[#888888] mt-0.5">
                  {row.customerPhone || "—"}
                </span>
              )}
            </div>
          </RecordCellShell>
        ),
      },
      {
        id: "effective_total",
        header: "Сумма и оплата",
        width: 170,
        align: "right",
        sortable: true,
        hideable: true,
        render: (row) => {
          const payment = getPaymentTagColor(row.paymentStatus);
          return (
            <RecordCellShell align="right">
              <div className="flex flex-col items-end py-1 leading-tight w-full">
                <span className="font-mono text-xs font-semibold tabular-nums text-[#111111]">
                  {formatHistoryCurrency(row.effectiveTotal ?? 0)}
                </span>
                <span className="font-mono text-[10px] tabular-nums text-[#888888] mt-0.5">
                  {formatHistoryCurrency(row.worksTotal ?? 0)} /{" "}
                  {formatHistoryCurrency(row.partsRetailTotal ?? 0)}
                </span>
                <div className="mt-0.5">
                  <TagPill color={payment.color}>{payment.label}</TagPill>
                </div>
              </div>
            </RecordCellShell>
          );
        },
      },
    ];

    if (canViewMargin) {
      base.push({
        id: "margin",
        header: "Маржа",
        width: 115,
        align: "right",
        sortable: true,
        hideable: true,
        defaultHidden: true,
        render: (row) => (
          <RecordCellShell align="right">
            <div className="flex flex-col items-end py-1 leading-tight">
              <span className="font-mono text-xs font-semibold tabular-nums text-[#111111]">
                {formatHistoryCurrency(row.margin ?? 0)}
              </span>
              <span className="font-mono text-[10px] tabular-nums text-[#666666]">
                {row.marginPercent ?? 0}%
              </span>
            </div>
          </RecordCellShell>
        ),
      });
    }

    base.push({
      id: "status",
      header: "Мастер и статус",
      width: 155,
      sortable: true,
      hideable: true,
      render: (row) => {
        const status = getStatusTagColor(row.status);
        return (
          <RecordCellShell>
            <div className="flex flex-col py-1 min-w-0 leading-tight gap-1">
              <span className="truncate text-[11px] font-medium text-[#111111]">
                {row.masterName || "—"}
              </span>
              <div>
                <TagPill color={status.color}>{status.label}</TagPill>
              </div>
            </div>
          </RecordCellShell>
        );
      },
    });

    return base;
  }, [canViewMargin, onOpenUnit]);

  if (isError) {
    return (
      <div className="rounded-[8px] border border-rose-200 bg-rose-50 p-6 text-center text-xs text-rose-700">
        {error?.message || "Не удалось загрузить журнал ремонтов"}
      </div>
    );
  }

  return (
    <RecordTable
      rows={items}
      columns={columns}
      getRowId={(row) => row.id}
      tableId="repairs_equipment_log"
      serverSort={true}
      sortColumn={sortColumn}
      sortAsc={sortAsc}
      onSortChange={onSortChange}
      rowHeight={84}
      onRowClick={(row) => router.push(`/repairs/${row.id}`)}
      pagination={
        <WarehousePagination
          total={totalCount}
          page={page}
          pages={Math.max(1, Math.ceil(totalCount / limit))}
          limit={limit}
          entityLabel="наряд-заказов"
          onPageChange={onPageChange}
          onLimitChange={onLimitChange}
          disabled={isLoading}
        />
      }
      emptyState={
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <Wrench className="h-8 w-8 text-[#888888]" />
          <p className="text-xs text-[#666666]">
            {isLoading ? "Загрузка журнала ремонтов..." : "Наряд-заказы по заданным фильтрам не найдены"}
          </p>
        </div>
      }
    />
  );
}
