import type { Metadata } from "next";
import { LegalDocLayout } from "@/components/landing";
import { LANDING_CONTACTS } from "@/config/landing-contacts";

export const metadata: Metadata = {
  title: "Согласие на обработку персональных данных — GETVOXLY",
  alternates: { canonical: `${LANDING_CONTACTS.siteOrigin}/legal/consent` },
};

export default function ConsentPage() {
  return (
    <LegalDocLayout title="Согласие на обработку персональных данных" updatedAt="14.12.2026">
      <p>
        Отправляя форму заявки на сайте {LANDING_CONTACTS.siteOrigin}, пользователь свободно, своей волей и в своём интересе даёт согласие оператору {LANDING_CONTACTS.legalEntity} (ИНН {LANDING_CONTACTS.inn}, ОГРНИП {LANDING_CONTACTS.ogrnip}) на обработку указанных в форме персональных данных (имя, телефон, электронная почта, адрес сайта, мессенджер-идентификатор).
      </p>
      <p>
        Согласие предоставляется для связи с пользователем, проведения демонстрации сервиса GETVOXLY, настройки тестового доступа и расчёта стоимости модулей.
      </p>
      <p>
        Передача персональных данных третьим лицам не осуществляется, за исключением случаев, прямо предусмотренных законодательством РФ. Согласие действует до момента достижения целей обработки или отзыва по обращению на {LANDING_CONTACTS.email}.
      </p>
    </LegalDocLayout>
  );
}
