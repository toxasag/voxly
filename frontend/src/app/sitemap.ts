import type { MetadataRoute } from "next";
import { LANDING_CONTACTS } from "@/config/landing-contacts";
import { SOLUTION_LIST } from "@/config/landing-solutions";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const base = LANDING_CONTACTS.siteOrigin;

  return [
    { url: base, lastModified: now, changeFrequency: "weekly", priority: 1 },
    ...SOLUTION_LIST.map((sol) => ({
      url: `${base}/solutions/${sol.slug}`,
      lastModified: now,
      changeFrequency: "weekly" as const,
      priority: 0.9,
    })),
    { url: `${base}/legal/privacy`, lastModified: now, changeFrequency: "monthly", priority: 0.3 },
    { url: `${base}/legal/consent`, lastModified: now, changeFrequency: "monthly", priority: 0.3 },
    {
      url: `${base}/legal/marketing-consent`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.3,
    },
    { url: `${base}/legal/cookies`, lastModified: now, changeFrequency: "monthly", priority: 0.3 },
    { url: `${base}/legal/terms`, lastModified: now, changeFrequency: "monthly", priority: 0.3 },
  ];
}
