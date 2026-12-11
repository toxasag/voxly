"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Filter,
  Loader2,
  RefreshCw,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  useBitrix24Logs,
  useReplayFailedBitrixSync,
  useRetryBitrix24Sync,
  type Bitrix24DeliveryStatus,
  type Bitrix24SortDirection,
  type Bitrix24SyncLogDTO,
  type Bitrix24SyncLogFilter,
  type Bitrix24SyncLogSortKey,
  type Bitrix24SyncLogsSummary,
} from "@/lib/api/use-bitrix24";
import { useOverlay } from "@/lib/utils/use-scroll-lock";

interface Bitrix24SyncLogTableProps {
  onSelectDeal?: (dealId: string) => void;
  defaultSourceId?: string | null;
  channelLabel?: string | null;
}

const PAGE_SIZE = 25;

const SOURCE_LABELS: Record<string, string> = {
  site_widget: "Онлайн-чат / Сайт",
  whatsapp: "WhatsApp",
  telegram_personal: "Telegram (личный)",
  telegram_bot: "Telegram Bot",
  max: "MAX",
  manual: "Ручная сделка",
};

function resolveDeliveryStatus(log: Bitrix24SyncLogDTO): Bitrix24DeliveryStatus {
  if (log.delivery_status) return log.delivery_status;
  if (log.status === "success") return "sent";
  if (log.status === "error") return "failed";
  if (log.status === "skipped") return "skipped";
  return "pending";
}

function resolveSourceId(log: Bitrix24SyncLogDTO): string | null {
  if (log.source_id) return log.source_id;
  const fields =
    log.request_payload &&
    typeof log.request_payload === "object" &&
    "fields" in log.request_payload &&
    log.request_payload.fields &&
    typeof log.request_payload.fields === "object"
      ? (log.request_payload.fields as Record<string, unknown>)
      : null;
  return fields && typeof fields.SOURCE_ID === "string" ? fields.SOURCE_ID : null;
}

