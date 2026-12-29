"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Loader2,
  MapPin,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetHeader } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { TagPill } from "@/components/ui/tag";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import { renderStoryWithOverlayToFile } from "@/lib/stories/canvas-burn-in";
import {
  useCreateStory,
  useDeleteStoryRemote,
  usePublishStory,
  useUpdateStory,
  useUploadStoryMedia,
  type StoryAccountCapabilityDTO,
  type StoryChannel,
  type StoryMediaArea,
  type StoryPostDTO,
} from "@/lib/api/use-stories";
import { cn, localDateTimeToIso } from "@/lib/utils";

const WA_BG_COLORS = ["#4a38f5", "#0f172a", "#06cf9c", "#dc2626", "#d97706", "#0284c7"];

interface StoryEditorSheetProps {
  open: boolean;
  onClose: () => void;
  accounts: StoryAccountCapabilityDTO[];
  initialStory: StoryPostDTO | null;
  initialDate?: string | null;
}

export function StoryEditorSheet({
  open,
  onClose,
  accounts,
  initialStory,
  initialDate,
}: StoryEditorSheetProps) {
  const createMutation = useCreateStory();
  const updateMutation = useUpdateStory();
  const publishMutation = usePublishStory();
  const deleteRemoteMutation = useDeleteStoryRemote();
  const uploadMutation = useUploadStoryMedia();

  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [channel, setChannel] = useState<StoryChannel>("telegram");
  const [mediaUrl, setMediaUrl] = useState("");
  const [burnedMediaUrl, setBurnedMediaUrl] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<"photo" | "video">("photo");
  const [text, setText] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkText, setLinkText] = useState("");

  // Время публикации и автоудаления
  const [scheduledAt, setScheduledAt] = useState("");
  const [autoDeleteMode, setAutoDeleteMode] = useState<"ttl" | "after_hours" | "exact">("ttl");
  const [autoDeleteHours, setAutoDeleteHours] = useState(12);
  const [deleteAt, setDeleteAt] = useState("");
  const [ttlSeconds, setTtlSeconds] = useState(86400);

  // Оформление Telegram / Business
  const [privacy, setPrivacy] = useState<"all" | "contacts" | "close_friends">("all");
  const [pinned, setPinned] = useState(false);
  const [noforwards, setNoforwards] = useState(false);
  const [reactionEmoji, setReactionEmoji] = useState("");
  const [geoLat, setGeoLat] = useState("");
  const [geoLong, setGeoLong] = useState("");
  const [weatherTemp, setWeatherTemp] = useState("");
  const [weatherEmoji, setWeatherEmoji] = useState("☀️");

  // Оформление WhatsApp / Instagram Canvas burn-in
  const [waTextOnly, setWaTextOnly] = useState(false);
  const [waBgColor, setWaBgColor] = useState("#4a38f5");
  const [waFont, setWaFont] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [burnInOverlay, setBurnInOverlay] = useState(false);
  const [overlayStickerLabel, setOverlayStickerLabel] = useState("");
  const [overlayEmoji, setOverlayEmoji] = useState("");
  const [overlayPosition, setOverlayPosition] = useState<"top" | "center" | "bottom">("bottom");

  // Оформление VK
  const [vkAddToNews, setVkAddToNews] = useState(true);
  const [vkHashtag, setVkHashtag] = useState("");
  const [vkMention, setVkMention] = useState("");

  const [isBurning, setIsBurning] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialStory) {
      setSelectedAccountId(initialStory.channelAccountId ?? "");
      setChannel(initialStory.channel);
      setMediaUrl(initialStory.mediaUrl);
      setBurnedMediaUrl(initialStory.burnedMediaUrl ?? null);
      setMediaType(initialStory.mediaType);
      setText(initialStory.text);
      setLinkUrl(initialStory.linkUrl ?? "");
      setLinkText(initialStory.linkText ?? "");
      setScheduledAt(initialStory.scheduledAt ? initialStory.scheduledAt.slice(0, 16) : "");
      setTtlSeconds(initialStory.ttlSeconds ?? 86400);
      if (initialStory.deleteAt) {
        setAutoDeleteMode("exact");
        setDeleteAt(initialStory.deleteAt.slice(0, 16));
      } else if (initialStory.autoDeleteAfterMinutes) {
        setAutoDeleteMode("after_hours");
        setAutoDeleteHours(Math.max(1, Math.round(initialStory.autoDeleteAfterMinutes / 60)));
      } else {
        setAutoDeleteMode("ttl");
        setDeleteAt("");
      }
      const st = initialStory.styling ?? {};
      setPrivacy(
        st.privacy === "contacts" || st.privacy === "close_friends" ? st.privacy : "all",
      );
      setPinned(Boolean(st.pinned));
      setNoforwards(Boolean(st.noforwards));
      setWaTextOnly(Boolean(st.whatsappStyle?.textOnly));
      setWaBgColor(st.whatsappStyle?.backgroundColor ?? "#4a38f5");
      setWaFont(st.whatsappStyle?.font ?? 1);
      setBurnInOverlay(Boolean(st.burnInOverlay));
      setOverlayStickerLabel(st.overlayStickerLabel ?? "");
      setOverlayEmoji(st.overlayEmoji ?? "");
      setOverlayPosition(st.overlayPosition ?? "bottom");
      setVkAddToNews(st.vkOptions?.addToNews ?? true);
    } else {
      const firstSupported = accounts.find((a) => a.capabilities.supported) ?? accounts[0];
      setSelectedAccountId(firstSupported?.accountId ?? "");
      setChannel(firstSupported?.channel ?? "telegram");
      setMediaUrl("");
      setBurnedMediaUrl(null);
      setMediaType("photo");
      setText("");
      setLinkUrl("");
      setLinkText("");
      setScheduledAt(initialDate ? `${initialDate}T12:00` : "");
      setAutoDeleteMode("ttl");
      setAutoDeleteHours(12);
      setDeleteAt("");
      setTtlSeconds(86400);
      setPrivacy("all");
      setPinned(false);
      setNoforwards(false);
      setReactionEmoji("");
      setGeoLat("");
      setGeoLong("");
      setWeatherTemp("");
      setWaTextOnly(false);
      setWaBgColor("#4a38f5");
      setWaFont(1);
      setBurnInOverlay(false);
      setOverlayStickerLabel("");
      setOverlayEmoji("");
      setOverlayPosition("bottom");
      setVkAddToNews(true);
      setVkHashtag("");
      setVkMention("");
    }
  }, [open, initialStory, initialDate, accounts]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.accountId === selectedAccountId) ?? null,
    [accounts, selectedAccountId],
  );
  const caps = activeAccount?.capabilities;
  const isReadOnly =
    initialStory?.status === "published" || initialStory?.status === "deleted";

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const uploaded = await uploadMutation.mutateAsync(file);
      setMediaUrl(uploaded.url);
      setMediaType(uploaded.mimeType.startsWith("video/") ? "video" : "photo");
      setBurnedMediaUrl(null);
      toast.success("Медиафайл загружен");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка загрузки");
    }
  };

  const handleBurnInPreview = async () => {
    setIsBurning(true);
    try {
      const file = await renderStoryWithOverlayToFile({
        imageSource: waTextOnly ? null : mediaUrl || null,
        textOverlay: text.trim() || undefined,
        stickerLabel: overlayStickerLabel.trim() || linkText.trim() || undefined,
        linkHint: linkUrl.trim() ? linkText.trim() || "Подробнее" : undefined,
        emoji: overlayEmoji.trim() || undefined,
        backgroundColor: waBgColor,
        position: overlayPosition,
      });
      const uploaded = await uploadMutation.mutateAsync(file);
      setBurnedMediaUrl(uploaded.url);
      if (!mediaUrl) setMediaUrl(uploaded.url);
      setMediaType("photo");
      toast.success("Стикер и текст впечены в изображение 9:16");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось собрать Canvas-изображение");
    } finally {
      setIsBurning(false);
    }
  };

  const handleSave = async (saveAsDraft: boolean) => {
    const effectiveMedia = burnedMediaUrl || mediaUrl.trim();
    if (!effectiveMedia && !(channel === "whatsapp" && waTextOnly)) {
      toast.error("Загрузите фото/видео или укажите URL медиа");
      return;
    }
    if (channel === "whatsapp" && waTextOnly && !text.trim()) {
      toast.error("Введите текст для текстового статуса WhatsApp");
      return;
    }

    let finalBurnedUrl = burnedMediaUrl;
    if (
      burnInOverlay &&
      !finalBurnedUrl &&
      mediaType === "photo" &&
      (text.trim() || overlayStickerLabel.trim() || linkText.trim())
    ) {
      try {
        const file = await renderStoryWithOverlayToFile({
          imageSource: waTextOnly ? null : mediaUrl || null,
          textOverlay: text.trim() || undefined,
          stickerLabel: overlayStickerLabel.trim() || linkText.trim() || undefined,
          emoji: overlayEmoji.trim() || undefined,
          backgroundColor: waBgColor,
          position: overlayPosition,
        });
        const uploaded = await uploadMutation.mutateAsync(file);
        finalBurnedUrl = uploaded.url;
        setBurnedMediaUrl(uploaded.url);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Ошибка впекания стикера Canvas");
        return;
      }
    }

    const mediaAreas: StoryMediaArea[] = [];
    if (
      linkUrl.trim() &&
      (channel === "telegram" || channel === "telegram_bot" || channel === "vk" || channel === "max")
    ) {
      mediaAreas.push({
        type: "url",
        url: linkUrl.trim(),
        label: linkText.trim() || undefined,
        coordinates: { x: 50, y: 76, w: 80, h: 10 },
      });
    }
    if (reactionEmoji.trim() && (channel === "telegram" || channel === "telegram_bot")) {
      mediaAreas.push({
        type: "suggested_reaction",
        emoji: reactionEmoji.trim(),
        coordinates: { x: 50, y: 60, w: 25, h: 12 },
      });
    }
    if (geoLat.trim() && geoLong.trim() && (channel === "telegram" || channel === "telegram_bot")) {
      mediaAreas.push({
        type: "geo_point",
        lat: Number(geoLat),
        long: Number(geoLong),
        coordinates: { x: 50, y: 24, w: 50, h: 10 },
      });
    }
    if (weatherTemp.trim() && (channel === "telegram" || channel === "telegram_bot")) {
      mediaAreas.push({
        type: "weather",
        emoji: weatherEmoji.trim() || "☀️",
        temperatureC: Number(weatherTemp),
        coordinates: { x: 50, y: 15, w: 40, h: 10 },
      });
    }
    if (channel === "vk" && vkHashtag.trim()) {
      mediaAreas.push({ type: "hashtag", hashtag: vkHashtag.trim() });
    }
    if (channel === "vk" && vkMention.trim()) {
      mediaAreas.push({ type: "mention", mention: vkMention.trim() });
    }

    const scheduledIso = scheduledAt ? localDateTimeToIso(scheduledAt) : null;
    const deleteIso =
      autoDeleteMode === "exact" && deleteAt ? localDateTimeToIso(deleteAt) : null;
    const autoDeleteAfterMinutes =
      autoDeleteMode === "after_hours" ? Math.max(1, autoDeleteHours) * 60 : null;

    const payload = {
      channelAccountId: selectedAccountId || null,
      channel,
      mediaUrl: effectiveMedia || "https://storage.getvoxly.ru/stories/text-status.jpg",
      burnedMediaUrl: finalBurnedUrl,
      mediaType,
      text: text.trim(),
      linkUrl: linkUrl.trim() || null,
      linkText: linkText.trim() || null,
      ttlSeconds,
      autoDeleteAfterMinutes,
      scheduledAt: scheduledIso,
      deleteAt: deleteIso,
      saveAsDraft,
      styling: {
        mediaAreas,
        privacy,
        pinned,
        noforwards,
        ttlSeconds,
        whatsappStyle:
          channel === "whatsapp"
            ? { textOnly: waTextOnly, backgroundColor: waBgColor, font: waFont, allContacts: true }
            : undefined,
        vkOptions:
          channel === "vk"
            ? {
                addToNews: vkAddToNews,
                linkText: linkText.trim() || undefined,
                linkUrl: linkUrl.trim() || undefined,
              }
            : undefined,
        burnInOverlay,
        overlayStickerLabel: overlayStickerLabel.trim() || undefined,
        overlayEmoji: overlayEmoji.trim() || undefined,
        overlayPosition,
        overlayBgColor: waBgColor,
      },
    };

    try {
      if (initialStory) {
        await updateMutation.mutateAsync({ id: initialStory.id, payload });
        toast.success("Сторис обновлена");
      } else {
        await createMutation.mutateAsync(payload);
        toast.success(
          saveAsDraft
            ? "Черновик сохранён"
            : scheduledIso
              ? "Сторис запланирована"
              : "Сторис отправлена на публикацию",
        );
      }
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка сохранения сторис");
    }
  };

  const handleDeleteRemote = async () => {
    if (!initialStory) return;
    try {
      await deleteRemoteMutation.mutateAsync(initialStory.id);
      toast.success("Сторис удалена с площадки");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось удалить сторис с площадки");
    }
  };

  const previewUrl = burnedMediaUrl || mediaUrl;

  return (
    <Sheet open={open} onClose={onClose} width="w-[min(96vw,880px)]" resizable>
      <SheetHeader onClose={onClose}>
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#4a38f5]" />
          <div>
            <h2 className="text-[13px] font-semibold text-[#111111]">
              {initialStory ? "Редактирование сторис" : "Новая сторис"}
            </h2>
            <p className="text-[11px] text-[#666666]">
              Оформление под площадку, время публикации и автоудаления
            </p>
          </div>
        </div>
      </SheetHeader>

      <SheetContent className="bg-white p-5">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Левая часть — настройки */}
          <div className="space-y-4 lg:col-span-7">
            {/* Аккаунт */}
            <div className="space-y-1">
              <label className="text-[11px] font-medium uppercase tracking-wider text-[#666666]">
                Аккаунт публикации
              </label>
              <select
                value={selectedAccountId}
                disabled={isReadOnly}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedAccountId(id);
                  const found = accounts.find((a) => a.accountId === id);
                  if (found) setChannel(found.channel);
                }}
                className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none"
              >
                {accounts.length === 0 && <option value="">Нет подключённых аккаунтов</option>}
                {accounts.map((acc) => (
                  <option key={acc.accountId} value={acc.accountId}>
                    {acc.label} — {acc.capabilities.label}
                    {!acc.capabilities.supported ? " (нет API)" : ""}
                  </option>
                ))}
              </select>
              {caps && !caps.supported && (
                <div className="flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>{caps.unsupportedReason}</span>
                </div>
              )}
            </div>

            {/* Загрузка медиа */}
            {!(channel === "whatsapp" && waTextOnly) && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium uppercase tracking-wider text-[#666666]">
                  Медиафайл (фото / видео 9:16)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={mediaUrl}
                    disabled={isReadOnly}
                    onChange={(e) => {
                      setMediaUrl(e.target.value);
                      setBurnedMediaUrl(null);
                    }}
                    placeholder="https://... или загрузите файл"
                    className="h-8 flex-1 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                  />
                  <label className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] px-2.5 text-xs font-medium text-[#111111] hover:bg-[#f0f0f0]">
                    {uploadMutation.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    Загрузить
                    <input
                      type="file"
                      accept="image/*,video/mp4,video/quicktime"
                      className="hidden"
                      disabled={isReadOnly}
                      onChange={handleFileUpload}
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Текст / подпись */}
            <div className="space-y-1">
              <label className="text-[11px] font-medium uppercase tracking-wider text-[#666666]">
                Текст / подпись
              </label>
              <textarea
                value={text}
                disabled={isReadOnly}
                onChange={(e) => {
                  setText(e.target.value);
                  setBurnedMediaUrl(null);
                }}
                rows={3}
                placeholder="Введите текст истории или призыв к действию..."
                className="w-full rounded-[8px] border border-[#e5e5e5] bg-white p-2.5 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none"
              />
            </div>

            {/* Ссылка и текст кнопки */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[11px] font-medium uppercase tracking-wider text-[#666666]">
                  Ссылка (URL)
                </label>
                <input
                  type="url"
                  value={linkUrl}
                  disabled={isReadOnly}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://remtoua.getvoxly.ru"
                  className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium uppercase tracking-wider text-[#666666]">
                  Текст стикера / кнопки
                </label>
                <input
                  type="text"
                  value={linkText}
                  disabled={isReadOnly}
                  onChange={(e) => setLinkText(e.target.value)}
                  placeholder="Подробнее / Записаться"
                  className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                />
              </div>
            </div>

            {/* Адаптивный блок оформления: WhatsApp / Instagram / MAX Canvas burn-in */}
            {(channel === "whatsapp" || channel === "instagram" || channel === "max") && (
              <div className="space-y-2.5 rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#111111]">
                    Оформление{" "}
                    {channel === "whatsapp"
                      ? "WhatsApp"
                      : channel === "max"
                        ? "MAX"
                        : "Instagram"}{" "}
                    (Canvas 9:16)
                  </span>
                  {channel === "whatsapp" && (
                    <label className="flex items-center gap-1.5 text-xs text-[#666666]">
                      <span>Текстовый статус</span>
                      <Switch checked={waTextOnly} onCheckedChange={setWaTextOnly} />
                    </label>
                  )}
                </div>

                {channel === "whatsapp" && waTextOnly && (
                  <div className="flex flex-wrap items-center gap-2">
                    {WA_BG_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setWaBgColor(hex)}
                        className={cn(
                          "h-6 w-6 rounded-full border-2 cursor-pointer",
                          waBgColor === hex ? "border-[#111111]" : "border-transparent",
                        )}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                    <select
                      value={waFont}
                      onChange={(e) => setWaFont(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)}
                      className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                    >
                      <option value={1}>Serif</option>
                      <option value={2}>Norican</option>
                      <option value={3}>Bryndan Write</option>
                      <option value={4}>Bebas Neue</option>
                      <option value={5}>Oswald Heavy</option>
                    </select>
                  </div>
                )}

                {!waTextOnly && (
                  <>
                    <label className="flex items-center justify-between text-xs text-[#333333]">
                      <span>Впечь текст и стикер-плашку поверх фото (Canvas)</span>
                      <Switch checked={burnInOverlay} onCheckedChange={setBurnInOverlay} />
                    </label>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <input
                        type="text"
                        value={overlayStickerLabel}
                        onChange={(e) => setOverlayStickerLabel(e.target.value)}
                        placeholder="Текст плашки CTA"
                        className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                      />
                      <input
                        type="text"
                        value={overlayEmoji}
                        onChange={(e) => setOverlayEmoji(e.target.value)}
                        placeholder="Эмодзи (🔥)"
                        className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                      />
                      <select
                        value={overlayPosition}
                        onChange={(e) =>
                          setOverlayPosition(e.target.value as "top" | "center" | "bottom")
                        }
                        className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                      >
                        <option value="top">Сверху</option>
                        <option value="center">По центру</option>
                        <option value="bottom">Снизу</option>
                      </select>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBurning || uploadMutation.isPending}
                      onClick={() => void handleBurnInPreview()}
                      className="h-7 rounded-[6px] border-[#e5e5e5] bg-white text-xs text-[#111111]"
                    >
                      {isBurning && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />}
                      Сформировать превью с плашкой
                    </Button>
                    {burnedMediaUrl && (
                      <p className="text-[11px] text-emerald-700">
                        Готово: изображение с впечённой плашкой сохранено и будет отправлено.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Адаптивный блок оформления: Telegram / Business */}
            {(channel === "telegram" || channel === "telegram_bot") && (
              <div className="space-y-2.5 rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3">
                <span className="block text-xs font-semibold text-[#111111]">
                  Стикеры и параметры Telegram
                </span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={reactionEmoji}
                    onChange={(e) => setReactionEmoji(e.target.value)}
                    placeholder="Реакция-стикер (🔥)"
                    className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                  />
                  <input
                    type="text"
                    value={weatherTemp}
                    onChange={(e) => setWeatherTemp(e.target.value)}
                    placeholder="Погода °C (напр. 22)"
                    className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                  />
                  <input
                    type="text"
                    value={weatherEmoji}
                    onChange={(e) => setWeatherEmoji(e.target.value)}
                    placeholder="Эмодзи погоды"
                    className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                  />
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[#888888]" />
                    <input
                      type="text"
                      value={geoLat}
                      onChange={(e) => setGeoLat(e.target.value)}
                      placeholder="Широта (55.75)"
                      className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                    />
                  </div>
                  <input
                    type="text"
                    value={geoLong}
                    onChange={(e) => setGeoLong(e.target.value)}
                    placeholder="Долгота (37.61)"
                    className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                  {channel === "telegram" && (
                    <select
                      value={privacy}
                      onChange={(e) =>
                        setPrivacy(e.target.value as "all" | "contacts" | "close_friends")
                      }
                      className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                    >
                      <option value="all">Все</option>
                      <option value="contacts">Контакты</option>
                      <option value="close_friends">Близкие друзья</option>
                    </select>
                  )}
                  <label className="flex items-center gap-1.5 text-[#333333]">
                    <Switch checked={pinned} onCheckedChange={setPinned} />
                    Закрепить в профиле
                  </label>
                  <label className="flex items-center gap-1.5 text-[#333333]">
                    <Switch checked={noforwards} onCheckedChange={setNoforwards} />
                    Запретить пересылку
                  </label>
                </div>
              </div>
            )}

            {/* Адаптивный блок оформления: VK */}
            {channel === "vk" && (
              <div className="space-y-2 rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3">
                <span className="block text-xs font-semibold text-[#111111]">
                  Стикеры и параметры ВКонтакте
                </span>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={vkHashtag}
                    onChange={(e) => setVkHashtag(e.target.value)}
                    placeholder="#хештег"
                    className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                  />
                  <input
                    type="text"
                    value={vkMention}
                    onChange={(e) => setVkMention(e.target.value)}
                    placeholder="@упоминание"
                    className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                  />
                </div>
                <label className="flex items-center gap-1.5 text-xs text-[#333333]">
                  <Switch checked={vkAddToNews} onCheckedChange={setVkAddToNews} />
                  Показывать в ленте новостей
                </label>
              </div>
            )}

            {/* Параметры приватности и сохранения для MAX */}
            {channel === "max" && (
              <div className="space-y-2 rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3">
                <span className="block text-xs font-semibold text-[#111111]">
                  Приватность и сохранение MAX
                </span>
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <select
                    value={privacy === "close_friends" ? "contacts" : privacy}
                    onChange={(e) => setPrivacy(e.target.value as "all" | "contacts")}
                    className="h-7 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs"
                  >
                    <option value="all">Все</option>
                    <option value="contacts">Только контакты</option>
                  </select>
                  <label className="flex items-center gap-1.5 text-[#333333]">
                    <Switch checked={noforwards} onCheckedChange={setNoforwards} />
                    Запретить сохранение
                  </label>
                </div>
                <p className="text-[11px] text-[#666666]">
                  Ссылка выше отправляется как нативный кликабельный слой MAX (clickableLink). Текст и плашка впекаются поверх фото через Canvas 9:16.
                </p>
              </div>
            )}

            {/* Время публикации и автоудаления */}
            <div className="space-y-3 rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111111]">
                <Calendar className="h-3.5 w-3.5 text-[#4a38f5]" />
                Время публикации и автоудаления
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-[11px] text-[#666666]">
                    Публикация (пусто = сейчас)
                  </label>
                  <DateTimePicker
                    value={scheduledAt}
                    onChange={setScheduledAt}
                    disabled={isReadOnly}
                    placeholder="Опубликовать сразу"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#666666]">TTL на площадке</label>
                  <select
                    value={ttlSeconds}
                    disabled={isReadOnly}
                    onChange={(e) => setTtlSeconds(Number(e.target.value))}
                    className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111]"
                  >
                    {(caps?.allowedTtlSeconds ?? [86400]).map((sec) => (
                      <option key={sec} value={sec}>
                        {Math.round(sec / 3600)} ч
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] text-[#666666]">Автоудаление с площадки</label>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={autoDeleteMode}
                    disabled={isReadOnly}
                    onChange={(e) =>
                      setAutoDeleteMode(e.target.value as "ttl" | "after_hours" | "exact")
                    }
                    className="h-8 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111]"
                  >
                    <option value="ttl">По TTL площадки</option>
                    <option value="after_hours">Через N часов после публикации</option>
                    <option value="exact">В точную дату и время</option>
                  </select>

                  {autoDeleteMode === "after_hours" && (
                    <input
                      type="number"
                      min={1}
                      max={168}
                      value={autoDeleteHours}
                      onChange={(e) => setAutoDeleteHours(Math.max(1, Number(e.target.value) || 1))}
                      className="h-8 w-20 rounded-[8px] border border-[#e5e5e5] bg-white px-2 font-mono text-xs tabular-nums"
                    />
                  )}

                  {autoDeleteMode === "exact" && (
                    <DateTimePicker
                      value={deleteAt}
                      onChange={setDeleteAt}
                      disabled={isReadOnly}
                      placeholder="Когда удалить"
                    />
                  )}
                </div>
              </div>
            </div>

            {initialStory?.errorMessage && (
              <div className="rounded-[6px] border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
                Ошибка: {initialStory.errorMessage}
              </div>
            )}

            {/* Действия */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#e5e5e5]">
              <div className="flex items-center gap-2">
                {initialStory &&
                  initialStory.status === "published" &&
                  initialStory.externalStoryId && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={deleteRemoteMutation.isPending}
                      onClick={() => void handleDeleteRemote()}
                      className="h-8 gap-1.5 rounded-[8px] border-rose-200 text-xs text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Удалить с площадки
                    </Button>
                  )}
                {initialStory && initialStory.status === "failed" && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={publishMutation.isPending}
                    onClick={() => {
                      void publishMutation
                        .mutateAsync(initialStory.id)
                        .then(() => {
                          toast.success("Сторис опубликована");
                          onClose();
                        })
                        .catch((err) => toast.error(err instanceof Error ? err.message : "Ошибка"));
                    }}
                    className="h-8 rounded-[8px] bg-[#4a38f5] text-xs text-white hover:bg-[#3d2ee0]"
                  >
                    Повторить отправку
                  </Button>
                )}
              </div>

              {!isReadOnly && (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleSave(true)}
                    disabled={createMutation.isPending || updateMutation.isPending}
                    className="h-8 rounded-[8px] border-[#e5e5e5] text-xs"
                  >
                    Черновик
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleSave(false)}
                    disabled={createMutation.isPending || updateMutation.isPending}
                    className="h-8 gap-1.5 rounded-[8px] bg-[#4a38f5] px-4 text-xs font-medium text-white hover:bg-[#3d2ee0]"
                  >
                    {(createMutation.isPending || updateMutation.isPending) ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {scheduledAt ? "Запланировать" : "Опубликовать сейчас"}
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Правая часть — живой предпросмотр 9:16 */}
          <div className="flex flex-col items-center lg:col-span-5">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#888888]">
              <Smartphone className="h-3.5 w-3.5" />
              Предпросмотр (9:16)
            </div>
            <div className="relative flex h-[460px] w-[258px] flex-col overflow-hidden rounded-[32px] border border-[#e5e5e5] bg-black p-2.5 shadow-md">
              <div
                className="relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[22px] p-3.5 text-white"
                style={{
                  background: `linear-gradient(135deg, ${waBgColor} 0%, #1e1b4b 100%)`,
                }}
              >
                {previewUrl && mediaType === "photo" && !waTextOnly && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewUrl}
                    alt="Превью сторис"
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                )}
                <div className="relative z-10 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-white/20 text-[10px] font-bold backdrop-blur-xs">
                      GV
                    </div>
                    <div className="text-[11px] leading-tight">
                      <p className="font-semibold">
                        {activeAccount?.label || "GETVOXLY"}
                      </p>
                      <p className="text-[9px] text-white/80">
                        {scheduledAt ? scheduledAt.replace("T", " ") : "Сейчас"}
                      </p>
                    </div>
                  </div>
                  <TagPill color="slate" className="bg-black/40 text-white text-[9px]">
                    {channel}
                  </TagPill>
                </div>

                {!burnedMediaUrl && (
                  <div className="relative z-10 my-auto px-1 text-center">
                    <p className="rounded-[10px] bg-black/45 px-2.5 py-2 text-[12px] font-medium leading-relaxed backdrop-blur-xs">
                      {text || "Ваш текст истории будет отображаться здесь..."}
                    </p>
                  </div>
                )}

                {!burnedMediaUrl && (linkUrl || overlayStickerLabel) && (
                  <div className="relative z-10 flex justify-center pb-1">
                    <span className="rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-black shadow-xs">
                      {[overlayEmoji, overlayStickerLabel || linkText || "Перейти"]
                        .filter(Boolean)
                        .join(" ")}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
