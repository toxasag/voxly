"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  Bot,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Forward,
  Languages,
  Loader2,
  MessageCircle,
  Paperclip,
  Pause,
  Play,
  PowerOff,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  UploadCloud,
  UserX,
} from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/apiClient";
import { readAccessToken } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/shared/EmptyState";
import { Skeleton } from "@/components/shared/Skeleton";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { useDeal, useMarkDealPersonal, useUnmarkDealPersonal } from "@/lib/api/use-deals";
import { useContact, useSetContactPersonal } from "@/lib/api/use-contacts";
import {
  useCrmChat,
  useUploadCrmMedia,
  useSendPresenceHeartbeat,
  type ChatMessageDTO,
  type CrmChatEntityType,
  type SendFromOptionDTO,
  type AudioTranscriptMetadata,
  type DocumentInfoMetadata,
} from "@/lib/api/use-crm-chat";
import { useChatStream } from "@/lib/api/use-chat-stream";
import { useMarkEntityNotificationsRead } from "@/lib/notifications/use-inapp-notifications";
import {
  TelegramComposer,
  type AttachedFile,
  validateAndProcessFiles,
} from "./TelegramComposer";
import { DialogueFeedbackModal } from "@/components/ai-bots/DialogueFeedbackModal";

export interface CrmChatViewProps {
  entityType: CrmChatEntityType;
  entityId: string;
  entityName?: string;
  className?: string;
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return new Intl.DateTimeFormat("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return "";
  }
}

function formatDateHeader(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const today = new Date();
    const isToday =
      d.getDate() === today.getDate() &&
      d.getMonth() === today.getMonth() &&
      d.getFullYear() === today.getFullYear();

    if (isToday) return "Сегодня";

    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday =
      d.getDate() === yesterday.getDate() &&
      d.getMonth() === yesterday.getMonth() &&
      d.getFullYear() === yesterday.getFullYear();

    if (isYesterday) return "Вчера";

    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(d);
  } catch {
    return "";
  }
}

function formatLastSeen(iso: string | null | undefined, isOnline: boolean): string {
  if (isOnline) return "В сети";
  if (!iso) return "Не в сети";

  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "Не в сети";

    const now = new Date();
    const diffSec = Math.floor((now.getTime() - d.getTime()) / 1000);

    if (diffSec < 60) return "Был(а) только что";
    if (diffSec < 3600) {
      const mins = Math.max(1, Math.floor(diffSec / 60));
      return `Был(а) ${mins} мин назад`;
    }

    const isToday =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();

    const timeStr = new Intl.DateTimeFormat("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);

    if (isToday) return `Был(а) сегодня в ${timeStr}`;

    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday =
      d.getDate() === yesterday.getDate() &&
      d.getMonth() === yesterday.getMonth() &&
      d.getFullYear() === yesterday.getFullYear();

    if (isYesterday) return `Был(а) вчера в ${timeStr}`;

    const dateStr = new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "short",
    }).format(d);

    return `Был(а) ${dateStr} в ${timeStr}`;
  } catch {
    return "Не в сети";
  }
}

function normalizeChannel(ch: string | undefined): string {
  if (!ch) return "unknown";
  const lower = ch.toLowerCase();
  if (lower === "rumax") return "max";
  return lower;
}

function getChannelBadge(channel: string) {
  switch (channel.toLowerCase()) {
    case "telegram":
      return {
        slug: "telegram",
        label: "Telegram",
        color: "text-[#229ed9] bg-[#229ed9]/10 border-[#229ed9]/25",
        activeBorder: "border-[#229ed9] text-[#229ed9]",
        badgeBg: "bg-[#229ed9]/15 text-[#229ed9]",
        dotColor: "bg-[#229ed9]",
      };
    case "whatsapp":
      return {
        slug: "whatsapp",
        label: "WhatsApp",
        color: "text-[#16a34a] bg-[#16a34a]/10 border-[#16a34a]/25",
        activeBorder: "border-[#16a34a] text-[#16a34a]",
        badgeBg: "bg-[#16a34a]/15 text-[#16a34a]",
        dotColor: "bg-[#16a34a]",
      };
    case "max":
    case "rumax":
      return {
        slug: "max",
        label: "MAX",
        color: "text-[#4a38f5] bg-[#4a38f5]/10 border-[#4a38f5]/25",
        activeBorder: "border-[#4a38f5] text-[#4a38f5]",
        badgeBg: "bg-[#4a38f5]/15 text-[#4a38f5]",
        dotColor: "bg-[#4a38f5]",
      };
    case "webchat":
      return {
        slug: "webchat",
        label: "Онлайн-чат",
        color: "text-[#666666] bg-[#f0f0f0] border-[#e5e5e5]",
        activeBorder: "border-[#666666] text-[#111111]",
        badgeBg: "bg-[#f0f0f0] text-[#111111]",
        dotColor: "bg-[#888888]",
      };
    default:
      return {
        slug: channel.toLowerCase(),
        label: channel.toUpperCase(),
        color: "text-[#666666] bg-[#f0f0f0] border-[#e5e5e5]",
        activeBorder: "border-[#666666] text-[#111111]",
        badgeBg: "bg-[#f0f0f0] text-[#111111]",
        dotColor: "bg-[#888888]",
      };
  }
}

function getAuthTokenForUrl(): string | null {
  if (typeof window === "undefined") return null;
  return readAccessToken() || localStorage.getItem("getvoxly_access_token") || null;
}

function resolveAttachmentUrl(attachment: string, download = false): string {
  const token = getAuthTokenForUrl();
  const tokenPart = token ? `token=${encodeURIComponent(token)}` : "";
  const downloadPart = download ? "download=1" : "";
  const queryStr = [tokenPart, downloadPart].filter(Boolean).join("&");
  const sep = (url: string) => (url.includes("?") ? "&" : "?");

  if (attachment.startsWith("http://") || attachment.startsWith("https://")) {
    return queryStr ? `${attachment}${sep(attachment)}${queryStr}` : attachment;
  }
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "https://api.getvoxly.ru";
  const cleanBase = apiBase.replace(/\/+$/, "");
  const rawPath = attachment.startsWith("/") ? attachment : `/${attachment}`;
  const [pathname, search] = rawPath.split("?");
  let encodedPath = pathname;
  try {
    encodedPath = encodeURI(decodeURI(pathname));
  } catch {
    encodedPath = encodeURI(pathname);
  }
  const cleanPath = search ? `${encodedPath}?${search}` : encodedPath;
  return queryStr ? `${cleanBase}${cleanPath}${sep(cleanPath)}${queryStr}` : `${cleanBase}${cleanPath}`;
}

function getMessageAttachmentUrl(messageId: string, download = false): string {
  const token = getAuthTokenForUrl();
  const tokenPart = token ? `token=${encodeURIComponent(token)}` : "";
  const downloadPart = download ? "download=1" : "";
  const queryStr = [tokenPart, downloadPart].filter(Boolean).join("&");
  const sep = (url: string) => (url.includes("?") ? "&" : "?");
  const apiBase = process.env.NEXT_PUBLIC_API_URL || "https://api.getvoxly.ru";
  const cleanBase = apiBase.replace(/\/+$/, "");
  const base = `${cleanBase}/api/v1/crm/messages/${messageId}/attachment`;
  return queryStr ? `${base}${sep(base)}${queryStr}` : base;
}

function parseFilePlaceholder(content?: string): string | null {
  if (!content) return null;
  const match = content.match(/\[файл:\s*([^\]]+)\]/i);
  return match && match[1] ? match[1].trim() : null;
}

function isImageAttachment(attachment?: string | null, attachmentType?: string | null, fileName?: string | null): boolean {
  if (attachmentType && attachmentType.startsWith("image/")) return true;
  if (attachment && /\.(jpe?g|png|webp|gif|svg|heic|bmp)$/i.test(attachment.split("?")[0] || "")) return true;
  if (fileName && /\.(jpe?g|png|webp|gif|svg|heic|bmp)$/i.test(fileName)) return true;
  return false;
}

function isVideoAttachment(attachment?: string | null, attachmentType?: string | null, fileName?: string | null): boolean {
  if (attachmentType && attachmentType.startsWith("video/")) return true;
  if (attachment && /\.(mp4|mov|avi|mkv|webm)$/i.test(attachment.split("?")[0] || "")) return true;
  if (fileName && /\.(mp4|mov|avi|mkv|webm)$/i.test(fileName)) return true;
  return false;
}

function isAudioAttachment(attachment?: string | null, attachmentType?: string | null, fileName?: string | null): boolean {
  if (attachmentType && attachmentType.startsWith("audio/")) return true;
  if (attachment && /\.(mp3|ogg|opus|wav|m4a|aac)$/i.test(attachment.split("?")[0] || "")) return true;
  if (fileName && /\.(mp3|ogg|opus|wav|m4a|aac)$/i.test(fileName)) return true;
  return false;
}

function extractAttachmentFileName(attachment: string): string {
  const rawBase = attachment.split("?")[0]?.split("/").pop() || "Документ";
  const cleaned = rawBase.replace(/^[0-9a-fA-F-]+_[0-9a-fA-F-]+_/, "");
  return decodeURIComponent(cleaned || rawBase);
}

