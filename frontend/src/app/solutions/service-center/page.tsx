import type { Metadata } from "next";
import { SolutionPageView } from "@/components/landing";
import { LANDING_CONTACTS } from "@/config/landing-contacts";
import { SOLUTIONS_CONFIG } from "@/config/landing-solutions";

const config = SOLUTIONS_CONFIG["service-center"];

export const metadata: Metadata = {
  metadataBase: new URL(LANDING_CONTACTS.siteOrigin),
  title: config.seoTitle,
  description: config.seoDescription,
  alternates: { canonical: `${LANDING_CONTACTS.siteOrigin}/solutions/${config.slug}` },
  openGraph: {
    title: config.seoTitle,
    description: config.seoDescription,
    url: `${LANDING_CONTACTS.siteOrigin}/solutions/${config.slug}`,
    siteName: "GETVOXLY",
    locale: "ru_RU",
    type: "website",
    images: [{ url: "/landing/og-cover.png", width: 1200, height: 630, alt: config.h1 }],
  },
};

export default function ServiceCenterSolutionPage() {
  return <SolutionPageView config={config} />;
}
