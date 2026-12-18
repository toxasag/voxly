"use client";

import { Boxes, Wrench, RotateCcw, Wallet, Clock } from "lucide-react";
import type { EquipmentHistoryKpiMetaDTO } from "@/lib/api/use-repairs";
import { formatHistoryCurrency } from "./history-format";

interface EquipmentHistoryKpiStripProps {
  meta: EquipmentHistoryKpiMetaDTO | undefined;
  isLoading?: boolean;
}

export function EquipmentHistoryKpiStrip({ meta, isLoading = false }: EquipmentHistoryKpiStripProps) {
  const uniqueUnits = meta?.uniqueUnitsCount ?? 0;
  const withRepeats = meta?.unitsWithRepeatsCount ?? 0;
  const totalRepairs = meta?.totalRepairsCount ?? 0;
  const issuedRepairs = meta?.issuedRepairsCount ?? 0;
  const activeRepairs = meta?.activeRepairsCount ?? 0;
  const repeatWarranty = meta?.repeatWarrantyCount ?? 0;
  const repeatPercent =
    totalRepairs > 0 ? Math.round((repeatWarranty / totalRepairs) * 1000) / 10 : 0;
  const totalLtv = meta?.totalLtv ?? 0;
  const totalWorks = meta?.totalWorks ?? 0;
  const totalParts = meta?.totalPartsRetail ?? 0;
  const avgRepairDays = meta?.avgRepairDays ?? null;
  const avgCheck = meta?.avgCheck ?? 0;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-2.5">
      <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 shadow-2xs min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="shrink-0 rounded-[4px] border border-[#4a38f5]/20 bg-[#4a38f5]/10 p-1">
            <Boxes className="h-3.5 w-3.5 text-[#4a38f5]" />
          </div>
          <div className="min-w-0">
            <span className="block truncate text-[12px] font-medium text-[#666666]">
              Уникальных единиц
            </span>
            <span className="block truncate font-mono text-[10px] tabular-nums text-[#888888]">
              с повторами: {isLoading ? "—" : withRepeats}
            </span>
          </div>
        </div>
        <span className="shrink-0 font-mono text-[14px] font-semibold tabular-nums text-[#111111]">
          {isLoading ? "—" : uniqueUnits}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 shadow-2xs min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="shrink-0 rounded-[4px] border border-sky-200 bg-sky-50 p-1">
            <Wrench className="h-3.5 w-3.5 text-sky-700" />
          </div>
          <div className="min-w-0">
            <span className="block truncate text-[12px] font-medium text-[#666666]">
              Всего ремонтов
            </span>
            <span className="block truncate font-mono text-[10px] tabular-nums text-[#888888]">
              выдано {isLoading ? "—" : issuedRepairs} · в работе {isLoading ? "—" : activeRepairs}
            </span>
          </div>
        </div>
        <span className="shrink-0 font-mono text-[14px] font-semibold tabular-nums text-[#111111]">
          {isLoading ? "—" : totalRepairs}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 shadow-2xs min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`shrink-0 rounded-[4px] border p-1 ${
              repeatWarranty > 0
                ? "border-amber-200 bg-amber-50"
                : "border-[#e5e5e5] bg-[#fafafa]"
            }`}
          >
            <RotateCcw
              className={`h-3.5 w-3.5 ${repeatWarranty > 0 ? "text-amber-700" : "text-[#888888]"}`}
            />
          </div>
          <div className="min-w-0">
            <span className="block truncate text-[12px] font-medium text-[#666666]">
              Повторные (гарант.)
            </span>
            <span className="block truncate font-mono text-[10px] tabular-nums text-[#888888]">
              доля: {isLoading ? "—" : `${repeatPercent}%`}
            </span>
          </div>
        </div>
        <span
          className={`shrink-0 font-mono text-[14px] font-semibold tabular-nums ${
            repeatWarranty > 0 ? "text-amber-700" : "text-[#111111]"
          }`}
        >
          {isLoading ? "—" : repeatWarranty}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 shadow-2xs min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="shrink-0 rounded-[4px] border border-emerald-200 bg-emerald-50 p-1">
            <Wallet className="h-3.5 w-3.5 text-emerald-700" />
          </div>
          <div className="min-w-0">
            <span className="block truncate text-[12px] font-medium text-[#666666]">
              Суммарный LTV
            </span>
            <span className="block truncate font-mono text-[10px] tabular-nums text-[#888888]">
              Раб: {isLoading ? "—" : formatHistoryCurrency(totalWorks)} · Запч:{" "}
              {isLoading ? "—" : formatHistoryCurrency(totalParts)}
            </span>
          </div>
        </div>
        <span className="shrink-0 whitespace-nowrap font-mono text-[13px] font-semibold tabular-nums text-emerald-700">
          {isLoading ? "—" : formatHistoryCurrency(totalLtv)}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 shadow-2xs min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="shrink-0 rounded-[4px] border border-[#e5e5e5] bg-[#fafafa] p-1">
            <Clock className="h-3.5 w-3.5 text-[#666666]" />
          </div>
          <div className="min-w-0">
            <span className="block truncate text-[12px] font-medium text-[#666666]">
              Средний срок (TAT)
            </span>
            <span className="block truncate font-mono text-[10px] tabular-nums text-[#888888]">
              ср. чек: {isLoading ? "—" : formatHistoryCurrency(avgCheck)}
            </span>
          </div>
        </div>
        <span className="shrink-0 whitespace-nowrap font-mono text-[13px] font-semibold tabular-nums text-[#111111]">
          {isLoading ? "—" : avgRepairDays != null ? `${avgRepairDays} дн.` : "—"}
        </span>
      </div>
    </div>
  );
}
