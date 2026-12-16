import type { Metadata } from "next";
import { HomeLandingClient, HOME_FAQ } from "@/components/landing";
import { LANDING_CONTACTS } from "@/config/landing-contacts";

export const metadata: Metadata = {
  metadataBase: new URL(LANDING_CONTACTS.siteOrigin),
  title: "GETVOXLY — разработка, внедрение и сопровождение CRM с ИИ под ключ",
  description:
    "Индивидуальная разработка, внедрение и сопровождение CRM с ИИ-менеджерами, мессенджерами MAX/Telegram/WhatsApp*, складом СЦ и сквозной аналитикой. Выделенный контур в РФ, запуск за 2–4 недели, сопровождение от 75 000 ₽/мес.",
  alternates: {
    canonical: LANDING_CONTACTS.siteOrigin,
  },
  openGraph: {
    title: "GETVOXLY — разработка, внедрение и сопровождение CRM с ИИ под ключ",
    description:
      "Запускаем выделенный контур CRM с ИИ и мессенджерами за 2–4 недели. Разовый запуск от 150 000 ₽, сопровождение и доработки от 75 000 ₽/мес.",
    url: LANDING_CONTACTS.siteOrigin,
    siteName: "GETVOXLY",
    locale: "ru_RU",
    type: "website",
    images: [
      {
        url: "/landing/og-cover.png",
        width: 1200,
        height: 630,
        alt: "GETVOXLY — индивидуальная CRM и ИИ под ключ",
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
      price: "75000",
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
