import type { Metadata } from "next";
import { LegalDocLayout } from "@/components/landing";
import { LANDING_CONTACTS } from "@/config/landing-contacts";

export const metadata: Metadata = {
  title: "Политика использования файлов cookies — GETVOXLY",
  alternates: { canonical: `${LANDING_CONTACTS.siteOrigin}/legal/cookies` },
};

export default function CookiesPage() {
  return (
    <LegalDocLayout title="Политика использования файлов cookies" updatedAt="14.12.2026">
      <p>
        Сайт {LANDING_CONTACTS.siteOrigin} использует два типа файлов cookies и локального хранилища браузера:
      </p>
      <ul className="list-disc space-y-2 pl-5">
        <li>
          <strong>Необходимые (технические):</strong> обеспечивают авторизацию в личном кабинете, сохранение выбранного согласия и корректную маршрутизацию порталов.
        </li>
        <li>
          <strong>Аналитические (Яндекс.Метрика):</strong> включаются только при наличии счётчика и при согласии пользователя («Принять все»). Вы можете ограничиться только необходимыми cookies в настройках баннера.
        </li>
      </ul>
    </LegalDocLayout>
  );
}
