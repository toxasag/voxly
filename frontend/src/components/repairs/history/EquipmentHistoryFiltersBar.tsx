"use client";

import { Search, RotateCcw, X, Layers, List } from "lucide-react";
import type {
  RepairMasterDTO,
  RepairPaymentStatus,
  ServiceDictionariesDTO,
} from "@/lib/api/use-repairs";
import { cn } from "@/lib/utils";

export type EquipmentHistoryViewMode = "units" | "log";
export type EquipmentPeriodPreset = "30d" | "90d" | "365d" | "all" | "custom";

export interface EquipmentHistoryFiltersState {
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
  onlyRepeat: boolean;
  onlyWarranty: boolean;
  onlyDebt: boolean;
}

interface EquipmentHistoryFiltersBarProps {
  filters: EquipmentHistoryFiltersState;
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  onViewChange: (view: EquipmentHistoryViewMode) => void;
  onPeriodChange: (period: EquipmentPeriodPreset) => void;
  onDateRangeChange: (dateFrom: string, dateTo: string) => void;
  onStatusChange: (status: string) => void;
  onPaymentStatusChange: (paymentStatus: RepairPaymentStatus | "all") => void;
  onEquipmentTypeChange: (type: string) => void;
  onEquipmentBrandChange: (brand: string) => void;
  onMasterChange: (masterId: string) => void;
  onSerialModeChange: (mode: "all" | "with_serial" | "without_serial") => void;
  onToggleChip: (chip: "onlyRepeat" | "onlyWarranty" | "onlyDebt") => void;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  dictionaries?: ServiceDictionariesDTO;
  masters?: RepairMasterDTO[];
  totalCount: number;
}

const PERIOD_OPTIONS: { value: EquipmentPeriodPreset; label: string }[] = [
  { value: "all", label: "Всё время" },
  { value: "30d", label: "30 дн." },
  { value: "90d", label: "Квартал" },
  { value: "365d", label: "Год" },
  { value: "custom", label: "Период" },
];

