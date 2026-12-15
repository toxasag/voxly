import { LANDING_CONTACTS } from "@/config/landing-contacts";

export type CookieConsentValue = "all" | "essential";

export interface AttributionSnapshot {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  yclid?: string;
  gclid?: string;
  vkclid?: string;
  openstat?: string;
  referrer?: string;
  landing_variant?: string;
}

export interface StoredLeadSummary {
  name: string;
  contact: string;
  selectedFocus: string[];
  selectedContours: string[];
  teamSize: string;
  packageTier: string;
  packageLabel: string;
  setupPriceRub: number | null;
  monthlyPriceRub: number | null;
  landingVariant: string;
  submittedAt: string;
  deliveredMode: "webhook" | "local";
}

const COOKIE_CONSENT_KEY = "voxly_cookie_consent";
const ATTRIBUTION_KEY = "voxly_landing_attribution";
const LAST_LEAD_KEY = "voxly_last_lead";

type YmFn = (
  counterId: number,
  action: string,
  target: string,
  params?: Record<string, string | number | boolean>,
) => void;

function getYm(): YmFn | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { ym?: unknown }).ym;
  return typeof candidate === "function" ? (candidate as YmFn) : null;
}

export function readCookieConsent(): CookieConsentValue | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(COOKIE_CONSENT_KEY);
    return val === "all" || val === "essential" ? val : null;
  } catch {
    return null;
  }
}

export function writeCookieConsent(value: CookieConsentValue): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COOKIE_CONSENT_KEY, value);
    if (LANDING_CONTACTS.ymCounterId) {
      const flag = `disableYaCounter${LANDING_CONTACTS.ymCounterId}`;
      (window as unknown as Record<string, boolean>)[flag] = value === "essential";
    }
    window.dispatchEvent(new CustomEvent("voxly:cookie-consent-changed", { detail: value }));
  } catch {
    // ignore storage quota errors
  }
}

export function captureAttribution(landingVariant: string): AttributionSnapshot {
  if (typeof window === "undefined") return { landing_variant: landingVariant };

  const params = new URLSearchParams(window.location.search);
  const current: AttributionSnapshot = {
    utm_source: params.get("utm_source") || undefined,
    utm_medium: params.get("utm_medium") || undefined,
    utm_campaign: params.get("utm_campaign") || undefined,
    utm_content: params.get("utm_content") || undefined,
    utm_term: params.get("utm_term") || undefined,
    yclid: params.get("yclid") || undefined,
    gclid: params.get("gclid") || undefined,
    vkclid: params.get("vkclid") || undefined,
    openstat: params.get("_openstat") || undefined,
    referrer: document.referrer || undefined,
    landing_variant: landingVariant,
  };

  try {
    const rawPrev = window.sessionStorage.getItem(ATTRIBUTION_KEY);
    const prev: AttributionSnapshot = rawPrev ? (JSON.parse(rawPrev) as AttributionSnapshot) : {};
    const merged: AttributionSnapshot = {
      ...prev,
      ...Object.fromEntries(Object.entries(current).filter(([, v]) => v !== undefined)),
      landing_variant: landingVariant,
    };
    window.sessionStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(merged));
    return merged;
  } catch {
    return current;
  }
}

export function trackLandingGoal(
  goal: string,
  params?: Record<string, string | number | boolean>,
): void {
  if (typeof window === "undefined") return;
  const consent = readCookieConsent();
  if (consent === "essential") return;

  const rawId = LANDING_CONTACTS.ymCounterId;
  if (!rawId) return;
  const counterId = Number(rawId);
  if (!Number.isFinite(counterId) || counterId <= 0) return;

  const ym = getYm();
  if (ym) {
    ym(counterId, "reachGoal", goal, params);
  }
}

export interface SubmitLeadInput {
  name: string;
  contact: string;
  siteUrl: string;
  comment: string;
  selectedFocus: string[];
  selectedContours: string[];
  teamSize: string;
  packageTier: string;
  packageLabel: string;
  setupPriceRub: number | null;
  monthlyPriceRub: number | null;
  landingVariant: string;
  consentPd: boolean;
  consentMarketing: boolean;
  companyFax: string;
}

export async function submitLandingLead(
  input: SubmitLeadInput,
): Promise<{ ok: true; mode: "webhook" | "local" }> {
  // Строгое соблюдение 152-ФЗ: без явного согласия отправка не выполняется.
  if (!input.consentPd) {
    throw new Error("Необходимо согласие на обработку персональных данных");
  }

  // Honeypot: боты, заполнившие скрытое поле, получают тихий успех без отправки.
  if (input.companyFax.trim().length > 0) {
    return { ok: true, mode: "local" };
  }

  const attribution = captureAttribution(input.landingVariant);
  const idempotencyKey =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  let mode: "webhook" | "local" = "local";

  if (LANDING_CONTACTS.leadWebhookUrl) {
    const response = await fetch(LANDING_CONTACTS.leadWebhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: input.name,
        contact: input.contact,
        site_url: input.siteUrl || undefined,
        comment: input.comment || undefined,
        selected_focus: input.selectedFocus,
        selected_contours: input.selectedContours,
        team_size: input.teamSize,
        package_tier: input.packageTier,
        package_label: input.packageLabel,
        setup_price_rub: input.setupPriceRub,
        monthly_price_rub: input.monthlyPriceRub,
        consent_pd: input.consentPd,
        consent_marketing: input.consentMarketing,
        idempotency_key: idempotencyKey,
        ...attribution,
      }),
    });

    if (!response.ok) {
      throw new Error("Не удалось отправить заявку. Попробуйте ещё раз или напишите нам напрямую.");
    }
    mode = "webhook";
  }

  const summary: StoredLeadSummary = {
    name: input.name,
    contact: input.contact,
    selectedFocus: input.selectedFocus,
    selectedContours: input.selectedContours,
    teamSize: input.teamSize,
    packageTier: input.packageTier,
    packageLabel: input.packageLabel,
    setupPriceRub: input.setupPriceRub,
    monthlyPriceRub: input.monthlyPriceRub,
    landingVariant: input.landingVariant,
    submittedAt: new Date().toISOString(),
    deliveredMode: mode,
  };

  try {
    window.sessionStorage.setItem(LAST_LEAD_KEY, JSON.stringify(summary));
  } catch {
    // ignore storage errors
  }

  trackLandingGoal("lead_submit", {
    landing_variant: input.landingVariant,
    package_tier: input.packageTier,
    monthly_price_rub: input.monthlyPriceRub ?? 0,
    setup_price_rub: input.setupPriceRub ?? 0,
  });

  return { ok: true, mode };
}

export function readLastLeadSummary(): StoredLeadSummary | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(LAST_LEAD_KEY);
    return raw ? (JSON.parse(raw) as StoredLeadSummary) : null;
  } catch {
    return null;
  }
}
