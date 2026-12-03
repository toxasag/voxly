"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Guard } from "@/components/shared/Guard";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import {
  useDeleteWebsiteScan,
  useRescanWebsite,
  useStartWebsiteScan,
  useWebsiteScans,
  type TenantWebsiteScanDTO,
} from "@/lib/api/use-website-scans";

function getQualityMeta(site: TenantWebsiteScanDTO): {
  label: string;
  colorClass: string;
  recommendation: string;
} {
  if (site.status === "scanning") {
    return {
      label: "Сканирование...",
      colorClass: "text-[#4a38f5]",
      recommendation: "Идёт обход страниц сайта и анализ структуры контента. Данные обновятся автоматически.",
    };
  }
  if (site.status === "failed") {
    return {
      label: "Ошибка",
      colorClass: "text-rose-600",
      recommendation: site.error_message || "Не удалось получить данные с сайта. Проверьте доступность URL и повторите сканирование.",
    };
  }
  if (site.pages_scanned === 0) {
    return {
      label: "Нет данных",
      colorClass: "text-[#888888]",
      recommendation: "Запустите сканирование сайта, чтобы собрать страницы, структуру контента и статистику для базы знаний.",
    };
  }
  if (site.pages_with_content >= 20) {
    return {
      label: "Отлично",
      colorClass: "text-emerald-600",
      recommendation: "Отличные данные! Можно создать очень подробный профиль компании и обучить ИИ-агента.",
    };
  }
  if (site.pages_with_content >= 5) {
    return {
      label: "Хорошо",
      colorClass: "text-emerald-600",
      recommendation: "Хорошая база страниц. Запустите полное ИИ-пересканирование, чтобы охватить больше разделов сайта.",
    };
  }
  return {
    label: "Базовый",
    colorClass: "text-amber-700",
    recommendation: "Найдено немного текстовых страниц. Попробуйте полное ИИ-пересканирование или добавьте документы в базу знаний вручную.",
  };
}

function pluralPages(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return "страница";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "страницы";
  return "страниц";
}

function formatScanDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ProgressRow({
  label,
  valueText,
  percent,
  hint,
}: {
  label: string;
  valueText: string;
  percent: number;
  hint?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span className="font-medium text-[#111111]">{label}</span>
        <span className="font-mono text-xs font-medium text-[#111111] tabular-nums">{valueText}</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-[#f0f0f0]">
        <div
          className="h-full rounded-full bg-[#4a38f5] transition-all duration-300"
          style={{ width: `${clamped}%` }}
        />
      </div>
      {hint && <p className="text-xs text-[#666666]">{hint}</p>}
    </div>
  );
}

export default function WebsiteScanPage() {
  const { data: sites, isLoading, error } = useWebsiteScans();
  const startScan = useStartWebsiteScan();
  const rescanSite = useRescanWebsite();
  const deleteScan = useDeleteWebsiteScan();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newUrl, setNewUrl] = useState("");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const siteList = sites ?? [];

  useEffect(() => {
    if (siteList.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !siteList.some((s) => s.id === selectedId)) {
      setSelectedId(siteList[0]?.id ?? null);
    }
  }, [siteList, selectedId]);

  const activeSite = useMemo(
    () => siteList.find((s) => s.id === selectedId) ?? siteList[0] ?? null,
    [siteList, selectedId],
  );

  const handleAddAndScan = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newUrl.trim();
    if (!trimmed) {
      toast.error("Введите адрес сайта");
      return;
    }
    try {
      const created = await startScan.mutateAsync({ url: trimmed, mode: "standard" });
      setNewUrl("");
      setSelectedId(created.id);
      toast.success(`Сканирование ${created.domain} запущено`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось запустить сканирование");
    }
  };

  const handleRescan = async (mode: "standard" | "full") => {
    if (!activeSite) return;
    try {
      await rescanSite.mutateAsync({ id: activeSite.id, mode });
      toast.success(
        mode === "full"
          ? `Полное ИИ-пересканирование ${activeSite.domain} запущено`
          : `Пересканирование ${activeSite.domain} запущено`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось запустить пересканирование");
    }
  };

  const handleDelete = async () => {
    if (!activeSite) return;
    try {
      await deleteScan.mutateAsync(activeSite.id);
      setConfirmDeleteOpen(false);
      toast.success(`Данные сканирования ${activeSite.domain} удалены`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось удалить данные сканирования");
    }
  };

  const indexedPercent =
    activeSite && activeSite.pages_scanned > 0
      ? Math.round((activeSite.pages_indexed / activeSite.pages_scanned) * 100)
      : 0;

  const contentPercent =
    activeSite && activeSite.pages_scanned > 0
      ? Math.round((activeSite.pages_with_content / activeSite.pages_scanned) * 100)
      : 0;

  const coveragePercent =
    activeSite && activeSite.total_discovered > 0
      ? Math.min(100, Math.round((activeSite.pages_scanned / activeSite.total_discovered) * 100))
      : activeSite && activeSite.pages_scanned > 0
        ? 100
        : 0;

  const quality = activeSite ? getQualityMeta(activeSite) : null;
  const isBusy =
    startScan.isPending ||
    rescanSite.isPending ||
    deleteScan.isPending ||
    activeSite?.status === "scanning";

  return (
    <Guard requiredPermission="tenant:admin">
      <div className="space-y-6">
        {/* Шапка */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <Link
              href="/settings"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#666666] hover:text-[#111111] transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Назад в настройки</span>
            </Link>
            <h1 className="text-xl font-bold text-[#111111]">Данные сканирования сайта</h1>
            <p className="text-[13px] text-[#666666]">
              Статистика проиндексированных страниц, структура контента и история обхода сайтов компании
            </p>
          </div>

          <form onSubmit={(e) => void handleAddAndScan(e)} className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Globe className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#888888]" />
              <input
                type="text"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="https://company.ru"
                className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white pl-8 pr-3 text-[13px] text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
              />
            </div>
            <button
              type="submit"
              disabled={startScan.isPending}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] bg-[#4a38f5] px-3 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-[#3d2ee0] disabled:opacity-50 cursor-pointer"
            >
              {startScan.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              <span>Сканировать сайт</span>
            </button>
          </form>
        </div>

        {/* Переключатель сайтов (если добавлено один или несколько) */}
        {siteList.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-[#e5e5e5] pb-3">
            {siteList.map((site) => {
              const active = site.id === activeSite?.id;
              return (
                <button
                  key={site.id}
                  type="button"
                  onClick={() => setSelectedId(site.id)}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-[8px] border px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer",
                    active
                      ? "border-[#4a38f5] bg-[#4a38f5]/10 text-[#4a38f5]"
                      : "border-[#e5e5e5] bg-white text-[#333333] hover:bg-[#fafafa]",
                  )}
                >
                  <Globe className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-mono text-xs">{site.domain}</span>
                  {site.status === "scanning" && (
                    <Loader2 className="h-3 w-3 animate-spin text-[#4a38f5]" />
                  )}
                  {site.status === "ready" && (
                    <span className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-[#666666] tabular-nums">
                      {site.pages_scanned}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {isLoading ? (
          <div className="flex h-48 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-[#4a38f5]" />
          </div>
        ) : error ? (
          <div className="rounded-[8px] border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
            Не удалось загрузить данные сканирования сайтов
          </div>
        ) : !activeSite ? (
          <div className="rounded-[8px] border border-dashed border-[#e5e5e5] bg-[#fafafa] p-10 text-center">
            <Globe className="mx-auto h-8 w-8 text-[#888888]" />
            <h2 className="mt-3 text-sm font-semibold text-[#111111]">
              Нет добавленных сайтов
            </h2>
            <p className="mt-1 text-xs text-[#666666]">
              Укажите адрес сайта компании в поле выше, чтобы запустить первое сканирование и собрать статистику.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Заголовок активного сайта + ссылка */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-4 py-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Globe className="h-4 w-4 shrink-0 text-[#4a38f5]" />
                <a
                  href={activeSite.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[13px] font-medium text-[#111111] hover:text-[#4a38f5] truncate"
                >
                  {activeSite.url}
                  <ExternalLink className="h-3 w-3 shrink-0 text-[#888888]" />
                </a>
              </div>
              <div className="flex items-center gap-2 text-xs text-[#666666]">
                {activeSite.status === "scanning" ? (
                  <span className="inline-flex items-center gap-1.5 text-[#4a38f5] font-medium">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Идёт сканирование сайта...
                  </span>
                ) : activeSite.last_scanned_at ? (
                  <span>
                    Последнее сканирование:{" "}
                    <span className="font-mono text-[#111111]">
                      {formatScanDate(activeSite.last_scanned_at)}
                    </span>
                  </span>
                ) : (
                  <span>Сканирование ещё не запускалось</span>
                )}
              </div>
            </div>

            {activeSite.status === "failed" && activeSite.error_message && (
              <div className="flex items-start gap-2.5 rounded-[8px] border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{activeSite.error_message}</span>
              </div>
            )}

            {/* Блок 1: Статистика данных и Анализ содержимого */}
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-5 space-y-3">
                <h2 className="text-sm font-semibold text-[#111111]">Статистика данных</h2>
                <div className="space-y-2 text-[13px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#666666]">Всего страниц:</span>
                    <span className="font-mono font-semibold text-[#111111] tabular-nums">
                      {activeSite.pages_scanned}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#666666]">С содержимым:</span>
                    <span className="font-mono font-semibold text-[#111111] tabular-nums">
                      {activeSite.pages_with_content}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#666666]">Проиндексировано:</span>
                    <span className="font-mono font-semibold text-[#111111] tabular-nums">
                      {indexedPercent}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#666666]">Уровень качества:</span>
                    <span className={cn("font-semibold", quality?.colorClass)}>
                      {quality?.label}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-5 space-y-3">
                <h2 className="text-sm font-semibold text-[#111111]">Анализ содержимого</h2>
                <div className="space-y-2 text-[13px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#666666]">Страницы услуг:</span>
                    <span className="font-mono font-semibold text-[#111111] tabular-nums">
                      {activeSite.service_pages}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#666666]">Ценовые страницы:</span>
                    <span className="font-mono font-semibold text-[#111111] tabular-nums">
                      {activeSite.pricing_pages}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#666666]">Страницы контактов:</span>
                    <span className="font-mono font-semibold text-[#111111] tabular-nums">
                      {activeSite.contact_pages}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#666666]">О страницах:</span>
                    <span className="font-mono font-semibold text-[#111111] tabular-nums">
                      {activeSite.about_pages}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Блок 2: Подробная статистика контента */}
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-[#111111]">Подробная статистика контента</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  {
                    title: "Страницы услуг (Название)",
                    value: activeSite.service_pages,
                    desc: "Страницы с названиями или URL-адресами, связанными с услугами",
                  },
                  {
                    title: "Страницы с ценами (Название)",
                    value: activeSite.pricing_pages,
                    desc: "Страницы с информацией о ценах и тарифах",
                  },
                  {
                    title: "Страницы контактов (Название)",
                    value: activeSite.contact_pages,
                    desc: "Страницы с контактной информацией и реквизитами",
                  },
                  {
                    title: "О страницах",
                    value: activeSite.about_pages,
                    desc: "Страницы информации о компании",
                  },
                  {
                    title: "Среднее количество изображений на страницу",
                    value: activeSite.avg_images_per_page.toFixed(1),
                    desc: "Среднее количество изображений на страницу",
                  },
                  {
                    title: "Страницы с PDF-документами",
                    value: activeSite.pdf_pages,
                    desc: "Страницы, содержащие ссылки на PDF-документы",
                  },
                ].map((card) => (
                  <div
                    key={card.title}
                    className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-4 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[13px] font-medium text-[#111111]">{card.title}</span>
                      <span className="font-mono text-base font-bold text-[#111111] tabular-nums">
                        {card.value}
                      </span>
                    </div>
                    <p className="text-xs text-[#666666] leading-relaxed">{card.desc}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Блок 3: Полнота данных */}
            <div className="space-y-4">
              <h2 className="text-sm font-semibold text-[#111111]">Полнота данных</h2>
              <div className="space-y-4 rounded-[8px] border border-[#e5e5e5] bg-white p-5">
                <ProgressRow
                  label="Извлеченный контент"
                  valueText={`${activeSite.pages_with_content} / ${activeSite.pages_scanned}`}
                  percent={contentPercent}
                />
                <ProgressRow
                  label="Индексация ИИ"
                  valueText={`${activeSite.pages_indexed} / ${activeSite.pages_scanned}`}
                  percent={indexedPercent}
                  hint="Возможности ИИ, доступные после завершения индексации"
                />
                <ProgressRow
                  label="Охват сканирования"
                  valueText={`${activeSite.pages_scanned} / ${activeSite.total_discovered} (${coveragePercent}%)`}
                  percent={coveragePercent}
                  hint="Обработано страниц в рамках лимита по сравнению с общим количеством найденных на сайте"
                />
              </div>
            </div>

            {/* Блок 4: Пример недавних страниц */}
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-[#111111]">Пример недавних страниц</h2>
              {activeSite.recent_pages.length === 0 ? (
                <div className="rounded-[8px] border border-dashed border-[#e5e5e5] bg-[#fafafa] p-6 text-center text-xs text-[#666666]">
                  Отсканированные страницы появятся здесь после завершения обхода сайта.
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-[#e5e5e5] rounded-[8px] border border-[#e5e5e5] bg-white">
                  {activeSite.recent_pages.map((page) => (
                    <div
                      key={page.url}
                      className="px-4 py-2.5 transition-colors hover:bg-[#fafafa]"
                    >
                      <p className="truncate text-[13px] font-medium text-[#111111]">
                        {page.title}
                      </p>
                      <a
                        href={page.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 truncate font-mono text-xs text-[#4a38f5] hover:underline"
                      >
                        {page.url}
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Блок 5: Рекомендация */}
            {quality && (
              <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-4 space-y-1">
                <h3 className="text-[13px] font-semibold text-[#111111]">Рекомендация</h3>
                <p className="text-[13px] text-[#666666]">{quality.recommendation}</p>
              </div>
            )}

            {/* Блок 6: История сканирования */}
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-[#111111]">История сканирования</h2>
              {activeSite.scan_history.length === 0 ? (
                <div className="rounded-[8px] border border-[#e5e5e5] bg-white px-4 py-3 text-xs text-[#666666]">
                  История запусков пока пуста.
                </div>
              ) : (
                <div className="divide-y divide-[#e5e5e5] rounded-[8px] border border-[#e5e5e5] bg-white">
                  {activeSite.scan_history.map((item, idx) => (
                    <div
                      key={`${item.scanned_at}-${idx}`}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]"
                    >
                      <div className="flex items-center gap-2.5">
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="font-mono text-xs text-[#111111]">
                          {formatScanDate(item.scanned_at)}
                        </span>
                        <span className="rounded border border-[#e5e5e5] bg-[#fafafa] px-1.5 py-0.5 text-[10px] font-medium text-[#666666]">
                          {item.mode === "full" ? "Полное ИИ" : "Стандарт"}
                        </span>
                      </div>
                      <span className="font-mono text-xs text-[#666666] tabular-nums">
                        {item.pages_count} {pluralPages(item.pages_count)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Блок 7: Кнопки действий */}
            <div className="space-y-2.5 pt-2">
              <div className="grid gap-3 sm:grid-cols-2">
                <Link
                  href="/modules/ai-bots"
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-4 text-[13px] font-medium text-[#111111] shadow-2xs transition-colors hover:bg-[#fafafa]"
                >
                  <BookOpen className="h-4 w-4 text-[#4a38f5]" />
                  <span>База знаний</span>
                </Link>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleRescan("standard")}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-[8px] bg-[#4a38f5] px-4 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-[#3d2ee0] disabled:opacity-50 cursor-pointer"
                >
                  {isBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  <span>Пересканировать</span>
                </button>
              </div>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleRescan("full")}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-4 text-[13px] font-medium text-[#111111] shadow-2xs transition-colors hover:bg-[#fafafa] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className="h-4 w-4 text-[#666666]" />
                <span>Полное ИИ-пересканирование</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => setConfirmDeleteOpen(true)}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-[8px] border border-rose-200 bg-white px-4 text-[13px] font-medium text-rose-600 shadow-2xs transition-colors hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
                <span>Удалить все данные сканирования</span>
              </button>
            </div>
          </div>
        )}

        <ConfirmDialog
          open={confirmDeleteOpen}
          onClose={() => setConfirmDeleteOpen(false)}
          onConfirm={handleDelete}
          title="Удалить данные сканирования?"
          description={
            activeSite
              ? `Статистика и история сканирования сайта ${activeSite.domain} будут удалены. Документы в базе знаний ИИ-ботов сохранятся.`
              : ""
          }
          confirmLabel="Удалить"
          variant="destructive"
          isPending={deleteScan.isPending}
        />
      </div>
    </Guard>
  );
}
