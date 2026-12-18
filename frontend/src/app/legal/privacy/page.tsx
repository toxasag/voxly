import type { Metadata } from "next";
import { LegalDocLayout } from "@/components/landing";
import { LANDING_CONTACTS } from "@/config/landing-contacts";

export const metadata: Metadata = {
  title: "Политика конфиденциальности — GETVOXLY",
  alternates: { canonical: `${LANDING_CONTACTS.siteOrigin}/legal/privacy` },
};

export default function PrivacyPage() {
  return (
    <LegalDocLayout title="Политика конфиденциальности и обработки персональных данных" updatedAt="14.12.2026">
      <section className="space-y-2">
        <h2 className="text-base font-semibold text-[#111111]">1. Общие положения</h2>
        <p>
          Настоящая Политика определяет порядок обработки и защиты персональных данных пользователей сайта{" "}
          {LANDING_CONTACTS.siteOrigin} и платформы GETVOXLY (далее — Оператор: {LANDING_CONTACTS.legalEntity}, ИНН{" "}
          {LANDING_CONTACTS.inn}, ОГРНИП {LANDING_CONTACTS.ogrnip}) в соответствии с Федеральным законом РФ № 152-ФЗ «О персональных данных».
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-[#111111]">2. Состав обрабатываемых данных</h2>
        <p>
          Оператор обрабатывает только данные, которые пользователь добровольно передаёт через формы сайта или при регистрации: имя, номер телефона, адрес электронной почты, имя пользователя в мессенджерах, адрес сайта компании и технические параметры визита (UTM-метки, cookie при наличии согласия).
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-[#111111]">3. Цели и место хранения</h2>
        <p>
          Данные используются исключительно для подготовки демонстрации платформы, создания рабочего портала, расчёта тарифа и обратной связи. Базы данных размещаются на серверах на территории Российской Федерации.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-[#111111]">4. Права субъекта персональных данных</h2>
        <p>
          Пользователь вправе запросить уточнение, блокирование или удаление своих персональных данных, направив письмо на{" "}
          {LANDING_CONTACTS.email}.
        </p>
      </section>
    </LegalDocLayout>
  );
}
