"use client";

import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import type { SolutionPageConfig } from "@/config/landing-solutions";
import type { LandingModuleSlug } from "@/config/landing-pricing";
import { LandingHeader } from "./LandingHeader";
import { LandingHero } from "./LandingHero";
import { PricingCalculator } from "./PricingCalculator";
import { ComparisonTable } from "./ComparisonTable";
import { DemandLeadForm } from "./DemandLeadForm";
import { FaqSection } from "./FaqSection";
import { LandingFooter } from "./LandingFooter";
import { CookieBanner } from "./CookieBanner";
import { YandexMetrikaScript } from "./YandexMetrikaScript";
import type { ShowcaseItem } from "./ProductShowcase";

interface SolutionPageViewProps {
  config: SolutionPageConfig;
}

export function SolutionPageView({ config }: SolutionPageViewProps) {
  const initialSelected = (
    Object.entries(config.defaultModules) as [LandingModuleSlug, number][]
  )
    .filter(([, q]) => q > 0)
    .map(([slug]) => slug);

  const [leadModules, setLeadModules] = useState<LandingModuleSlug[]>(initialSelected);
  const [leadPrice, setLeadPrice] = useState<number | null>(null);
  const [leadUsers, setLeadUsers] = useState<number | null>(null);

  const showcaseItems: readonly ShowcaseItem[] = [
    {
      id: `${config.slug}-primary`,
      label: config.mediaType === "video" ? "Демо процесса (видео)" : "Интерфейс модуля",
      type: config.mediaType,
      src: config.mediaSrc,
      poster: config.mediaPoster,
      alt: config.h1,
      caption: config.mediaCaption,
    },
    {
      id: `${config.slug}-secondary`,
      label: "Связанный раздел",
      type: "image",
      src: config.secondaryMediaSrc,
      alt: config.secondaryMediaAlt,
      caption: config.secondaryMediaAlt,
    },
  ];

  return (
    <div className="min-h-screen bg-white text-[#111111]">
      <YandexMetrikaScript />
      <LandingHeader currentSlug={config.slug} />

      <main>
        <LandingHero
          badge={config.badge}
          h1={config.h1}
          subtitle={config.subtitle}
          bullets={config.heroBullets}
          primaryCtaLabel={config.primaryCta}
          secondaryCtaLabel={config.secondaryCta}
          showcaseItems={showcaseItems}
        />

        <section className="border-b border-[#e5e5e5] bg-[#fbfbfb] px-4 py-16 sm:px-6">
          <div className="mx-auto max-w-6xl">
            <h2 className="text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
              Какие проблемы закрывает модуль
            </h2>
            <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-3">
              {config.pains.map((pain) => (
                <div
                  key={pain.title}
                  className="flex flex-col justify-between rounded-[16px] border border-[#e5e5e5] bg-white p-6"
                >
                  <div>
                    <h3 className="text-base font-semibold text-[#111111]">{pain.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-[#666666]">{pain.before}</p>
                  </div>
                  <div className="mt-4 border-t border-[#e5e5e5] pt-4">
                    <div className="text-xs font-semibold uppercase tracking-wide text-[#4a38f5]">
                      Решение в GETVOXLY
                    </div>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[#111111]">{pain.after}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="border-b border-[#e5e5e5] bg-white px-4 py-16 sm:px-6">
          <div className="mx-auto max-w-6xl">
            <h2 className="text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
              Ключевые функции из коробки
            </h2>
            <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2">
              {config.capabilities.map((cap) => (
                <div
                  key={cap.title}
                  className="rounded-[12px] border border-[#e5e5e5] bg-[#fbfbfb] p-5"
                >
                  <div className="flex items-center gap-2.5 text-base font-semibold text-[#111111]">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803d]" />
                    <span>{cap.title}</span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-[#666666]">{cap.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <PricingCalculator
          initialModules={config.defaultModules}
          onApplyToLeadForm={(slugs, priceRub, users) => {
            setLeadModules(slugs);
            setLeadPrice(priceRub);
            setLeadUsers(users);
          }}
        />

        <ComparisonTable />

        <DemandLeadForm
          landingVariant={config.slug}
          initialFocus={config.defaultFocusChips}
          selectedModules={leadModules}
          calculatedPriceRub={leadPrice}
          usersCount={leadUsers}
        />

        <FaqSection items={config.faq} />
      </main>

      <LandingFooter />
      <CookieBanner />
    </div>
  );
}
