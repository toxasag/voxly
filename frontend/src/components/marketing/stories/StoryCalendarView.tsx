"use client";

import React, { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { TagPill, type TagColor } from "@/components/ui/tag";
import { cn } from "@/lib/utils";
import type {
  StoryAccountCapabilityDTO,
  StoryPostDTO,
  StoryStatus,
} from "@/lib/api/use-stories";

export type CalendarMode = "day" | "week" | "month";

const STATUS_META: Record<StoryStatus, { label: string; color: TagColor }> = {
  draft: { label: "Черновик", color: "slate" },
  scheduled: { label: "Запланировано", color: "sky" },
  publishing: { label: "Публикуется", color: "violet" },
  published: { label: "Опубликовано", color: "emerald" },
  deleting: { label: "Удаляется", color: "amber" },
  deleted: { label: "Удалено", color: "slate" },
  failed: { label: "Ошибка", color: "rose" },
  cancelled: { label: "Отменено", color: "slate" },
};

const CHANNEL_SHORT: Record<string, string> = {
  telegram: "TG",
  telegram_bot: "TG Biz",
  whatsapp: "WA",
  instagram: "IG",
  vk: "VK",
  max: "MAX",
};

const WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatTime(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function startOfWeekMonday(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

interface StoryCalendarViewProps {
  stories: StoryPostDTO[];
  accounts: StoryAccountCapabilityDTO[];
  channelFilter: string;
  accountFilter: string;
  statusFilter: string;
  onChannelFilterChange: (v: string) => void;
  onAccountFilterChange: (v: string) => void;
  onStatusFilterChange: (v: string) => void;
  onSelectStory: (story: StoryPostDTO) => void;
  onCreateForDate: (dateStr: string) => void;
}

export function StoryCalendarView({
  stories,
  accounts,
  channelFilter,
  accountFilter,
  statusFilter,
  onChannelFilterChange,
  onAccountFilterChange,
  onStatusFilterChange,
  onSelectStory,
  onCreateForDate,
}: StoryCalendarViewProps) {
  const [mode, setMode] = useState<CalendarMode>("month");
  const [cursor, setCursor] = useState<Date>(() => new Date());

  const storiesByDate = useMemo(() => {
    const map = new Map<string, StoryPostDTO[]>();
    for (const s of stories) {
      const refIso = s.scheduledAt ?? s.postedAt;
      if (!refIso) continue;
      const key = toDateKey(new Date(refIso));
      const list = map.get(key) ?? [];
      list.push(s);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) =>
        (a.scheduledAt ?? a.postedAt).localeCompare(b.scheduledAt ?? b.postedAt),
      );
    }
    return map;
  }, [stories]);

  const navigate = (dir: -1 | 1) => {
    const next = new Date(cursor.getTime());
    if (mode === "day") next.setDate(next.getDate() + dir);
    else if (mode === "week") next.setDate(next.getDate() + dir * 7);
    else next.setMonth(next.getMonth() + dir);
    setCursor(next);
  };

  const titleLabel = useMemo(() => {
    if (mode === "day") {
      return cursor.toLocaleDateString("ru-RU", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      });
    }
    if (mode === "week") {
      const start = startOfWeekMonday(cursor);
      const end = new Date(start.getTime());
      end.setDate(end.getDate() + 6);
      return `${start.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" })} — ${end.toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" })}`;
    }
    return cursor.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
  }, [cursor, mode]);

  const monthDays = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const gridStart = startOfWeekMonday(first);
    const days: Date[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getTime());
      d.setDate(gridStart.getDate() + i);
      days.push(d);
    }
    return days;
  }, [cursor]);

  const weekDays = useMemo(() => {
    const start = startOfWeekMonday(cursor);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getTime());
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [cursor]);

  const todayKey = toDateKey(new Date());

  const renderChip = (story: StoryPostDTO) => {
    const meta = STATUS_META[story.status] ?? { label: story.status, color: "slate" as TagColor };
    const pubTime = formatTime(story.scheduledAt ?? story.postedAt);
    const delTime = story.deleteAt ? formatTime(story.deleteAt) : null;
    return (
      <button
        key={story.id}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onSelectStory(story);
        }}
        className="w-full rounded-[6px] border border-[#e5e5e5] bg-white px-1.5 py-1 text-left transition-colors hover:border-[#4a38f5]/60 hover:bg-[#fafafa] cursor-pointer"
        title={`${story.channelAccountLabel || story.channel} · ${meta.label}${story.errorMessage ? ` · ${story.errorMessage}` : ""}`}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="font-mono text-[10px] font-medium tabular-nums text-[#111111]">
            {pubTime}
          </span>
          <TagPill color={meta.color} className="text-[9px] px-1 py-0.5">
            {CHANNEL_SHORT[story.channel] ?? story.channel}
          </TagPill>
        </div>
        <div className="truncate text-[11px] text-[#333333] mt-0.5">
          {story.text || (story.mediaType === "video" ? "Видео сторис" : "Фото сторис")}
        </div>
        {delTime && (
          <div className="flex items-center gap-0.5 text-[10px] font-mono tabular-nums text-[#888888] mt-0.5">
            <Trash2 className="h-2.5 w-2.5" />
            <span>{delTime}</span>
          </div>
        )}
      </button>
    );
  };

  return (
    <div className="space-y-3">
      {/* Панель управления календарём */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] px-3 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Предыдущий период"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] border border-[#e5e5e5] bg-white text-[#333333] hover:bg-[#fafafa] cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setCursor(new Date())}
            className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs font-medium text-[#111111] hover:bg-[#fafafa] cursor-pointer"
          >
            Сегодня
          </button>
          <button
            type="button"
            onClick={() => navigate(1)}
            aria-label="Следующий период"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] border border-[#e5e5e5] bg-white text-[#333333] hover:bg-[#fafafa] cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <span className="ml-2 text-[13px] font-semibold capitalize text-[#111111]">
            {titleLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={channelFilter}
            onChange={(e) => onChannelFilterChange(e.target.value)}
            aria-label="Фильтр по площадке"
            className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111]"
          >
            <option value="">Все площадки</option>
            <option value="telegram">Telegram</option>
            <option value="telegram_bot">Telegram Business</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="instagram">Instagram</option>
            <option value="vk">ВКонтакте</option>
            <option value="max">MAX</option>
          </select>

          <select
            value={accountFilter}
            onChange={(e) => onAccountFilterChange(e.target.value)}
            aria-label="Фильтр по аккаунту"
            className="h-7 max-w-[180px] rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111]"
          >
            <option value="">Все аккаунты</option>
            {accounts.map((acc) => (
              <option key={acc.accountId} value={acc.accountId}>
                {acc.label} ({CHANNEL_SHORT[acc.channel] ?? acc.channel})
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => onStatusFilterChange(e.target.value)}
            aria-label="Фильтр по статусу"
            className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111]"
          >
            <option value="">Все статусы</option>
            <option value="scheduled">Запланировано</option>
            <option value="published">Опубликовано</option>
            <option value="deleted">Удалено</option>
            <option value="failed">Ошибка</option>
            <option value="draft">Черновик</option>
          </select>

          <div className="inline-flex rounded-[6px] border border-[#e5e5e5] bg-white p-0.5">
            {(
              [
                { id: "day", label: "День" },
                { id: "week", label: "Неделя" },
                { id: "month", label: "Месяц" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={cn(
                  "h-6 rounded-[4px] px-2 text-xs font-medium transition-colors cursor-pointer",
                  mode === opt.id
                    ? "bg-[#4a38f5] text-white"
                    : "text-[#666666] hover:text-[#111111]",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Сетка: Месяц */}
      {mode === "month" && (
        <div className="overflow-x-auto rounded-[8px] border border-[#e5e5e5] bg-white">
          <div className="min-w-[680px]">
            <div className="grid grid-cols-7 border-b border-[#e5e5e5] bg-[#fbfbfb]">
              {WEEKDAYS.map((wd) => (
                <div
                  key={wd}
                  className="px-2 py-1.5 text-center text-[11px] font-medium text-[#666666]"
                >
                  {wd}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 divide-x divide-y divide-[#f0f0f0]">
              {monthDays.map((day) => {
                const key = toDateKey(day);
                const isCurrentMonth = day.getMonth() === cursor.getMonth();
                const isToday = key === todayKey;
                const items = storiesByDate.get(key) ?? [];
                return (
                  <div
                    key={key}
                    onClick={() => onCreateForDate(key)}
                    className={cn(
                      "group min-h-[108px] p-1.5 transition-colors hover:bg-[#fafafa] cursor-pointer",
                      !isCurrentMonth && "bg-[#fbfbfb]/60 text-[#999999]",
                    )}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span
                        className={cn(
                          "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-mono text-[11px] tabular-nums",
                          isToday
                            ? "bg-[#4a38f5] font-semibold text-white"
                            : "text-[#333333]",
                        )}
                      >
                        {day.getDate()}
                      </span>
                      <Plus className="h-3.5 w-3.5 text-[#888888] opacity-0 transition-opacity group-hover:opacity-100" />
                    </div>
                    <div className="space-y-1">
                      {items.slice(0, 3).map(renderChip)}
                      {items.length > 3 && (
                        <div className="px-1 text-[10px] font-medium text-[#4a38f5]">
                          +{items.length - 3} ещё
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Сетка: Неделя */}
      {mode === "week" && (
        <div className="overflow-x-auto rounded-[8px] border border-[#e5e5e5] bg-white">
          <div className="grid min-w-[700px] grid-cols-7 divide-x divide-[#e5e5e5]">
            {weekDays.map((day, i) => {
              const key = toDateKey(day);
              const isToday = key === todayKey;
              const items = storiesByDate.get(key) ?? [];
              return (
                <div key={key} className="min-h-[280px] flex flex-col">
                  <div
                    className={cn(
                      "flex items-center justify-between border-b border-[#e5e5e5] px-2.5 py-2",
                      isToday ? "bg-[#4a38f5]/[0.06]" : "bg-[#fbfbfb]",
                    )}
                  >
                    <div className="text-xs font-medium text-[#111111]">
                      {WEEKDAYS[i]}{" "}
                      <span className="font-mono tabular-nums text-[#666666]">
                        {day.getDate()}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onCreateForDate(key)}
                      aria-label={`Добавить сторис на ${key}`}
                      className="rounded p-0.5 text-[#666666] hover:bg-white hover:text-[#4a38f5] cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex-1 space-y-1.5 p-2">
                    {items.length === 0 ? (
                      <div className="py-6 text-center text-[11px] text-[#999999]">
                        Нет сторис
                      </div>
                    ) : (
                      items.map(renderChip)
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Сетка: День */}
      {mode === "day" && (
        <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 space-y-2.5">
          {(() => {
            const key = toDateKey(cursor);
            const items = storiesByDate.get(key) ?? [];
            return (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[#666666]">
                    Сторис за день:{" "}
                    <strong className="font-mono tabular-nums text-[#111111]">
                      {items.length}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => onCreateForDate(key)}
                    className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-[#4a38f5] px-2.5 text-xs font-medium text-white hover:bg-[#3d2ee0] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Добавить на этот день
                  </button>
                </div>
                {items.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[#888888]">
                    На выбранный день сторис не запланированы
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map(renderChip)}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}
