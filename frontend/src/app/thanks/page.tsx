"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, MessageCircle, Send } from "lucide-react";
import { LandingHeader, LandingFooter } from "@/components/landing";
import { LANDING_CONTACTS } from "@/config/landing-contacts";
import { formatRub } from "@/config/landing-pricing";
import { readLastLeadSummary, type StoredLeadSummary } from "@/lib/landing-analytics";

export default function ThanksPage() {
  const [summary, setSummary] = useState<StoredLeadSummary | null>(null);

  useEffect(() => {
    setSummary(readLastLeadSummary());
  }, []);

  const registerHref =
    summary && summary.selectedModules.length > 0
      ? `/register?modules=${encodeURIComponent(summary.selectedModules.join(","))}`
      : "/register";

  return (
    <div className="min-h-screen bg-white text-[#111111]">
      <LandingHeader />

      <main className="border-b border-[#e5e5e5] bg-[#fbfbfb] px-4 py-16 sm:px-6">
        <div className="mx-auto max-w-2xl rounded-[16px] border border-[#e5e5e5] bg-white p-6 sm:p-10">
          <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#f0fdf4] text-[#15803d]">
            <CheckCircle2 className="h-6 w-6" />
          </div>

          <h1 className="mt-5 text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
            {summary?.name ? `${summary.name}, заявка принята` : "Заявка принята"}
          </h1>

          <p className="mt-3 text-sm leading-relaxed text-[#666666] sm:text-base">
            Мы получили ваш запрос и свяжемся по указанному контакту в рабочее время (в течение 15 минут) с подготовленным сценарием запуска под вашу задачу.
          </p>

          {summary && (
            <div className="mt-6 space-y-3 rounded-[12px] border border-[#e5e5e5] bg-[#fbfbfb] p-4 text-xs text-[#666666]">
              <div>
                <span className="font-semibold text-[#111111]">Контакт:</span> {summary.contact}
              </div>
              {summary.selectedFocus.length > 0 && (
                <div>
                  <span className="font-semibold text-[#111111]">Приоритетные задачи:</span>{" "}
                  {summary.selectedFocus.join(", ")}
                </div>
              )}
              {summary.calculatedPriceRub !== null && (
                <div>
                  <span className="font-semibold text-[#111111]">Оценка набора:</span>{" "}
                  <span className="font-mono font-semibold text-[#4a38f5]">
                    {formatRub(summary.calculatedPriceRub)}/мес
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <Link
              href={registerHref}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] bg-[#4a38f5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#3d2ee0]"
            >
              Создать рабочий портал прямо сейчас
              <ArrowRight className="h-4 w-4" />
            </Link>

            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] border border-[#e5e5e5] bg-white px-5 py-2.5 text-sm font-medium text-[#111111] hover:bg-[#fbfbfb]"
            >
              Вернуться на главную
            </Link>
          </div>

          {(LANDING_CONTACTS.telegramUrl || LANDING_CONTACTS.maxUrl) && (
            <div className="mt-6 flex flex-wrap gap-3 border-t border-[#e5e5e5] pt-5">
              {LANDING_CONTACTS.telegramUrl && (
                <a
                  href={LANDING_CONTACTS.telegramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:border-[#4a38f5]"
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
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-4 py-2 text-xs font-medium text-[#111111] hover:border-[#4a38f5]"
                >
                  <MessageCircle className="h-4 w-4 text-[#4a38f5]" />
                  Написать в MAX
                </a>
              )}
            </div>
          )}
        </div>
      </main>

      <LandingFooter />
    </div>
  );
}
