import type { Metadata } from "next";
import { LegalDocLayout } from "@/components/landing";
import { LANDING_CONTACTS } from "@/config/landing-contacts";

export const metadata: Metadata = {
  title: "Согласие на получение информационных и рекламных сообщений — GETVOXLY",
  alternates: { canonical: `${LANDING_CONTACTS.siteOrigin}/legal/marketing-consent` },
};

export default function MarketingConsentPage() {
  return (
    <LegalDocLayout title="Согласие на получение информационных рассылок" updatedAt="14.12.2026">
      <p>
        Отмечая соответствующий необязательный флажок в форме на сайте {LANDING_CONTACTS.siteOrigin}, пользователь выражает согласие на получение от {LANDING_CONTACTS.legalEntity} информационных материалов, кейсов внедрения, инструкций по настройке модулей и специальных условий подключения по указанным контактам (email, Telegram, MAX, телефон).
      </p>
      <p>
        Вы можете в любой момент отказаться от получения сообщений, ответив «Стоп» в переписке или отправив запрос на {LANDING_CONTACTS.email}.
      </p>
    </LegalDocLayout>
  );
}
