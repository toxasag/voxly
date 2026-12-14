import type { Metadata } from "next";
import { LegalDocLayout } from "@/components/landing";
import { LANDING_CONTACTS } from "@/config/landing-contacts";

export const metadata: Metadata = {
  title: "Пользовательское соглашение — GETVOXLY",
  alternates: { canonical: `${LANDING_CONTACTS.siteOrigin}/legal/terms` },
};

export default function TermsPage() {
  return (
    <LegalDocLayout title="Пользовательское соглашение" updatedAt="14.12.2026">
      <p>
        Настоящее соглашение регулирует порядок использования веб-сайта {LANDING_CONTACTS.siteOrigin} и предоставления тестового и коммерческого доступа к SaaS-платформе GETVOXLY оператором {LANDING_CONTACTS.legalEntity}.
      </p>
      <p>
        Сведения о тарифах и расчётах экономии на сайте носят информационный характер; точная стоимость подписки определяется выбранным набором модулей, числом пользователей и подключённых каналов в личном кабинете и/или выставленном счёте.
      </p>
      <p>
        Для корпоративных клиентов доступна оплата по безналичному расчёту с оформлением закрывающих документов в системах ЭДО.
      </p>
    </LegalDocLayout>
  );
}
