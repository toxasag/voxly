"use client";

import React, { useMemo, useState } from "react";
import { Calendar, CalendarRange, History, Plus, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Guard } from "@/components/shared/Guard";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TagPill, type TagColor } from "@/components/ui/tag";
import {
  RecordTable,
  TableEmptyState,
  type RecordColumn,
} from "@/components/crm/shared/RecordTable";
import { RecordCellShell } from "@/components/crm/shared/RecordCell";
import { SocialOAuthConnectCard } from "@/components/marketing/stories/SocialOAuthConnectCard";
import { StoryCalendarView } from "@/components/marketing/stories/StoryCalendarView";
import { StoryBatchPlanner } from "@/components/marketing/stories/StoryBatchPlanner";
import { StoryEditorSheet } from "@/components/marketing/stories/StoryEditorSheet";
import {
  useDeleteStory,
  useDeleteStoryRemote,
  usePublishStory,
  useStories,
  useStoryCapabilities,
  type StoryPostDTO,
  type StoryStatus,
} from "@/lib/api/use-stories";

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

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export default function MarketingStoriesPage() {
  const [activeTab, setActiveTab] = useState<"calendar" | "batch" | "log">("calendar");
  const [channelFilter, setChannelFilter] = useState("");
  const [accountFilter, setAccountFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingStory, setEditingStory] = useState<StoryPostDTO | null>(null);
  const [createDate, setCreateDate] = useState<string | null>(null);

  const { data: capsData } = useStoryCapabilities();
  const { data: storiesData, isLoading } = useStories({
    channel: channelFilter || undefined,
    channelAccountId: accountFilter || undefined,
    status: statusFilter || undefined,
    limit: 200,
    offset: 0,
  });

  const publishMutation = usePublishStory();
  const deleteRemoteMutation = useDeleteStoryRemote();
  const deleteMutation = useDeleteStory();

  const accounts = capsData?.accounts ?? [];
  const stories = storiesData?.items ?? [];

  const handleOpenNew = (dateStr?: string) => {
    setEditingStory(null);
    setCreateDate(dateStr ?? null);
    setSheetOpen(true);
  };

  const handleOpenStory = (story: StoryPostDTO) => {
    setEditingStory(story);
    setCreateDate(null);
    setSheetOpen(true);
  };

  const columns: RecordColumn<StoryPostDTO>[] = useMemo(
    () => [
      {
        id: "scheduledAt",
        header: "Публикация",
        width: 136,
        hideable: false,
        render: (s) => (
          <RecordCellShell isLabelIdentifier>
            <span className="font-mono text-xs tabular-nums text-[#111111]">
              {formatDateTime(s.scheduledAt ?? s.postedAt)}
            </span>
          </RecordCellShell>
        ),
      },
      {
        id: "deleteAt",
        header: "Автоудаление",
        width: 132,
        render: (s) => (
          <RecordCellShell>
            <span className="font-mono text-xs tabular-nums text-[#666666]">
              {s.deleteAt ? formatDateTime(s.deleteAt) : "По TTL"}
            </span>
          </RecordCellShell>
        ),
      },
      {
        id: "channel",
        header: "Площадка / аккаунт",
        width: 185,
        render: (s) => (
          <RecordCellShell>
            <div className="flex min-w-0 items-center gap-1.5">
              <TagPill color="slate" className="shrink-0 uppercase text-[10px]">
                {s.channel}
              </TagPill>
              <span className="truncate text-xs text-[#333333]">
                {s.channelAccountLabel ?? "—"}
              </span>
            </div>
          </RecordCellShell>
        ),
      },
      {
        id: "text",
        header: "Текст / ошибка",
        width: 280,
        render: (s) => (
          <RecordCellShell>
            {s.status === "failed" && s.errorMessage ? (
              <span
                className="truncate text-xs font-medium text-rose-600"
                title={s.errorMessage}
              >
                {s.errorMessage}
              </span>
            ) : (
              <span
                className="truncate text-xs text-[#111111]"
                title={s.text || s.mediaUrl}
              >
                {s.text || (s.mediaType === "video" ? "Видео сторис" : "Фото сторис")}
              </span>
            )}
          </RecordCellShell>
        ),
      },
      {
        id: "status",
        header: "Статус",
        width: 140,
        render: (s) => {
          const meta = STATUS_META[s.status] ?? {
            label: s.status,
            color: "slate" as TagColor,
          };
          return (
            <RecordCellShell>
              <TagPill color={meta.color}>{meta.label}</TagPill>
            </RecordCellShell>
          );
        },
      },
      {
        id: "actions",
        header: "Действия",
        width: 180,
        align: "right",
        render: (s) => (
          <RecordCellShell align="right">
            <div
              className="flex items-center justify-end gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              {(s.status === "draft" || s.status === "scheduled" || s.status === "failed") && (
                <button
                  type="button"
                  onClick={() => {
                    void publishMutation
                      .mutateAsync(s.id)
                      .then(() => toast.success("Сторис опубликована"))
                      .catch((err) =>
                        toast.error(err instanceof Error ? err.message : "Ошибка публикации"),
                      );
                  }}
                  className="rounded-[4px] bg-[#4a38f5] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[#3d2ee0] cursor-pointer"
                >
                  Опубликовать
                </button>
              )}
              {s.status === "published" && s.externalStoryId && (
                <button
                  type="button"
                  onClick={() => {
                    void deleteRemoteMutation
                      .mutateAsync(s.id)
                      .then(() => toast.success("Удалено с площадки"))
                      .catch((err) =>
                        toast.error(err instanceof Error ? err.message : "Ошибка удаления"),
                      );
                  }}
                  className="rounded-[4px] border border-rose-200 px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                >
                  Снять
                </button>
              )}
              <button
                type="button"
                aria-label="Удалить запись"
                onClick={() => {
                  void deleteMutation
                    .mutateAsync(s.id)
                    .then(() => toast.success("Запись удалена"))
                    .catch((err) =>
                      toast.error(err instanceof Error ? err.message : "Ошибка"),
                    );
                }}
                className="rounded p-1 text-[#888888] hover:text-rose-600 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </RecordCellShell>
        ),
      },
    ],
    [deleteMutation, deleteRemoteMutation, publishMutation],
  );

  return (
    <Guard
      requiredPermission="stories:read"
      fallback={
        <TableEmptyState
          icon={Sparkles}
          title="Нет доступа к разделу «Истории»"
          description="Запросите право stories:read у администратора."
        />
      }
    >
      <div className="flex min-w-0 flex-1 flex-col gap-4 bg-white text-[#111111]">
        {/* Шапка */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e5e5e5] pb-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Sparkles className="h-4 w-4 shrink-0 text-[#4a38f5]" />
            <div className="min-w-0">
              <h1 className="truncate text-[13px] font-semibold text-[#111111]">
                Истории (Stories)
              </h1>
              <p className="hidden truncate text-[11px] text-[#666666] md:block">
                Календарь, пакетный планировщик (1–10/день), оформление и автоудаление для Telegram, WhatsApp, Instagram и VK
              </p>
            </div>
          </div>

          <Button
            type="button"
            onClick={() => handleOpenNew()}
            className="h-8 shrink-0 rounded-[8px] bg-[#4a38f5] px-3 text-[13px] font-medium text-white hover:bg-[#3d2ee0]"
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Новая сторис
          </Button>
        </div>

        {/* Подключение Instagram / VK OAuth */}
        <SocialOAuthConnectCard
          instagramOAuthConfigured={Boolean(capsData?.oauthConfigured?.instagram)}
          vkOAuthConfigured={Boolean(capsData?.oauthConfigured?.vk)}
        />

        {/* Основные вкладки */}
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as "calendar" | "batch" | "log")}
        >
          <TabsList>
            <TabsTrigger value="calendar">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5" />
                Календарь
              </span>
            </TabsTrigger>
            <TabsTrigger value="batch">
              <span className="inline-flex items-center gap-1.5">
                <CalendarRange className="h-3.5 w-3.5" />
                Пакетный планировщик
              </span>
            </TabsTrigger>
            <TabsTrigger value="log">
              <span className="inline-flex items-center gap-1.5">
                <History className="h-3.5 w-3.5" />
                Журнал ({stories.length})
              </span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="calendar">
            <StoryCalendarView
              stories={stories}
              accounts={accounts}
              channelFilter={channelFilter}
              accountFilter={accountFilter}
              statusFilter={statusFilter}
              onChannelFilterChange={setChannelFilter}
              onAccountFilterChange={setAccountFilter}
              onStatusFilterChange={setStatusFilter}
              onSelectStory={handleOpenStory}
              onCreateForDate={handleOpenNew}
            />
          </TabsContent>

          <TabsContent value="batch">
            <StoryBatchPlanner
              accounts={accounts}
              onBatchCreated={() => setActiveTab("calendar")}
            />
          </TabsContent>

          <TabsContent value="log">
            {isLoading && stories.length === 0 ? (
              <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-6 py-12 text-center text-[13px] text-[#666666]">
                Загрузка журнала историй...
              </div>
            ) : (
              <RecordTable<StoryPostDTO>
                rows={stories}
                columns={columns}
                getRowId={(row) => row.id}
                onRowClick={(row) => handleOpenStory(row)}
                emptyState={
                  <TableEmptyState
                    icon={Sparkles}
                    title="Сторис ещё не создавались"
                    description="Создайте одиночную сторис или запустите пакетное расписание на неделю/месяц."
                  />
                }
              />
            )}
          </TabsContent>
        </Tabs>

        <StoryEditorSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          accounts={accounts}
          initialStory={editingStory}
          initialDate={createDate}
        />
      </div>
    </Guard>
  );
}
