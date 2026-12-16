export const LANDING_CONTACTS = {
  brandName: "GETVOXLY",
  siteOrigin: "https://getvoxly.ru",
  email: process.env.NEXT_PUBLIC_CONTACT_EMAIL || "hello@getvoxly.ru",
  phone: process.env.NEXT_PUBLIC_CONTACT_PHONE || "+7 (985) 501-40-40",
  phoneHref:
    "tel:" +
    (process.env.NEXT_PUBLIC_CONTACT_PHONE || "+79855014040").replace(/[^\d+]/g, ""),
  telegramUrl: process.env.NEXT_PUBLIC_TG_SALES_URL || "",
  maxUrl: process.env.NEXT_PUBLIC_MAX_SALES_URL || "",
  leadWebhookUrl: process.env.NEXT_PUBLIC_LEAD_WEBHOOK_URL || "",
  ymCounterId: process.env.NEXT_PUBLIC_YM_ID || "",
  legalEntity: "ИП Сагайдак Антон Геннадьевич",
  inn: "505030516451",
  ogrnip: "320508100357911",
  metaDisclaimer:
    "* WhatsApp и Instagram принадлежат компании Meta, признанной экстремистской и запрещённой на территории РФ.",
} as const;
