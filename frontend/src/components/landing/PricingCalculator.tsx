"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Check, Clock, Code2, ShieldCheck } from "lucide-react";
import {
  ENGAGEMENT_PACKAGES,
  INHOUSE_ALTERNATIVE_ITEMS,
  SCOPE_CONTOURS,
  TEAM_SIZE_OPTIONS,
  estimateSetupFromRub,
  formatRub,
  recommendEngagementPackage,
  type EngagementTierSlug,
  type ScopeContourSlug,
  type TeamSizeSlug,
} from "@/config/landing-pricing";
import { trackLandingGoal } from "@/lib/landing-analytics";

interface PricingCalculatorProps {
  initialTier?: EngagementTierSlug;
  initialContours?: readonly ScopeContourSlug[];
  onApplyToLeadForm?: (selection: {
    tier: EngagementTierSlug;
    contours: ScopeContourSlug[];
    teamSize: TeamSizeSlug;
    setupFromRub: number;
    monthlyRub: number;
  }) => void;
}

const DEFAULT_CONTOURS: readonly ScopeContourSlug[] = ["core_crm", "messengers", "ai_bots"];

export function PricingCalculator({
  initialTier,
  initialContours = DEFAULT_CONTOURS,
  onApplyToLeadForm,
}: PricingCalculatorProps) {
  const [selectedContours, setSelectedContours] = useState<ScopeContourSlug[]>([...initialContours]);
  const [teamSize, setTeamSize] = useState<TeamSizeSlug>("15_to_40");
  const [selectedTierOverride, setSelectedTierOverride] = useState<EngagementTierSlug | null>(
    initialTier ?? null,
  );

  const recommendedPackage = useMemo(
    () => recommendEngagementPackage(selectedContours, teamSize),
    [selectedContours, teamSize],
  );

  const activePackage = useMemo(() => {
    if (!selectedTierOverride) return recommendedPackage;
    return ENGAGEMENT_PACKAGES.find((item) => item.slug === selectedTierOverride) ?? recommendedPackage;
  }, [selectedTierOverride, recommendedPackage]);

  const estimatedSetupFrom = useMemo(
    () => estimateSetupFromRub(activePackage.slug, selectedContours),
    [activePackage.slug, selectedContours],
  );

  const inhouseMonthlyTotal = useMemo(
    () => INHOUSE_ALTERNATIVE_ITEMS.reduce((sum, item) => sum + item.monthlyRub, 0),
    [],
  );

  const annualEconomy = Math.max(0, (inhouseMonthlyTotal - activePackage.monthlyRub) * 12);

  const toggleContour = (slug: ScopeContourSlug) => {
    setSelectedTierOverride(null);
    setSelectedContours((prev) => {
      if (prev.includes(slug)) {
        if (prev.length === 1) return prev;
        return prev.filter((item) => item !== slug);
      }
      return [...prev, slug];
    });
    trackLandingGoal("calc_contour_toggle", { contour: slug });
  };

  const selectPackageCard = (tier: EngagementTierSlug) => {
    const pkg = ENGAGEMENT_PACKAGES.find((item) => item.slug === tier) ?? activePackage;
    const setupFrom = estimateSetupFromRub(pkg.slug, selectedContours);
    setSelectedTierOverride(tier);
    trackLandingGoal("cta_package_select", { tier, monthly_rub: pkg.monthlyRub });
    onApplyToLeadForm?.({
      tier: pkg.slug,
      contours: selectedContours,
      teamSize,
      setupFromRub: setupFrom,
      monthlyRub: pkg.monthlyRub,
    });
    const el = document.getElementById("lead-form");
    if (el) {
      el.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <section id="packages" className="border-b border-[#e5e5e5] bg-white px-4 py-16 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="max-w-3xl">
          <h2 className="text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
            Форматы внедрения и ежемесячного сопровождения
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">
            Вы получаете готовую систему под свои процессы и постоянную техническую команду. Работаем с компаниями, которым нужна надёжная инфраструктура без поюзерных доплат за каждого нового сотрудника.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-3">
          {ENGAGEMENT_PACKAGES.map((pkg) => {
            const isSelected = activePackage.slug === pkg.slug;
            return (
              <div
                key={pkg.slug}
                className={`flex flex-col justify-between rounded-[16px] border p-6 transition-colors duration-150 ${
                  pkg.recommended
                    ? "border-[#4a38f5] bg-[#fbfbfb]"
                    : isSelected
                      ? "border-[#111111] bg-white"
                      : "border-[#e5e5e5] bg-white"
                }`}
              >
                <div>
                  <div className="mb-2 flex min-h-[24px] items-center">
                    {pkg.badge ? (
                      <span className="rounded-full bg-[#4a38f5] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        {pkg.badge}
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium uppercase tracking-wide text-[#888888]">
                        Формат работы
                      </span>
                    )}
                  </div>

                  <div className="lg:min-h-[104px]">
                    <h3 className="text-lg font-bold leading-snug text-[#111111]">{pkg.name}</h3>
                    <p className="mt-2 text-[13px] leading-relaxed text-[#666666]">{pkg.tagline}</p>
                  </div>

                  <div className="mt-5 rounded-[12px] border border-[#e5e5e5] bg-white p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#888888]">
                      Сопровождение и поддержка
                    </div>
                    <div className="mt-1 flex items-baseline gap-1.5">
                      <span className="text-2xl font-bold tracking-tight tabular-nums text-[#4a38f5] sm:text-3xl">
                        {pkg.monthlyIsFrom ? "от " : ""}
                        {formatRub(pkg.monthlyRub)}
                      </span>
                      <span className="text-xs text-[#666666]">/ мес</span>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-2 border-t border-[#e5e5e5] pt-3 text-xs sm:grid-cols-2">
                      <div>
                        <div className="text-[#888888]">Разовый запуск</div>
                        <div className="mt-0.5 font-semibold tabular-nums text-[#111111]">
                          от {formatRub(pkg.setupFromRub)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#888888]">Срок запуска</div>
                        <div className="mt-0.5 font-semibold tabular-nums text-[#111111]">
                          {pkg.launchTimeline}
                        </div>
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#e5e5e5] pt-2.5 text-xs">
                      <span className="text-[#666666]">Доработки в месяц:</span>
                      <span className="font-semibold tabular-nums text-[#111111]">
                        {pkg.includedDevHours}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 inline-flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-xs font-medium text-[#111111]">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#15803d]" />
                    <span>{pkg.usersLimitNote}</span>
                  </div>

                  <ul className="mt-5 space-y-2.5">
                    {pkg.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5 text-[13px] text-[#111111]">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#15803d]" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => selectPackageCard(pkg.slug)}
                  className={`mt-6 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] px-4 py-2.5 text-sm font-semibold transition-colors duration-150 ${
                    pkg.recommended
                      ? "bg-[#4a38f5] text-white hover:bg-[#3d2ee0]"
                      : "border border-[#e5e5e5] bg-white text-[#111111] hover:border-[#4a38f5] hover:text-[#4a38f5]"
                  }`}
                >
                  Выбрать формат
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 rounded-[16px] border border-[#e5e5e5] bg-[#fbfbfb] p-5 sm:p-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-[#111111]">
                  Предварительная оценка вашего проекта
                </h3>
                <p className="mt-1 text-xs text-[#666666]">
                  Отметьте контуры, которые нужно запустить, и размер команды — подберём формат и оценим бюджет.
                </p>
              </div>
            </div>

            <div className="mt-4">
              <div className="text-xs font-semibold text-[#111111]">Размер вашей команды</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {TEAM_SIZE_OPTIONS.map((opt) => {
                  const active = teamSize === opt.slug;
                  return (
                    <button
                      key={opt.slug}
                      type="button"
                      onClick={() => {
                        setTeamSize(opt.slug);
                        setSelectedTierOverride(null);
                      }}
                      className={`min-h-[40px] rounded-[8px] px-3.5 py-2 text-xs font-medium transition-colors duration-150 ${
                        active
                          ? "border border-[#4a38f5] bg-[#4a38f5] text-white"
                          : "border border-[#e5e5e5] bg-white text-[#111111] hover:border-[#cccccc]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-5">
              <div className="text-xs font-semibold text-[#111111]">
                Какие задачи закладываем в проект
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {SCOPE_CONTOURS.map((item) => {
                  const active = selectedContours.includes(item.slug);
                  return (
                    <button
                      key={item.slug}
                      type="button"
                      onClick={() => toggleContour(item.slug)}
                      className={`flex items-start gap-2.5 rounded-[10px] border px-3.5 py-3 text-left transition-colors duration-150 ${
                        active
                          ? "border-[#4a38f5] bg-white"
                          : "border-[#e5e5e5] bg-white/60 hover:border-[#cccccc]"
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${
                          active
                            ? "border-[#4a38f5] bg-[#4a38f5] text-white"
                            : "border-[#cccccc] bg-white"
                        }`}
                      >
                        {active && <Check className="h-3 w-3" />}
                      </span>
                      <div>
                        <div className="text-[13px] font-semibold text-[#111111]">{item.label}</div>
                        <div className="mt-0.5 text-[11px] leading-snug text-[#666666]">
                          {item.note}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-[12px] border border-[#e5e5e5] bg-white p-5 lg:col-span-5">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-[#888888]">
                Альтернатива на рынке (в месяц)
              </div>
              <div className="mt-2.5 space-y-2">
                {INHOUSE_ALTERNATIVE_ITEMS.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-2 border-b border-[#e5e5e5] pb-2 text-xs last:border-b-0"
                  >
                    <div>
                      <div className="font-medium text-[#111111]">{item.label}</div>
                      <div className="text-[11px] text-[#888888]">{item.example}</div>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-[#666666]">
                      ~{formatRub(item.monthlyRub)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="mt-4 rounded-[10px] border border-[#4a38f5]/30 bg-[#fbfbfb] p-4">
                <div className="flex items-center justify-between text-xs text-[#666666]">
                  <span>Рекомендуемый формат</span>
                  <span className="font-semibold text-[#111111]">{activePackage.name}</span>
                </div>

                <div className="mt-3 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-[#666666]">Сопровождение</span>
                  <span className="text-2xl font-bold tracking-tight tabular-nums text-[#4a38f5]">
                    {activePackage.monthlyIsFrom ? "от " : ""}
                    {formatRub(activePackage.monthlyRub)}/мес
                  </span>
                </div>

                <div className="mt-2 flex items-center justify-between text-xs">
                  <span className="text-[#666666]">Разовый запуск проекта</span>
                  <span className="font-semibold tabular-nums text-[#111111]">
                    от {formatRub(estimatedSetupFrom)}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#666666]">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    Срок внедрения: {activePackage.launchTimeline}
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium tabular-nums text-[#111111]">
                    <Code2 className="h-3.5 w-3.5 text-[#4a38f5]" />
                    {activePackage.includedDevHours}
                  </span>
                </div>

                <div className="mt-3 rounded-[8px] bg-[#f0fdf4] px-3 py-2 text-xs font-medium text-[#15803d]">
                  Дешевле найма штатного разработчика и зоопарка сервисов до{" "}
                  <span className="font-bold tabular-nums">{formatRub(annualEconomy)}</span>{" "}
                  в год.
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => selectPackageCard(activePackage.slug)}
              className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#4a38f5] px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#3d2ee0]"
            >
              Перенести расчёт в заявку на аудит
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
