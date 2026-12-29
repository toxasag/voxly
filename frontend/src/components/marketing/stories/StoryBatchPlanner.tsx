"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, CalendarRange, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { TagPill } from "@/components/ui/tag";
import {
  useCreateStoryBatch,
  usePreviewStoryBatch,
  useUploadStoryMedia,
  type StoryAccountCapabilityDTO,
  type StoryBatchCreativeInput,
  type StoryBatchPreviewDTO,
  type StoryRotationMode,
} from "@/lib/api/use-stories";

const DEFAULT_SLOTS = [
  "09:00",
  "10:30",
  "12:00",
  "13:30",
  "15:00",
  "16:30",
  "18:00",
  "19:30",
  "21:00",
  "22:00",
];

function addDaysIso(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

interface StoryBatchPlannerProps {
  accounts: StoryAccountCapabilityDTO[];
  onBatchCreated: () => void;
}

export function StoryBatchPlanner({ accounts, onBatchCreated }: StoryBatchPlannerProps) {
  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [name, setName] = useState("Контент-план сторис");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(() => addDaysIso(today, 6));
  const [postsPerDay, setPostsPerDay] = useState(3);
  const [slotTimes, setSlotTimes] = useState<string[]>(DEFAULT_SLOTS.slice(0, 3));
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>(() =>
    accounts.filter((a) => a.capabilities.supported).map((a) => a.accountId),
  );
  const [rotationMode, setRotationMode] = useState<StoryRotationMode>("all_accounts");
  const [autoDeleteHours, setAutoDeleteHours] = useState<string>("24");
  const [dailyLimitOverride, setDailyLimitOverride] = useState<string>("10");
  const [minIntervalMinutes, setMinIntervalMinutes] = useState<string>("");
  const [jitterMinutes, setJitterMinutes] = useState<number>(2);
  const [overrideAntiSpam, setOverrideAntiSpam] = useState(false);

  const [creatives, setCreatives] = useState<StoryBatchCreativeInput[]>([]);
  const [newMediaUrl, setNewMediaUrl] = useState("");
  const [newText, setNewText] = useState("");
  const [newLinkUrl, setNewLinkUrl] = useState("");
  const [preview, setPreview] = useState<StoryBatchPreviewDTO | null>(null);

  const previewMutation = usePreviewStoryBatch();
  const createMutation = useCreateStoryBatch();
  const uploadMutation = useUploadStoryMedia();

  const applyHorizon = (days: number) => {
    setEndDate(addDaysIso(startDate, days - 1));
  };

  const handlePostsPerDayChange = (count: number) => {
    const safe = Math.min(Math.max(count, 1), 10);
    setPostsPerDay(safe);
    setSlotTimes((prev) => {
      if (prev.length >= safe) return prev.slice(0, safe);
      return [...prev, ...DEFAULT_SLOTS.slice(prev.length, safe)];
    });
  };

  const toggleAccount = (id: string) => {
    setSelectedAccountIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleUploadCreative = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    for (const file of files) {
      try {
        const up = await uploadMutation.mutateAsync(file);
        setCreatives((prev) => [
          ...prev,
          {
            mediaUrl: up.url,
            mediaType: up.mimeType.startsWith("video/") ? "video" : "photo",
            text: "",
          },
        ]);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Ошибка загрузки файла");
      }
    }
  };

  const handleAddCreative = () => {
    if (!newMediaUrl.trim()) {
      toast.error("Укажите URL или загрузите медиафайл");
      return;
    }
    setCreatives((prev) => [
      ...prev,
      {
        mediaUrl: newMediaUrl.trim(),
        mediaType: "photo",
        text: newText.trim(),
        linkUrl: newLinkUrl.trim() || null,
      },
    ]);
    setNewMediaUrl("");
    setNewText("");
    setNewLinkUrl("");
  };

  const buildPayload = () => ({
    name: name.trim() || "Пакет сторис",
    startDate,
    endDate,
    postsPerDay,
    slotTimes: slotTimes.slice(0, postsPerDay),
    channelAccountIds: selectedAccountIds,
    rotationMode,
    ttlSeconds: 86400,
    autoDeleteAfterMinutes: autoDeleteHours ? Number(autoDeleteHours) * 60 : null,
    dailyLimitOverride: dailyLimitOverride ? Number(dailyLimitOverride) : null,
    minIntervalMinutes: minIntervalMinutes ? Number(minIntervalMinutes) : null,
    jitterMinutes,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Moscow",
    overrideAntiSpam,
    creatives,
  });

  const handlePreview = async () => {
    try {
      const res = await previewMutation.mutateAsync(buildPayload());
      setPreview(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось рассчитать сетку");
    }
  };

  const handleSubmit = async () => {
    try {
      const res = await createMutation.mutateAsync(buildPayload());
      toast.success(`Запланировано сторис: ${res.createdCount}`);
      setPreview(null);
      onBatchCreated();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось создать пакет расписания");
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Левая панель: параметры расписания */}
        <div className="space-y-4 rounded-[8px] border border-[#e5e5e5] bg-white p-4 lg:col-span-6">
          <div className="flex items-center gap-2 border-b border-[#f0f0f0] pb-2">
            <CalendarRange className="h-4 w-4 text-[#4a38f5]" />
            <h3 className="text-[13px] font-semibold text-[#111111]">
              Пакетное планирование (1–10 сторис/день)
            </h3>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium uppercase tracking-wider text-[#666666]">
              Название пакета
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-8 w-full rounded-[8px] border border-[#e5e5e5] px-2.5 text-[13px]"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium uppercase tracking-wider text-[#666666]">
                Горизонт планирования
              </label>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => applyHorizon(7)}
                  className="rounded border border-[#e5e5e5] bg-[#fbfbfb] px-2 py-0.5 text-[11px] hover:border-[#4a38f5] cursor-pointer"
                >
                  Неделя
                </button>
                <button
                  type="button"
                  onClick={() => applyHorizon(30)}
                  className="rounded border border-[#e5e5e5] bg-[#fbfbfb] px-2 py-0.5 text-[11px] hover:border-[#4a38f5] cursor-pointer"
                >
                  Месяц
                </button>
                <button
                  type="button"
                  onClick={() => applyHorizon(60)}
                  className="rounded border border-[#e5e5e5] bg-[#fbfbfb] px-2 py-0.5 text-[11px] hover:border-[#4a38f5] cursor-pointer"
                >
                  2 мес.
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-8 rounded-[8px] border border-[#e5e5e5] px-2.5 font-mono text-xs"
              />
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-8 rounded-[8px] border border-[#e5e5e5] px-2.5 font-mono text-xs"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium uppercase tracking-wider text-[#666666]">
                Сторис в день:{" "}
                <strong className="font-mono text-[#111111]">{postsPerDay}</strong>
              </label>
              <input
                type="range"
                min={1}
                max={10}
                value={postsPerDay}
                onChange={(e) => handlePostsPerDayChange(Number(e.target.value))}
                className="w-40 accent-[#4a38f5]"
              />
            </div>
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
              {slotTimes.slice(0, postsPerDay).map((time, idx) => (
                <input
                  key={idx}
                  type="time"
                  value={time}
                  onChange={(e) =>
                    setSlotTimes((prev) =>
                      prev.map((t, i) => (i === idx ? e.target.value : t)),
                    )
                  }
                  className="h-8 rounded-[6px] border border-[#e5e5e5] bg-white px-2 font-mono text-xs tabular-nums"
                />
              ))}
            </div>
          </div>

          {/* Выбор аккаунтов */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-medium uppercase tracking-wider text-[#666666]">
              Аккаунты ({selectedAccountIds.length} выбрано)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {accounts.map((acc) => {
                const selected = selectedAccountIds.includes(acc.accountId);
                return (
                  <button
                    key={acc.accountId}
                    type="button"
                    onClick={() => toggleAccount(acc.accountId)}
                    className={`rounded-[6px] border px-2.5 py-1 text-xs transition-colors cursor-pointer ${
                      selected
                        ? "border-[#4a38f5] bg-[#4a38f5]/10 text-[#4a38f5] font-medium"
                        : "border-[#e5e5e5] bg-white text-[#333333]"
                    }`}
                  >
                    {acc.label} ({acc.channel})
                    {!acc.capabilities.supported && " · нет API"}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Антиспам-настройки */}
          <div className="space-y-2 rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#111111]">
                Защита от лимитов (мягкий режим)
              </span>
              <label className="flex items-center gap-1.5 text-[11px] text-[#666666]">
                Переопределить
                <Switch checked={overrideAntiSpam} onCheckedChange={setOverrideAntiSpam} />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <label className="text-[10px] text-[#666666]">Макс./день</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={dailyLimitOverride}
                  onChange={(e) => setDailyLimitOverride(e.target.value)}
                  className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#666666]">Мин. пауза (мин)</label>
                <input
                  type="number"
                  min={0}
                  max={180}
                  placeholder="10/15"
                  value={minIntervalMinutes}
                  onChange={(e) => setMinIntervalMinutes(e.target.value)}
                  className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#666666]">Jitter (±мин)</label>
                <input
                  type="number"
                  min={0}
                  max={15}
                  value={jitterMinutes}
                  onChange={(e) => setJitterMinutes(Math.max(0, Math.min(15, Number(e.target.value) || 0)))}
                  className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#666666]">Автоудаление (ч)</label>
                <input
                  type="number"
                  min={0}
                  max={168}
                  value={autoDeleteHours}
                  onChange={(e) => setAutoDeleteHours(e.target.value)}
                  className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 font-mono text-xs"
                />
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1 text-xs">
              <span className="text-[#666666]">Распределение:</span>
              <select
                value={rotationMode}
                onChange={(e) => setRotationMode(e.target.value as StoryRotationMode)}
                className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
              >
                <option value="all_accounts">На все выбранные аккаунты</option>
                <option value="round_robin">По очереди (round-robin)</option>
                <option value="sequential">Последовательно по дням</option>
              </select>
            </div>
          </div>
        </div>

        {/* Правая панель: пул креативов */}
        <div className="space-y-3 rounded-[8px] border border-[#e5e5e5] bg-white p-4 lg:col-span-6">
          <div className="flex items-center justify-between border-b border-[#f0f0f0] pb-2">
            <h3 className="text-[13px] font-semibold text-[#111111]">
              Креативы ({creatives.length})
            </h3>
            <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-[#fbfbfb] px-2.5 text-xs font-medium text-[#111111] hover:bg-[#f0f0f0]">
              {uploadMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Массовая загрузка
              <input
                type="file"
                multiple
                accept="image/*,video/mp4"
                className="hidden"
                onChange={handleUploadCreative}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={newMediaUrl}
              onChange={(e) => setNewMediaUrl(e.target.value)}
              placeholder="URL фото/видео"
              className="h-8 rounded-[6px] border border-[#e5e5e5] px-2 text-xs"
            />
            <input
              type="text"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              placeholder="Подпись"
              className="h-8 rounded-[6px] border border-[#e5e5e5] px-2 text-xs"
            />
            <div className="flex gap-1.5">
              <input
                type="url"
                value={newLinkUrl}
                onChange={(e) => setNewLinkUrl(e.target.value)}
                placeholder="Ссылка (опц.)"
                className="h-8 flex-1 min-w-0 rounded-[6px] border border-[#e5e5e5] px-2 text-xs"
              />
              <Button
                type="button"
                size="sm"
                onClick={handleAddCreative}
                className="h-8 rounded-[6px] bg-[#4a38f5] px-2.5 text-white hover:bg-[#3d2ee0]"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <div className="max-h-[260px] space-y-1.5 overflow-y-auto">
            {creatives.length === 0 ? (
              <div className="rounded-[6px] border border-dashed border-[#e5e5e5] py-8 text-center text-xs text-[#888888]">
                Загрузите фото/видео или добавьте URL. Креативы будут распределены по слотам.
              </div>
            ) : (
              creatives.map((c, idx) => (
                <div
                  key={`${c.mediaUrl}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-[6px] border border-[#e5e5e5] bg-[#fbfbfb] px-2.5 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-[#111111]">
                      #{idx + 1} · {c.text || c.mediaUrl}
                    </div>
                    <div className="truncate font-mono text-[10px] text-[#888888]">
                      {c.mediaType} · {c.mediaUrl}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCreatives((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded p-1 text-[#888888] hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#f0f0f0]">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handlePreview()}
              disabled={previewMutation.isPending}
              className="h-8 rounded-[8px] border-[#e5e5e5] text-xs"
            >
              {previewMutation.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Рассчитать сетку
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleSubmit()}
              disabled={createMutation.isPending || creatives.length === 0 || selectedAccountIds.length === 0}
              className="h-8 rounded-[8px] bg-[#4a38f5] px-4 text-xs font-medium text-white hover:bg-[#3d2ee0]"
            >
              {createMutation.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Запланировать пакет
            </Button>
          </div>
        </div>
      </div>

      {/* Предпросмотр рассчитанной сетки */}
      {preview && (
        <div className="space-y-2 rounded-[8px] border border-[#e5e5e5] bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[#111111]">
              Предпросмотр сетки: {preview.totalSlots} слотов за {preview.daysCount} дн.
            </span>
          </div>
          {preview.blockedReasons.map((msg, i) => (
            <div key={i} className="rounded-[6px] border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
              {msg}
            </div>
          ))}
          {preview.warnings.map((msg, i) => (
            <div key={i} className="flex items-center gap-1.5 rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{msg}</span>
            </div>
          ))}
          <div className="grid max-h-[220px] grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-4">
            {preview.slots.slice(0, 40).map((slot, idx) => (
              <div
                key={idx}
                className="rounded-[6px] border border-[#e5e5e5] bg-[#fbfbfb] px-2 py-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between font-mono tabular-nums">
                  <span>
                    {slot.date} {slot.slotTime}
                  </span>
                  <TagPill color={slot.supported ? "sky" : "amber"} className="text-[9px]">
                    {slot.channel}
                  </TagPill>
                </div>
                <div className="truncate text-[#666666]">{slot.channelAccountLabel}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
