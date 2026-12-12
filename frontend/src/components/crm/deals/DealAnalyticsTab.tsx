"use client";

import { useState } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Building2,
  Check,
  Clock,
  Compass,
  Copy,
  Cpu,
  ExternalLink,
  Globe,
  HardDrive,
  Laptop,
  Layers,
  Link2,
  MapPin,
  MessageCircle,
  Monitor,
  Navigation,
  Phone,
  Send,
  ShieldCheck,
  Smartphone,
  Tag,
  TrendingUp,
} from "lucide-react";
import { TagPill } from "@/components/ui/tag";
import { Skeleton } from "@/components/shared/Skeleton";
import { EmptyState } from "@/components/shared/EmptyState";
import { useContact } from "@/lib/api/use-contacts";
import type { DealDTO } from "@/lib/api/use-deals";
import { resolveSourceMetadata } from "@/lib/utils/source-metadata";
import { toast } from "sonner";

interface DealAnalyticsTabProps {
  deal: DealDTO;
}

interface PageHistoryItem {
  url: string;
  step?: number;
  time?: string;
}

interface DeviceInfoData {
  ip?: string;
  os?: string;
  browser?: string;
  screen?: string;
  platform?: string;
  timezone?: string;
  timezoneOffset?: number;
  language?: string;
  deviceType?: string;
  deviceMemory?: number;
  cpuCores?: number;
  maxTouchPoints?: number;
  canvasHash?: string;
  gpuRenderer?: string;
}

interface AttributionMatchMeta {
  method?: string;
  confidence?: number;
  delaySeconds?: number;
  sessionId?: string;
  matchedAt?: string;
  isPasted?: boolean;
  hasUrl?: boolean;
}

const ATTRIBUTION_METHOD_LABELS: Record<string, string> = {
  zw_token: "Невидимая метка",
  start_token: "Стартовый токен (/start)",
  lead_code: "Код лида",
  bot_start_user: "Старт бота (/start)",
  phone_exact: "Совпадение телефона",
  text_similarity: "Совпадение текста",
  name_time_window: "Совпадение имени + окно",
  time_window_unique: "Временное окно",
};

function formatDelayLabel(seconds: number | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "";
  if (seconds < 60) return `${seconds} сек`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem > 0 ? `${mins} мин ${rem} сек` : `${mins} мин`;
}

interface VisitorGeoData {
  ip?: string;
  country?: string;
  countryCode?: string;
  region?: string;
  city?: string;
  district?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  timezone?: string;
  isp?: string;
  sourceType?: "ip" | "gps" | "hybrid" | "local" | "unknown";
  provider?: string;
  resolvedAt?: string;
  mapUrl?: string;
}

