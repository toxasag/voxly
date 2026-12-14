import type { Metadata } from "next";
import { HomeLandingClient, HOME_FAQ } from "@/components/landing";
import { LANDING_CONTACTS } from "@/config/landing-contacts";

export const metadata: Metadata = {
  metadataBase: new URL(LANDING_CONTACTS.siteOrigin),
  title: "GETVOXLY — CRM, мессенджеры MAX и Telegram, ИИ-бот и сквозная аналитика",
  description:
    "Единая CRM-платформа для бизнеса и сервисных центров в РФ: MAX, Telegram, WhatsApp*, Авито, ИИ-менеджер 24/7, склад запчастей, финансы с P&L и Контур.Эльбой, сквозная аналитика по чистой прибыли.",
  alternates: {
    canonical: LANDING_CONTACTS.siteOrigin,
  },
  openGraph: {
    title: "GETVOXLY — CRM, мессенджеры, ИИ-бот и сквозная аналитика в одном кабинете",
    description:
      "Заменяет 4 отдельные подписки за 30 000 ₽/мес. От 600 ₽/мес, 14 дней бесплатно без карты.",
    url: LANDING_CONTACTS.siteOrigin,
    siteName: "GETVOXLY",
    locale: "ru_RU",
    type: "website",
    images: [
      {
        url: "/landing/og-cover.png",
        width: 1200,
        height: 630,
        alt: "GETVOXLY — модульная CRM-платформа",
      },
    ],
  },
};

export default function HomePage() {
  const softwareJsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "GETVOXLY",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web, Android",
    url: LANDING_CONTACTS.siteOrigin,
    offers: {
      "@type": "Offer",
      price: "600",
      priceCurrency: "RUB",
    },
  };

  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: HOME_FAQ.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.a,
      },
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(softwareJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      <HomeLandingClient />
    </>
  );
}
