import Link from "next/link";
import { Mail, MessageCircle, Phone, Send } from "lucide-react";
import { Logo } from "@/components/brand";
import { LANDING_CONTACTS } from "@/config/landing-contacts";
import { SOLUTION_LIST } from "@/config/landing-solutions";

export function LandingFooter() {
  return (
    <footer className="bg-white px-4 pb-20 pt-12 sm:px-6 sm:pb-16">
      <div className="mx-auto max-w-6xl">
        <div className="grid grid-cols-1 gap-8 border-b border-[#e5e5e5] pb-10 md:grid-cols-12">
          <div className="md:col-span-4">
            <Logo size="sm" href="/" />
            <p className="mt-3 max-w-xs text-xs leading-relaxed text-[#666666]">
              Модульная CRM-платформа для бизнеса в РФ: продажи, сервисный центр, склад, мессенджеры MAX/Telegram/WhatsApp*, ИИ-менеджер, финансы и сквозная аналитика.
            </p>
            <div className="mt-4 space-y-1 text-xs text-[#666666]">
              <div>{LANDING_CONTACTS.legalEntity}</div>
              <div>
                ИНН <span className="font-mono">{LANDING_CONTACTS.inn}</span> · ОГРНИП{" "}
                <span className="font-mono">{LANDING_CONTACTS.ogrnip}</span>
              </div>
            </div>
          </div>

          <div className="md:col-span-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#111111]">
              Решения
            </div>
            <ul className="mt-3 space-y-2 text-xs text-[#666666]">
              {SOLUTION_LIST.map((sol) => (
                <li key={sol.slug}>
                  <Link href={`/solutions/${sol.slug}`} className="hover:text-[#111111]">
                    {sol.navLabel}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="md:col-span-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#111111]">
              Документы
            </div>
            <ul className="mt-3 space-y-2 text-xs text-[#666666]">
              <li>
                <Link href="/legal/privacy" className="hover:text-[#111111]">
                  Политика конфиденциальности
                </Link>
              </li>
              <li>
                <Link href="/legal/consent" className="hover:text-[#111111]">
                  Согласие на обработку ПДн
                </Link>
              </li>
              <li>
                <Link href="/legal/marketing-consent" className="hover:text-[#111111]">
                  Согласие на рассылки
                </Link>
              </li>
              <li>
                <Link href="/legal/cookies" className="hover:text-[#111111]">
                  Политика cookies
                </Link>
              </li>
              <li>
                <Link href="/legal/terms" className="hover:text-[#111111]">
                  Пользовательское соглашение
                </Link>
              </li>
            </ul>
          </div>

          <div className="md:col-span-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#111111]">
              Контакты
            </div>
            <ul className="mt-3 space-y-2.5 text-xs text-[#666666]">
              <li>
                <a
                  href={LANDING_CONTACTS.phoneHref}
                  className="inline-flex items-center gap-2 font-mono text-[#111111] hover:text-[#4a38f5]"
                >
                  <Phone className="h-3.5 w-3.5 text-[#666666]" />
                  {LANDING_CONTACTS.phone}
                </a>
              </li>
              <li>
                <a
                  href={`mailto:${LANDING_CONTACTS.email}`}
                  className="inline-flex items-center gap-2 text-[#111111] hover:text-[#4a38f5]"
                >
                  <Mail className="h-3.5 w-3.5 text-[#666666]" />
                  {LANDING_CONTACTS.email}
                </a>
              </li>
              {LANDING_CONTACTS.telegramUrl && (
                <li>
                  <a
                    href={LANDING_CONTACTS.telegramUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-[#111111] hover:text-[#4a38f5]"
                  >
                    <Send className="h-3.5 w-3.5 text-[#4a38f5]" />
                    Отдел продаж в Telegram
                  </a>
                </li>
              )}
              {LANDING_CONTACTS.maxUrl && (
                <li>
                  <a
                    href={LANDING_CONTACTS.maxUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-[#111111] hover:text-[#4a38f5]"
                  >
                    <MessageCircle className="h-3.5 w-3.5 text-[#4a38f5]" />
                    Отдел продаж в MAX
                  </a>
                </li>
              )}
            </ul>
          </div>
        </div>

        <div className="mt-6 flex flex-col justify-between gap-2 text-[11px] text-[#888888] sm:flex-row sm:items-center">
          <span>© {new Date().getFullYear()} GETVOXLY. Все права защищены.</span>
          <span>{LANDING_CONTACTS.metaDisclaimer}</span>
        </div>
      </div>
    </footer>
  );
}
