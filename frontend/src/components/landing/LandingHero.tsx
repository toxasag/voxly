"use client";

import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { ProductShowcase, type ShowcaseItem } from "./ProductShowcase";
import { trackLandingGoal } from "@/lib/landing-analytics";

interface LandingHeroProps {
  badge?: string;
  h1: string;
  subtitle: string;
  bullets: readonly string[];
  primaryCtaLabel: string;
  primaryCtaHref?: string;
  secondaryCtaLabel: string;
  secondaryCtaHref?: string;
  trustLine?: string;
  showcaseItems?: readonly ShowcaseItem[];
}

export function LandingHero({
  badge = "Для бизнеса в РФ · MAX · Telegram · WhatsApp* · 152-ФЗ",
  h1,
  subtitle,
  bullets,
  primaryCtaLabel,
  primaryCtaHref = "/register",
  secondaryCtaLabel,
  secondaryCtaHref = "#lead-form",
  trustLine = "14 дней бесплатно без привязки карты · Серверы в РФ (152-ФЗ) · Оплата по счёту с закрывающими в ЭДО",
  showcaseItems,
}: LandingHeroProps) {
  return (
    <section className="border-b border-[#e5e5e5] bg-white px-4 pb-16 pt-10 sm:px-6 sm:pt-14">
      <div className="mx-auto max-w-6xl">
        <div className="mx-auto max-w-4xl text-center">
          <span className="inline-flex max-w-full items-center rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] px-3 py-1 text-[11px] font-medium text-[#666666] sm:rounded-full sm:px-3.5 sm:text-xs">
            {badge}
          </span>

          <h1 className="mt-4 text-3xl font-bold leading-[1.15] tracking-tight text-[#111111] sm:mt-5 sm:text-5xl">
            {h1}
          </h1>

          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-[#666666] sm:mt-5 sm:text-lg">
            {subtitle}
          </p>

          <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link
              href={primaryCtaHref}
              onClick={() => trackLandingGoal("cta_register_click", { source: "hero" })}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[8px] bg-[#4a38f5] px-6 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#3d2ee0] active:scale-[0.98]"
            >
              {primaryCtaLabel}
              <ArrowRight className="h-4 w-4" />
            </Link>

            <Link
              href={secondaryCtaHref}
              className="inline-flex min-h-[44px] items-center justify-center rounded-[8px] border border-[#e5e5e5] bg-white px-6 py-2.5 text-sm font-medium text-[#111111] transition-colors duration-150 hover:border-[#cccccc] hover:bg-[#fbfbfb] active:scale-[0.98]"
            >
              {secondaryCtaLabel}
            </Link>
          </div>

          <p className="mt-3 text-xs text-[#666666]">{trustLine}</p>

          <ul className="mx-auto mt-7 grid max-w-4xl grid-cols-1 gap-2.5 text-left md:grid-cols-3">
            {bullets.map((bullet) => (
              <li
                key={bullet}
                className="flex items-start gap-2 rounded-[10px] border border-[#e5e5e5] bg-[#fbfbfb] px-3.5 py-2.5 text-[13px] leading-snug text-[#111111]"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803d]" />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>
        </div>

        <ProductShowcase items={showcaseItems} />
      </div>
    </section>
  );
}
