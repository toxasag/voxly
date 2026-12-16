"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { readCookieConsent, writeCookieConsent } from "@/lib/landing-analytics";

export function CookieBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const existing = readCookieConsent();
    if (!existing) {
      setVisible(true);
    }
  }, []);

  if (!visible) return null;

  return (
    <aside
      aria-label="Уведомление об использовании cookies"
      className="fixed bottom-3 left-3 right-3 z-40 rounded-[12px] border border-[#e5e5e5] bg-white/95 p-3 shadow-md backdrop-blur-sm sm:bottom-4 sm:left-auto sm:right-4 sm:max-w-xs"
    >
      <p className="text-[11px] leading-snug text-[#666666]">
        Используем технические cookies для работы сайта и аналитику спроса.{" "}
        <Link href="/legal/cookies" className="text-[#111111] underline">
          Подробнее
        </Link>
      </p>
      <div className="mt-2.5 flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            writeCookieConsent("all");
            setVisible(false);
          }}
          className="min-h-[34px] rounded-[8px] bg-[#4a38f5] px-3 text-xs font-semibold text-white hover:bg-[#3d2ee0]"
        >
          Принять все
        </button>
        <button
          type="button"
          onClick={() => {
            writeCookieConsent("essential");
            setVisible(false);
          }}
          className="min-h-[34px] rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] px-2.5 text-xs font-medium text-[#111111] hover:bg-[#f0f0f0]"
        >
          Только необходимые
        </button>
      </div>
    </aside>
  );
}
