"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Copy, History, Plus, Boxes } from "lucide-react";
import { toast } from "sonner";
import { RecordTable, type RecordColumn } from "@/components/crm/shared/RecordTable";
import { RecordCellShell } from "@/components/crm/shared/RecordCell";
import { TagPill } from "@/components/ui/tag";
import { WarehousePagination } from "@/components/warehouse/WarehousePagination";
import type { EquipmentRegistryUnitDTO } from "@/lib/api/use-repairs";
import {
  formatHistoryCurrency,
  formatHistoryDate,
  formatTicketBadge,
  getStatusTagColor,
} from "./history-format";

interface EquipmentUnitsTableProps {
  units: EquipmentRegistryUnitDTO[];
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
  onCreateRepairForUnit: (unit: EquipmentRegistryUnitDTO) => void;
}

export function EquipmentUnitsTable({
  units,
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
  onCreateRepairForUnit,
}: EquipmentUnitsTableProps) {
  const columns = useMemo<RecordColumn<EquipmentRegistryUnitDTO>[]>(() => {
    const base: RecordColumn<EquipmentRegistryUnitDTO>[] = [
      {
        id: "equipment",
        header: "Оборудование и S/N",
        width: 245,
        sortable: true,
        render: (unit) => {
          const brand = unit.equipmentBrand.trim();
          const model = unit.equipmentModel.trim();
          const title =
            brand && !model.toLowerCase().includes(brand.toLowerCase())
              ? `${brand} ${model}`
              : model || brand || "Оборудование";

          return (
            <RecordCellShell isLabelIdentifier>
              <div className="flex flex-col py-1 min-w-0 leading-tight w-full">
                <span className="truncate text-xs font-semibold text-[#111111]" title={title}>
                  {title}
                </span>
                <span className="truncate text-[11px] text-[#666666] mt-0.5">
                  {unit.equipmentType || "Оборудование"}
                </span>
                <div className="mt-1 flex items-center gap-1 min-w-0">
                  {unit.groupKind === "serial" && unit.equipmentSerial ? (
                    <>
                      <span
                        className="truncate font-mono text-[10px] tabular-nums text-[#555555]"
                        title={`S/N: ${unit.equipmentSerial}`}
                      >
                        S/N: {unit.equipmentSerial}
                      </span>
                      <button
                        type="button"
                        title="Скопировать S/N"
                        aria-label={`Скопировать S/N ${unit.equipmentSerial}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          void navigator.clipboard?.writeText(unit.equipmentSerial);
                          toast.success(`S/N ${unit.equipmentSerial} скопирован`);
                        }}
                        className="shrink-0 rounded p-0.5 text-[#888888] hover:bg-[#f0f0f0] hover:text-[#111111] cursor-pointer"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    </>
                  ) : (
                    <TagPill color="slate">Без S/N · Клиент+Модель</TagPill>
                  )}
                </div>
              </div>
            </RecordCellShell>
          );
        },
      },
      {
        id: "visits_count",
        header: "Визиты и гарантия",
        width: 150,
        sortable: true,
        hideable: true,
        render: (unit) => (
          <RecordCellShell>
            <div className="flex flex-col py-1 min-w-0 leading-tight gap-1">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs font-semibold tabular-nums text-[#111111]">
                  {unit.visitsCount}
                </span>
                <span className="text-[11px] text-[#666666]">
                  {unit.visitsCount === 1
                    ? "ремонт"
                    : unit.visitsCount >= 2 && unit.visitsCount <= 4
                      ? "ремонта"
                      : "ремонтов"}
                </span>
              </div>
              {unit.repeatWithinWarrantyCount > 0 ? (
                <TagPill color="amber">
                  Повтор ({unit.repeatWithinWarrantyCount})
                </TagPill>
              ) : unit.isUnderWarranty && unit.activeWarrantyUntil ? (
                <TagPill color="emerald">
                  Гарантия до {formatHistoryDate(unit.activeWarrantyUntil)}
                </TagPill>
              ) : unit.warrantyRepairsCount > 0 ? (
                <TagPill color="sky">Гарант. ({unit.warrantyRepairsCount})</TagPill>
              ) : (
                <span className="text-[10px] text-[#888888]">Вне гарантии</span>
              )}
            </div>
          </RecordCellShell>
        ),
      },
      {
        id: "last_received_at",
        header: "Последний визит",
        width: 165,
        sortable: true,
        hideable: true,
        render: (unit) => {
          const status = getStatusTagColor(unit.lastStatus);
          return (
            <RecordCellShell>
              <div className="flex flex-col py-1 min-w-0 leading-tight gap-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Link
                    href={`/repairs/${unit.lastOrderId}`}
                    onClick={(e) => e.stopPropagation()}
                    className="font-mono text-xs font-semibold text-[#4a38f5] hover:underline shrink-0"
                  >
                    {formatTicketBadge(unit.lastTicketNumber)}
                  </Link>
                  <span className="font-mono text-[11px] tabular-nums text-[#666666] truncate">
                    {formatHistoryDate(unit.lastReceivedAt)}
                  </span>
                </div>
                <div>
                  <TagPill color={status.color}>{status.label}</TagPill>
                </div>
              </div>
            </RecordCellShell>
          );
        },
      },
      {
        id: "last_work",
        header: "Последняя поломка и работы",
        width: 250,
        hideable: true,
        render: (unit) => {
          const tags = unit.lastMalfunctions.slice(0, 2);
          const extra = unit.lastMalfunctions.length - tags.length;
          const summary = unit.lastWorksSummary || unit.lastDefectDescription || "—";
          return (
            <RecordCellShell>
              <div className="flex flex-col py-1 min-w-0 leading-tight gap-1 w-full">
                {tags.length > 0 && (
                  <div className="flex items-center gap-1 overflow-hidden">
                    {tags.map((m) => (
                      <span
                        key={m}
                        className="truncate max-w-[110px] rounded-[4px] border border-[#e5e5e5] bg-[#fafafa] px-1.5 py-0.5 text-[10px] font-medium text-[#333333]"
                        title={m}
                      >
                        {m}
                      </span>
                    ))}
                    {extra > 0 && (
                      <span className="text-[10px] font-mono text-[#888888] shrink-0">+{extra}</span>
                    )}
                  </div>
                )}
                <span className="line-clamp-2 text-[11px] text-[#333333]" title={summary}>
                  {summary}
                </span>
              </div>
            </RecordCellShell>
          );
        },
      },
      {
        id: "customer_name",
        header: "Клиент и организация",
        width: 210,
        sortable: true,
        hideable: true,
        render: (unit) => (
          <RecordCellShell>
            <div className="flex flex-col py-1 min-w-0 leading-tight w-full">
              <span className="truncate text-xs font-semibold text-[#111111]" title={unit.customerName}>
                {unit.customerName || "Без имени"}
              </span>
              {unit.customerCompanyName && (
                <span
                  className="truncate text-[11px] text-[#555555] mt-0.5"
                  title={unit.customerCompanyName}
                >
                  {unit.customerCompanyName}
                </span>
              )}
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="truncate font-mono text-[10px] tabular-nums text-[#888888]">
                  {unit.customerPhone || "—"}
                </span>
                {unit.ownersCount > 1 && (
                  <span
                    className="shrink-0 rounded-[4px] border border-[#e5e5e5] bg-[#fafafa] px-1 text-[10px] text-[#666666]"
                    title={`Прежние владельцы: ${unit.previousOwners.join(", ")}`}
                  >
                    +{unit.ownersCount - 1} влад.
                  </span>
                )}
              </div>
            </div>
          </RecordCellShell>
        ),
      },
      {
        id: "ltv_total",
        header: "Сумма (LTV) и оплата",
        width: 185,
        align: "right",
        sortable: true,
        hideable: true,
        render: (unit) => (
          <RecordCellShell align="right">
            <div className="flex flex-col items-end py-1 min-w-0 leading-tight w-full">
              <span className="font-mono text-[13px] font-semibold tabular-nums text-[#111111]">
                {formatHistoryCurrency(unit.ltvTotal)}
              </span>
              <span className="font-mono text-[10px] tabular-nums text-[#666666] mt-0.5">
                Раб: {formatHistoryCurrency(unit.worksTotal)} · Запч:{" "}
                {formatHistoryCurrency(unit.partsRetailTotal)}
              </span>
              <span className="font-mono text-[10px] tabular-nums mt-0.5">
                <span className="text-emerald-700">Опл: {formatHistoryCurrency(unit.paidTotal)}</span>
                {unit.unpaidTotal > 0 && (
                  <span className="text-rose-600 ml-1">
                    · Долг: {formatHistoryCurrency(unit.unpaidTotal)}
                  </span>
                )}
              </span>
            </div>
          </RecordCellShell>
        ),
      },
    ];

    if (canViewMargin) {
      base.push({
        id: "margin",
        header: "Маржа",
        width: 120,
        align: "right",
        sortable: true,
        hideable: true,
        defaultHidden: true,
        render: (unit) => (
          <RecordCellShell align="right">
            <div className="flex flex-col items-end py-1 leading-tight">
              <span className="font-mono text-xs font-semibold tabular-nums text-[#111111]">
                {formatHistoryCurrency(unit.margin ?? 0)}
              </span>
              <span className="font-mono text-[10px] tabular-nums text-[#666666]">
                {unit.marginPercent ?? 0}%
              </span>
            </div>
          </RecordCellShell>
        ),
      });
    }

    base.push({
      id: "actions",
      header: "",
      width: 84,
      align: "right",
      render: (unit) => (
        <RecordCellShell align="right">
          <div className="flex items-center justify-end gap-1">
            <button
              type="button"
              title="Открыть историю ремонтов"
              aria-label={`История ${unit.equipmentBrand} ${unit.equipmentModel}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenUnit(unit.equipmentKey);
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[#e5e5e5] bg-white text-[#4a38f5] hover:bg-[#4a38f5]/5 cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="Принять повторно в ремонт"
              aria-label={`Принять повторно ${unit.equipmentBrand} ${unit.equipmentModel}`}
              onClick={(e) => {
                e.stopPropagation();
                onCreateRepairForUnit(unit);
              }}
              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[#e5e5e5] bg-white text-[#111111] hover:border-[#cccccc] hover:bg-[#fafafa] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </RecordCellShell>
      ),
    });

    return base;
  }, [canViewMargin, onCreateRepairForUnit, onOpenUnit]);

  if (isError) {
    return (
      <div className="rounded-[8px] border border-rose-200 bg-rose-50 p-6 text-center text-xs text-rose-700">
        {error?.message || "Не удалось загрузить историю оборудования"}
      </div>
    );
  }

  return (
    <RecordTable
      rows={units}
      columns={columns}
      getRowId={(unit) => unit.equipmentKey}
      tableId="repairs_equipment_units"
      serverSort={true}
      sortColumn={sortColumn}
      sortAsc={sortAsc}
      onSortChange={onSortChange}
      rowHeight={76}
      onRowClick={(unit) => onOpenUnit(unit.equipmentKey)}
      pagination={
        <WarehousePagination
          total={totalCount}
          page={page}
          pages={Math.max(1, Math.ceil(totalCount / limit))}
          limit={limit}
          entityLabel="единиц оборудования"
          onPageChange={onPageChange}
          onLimitChange={onLimitChange}
          disabled={isLoading}
        />
      }
      emptyState={
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <Boxes className="h-8 w-8 text-[#888888]" />
          <p className="text-xs text-[#666666]">
            {isLoading ? "Загрузка истории оборудования..." : "Оборудование по заданным фильтрам не найдено"}
          </p>
        </div>
      }
    />
  );
}
