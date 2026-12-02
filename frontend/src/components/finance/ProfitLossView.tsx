"use client";

import { memo, useMemo } from "react";
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Package,
  CalendarRange,
  BarChart3,
  Loader2,
  AlertCircle,
  ArrowUpRight,
  ArrowDownRight,
} from "lucide-react";
import {
  useFinanceCategories,
  type PnlDTO,
  type PnlMonthlyItemDTO,
} from "@/lib/api/use-invoices";
import { cn } from "@/lib/utils";

export type PnlViewMode = "monthly" | "period";
export type PnlPeriodPreset =
  | "current_month"
  | "prev_month"
  | "quarter"
  | "half_year"
  | "year"
  | "custom";

interface ProfitLossViewProps {
  pnl?: PnlDTO;
  isLoading?: boolean;
  isError?: boolean;
  mode: PnlViewMode;
  preset: PnlPeriodPreset;
  fromDate: string;
  toDate: string;
  onModeChange: (mode: PnlViewMode) => void;
  onPresetChange: (preset: PnlPeriodPreset) => void;
  onDateRangeChange: (fromDate: string, toDate: string) => void;
  onSelectMonth?: (monthKey: string) => void;
}

function formatCost(amount: number): string {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(amount);
}

const PRESET_OPTIONS: { key: PnlPeriodPreset; label: string }[] = [
  { key: "current_month", label: "Текущий месяц" },
  { key: "prev_month", label: "Прошлый месяц" },
  { key: "quarter", label: "3 месяца" },
  { key: "half_year", label: "6 месяцев" },
  { key: "year", label: "Текущий год" },
  { key: "custom", label: "Свой период" },
];