function getAttachmentInfo(
  attachment?: string | null,
  attachmentType?: string | null,
  content?: string,
  messageId?: string,
) {
  const placeholder = parseFilePlaceholder(content);
  let resolvedUrl = "";
  let downloadUrl = "";
  let fileName = "";

  if (attachment) {
    resolvedUrl = resolveAttachmentUrl(attachment, false);
    downloadUrl = resolveAttachmentUrl(attachment, true);
    const realFileName = extractAttachmentFileName(attachment);

    // Если в content передан явный плейсхолдер вида [файл: имя] — используем его,
    // иначе берём настоящее имя файла из пути вложения (ни в коем случае не текст сообщения)
    if (placeholder) {
      fileName = placeholder;
    } else {
      fileName = realFileName;
    }
  } else if (messageId) {
    resolvedUrl = getMessageAttachmentUrl(messageId, false);
    downloadUrl = getMessageAttachmentUrl(messageId, true);
    fileName = placeholder || "Документ";
  }

  const isAudio = isAudioAttachment(attachment, attachmentType, fileName);
  const isImage = isImageAttachment(attachment, attachmentType, fileName);
  const isVideo = isVideoAttachment(attachment, attachmentType, fileName);

  const extMatch = (fileName || "").match(/\.([a-zA-Z0-9]+)$/) || (attachment ? attachment.split("?")[0]?.match(/\.([a-zA-Z0-9]+)$/) : null);
  const ext = extMatch ? extMatch[1]?.toUpperCase() || "FILE" : (attachmentType?.split("/")[1] || "FILE").toUpperCase();

  let typeLabel = `${ext} документ`;
  if (["DOC", "DOCX"].includes(ext) || attachmentType?.includes("word")) {
    typeLabel = `Документ Word (${ext})`;
  } else if (["XLS", "XLSX"].includes(ext) || attachmentType?.includes("sheet") || attachmentType?.includes("excel")) {
    typeLabel = `Таблица Excel (${ext})`;
  } else if (ext === "PDF" || attachmentType?.includes("pdf")) {
    typeLabel = `Документ PDF`;
  } else if (isVideo) {
    typeLabel = `Видео (${ext})`;
  } else if (isAudio) {
    typeLabel = `Аудиозапись (${ext})`;
  }

  return {
    url: resolvedUrl,
    downloadUrl,
    isImage,
    isVideo,
    isAudio,
    fileName: fileName || "Документ",
    ext,
    typeLabel,
  };
}

