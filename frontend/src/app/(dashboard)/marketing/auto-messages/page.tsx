"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ExternalLink, Plus, Send, Loader2, History } from "lucide-react";
import { toast } from "sonner";
import { Guard } from "@/components/shared/Guard";
import {
  RecordTable,
  TableEmptyState,
  type RecordColumn,
} from "@/components/crm/shared/RecordTable";
import { RecordCellShell } from "@/components/crm/shared/RecordCell";
import { Switch } from "@/components/ui/switch";
import { TagPill, type TagColor } from "@/components/ui/tag";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { AutoMessageRuleSheet } from "@/components/marketing/AutoMessageRuleSheet";
import {
  useAutoMessageDeliveries,
  useSetContactAutoMessageOptOut,
  useStageRules,
  useToggleStageRule,
  type AutoMessageDeliveryDTO,
  type AutoMessageDeliveryStatus,
  type StageRuleDTO,
} from "@/lib/api/use-stage-rules";
import { useKanban, usePipelines } from "@/lib/api/use-deals";
import { useRecordParam } from "@/lib/utils/use-record-param";
import { useAuth } from "@/lib/auth/use-auth";
import { cn } from "@/lib/utils";

const STATUS_META: Record<
  AutoMessageDeliveryStatus,
  { label: string; color: TagColor }
> = {
  sent: { label: "Отправлено", color: "emerald" },
  scheduled: { label: "Запланировано", color: "sky" },
  processing: { label: "Отправка", color: "violet" },
  skipped: { label: "Пропущено", color: "amber" },
  failed: { label: "Ошибка", color: "rose" },
  cancelled: { label: "Отменено", color: "slate" },
};

const SKIP_REASON_LABELS: Record<string, string> = {
  contact_auto_messages_opt_out: "Исключён из автосообщений (Не писать)",
  contact_personal_or_suppressed: "Личный / скрытый контакт",
  max_write_first_restricted: "MAX: запрещено писать первым",
  stage_changed_before_send: "Этап сделки изменился до отправки",
  new_deal_exists: "У клиента появилась новая сделка",
  daily_rate_limit_exceeded: "Превышен дневной лимит аккаунта",
  rule_inactive_or_deleted: "Правило отключено или удалено",
  deal_deleted: "Сделка удалена",
  no_contact: "К сделке не привязан контакт",
  no_connected_channels: "Нет подключённых мессенджеров",
  missing_channel_account_or_recipient: "Не найден аккаунт или адресат",
};

function formatSkipReason(reason: string | null): string | null {
  if (!reason) return null;
  return SKIP_REASON_LABELS[reason] ?? reason;
}