export const ProfitLossView = memo(function ProfitLossView({
  pnl,
  isLoading = false,
  isError = false,
  mode,
  preset,
  fromDate,
  toDate,
  onModeChange,
  onPresetChange,
  onDateRangeChange,
  onSelectMonth,
}: ProfitLossViewProps) {
  const { data: dbCategories = [] } = useFinanceCategories();

  const totalIncome = pnl?.income ?? 0;
  const totalExpense = pnl?.expenses ?? 0;
  const profit = pnl?.netProfit ?? 0;
  const margin = totalIncome > 0 ? Math.round((profit / totalIncome) * 100) : 0;

  const { incomeList, expenseList } = useMemo(() => {
    const incMap = new Map<string, number>();
    const expMap = new Map<string, number>();

    dbCategories.forEach((c) => {
      if (c.type === "income") incMap.set(c.name, 0);
      else expMap.set(c.name, 0);
    });

    (pnl?.incomeByCategory ?? []).forEach((item) => {
      incMap.set(item.categoryName, (incMap.get(item.categoryName) ?? 0) + item.amount);
    });

    (pnl?.expensesByCategory ?? []).forEach((item) => {
      expMap.set(item.categoryName, (expMap.get(item.categoryName) ?? 0) + item.amount);
    });

    const sortEntries = (m: Map<string, number>) =>
      Array.from(m.entries())
        .map(([categoryName, amount]) => ({ categoryName, amount }))
        .sort((a, b) => b.amount - a.amount);

    return {
      incomeList: sortEntries(incMap),
      expenseList: sortEntries(expMap),
    };
  }, [dbCategories, pnl]);

  const monthlyItems: PnlMonthlyItemDTO[] = pnl?.monthly ?? [];
  const maxMonthlyVal = useMemo(() => {
    const vals = monthlyItems.flatMap((m) => [m.income, m.expenses]);
    return Math.max(...vals, 1);
  }, [monthlyItems]);

  const monthlyTotals = useMemo(() => {
    return monthlyItems.reduce(
      (acc, m) => ({
        income: acc.income + m.income,
        expenses: acc.expenses + m.expenses,
        netProfit: acc.netProfit + m.netProfit,
        transactionsCount: acc.transactionsCount + m.transactionsCount,
      }),
      { income: 0, expenses: 0, netProfit: 0, transactionsCount: 0 },
    );
  }, [monthlyItems]);

  const maxCategoryValue = Math.max(totalIncome, totalExpense, 1);

  return (
    <div className="space-y-5">
      {/* Панель управления периодом и режимом отчёта */}
      <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Переключатель режима: По месяцам / За период */}
          <div className="inline-flex rounded-[6px] border border-[#e5e5e5] bg-[#fbfbfb] p-1">
            <button
              type="button"
              onClick={() => onModeChange("monthly")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                mode === "monthly"
                  ? "bg-[#4a38f5] text-white"
                  : "text-[#666666] hover:text-[#111111]",
              )}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              По месяцам
            </button>
            <button
              type="button"
              onClick={() => onModeChange("period")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                mode === "period"
                  ? "bg-[#4a38f5] text-white"
                  : "text-[#666666] hover:text-[#111111]",
              )}
            >
              <CalendarRange className="h-3.5 w-3.5" />
              За период
            </button>
          </div>

          {/* Выбор произвольного диапазона дат */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#666666]">Период:</span>
            <input
              type="date"
              value={fromDate}
              max={toDate || undefined}
              onChange={(e) => onDateRangeChange(e.target.value, toDate)}
              aria-label="Дата начала периода"
              className="h-8 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs font-mono text-[#111111] outline-none focus:border-[#4a38f5]"
            />
            <span className="text-[#888888]">—</span>
            <input
              type="date"
              value={toDate}
              min={fromDate || undefined}
              onChange={(e) => onDateRangeChange(fromDate, e.target.value)}
              aria-label="Дата окончания периода"
              className="h-8 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs font-mono text-[#111111] outline-none focus:border-[#4a38f5]"
            />
          </div>
        </div>

        {/* Быстрые пресеты */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#f0f0f0]">
          <span className="text-[11px] text-[#888888] mr-1">Быстрый выбор:</span>
          {PRESET_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => onPresetChange(opt.key)}
              className={cn(
                "rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                preset === opt.key
                  ? "bg-[#111111] text-white"
                  : "bg-[#fafafa] text-[#666666] border border-[#e5e5e5] hover:bg-[#f0f0f0]",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {isError && (
        <div className="flex items-center gap-2 rounded-[8px] border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>Не удалось загрузить финансовый отчёт за выбранный период.</span>
        </div>
      )}

      {isLoading && !pnl ? (
        <div className="flex items-center justify-center rounded-[8px] border border-[#e5e5e5] bg-white py-14 text-xs text-[#666666]">
          <Loader2 className="h-4 w-4 animate-spin mr-2 text-[#4a38f5]" />
          Формирование отчёта...
        </div>
      ) : (
        <>
          {/* Summary KPI за выбранный период */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-5 py-4 shadow-2xs">
              <div className="flex items-center gap-2">
                <div className="rounded-lg bg-emerald-50 p-1.5">
                  <TrendingUp className="h-4 w-4 text-emerald-700" />
                </div>
                <span className="text-xs font-medium text-[#666666]">Доходы за период</span>
              </div>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-[#111111]">
                {formatCost(totalIncome)}
              </p>
            </div>

            <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-5 py-4 shadow-2xs">
              <div className="flex items-center gap-2">
                <div className="rounded-lg bg-rose-50 p-1.5">
                  <TrendingDown className="h-4 w-4 text-rose-700" />
                </div>
                <span className="text-xs font-medium text-[#666666]">Расходы за период</span>
              </div>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-[#111111]">
                {formatCost(totalExpense)}
              </p>
            </div>

            <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-5 py-4 shadow-2xs">
              <div className="flex items-center gap-2">
                <div className="rounded-lg bg-[#4a38f5]/10 p-1.5">
                  <DollarSign className="h-4 w-4 text-[#4a38f5]" />
                </div>
                <span className="text-xs font-medium text-[#666666]">Чистая прибыль (ДДС)</span>
              </div>
              <p
                className={cn(
                  "mt-2 text-2xl font-bold font-mono tabular-nums",
                  profit >= 0 ? "text-emerald-700" : "text-rose-700",
                )}
              >
                {formatCost(profit)}
                <span className="text-xs ml-1.5 font-sans font-normal text-[#666666]">
                  рентабельность {margin}%
                </span>
              </p>
            </div>
          </div>

          {/* Вкладка «По месяцам»: динамика и таблица по месяцам */}
          {mode === "monthly" && (
            <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-6 shadow-2xs space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#111111]">
                    Отчёт по месяцам (ДДС)
                  </h3>
                  <p className="text-[11px] text-[#666666]">
                    Сравнение доходов, операционных расходов и прибыли по месяцам. Нажмите на месяц для детального разбора.
                  </p>
                </div>
                <span className="text-xs text-[#666666]">
                  Месяцев с операциями:{" "}
                  <strong className="font-mono text-[#111111]">{monthlyItems.length}</strong>
                </span>
              </div>

              {monthlyItems.length === 0 ? (
                <div className="rounded-[6px] border border-dashed border-[#e5e5e5] bg-[#fafafa] py-10 text-center text-xs text-[#888888]">
                  За выбранный период нет финансовых операций для помесячной разбивки.
                </div>
              ) : (
                <>
                  {/* Визуальная диаграмма по месяцам */}
                  <div className="space-y-3">
                    {monthlyItems.map((m) => (
                      <div key={m.month} className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-[#111111]">{m.label}</span>
                          <div className="flex items-center gap-3 font-mono text-[11px]">
                            <span className="text-emerald-700">+{formatCost(m.income)}</span>
                            <span className="text-rose-700">−{formatCost(m.expenses)}</span>
                            <span
                              className={cn(
                                "font-semibold",
                                m.netProfit >= 0 ? "text-[#111111]" : "text-rose-700",
                              )}
                            >
                              = {formatCost(m.netProfit)}
                            </span>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="h-2 rounded-full bg-[#f0f0f0] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                              style={{
                                width: `${Math.max(m.income > 0 ? 2 : 0, (m.income / maxMonthlyVal) * 100)}%`,
                              }}
                            />
                          </div>
                          <div className="h-2 rounded-full bg-[#f0f0f0] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-rose-500 transition-all duration-300"
                              style={{
                                width: `${Math.max(m.expenses > 0 ? 2 : 0, (m.expenses / maxMonthlyVal) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Таблица по месяцам */}
                  <div className="overflow-x-auto rounded-[6px] border border-[#e5e5e5]">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-[#e5e5e5] bg-[#fafafa] text-[11px] uppercase tracking-wider text-[#666666]">
                          <th className="px-3 py-2.5 text-left font-medium">Месяц</th>
                          <th className="px-3 py-2.5 text-right font-medium">Операций</th>
                          <th className="px-3 py-2.5 text-right font-medium">Доходы</th>
                          <th className="px-3 py-2.5 text-right font-medium">Расходы</th>
                          <th className="px-3 py-2.5 text-right font-medium">Прибыль</th>
                          <th className="px-3 py-2.5 text-right font-medium">Маржа</th>
                          <th className="px-3 py-2.5 text-right font-medium">Динамика</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f0f0f0]">
                        {monthlyItems.map((m, idx) => {
                          const prev = idx > 0 ? monthlyItems[idx - 1] : null;
                          const deltaProfit = prev ? m.netProfit - prev.netProfit : null;
                          const deltaPct =
                            prev && Math.abs(prev.netProfit) > 0
                              ? Math.round(((m.netProfit - prev.netProfit) / Math.abs(prev.netProfit)) * 100)
                              : null;

                          return (
                            <tr
                              key={m.month}
                              onClick={() => onSelectMonth?.(m.month)}
                              className={cn(
                                "transition-colors hover:bg-[#fafafa]",
                                onSelectMonth && "cursor-pointer",
                              )}
                              title="Нажмите, чтобы открыть детальный отчёт за этот месяц"
                            >
                              <td className="px-3 py-2.5 font-medium text-[#4a38f5]">
                                {m.label}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono text-[#666666]">
                                {m.transactionsCount}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono font-medium text-emerald-700">
                                {formatCost(m.income)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono font-medium text-rose-700">
                                {formatCost(m.expenses)}
                              </td>
                              <td
                                className={cn(
                                  "px-3 py-2.5 text-right font-mono font-semibold",
                                  m.netProfit >= 0 ? "text-[#111111]" : "text-rose-700",
                                )}
                              >
                                {formatCost(m.netProfit)}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono text-[#666666]">
                                {m.marginPercent}%
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono">
                                {deltaProfit === null ? (
                                  <span className="text-[#999999]">—</span>
                                ) : (
                                  <span
                                    className={cn(
                                      "inline-flex items-center gap-0.5 text-[11px] font-medium",
                                      deltaProfit >= 0 ? "text-emerald-700" : "text-rose-700",
                                    )}
                                  >
                                    {deltaProfit >= 0 ? (
                                      <ArrowUpRight className="h-3 w-3" />
                                    ) : (
                                      <ArrowDownRight className="h-3 w-3" />
                                    )}
                                    {deltaProfit >= 0 ? "+" : ""}
                                    {formatCost(deltaProfit)}
                                    {deltaPct !== null ? ` (${deltaPct >= 0 ? "+" : ""}${deltaPct}%)` : ""}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-[#e5e5e5] bg-[#fafafa] font-semibold">
                          <td className="px-3 py-2.5 text-[#111111]">Итого за период</td>
                          <td className="px-3 py-2.5 text-right font-mono text-[#666666]">
                            {monthlyTotals.transactionsCount}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-emerald-700">
                            {formatCost(monthlyTotals.income)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-rose-700">
                            {formatCost(monthlyTotals.expenses)}
                          </td>
                          <td
                            className={cn(
                              "px-3 py-2.5 text-right font-mono",
                              monthlyTotals.netProfit >= 0 ? "text-[#111111]" : "text-rose-700",
                            )}
                          >
                            {formatCost(monthlyTotals.netProfit)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-[#666666]">
                            {monthlyTotals.income > 0
                              ? `${Math.round((monthlyTotals.netProfit / monthlyTotals.income) * 1000) / 10}%`
                              : "0%"}
                          </td>
                          <td className="px-3 py-2.5" />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Партионная себестоимость и наценка (FIFO COGS) */}
          {pnl?.cogs && (
            <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-6 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="rounded-lg bg-[#4a38f5]/10 p-1.5">
                    <Package className="h-4 w-4 text-[#4a38f5]" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#111111]">
                      Партионная себестоимость и наценка (FIFO)
                    </h3>
                    <p className="text-[11px] text-[#666666]">
                      Фактическая себестоимость списанных партий за период и текущая оценка остатков склада
                    </p>
                  </div>
                </div>
                <span className="text-xs font-mono text-[#666666]">
                  Списаний по партиям:{" "}
                  <strong className="text-[#111111]">{pnl.cogs.writeOffsCount}</strong>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] px-4 py-3">
                  <span className="text-[11px] text-[#666666]">Выручка (товары и запчасти)</span>
                  <p className="mt-1 text-lg font-bold font-mono text-[#111111]">
                    {formatCost(pnl.cogs.partsRevenue)}
                  </p>
                  {pnl.cogs.worksRevenue > 0 && (
                    <span className="text-[11px] text-[#666666]">
                      + работы {formatCost(pnl.cogs.worksRevenue)}
                    </span>
                  )}
                </div>

                <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] px-4 py-3">
                  <span className="text-[11px] text-[#666666]">Себестоимость списания (FIFO)</span>
                  <p className="mt-1 text-lg font-bold font-mono text-[#111111]">
                    {formatCost(pnl.cogs.partsCogs)}
                  </p>
                  <span className="text-[11px] text-[#666666]">по ценам закупленных партий</span>
                </div>

                <div className="rounded-[8px] border border-emerald-200 bg-emerald-50/70 px-4 py-3">
                  <span className="text-[11px] text-emerald-800">Прибыль по товарам</span>
                  <p
                    className={cn(
                      "mt-1 text-lg font-bold font-mono",
                      pnl.cogs.partsGrossProfit >= 0 ? "text-emerald-700" : "text-rose-700",
                    )}
                  >
                    {formatCost(pnl.cogs.partsGrossProfit)}
                  </p>
                  <span className="text-[11px] font-mono text-emerald-800/80">
                    наценка{" "}
                    {pnl.cogs.partsMarkupPercent >= 0
                      ? `+${pnl.cogs.partsMarkupPercent}%`
                      : `${pnl.cogs.partsMarkupPercent}%`}{" "}
                    · маржа {pnl.cogs.partsMarginPercent}%
                  </span>
                </div>

                <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] px-4 py-3">
                  <span className="text-[11px] text-[#666666]">Оценка склада (по партиям)</span>
                  <p className="mt-1 text-lg font-bold font-mono text-[#111111]">
                    {formatCost(pnl.cogs.stockValuation)}
                  </p>
                  <span className="text-[11px] text-[#666666]">SUM(остаток × цена партии)</span>
                </div>
              </div>

              {(pnl.capitalizedCosts ?? 0) > 0 && (
                <div className="rounded-[8px] border border-[#4a38f5]/20 bg-[#4a38f5]/5 px-4 py-2.5 text-xs text-[#111111] flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Капитализированные доп. расходы приёмки (доставка / курьер) включены в себестоимость складских партий и не дублируются в операционных расходах P&amp;L.
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#4a38f5]">
                    {formatCost(pnl.capitalizedCosts ?? 0)}
                  </span>
                </div>
              )}

              {pnl.cogs.breakdown.length > 0 && (
                <div className="overflow-x-auto rounded-[6px] border border-[#e5e5e5]">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#e5e5e5] bg-[#fafafa] text-[11px] text-[#666666]">
                        <th className="px-3 py-2 text-left font-medium">Позиция</th>
                        <th className="px-3 py-2 text-left font-medium">Партия / Поставщик</th>
                        <th className="px-3 py-2 text-left font-medium">Наряд / Сделка</th>
                        <th className="px-3 py-2 text-right font-medium">Кол-во</th>
                        <th className="px-3 py-2 text-right font-medium">Цена партии</th>
                        <th className="px-3 py-2 text-right font-medium">Себестоимость</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f0f0f0]">
                      {pnl.cogs.breakdown.map((row) => (
                        <tr key={row.movementId} className="hover:bg-[#fafafa]">
                          <td className="px-3 py-2 font-medium text-[#111111]">{row.itemName}</td>
                          <td className="px-3 py-2 text-[#666666]">
                            {row.batchNumber || "Без партии"}
                            {row.supplierName ? ` · ${row.supplierName}` : ""}
                          </td>
                          <td className="px-3 py-2 font-mono text-[#4a38f5]">
                            {row.ticketNumber
                              ? row.ticketNumber
                              : row.dealTitle
                                ? `Сделка: ${row.dealTitle}`
                                : "—"}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-[#111111]">
                            {row.quantity}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-[#666666]">
                            {formatCost(row.unitCost)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-[#111111]">
                            {formatCost(row.totalCost)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Структура доходов и расходов за период */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-6 shadow-2xs">
              <h3 className="text-sm font-semibold text-[#111111] mb-4">
                Структура доходов
              </h3>
              <div className="space-y-2.5">
                {incomeList.length === 0 ? (
                  <p className="text-xs text-[#888888]">Нет статей доходов</p>
                ) : (
                  incomeList.map((item) => {
                    const pct =
                      totalIncome > 0 ? Math.round((item.amount / totalIncome) * 100) : 0;
                    return (
                      <div key={item.categoryName} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#666666] font-medium">
                            {item.categoryName}
                          </span>
                          <span className="text-[#111111] font-medium font-mono">
                            {formatCost(item.amount)}{" "}
                            <span className="text-[#888888] font-normal font-sans">
                              ({pct}%)
                            </span>
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-[#f0f0f0] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-600 transition-all duration-500"
                            style={{
                              width: `${Math.max(
                                item.amount > 0 ? 1 : 0,
                                (item.amount / maxCategoryValue) * 100,
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-6 shadow-2xs">
              <h3 className="text-sm font-semibold text-[#111111] mb-4">
                Структура расходов
              </h3>
              <div className="space-y-2.5">
                {expenseList.length === 0 ? (
                  <p className="text-xs text-[#888888]">Нет статей расходов</p>
                ) : (
                  expenseList.map((item) => {
                    const pct =
                      totalExpense > 0 ? Math.round((item.amount / totalExpense) * 100) : 0;
                    return (
                      <div key={item.categoryName} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#666666] font-medium">
                            {item.categoryName}
                          </span>
                          <span className="text-[#111111] font-medium font-mono">
                            {formatCost(item.amount)}{" "}
                            <span className="text-[#888888] font-normal font-sans">
                              ({pct}%)
                            </span>
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-[#f0f0f0] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-rose-600 transition-all duration-500"
                            style={{
                              width: `${Math.max(
                                item.amount > 0 ? 1 : 0,
                                (item.amount / maxCategoryValue) * 100,
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
});