function formatAudioTime(sec: number): string {
  if (isNaN(sec) || !isFinite(sec)) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function ChatAudioPlayer({
  src,
  fileName,
  downloadUrl,
}: {
  src: string;
  fileName: string;
  downloadUrl?: string;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hasError, setHasError] = useState(false);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
    } else {
      audioRef.current.play().catch(() => setHasError(true));
    }
  };

  const handleTimeUpdate = () => {
    if (!audioRef.current) return;
    setCurrentTime(audioRef.current.currentTime);
  };

  const handleLoadedMetadata = () => {
    if (!audioRef.current) return;
    setDuration(audioRef.current.duration || 0);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = Number(e.target.value);
    setCurrentTime(time);
    if (audioRef.current) {
      audioRef.current.currentTime = time;
    }
  };

  return (
    <div className="mt-2 flex w-full max-w-[340px] flex-col gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2.5 shadow-2xs transition-colors hover:border-[#cccccc]">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onEnded={() => setIsPlaying(false)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onError={() => setHasError(true)}
        className="hidden"
      />
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={togglePlay}
            disabled={hasError}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#4a38f5] text-white shadow-2xs transition-colors hover:bg-[#3d2ee0] disabled:opacity-50"
            title={isPlaying ? "Пауза" : "Воспроизвести"}
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 fill-current ml-0.5" />
            )}
          </button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[12px] font-medium text-[#111111]" title={fileName}>
              {fileName}
            </div>
            <div className="text-[10px] text-[#666666] tabular-nums">
              {formatAudioTime(currentTime)} / {formatAudioTime(duration)}
            </div>
          </div>
        </div>
        {downloadUrl && (
          <a
            href={downloadUrl}
            download={fileName}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[#e5e5e5] bg-white text-[#666666] shadow-2xs transition-colors hover:bg-[#f0f0f0] hover:text-[#111111]"
            title="Скачать аудио"
          >
            <Download className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
      <div className="px-1">
        <input
          type="range"
          min="0"
          max={duration || 100}
          step="0.1"
          value={currentTime}
          onChange={handleSeek}
          className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[#e5e5e5] accent-[#4a38f5]"
        />
      </div>
    </div>
  );
}

function ChatImageAttachment({
  url,
  downloadUrl,
  fileName,
}: {
  url: string;
  downloadUrl?: string;
  fileName: string;
}) {
  const [hasError, setHasError] = useState(false);

  if (hasError) {
    return (
      <div className="mt-2 flex items-center justify-between gap-3 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3 py-2 shadow-2xs max-w-[320px]">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-[#111111]" title={fileName}>
            {fileName || "Изображение"}
          </div>
          <div className="text-[11px] text-[#666666]">Не удалось загрузить превью</div>
        </div>
        <a
          href={downloadUrl || url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-[11px] font-medium text-[#4a38f5] transition-colors hover:bg-[#f0f0f0]"
        >
          <ExternalLink className="h-3 w-3" />
          <span>Открыть</span>
        </a>
      </div>
    );
  }

  return (
    <div className="mt-2 overflow-hidden rounded-[8px] border border-[#e5e5e5] bg-white shadow-2xs group relative max-w-[320px]">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="block overflow-hidden"
        title="Открыть фото в полном размере"
      >
        <img
          src={url}
          alt={fileName || "Изображение"}
          onError={() => setHasError(true)}
          className="max-h-72 w-auto max-w-full rounded-[6px] object-cover transition-transform duration-150 group-hover:scale-[1.01]"
          loading="lazy"
        />
      </a>
      <a
        href={downloadUrl || url}
        download={fileName}
        target="_blank"
        rel="noopener noreferrer"
        className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100 hover:bg-black/80 shadow-xs"
        title="Скачать изображение"
      >
        <Download className="h-3.5 w-3.5" />
      </a>
    </div>
  );
}

function AudioTranscriptBadge({
  transcript,
  messageId,
  onEnrich,
}: {
  transcript?: AudioTranscriptMetadata | null;
  messageId: string;
  onEnrich?: (messageId: string) => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const handleCopy = () => {
    if (!transcript?.text) return;
    navigator.clipboard.writeText(transcript.text).then(() => {
      setCopied(true);
      toast.success("Транскрипция скопирована");
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleTranscribe = async () => {
    if (isLoading) return;
    setIsLoading(true);
    try {
      if (onEnrich) {
        onEnrich(messageId);
      } else {
        await apiClient.post(`/api/v1/crm/messages/${messageId}/transcribe`, {});
      }
    } catch {
      toast.error("Не удалось запустить транскрибацию");
    } finally {
      setIsLoading(false);
    }
  };

  if (isLoading || transcript?.status === "pending") {
    return (
      <div className="mt-1.5 flex w-full max-w-[340px] items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2 text-xs text-[#666666] shadow-2xs">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4a38f5]" />
        <span>Распознавание речи...</span>
      </div>
    );
  }

  if (transcript && transcript.status === "completed" && transcript.text) {
    const isLongText = transcript.text.length > 140;

    return (
      <div className="mt-1.5 w-full max-w-[340px] rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2.5 text-xs shadow-2xs transition-colors hover:border-[#cccccc]">
        <div className="mb-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#4a38f5]">
            <Sparkles className="h-3 w-3" />
            <span>Транскрипция</span>
            {Boolean(transcript.duration) && (
              <span className="text-[10px] text-[#888888] tabular-nums font-mono">
                ({formatAudioTime(transcript.duration || 0)})
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleCopy}
            title={copied ? "Скопировано" : "Скопировать текст"}
            className="flex h-5 w-5 items-center justify-center rounded-[4px] border border-[#e5e5e5] bg-white text-[#666666] transition-colors hover:bg-[#f0f0f0] hover:text-[#111111] cursor-pointer"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
          </button>
        </div>
        <p className={cn("text-[12px] leading-relaxed text-[#222222]", !isExpanded && isLongText && "line-clamp-3")}>
          {transcript.text}
        </p>
        {isLongText && (
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className="mt-1 flex items-center gap-0.5 text-[11px] font-medium text-[#4a38f5] hover:text-[#3d2ee0] transition-colors cursor-pointer"
          >
            {isExpanded ? (
              <>
                <span>Свернуть</span>
                <ChevronUp className="h-3 w-3" />
              </>
            ) : (
              <>
                <span>Читать полностью</span>
                <ChevronDown className="h-3 w-3" />
              </>
            )}
          </button>
        )}
      </div>
    );
  }

  if (transcript && transcript.status === "failed") {
    return (
      <div className="mt-1.5 flex w-full max-w-[340px] items-center justify-between rounded-[8px] border border-[#f0f0f0] bg-[#fafafa] px-2.5 py-1.5 text-[11px] text-[#888888]">
        <span>Не удалось расшифровать</span>
        <button
          type="button"
          onClick={handleTranscribe}
          className="font-medium text-[#4a38f5] hover:underline cursor-pointer"
        >
          Повторить
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={handleTranscribe}
      className="mt-1 inline-flex items-center gap-1 rounded-[4px] px-1 py-0.5 text-[11px] font-medium text-[#666666] hover:bg-[#f0f0f0] hover:text-[#4a38f5] transition-colors cursor-pointer"
    >
      <Sparkles className="h-3 w-3 text-[#4a38f5]" />
      <span>Расшифровать запись</span>
    </button>
  );
}

function DocumentSummaryCard({
  documentInfo,
  messageId,
  onEnrich,
}: {
  documentInfo?: DocumentInfoMetadata | null;
  messageId: string;
  onEnrich?: (messageId: string) => void;
}) {
  const [isLoading, setIsLoading] = useState(false);

  const handleEnrich = async () => {
    if (isLoading) return;
    setIsLoading(true);
    try {
      if (onEnrich) {
        onEnrich(messageId);
      } else {
        await apiClient.post(`/api/v1/crm/messages/${messageId}/enrich`, {});
      }
    } catch {
      toast.error("Не удалось проанализировать документ");
    } finally {
      setIsLoading(false);
    }
  };

  if (isLoading || documentInfo?.status === "pending") {
    return (
      <div className="mt-1.5 flex w-full max-w-[360px] items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2 text-xs text-[#666666] shadow-2xs">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4a38f5]" />
        <span>Анализ документа...</span>
      </div>
    );
  }

  if (documentInfo && documentInfo.status === "completed" && (documentInfo.summary || documentInfo.doc_type)) {
    return (
      <div className="mt-1.5 w-full max-w-[360px] rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2.5 text-xs shadow-2xs transition-colors hover:border-[#cccccc]">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 rounded-[4px] bg-[#4a38f5]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#4a38f5] tracking-wide">
            <FileText className="h-2.5 w-2.5" />
            <span>{documentInfo.doc_type || "Документ"}</span>
          </span>
          <div className="flex items-center gap-1 text-[10px] text-[#888888] tabular-nums font-mono">
            {Boolean(documentInfo.file_size) && <span>{formatFileSize(documentInfo.file_size)}</span>}
            {Boolean(documentInfo.pages_count) && <span>· {documentInfo.pages_count} стр.</span>}
          </div>
        </div>
        {documentInfo.summary && (
          <p className="mt-1.5 text-[12px] leading-snug text-[#333333]">
            {documentInfo.summary}
          </p>
        )}
        {documentInfo.attributes && Object.keys(documentInfo.attributes).length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {Object.entries(documentInfo.attributes).map(([key, val]) => (
              <span
                key={key}
                className="inline-flex items-center rounded-[4px] border border-[#e5e5e5] bg-white px-1.5 py-0.5 text-[10px] text-[#555555]"
              >
                <span className="text-[#888888] mr-1">{key}:</span>
                <span className="font-medium text-[#111111]">{val}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={handleEnrich}
      className="mt-1 inline-flex items-center gap-1 rounded-[4px] px-1 py-0.5 text-[11px] font-medium text-[#666666] hover:bg-[#f0f0f0] hover:text-[#4a38f5] transition-colors cursor-pointer"
    >
      <Sparkles className="h-3 w-3 text-[#4a38f5]" />
      <span>Определить тип документа</span>
    </button>
  );
}

export function stripTechnicalMessageMetadata(content: string): string {
  if (!content) return "";
  const technicalRegex = /^\s*(?:\[(?:Устройство|Страница|UTM|Реклама ClickID|Яндекс ID|YM ClientID|GA ClientID|Top\.Mail\.ru|История переходов|Визит №|Черновик)[^\]]*\]\s*)+/gi;
  return content.replace(technicalRegex, "").trim();
}

function renderChatMessageContent(content: string): React.ReactNode {
  if (!content) return null;

  const clean = stripTechnicalMessageMetadata(content);
  if (!clean) return null;

  const lines = clean.split("\n");

  return lines.map((line, lineIdx) => {
    const isQuote = /^>\s?/.test(line);
    const lineText = isQuote ? line.replace(/^>\s?/, "") : line;

    // Регулярное выражение для распознавания форматирования Markdown и HTML
    const regex = /(\*\*\*[^*]+?\*\*\*|\*\*[^*]+?\*\*|<b>.*?<\/b>|<strong>.*?<\/strong>|(?<!\*)\*[^*]+?\*(?!\*)|<i>.*?<\/i>|<em>.*?<\/em>|<u>.*?<\/u>|~~[^~]+?~~|<s>.*?<\/s>|<del>.*?<\/del>|`[^`]+?`|<code>.*?<\/code>|\|\|[^|]+?\|\||\[[^\]]+?\]\([^)]+?\)|https?:\/\/[^\s]+)/g;
    const parts = lineText.split(regex);

    const rendered = parts.map((part, partIdx) => {
      if (!part) return null;

      // Bold + Italic
      if (part.startsWith("***") && part.endsWith("***") && part.length >= 6) {
        return (
          <strong key={partIdx} className="font-semibold italic text-[#111111]">
            {part.slice(3, -3)}
          </strong>
        );
      }
      // Bold
      if (
        (part.startsWith("**") && part.endsWith("**") && part.length >= 4) ||
        (part.startsWith("<b>") && part.endsWith("</b>")) ||
        (part.startsWith("<strong>") && part.endsWith("</strong>"))
      ) {
        const text = part.startsWith("**")
          ? part.slice(2, -2)
          : part.startsWith("<b>")
          ? part.slice(3, -4)
          : part.slice(8, -9);
        return (
          <strong key={partIdx} className="font-semibold text-[#111111]">
            {text}
          </strong>
        );
      }
      // Italic
      if (
        (part.startsWith("*") && part.endsWith("*") && part.length >= 2) ||
        (part.startsWith("<i>") && part.endsWith("</i>")) ||
        (part.startsWith("<em>") && part.endsWith("</em>"))
      ) {
        const text = part.startsWith("*")
          ? part.slice(1, -1)
          : part.startsWith("<i>")
          ? part.slice(3, -4)
          : part.slice(4, -5);
        return (
          <em key={partIdx} className="italic text-[#111111]">
            {text}
          </em>
        );
      }
      // Underline
      if (part.startsWith("<u>") && part.endsWith("</u>") && part.length >= 7) {
        return (
          <u key={partIdx} className="underline text-[#111111]">
            {part.slice(3, -4)}
          </u>
        );
      }
      // Strikethrough
      if (
        (part.startsWith("~~") && part.endsWith("~~") && part.length >= 4) ||
        (part.startsWith("<s>") && part.endsWith("</s>")) ||
        (part.startsWith("<del>") && part.endsWith("</del>"))
      ) {
        const text = part.startsWith("~~")
          ? part.slice(2, -2)
          : part.startsWith("<s>")
          ? part.slice(3, -4)
          : part.slice(5, -6);
        return (
          <s key={partIdx} className="line-through text-[#666666]">
            {text}
          </s>
        );
      }
      // Code
      if (
        (part.startsWith("`") && part.endsWith("`") && part.length >= 2) ||
        (part.startsWith("<code>") && part.endsWith("</code>"))
      ) {
        const text = part.startsWith("`") ? part.slice(1, -1) : part.slice(6, -7);
        return (
          <code
            key={partIdx}
            className="rounded bg-black/[0.06] px-1 py-0.5 font-mono text-[12px] text-[#111111]"
          >
            {text}
          </code>
        );
      }
      // Spoiler
      if (part.startsWith("||") && part.endsWith("||") && part.length >= 4) {
        return (
          <span
            key={partIdx}
            className="cursor-pointer rounded bg-[#e5e5e5] px-1 py-0.2 text-transparent hover:text-[#111111] transition-colors select-none"
            title="Спойлер (наведите для просмотра)"
          >
            {part.slice(2, -2)}
          </span>
        );
      }
      // Link: [text](url)
      if (part.startsWith("[") && part.includes("](") && part.endsWith(")")) {
        const linkMatch = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (linkMatch && linkMatch[1] && linkMatch[2]) {
          return (
            <a
              key={partIdx}
              href={linkMatch[2]}
              target="_blank"
              rel="noreferrer"
              className="text-[#2aabee] underline hover:text-[#208bbf] break-all"
            >
              {linkMatch[1]}
            </a>
          );
        }
      }
      // Raw URL
      if (part.startsWith("http://") || part.startsWith("https://")) {
        return (
          <a
            key={partIdx}
            href={part}
            target="_blank"
            rel="noreferrer"
            className="text-[#2aabee] underline hover:text-[#208bbf] break-all"
          >
            {part}
          </a>
        );
      }

      return <span key={partIdx}>{part}</span>;
    });

    if (isQuote) {
      return (
        <blockquote
          key={lineIdx}
          className="my-1 border-l-2 border-[#2aabee] pl-2.5 text-[#555555] italic"
        >
          {rendered}
        </blockquote>
      );
    }

    return (
      <span key={lineIdx}>
        {rendered}
        {lineIdx < lines.length - 1 && <br />}
      </span>
    );
  });
}

export function CrmChatView({
  entityType,
  entityId,
  entityName,
  className,
}: CrmChatViewProps) {
  const {
    messagesQuery,
    sendFromOptionsQuery,
    aiStatusQuery,
    sendMessageMutation,
    aiControlMutation,
    aiDraftMutation,
    syncHistoryMutation,
    presenceQuery,
    markReadMutation,
  } = useCrmChat({ entityType, entityId, live: true });

  const presence = presenceQuery?.data;
  const isClientOnline = Boolean(presence?.isOnline);

  const uploadMediaMutation = useUploadCrmMedia();

  const isDeal = entityType === "deal";
  const dealQuery = useDeal(isDeal && entityId ? entityId : null);
  const contactQuery = useContact(!isDeal && entityId ? entityId : null);

  const heartbeatMutation = useSendPresenceHeartbeat();
  const { markEntityRead: markEntityNotificationsRead } = useMarkEntityNotificationsRead();
  const lastMarkedEntityRef = useRef<string | null>(null);

  // Помечаем прочитанными все уведомления по сделке/контакту при открытии чата
  useEffect(() => {
    if (!entityId) return;
    const key = `${entityType}:${entityId}`;
    if (lastMarkedEntityRef.current === key) return;
    lastMarkedEntityRef.current = key;
    markEntityNotificationsRead({
      entity_type: isDeal ? "deal" : "contact",
      entity_id: entityId,
      categories: ["message", "lead"],
    });
  }, [entityType, entityId, isDeal, markEntityNotificationsRead]);

  // Heartbeat оператора CRM пока открыт диалог
  useEffect(() => {
    void heartbeatMutation.mutateAsync().catch(() => {});
    const interval = setInterval(() => {
      void heartbeatMutation.mutateAsync().catch(() => {});
    }, 45_000);
    return () => clearInterval(interval);
  }, []);

  // Автоматическая отметка прочтения входящих при открытии диалога
  useEffect(() => {
    if (!entityId || !messagesQuery.data || messagesQuery.data.length === 0) return;

    const unreadInbound = messagesQuery.data.filter(
      (m) => (m.direction === "inbound" || m.source === "client") && m.deliveryStatus !== "read",
    );

    if (unreadInbound.length > 0) {
      const messageIds = unreadInbound.map((m) => m.id);
      void markReadMutation.mutateAsync({
        dealId: isDeal ? entityId : undefined,
        contactId: !isDeal ? entityId : undefined,
        messageIds,
      }).catch(() => {});
    }
  }, [entityId, isDeal, messagesQuery.data]);

  // Realtime события через SSE (включая мгновенную инвалидацию при входящем message_created)
  useChatStream({
    dealId: isDeal ? entityId : undefined,
    enabled: Boolean(entityId),
    onMessage: () => {
      void queryClient.invalidateQueries({ queryKey: ["crm-chat", entityType, entityId] });
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
    },
    onDeliveryUpdate: () => {
      void queryClient.invalidateQueries({ queryKey: ["crm-chat", entityType, entityId] });
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
    },
    onPresenceUpdate: () => {
      void queryClient.invalidateQueries({ queryKey: ["crm-chat", "presence", entityType, entityId] });
    },
  });

  const markDealPersonalMutation = useMarkDealPersonal();
  const unmarkDealPersonalMutation = useUnmarkDealPersonal();
  const setContactPersonalMutation = useSetContactPersonal();

  const isPersonal = isDeal
    ? Boolean(dealQuery.data?.contactIsPersonal)
    : Boolean(contactQuery.data?.isPersonal);

  const [showPersonalConfirm, setShowPersonalConfirm] = useState(false);

  const isTogglingPersonal =
    markDealPersonalMutation.isPending ||
    unmarkDealPersonalMutation.isPending ||
    setContactPersonalMutation.isPending;

  const handleMarkPersonal = useCallback(async () => {
    try {
      if (isDeal) {
        await markDealPersonalMutation.mutateAsync(entityId);
      } else {
        await setContactPersonalMutation.mutateAsync({ id: entityId, is_personal: true });
      }
      setShowPersonalConfirm(false);
      toast.success("Контакт помечен как личный. Сделка переведена в отказ, переписка не попадает в CRM.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось пометить контакт как личный");
    }
  }, [isDeal, entityId, markDealPersonalMutation, setContactPersonalMutation]);

  const handleUnmarkPersonal = useCallback(async () => {
    try {
      if (isDeal) {
        await unmarkDealPersonalMutation.mutateAsync(entityId);
      } else {
        await setContactPersonalMutation.mutateAsync({ id: entityId, is_personal: false });
      }
      toast.success("Контакт возвращён в категорию рабочих");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось вернуть контакт в рабочие");
    }
  }, [isDeal, entityId, unmarkDealPersonalMutation, setContactPersonalMutation]);

  const [input, setInput] = useState("");
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const dragCounterRef = useRef(0);
  const [selectedChannelAccountId, setSelectedChannelAccountId] = useState<string>("");
  const [activeChannel, setActiveChannel] = useState<string>("all");
  const hasUserSelectedTabRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Защита от случайного сброса файла мимо области чата (предотвращает переход браузера по URL файла)
  useEffect(() => {
    const preventBrowserDrop = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener("dragover", preventBrowserDrop, false);
    window.addEventListener("drop", preventBrowserDrop, false);
    return () => {
      window.removeEventListener("dragover", preventBrowserDrop, false);
      window.removeEventListener("drop", preventBrowserDrop, false);
    };
  }, []);

  const handleFilesSelected = useCallback(
    (files: FileList | File[]) => {
      const { validFiles, error } = validateAndProcessFiles(files, attachedFiles);
      if (error) {
        toast.error(error);
        return;
      }
      if (validFiles.length > 0) {
        setAttachedFiles((prev) => [...prev, ...validFiles]);
        toast.success(
          validFiles.length === 1
            ? `Файл "${validFiles[0].name}" прикреплен`
            : `Прикреплено файлов: ${validFiles.length}`,
        );
      }
    },
    [attachedFiles],
  );

  const handleDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer?.types?.includes("Files")) {
      setIsDragging(true);
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragging(false);
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current = 0;
      setIsDragging(false);
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        handleFilesSelected(e.dataTransfer.files);
      }
    },
    [handleFilesSelected],
  );

  const queryClient = useQueryClient();

  const handleEnrichMessage = useCallback(
    async (messageId: string) => {
      try {
        await apiClient.post(`/api/v1/crm/messages/${messageId}/enrich`, {});
        queryClient.invalidateQueries({ queryKey: ["crm-chat", entityType, entityId] });
      } catch (err) {
        toast.error("Не удалось обогатить данные файла");
      }
    },
    [queryClient, entityType, entityId],
  );

  const [translatingIds, setTranslatingIds] = useState<Set<string>>(new Set());
  const [hiddenTranslationIds, setHiddenTranslationIds] = useState<Set<string>>(new Set());

  const handleTranslateMessage = useCallback(
    async (messageId: string, force = false) => {
      setTranslatingIds((prev) => new Set(prev).add(messageId));
      try {
        await apiClient.post(`/api/v1/crm/messages/${messageId}/translate`, { targetLang: "ru", force });
        queryClient.invalidateQueries({ queryKey: ["crm-chat", entityType, entityId] });
        queryClient.invalidateQueries({ queryKey: ["deal-messages", entityId] });
        toast.success("Перевод обновлен");
      } catch {
        toast.error("Не удалось перевести сообщение");
      } finally {
        setTranslatingIds((prev) => {
          const next = new Set(prev);
          next.delete(messageId);
          return next;
        });
      }
    },
    [queryClient, entityType, entityId],
  );

  const toggleTranslationHidden = useCallback((messageId: string) => {
    setHiddenTranslationIds((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) {
        next.delete(messageId);
      } else {
        next.add(messageId);
      }
      return next;
    });
  }, []);

  const messages = messagesQuery.data ?? [];
  const sendFromOptions = sendFromOptionsQuery.data ?? [];
  const aiStatus = aiStatusQuery.data;

  const isAiActive =
    (aiStatus?.aiControl === "enabled" || aiStatus?.status === "enabled") &&
    !aiStatus?.isPaused &&
    aiStatus?.status !== "paused";
  const isAiPaused = Boolean(aiStatus?.isPaused || aiStatus?.status === "paused");

  const [showFeedbackModal, setShowFeedbackModal] = useState(false);

  // Поиск последних реплик клиента и ассистента для контекста обучения
  const lastUserMessage = useMemo(() => {
    const inbound = messages.filter((m) => m.direction === "inbound" || m.source === "client");
    return inbound[inbound.length - 1]?.content || "";
  }, [messages]);

  const lastBotResponse = useMemo(() => {
    const outbound = messages.filter((m) => m.direction === "outbound" || m.source === "ai" || m.source === "ai_bot");
    return outbound[outbound.length - 1]?.content || "";
  }, [messages]);

  // Список доступных каналов переписки (с подсчетом сообщений)
  const availableChannels = useMemo(() => {
    const channelMap = new Map<string, { slug: string; label: string; count: number }>();

    // 1. Каналы из доступных для отправки аккаунтов
    for (const opt of sendFromOptions) {
      const slug = normalizeChannel(opt.channel);
      if (slug === "system" || slug === "unknown") continue;
      if (!channelMap.has(slug)) {
        channelMap.set(slug, {
          slug,
          label: getChannelBadge(slug).label,
          count: 0,
        });
      }
    }

    // 2. Каналы из фактических сообщений
    for (const msg of messages) {
      const slug = normalizeChannel(msg.channel);
      if (slug === "system" || slug === "unknown") continue;
      const existing = channelMap.get(slug);
      if (existing) {
        existing.count += 1;
      } else {
        channelMap.set(slug, {
          slug,
          label: getChannelBadge(slug).label,
          count: 1,
        });
      }
    }

    return Array.from(channelMap.values());
  }, [messages, sendFromOptions]);

  // Автоматический выбор первого доступного аккаунта отправки
  useEffect(() => {
    if (sendFromOptions.length === 0) return;
    const currentSelected = sendFromOptions.find((o) => o.channelAccountId === selectedChannelAccountId);
    const hasAnyAvailable = sendFromOptions.some((o) => o.available);
    if (currentSelected && (currentSelected.available || !hasAnyAvailable)) {
      return;
    }
    const defaultAvailable = sendFromOptions.find((o) => o.isDefault && o.available);
    if (defaultAvailable) {
      setSelectedChannelAccountId(defaultAvailable.channelAccountId);
      return;
    }
    const firstAvailable = sendFromOptions.find((o) => o.available);
    if (firstAvailable) {
      setSelectedChannelAccountId(firstAvailable.channelAccountId);
    } else {
      setSelectedChannelAccountId(sendFromOptions[0]?.channelAccountId ?? "");
    }
  }, [sendFromOptions, selectedChannelAccountId]);

  // Первоначальный выбор вкладки канала (по умолчанию канал последнего диалога или первого активного канала)
  useEffect(() => {
    if (hasUserSelectedTabRef.current) return;
    if (messages.length === 0 && sendFromOptions.length === 0) return;

    // Предпочитаем канал сообщения, у которого есть доступный аккаунт отправки
    const lastAvailableMessageWithChannel = [...messages].reverse().find((m) => {
      if (!m.channel || m.channel === "system") return false;
      const slug = normalizeChannel(m.channel);
      return sendFromOptions.some((o) => normalizeChannel(o.channel) === slug && o.available);
    });
    if (lastAvailableMessageWithChannel) {
      setActiveChannel(normalizeChannel(lastAvailableMessageWithChannel.channel));
      return;
    }

    // Если ни для одного из каналов сообщений нет доступной отправки, берём последний канал переписки
    const lastMessageWithChannel = [...messages].reverse().find((m) => m.channel && m.channel !== "system");
    if (lastMessageWithChannel) {
      setActiveChannel(normalizeChannel(lastMessageWithChannel.channel));
      return;
    }

    const defaultOpt = sendFromOptions.find((o) => o.isDefault && o.available) || sendFromOptions.find((o) => o.available);
    if (defaultOpt) {
      setActiveChannel(normalizeChannel(defaultOpt.channel));
    }
  }, [messages, sendFromOptions]);

  // Переключение вкладки канала пользователем
  const handleSelectChannelTab = useCallback(
    (channelSlug: string) => {
      hasUserSelectedTabRef.current = true;
      setActiveChannel(channelSlug);

      if (channelSlug !== "all") {
        // Синхронизируем выпадающий список «Пишем от:» с выбранным каналом
        const matchingOption =
          sendFromOptions.find((o) => normalizeChannel(o.channel) === channelSlug && o.available) ||
          sendFromOptions.find((o) => normalizeChannel(o.channel) === channelSlug);

        if (matchingOption) {
          setSelectedChannelAccountId(matchingOption.channelAccountId);
        }
      }
    },
    [sendFromOptions],
  );

  // Выбор аккаунта в поле «Пишем от:»
  const handleSelectAccount = useCallback(
    (channelAccountId: string) => {
      hasUserSelectedTabRef.current = true;
      setSelectedChannelAccountId(channelAccountId);

      const opt = sendFromOptions.find((o) => o.channelAccountId === channelAccountId);
      if (opt) {
        // При переключении канала отправки открываем чат этого же канала
        setActiveChannel(normalizeChannel(opt.channel));
      }
    },
    [sendFromOptions],
  );

  const selectedOption: SendFromOptionDTO | undefined = useMemo(() => {
    return sendFromOptions.find((o) => o.channelAccountId === selectedChannelAccountId);
  }, [sendFromOptions, selectedChannelAccountId]);

  // Фильтрация и дедупликация сообщений по выбранному каналу
  const displayedMessages = useMemo(() => {
    const filtered =
      activeChannel === "all"
        ? messages
        : messages.filter((m) => normalizeChannel(m.channel) === activeChannel);

    // Сортируем строго хронологически по дате создания
    const sorted = [...filtered].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );

    // Многоуровневая дедупликация: ID сообщения, внешний ID мессенджера и одинаковое содержимое во временном окне
    const seenIds = new Set<string>();
    const seenExternalIds = new Set<string>();
    const deduplicated: typeof messages = [];

    for (const msg of sorted) {
      if (seenIds.has(msg.id)) continue;
      seenIds.add(msg.id);

      const externalId =
        (msg.metadata as Record<string, unknown> | undefined)?.external_message_id != null
          ? String((msg.metadata as Record<string, unknown>).external_message_id)
          : null;
      if (externalId) {
        if (seenExternalIds.has(externalId)) continue;
        seenExternalIds.add(externalId);
      }

      const msgTime = new Date(msg.createdAt).getTime();
      const trimmedContent = msg.content.trim();
      const normChannel = normalizeChannel(msg.channel);

      // Проверка на дубликат среди уже добавленных сообщений переписки
      const isDuplicate = deduplicated.some((prev) => {
        const prevTime = new Date(prev.createdAt).getTime();
        const diffMs = Math.abs(msgTime - prevTime);

        // 1. Одинаковое медиа-вложение в пределах суток
        if (
          msg.attachment &&
          prev.attachment &&
          msg.attachment === prev.attachment &&
          diffMs < 24 * 60 * 60 * 1000
        ) {
          return true;
        }

        // 2. Одинаковый текст и направление сообщения (неудавшаяся попытка никогда не должна скрывать успешно отправленное сообщение)
        if (
          prev.deliveryStatus !== "failed" &&
          msg.deliveryStatus !== "failed" &&
          prev.direction === msg.direction &&
          prev.content.trim() === trimmedContent
        ) {
          const sameChannel =
            normalizeChannel(prev.channel) === normChannel ||
            (prev.direction === "neutral" && msg.direction === "neutral");

          if (sameChannel) {
            // Для содержательных сообщений (>10 символов) или системных событий — окно 12 часов
            if (trimmedContent.length > 10 || msg.direction === "neutral") {
              return diffMs < 12 * 60 * 60 * 1000;
            }
            // Для коротких реплик ("Да", "Ок", "+") — окно 10 минут
            return diffMs < 10 * 60 * 1000;
          }
        }

        return false;
      });

      if (isDuplicate) continue;

      deduplicated.push(msg);
    }

    return deduplicated;
  }, [messages, activeChannel]);

  // Автоскролл к низу переписки при открытии или получении сообщений
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [displayedMessages.length, activeChannel]);

  // Отправка сообщения
  const handleSend = useCallback(
    async (attachedInput?: AttachedFile | AttachedFile[]) => {
      const attachedList: AttachedFile[] = Array.isArray(attachedInput)
        ? attachedInput
        : attachedInput
          ? [attachedInput]
          : attachedFiles;
      const text = input.trim();
      if (
        (!text && attachedList.length === 0) ||
        sendMessageMutation.isPending ||
        uploadMediaMutation.isPending
      )
        return;

      const lastMessageWithChannel = [...messages].reverse().find((m) => m.channel && m.channel !== "system");
      const fallbackChannel = lastMessageWithChannel?.channel ?? "telegram";
      const channel = selectedOption?.channel ?? (activeChannel !== "all" ? activeChannel : fallbackChannel);
      const channelAccountId = selectedOption?.channelAccountId;

      // Проверка доступности выбранного аккаунта отправки
      if (selectedOption && !selectedOption.available) {
        toast.error(selectedOption.unavailableReason || "Выбранный канал недоступен для этого контакта");
        return;
      }

      if (attachedList.length > 0) {
        let anySuccess = false;
        for (let i = 0; i < attachedList.length; i++) {
          const fileItem = attachedList[i];
          let uploadedAttachmentUrl: string | undefined;
          let uploadedAttachmentType: string | undefined;

          try {
            const uploadRes = await uploadMediaMutation.mutateAsync(fileItem.file);
            uploadedAttachmentUrl = uploadRes.url;
            uploadedAttachmentType = uploadRes.mimeType;
          } catch {
            toast.error(`Не удалось загрузить файл "${fileItem.name}" на сервер`);
            continue;
          }

          // Первое вложение отправляется с введенным текстом (если есть), остальные — с именем файла
          const messageContent = i === 0 && text ? text : fileItem.name;

          try {
            const sentMsg = await sendMessageMutation.mutateAsync({
              content: messageContent,
              channel,
              channel_account_id: channelAccountId || undefined,
              source: "manager",
              direction: "outbound",
              attachment: uploadedAttachmentUrl,
              attachment_type: uploadedAttachmentType,
            });
            if (sentMsg && "deliveryStatus" in sentMsg && sentMsg.deliveryStatus === "failed") {
              toast.error(sentMsg.deliveryError || `Ошибка отправки файла "${fileItem.name}" клиенту`);
            } else {
              anySuccess = true;
            }
          } catch (err) {
            toast.error(err instanceof Error ? err.message : `Не удалось отправить файл "${fileItem.name}"`);
          }
        }

        if (anySuccess) {
          setInput("");
          setAttachedFiles([]);
        }
      } else {
        try {
          const sentMsg = await sendMessageMutation.mutateAsync({
            content: text,
            channel,
            channel_account_id: channelAccountId || undefined,
            source: "manager",
            direction: "outbound",
          });
          if (sentMsg && "deliveryStatus" in sentMsg && sentMsg.deliveryStatus === "failed") {
            toast.error(sentMsg.deliveryError || "Ошибка отправки сообщения клиенту");
          }
          setInput("");
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Не удалось отправить сообщение");
        }
      }
    },
    [input, attachedFiles, sendMessageMutation, uploadMediaMutation, selectedOption, activeChannel, messages],
  );

  // Вызов AI-Copilot (генерация подсказки/черновика ответа)
  const handleGenerateAiDraft = useCallback(async () => {
    try {
      const res = await aiDraftMutation.mutateAsync();
      if (res?.draft) {
        setInput(res.draft);
        toast.success("Черновик ответа подготовлен AI-ассистентом");
      } else {
        toast.error("Не удалось сформировать черновик");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка работы AI Copilot");
    }
  }, [aiDraftMutation]);

  // Управление автопилотом AI
  const handleAiAction = useCallback(
    async (action: "enable" | "pause" | "disable") => {
      try {
        await aiControlMutation.mutateAsync({ action });
        if (action === "enable") {
          toast.success("AI-автопилот активирован");
        } else if (action === "pause") {
          toast.info("AI-автопилот приостановлен (ручной перехват)");
        } else {
          toast.info("AI-автопилот выключен");
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Не удалось изменить статус AI");
      }
    },
    [aiControlMutation],
  );

  // Ручная синхронизация истории сообщений из подключенных каналов (MAX, Telegram)
  const handleSyncHistory = useCallback(async () => {
    try {
      const res = await syncHistoryMutation.mutateAsync();
      if (res?.synced && res.synced > 0) {
        toast.success(`Подтянуто сообщений из истории: ${res.synced}`);
      } else {
        toast.info("История переписки актуальна");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось синхронизировать историю чата");
    }
  }, [syncHistoryMutation]);

  // Группировка сообщений по датам (для отображаемого канала)
  const groupedMessages = useMemo(() => {
    const groups: { dateLabel: string; items: ChatMessageDTO[] }[] = [];
    let currentDateLabel = "";
    let currentBucket: ChatMessageDTO[] = [];

    for (const msg of displayedMessages) {
      const label = formatDateHeader(msg.createdAt);
      if (label !== currentDateLabel) {
        if (currentBucket.length > 0) {
          groups.push({ dateLabel: currentDateLabel, items: currentBucket });
        }
        currentDateLabel = label;
        currentBucket = [msg];
      } else {
        currentBucket.push(msg);
      }
    }

    if (currentBucket.length > 0) {
      groups.push({ dateLabel: currentDateLabel, items: currentBucket });
    }

    return groups;
  }, [displayedMessages]);

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn("relative flex h-full min-h-0 flex-col bg-white text-[#111111]", className)}
    >
      {/* Оверлей при перетаскивании файлов (Twenty CRM Light Canvas) */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-50 flex flex-col items-center justify-center bg-white/90 backdrop-blur-xs p-6 select-none">
          <div className="flex h-full w-full flex-col items-center justify-center rounded-[12px] border-2 border-dashed border-[#4a38f5] bg-[#4a38f5]/5 text-center p-8 transition-all">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#4a38f5]/10 text-[#4a38f5] shadow-xs mb-4">
              <UploadCloud className="h-8 w-8 animate-bounce text-[#4a38f5]" />
            </div>
            <h3 className="text-base font-semibold text-[#111111]">
              Перетащите файлы сюда для прикрепления к сообщению
            </h3>
            <p className="mt-1 text-xs text-[#666666]">
              Поддерживаются документы, изображения и архивы (до 10 файлов, до 50 МБ каждый)
            </p>
          </div>
        </div>
      )}

      {/* Шапка: статус AI-автопилота и управление */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#e5e5e5] bg-[#fbfbfb] px-3 py-2 md:px-4 md:py-2.5">
        <div className="flex flex-wrap items-center gap-2 md:gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2.5 w-2.5">
              {isAiActive ? (
                <>
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-600" />
                </>
              ) : isAiPaused ? (
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
              ) : (
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#888888]" />
              )}
            </span>
            <span className="text-xs font-medium text-[#111111]">
              {isAiActive ? (
                <span className="font-semibold text-emerald-700">AI Автопилот активен</span>
              ) : isAiPaused ? (
                <span className="text-amber-700 font-medium">
                  AI на паузе {aiStatus?.pausedUntil ? `до ${formatTime(aiStatus.pausedUntil)}` : ""}{" "}
                  ({aiStatus?.pausedReason === "messenger_takeover" ? "ручной перехват (мессенджер)" : "ручной перехват"})
                </span>
              ) : (
                <span className="text-[#666666]">AI Автопилот выключен</span>
              )}
            </span>
          </div>

          {/* Разделитель */}
          <div className="h-4 w-px bg-[#e5e5e5]" />

          {/* Индикатор присутствия собеседника (Presence & Last Seen) */}
          <div
            className="flex items-center gap-1.5"
            title={
              isClientOnline
                ? "Собеседник сейчас онлайн в чате или на сайте"
                : presence?.lastSeenAt
                  ? `Был(а) в сети: ${new Date(presence.lastSeenAt).toLocaleString("ru-RU")}`
                  : "Собеседник не в сети"
            }
          >
            <span className="relative flex h-2 w-2">
              {isClientOnline ? (
                <>
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-600" />
                </>
              ) : (
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#888888]" />
              )}
            </span>
            <span
              className={cn(
                "text-xs transition-colors",
                isClientOnline ? "font-medium text-emerald-700" : "text-[#666666]",
              )}
            >
              {formatLastSeen(presence?.lastSeenAt, isClientOnline)}
            </span>
          </div>
        </div>

        {/* Кнопки переключения режима AI и пометки личного контакта */}
        <div className="flex flex-wrap items-center gap-1.5 md:gap-2">
          {isPersonal ? (
            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#fef08a] bg-[#fefce8] px-2 py-0.5 text-[11px] font-medium text-[#854d0e]">
                <ShieldAlert className="h-3 w-3 text-[#854d0e]" />
                <span>Личный контакт</span>
              </span>
              <button
                type="button"
                onClick={handleUnmarkPersonal}
                disabled={isTogglingPersonal}
                title="Снять пометку личного контакта и вернуть в категорию рабочих"
                className="inline-flex items-center rounded-[8px] border border-[#e5e5e5] bg-white px-2 py-1 text-xs text-[#666666] transition-colors hover:bg-[#f5f5f5] hover:text-[#111111] disabled:opacity-50 cursor-pointer"
              >
                <span>Вернуть в рабочие</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowPersonalConfirm(true)}
              disabled={isTogglingPersonal}
              title="Пометить контакт как личный (семья, друзья): перевести сделку в отказ, не создавать сделки и не читать сообщения в CRM"
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-2 py-1 text-xs text-[#666666] transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 cursor-pointer"
            >
              <UserX className="h-3 w-3 text-[#888888]" />
              <span>Личный контакт</span>
            </button>
          )}

          <div className="h-4 w-px bg-[#e5e5e5]" />

          {/* Кнопки переключения режима AI */}
          <div className="flex items-center gap-1.5">
            {isAiActive ? (
              <>
                <button
                  type="button"
                  onClick={() => handleAiAction("pause")}
                  disabled={aiControlMutation.isPending}
                  title="Приостановить автоответчик (ручной перехват диалога)"
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-2 py-1 text-xs text-[#666666] transition-colors hover:bg-[#f5f5f5] hover:text-[#111111] disabled:opacity-50 cursor-pointer"
                >
                  <Pause className="h-3 w-3 text-amber-600" />
                  <span>Пауза</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAiAction("disable")}
                  disabled={aiControlMutation.isPending}
                  title="Полностью отключить автоответчик по этой сделке/контакту"
                  className="inline-flex items-center rounded-[8px] border border-[#e5e5e5] bg-white p-1 text-[#888888] transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 cursor-pointer"
                >
                  <PowerOff className="h-3.5 w-3.5" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => handleAiAction("enable")}
                disabled={aiControlMutation.isPending}
                title="Включить AI-автопилот"
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
              >
                <Play className="h-3 w-3 text-emerald-700" />
                <span>{isAiPaused ? "Снять с паузы" : "Включить AI"}</span>
              </button>
            )}
          </div>

          <div className="h-4 w-px bg-[#e5e5e5]" />

          {/* Кнопка оценки диалога и обучения бота */}
          <button
            type="button"
            onClick={() => setShowFeedbackModal(true)}
            title="Оценить качество ответов ИИ и обучить агента на этом диалоге"
            className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#4a38f5]/20 bg-[#4a38f5]/5 px-2.5 py-1 text-xs font-medium text-[#4a38f5] transition-colors hover:bg-[#4a38f5]/10 cursor-pointer shadow-2xs"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#4a38f5]" />
            <span>Обучить бота</span>
          </button>
        </div>
      </div>

      {/* Баннер личного контакта */}
      {isPersonal && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#fef08a] bg-[#fefce8] px-4 py-2 text-xs text-[#854d0e]">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#854d0e]" />
            <span>
              <strong>Личный контакт.</strong> CRM игнорирует сообщения и не создает сделки. Уведомления поступают только на ваш телефон (сообщения не помечаются прочитанными).
            </span>
          </div>
          <button
            type="button"
            onClick={handleUnmarkPersonal}
            disabled={isTogglingPersonal}
            className="shrink-0 font-medium underline underline-offset-2 hover:text-[#111111] transition-colors cursor-pointer"
          >
            Сделать рабочим
          </button>
        </div>
      )}

      {/* Выбор активного чата / канала переписки (выпадающий список как в «Пишем от:») */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#e5e5e5] bg-[#fafafa] px-4 py-1.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-[#666666]">Чат:</span>
          <div className="flex items-center gap-1.5">
            <select
              aria-label="Выбор канала чата"
              value={activeChannel}
              onChange={(e) => handleSelectChannelTab(e.target.value)}
              className="h-7 rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-xs font-medium text-[#111111] shadow-2xs outline-none transition-colors hover:border-[#cccccc] focus:border-[#4a38f5] cursor-pointer"
            >
              <option value="all">
                Все каналы {messages.length > 0 ? `(${messages.length})` : ""}
              </option>
              {availableChannels.map((ch) => {
                const badge = getChannelBadge(ch.slug);
                return (
                  <option key={ch.slug} value={ch.slug}>
                    {badge.label} {ch.count > 0 ? `(${ch.count})` : ""}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Кнопка синхронизации истории переписки */}
          <button
            type="button"
            onClick={handleSyncHistory}
            disabled={syncHistoryMutation.isPending}
            title={
              activeChannel !== "all"
                ? `Подтянуть историю диалога ${getChannelBadge(activeChannel).label} из мессенджера`
                : "Подтянуть историю прошлых сообщений из подключенных каналов (MAX, Telegram)"
            }
            className="flex items-center gap-1 rounded-[6px] border border-[#e5e5e5] bg-white px-2 py-0.5 text-xs text-[#666666] shadow-2xs transition-colors hover:border-[#cccccc] hover:bg-[#fafafa] hover:text-[#111111] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={cn("h-3 w-3 text-[#888888]", syncHistoryMutation.isPending && "animate-spin text-[#4a38f5]")} />
            <span>
              {syncHistoryMutation.isPending
                ? "Синхронизация..."
                : "Синхронизировать"}
            </span>
          </button>

          <span className="hidden text-[11px] text-[#888888] sm:inline">
            {activeChannel === "all" ? (
              <span>Всего: {messages.length}</span>
            ) : (
              <span>В чате: {displayedMessages.length}</span>
            )}
          </span>
        </div>
      </div>

      {/* Список сообщений диалога */}
      <div
        ref={scrollRef}
        className="flex-1 space-y-4 overflow-y-auto p-4 scroll-smooth"
      >
        {messagesQuery.isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full rounded-[16px] bg-[#f5f5f5]" />
            ))}
          </div>
        ) : displayedMessages.length === 0 ? (
          <div className="py-12">
            <EmptyState
              icon={MessageCircle}
              title={
                activeChannel === "all"
                  ? "Сообщений пока нет"
                  : `Нет сообщений в ${getChannelBadge(activeChannel).label}`
              }
              description={
                activeChannel === "all"
                  ? entityName
                    ? `Начните омниканальную переписку с клиентом ${entityName}`
                    : "Начните омниканальную переписку с клиентом"
                  : `В канале ${getChannelBadge(activeChannel).label} сообщений пока нет. Напишите сообщение ниже, чтобы отправить его клиенту в ${getChannelBadge(activeChannel).label}.`
              }
            />
          </div>
        ) : (
          groupedMessages.map((group) => (
            <div key={group.dateLabel} className="space-y-3">
              {/* Разделитель даты */}
<div className="my-3 flex items-center justify-center">
                <span className="rounded-full border border-[#e5e5e5] bg-[#fafafa] px-3 py-0.5 text-[11px] font-medium text-[#666666] shadow-2xs">
                  {group.dateLabel}
                </span>
              </div>

              {group.items.map((message) => {
                const isOutbound = message.direction === "outbound";
                const isSystem = message.source === "system" || message.direction === "neutral";
                const isAi = message.source === "ai" || message.source === "ai_bot";
                const isClient = message.direction === "inbound" || message.source === "client";

                const cleanedContent = stripTechnicalMessageMetadata(message.content || "");

                if (isSystem) {
                  if (!cleanedContent) return null;
                  return (
<div key={message.id} className="my-1.5 flex justify-center">
                      <div className="max-w-md rounded-full border border-[#e5e5e5] bg-[#f5f5f5] px-3 py-1 text-center text-xs text-[#666666]">
                        {renderChatMessageContent(cleanedContent)}
                      </div>
                    </div>
                  );
                }

                if (!cleanedContent.trim() && !message.attachment) {
                  return null;
                }

                return (
                  <div
                    key={message.id}
                    className={cn(
                      "flex w-full flex-col",
                      isOutbound ? "items-end" : "items-start",
                    )}
                  >
                    <div
                      className={cn(
"relative max-w-[85%] rounded-[16px] px-4 py-2.5 text-[13px] shadow-2xs md:max-w-[75%]",
                        isClient && "rounded-tl-xs border border-[#e5e5e5] bg-[#f8f9fa] text-[#111111]",
                        isOutbound && !isAi && "rounded-tr-xs border border-[#4a38f5]/20 bg-[#4a38f5]/5 text-[#111111]",
                        isAi && "rounded-tr-xs border border-emerald-200 bg-emerald-50/80 text-[#111111]",
                      )}
                    >
                      {/* Шапка пузыря: отправитель и бейджи */}
                      <div className="mb-1 flex items-center gap-2 text-xs">
                        {isAi ? (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                            <Bot className="h-3 w-3" />
                            <span>AI Автопилот</span>
                          </span>
                        ) : isOutbound ? (
                          <span className="font-medium text-[#4a38f5]">
                            {message.senderName || "Оператор"}
                          </span>
                        ) : (
<span className="font-medium text-[#111111]">
                            {message.senderName || "Клиент"}
                          </span>
                        )}

<span className="rounded-[4px] border border-[#e5e5e5] bg-white px-1.5 py-0.2 text-[10px] uppercase tracking-wide text-[#666666]">
                          {message.channel}
                        </span>

                        {Boolean(message.metadata?.is_draft) && (
                          <span className="rounded-[4px] border border-amber-300 bg-amber-50 px-1.5 py-0.2 text-[10px] font-medium text-amber-700">
                            Черновик
                          </span>
                        )}
                      </div>

                      {/* Индикатор неотправленного черновика */}
                      {Boolean(message.metadata?.is_draft) && (
                        <div
                          className="mb-1.5 flex items-center gap-1.5 rounded-[6px] border border-amber-200 bg-amber-50/90 px-2.5 py-1 text-[11px] font-medium text-amber-800 shadow-2xs"
                          title="Посетитель сайта набрал этот текст в чате, но покинул страницу до нажатия кнопки 'Отправить'"
                        >
                          <Clock className="h-3 w-3 shrink-0 text-amber-600" />
                          <span>Неотправленный черновик (посетитель покинул сайт)</span>
                        </div>
                      )}

                      {/* Индикатор пересланного сообщения */}
                      {Boolean(message.metadata?.is_forwarded) && (
                        <div className="mb-1.5 flex items-center gap-1 text-[11px] italic text-[#666666]">
                          <Forward className="h-3 w-3 text-[#888888]" />
                          <span>
                            Переслано
                            {message.metadata?.forward_from_name
                              ? ` от ${String(message.metadata.forward_from_name)}`
                              : ""}
                          </span>
                        </div>
                      )}

                      {/* Текст сообщения и Вложение */}
                      {(() => {
                        const trimmedContent = cleanedContent.trim();
                        const placeholderName = parseFilePlaceholder(cleanedContent);
                        const hasAttachment = Boolean(message.attachment || placeholderName);
                        const info = hasAttachment
                          ? getAttachmentInfo(message.attachment, message.attachmentType, cleanedContent, message.id)
                          : null;

                        const isSystemPlaceholder =
                          trimmedContent === "." ||
                          trimmedContent === "[документ]" ||
                          trimmedContent === "Вложение" ||
                          trimmedContent === "Фотография" ||
                          trimmedContent === "Видео" ||
                          trimmedContent === "Аудио" ||
                          trimmedContent === "Голосовое сообщение" ||
                          /^\[(?:файл|документ|фото|видео|аудио|голосовое|стикер):?\s*[^\]]*\]$/i.test(trimmedContent);

                        const isFileNameDuplicate = Boolean(
                          hasAttachment && (
                            trimmedContent === message.attachment ||
                            (info && (trimmedContent === info.fileName || trimmedContent.toLowerCase() === info.fileName.toLowerCase())) ||
                            (placeholderName && (trimmedContent === `[файл: ${placeholderName}]` || trimmedContent === placeholderName))
                          )
                        );

                        const isDummyContent =
                          (hasAttachment && isSystemPlaceholder) ||
                          isFileNameDuplicate ||
                          trimmedContent === ".";
                        const isVisualMedia = Boolean(info && (info.isImage || info.isVideo));

                        const textBlock = !isDummyContent && trimmedContent ? (
                          <div className={cn("whitespace-pre-wrap break-words leading-relaxed text-[#111111]", isVisualMedia && "mt-2")}>
                            {renderChatMessageContent(cleanedContent)}
                          </div>
                        ) : null;

                        return (
                          <>
                            {/* Для обычных сообщений и документов: текст сверху */}
                            {!isVisualMedia && textBlock}

                            {/* Автоматический перевод входящего и иноязычного сообщения на русский язык */}
                            {(() => {
                              if (isDummyContent || !trimmedContent) return null;
                              const translatedRu = message.metadata?.translations?.ru || message.metadata?.translation?.ru;
                              const rawSourceLang = (message.metadata?.detected_lang || message.metadata?.translation?.source_lang || "").toString();
                              const sourceLangUpper = rawSourceLang ? rawSourceLang.toUpperCase() : "";
                              const isTranslating = translatingIds.has(message.id);
                              const isHidden = hiddenTranslationIds.has(message.id);

                              const cyrillicCount = (cleanedContent.match(/[\u0400-\u04FF]/g) || []).length;
                              const foreignCount = (cleanedContent.match(/[a-zA-Z\u0E00-\u0E7F\u4E00-\u9FFF]/g) || []).length;
                              const isForeign = foreignCount >= 3 && foreignCount > cyrillicCount;

                              if (translatedRu) {
                                return (
                                  <div className="mt-2 pt-2 border-t border-[#e5e5e5]/80 text-[13px]">
                                    <div className="flex items-center justify-between gap-1.5 text-[11px] text-[#666666] mb-1 select-none">
                                      <div className="flex items-center gap-1 font-medium text-[#4a38f5]">
                                        <Languages className="h-3.5 w-3.5" />
                                        <span>Перевод на русский{sourceLangUpper ? ` (с ${sourceLangUpper})` : ""}:</span>
                                      </div>
                                      <div className="flex items-center gap-2">
                                        <button
                                          type="button"
                                          onClick={() => handleTranslateMessage(message.id, true)}
                                          disabled={isTranslating}
                                          className="text-[10px] text-[#888888] hover:text-[#4a38f5] transition-colors disabled:opacity-50"
                                          title="Перевести повторно"
                                        >
                                          {isTranslating ? "Переводим..." : "Обновить"}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => toggleTranslationHidden(message.id)}
                                          className="text-[10px] text-[#888888] hover:text-[#111111] transition-colors"
                                          title={isHidden ? "Показать перевод" : "Скрыть перевод"}
                                        >
                                          {isHidden ? "Показать" : "Скрыть"}
                                        </button>
                                      </div>
                                    </div>
                                    {!isHidden && (
                                      <div className="rounded-[6px] bg-[#fbfbfb] px-2.5 py-1.5 text-[#111111] leading-relaxed border border-[#e5e5e5] shadow-2xs">
                                        {translatedRu}
                                      </div>
                                    )}
                                  </div>
                                );
                              }

                              if (isForeign) {
                                return (
                                  <div className="mt-1.5 pt-1.5 border-t border-[#e5e5e5]/50">
                                    <button
                                      type="button"
                                      onClick={() => handleTranslateMessage(message.id, false)}
                                      disabled={isTranslating}
                                      className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium text-[#4a38f5] hover:bg-[#4a38f5]/10 transition-colors disabled:opacity-50"
                                    >
                                      {isTranslating ? (
                                        <>
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                          <span>Переводим на русский...</span>
                                        </>
                                      ) : (
                                        <>
                                          <Languages className="h-3 w-3" />
                                          <span>Перевести на русский</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                );
                              }

                              return null;
                            })()}

                            {info && (() => {
                              if (info.isAudio) {
                                return (
                                  <div className="flex flex-col">
                                    <ChatAudioPlayer
                                      src={info.url}
                                      fileName={info.fileName}
                                      downloadUrl={info.downloadUrl}
                                    />
                                    <AudioTranscriptBadge
                                      transcript={message.metadata?.transcript}
                                      messageId={message.id}
                                      onEnrich={handleEnrichMessage}
                                    />
                                  </div>
                                );
                              }

                              if (info.isImage) {
                                return (
                                  <ChatImageAttachment
                                    url={info.url}
                                    downloadUrl={info.downloadUrl}
                                    fileName={info.fileName}
                                  />
                                );
                              }

                              if (info.isVideo) {
                                return (
                                  <div className="mt-2 overflow-hidden rounded-[8px] border border-[#e5e5e5] bg-black shadow-2xs max-w-[340px]">
                                    <video
                                      src={info.url}
                                      controls
                                      playsInline
                                      preload="metadata"
                                      className="max-h-72 w-auto max-w-full rounded-[6px]"
                                    />
                                  </div>
                                );
                              }

                              return (
                                <div className="flex flex-col">
                                  <div className="mt-2 flex items-center justify-between gap-3 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2.5 shadow-2xs transition-colors hover:border-[#cccccc] max-w-[360px]">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div
                                        className={cn(
                                          "flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border shadow-2xs",
                                          info.ext === "PDF"
                                            ? "bg-rose-50 border-rose-200 text-rose-600"
                                            : ["DOC", "DOCX"].includes(info.ext)
                                            ? "bg-blue-50 border-blue-200 text-blue-600"
                                            : ["XLS", "XLSX"].includes(info.ext)
                                            ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                                            : "bg-white border-[#e5e5e5] text-[#4a38f5]",
                                        )}
                                      >
                                        {["XLS", "XLSX"].includes(info.ext) ? (
                                          <FileSpreadsheet className="h-5 w-5" />
                                        ) : (
                                          <FileText className="h-5 w-5" />
                                        )}
                                      </div>
                                      <div className="min-w-0">
                                        <div className="truncate text-[13px] font-medium text-[#111111]" title={info.fileName}>
                                          {info.fileName}
                                        </div>
                                        <div className="text-[11px] text-[#666666]">
                                          {info.typeLabel}
                                        </div>
                                      </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                      {info.ext === "PDF" && (
                                        <a
                                          href={info.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-white border border-[#e5e5e5] px-2 text-[11px] font-medium text-[#111111] hover:bg-[#f0f0f0] transition-colors shadow-2xs"
                                          title="Открыть документ"
                                        >
                                          <ExternalLink className="h-3 w-3 text-[#666666]" />
                                          <span>Открыть</span>
                                        </a>
                                      )}
                                      <a
                                        href={info.downloadUrl || info.url}
                                        download={info.fileName}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-white border border-[#e5e5e5] px-2 text-[11px] font-medium text-[#111111] hover:bg-[#f0f0f0] transition-colors shadow-2xs"
                                        title="Скачать файл"
                                      >
                                        <Download className="h-3 w-3 text-[#666666]" />
                                        <span>Скачать</span>
                                      </a>
                                    </div>
                                  </div>
                                  <DocumentSummaryCard
                                    documentInfo={message.metadata?.document_info}
                                    messageId={message.id}
                                    onEnrich={handleEnrichMessage}
                                  />
                                </div>
                              );
                            })()}

                            {/* Для изображений и видео: текст подписи (caption) под медиа */}
                            {isVisualMedia && textBlock}
                          </>
                        );
                      })()}

                      {/* Подвал пузыря: время и статус доставки */}
                      <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] text-[#888888]">
                        <span>{formatTime(message.createdAt)}</span>

                        {isOutbound ? (
                          <span className="inline-flex items-center">
                            {message.deliveryStatus === "pending" && (
                              <span title="Отправляется в канал..." className="flex items-center gap-0.5 text-amber-600">
                                <Clock className="h-3 w-3 animate-pulse" />
                              </span>
                            )}
                            {message.deliveryStatus === "sent" && (
                              <span title="Отправлено на сервер (1 серая галочка)" className="flex items-center text-[#888888]">
                                <Check className="h-3.5 w-3.5" />
                              </span>
                            )}
                            {message.deliveryStatus === "delivered" && (
                              <span
                                title={`Доставлено получателю${message.deliveredAt ? ` (${formatTime(message.deliveredAt)})` : ""} (2 серые галочки)`}
                                className="flex items-center text-[#888888]"
                              >
                                <CheckCheck className="h-3.5 w-3.5" />
                              </span>
                            )}
                            {message.deliveryStatus === "read" && (
                              <span
                                title={`Прочитано получателем${message.readAt ? ` (${formatTime(message.readAt)})` : ""} (2 зеленые галочки)`}
                                className="flex items-center text-emerald-500"
                              >
                                <CheckCheck className="h-3.5 w-3.5" />
                              </span>
                            )}
                            {message.deliveryStatus === "failed" && (
                              <span
                                title={`Ошибка доставки: ${message.deliveryError || "неизвестная ошибка"}`}
                                className="flex items-center gap-1 font-medium text-rose-600"
                              >
                                <AlertCircle className="h-3 w-3" />
                                <span>Сбой</span>
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="inline-flex items-center">
                            {message.deliveryStatus === "received" && (
                              <span title="Получено от клиента" className="flex items-center text-[#888888]">
                                <Check className="h-3.5 w-3.5" />
                              </span>
                            )}
                            {message.deliveryStatus === "read" && (
                              <span title="Прочитано оператором" className="flex items-center text-emerald-500">
                                <CheckCheck className="h-3.5 w-3.5" />
                              </span>
                            )}
                          </span>
                        )}
                      </div>

                      {/* Текст ошибки доставки под сообщением */}
                      {message.deliveryStatus === "failed" && message.deliveryError && (
                        <div className="mt-1.5 rounded-[8px] border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">
                          {message.deliveryError}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>

      {/* Панель составления ответа (Telegram Composer) */}
      <div className="shrink-0 border-t border-[#e5e5e5] bg-[#fbfbfb] p-3">
        {/* Выбор «Пишем от:» */}
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="shrink-0 text-xs font-medium text-[#666666]">Пишем от:</span>
            {sendFromOptionsQuery.isLoading ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-[#888888]">
                <Loader2 className="h-3 w-3 animate-spin text-[#888888]" />
                Загрузка каналов...
              </span>
            ) : sendFromOptions.length > 0 ? (
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <select
                  value={selectedChannelAccountId}
                  onChange={(e) => handleSelectAccount(e.target.value)}
                  title={
                    selectedOption
                      ? `${selectedOption.label}${!selectedOption.available && selectedOption.unavailableReason ? ` — ${selectedOption.unavailableReason}` : ""}`
                      : undefined
                  }
                  className="h-7 max-w-full min-w-0 rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-xs font-medium text-[#111111] shadow-2xs outline-none transition-colors hover:border-[#cccccc] focus:border-[#4a38f5] cursor-pointer"
                >
                  {sendFromOptions.map((opt) => (
                    <option
                      key={opt.channelAccountId}
                      value={opt.channelAccountId}
                      disabled={!opt.available}
                    >
                      {opt.label || `${opt.accountName} (${opt.channel})`}
                      {!opt.available ? ` — ${opt.unavailableReason || "недоступен"}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <span className="text-xs text-[#888888]">Автоматический канал</span>
            )}
          </div>
        </div>

        {/* Telegram-стиль компонент ввода сообщений */}
        <div className="rounded-[12px] border border-[#e5e5e5] bg-white shadow-2xs transition-colors focus-within:border-[#cccccc]">
          <TelegramComposer
            value={input}
            onChange={setInput}
            onSend={(attached) => void handleSend(attached)}
            isSending={sendMessageMutation.isPending || uploadMediaMutation.isPending}
            onAiDraft={handleGenerateAiDraft}
            isAiDraftPending={aiDraftMutation.isPending}
            placeholder="Написать сообщение"
            attachedFiles={attachedFiles}
            onAttachedFilesChange={setAttachedFiles}
          />
        </div>
      </div>

      <ConfirmDialog
        open={showPersonalConfirm}
        onClose={() => setShowPersonalConfirm(false)}
        onConfirm={handleMarkPersonal}
        title="Пометить как личный контакт?"
        description="Сделка сразу перейдет в статус «Закрыто и не реализовано», новые сделки создаваться не будут. Входящие сообщения перестанут поступать в CRM (не сохраняются в историю, AI не отвечает). Уведомления продолжат приходить на ваш телефон, сообщения НЕ отмечаются прочитанными платформой — вы спокойно общаетесь с телефона как обычно."
        confirmLabel="Пометить как личный"
        cancelLabel="Отмена"
        variant="destructive"
        isPending={isTogglingPersonal}
      />

      <DialogueFeedbackModal
        open={showFeedbackModal}
        onClose={() => setShowFeedbackModal(false)}
        dealId={isDeal ? entityId : undefined}
        dealTitle={isDeal ? entityName : undefined}
        contactName={!isDeal ? entityName : undefined}
        messages={messages}
        lastUserMessage={lastUserMessage}
        lastBotResponse={lastBotResponse}
      />
    </div>
  );
}