export function Bitrix24SyncLogTable({
  onSelectDeal,
  defaultSourceId,
  channelLabel,
}: Bitrix24SyncLogTableProps) {
  const [selectedLog, setSelectedLog] = useState<Bitrix24SyncLogDTO | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<Bitrix24SyncLogFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [onlyChannelSource, setOnlyChannelSource] = useState(false);
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState<Bitrix24SyncLogSortKey>("created_at");
  const [sortDir, setSortDir] = useState<Bitrix24SortDirection>("desc");

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useOverlay(Boolean(selectedLog), { onEscape: () => setSelectedLog(null) });

  const activeSourceId = onlyChannelSource && defaultSourceId ? defaultSourceId : undefined;

  const { data, isLoading, isFetching, refetch } = useBitrix24Logs({
    limit: PAGE_SIZE,
    page,
    status: statusFilter,
    search: debouncedSearch || undefined,
    sourceId: activeSourceId,
    sortBy,
    sortDir,
  });
  const retryMutation = useRetryBitrix24Sync();
  const replayMutation = useReplayFailedBitrixSync();

  const logs: Bitrix24SyncLogDTO[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.logs)
      ? data.logs
      : Array.isArray(data?.data)
        ? data.data
        : [];

  const total = typeof data?.total === "number" ? data.total : logs.length;

  const summary: Bitrix24SyncLogsSummary = data?.summary ?? {
    sent: logs.filter((l) => resolveDeliveryStatus(l) === "sent").length,
    failed: logs.filter((l) => resolveDeliveryStatus(l) === "failed").length,
    pending: logs.filter((l) => resolveDeliveryStatus(l) === "pending").length,
    skipped: logs.filter((l) => resolveDeliveryStatus(l) === "skipped").length,
    total,
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleSort = (key: Bitrix24SyncLogSortKey) => {
    if (sortBy === key) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(key);
      setSortDir(key === "created_at" ? "desc" : "asc");
    }
    setPage(1);
  };

  const renderSortableHeader = (
    key: Bitrix24SyncLogSortKey,
    label: string,
    align: "left" | "right" = "left",
  ) => {
    const isActive = sortBy === key;
    const Icon = !isActive ? ArrowUpDown : sortDir === "asc" ? ArrowUp : ArrowDown;
    return (
      <th
        className={`py-2.5 px-3 whitespace-nowrap ${align === "right" ? "text-right" : ""}`}
        aria-sort={isActive ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
      >
        <button
          type="button"
          onClick={() => handleSort(key)}
          className={`inline-flex items-center gap-1 rounded-[4px] -mx-1 px-1 py-0.5 transition-colors hover:text-[#111111] ${
            isActive ? "text-[#111111]" : "text-[#666666]"
          }`}
          title={`Сортировать по столбцу «${label}»`}
        >
          <span>{label}</span>
          <Icon className={`h-3 w-3 ${isActive ? "text-[#4a38f5]" : "text-[#aaaaaa]"}`} />
        </button>
      </th>
    );
  };

  const handleFilterChange = (nextStatus: Bitrix24SyncLogFilter) => {
    setStatusFilter(nextStatus);
    setPage(1);
  };

  const handleReplayAll = async () => {
    try {
      const res = await replayMutation.mutateAsync();
      if (res.success > 0) {
        toast.success(`Успешно доотправлено сделок в Битрикс24: ${res.success} из ${res.processed}`);
      } else if (res.processed === 0) {
        toast.info("Нет сделок, требующих повторной отправки");
      } else {
        toast.error(`Не удалось отправить сделки (${res.failed} ошибок)`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Ошибка повторной синхронизации";
      toast.error(msg);
    }
  };

  const handleRetry = async (log: Bitrix24SyncLogDTO) => {
    setRetryingId(log.id);
    try {
      const targetId = resolveDeliveryStatus(log) === "pending" && log.deal_id ? log.deal_id : log.id;
      const res = await retryMutation.mutateAsync(targetId);
      if (res.success) {
        toast.success(`Сделка успешно экспортирована в Битрикс24 (Лид ID: ${res.leadId})`);
      } else {
        toast.error(res.error || "Ошибка повторной отправки в Битрикс24");
      }
    } catch (err: unknown) {
      const anyErr = err as { message?: string; data?: { message?: string } };
      toast.error(anyErr.data?.message || anyErr.message || "Сбой повторной синхронизации");
    } finally {
      setRetryingId(null);
    }
  };

  const formatDateTime = (iso: string) => {
    try {
      const d = new Date(iso);
      return d.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    } catch {
      return iso;
    }
  };

  const filterTabs: Array<{
    key: Bitrix24SyncLogFilter;
    label: string;
    count?: number;
    badgeTone?: "rose" | "amber" | "emerald" | "neutral";
  }> = [
    { key: "all", label: "Все отправки", count: summary.total, badgeTone: "neutral" },
    { key: "failed", label: "Не отправлены", count: summary.failed, badgeTone: "rose" },
    { key: "sent", label: "Отправлены", count: summary.sent, badgeTone: "emerald" },
    { key: "pending", label: "В очереди", count: summary.pending, badgeTone: "amber" },
    { key: "skipped", label: "Пропущено фильтром", count: summary.skipped, badgeTone: "neutral" },
  ];

  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, total);

  return (
    <div className="space-y-4">
      {/* Сводные KPI-плитки (кликабельные как быстрый фильтр) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => handleFilterChange("sent")}
          className={`rounded-[10px] border p-3 text-left transition-colors ${
            statusFilter === "sent"
              ? "border-emerald-400 bg-emerald-50/70"
              : "border-[#e5e5e5] bg-white hover:border-[#cccccc]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#666666]">Отправлено в Б24</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-emerald-700">{summary.sent}</div>
        </button>

        <button
          type="button"
          onClick={() => handleFilterChange("failed")}
          className={`rounded-[10px] border p-3 text-left transition-colors ${
            statusFilter === "failed"
              ? "border-rose-400 bg-rose-50/70"
              : "border-[#e5e5e5] bg-white hover:border-[#cccccc]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#666666]">Не отправлено (ошибки)</span>
            <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
          </div>
          <div className={`mt-1 font-mono text-lg font-semibold ${summary.failed > 0 ? "text-rose-700" : "text-[#111111]"}`}>
            {summary.failed}
          </div>
          <div className="mt-0.5 text-[10px] text-[#888888]">сделок, которые так и не ушли</div>
        </button>

        <button
          type="button"
          onClick={() => handleFilterChange("pending")}
          className={`rounded-[10px] border p-3 text-left transition-colors ${
            statusFilter === "pending"
              ? "border-amber-400 bg-amber-50/70"
              : "border-[#e5e5e5] bg-white hover:border-[#cccccc]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#666666]">В очереди</span>
            <Clock className="h-3.5 w-3.5 text-amber-600" />
          </div>
          <div className={`mt-1 font-mono text-lg font-semibold ${summary.pending > 0 ? "text-amber-700" : "text-[#111111]"}`}>
            {summary.pending}
          </div>
        </button>

        <button
          type="button"
          onClick={() => handleFilterChange("all")}
          className={`rounded-[10px] border p-3 text-left transition-colors ${
            statusFilter === "all"
              ? "border-[#4a38f5] bg-[#4a38f5]/5"
              : "border-[#e5e5e5] bg-white hover:border-[#cccccc]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[#666666]">Всего сделок</span>
            {channelLabel && (
              <span className="font-mono text-[10px] text-[#666666] truncate max-w-[110px]">
                {channelLabel}
              </span>
            )}
          </div>
          <div className="mt-1 font-mono text-lg font-semibold text-[#111111]">{summary.total}</div>
          <div className="mt-0.5 text-[10px] text-[#888888]">в таблице ниже видны все попытки</div>
        </button>
      </div>

      {/* Панель фильтров, поиска и массовых действий */}
      <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-1">
          {filterTabs.map((tab) => {
            const isActive = statusFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleFilterChange(tab.key)}
                className={`inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors ${
                  isActive
                    ? "bg-white text-[#111111] shadow-2xs border border-[#e5e5e5]"
                    : "text-[#666666] hover:text-[#111111]"
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === "number" && tab.count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                      tab.badgeTone === "rose"
                        ? "bg-rose-100 text-rose-800"
                        : tab.badgeTone === "amber"
                          ? "bg-amber-100 text-amber-800"
                          : tab.badgeTone === "emerald"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-[#f0f0f0] text-[#555555]"
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] md:w-56 md:flex-none">
            <Search className="h-3.5 w-3.5 text-[#888888] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Сделка, телефон, ID лида..."
              className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white pl-8 pr-7 text-xs text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#888888] hover:text-[#111111]"
                title="Очистить поиск"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {defaultSourceId && (
            <button
              type="button"
              onClick={() => {
                setOnlyChannelSource((prev) => !prev);
                setPage(1);
              }}
              className={`h-8 rounded-[8px] border px-2.5 text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                onlyChannelSource
                  ? "border-[#4a38f5] bg-[#4a38f5]/10 text-[#4a38f5]"
                  : "border-[#e5e5e5] bg-white text-[#555555] hover:bg-[#fafafa]"
              }`}
              title="Фильтровать по SOURCE_ID текущего канала"
            >
              <Filter className="h-3 w-3" />
              <span className="font-mono text-[11px]">{defaultSourceId}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleReplayAll}
            disabled={replayMutation.isPending || isFetching}
            className="h-8 rounded-[8px] border border-amber-200 bg-amber-50 px-2.5 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-100 hover:border-amber-300 inline-flex items-center gap-1.5 disabled:opacity-50"
            title="Повторить отправку всех зависших или ошибочных сделок"
          >
            {replayMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-700" />
            ) : (
              <RotateCw className="h-3.5 w-3.5 text-amber-700" />
            )}
            <span>
              {summary.failed > 0 ? `Повторить ошибки (${summary.failed})` : "Повторить ошибки"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="h-8 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-xs font-medium text-[#111111] transition-colors hover:bg-[#f5f5f5] hover:border-[#cccccc] inline-flex items-center gap-1.5 disabled:opacity-50"
            title="Обновить журнал"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#666666] ${isFetching ? "animate-spin text-[#4a38f5]" : ""}`} />
            <span>Обновить</span>
          </button>
        </div>
      </div>

      {/* Таблица логов */}
      <div className="rounded-[10px] border border-[#e5e5e5] bg-white overflow-hidden shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#e5e5e5] bg-[#fbfbfb] text-[11px] font-semibold text-[#666666]">
                {renderSortableHeader("created_at", "Время попытки")}
                {renderSortableHeader("deal", "Сделка и клиент")}
                {renderSortableHeader("source", "Канал / Источник")}
                {renderSortableHeader("status", "Статус в Битрикс24")}
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Действия</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f0f0f0]">
              {isLoading && logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-[#888888]">
                    <div className="flex items-center justify-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin text-[#4a38f5]" />
                      <span>Загрузка журнала отправок...</span>
                    </div>
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-[#888888]">
                    <div className="max-w-sm mx-auto space-y-1">
                      <p className="font-medium text-[#111111]">
                        {debouncedSearch || statusFilter !== "all" || activeSourceId
                          ? "По выбранному фильтру записей не найдено"
                          : "Журнал отправок пуст"}
                      </p>
                      <p className="text-[11px] text-[#666666]">
                        {debouncedSearch || statusFilter !== "all" || activeSourceId
                          ? "Попробуйте сбросить фильтры или изменить поисковый запрос."
                          : "Новые заявки автоматически регистрируются в этом списке сразу при поступлении в CRM."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                logs.map((log) => {
                  const isRetrying = retryingId === log.id;
                  const deliveryStatus = resolveDeliveryStatus(log);
                  const sourceId = resolveSourceId(log);
                  const dealTitle =
                    log.deal_title || (log.deal_id ? `Сделка #${log.deal_id.slice(0, 8)}` : "Без сделки");
                  const sourceLabel =
                    log.widget_name ||
                    (log.lead_source ? SOURCE_LABELS[log.lead_source] || log.lead_source : "Веб-виджет");

                  return (
                    <tr key={log.id} className="hover:bg-[#fafafa] transition-colors align-top">
                      {/* Время попытки */}
                      <td className="py-3 px-3 font-mono text-[11px] text-[#555555] whitespace-nowrap">
                        {formatDateTime(log.created_at)}
                      </td>

                      {/* Сделка и клиент */}
                      <td className="py-3 px-3 min-w-[230px] max-w-[340px]">
                        <div className="flex items-start gap-1.5">
                          {log.deal_id && onSelectDeal ? (
                            <button
                              type="button"
                              onClick={() => onSelectDeal(log.deal_id!)}
                              className="font-medium text-[#111111] hover:text-[#4a38f5] text-left truncate inline-flex items-center gap-1 group"
                              title={dealTitle}
                            >
                              <span className="truncate">{dealTitle}</span>
                              <ExternalLink className="h-3 w-3 shrink-0 text-[#888888] group-hover:text-[#4a38f5]" />
                            </button>
                          ) : log.deal_id ? (
                            <Link
                              href={`/crm/deals/${log.deal_id}`}
                              className="font-medium text-[#111111] hover:text-[#4a38f5] truncate inline-flex items-center gap-1 group"
                              title={dealTitle}
                            >
                              <span className="truncate">{dealTitle}</span>
                              <ExternalLink className="h-3 w-3 shrink-0 text-[#888888] group-hover:text-[#4a38f5]" />
                            </Link>
                          ) : (
                            <span className="font-medium text-[#111111] truncate">{dealTitle}</span>
                          )}
                        </div>

                        <div className="text-[11px] text-[#666666] flex flex-wrap items-center gap-1.5 mt-1">
                          {log.contact_name && <span>{log.contact_name}</span>}
                          {log.contact_phone && (
                            <>
                              {log.contact_name && <span className="text-[#cccccc]">•</span>}
                              <span className="font-mono text-[#333333]">{log.contact_phone}</span>
                            </>
                          )}
                          {log.stage_name && (
                            <span className="rounded-[4px] bg-[#f5f5f5] border border-[#e5e5e5] px-1.5 py-0.5 text-[10px] text-[#555555]">
                              {log.stage_name}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Канал / Источник */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex flex-col items-start gap-1">
                          <span className="inline-flex items-center rounded-[4px] bg-[#f5f5f5] px-2 py-0.5 text-[11px] text-[#333333] border border-[#e5e5e5]">
                            {sourceLabel}
                          </span>
                          <div className="flex items-center gap-1.5 text-[10px] text-[#666666]">
                            {sourceId && (
                              <span className="rounded-[4px] bg-[#fbfbfb] border border-[#e5e5e5] px-1.5 py-0.5 font-mono text-[#444444]">
                                {sourceId}
                              </span>
                            )}
                            {log.channel_domain && (
                              <span className="font-mono text-[#888888]">{log.channel_domain}</span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Статус в Битрикс24 */}
                      <td className="py-3 px-3 min-w-[240px]">
                        {deliveryStatus === "sent" && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded-[4px] bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 border border-emerald-200">
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                              <span>Отправлено</span>
                            </span>
                            {log.bitrix_lead_id && (
                              <span className="font-mono text-[11px] font-semibold text-emerald-900 bg-emerald-50/60 border border-emerald-200 rounded-[4px] px-1.5 py-0.5">
                                Лид #{log.bitrix_lead_id}
                              </span>
                            )}
                          </div>
                        )}

                        {deliveryStatus === "failed" && log.resolved_lead_id && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#e5e5e5] bg-[#f5f5f5] px-2 py-0.5 text-[11px] font-medium text-[#555555]">
                                <AlertCircle className="h-3 w-3 text-[#888888] shrink-0" />
                                <span>Попытка не удалась</span>
                              </span>
                              <span className="inline-flex items-center gap-1 rounded-[4px] border border-emerald-200 bg-emerald-50/60 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-900">
                                <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                                <span>позже отправлено, Лид #{log.resolved_lead_id}</span>
                              </span>
                            </div>
                            {log.error_message && (
                              <p
                                className="text-[11px] text-[#777777] leading-snug line-clamp-2 max-w-[360px]"
                                title={log.error_message}
                              >
                                {log.error_message}
                              </p>
                            )}
                          </div>
                        )}

                        {deliveryStatus === "failed" && !log.resolved_lead_id && (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="inline-flex items-center gap-1 rounded-[4px] bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-800 border border-rose-200">
                                <AlertCircle className="h-3 w-3 text-rose-600 shrink-0" />
                                <span>
                                  Не отправлено{log.response_status ? ` (HTTP ${log.response_status})` : ""}
                                </span>
                              </span>
                            </div>
                            {log.error_message && (
                              <p
                                className="text-[11px] text-rose-700 leading-snug line-clamp-2 max-w-[360px]"
                                title={log.error_message}
                              >
                                {log.error_message}
                              </p>
                            )}
                          </div>
                        )}

                        {deliveryStatus === "pending" && (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 rounded-[4px] bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 border border-amber-200">
                              <Clock className="h-3 w-3 text-amber-600" />
                              <span>В очереди</span>
                            </span>
                            {log.error_message && (
                              <p className="text-[11px] text-amber-800 leading-snug line-clamp-2 max-w-[340px]">
                                {log.error_message}
                              </p>
                            )}
                          </div>
                        )}

                        {deliveryStatus === "skipped" && (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 rounded-[4px] bg-[#f5f5f5] px-2 py-0.5 text-[11px] text-[#666666] border border-[#e5e5e5]">
                              <Clock className="h-3 w-3 text-[#888888] shrink-0" />
                              <span>Пропущено фильтром</span>
                            </span>
                            {log.error_message && (
                              <p
                                className="text-[11px] text-[#666666] font-mono line-clamp-1 max-w-[320px]"
                                title={log.error_message}
                              >
                                {log.error_message}
                              </p>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Действия */}
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedLog(log)}
                            className="h-7 px-2.5 rounded-[6px] border border-[#e5e5e5] bg-white text-[11px] font-medium text-[#444444] transition-colors hover:bg-[#f5f5f5] hover:border-[#cccccc]"
                            title="Посмотреть JSON ответа и детали"
                          >
                            Детали
                          </button>

                          {log.deal_id && (
                            <button
                              type="button"
                              disabled={isRetrying}
                              onClick={() => handleRetry(log)}
                              className={`h-7 px-2.5 rounded-[6px] text-[11px] font-medium transition-colors inline-flex items-center gap-1 disabled:opacity-40 ${
                                (deliveryStatus === "failed" && !log.resolved_lead_id) || deliveryStatus === "pending"
                                  ? "bg-[#4a38f5] text-white hover:bg-[#3d2ee0]"
                                  : "border border-[#e5e5e5] bg-white text-[#111111] hover:bg-[#f5f5f5] hover:border-[#cccccc]"
                              }`}
                              title="Отправить лид в Битрикс24 повторно"
                            >
                              {isRetrying ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RotateCw className="h-3 w-3" />
                              )}
                              <span>Повторить</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Пагинация */}
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-[#e5e5e5] bg-[#fbfbfb] px-3.5 py-2.5 text-[11px] text-[#666666]">
            <span>
              Показано <span className="font-mono font-medium text-[#111111]">{rangeStart}–{rangeEnd}</span> из{" "}
              <span className="font-mono font-medium text-[#111111]">{total}</span>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1 || isFetching}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] hover:bg-[#f5f5f5] disabled:opacity-40 inline-flex items-center gap-1"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Назад</span>
              </button>
              <span className="font-mono px-2 text-[#111111]">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages || isFetching}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] hover:bg-[#f5f5f5] disabled:opacity-40 inline-flex items-center gap-1"
              >
                <span>Вперёд</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Модальное окно просмотра деталей ошибки или payload */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
          onClick={() => setSelectedLog(null)}
        >
          <div
            className="w-full max-w-2xl rounded-[16px] border border-[#e5e5e5] bg-white shadow-2xl p-5 space-y-4 max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#e5e5e5] pb-3 flex-shrink-0">
              <div>
                <h3 className="text-sm font-semibold text-[#111111]">
                  Детали отправки лида в Битрикс24
                </h3>
                <p className="text-[11px] text-[#666666] font-mono">
                  {formatDateTime(selectedLog.created_at)} • {selectedLog.status.toUpperCase()}
                  {resolveSourceId(selectedLog) ? ` • ${resolveSourceId(selectedLog)}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="rounded-[6px] p-1.5 text-[#888888] hover:bg-[#f5f5f5] hover:text-[#111111]"
                title="Закрыть детали"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1 text-xs">
              {selectedLog.error_message && (
                <div className="rounded-[8px] border border-rose-200 bg-rose-50 p-3 space-y-1">
                  <p className="font-semibold text-rose-900">Сообщение / Ошибка:</p>
                  <p className="text-rose-800 break-words font-mono text-[11px]">
                    {selectedLog.error_message}
                  </p>
                </div>
              )}

              {selectedLog.bitrix_lead_id && (
                <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 p-3 space-y-1">
                  <p className="font-semibold text-emerald-900">Идентификатор в CRM:</p>
                  <p className="text-emerald-800 font-mono text-[11px]">
                    Создан лид ID: {selectedLog.bitrix_lead_id}
                  </p>
                </div>
              )}

              {selectedLog.response_body && (
                <div>
                  <p className="font-medium text-[#111111] mb-1">Ответ Битрикс24 (Response):</p>
                  <pre className="rounded-[8px] bg-[#f8f8f8] border border-[#e5e5e5] p-2.5 font-mono text-[11px] text-[#222222] overflow-x-auto max-h-48">
                    {JSON.stringify(selectedLog.response_body, null, 2)}
                  </pre>
                </div>
              )}

              {selectedLog.request_payload && (
                <div>
                  <p className="font-medium text-[#111111] mb-1">Полезная нагрузка (Payload):</p>
                  <pre className="rounded-[8px] bg-[#f8f8f8] border border-[#e5e5e5] p-2.5 font-mono text-[11px] text-[#222222] overflow-x-auto max-h-48">
                    {JSON.stringify(selectedLog.request_payload, null, 2)}
                  </pre>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#e5e5e5] flex-shrink-0">
              {selectedLog.deal_id && (
                <button
                  type="button"
                  disabled={retryingId === selectedLog.id}
                  onClick={() => handleRetry(selectedLog)}
                  className="h-8 rounded-[8px] bg-[#4a38f5] px-3 text-xs font-medium text-white transition-colors hover:bg-[#3d2ee0] inline-flex items-center gap-1.5"
                >
                  {retryingId === selectedLog.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RotateCw className="h-3 w-3" />
                  )}
                  <span>Повторить отправку</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="h-8 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-medium text-[#444444] transition-colors hover:bg-[#fafafa]"
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