function formatDateTime(iso: string | null): string {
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

export default function MarketingAutoMessagesPage() {
  const { user } = useAuth();
  const permissions = user?.permissions ?? null;
  const canWrite =
    permissions !== null &&
    (permissions.has("deals:write") || permissions.has("tenant:admin"));

  const [activeTab, setActiveTab] = useState<"rules" | "deliveries">("rules");
  const [triggerFilter, setTriggerFilter] = useState<
    "all" | "stage_change" | "retention_inactive"
  >("all");
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<string>("all");
  const [deliveryRuleFilter, setDeliveryRuleFilter] = useState<string>("");

  const { recordId, openRecord, closeRecord } = useRecordParam("record");

  const { data: rules = [], isLoading: isLoadingRules } = useStageRules(
    triggerFilter === "all" ? undefined : { triggerType: triggerFilter },
  );
  const { data: allRules = [] } = useStageRules();
  const toggleMutation = useToggleStageRule();
  const optOutMutation = useSetContactAutoMessageOptOut();

  const { data: pipelines = [] } = usePipelines();
  const { data: kanbanColumns = [] } = useKanban(pipelines[0]?.id ?? null);

  const stageNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const col of kanbanColumns) {
      map.set(col.stageId, col.stageName);
    }
    return map;
  }, [kanbanColumns]);

  const { data: deliveriesData, isLoading: isLoadingDeliveries } =
    useAutoMessageDeliveries({
      ruleId: deliveryRuleFilter || undefined,
      status: deliveryStatusFilter === "all" ? undefined : deliveryStatusFilter,
      limit: 100,
    });
  const deliveries = deliveriesData?.items ?? [];

  const activeRule = useMemo(() => {
    if (!recordId || recordId === "new") return null;
    return allRules.find((r) => r.id === recordId) ?? null;
  }, [recordId, allRules]);

  const isSheetOpen = recordId !== null;

  const handleToggleRule = async (rule: StageRuleDTO, nextActive: boolean) => {
    if (!canWrite) return;
    try {
      await toggleMutation.mutateAsync({ id: rule.id, isActive: nextActive });
      toast.success(nextActive ? "Правило активировано" : "Правило поставлено на паузу");
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Не удалось обновить статус правила",
      );
    }
  };

  const handleToggleContactOptOut = async (contactId: string, nextOptOut: boolean) => {
    if (!canWrite) return;
    try {
      const res = await optOutMutation.mutateAsync({ contactId, optOut: nextOptOut });
      if (nextOptOut) {
        const extra =
          res.cancelledDeliveries > 0
            ? ` (отменено запланированных: ${res.cancelledDeliveries})`
            : "";
        toast.success(`Контакт исключён из автосообщений${extra}`);
      } else {
        toast.success("Автосообщения для контакта разрешены");
      }
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Не удалось обновить флаг «Не писать»",
      );
    }
  };

  const ruleColumns: RecordColumn<StageRuleDTO>[] = useMemo(
    () => [
      {
        id: "name",
        header: "Название",
        width: 240,
        hideable: false,
        render: (r) => (
          <RecordCellShell isLabelIdentifier>
            <span className="truncate text-xs font-medium text-[#111111]" title={r.name}>
              {r.name}
            </span>
          </RecordCellShell>
        ),
      },
      {
        id: "triggerType",
        header: "Триггер",
        width: 150,
        render: (r) => (
          <RecordCellShell>
            <TagPill color={r.triggerType === "retention_inactive" ? "violet" : "sky"}>
              {r.triggerType === "retention_inactive" ? "Возврат клиента" : "Смена статуса"}
            </TagPill>
          </RecordCellShell>
        ),
      },
      {
        id: "condition",
        header: "Условие",
        width: 230,
        render: (r) => {
          const conditionText =
            r.triggerType === "retention_inactive"
              ? `Закрыта > ${r.retentionDays ?? 0} дн. без новых сделок`
              : `${r.stageId ? stageNames.get(r.stageId) ?? "Этап" : "—"}${
                  r.delaySeconds > 0 ? ` · ${Math.round(r.delaySeconds / 60)} мин` : ""
                }`;
          return (
            <RecordCellShell>
              <span className="truncate text-xs text-[#666666]" title={conditionText}>
                {conditionText}
              </span>
            </RecordCellShell>
          );
        },
      },
      {
        id: "mode",
        header: "Контент",
        width: 110,
        render: (r) => (
          <RecordCellShell>
            <TagPill color={r.generationMode === "ai" ? "cyan" : "slate"}>
              {r.generationMode === "ai" ? "AI" : "Шаблон"}
            </TagPill>
          </RecordCellShell>
        ),
      },
      {
        id: "channels",
        header: "Каналы",
        width: 160,
        render: (r) => {
          const isSelected =
            r.channelMode !== "all_connected" && r.channelMode !== "last_active";
          const channelsText =
            r.channelMode === "all_connected"
              ? "Все подключённые"
              : r.channelMode === "last_active"
                ? "Последний активный"
                : r.targetChannels.join(", ");
          return (
            <RecordCellShell>
              <span
                className={cn(
                  "truncate text-xs text-[#333333]",
                  isSelected && "uppercase",
                )}
                title={channelsText}
              >
                {channelsText}
              </span>
            </RecordCellShell>
          );
        },
      },
      {
        id: "sentCount",
        header: "Отправлено",
        width: 110,
        align: "right",
        render: (r) => (
          <RecordCellShell align="right">
            <span className="font-mono text-xs tabular-nums text-[#111111]">
              {r.sentCount}
              {r.failedCount > 0 && (
                <span className="ml-1 text-rose-600">/ {r.failedCount}</span>
              )}
            </span>
          </RecordCellShell>
        ),
      },
      {
        id: "isActive",
        header: "Активно",
        width: 96,
        align: "center",
        render: (r) => (
          <RecordCellShell align="center">
            <div
              className="flex items-center justify-center"
              onClick={(e) => e.stopPropagation()}
            >
              <Switch
                checked={r.isActive}
                disabled={!canWrite || toggleMutation.isPending}
                onCheckedChange={(checked) => handleToggleRule(r, checked)}
              />
            </div>
          </RecordCellShell>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stageNames, canWrite, toggleMutation.isPending],
  );

  const deliveryColumns: RecordColumn<AutoMessageDeliveryDTO>[] = useMemo(
    () => [
      {
        id: "createdAt",
        header: "Дата",
        width: 130,
        hideable: false,
        render: (d) => (
          <RecordCellShell isLabelIdentifier>
            <span className="font-mono text-xs tabular-nums text-[#666666]">
              {formatDateTime(d.sentAt ?? d.scheduledFor)}
            </span>
          </RecordCellShell>
        ),
      },
      {
        id: "ruleName",
        header: "Правило",
        width: 170,
        render: (d) => (
          <RecordCellShell>
            <span
              className="truncate text-xs font-medium text-[#111111]"
              title={d.ruleName ?? undefined}
            >
              {d.ruleName ?? "—"}
            </span>
          </RecordCellShell>
        ),
      },
      {
        id: "contact",
        header: "Контакт",
        width: 220,
        render: (d) => {
          if (!d.contactId) {
            return (
              <RecordCellShell>
                <span className="text-xs text-[#888888]">—</span>
              </RecordCellShell>
            );
          }
          const primaryLabel = d.contactName ?? d.contactIdentifier ?? "Контакт";
          const showIdentifier =
            d.contactIdentifier && d.contactIdentifier !== primaryLabel;
          return (
            <RecordCellShell>
              <Link
                href={`/crm/contacts?record=${d.contactId}`}
                onClick={(e) => e.stopPropagation()}
                className="group/link flex min-w-0 items-center gap-1.5 text-xs text-[#111111] transition-colors hover:text-[#4a38f5]"
                title={
                  d.contactIdentifier
                    ? `${primaryLabel} · ${d.contactIdentifier}`
                    : primaryLabel
                }
              >
                <span className="truncate font-medium group-hover/link:underline">
                  {primaryLabel}
                </span>
                {showIdentifier && (
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#888888]">
                    {d.contactIdentifier}
                  </span>
                )}
                {d.contactOptOut && (
                  <TagPill color="rose" className="shrink-0">
                    Стоп
                  </TagPill>
                )}
                <ExternalLink className="h-3 w-3 shrink-0 text-[#888888] opacity-0 transition-opacity group-hover/link:opacity-100" />
              </Link>
            </RecordCellShell>
          );
        },
      },
      {
        id: "deal",
        header: "Сделка",
        width: 210,
        render: (d) => {
          const dealLabel = d.dealTitle ?? d.dealId;
          return (
            <RecordCellShell>
              <Link
                href={`/crm/deals?record=${d.dealId}`}
                onClick={(e) => e.stopPropagation()}
                className="group/link flex min-w-0 items-center gap-1.5 text-xs text-[#333333] transition-colors hover:text-[#4a38f5]"
                title={dealLabel}
              >
                <span className="truncate group-hover/link:underline">{dealLabel}</span>
                <ExternalLink className="h-3 w-3 shrink-0 text-[#888888] opacity-0 transition-opacity group-hover/link:opacity-100" />
              </Link>
            </RecordCellShell>
          );
        },
      },
      {
        id: "dealClosed",
        header: "Закрытие сделки",
        width: 190,
        render: (d) => (
          <RecordCellShell>
            {d.dealClosedAt ? (
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 font-mono text-xs tabular-nums text-[#666666]">
                  {formatDateTime(d.dealClosedAt)}
                </span>
                <TagPill color="slate" className="shrink-0 font-mono tabular-nums">
                  {d.daysSinceClosed === 0
                    ? "сегодня"
                    : `${d.daysSinceClosed ?? 0} дн.`}
                </TagPill>
              </div>
            ) : (
              <span className="text-xs text-[#888888]">Не закрыта</span>
            )}
          </RecordCellShell>
        ),
      },
      {
        id: "channel",
        header: "Канал",
        width: 145,
        render: (d) => (
          <RecordCellShell>
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-xs uppercase text-[#333333]">{d.channel}</span>
              {d.isFallback && (
                <span
                  className="inline-flex shrink-0"
                  title="Отправлено как резервный канал после ошибки первичной доставки"
                >
                  <TagPill color="amber" className="shrink-0">
                    Резерв
                  </TagPill>
                </span>
              )}
            </div>
          </RecordCellShell>
        ),
      },
      {
        id: "status",
        header: "Статус",
        width: 175,
        render: (d) => {
          const meta = STATUS_META[d.status] ?? {
            label: d.status,
            color: "slate" as TagColor,
          };
          const fallbackSent = d.fallbackSentChannels ?? [];
          const fallbackTotal = d.fallbackCount ?? 0;
          return (
            <RecordCellShell>
              <div className="flex min-w-0 items-center gap-1.5">
                <TagPill color={meta.color} className="shrink-0">
                  {meta.label}
                </TagPill>
                {d.status === "failed" && fallbackSent.length > 0 && (
                  <span
                    className="inline-flex shrink-0"
                    title="Доставлено через резервные каналы"
                  >
                    <TagPill color="emerald" className="shrink-0 uppercase">
                      {`→ ${fallbackSent.join(", ")}`}
                    </TagPill>
                  </span>
                )}
                {d.status === "failed" && fallbackSent.length === 0 && fallbackTotal > 0 && (
                  <span
                    className="inline-flex shrink-0"
                    title="Запущены резервные каналы доставки"
                  >
                    <TagPill color="sky" className="shrink-0">
                      {`Резерв: ${fallbackTotal}`}
                    </TagPill>
                  </span>
                )}
              </div>
            </RecordCellShell>
          );
        },
      },
      {
        id: "text",
        header: "Текст / причина",
        width: 300,
        render: (d) => {
          const skipLabel = formatSkipReason(d.skipReason);
          if (d.status === "failed" && d.errorMessage) {
            const titleText = d.generatedText
              ? `Ошибка: ${d.errorMessage}\n\nТекст: ${d.generatedText}`
              : `Ошибка: ${d.errorMessage}`;
            return (
              <RecordCellShell>
                <span
                  className="truncate text-xs font-medium text-rose-600"
                  title={titleText}
                >
                  {d.errorMessage}
                </span>
              </RecordCellShell>
            );
          }

          const textValue =
            (d.status === "skipped" || d.status === "cancelled") && skipLabel
              ? skipLabel
              : d.generatedText || skipLabel || d.errorMessage || "—";
          return (
            <RecordCellShell>
              <span
                className="truncate text-xs text-[#666666]"
                title={textValue !== "—" ? textValue : undefined}
              >
                {textValue}
              </span>
            </RecordCellShell>
          );
        },
      },
      {
        id: "optOut",
        header: "Не писать",
        width: 104,
        align: "center",
        render: (d) => (
          <RecordCellShell align="center">
            {d.contactId ? (
              <div
                className="flex items-center justify-center"
                onClick={(e) => e.stopPropagation()}
                title={
                  d.contactOptOut
                    ? "Контакт исключён из автосообщений. Нажмите, чтобы разрешить."
                    : "Не писать контакту автосообщения"
                }
              >
                <Switch
                  aria-label={`Не писать контакту ${d.contactName ?? d.contactIdentifier ?? ""}`.trim()}
                  checked={d.contactOptOut}
                  disabled={!canWrite || optOutMutation.isPending}
                  onCheckedChange={(checked) =>
                    handleToggleContactOptOut(d.contactId as string, checked)
                  }
                />
              </div>
            ) : (
              <span className="text-xs text-[#888888]">—</span>
            )}
          </RecordCellShell>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canWrite, optOutMutation.isPending],
  );

  return (
    <Guard requiredPermission="deals:read">
      <div className="flex min-w-0 flex-1 flex-col gap-4 bg-white text-[#111111]">
        {/* Шапка */}
        <div className="flex items-center justify-between gap-3 border-b border-[#e5e5e5] pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Send className="h-4 w-4 shrink-0 text-[#4a38f5]" />
            <div className="min-w-0">
              <h1 className="truncate text-[13px] font-semibold text-[#111111]">
                Авто сообщение
              </h1>
              <p className="hidden truncate text-[11px] text-[#666666] md:block">
                Событийные и отложенные сообщения с AI-анализом сделок во все подключённые мессенджеры
              </p>
            </div>
          </div>

          {canWrite && (
            <Button
              type="button"
              onClick={() => openRecord("new")}
              className="h-8 shrink-0 rounded-[8px] bg-[#4a38f5] px-3 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-[#3d2ee0]"
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Новое правило
            </Button>
          )}
        </div>

        {/* Контент */}
        <div className="min-w-0 flex-1">
          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as "rules" | "deliveries")}
          >
            <TabsList>
              <TabsTrigger value="rules">Правила ({allRules.length})</TabsTrigger>
              <TabsTrigger value="deliveries">
                <span className="inline-flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5" />
                  Журнал отправок
                </span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="rules" className="space-y-3">
              {/* Фильтры по типу */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: "Все" },
                    { id: "stage_change", label: "Смена статуса" },
                    { id: "retention_inactive", label: "Возврат клиента" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTriggerFilter(item.id)}
                    className={cn(
                      "h-7 rounded-[6px] border px-2.5 text-xs font-medium transition-colors",
                      triggerFilter === item.id
                        ? "border-[#4a38f5] bg-[#4a38f5]/5 text-[#4a38f5]"
                        : "border-[#e5e5e5] bg-white text-[#666666] hover:bg-[#fafafa] hover:text-[#111111]",
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {isLoadingRules ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#888888]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#4a38f5]" />
                  Загрузка правил...
                </div>
              ) : (
                <RecordTable
                  rows={rules}
                  columns={ruleColumns}
                  getRowId={(r) => r.id}
                  tableId="marketing_auto_messages_rules"
                  onRowClick={(r) => openRecord(r.id)}
                  emptyState={
                    <TableEmptyState
                      icon={Send}
                      title="Правила ещё не настроены"
                      description="Создайте первое правило, чтобы автоматически отправлять сообщения клиентам."
                      action={
                        canWrite ? (
                          <Button
                            type="button"
                            onClick={() => openRecord("new")}
                            className="h-8 rounded-[8px] bg-[#4a38f5] px-3 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-[#3d2ee0]"
                          >
                            <Plus className="mr-1.5 h-3.5 w-3.5" />
                            Новое правило
                          </Button>
                        ) : undefined
                      }
                    />
                  }
                />
              )}
            </TabsContent>

            <TabsContent value="deliveries" className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={deliveryRuleFilter}
                  onChange={(e) => setDeliveryRuleFilter(e.target.value)}
                  className="h-8 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                >
                  <option value="">Все правила</option>
                  {allRules.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>

                <select
                  value={deliveryStatusFilter}
                  onChange={(e) => setDeliveryStatusFilter(e.target.value)}
                  className="h-8 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                >
                  <option value="all">Все статусы</option>
                  <option value="sent">Отправлено</option>
                  <option value="scheduled">Запланировано</option>
                  <option value="skipped">Пропущено</option>
                  <option value="failed">Ошибка</option>
                  <option value="cancelled">Отменено</option>
                </select>
              </div>

              {isLoadingDeliveries ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#888888]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#4a38f5]" />
                  Загрузка журнала...
                </div>
              ) : (
                <RecordTable
                  rows={deliveries}
                  columns={deliveryColumns}
                  getRowId={(d) => d.id}
                  tableId="marketing_auto_messages_deliveries"
                  emptyState={
                    <TableEmptyState
                      icon={History}
                      title="Отправок пока нет"
                      description="После срабатывания правил здесь появится журнал доставок и статусов."
                    />
                  }
                />
              )}
            </TabsContent>
          </Tabs>
        </div>

        {/* Правая боковая шторка */}
        <AutoMessageRuleSheet
          open={isSheetOpen}
          onClose={closeRecord}
          rule={activeRule}
          canWrite={canWrite}
        />
      </div>
    </Guard>
  );
}
