"use client";

import { useState } from "react";
import { PRICING_PRESETS, type LandingModuleSlug } from "@/config/landing-pricing";
import { LandingHeader } from "./LandingHeader";
import { LandingHero } from "./LandingHero";
import { SituationsSection } from "./SituationsSection";
import { PricingCalculator } from "./PricingCalculator";
import { ModulesTabsSection } from "./ModulesTabsSection";
import { ComparisonTable } from "./ComparisonTable";
import { DemandLeadForm } from "./DemandLeadForm";
import { FaqSection } from "./FaqSection";
import { LandingFooter } from "./LandingFooter";
import { CookieBanner } from "./CookieBanner";
import { YandexMetrikaScript } from "./YandexMetrikaScript";

const HERO_BULLETS = [
  "Переписки из MAX, Telegram, WhatsApp* и Авито в карточке клиента, а не в личных телефонах",
  "ИИ-менеджер отвечает за 5 секунд по прайсу, знает остатки склада и передаёт готовую заявку",
  "Видно чистую прибыль по каждой сделке, ремонту и рекламной кампании в Яндекс.Директе",
] as const;

export function HomeLandingClient() {
  const defaultModules = Object.entries(PRICING_PRESETS[0].quantities)
    .filter(([, q]) => q > 0)
    .map(([slug]) => slug as LandingModuleSlug);

  const [leadModules, setLeadModules] = useState<LandingModuleSlug[]>(defaultModules);
  const [leadPrice, setLeadPrice] = useState<number | null>(null);
  const [leadUsers, setLeadUsers] = useState<number | null>(null);

  return (
    <div className="min-h-screen bg-white text-[#111111]">
      <YandexMetrikaScript />
      <LandingHeader />

      <main>
        <LandingHero
          h1="CRM, мессенджеры, ИИ-бот и сквозная аналитика в одном кабинете"
          subtitle="Соберите заявки из MAX, Telegram, WhatsApp*, Авито и сайта, ведите заказы и склад запчастей, считайте реальную прибыль по каналам рекламы без оплаты четырёх разрозненных сервисов."
          bullets={HERO_BULLETS}
          primaryCtaLabel="Попробовать 14 дней бесплатно"
          secondaryCtaLabel="Запросить перенос и настройку"
        />

        <SituationsSection />

        <PricingCalculator
          onApplyToLeadForm={(slugs, priceRub, users) => {
            setLeadModules(slugs);
            setLeadPrice(priceRub);
            setLeadUsers(users);
          }}
        />

        <ModulesTabsSection />
        <ComparisonTable />

        <DemandLeadForm
          landingVariant="main"
          selectedModules={leadModules}
          calculatedPriceRub={leadPrice}
          usersCount={leadUsers}
        />

        <FaqSection />
      </main>

      <LandingFooter />
      <CookieBanner />
    </div>
  );
}
