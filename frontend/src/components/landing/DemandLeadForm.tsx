"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, Check, Loader2, MessageCircle, Send } from "lucide-react";
import {
  DEMAND_FOCUS_OPTIONS,
  LEAD_PACKAGE_OPTIONS,
  landingLeadSchema,
  type LandingLeadFormValues,
  type LeadPackageChoice,
} from "@/schemas/landing-lead.schema";
import { LANDING_CONTACTS } from "@/config/landing-contacts";
import {
  TEAM_SIZE_OPTIONS,
  estimateSetupFromRub,
  formatRub,
  getEngagementPackage,
  type EngagementTierSlug,
  type ScopeContourSlug,
  type TeamSizeSlug,
} from "@/config/landing-pricing";
import { captureAttribution, submitLandingLead, trackLandingGoal } from "@/lib/landing-analytics";

interface DemandLeadFormProps {
  landingVariant: string;
  initialFocus?: readonly string[];
  selectedTier?: EngagementTierSlug;
  selectedContours?: readonly ScopeContourSlug[];
  teamSize?: TeamSizeSlug;
  setupFromRub?: number | null;
  monthlyRub?: number | null;
  title?: string;
  subtitle?: string;
}

export function DemandLeadForm({
  landingVariant,
  initialFocus = [],
  selectedTier = "growth",
  selectedContours = ["core_crm", "messengers", "ai_bots"],
  teamSize = "15_to_40",
  setupFromRub = null,
  monthlyRub = null,
  title = "Запишитесь на аудит процессов и расчёт внедрения",
  subtitle = "Разберём ваши воронки, мессенджеры и учёт, покажем живую систему под вашу нишу и подготовим точную смету запуска и план сопровождения.",
}: DemandLeadFormProps) {
  const router = useRouter();
  const [submitError, setSubmitError] = useState<string | null>(null);

  const form = useForm<LandingLeadFormValues>({
    resolver: zodResolver(landingLeadSchema),
    defaultValues: {
      name: "",
      contact: "",
      siteUrl: "",
      teamSize,
      packageTier: selectedTier,
      comment: "",
      selectedFocus: [...initialFocus],
      consentPd: false,
      consentMarketing: false,
      companyFax: "",
    },
  });

  useEffect(() => {
    captureAttribution(landingVariant);
  }, [landingVariant]);

  useEffect(() => {
    form.setValue("packageTier", selectedTier);
  }, [form, selectedTier]);

  useEffect(() => {
    form.setValue("teamSize", teamSize);
  }, [form, teamSize]);

  const currentFocus = form.watch("selectedFocus");
  const currentTeamSize = form.watch("teamSize");
  const currentPackageTier = form.watch("packageTier");

  const activePackageTitle =
    currentPackageTier === "need_audit"
      ? "Индивидуальная оценка после аудита"
      : getEngagementPackage(currentPackageTier).name;

  const computedMonthly =
    currentPackageTier === "need_audit"
      ? monthlyRub
      : getEngagementPackage(currentPackageTier).monthlyRub;

  const computedSetupFrom =
    currentPackageTier === "need_audit"
      ? setupFromRub
      : estimateSetupFromRub(currentPackageTier, selectedContours);

  const toggleFocus = (label: string) => {
    const next = currentFocus.includes(label)
      ? currentFocus.filter((item) => item !== label)
      : [...currentFocus, label];
    form.setValue("selectedFocus", next, { shouldValidate: false });
  };

  const onSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null);
    const chosenPackage = LEAD_PACKAGE_OPTIONS.find((opt) => opt.value === values.packageTier);
    const tierForCalc = values.packageTier === "need_audit" ? null : values.packageTier;

    try {
      await submitLandingLead({
        name: values.name,
        contact: values.contact,
        siteUrl: values.siteUrl,
        comment: values.comment,
        selectedFocus: values.selectedFocus,
        selectedContours: [...selectedContours],
        teamSize: values.teamSize,
        packageTier: values.packageTier,
        packageLabel: chosenPackage?.label ?? values.packageTier,
        setupPriceRub: tierForCalc ? estimateSetupFromRub(tierForCalc, selectedContours) : null,
        monthlyPriceRub: tierForCalc ? getEngagementPackage(tierForCalc).monthlyRub : null,
        landingVariant,
        consentPd: values.consentPd,
        consentMarketing: values.consentMarketing,
        companyFax: values.companyFax,
      });
      router.push("/thanks");
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Не удалось отправить заявку. Попробуйте снова.",
      );
    }
  });

  return (
    <section id="lead-form" className="border-b border-[#e5e5e5] bg-[#fbfbfb] px-4 py-16 sm:px-6">
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="flex flex-col justify-between lg:col-span-5">
          <div>
            <span className="inline-flex rounded-full border border-[#e5e5e5] bg-white px-3 py-1 text-xs font-medium text-[#666666]">
              Личный аудит с архитектором · Смета за 1 рабочий день
            </span>
            <h2 className="mt-4 text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
              {title}
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">{subtitle}</p>

            <div className="mt-5 rounded-[12px] border border-[#4a38f5]/30 bg-white p-4">
              <div className="text-xs font-medium text-[#666666]">Выбранный ориентир проекта</div>
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-[#111111]">
                  {activePackageTitle}
                </span>
                {computedMonthly !== null && (
                  <span className="text-base font-bold tabular-nums text-[#4a38f5]">
                    {currentPackageTier === "enterprise" ? "от " : ""}
                    {formatRub(computedMonthly)}/мес
                  </span>
                )}
              </div>
              {computedSetupFrom !== null && (
                <div className="mt-1.5 text-xs text-[#666666]">
                  Разовый запуск и перенос базы:{" "}
                  <span className="font-semibold tabular-nums text-[#111111]">
                    от {formatRub(computedSetupFrom)}
                  </span>
                </div>
              )}
            </div>

            <ul className="mt-6 space-y-2.5 text-sm text-[#111111]">
              <li className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#15803d]" />
                <span>Покажем живой портал на примерах вашей ниши и прайсов</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#15803d]" />
                <span>Зафиксируем в договоре перенос базы, перечень доработок и SLA</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#15803d]" />
                <span>Безналичная оплата от ИП/ООО и закрывающие документы в ЭДО</span>
              </li>
            </ul>
          </div>

          {(LANDING_CONTACTS.telegramUrl || LANDING_CONTACTS.maxUrl) && (
            <div className="mt-8 border-t border-[#e5e5e5] pt-5">
              <div className="text-xs font-medium text-[#666666]">
                Или обсудите задачу напрямую в мессенджере:
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2.5">
                {LANDING_CONTACTS.telegramUrl && (
                  <a
                    href={LANDING_CONTACTS.telegramUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackLandingGoal("messenger_click_tg", { source: "lead_form" })}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-4 py-2 text-sm font-medium text-[#111111] hover:border-[#4a38f5]"
                  >
                    <Send className="h-4 w-4 text-[#4a38f5]" />
                    Написать в Telegram
                  </a>
                )}
                {LANDING_CONTACTS.maxUrl && (
                  <a
                    href={LANDING_CONTACTS.maxUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackLandingGoal("messenger_click_max", { source: "lead_form" })}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-4 py-2 text-sm font-medium text-[#111111] hover:border-[#4a38f5]"
                  >
                    <MessageCircle className="h-4 w-4 text-[#4a38f5]" />
                    Написать в MAX
                  </a>
                )}
              </div>
            </div>
          )}
        </div>

        <form
          onSubmit={onSubmit}
          noValidate
          className="rounded-[16px] border border-[#e5e5e5] bg-white p-5 sm:p-7 lg:col-span-7"
        >
          <input
            type="text"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="hidden"
            {...form.register("companyFax")}
          />

          <div>
            <div className="text-xs font-semibold text-[#111111]">
              Какие направления нужно внедрить в первую очередь
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {DEMAND_FOCUS_OPTIONS.map((option) => {
                const active = currentFocus.includes(option);
                return (
                  <button
                    key={option}
                    type="button"
                    onClick={() => toggleFocus(option)}
                    className={`min-h-[38px] rounded-[8px] px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                      active
                        ? "border border-[#4a38f5] bg-[#4a38f5] text-white"
                        : "border border-[#e5e5e5] bg-[#fbfbfb] text-[#111111] hover:border-[#cccccc]"
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <div className="text-xs font-semibold text-[#111111]">Размер команды</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {TEAM_SIZE_OPTIONS.map((opt) => {
                  const active = currentTeamSize === opt.slug;
                  return (
                    <button
                      key={opt.slug}
                      type="button"
                      onClick={() => form.setValue("teamSize", opt.slug)}
                      className={`min-h-[38px] rounded-[8px] px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                        active
                          ? "border border-[#111111] bg-[#111111] text-white"
                          : "border border-[#e5e5e5] bg-[#fbfbfb] text-[#111111] hover:border-[#cccccc]"
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="lead-package" className="block text-xs font-semibold text-[#111111]">
                Формат сопровождения
              </label>
              <select
                id="lead-package"
                value={currentPackageTier}
                onChange={(e) => form.setValue("packageTier", e.target.value as LeadPackageChoice)}
                className="mt-2 h-[38px] w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-medium text-[#111111] focus:border-[#4a38f5] focus:outline-none"
              >
                {LEAD_PACKAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="lead-name" className="block text-xs font-semibold text-[#111111]">
                Ваше имя *
              </label>
              <input
                id="lead-name"
                type="text"
                placeholder="Например, Алексей"
                {...form.register("name")}
                className="mt-1.5 h-11 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 text-sm text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none"
              />
              {form.formState.errors.name && (
                <p className="mt-1 text-xs text-[#dc2626]">{form.formState.errors.name.message}</p>
              )}
            </div>

            <div>
              <label htmlFor="lead-contact" className="block text-xs font-semibold text-[#111111]">
                Телефон, Telegram или email *
              </label>
              <input
                id="lead-contact"
                type="text"
                placeholder="+7 (999) 000-00-00 или @username"
                {...form.register("contact")}
                className="mt-1.5 h-11 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 text-sm text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none"
              />
              {form.formState.errors.contact && (
                <p className="mt-1 text-xs text-[#dc2626]">
                  {form.formState.errors.contact.message}
                </p>
              )}
            </div>
          </div>

          <div className="mt-4">
            <label htmlFor="lead-site" className="block text-xs font-semibold text-[#111111]">
              Компания или сайт (по желанию)
            </label>
            <input
              id="lead-site"
              type="text"
              placeholder="https://ваш-сайт.рф или название компании"
              {...form.register("siteUrl")}
              className="mt-1.5 h-11 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 text-sm text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none"
            />
          </div>

          <div className="mt-4">
            <label htmlFor="lead-comment" className="block text-xs font-semibold text-[#111111]">
              Коротко о задаче или текущей CRM (по желанию)
            </label>
            <textarea
              id="lead-comment"
              rows={2}
              placeholder="Например: переезд с Битрикс24, 25 сотрудников, нужны MAX, Авито, ИИ-менеджер и склад"
              {...form.register("comment")}
              className="mt-1.5 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-2.5 text-sm text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none"
            />
          </div>

          <div className="mt-5 space-y-2.5">
            <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-[#666666]">
              <input
                type="checkbox"
                {...form.register("consentPd")}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#4a38f5]"
              />
              <span>
                Соглашаюсь на{" "}
                <Link href="/legal/consent" className="underline hover:text-[#111111]">
                  обработку персональных данных
                </Link>{" "}
                и принимаю{" "}
                <Link href="/legal/privacy" className="underline hover:text-[#111111]">
                  политику конфиденциальности
                </Link>
                . *
              </span>
            </label>
            {form.formState.errors.consentPd && (
              <p className="text-xs text-[#dc2626]">{form.formState.errors.consentPd.message}</p>
            )}

            <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-[#666666]">
              <input
                type="checkbox"
                {...form.register("consentMarketing")}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#4a38f5]"
              />
              <span>
                Соглашаюсь получать кейсы и материалы о внедрении ({" "}
                <Link href="/legal/marketing-consent" className="underline hover:text-[#111111]">
                  условия рассылки
                </Link>
                ).
              </span>
            </label>
          </div>

          {submitError && (
            <div className="mt-4 rounded-[8px] border border-[#dc2626]/30 bg-[#fef2f2] px-3.5 py-2.5 text-xs text-[#dc2626]">
              {submitError}
            </div>
          )}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="submit"
              disabled={form.formState.isSubmitting}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] bg-[#4a38f5] px-6 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#3d2ee0] disabled:opacity-60"
            >
              {form.formState.isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Отправляем...
                </>
              ) : (
                <>
                  Запросить аудит и смету
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>

            <span className="text-xs text-[#888888]">
              Работаем с компаниями по договору и ЭДО
            </span>
          </div>
        </form>
      </div>
    </section>
  );
}
