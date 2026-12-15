"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown, LogIn, Menu, X } from "lucide-react";
import { Logo } from "@/components/brand";
import { SOLUTION_LIST, type SolutionSlug } from "@/config/landing-solutions";
import { trackLandingGoal } from "@/lib/landing-analytics";

interface LandingHeaderProps {
  currentSlug?: SolutionSlug;
}

export function LandingHeader({ currentSlug }: LandingHeaderProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [solutionsOpen, setSolutionsOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-[#e5e5e5] bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Logo size="sm" href="/" />

        <nav className="hidden items-center gap-6 md:flex" aria-label="Основная навигация">
          <div
            className="relative"
            onMouseEnter={() => setSolutionsOpen(true)}
            onMouseLeave={() => setSolutionsOpen(false)}
          >
            <button
              type="button"
              onClick={() => setSolutionsOpen((v) => !v)}
              aria-expanded={solutionsOpen}
              className="inline-flex items-center gap-1 py-2 text-[13px] font-medium text-[#666666] transition-colors duration-150 hover:text-[#111111]"
            >
              Направления
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {solutionsOpen && (
              <div className="absolute left-0 top-full w-80 rounded-[12px] border border-[#e5e5e5] bg-white p-2 shadow-sm">
                {SOLUTION_LIST.map((sol) => {
                  const active = currentSlug === sol.slug;
                  return (
                    <Link
                      key={sol.slug}
                      href={`/solutions/${sol.slug}`}
                      onClick={() => setSolutionsOpen(false)}
                      className={`block rounded-[8px] px-3 py-2.5 transition-colors duration-150 ${
                        active ? "bg-[#fbfbfb] text-[#4a38f5]" : "hover:bg-[#fbfbfb]"
                      }`}
                    >
                      <div className="text-[13px] font-medium text-[#111111]">{sol.navLabel}</div>
                      <div className="mt-0.5 text-xs text-[#666666]">{sol.navDescription}</div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          <Link
            href={currentSlug ? "/#process" : "#process"}
            className="text-[13px] font-medium text-[#666666] transition-colors duration-150 hover:text-[#111111]"
          >
            Как работаем
          </Link>
          <Link
            href={currentSlug ? "/#modules" : "#modules"}
            className="text-[13px] font-medium text-[#666666] transition-colors duration-150 hover:text-[#111111]"
          >
            Платформа
          </Link>
          <Link
            href="#packages"
            className="text-[13px] font-medium text-[#666666] transition-colors duration-150 hover:text-[#111111]"
          >
            Форматы и цены
          </Link>
          <Link
            href="#comparison"
            className="text-[13px] font-medium text-[#666666] transition-colors duration-150 hover:text-[#111111]"
          >
            Сравнение
          </Link>
          <Link
            href="#faq"
            className="text-[13px] font-medium text-[#666666] transition-colors duration-150 hover:text-[#111111]"
          >
            FAQ
          </Link>
        </nav>

        <div className="flex items-center gap-2 sm:gap-3">
          <Link
            href="/login"
            className="hidden min-h-[36px] items-center gap-1.5 px-2 text-[13px] font-medium text-[#666666] transition-colors duration-150 hover:text-[#111111] sm:inline-flex"
          >
            <LogIn className="h-3.5 w-3.5" />
            Войти
          </Link>

          <a
            href="#lead-form"
            onClick={() => trackLandingGoal("cta_audit_click", { source: "header" })}
            className="inline-flex h-9 items-center justify-center rounded-[8px] bg-[#4a38f5] px-3.5 text-[13px] font-medium text-white transition-colors duration-150 hover:bg-[#3d2ee0] active:scale-[0.98]"
          >
            Обсудить проект
          </a>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? "Закрыть меню" : "Открыть меню"}
            aria-expanded={mobileOpen}
            className="inline-flex h-11 w-11 items-center justify-center rounded-[8px] border border-[#e5e5e5] text-[#111111] md:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="border-t border-[#e5e5e5] bg-white px-4 py-4 md:hidden">
          <div className="space-y-1">
            <div className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-[#888888]">
              Направления внедрения
            </div>
            {SOLUTION_LIST.map((sol) => (
              <Link
                key={sol.slug}
                href={`/solutions/${sol.slug}`}
                onClick={() => setMobileOpen(false)}
                className="flex min-h-[44px] items-center rounded-[8px] px-3 text-sm font-medium text-[#111111] hover:bg-[#fbfbfb]"
              >
                {sol.navLabel}
              </Link>
            ))}
          </div>

          <div className="mt-3 space-y-1 border-t border-[#e5e5e5] pt-3">
            <Link
              href={currentSlug ? "/#process" : "#process"}
              onClick={() => setMobileOpen(false)}
              className="flex min-h-[44px] items-center rounded-[8px] px-3 text-sm font-medium text-[#666666] hover:bg-[#fbfbfb]"
            >
              Как работаем
            </Link>
            <Link
              href={currentSlug ? "/#modules" : "#modules"}
              onClick={() => setMobileOpen(false)}
              className="flex min-h-[44px] items-center rounded-[8px] px-3 text-sm font-medium text-[#666666] hover:bg-[#fbfbfb]"
            >
              Платформа
            </Link>
            <Link
              href="#packages"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-[44px] items-center rounded-[8px] px-3 text-sm font-medium text-[#666666] hover:bg-[#fbfbfb]"
            >
              Форматы и цены
            </Link>
            <Link
              href="#comparison"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-[44px] items-center rounded-[8px] px-3 text-sm font-medium text-[#666666] hover:bg-[#fbfbfb]"
            >
              Сравнение
            </Link>
            <Link
              href="#faq"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-[44px] items-center rounded-[8px] px-3 text-sm font-medium text-[#666666] hover:bg-[#fbfbfb]"
            >
              Частые вопросы
            </Link>
            <Link
              href="/login"
              onClick={() => setMobileOpen(false)}
              className="flex min-h-[44px] items-center gap-2 rounded-[8px] px-3 text-sm font-medium text-[#111111] hover:bg-[#fbfbfb]"
            >
              <LogIn className="h-4 w-4" />
              Войти в портал клиента
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
