import type { MetadataRoute } from "next";
import { LANDING_CONTACTS } from "@/config/landing-contacts";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/solutions/", "/legal/"],
        disallow: [
          "/crm/",
          "/repairs/",
          "/warehouse/",
          "/finance/",
          "/inbox/",
          "/marketing/",
          "/channels/",
          "/integrations/",
          "/tenants/",
          "/marketplace/",
          "/settings/",
          "/dashboard/",
          "/analytics/",
          "/modules/",
          "/menu/",
          "/partner/",
          "/services/",
          "/superadmin/",
          "/admin/",
          "/onboarding/",
          "/widget/",
          "/thanks",
          "/api/",
        ],
      },
    ],
    sitemap: `${LANDING_CONTACTS.siteOrigin}/sitemap.xml`,
    host: LANDING_CONTACTS.siteOrigin,
  };
}