export function EquipmentHistoryFiltersBar({
  filters,
  searchInput,
  onSearchInputChange,
  onViewChange,
  onPeriodChange,
  onDateRangeChange,
  onStatusChange,
  onPaymentStatusChange,
  onEquipmentTypeChange,
  onEquipmentBrandChange,
  onMasterChange,
  onSerialModeChange,
  onToggleChip,
  hasActiveFilters,
  onResetFilters,
  dictionaries,
  masters = [],
  totalCount,
}: EquipmentHistoryFiltersBarProps) {
  const types = dictionaries?.types ?? [];
  const brands = dictionaries?.brands ?? [];

  return (
    <div className="space-y-2.5 rounded-[8px] border border-[#e5e5e5] bg-white p-3 shadow-2xs">
      {/* Верхняя строка: Переключатель вида + Поиск + Период + Счётчик */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="tablist"
          aria-label="Режим отображения истории оборудования"
          className="inline-flex rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={filters.view === "units"}
            onClick={() => onViewChange("units")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
              filters.view === "units"
                ? "bg-white text-[#111111] shadow-2xs border border-[#e5e5e5]"
                : "text-[#666666] hover:text-[#111111]",
            )}
          >
            <Layers className="h-3.5 w-3.5 text-[#4a38f5]" />
            По оборудованию
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filters.view === "log"}
            onClick={() => onViewChange("log")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
              filters.view === "log"
                ? "bg-white text-[#111111] shadow-2xs border border-[#e5e5e5]"
                : "text-[#666666] hover:text-[#111111]",
            )}
          >
            <List className="h-3.5 w-3.5 text-[#4a38f5]" />
            Журнал ремонтов
          </button>
        </div>

        <div className="relative flex-1 min-w-[240px] max-w-[420px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#888888]" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => onSearchInputChange(e.target.value)}
            placeholder="Поиск по S/N, модели, клиенту, наряду, работе, запчасти..."
            className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white pl-8 pr-7 text-xs text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
          />
          {searchInput !== "" && (
            <button
              type="button"
              aria-label="Очистить поиск"
              onClick={() => onSearchInputChange("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#888888] hover:text-[#111111] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {PERIOD_OPTIONS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => onPeriodChange(p.value)}
              className={cn(
                "h-7 rounded-[8px] border px-2.5 text-xs font-medium transition-colors cursor-pointer",
                filters.period === p.value
                  ? "border-[#4a38f5] bg-[#4a38f5]/10 text-[#4a38f5]"
                  : "border-[#e5e5e5] bg-white text-[#666666] hover:border-[#cccccc] hover:text-[#111111]",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>

        {filters.period === "custom" && (
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              aria-label="Дата с"
              value={filters.dateFrom}
              onChange={(e) => onDateRangeChange(e.target.value, filters.dateTo)}
              className="h-7 rounded-[8px] border border-[#e5e5e5] bg-white px-2 font-mono text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
            />
            <span className="text-xs text-[#888888]">—</span>
            <input
              type="date"
              aria-label="Дата по"
              value={filters.dateTo}
              onChange={(e) => onDateRangeChange(filters.dateFrom, e.target.value)}
              className="h-7 rounded-[8px] border border-[#e5e5e5] bg-white px-2 font-mono text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
            />
          </div>
        )}

        <span className="ml-auto font-mono text-xs tabular-nums text-[#888888]">
          {filters.view === "units" ? `${totalCount} ед.` : `${totalCount} нарядов`}
        </span>
      </div>

      {/* Нижняя строка: селекты фильтров + быстрые чипы */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#f0f0f0]">
        <select
          aria-label="Фильтр по статусу наряда"
          value={filters.status}
          onChange={(e) => onStatusChange(e.target.value)}
          className="h-7 rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none cursor-pointer"
        >
          <option value="all">Статус: Все</option>
          <option value="active">В работе</option>
          <option value="completed">Готов и Выдан</option>
          <option value="issued">Только Выдан</option>
          <option value="ready">Готов</option>
          <option value="waiting_parts">Заказ запчастей</option>
          <option value="intake">Принят</option>
          <option value="rejected">Отменён (отказ)</option>
        </select>

        <select
          aria-label="Фильтр по статусу оплаты"
          value={filters.paymentStatus}
          onChange={(e) => onPaymentStatusChange(e.target.value as RepairPaymentStatus | "all")}
          className="h-7 rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none cursor-pointer"
        >
          <option value="all">Оплата: Все</option>
          <option value="paid">Оплачен</option>
          <option value="partial">Частично оплачен</option>
          <option value="invoiced">Счёт выставлен</option>
          <option value="unpaid">Не оплачен</option>
        </select>

        <select
          aria-label="Фильтр по типу оборудования"
          value={filters.equipmentType}
          onChange={(e) => onEquipmentTypeChange(e.target.value)}
          className="h-7 max-w-[170px] rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none cursor-pointer"
        >
          <option value="">Тип: Все</option>
          {types.map((t) => (
            <option key={t.id} value={t.name}>
              {t.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Фильтр по бренду"
          value={filters.equipmentBrand}
          onChange={(e) => onEquipmentBrandChange(e.target.value)}
          className="h-7 max-w-[160px] rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none cursor-pointer"
        >
          <option value="">Бренд: Все</option>
          {brands.map((b) => (
            <option key={b.id} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Фильтр по мастеру"
          value={filters.masterId}
          onChange={(e) => onMasterChange(e.target.value)}
          className="h-7 max-w-[170px] rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none cursor-pointer"
        >
          <option value="">Мастер: Все</option>
          {masters.map((m) => (
            <option key={m.id} value={m.id}>
              {m.fullName}
            </option>
          ))}
        </select>

        <div className="h-4 w-px bg-[#e5e5e5] mx-0.5 hidden md:block" />

        <button
          type="button"
          onClick={() => onToggleChip("onlyRepeat")}
          className={cn(
            "h-7 rounded-[8px] border px-2.5 text-xs font-medium transition-colors cursor-pointer",
            filters.onlyRepeat
              ? "border-[#4a38f5] bg-[#4a38f5]/10 text-[#4a38f5]"
              : "border-[#e5e5e5] bg-white text-[#666666] hover:border-[#cccccc] hover:text-[#111111]",
          )}
        >
          Повторные (≥2)
        </button>

        <button
          type="button"
          onClick={() => onToggleChip("onlyWarranty")}
          className={cn(
            "h-7 rounded-[8px] border px-2.5 text-xs font-medium transition-colors cursor-pointer",
            filters.onlyWarranty
              ? "border-amber-500 bg-amber-50 text-amber-800"
              : "border-[#e5e5e5] bg-white text-[#666666] hover:border-[#cccccc] hover:text-[#111111]",
          )}
        >
          Гарантия / возврат
        </button>

        <button
          type="button"
          onClick={() => onToggleChip("onlyDebt")}
          className={cn(
            "h-7 rounded-[8px] border px-2.5 text-xs font-medium transition-colors cursor-pointer",
            filters.onlyDebt
              ? "border-rose-300 bg-rose-50 text-rose-700"
              : "border-[#e5e5e5] bg-white text-[#666666] hover:border-[#cccccc] hover:text-[#111111]",
          )}
        >
          С долгом
        </button>

        <button
          type="button"
          onClick={() =>
            onSerialModeChange(filters.serialMode === "without_serial" ? "all" : "without_serial")
          }
          className={cn(
            "h-7 rounded-[8px] border px-2.5 text-xs font-medium transition-colors cursor-pointer",
            filters.serialMode === "without_serial"
              ? "border-[#4a38f5] bg-[#4a38f5]/10 text-[#4a38f5]"
              : "border-[#e5e5e5] bg-white text-[#666666] hover:border-[#cccccc] hover:text-[#111111]",
          )}
        >
          Без S/N
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex items-center gap-1 h-7 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-xs font-medium text-[#666666] hover:border-[#cccccc] hover:bg-[#f5f5f5] hover:text-[#111111] transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            Сбросить
          </button>
        )}
      </div>
    </div>
  );
}
