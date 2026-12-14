"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Minus, Plus } from "lucide-react";
import {
  COMPETITOR_STACK_ITEMS,
  EXTRA_SEAT_PRICE,
  INCLUDED_SEATS,
  LANDING_PRICING_MODULES,
  PRICING_PRESETS,
  TRIAL_DAYS,
  calculateLandingMonthlyPrice,
  formatRub,
  type LandingModuleSlug,
} from "@/config/landing-pricing";
import { trackLandingGoal } from "@/lib/landing-analytics";

interface PricingCalculatorProps {
  initialModules?: Record<LandingModuleSlug, number>;
  onApplyToLeadForm?: (selectedSlugs: LandingModuleSlug[], priceRub: number, usersCount: number) => void;
}

const DEFAULT_QUANTITIES: Record<LandingModuleSlug, number> = PRICING_PRESETS[0].quantities;

export function PricingCalculator({
  initialModules = DEFAULT_QUANTITIES,
  onApplyToLeadForm,
}: PricingCalculatorProps) {
  const [quantities, setQuantities] = useState<Record<LandingModuleSlug, number>>(initialModules);
  const [usersCount, setUsersCount] = useState<number>(6);
  const [selectedStackIds, setSelectedStackIds] = useState<string[]>(
    COMPETITOR_STACK_ITEMS.map((item) => item.id),
  );

  const voxlyMonthly = useMemo(
    () => calculateLandingMonthlyPrice(quantities, usersCount),
    [quantities, usersCount],
  );

  const competitorMonthly = useMemo(() => {
    return COMPETITOR_STACK_ITEMS.reduce(
      (sum, item) => (selectedStackIds.includes(item.id) ? sum + item.monthlyRub : sum),
      0,
    );
  }, [selectedStackIds]);

  const yearlySavings = Math.max(0, (competitorMonthly - voxlyMonthly) * 12);

  const selectedSlugs = useMemo(
    () =>
      (Object.entries(quantities) as [LandingModuleSlug, number][])
        .filter(([, qty]) => qty > 0)
        .map(([slug]) => slug),
    [quantities],
  );

  const setModuleQty = (slug: LandingModuleSlug, nextQty: number) => {
    setQuantities((prev) => ({ ...prev, [slug]: nextQty }));
    trackLandingGoal("calc_module_toggle", { module: slug, quantity: nextQty });
  };

  const applyPreset = (presetId: string) => {
    const found = PRICING_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setQuantities(found.quantities);
    setUsersCount(found.usersCount);
    trackLandingGoal("calc_preset_click", { preset: presetId });
  };

  const toggleCompetitorItem = (id: string) => {
    setSelectedStackIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const registerHref = `/register?modules=${encodeURIComponent(selectedSlugs.join(","))}&users=${usersCount}`;

  return (
    <section id="calculator" className="border-b border-[#e5e5e5] bg-white px-4 py-16 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
              Модульный тариф без переплаты за лишнее
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">
              Включайте только те модули и каналы, которыми пользуетесь. Первые{" "}
              <span className="font-mono font-semibold text-[#111111]">{TRIAL_DAYS} дней</span> —
              полный доступ бесплатно.
            </p>
          </div>

          <div className="flex flex-wrap gap-2 lg:shrink-0">
            {PRICING_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset.id)}
                className="min-h-[38px] whitespace-nowrap rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] px-3 py-1.5 text-xs font-medium text-[#111111] transition-colors duration-150 hover:border-[#4a38f5] hover:text-[#4a38f5]"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-[16px] border border-[#e5e5e5] bg-white p-5 sm:p-6 lg:col-span-7">
            <div className="flex flex-col justify-between gap-3 border-b border-[#e5e5e5] pb-4 sm:flex-row sm:items-center">
              <div>
                <div className="text-sm font-semibold text-[#111111]">
                  Количество сотрудников в CRM
                </div>
                <div className="text-xs text-[#666666]">
                  До {INCLUDED_SEATS} человек включены в 600 ₽/мес, далее +{EXTRA_SEAT_PRICE} ₽ за сотрудника
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Уменьшить количество сотрудников"
                  onClick={() => setUsersCount((c) => Math.max(1, c - 1))}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] text-[#111111] hover:bg-[#f0f0f0]"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="w-14 text-center font-mono text-base font-semibold tabular-nums text-[#111111]">
                  {usersCount}
                </span>
                <button
                  type="button"
                  aria-label="Увеличить количество сотрудников"
                  onClick={() => setUsersCount((c) => Math.min(100, c + 1))}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] text-[#111111] hover:bg-[#f0f0f0]"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-2.5">
              {LANDING_PRICING_MODULES.map((mod) => {
                const qty = quantities[mod.slug] ?? 0;
                const enabled = qty > 0;
                const itemCost =
                  mod.slug === "core_crm"
                    ? mod.basePrice + Math.max(0, usersCount - INCLUDED_SEATS) * EXTRA_SEAT_PRICE
                    : mod.billingKind === "flat"
                      ? enabled
                        ? mod.basePrice
                        : 0
                      : qty * mod.unitPrice;

                return (
                  <div
                    key={mod.slug}
                    className={`flex flex-col justify-between gap-3 rounded-[10px] border p-3.5 transition-colors duration-150 sm:flex-row sm:items-center ${
                      enabled ? "border-[#4a38f5]/40 bg-[#f4f3ff]/40" : "border-[#e5e5e5] bg-white"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#111111]">{mod.name}</span>
                        {mod.required && (
                          <span className="rounded-full bg-[#e5e5e5] px-2 py-0.5 text-[11px] font-medium text-[#111111]">
                            Основа
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-[#666666]">{mod.shortNote}</p>
                    </div>

                    <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                      <span className="font-mono text-sm font-semibold tabular-nums text-[#111111]">
                        {mod.billingKind === "per_unit" && qty === 0
                          ? `+${formatRub(mod.unitPrice)}/${mod.unitLabel}`
                          : mod.billingKind === "flat" && !enabled
                            ? `+${formatRub(mod.basePrice)}`
                            : formatRub(itemCost)}
                      </span>

                      {mod.required ? (
                        <span className="inline-flex h-9 items-center gap-1 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-medium text-[#15803d]">
                          <Check className="h-3.5 w-3.5" />
                          Включено
                        </span>
                      ) : mod.maxQuantity === 1 ? (
                        <button
                          type="button"
                          onClick={() => setModuleQty(mod.slug, enabled ? 0 : 1)}
                          aria-pressed={enabled}
                          className={`min-h-[38px] rounded-[8px] px-3.5 text-xs font-semibold transition-colors duration-150 ${
                            enabled
                              ? "bg-[#4a38f5] text-white hover:bg-[#3d2ee0]"
                              : "border border-[#e5e5e5] bg-white text-[#111111] hover:border-[#cccccc]"
                          }`}
                        >
                          {enabled ? "Выбрано" : "Добавить"}
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Уменьшить количество для ${mod.name}`}
                            onClick={() => setModuleQty(mod.slug, Math.max(0, qty - 1))}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[#e5e5e5] bg-white text-[#111111] hover:bg-[#f5f5f5]"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-6 text-center font-mono text-sm font-semibold tabular-nums text-[#111111]">
                            {qty}
                          </span>
                          <button
                            type="button"
                            aria-label={`Увеличить количество для ${mod.name}`}
                            onClick={() => setModuleQty(mod.slug, Math.min(mod.maxQuantity, qty + 1))}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-[#e5e5e5] bg-white text-[#111111] hover:bg-[#f5f5f5]"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-[16px] border border-[#e5e5e5] bg-[#fbfbfb] p-5 sm:p-6 lg:col-span-5">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-[#666666]">
                Сравните с тем, сколько стоит склейка сейчас
              </div>

              <div className="mt-3 space-y-2">
                {COMPETITOR_STACK_ITEMS.map((item) => {
                  const checked = selectedStackIds.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className="flex cursor-pointer items-start justify-between gap-3 rounded-[10px] border border-[#e5e5e5] bg-white px-3.5 py-2.5"
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCompetitorItem(item.id)}
                          className="mt-1 h-4 w-4 accent-[#4a38f5]"
                        />
                        <div>
                          <div className="text-[13px] font-medium text-[#111111]">{item.label}</div>
                          <div className="text-[11px] text-[#888888]">{item.example}</div>
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-[#666666]">
                        ~{formatRub(item.monthlyRub)}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="mt-5 rounded-[12px] border border-[#e5e5e5] bg-white p-4">
                <div className="flex items-center justify-between text-xs text-[#666666]">
                  <span>Отдельные сервисы (оценка рынка)</span>
                  <span className="font-mono text-sm line-through tabular-nums">
                    {formatRub(competitorMonthly)}/мес
                  </span>
                </div>

                <div className="mt-3 flex items-baseline justify-between border-t border-[#e5e5e5] pt-3">
                  <div>
                    <div className="text-sm font-semibold text-[#111111]">Ваш набор GETVOXLY</div>
                    <div className="text-xs text-[#666666]">
                      {selectedSlugs.length} модул. · {usersCount} сотр. · 14 дней бесплатно
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-3xl font-bold tabular-nums text-[#4a38f5]">
                      {formatRub(voxlyMonthly)}
                    </span>
                    <span className="text-xs text-[#666666]"> / мес</span>
                  </div>
                </div>

                {yearlySavings > 0 && (
                  <div className="mt-3 rounded-[8px] bg-[#f0fdf4] px-3 py-2 text-xs font-medium text-[#15803d]">
                    Экономия до{" "}
                    <span className="font-mono font-bold tabular-nums">{formatRub(yearlySavings)}</span>{" "}
                    в год плюс отсутствие поломок между интеграциями.
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 space-y-2.5">
              <Link
                href={registerHref}
                onClick={() =>
                  trackLandingGoal("cta_register_click", {
                    source: "calculator",
                    price: voxlyMonthly,
                  })
                }
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#4a38f5] px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#3d2ee0]"
              >
                Запустить 14 дней с этим набором
                <ArrowRight className="h-4 w-4" />
              </Link>

              <a
                href="#lead-form"
                onClick={() => onApplyToLeadForm?.(selectedSlugs, voxlyMonthly, usersCount)}
                className="flex min-h-[44px] w-full items-center justify-center rounded-[8px] border border-[#e5e5e5] bg-white px-4 py-2.5 text-sm font-medium text-[#111111] transition-colors duration-150 hover:border-[#cccccc] hover:bg-[#f5f5f5]"
              >
                Заказать перенос базы под этот тариф
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
