"use client";

import { useState, useEffect } from "react";
import { Maximize2, Play, X } from "lucide-react";
import { trackLandingGoal } from "@/lib/landing-analytics";

export interface ShowcaseItem {
  id: string;
  label: string;
  type: "video" | "image";
  src: string;
  poster?: string;
  alt: string;
  caption: string;
}

export const DEFAULT_SHOWCASE_ITEMS: readonly ShowcaseItem[] = [
  {
    id: "inbox-ai",
    label: "Омни-чат и ИИ (видео)",
    type: "video",
    src: "/landing/hero-inbox-ai.mp4",
    poster: "/landing/hero-inbox-ai-poster.webp",
    alt: "Живой интерфейс входящих сообщений MAX, Telegram и онлайн-чата с ИИ-автопилотом",
    caption: "Входящие из MAX, Telegram, WhatsApp* и веб-чата с автоответом ИИ и переходом к воронке сделок",
  },
  {
    id: "deals",
    label: "Сделки CRM",
    type: "image",
    src: "/landing/screen-deals.webp",
    alt: "Канбан-доска сделок GETVOXLY со значками мессенджеров и суммами",
    caption: "Канбан сделок: видны мессенджеры клиента (MAX, TG, WA), ответственный и сумма сделки",
  },
  {
    id: "sc-workflow",
    label: "Наряд СЦ (видео)",
    type: "video",
    src: "/landing/sc-workflow.mp4",
    poster: "/landing/sc-workflow-poster.webp",
    alt: "Работа в заказе-наряде сервисного центра: статусы, работы, запчасти и финансы",
    caption: "Карточка заказа-наряда: смена этапов ремонта, списание работ/запчастей и экономика заказа",
  },
  {
    id: "warehouse",
    label: "Склад запчастей",
    type: "image",
    src: "/landing/screen-warehouse.webp",
    alt: "Партионный склад запчастей и каталог услуг GETVOXLY",
    caption: "Склад запчастей: остатки, резервы под наряды, закупочная стоимость и заявки поставщикам",
  },
  {
    id: "finance",
    label: "Финансы и P&L",
    type: "image",
    src: "/landing/screen-finance.webp",
    alt: "Отчёт о прибылях и убытках P&L, кассы и расчётный счёт",
    caption: "Кассы, расчётные счета, чистая прибыль по месяцам и себестоимость списанных партий FIFO",
  },
  {
    id: "analytics",
    label: "Сквозная аналитика",
    type: "image",
    src: "/landing/screen-analytics.webp",
    alt: "Дашборд сквозной аналитики выручки, чистой прибыли и ремонтов",
    caption: "Выручка, чистая прибыль, средний чек, закрытые заказы и серверные конверсии в Метрику",
  },
];

interface ProductShowcaseProps {
  items?: readonly ShowcaseItem[];
}

export function ProductShowcase({ items = DEFAULT_SHOWCASE_ITEMS }: ProductShowcaseProps) {
  const [activeId, setActiveId] = useState<string>(items[0]?.id ?? "inbox-ai");
  const [lightboxSrc, setLightboxSrc] = useState<{ src: string; alt: string } | null>(null);

  const activeItem = items.find((item) => item.id === activeId) ?? items[0];

  useEffect(() => {
    if (!lightboxSrc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxSrc(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [lightboxSrc]);

  if (!activeItem) return null;

  return (
    <div className="mt-10 rounded-[16px] border border-[#e5e5e5] bg-[#fbfbfb] p-3 sm:p-4">
      <div
        className="flex flex-wrap items-center gap-1.5 border-b border-[#e5e5e5] pb-3"
        role="tablist"
        aria-label="Экраны рабочего портала GETVOXLY"
      >
        {items.map((item) => {
          const isActive = item.id === activeItem.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => {
                setActiveId(item.id);
                trackLandingGoal("showcase_tab_click", { tab: item.id });
              }}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-xs font-medium transition-colors duration-150 sm:text-[13px] ${
                isActive
                  ? "bg-[#4a38f5] text-white"
                  : "border border-[#e5e5e5] bg-white text-[#666666] hover:border-[#cccccc] hover:text-[#111111]"
              }`}
            >
              {item.type === "video" && <Play className="h-3.5 w-3.5 shrink-0" />}
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="mt-3 overflow-hidden rounded-[12px] border border-[#e5e5e5] bg-white">
        <div className="flex items-center justify-between border-b border-[#e5e5e5] bg-[#fbfbfb] px-4 py-2 text-xs text-[#666666]">
          <span className="truncate">{activeItem.caption}</span>
          <div className="ml-3 flex shrink-0 items-center gap-2">
            <span className="hidden font-mono text-[11px] text-[#888888] sm:inline">
              Реальный интерфейс портала (данные обезличены)
            </span>
            {activeItem.type === "image" && (
              <button
                type="button"
                onClick={() => setLightboxSrc({ src: activeItem.src, alt: activeItem.alt })}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-[11px] font-medium text-[#111111] hover:bg-[#f5f5f5]"
              >
                <Maximize2 className="h-3 w-3" />
                Увеличить
              </button>
            )}
          </div>
        </div>

        <div className="relative aspect-[16/10] w-full bg-white">
          {activeItem.type === "video" ? (
            <video
              key={activeItem.src}
              src={activeItem.src}
              poster={activeItem.poster}
              controls
              playsInline
              muted
              preload="metadata"
              className="h-full w-full object-contain bg-white"
            />
          ) : (
            <button
              type="button"
              onClick={() => setLightboxSrc({ src: activeItem.src, alt: activeItem.alt })}
              className="block h-full w-full cursor-zoom-in focus:outline-none"
              aria-label={`Увеличить скриншот: ${activeItem.label}`}
            >
              <img
                src={activeItem.src}
                alt={activeItem.alt}
                className="h-full w-full object-contain"
                loading="eager"
              />
            </button>
          )}
        </div>
      </div>

      {lightboxSrc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setLightboxSrc(null)}
          role="dialog"
          aria-modal="true"
          aria-label={lightboxSrc.alt}
        >
          <div
            className="relative max-h-[90vh] max-w-6xl overflow-hidden rounded-[12px] border border-[#e5e5e5] bg-white p-2"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxSrc(null)}
              aria-label="Закрыть просмотр"
              className="absolute right-3 top-3 inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#e5e5e5] bg-white text-[#111111] shadow-sm hover:bg-[#f5f5f5]"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={lightboxSrc.src}
              alt={lightboxSrc.alt}
              className="max-h-[85vh] w-auto rounded-[8px] object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