function CopyableValue({
  value,
  label,
  mono = true,
}: {
  value: string;
  label?: string;
  mono?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(value);
    setCopied(true);
    toast.success(label ? `${label} скопирован` : "Скопировано в буфер");
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex items-center gap-1.5 group">
      <span
        className={`truncate ${mono ? "font-mono tabular-nums text-xs" : "text-[13px]"} text-[#111111]`}
        title={value}
      >
        {value}
      </span>
      <button
        type="button"
        onClick={handleCopy}
        className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity p-1 text-[#888888] hover:text-[#111111] rounded hover:bg-black/[0.04]"
        title="Копировать"
      >
        {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}

export function DealAnalyticsTab({ deal }: DealAnalyticsTabProps) {
  const contactQuery = useContact(deal.contactId);

  if (contactQuery.isLoading) {
    return (
      <div className="p-4 space-y-4">
        <Skeleton className="h-28 w-full rounded-[8px]" />
        <Skeleton className="h-44 w-full rounded-[8px]" />
        <Skeleton className="h-36 w-full rounded-[8px]" />
      </div>
    );
  }

  const dealFields = (deal.customFields ?? {}) as Record<string, unknown>;
  const contactFields = ((contactQuery.data?.customFields ?? {}) as Record<string, unknown>);
  const dealSourceMeta = (deal.sourceMetadata ?? {}) as Record<string, unknown>;
  const resolvedDealMeta = resolveSourceMetadata({
    sourceMetadata: deal.sourceMetadata,
    customFields: deal.customFields,
    createdAt: deal.createdAt,
  });
  const resolvedContactMeta = contactQuery.data
    ? resolveSourceMetadata({
        sourceMetadata: contactQuery.data.sourceMetadata,
        customFields: contactQuery.data.customFields,
        createdAt: contactQuery.data.createdAt,
      })
    : null;

  // Объединяем поля: приоритет отдаётся данным сделки, если в сделке нет — берём из контакта
  const mergedFields: Record<string, unknown> = {
    ...contactFields,
    ...dealFields,
  };

  // 1. Источник заявки
  const pageUrl =
    (mergedFields.page_url as string | undefined) ||
    (mergedFields.last_page_url as string | undefined) ||
    (mergedFields.pageUrl as string | undefined) ||
    resolvedDealMeta.page.url ||
    resolvedContactMeta?.page.url ||
    undefined;
  const referrer =
    (mergedFields.referrer as string | undefined) ||
    resolvedDealMeta.referrer ||
    resolvedContactMeta?.referrer ||
    undefined;
  const visitCount =
    typeof mergedFields.visit_count === "number"
      ? mergedFields.visit_count
      : typeof mergedFields.visitCount === "number"
        ? mergedFields.visitCount
        : resolvedDealMeta.visitCount ?? resolvedContactMeta?.visitCount;
  const pageHistory = (Array.isArray(mergedFields.page_history) ? mergedFields.page_history : Array.isArray(mergedFields.pageHistory) ? mergedFields.pageHistory : []) as PageHistoryItem[];
  const webchatVisitorId = (mergedFields.webchat_visitor_id as string | undefined) || (mergedFields.visitorId as string | undefined);

  // Канал поступления
  const dealTitleLower = (deal?.title || "").toLowerCase();
  const channel =
    contactQuery.data?.channel ||
    (dealSourceMeta.channel === "site"
      ? "site"
      : dealTitleLower.includes("webchat") || dealTitleLower.includes("онлайн-чат")
        ? "webchat"
        : "unknown");

  // 2. UTM-метки (поддерживаем как customFields.utm_tags, так и плоский sourceMetadata сайта)
  const utmTags = {
    ...(resolvedContactMeta?.utm ?? {}),
    ...resolvedDealMeta.utm,
  } as Record<string, string>;

  // 3. Рекламные идентификаторы
  const clickIds = {
    ...(resolvedContactMeta?.clickIds ?? {}),
    ...resolvedDealMeta.clickIds,
  } as Record<string, string>;

  // 4. Счётчики аналитики
  const ymUid =
    (mergedFields.ym_uid as string | undefined) ||
    (mergedFields.ymUid as string | undefined) ||
    resolvedDealMeta.analytics.ymUid ||
    resolvedContactMeta?.analytics.ymUid;
  const yandexuid =
    (mergedFields.yandexuid as string | undefined) ||
    resolvedDealMeta.analytics.yandexuid ||
    resolvedContactMeta?.analytics.yandexuid;
  const gaId =
    (mergedFields.ga_id as string | undefined) ||
    (mergedFields.gaId as string | undefined) ||
    resolvedDealMeta.analytics.gaId ||
    resolvedContactMeta?.analytics.gaId;
  const fbId =
    (mergedFields.fb_id as string | undefined) ||
    (mergedFields.fbId as string | undefined) ||
    resolvedDealMeta.analytics.fbId ||
    resolvedContactMeta?.analytics.fbId;
  const tmrLvid =
    (mergedFields.tmr_lvid as string | undefined) ||
    (mergedFields.tmrLvid as string | undefined) ||
    resolvedDealMeta.analytics.tmrLvid ||
    resolvedContactMeta?.analytics.tmrLvid;
  const deviceFingerprint = (mergedFields.device_fingerprint as string | undefined) || (mergedFields.deviceFingerprint as string | undefined);

  // 5. Данные устройства
  const rawDeviceInfo = (
    typeof dealFields.device_info === "object" && dealFields.device_info !== null
      ? dealFields.device_info
      : typeof contactFields.device_info === "object" && contactFields.device_info !== null
        ? contactFields.device_info
        : {}
  ) as DeviceInfoData;

  // 6. Геолокация и адрес посетителя
  const rawGeo = (
    dealFields.geo && typeof dealFields.geo === "object"
      ? dealFields.geo
      : contactFields.geo && typeof contactFields.geo === "object"
        ? contactFields.geo
        : deal.sourceMetadata && typeof deal.sourceMetadata === "object" && (deal.sourceMetadata as Record<string, unknown>).geo
          ? (deal.sourceMetadata as Record<string, unknown>).geo
          : contactQuery.data?.sourceMetadata && typeof contactQuery.data.sourceMetadata === "object" && (contactQuery.data.sourceMetadata as Record<string, unknown>).geo
            ? (contactQuery.data.sourceMetadata as Record<string, unknown>).geo
            : undefined
  ) as VisitorGeoData | undefined;

  const geoLat = rawGeo?.latitude !== undefined && rawGeo.latitude !== null ? Number(rawGeo.latitude) : NaN;
  const geoLon = rawGeo?.longitude !== undefined && rawGeo.longitude !== null ? Number(rawGeo.longitude) : NaN;
  const hasValidCoords = Number.isFinite(geoLat) && Number.isFinite(geoLon);

  const rawAttributionMatch = (
    dealFields.attribution_match && typeof dealFields.attribution_match === "object"
      ? dealFields.attribution_match
      : dealSourceMeta.attribution_match && typeof dealSourceMeta.attribution_match === "object"
        ? dealSourceMeta.attribution_match
        : undefined
  ) as AttributionMatchMeta | undefined;

  const hasAnyAnalytics =
    Boolean(pageUrl) ||
    Boolean(referrer) ||
    Boolean(ymUid) ||
    Boolean(gaId) ||
    Boolean(yandexuid) ||
    Boolean(webchatVisitorId) ||
    Boolean(deviceFingerprint) ||
    Boolean(rawGeo) ||
    Boolean(rawAttributionMatch) ||
    Object.keys(utmTags).length > 0 ||
    Object.keys(clickIds).length > 0 ||
    Boolean(rawDeviceInfo.ip || rawDeviceInfo.os || rawDeviceInfo.browser);

  if (!hasAnyAnalytics) {
    return (
      <div className="p-6">
        <EmptyState
          icon={BarChart3}
          title="Аналитические данные отсутствуют"
          description="Сделка была создана вручную менеджером или через внешний канал без веб-трекинга."
        />
      </div>
    );
  }

  // Извлечение чистого домена сайта
  let originDomain = "";
  if (pageUrl) {
    try {
      originDomain = new URL(pageUrl).hostname;
    } catch {
      originDomain = pageUrl;
    }
  }

  // Определение реферера для человека
  let referrerLabel = "Прямой заход (без реферера)";
  let isDirect = true;
  if (referrer && referrer.trim().length > 0) {
    isDirect = false;
    try {
      const refUrl = new URL(referrer);
      if (refUrl.hostname.includes("yandex")) referrerLabel = `Яндекс (${refUrl.hostname})`;
      else if (refUrl.hostname.includes("google")) referrerLabel = `Google (${refUrl.hostname})`;
      else if (refUrl.hostname.includes("vk.com")) referrerLabel = `ВКонтакте (${refUrl.hostname})`;
      else if (refUrl.hostname.includes("t.me")) referrerLabel = `Telegram (${refUrl.hostname})`;
      else referrerLabel = refUrl.hostname;
    } catch {
      referrerLabel = referrer;
    }
  }

  return (
    <div className="p-4 space-y-4 text-[13px] text-[#111111]">
      {/* 1. Блок: Источник заявки и сайт */}
      <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 shadow-2xs space-y-3">
        <div className="flex items-center justify-between border-b border-[#f0f0f0] pb-2.5">
          <div className="flex items-center gap-2 font-medium text-[#111111]">
            <Compass className="w-4 h-4 text-[#4a38f5]" />
            <span>Источник заявки</span>
          </div>
          <div className="flex items-center gap-2">
            {channel === "webchat" || channel === "phone" ? (
              <TagPill color="sky">
                <span className="flex items-center gap-1">
                  <MessageCircle className="w-3 h-3" /> Онлайн-чат
                </span>
              </TagPill>
            ) : channel === "telegram" ? (
              <TagPill color="sky">
                <span className="flex items-center gap-1">
                  <Send className="w-3 h-3" /> Telegram
                </span>
              </TagPill>
            ) : channel === "whatsapp" ? (
              <TagPill color="emerald">
                <span className="flex items-center gap-1">
                  <Phone className="w-3 h-3" /> WhatsApp
                </span>
              </TagPill>
            ) : channel === "web_form" || channel === "site" || dealSourceMeta.channel === "site" ? (
              <TagPill color="violet">
                <span className="flex items-center gap-1">
                  <Globe className="w-3 h-3" /> Форма на сайте
                </span>
              </TagPill>
            ) : (
              <TagPill color="slate">{channel}</TagPill>
            )}
            {visitCount !== undefined && visitCount > 0 && (
              <span className="text-xs text-[#666666] bg-[#f5f5f5] px-2 py-0.5 rounded-[4px]">
                {visitCount === 1 ? "1 визит" : `${visitCount} визита(-ов)`}
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          {rawAttributionMatch && (
            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[#e5e5e5] bg-[#fbfbfb] px-3 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <Link2 className="w-3.5 h-3.5 text-[#4a38f5] shrink-0" />
                <span className="text-xs font-medium text-[#111111]">
                  Склейка с сайтом:{" "}
                  {ATTRIBUTION_METHOD_LABELS[rawAttributionMatch.method || ""] ||
                    rawAttributionMatch.method ||
                    "Автоматически"}
                </span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                {typeof rawAttributionMatch.confidence === "number" && (
                  <TagPill color="emerald">
                    {Math.round(rawAttributionMatch.confidence * 100)}% уверенность
                  </TagPill>
                )}
                {typeof rawAttributionMatch.delaySeconds === "number" && (
                  <span className="font-mono tabular-nums text-[11px] text-[#666666] bg-white border border-[#e5e5e5] px-2 py-0.5 rounded-[4px]">
                    переход за {formatDelayLabel(rawAttributionMatch.delaySeconds)}
                  </span>
                )}
              </div>
            </div>
          )}
          {pageUrl && (
            <div className="space-y-1">
              <span className="text-xs text-[#666666] font-medium flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#888888]" /> Сайт обращения
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={pageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[#4a38f5] hover:underline flex items-center gap-1 truncate"
                >
                  {originDomain || pageUrl}
                  <ExternalLink className="w-3 h-3 flex-shrink-0" />
                </a>
              </div>
              <div className="text-xs text-[#888888] truncate pt-0.5" title={pageUrl}>
                <CopyableValue value={pageUrl} label="URL страницы" />
              </div>
            </div>
          )}

          <div className="space-y-1">
            <span className="text-xs text-[#666666] font-medium flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-[#888888]" /> Откуда пришёл (Referrer)
            </span>
            <div className="flex items-center gap-2">
              <span className={`text-[13px] ${isDirect ? "text-[#666666]" : "text-[#111111] font-medium"}`}>
                {referrerLabel}
              </span>
            </div>
            {referrer && !isDirect && (
              <div className="text-xs text-[#888888] truncate pt-0.5">
                <CopyableValue value={referrer} label="Полный URL реферера" />
              </div>
            )}
          </div>
        </div>

        {/* История переходов внутри сайта */}
        {pageHistory.length > 0 && (
          <div className="pt-2 border-t border-[#f0f0f0] space-y-1.5">
            <span className="text-xs text-[#666666] font-medium flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#888888]" /> История навигации по сайту ({pageHistory.length})
            </span>
            <div className="space-y-1 bg-[#fafafa] p-2.5 rounded-[6px] border border-[#f0f0f0] max-h-36 overflow-y-auto">
              {pageHistory.map((h, idx) => (
                <div key={idx} className="flex items-center gap-2 text-xs text-[#666666]">
                  <span className="text-[11px] font-mono text-[#888888] w-5 text-right">
                    #{h.step || idx + 1}
                  </span>
                  {h.time && <span className="font-mono text-[#888888] text-[11px]">{h.time}</span>}
                  <ArrowRight className="w-3 h-3 text-[#cccccc] flex-shrink-0" />
                  <span className="text-[#111111] truncate font-mono text-[11.5px]" title={h.url}>
                    {h.url}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 2. Блок: Геолокация и адрес посетителя */}
      {rawGeo ? (
        <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-[#f0f0f0] pb-2.5">
            <div className="flex items-center gap-2 font-medium text-[#111111]">
              <MapPin className="w-4 h-4 text-[#4a38f5]" />
              <span>Геолокация и адрес посетителя</span>
            </div>
            <div className="flex items-center gap-2">
              {rawGeo.sourceType === "gps" ? (
                <TagPill color="emerald">
                  <span className="flex items-center gap-1">
                    <Navigation className="w-3 h-3" /> Точный GPS
                    {rawGeo.accuracy ? ` (±${rawGeo.accuracy} м)` : ""}
                  </span>
                </TagPill>
              ) : rawGeo.sourceType === "local" ? (
                <TagPill color="slate">
                  <span className="flex items-center gap-1">Локальная сеть</span>
                </TagPill>
              ) : (
                <TagPill color="sky">
                  <span className="flex items-center gap-1">
                    <Globe className="w-3 h-3" /> IP-геолокация
                  </span>
                </TagPill>
              )}
              {rawGeo.provider && (
                <span className="text-[11px] font-mono text-[#888888] bg-[#f5f5f5] px-1.5 py-0.5 rounded-[3px]">
                  {rawGeo.provider}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="space-y-1">
              <span className="text-xs text-[#666666] font-medium flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-[#888888]" /> Город и регион
              </span>
              <p className="font-medium text-[#111111]">
                {[
                  rawGeo.city,
                  rawGeo.region && rawGeo.region !== rawGeo.city ? rawGeo.region : null,
                  rawGeo.country ? `${rawGeo.country}${rawGeo.countryCode ? ` (${rawGeo.countryCode})` : ""}` : null,
                ]
                  .filter(Boolean)
                  .join(", ") || "Не определен"}
              </p>
            </div>

            <div className="space-y-1">
              <span className="text-xs text-[#666666] font-medium flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#888888]" /> Физический адрес
              </span>
              <div>
                <CopyableValue
                  value={rawGeo.address || [rawGeo.city, rawGeo.country].filter(Boolean).join(", ") || "Приблизительная зона IP"}
                  label="Адрес"
                  mono={false}
                />
              </div>
            </div>

            {(rawGeo.ip || rawGeo.isp) && (
              <div className="space-y-1">
                <span className="text-xs text-[#666666] font-medium flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-[#888888]" /> Сеть / Провайдер (ISP)
                </span>
                <div className="flex items-center gap-1.5 truncate">
                  {rawGeo.isp && <span className="font-medium text-[#111111] truncate">{rawGeo.isp}</span>}
                  {rawGeo.ip && (
                    <span className="font-mono text-xs text-[#666666] shrink-0">
                      ({rawGeo.ip})
                    </span>
                  )}
                </div>
              </div>
            )}

            {rawGeo.timezone && (
              <div className="space-y-1">
                <span className="text-xs text-[#666666] font-medium flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#888888]" /> Часовой пояс геолокации
                </span>
                <p className="font-medium text-[#111111] truncate">{rawGeo.timezone}</p>
              </div>
            )}

            {hasValidCoords && (
              <div className="space-y-1 md:col-span-2">
                <span className="text-xs text-[#666666] font-medium flex items-center gap-1.5">
                  <Navigation className="w-3.5 h-3.5 text-[#888888]" /> Географические координаты
                </span>
                <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                  <CopyableValue
                    value={`Широта: ${geoLat.toFixed(5)}, Долгота: ${geoLon.toFixed(5)}`}
                    label="Координаты"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={`https://yandex.ru/maps/?pt=${geoLon},${geoLat}&z=15&l=map`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-[4px] border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-xs font-medium text-[#4a38f5] transition-colors hover:border-[#cccccc] hover:bg-white hover:underline"
                    >
                      Яндекс.Карты <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={`https://www.google.com/maps?q=${geoLat},${geoLon}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-[4px] border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-xs font-medium text-[#111111] transition-colors hover:border-[#cccccc] hover:bg-white hover:underline"
                    >
                      Google Maps <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href={`https://www.openstreetmap.org/?mlat=${geoLat}&mlon=${geoLon}#map=16/${geoLat}/${geoLon}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-[4px] border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-xs font-medium text-[#666666] transition-colors hover:border-[#cccccc] hover:bg-white hover:underline"
                    >
                      OSM <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-[#f0f0f0] pb-2.5">
            <div className="flex items-center gap-2 font-medium text-[#111111]">
              <MapPin className="w-4 h-4 text-[#888888]" />
              <span>Геолокация и адрес посетителя</span>
            </div>
            <TagPill color="slate">Нет данных</TagPill>
          </div>
          <div className="py-2 text-xs text-[#888888]">
            Геолокационные данные не зафиксированы (посетитель не передал координаты или IP скрыт).
          </div>
        </div>
      )}

      {/* 3. Блок: UTM-метки и рекламные кампании */}
      <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 shadow-2xs space-y-3">
        <div className="flex items-center justify-between border-b border-[#f0f0f0] pb-2.5">
          <div className="flex items-center gap-2 font-medium text-[#111111]">
            <Tag className="w-4 h-4 text-[#4a38f5]" />
            <span>UTM-метки и реклама</span>
          </div>
          {Object.keys(utmTags).length > 0 ? (
            <TagPill color="emerald">Метки зафиксированы</TagPill>
          ) : (
            <TagPill color="slate">Прямой переход без меток</TagPill>
          )}
        </div>

        {Object.keys(utmTags).length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1">
              <span className="text-[11px] text-[#666666] font-medium uppercase tracking-wider">utm_source (Источник)</span>
              <div className="font-medium text-[#111111]">
                {utmTags.utm_source ? (
                  <CopyableValue value={utmTags.utm_source} label="utm_source" mono={false} />
                ) : (
                  <span className="text-[#888888]">—</span>
                )}
              </div>
            </div>

            <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1">
              <span className="text-[11px] text-[#666666] font-medium uppercase tracking-wider">utm_medium (Канал)</span>
              <div className="font-medium text-[#111111]">
                {utmTags.utm_medium ? (
                  <CopyableValue value={utmTags.utm_medium} label="utm_medium" mono={false} />
                ) : (
                  <span className="text-[#888888]">—</span>
                )}
              </div>
            </div>

            <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1">
              <span className="text-[11px] text-[#666666] font-medium uppercase tracking-wider">utm_campaign (Кампания)</span>
              <div className="font-medium text-[#111111]">
                {utmTags.utm_campaign ? (
                  <CopyableValue value={utmTags.utm_campaign} label="utm_campaign" mono={false} />
                ) : (
                  <span className="text-[#888888]">—</span>
                )}
              </div>
            </div>

            <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1">
              <span className="text-[11px] text-[#666666] font-medium uppercase tracking-wider">utm_term (Ключевое слово)</span>
              <div className="font-medium text-[#111111]">
                {utmTags.utm_term ? (
                  <CopyableValue value={utmTags.utm_term} label="utm_term" mono={false} />
                ) : (
                  <span className="text-[#888888]">—</span>
                )}
              </div>
            </div>

            {utmTags.utm_content && (
              <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1 md:col-span-2">
                <span className="text-[11px] text-[#666666] font-medium uppercase tracking-wider">utm_content (Содержание)</span>
                <div className="font-medium text-[#111111]">
                  <CopyableValue value={utmTags.utm_content} label="utm_content" mono={false} />
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="text-xs text-[#666666] bg-[#fafafa] p-3 rounded-[6px] border border-[#f0f0f0]">
            Посетитель зашёл без рекламных UTM-параметров (органический поиск, прямая ссылка, закладка или внутренний переход).
          </div>
        )}

        {/* Рекламные идентификаторы клика (Click IDs) */}
        {Object.keys(clickIds).length > 0 && (
          <div className="pt-2 border-t border-[#f0f0f0] space-y-2">
            <span className="text-xs text-[#666666] font-medium flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#888888]" /> Рекламные идентификаторы клика
            </span>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {Object.entries(clickIds).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between bg-[#fafafa] px-2.5 py-1.5 rounded-[6px] border border-[#f0f0f0] text-xs">
                  <span className="font-mono text-[#666666] font-medium">{k}:</span>
                  <CopyableValue value={String(v)} label={k} />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. Блок: Счётчики и системы веб-аналитики */}
      <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 shadow-2xs space-y-3">
        <div className="flex items-center justify-between border-b border-[#f0f0f0] pb-2.5">
          <div className="flex items-center gap-2 font-medium text-[#111111]">
            <BarChart3 className="w-4 h-4 text-[#4a38f5]" />
            <span>Счётчики и идентификаторы веб-аналитики</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          {ymUid && (
            <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#666666] font-medium">Яндекс.Метрика ClientID (ym_uid)</span>
                <span className="text-[10px] bg-[#fefce8] text-[#854d0e] border border-[#fef08a] px-1.5 py-0.5 rounded-[3px]">
                  Яндекс
                </span>
              </div>
              <CopyableValue value={ymUid} label="YM ClientID" />
              <p className="text-[11px] text-[#888888] pt-0.5">
                Уникальный ID посетителя в Яндекс.Метрике (для сквозной аналитики и офлайн-конверсий).
              </p>
            </div>
          )}

          {yandexuid && (
            <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1">
              <span className="text-xs text-[#666666] font-medium">Яндекс Браузер / Passport (yandexuid)</span>
              <CopyableValue value={yandexuid} label="yandexuid" />
              <p className="text-[11px] text-[#888888] pt-0.5">
                Идентификатор профиля Яндекс (cookie yandexuid).
              </p>
            </div>
          )}

          {gaId && (
            <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[#666666] font-medium">Google Analytics ClientID (ga_id)</span>
                <span className="text-[10px] bg-sky-50 text-sky-700 border border-sky-200 px-1.5 py-0.5 rounded-[3px]">
                  Google
                </span>
              </div>
              <CopyableValue value={gaId} label="GA ClientID" />
            </div>
          )}

          {tmrLvid && (
            <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1">
              <span className="text-xs text-[#666666] font-medium">Top.Mail.ru (tmr_lvid)</span>
              <CopyableValue value={tmrLvid} label="Top.Mail.ru" />
            </div>
          )}

          {webchatVisitorId && (
            <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1">
              <span className="text-xs text-[#666666] font-medium">ID сессии чата (Visitor ID)</span>
              <CopyableValue value={webchatVisitorId} label="Visitor ID" />
            </div>
          )}

          {deviceFingerprint && (
            <div className="bg-[#fafafa] rounded-[6px] p-2.5 border border-[#f0f0f0] space-y-1">
              <span className="text-xs text-[#666666] font-medium">Цифровой отпечаток браузера</span>
              <CopyableValue value={deviceFingerprint} label="Fingerprint" />
            </div>
          )}
        </div>
      </div>

      {/* 4. Блок: Технический контекст устройства */}
      <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 shadow-2xs space-y-3">
        <div className="flex items-center justify-between border-b border-[#f0f0f0] pb-2.5">
          <div className="flex items-center gap-2 font-medium text-[#111111]">
            <Monitor className="w-4 h-4 text-[#4a38f5]" />
            <span>Технический контекст и устройство</span>
          </div>
          {rawDeviceInfo.deviceType && (
            <TagPill color="sky">
              <span className="flex items-center gap-1">
                {rawDeviceInfo.deviceType === "mobile" ? (
                  <Smartphone className="w-3 h-3" />
                ) : (
                  <Laptop className="w-3 h-3" />
                )}
                {rawDeviceInfo.deviceType === "mobile"
                  ? "Мобильное"
                  : rawDeviceInfo.deviceType === "tablet"
                    ? "Планшет"
                    : "Десктоп"}
              </span>
            </TagPill>
          )}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1">
          {rawDeviceInfo.ip && (
            <div className="space-y-0.5">
              <span className="text-xs text-[#666666]">IP-адрес</span>
              <div>
                <CopyableValue value={rawDeviceInfo.ip} label="IP-адрес" />
              </div>
            </div>
          )}

          {rawDeviceInfo.os && (
            <div className="space-y-0.5">
              <span className="text-xs text-[#666666]">ОС / Платформа</span>
              <p className="font-medium text-[#111111] truncate">
                {rawDeviceInfo.os} {rawDeviceInfo.platform ? `(${rawDeviceInfo.platform})` : ""}
              </p>
            </div>
          )}

          {rawDeviceInfo.browser && (
            <div className="space-y-0.5">
              <span className="text-xs text-[#666666]">Браузер</span>
              <p className="font-medium text-[#111111] truncate">{rawDeviceInfo.browser}</p>
            </div>
          )}

          {rawDeviceInfo.screen && (
            <div className="space-y-0.5">
              <span className="text-xs text-[#666666]">Экран</span>
              <p className="font-mono text-xs text-[#111111] tabular-nums">{rawDeviceInfo.screen}</p>
            </div>
          )}

          {rawDeviceInfo.timezone && (
            <div className="space-y-0.5">
              <span className="text-xs text-[#666666] flex items-center gap-1">
                <Clock className="w-3 h-3 text-[#888888]" /> Часовой пояс
              </span>
              <p className="font-medium text-[#111111] truncate">{rawDeviceInfo.timezone}</p>
            </div>
          )}

          {rawDeviceInfo.language && (
            <div className="space-y-0.5">
              <span className="text-xs text-[#666666]">Язык системы</span>
              <p className="font-medium text-[#111111] truncate">{rawDeviceInfo.language}</p>
            </div>
          )}

          {rawDeviceInfo.cpuCores !== undefined && (
            <div className="space-y-0.5">
              <span className="text-xs text-[#666666] flex items-center gap-1">
                <Cpu className="w-3 h-3 text-[#888888]" /> Процессор
              </span>
              <p className="font-mono text-xs text-[#111111] tabular-nums">{rawDeviceInfo.cpuCores} ядер</p>
            </div>
          )}

          {rawDeviceInfo.deviceMemory !== undefined && (
            <div className="space-y-0.5">
              <span className="text-xs text-[#666666] flex items-center gap-1">
                <HardDrive className="w-3 h-3 text-[#888888]" /> ОЗУ
              </span>
              <p className="font-mono text-xs text-[#111111] tabular-nums">~{rawDeviceInfo.deviceMemory} ГБ</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
