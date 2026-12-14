"use client";

import { useEffect, useState } from "react";
import Script from "next/script";
import { LANDING_CONTACTS } from "@/config/landing-contacts";
import { readCookieConsent } from "@/lib/landing-analytics";

export function YandexMetrikaScript() {
  const [allowed, setAllowed] = useState(false);
  const counterId = LANDING_CONTACTS.ymCounterId;

  useEffect(() => {
    if (!counterId) return;
    const sync = () => {
      const consent = readCookieConsent();
      setAllowed(consent !== "essential");
    };
    sync();
    window.addEventListener("voxly:cookie-consent-changed", sync);
    return () => window.removeEventListener("voxly:cookie-consent-changed", sync);
  }, [counterId]);

  if (!counterId || !allowed) return null;

  const numericId = Number(counterId);
  if (!Number.isFinite(numericId) || numericId <= 0) return null;

  return (
    <Script id={`ym-init-${numericId}`} strategy="afterInteractive">
      {`
        (function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};
        m[i].l=1*new Date();
        for (var j = 0; j < document.scripts.length; j++) {if (document.scripts[j].src === r) { return; }}
        k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})
        (window, document, "script", "https://mc.yandex.ru/metrika/tag.js", "ym");
        ym(${numericId}, "init", { clickmap:true, trackLinks:true, accurateTrackBounce:true, webvisor:true });
      `}
    </Script>
  );
}
