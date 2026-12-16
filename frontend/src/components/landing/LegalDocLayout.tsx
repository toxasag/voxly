import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { LandingHeader } from "./LandingHeader";
import { LandingFooter } from "./LandingFooter";
import { LANDING_CONTACTS } from "@/config/landing-contacts";

interface LegalDocLayoutProps {
  title: string;
  updatedAt: string;
  children: ReactNode;
}

export function LegalDocLayout({ title, updatedAt, children }: LegalDocLayoutProps) {
  return (
    <div className="min-h-screen bg-white text-[#111111]">
      <LandingHeader />
      <main className="border-b border-[#e5e5e5] px-4 py-12 sm:px-6">
        <div className="mx-auto max-w-3xl">
          <Link
            href="/"
            className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-[#666666] hover:text-[#111111]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            На главную GETVOXLY
          </Link>

          <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
            {title}
          </h1>
          <p className="mt-2 font-mono text-xs text-[#888888]">Редакция от {updatedAt}</p>

          <div className="mt-8 space-y-5 text-sm leading-relaxed text-[#333333]">{children}</div>

          <div className="mt-10 rounded-[12px] border border-[#e5e5e5] bg-[#fbfbfb] p-4 text-xs text-[#666666]">
            <div className="font-semibold text-[#111111]">Реквизиты оператора</div>
            <div className="mt-1">{LANDING_CONTACTS.legalEntity}</div>
            <div>
              ИНН {LANDING_CONTACTS.inn} · ОГРНИП {LANDING_CONTACTS.ogrnip}
            </div>
            <div>
              Контактный e-mail: {LANDING_CONTACTS.email} · Телефон: {LANDING_CONTACTS.phone}
            </div>
          </div>
        </div>
      </main>
      <LandingFooter />
    </div>
  );
}
