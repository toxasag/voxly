"use client";

import { useState } from "react";
import {
  type EngagementTierSlug,
  type ScopeContourSlug,
  type TeamSizeSlug,
} from "@/config/landing-pricing";
import { LandingHeader } from "./LandingHeader";
import { LandingHero } from "./LandingHero";
import { SituationsSection } from "./SituationsSection";
import { ProcessSection } from "./ProcessSection";
import { PricingCalculator } from "./PricingCalculator";
import { ModulesTabsSection } from "./ModulesTabsSection";
import { ComparisonTable } from "./ComparisonTable";
import { DemandLeadForm } from "./DemandLeadForm";
import { FaqSection } from "./FaqSection";
import { LandingFooter } from "./LandingFooter";
import { CookieBanner } from "./CookieBanner";
import { YandexMetrikaScript } from "./YandexMetrikaScript";

const HERO_BULLETS = [
  "Запускаем выделенный контур на базе готового ядра за 2–4 недели вместо полугода разработки с нуля",
  "В сопровождение входят сервер 152-ФЗ, поддержка MAX/TG/WA*, дообучение ИИ и до 10–25 ч доработок в месяц",
  "Один ответственный подрядчик по договору и ЭДО вместо зоопарка сервисов и найма программиста в штат",
] as const;

export function HomeLandingClient() {
  const [selectedTier, setSelectedTier] = useState<EngagementTierSlug>("growth");
  const [selectedContours, setSelectedContours] = useState<ScopeContourSlug[]>([
    "core_crm",
    "messengers",
    "ai_bots",
    "service_center",
    "analytics",
  ]);
  const [teamSize, setTeamSize] = useState<TeamSizeSlug>("15_to_40");
  const [setupFromRub, setSetupFromRub] = useState<number | null>(null);
  const [monthlyRub, setMonthlyRub] = useState<number | null>(null);

  return (
    <div className="min-h-screen bg-white text-[#111111]">
      <YandexMetrikaScript />
      <LandingHeader />

      <main>
        <LandingHero
          h1="Разработка, внедрение и сопровождение CRM с ИИ под ваш бизнес"
          subtitle="Адаптируем готовое ядро GETVOXLY под ваши процессы за 2–4 недели: единое окно MAX, Telegram, WhatsApp* и Авито, ИИ-менеджеры 24/7, учёт СЦ/склада и сквозная аналитика. Выделенный контур и техническая команда от 75 000 ₽/мес."
          bullets={HERO_BULLETS}
          primaryCtaLabel="Запросить аудит и смету"
          secondaryCtaLabel="Форматы и стоимость"
        />

        <SituationsSection />
        <ProcessSection />

        <PricingCalculator
          initialTier={selectedTier}
          initialContours={selectedContours}
          onApplyToLeadForm={(selection) => {
            setSelectedTier(selection.tier);
            setSelectedContours(selection.contours);
            setTeamSize(selection.teamSize);
            setSetupFromRub(selection.setupFromRub);
            setMonthlyRub(selection.monthlyRub);
          }}
        />

        <ModulesTabsSection />
        <ComparisonTable />

        <DemandLeadForm
          landingVariant="main"
          selectedTier={selectedTier}
          selectedContours={selectedContours}
          teamSize={teamSize}
          setupFromRub={setupFromRub}
          monthlyRub={monthlyRub}
        />

        <FaqSection />
      </main>

      <LandingFooter />
      <CookieBanner />
    </div>
  );
}
