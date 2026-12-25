"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  X,
  Loader2,
  Trash2,
  Play,
  CheckCircle2,
  AlertCircle,
  Link2,
  Clock,
  MessageSquare,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import { Sheet } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { TagPill } from "@/components/ui/tag";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  autoMessageRuleSchema,
  DEFAULT_AUTO_MESSAGE_FORM_VALUES,
  type AutoMessageChannel,
  type AutoMessageRuleFormValues,
} from "@/schemas/auto-messages.schema";
import {
  useCreateStageRule,
  useDeleteStageRule,
  usePreviewAutoMessage,
  useUpdateStageRule,
  type AutoMessagePreviewDTO,
  type CreateStageRulePayload,
  type StageRuleDTO,
} from "@/lib/api/use-stage-rules";
import { usePipelines, useKanban, useDeals } from "@/lib/api/use-deals";
import { useChannelAccounts } from "@/lib/api/use-channels";

const CHANNEL_OPTIONS: { id: AutoMessageChannel; label: string }[] = [
  { id: "max", label: "MAX" },
  { id: "telegram", label: "Telegram" },
  { id: "telegram_bot", label: "Telegram-бот" },
  { id: "whatsapp", label: "WhatsApp" },
];

const AI_PRESETS: { label: string; prompt: string; linkLabel: string }[] = [
  {
    label: "Запрос отзыва",
    prompt:
      "Вежливо поблагодари клиента за обращение, упомяни конкретную выполненную работу или купленный товар из сделки. Уточни, всё ли понравилось, и попроси оставить короткий отзыв по ссылке.",
    linkLabel: "Оставить отзыв на Яндекс Картах",
  },
  {
    label: "Повторное ТО / визит",
    prompt:
      "Напомни клиенту, что с прошлого обращения прошло время. С учётом истории его оборудования, товаров или услуг мягко предложи профилактику, повторный заказ или консультацию без навязчивости.",
    linkLabel: "Записаться на повторное обслуживание",
  },
  {
    label: "Возврат клиента",
    prompt:
      "Напиши короткое живое сообщение, чтобы вернуть клиента после прошлой сделки. Опрись на суть прошлого обращения и спроси, нужна ли сейчас помощь или актуальны ли дополнительные услуги.",
    linkLabel: "Посмотреть актуальные предложения",
  },
];

function ruleToFormValues(rule: StageRuleDTO): AutoMessageRuleFormValues {
  const isWeeks =
    rule.retentionDays !== null && rule.retentionDays >= 7 && rule.retentionDays % 7 === 0;
  const retentionValue =
    rule.retentionDays !== null
      ? isWeeks
        ? Math.max(1, Math.round(rule.retentionDays / 7))
        : rule.retentionDays
      : 14;

  const validChannels = rule.targetChannels.filter((ch): ch is AutoMessageChannel =>
    ["telegram", "telegram_bot", "whatsapp", "max", "webchat"].includes(ch),
  );

  return {
    name: rule.name,
    isActive: rule.isActive,
    triggerType: rule.triggerType,
    pipelineId: rule.pipelineId,
    stageId: rule.stageId,
    delayMinutes: Math.round((rule.delaySeconds ?? 0) / 60),
    retentionValue,
    retentionUnit: isWeeks ? "weeks" : "days",
    retentionStageFilter: rule.retentionStageFilter,
    retentionCooldownDays: rule.retentionCooldownDays,
    generationMode: rule.generationMode,
    templateText: rule.templateText,
    aiPromptFormat: rule.aiPromptFormat,
    externalLinkUrl: rule.externalLinkUrl ?? "",
    externalLinkLabel: rule.externalLinkLabel ?? "",
    contextDepth: rule.contextDepth,
    languageMode: rule.languageMode,
    channelMode: rule.channelMode,
    targetChannels: validChannels.length > 0 ? validChannels : ["telegram"],
    channelAccountOverrides: rule.channelAccountOverrides ?? {},
    quietHoursEnabled: rule.quietHoursStart !== null && rule.quietHoursEnd !== null,
    quietHoursStart: rule.quietHoursStart ?? 21,
    quietHoursEnd: rule.quietHoursEnd ?? 9,
    timezone: rule.timezone || "Europe/Moscow",
  };
}

function formValuesToPayload(
  values: AutoMessageRuleFormValues,
  fallbackPipelineId: string | null,
): CreateStageRulePayload {
  const retentionDays =
    values.triggerType === "retention_inactive"
      ? values.retentionUnit === "weeks"
        ? values.retentionValue * 7
        : values.retentionValue
      : null;

  const cleanOverrides: Record<string, string> = {};
  for (const [k, v] of Object.entries(values.channelAccountOverrides)) {
    if (v && v.trim().length > 0) cleanOverrides[k] = v.trim();
  }

  return {
    name: values.name.trim(),
    isActive: values.isActive,
    triggerType: values.triggerType,
    pipelineId: values.pipelineId ?? fallbackPipelineId,
    stageId:
      values.triggerType === "stage_change" || values.retentionStageFilter === "specific_stage"
        ? values.stageId ?? null
        : null,
    delaySeconds:
      values.triggerType === "stage_change" ? Math.max(0, values.delayMinutes * 60) : 0,
    retentionDays,
    retentionStageFilter: values.retentionStageFilter,
    retentionCooldownDays:
      values.triggerType === "retention_inactive" ? values.retentionCooldownDays ?? null : null,
    generationMode: values.generationMode,
    templateText: values.templateText.trim(),
    aiPromptFormat: values.aiPromptFormat.trim(),
    externalLinkUrl: values.externalLinkUrl.trim() || null,
    externalLinkLabel: values.externalLinkLabel.trim() || null,
    contextDepth: values.contextDepth,
    languageMode: values.languageMode,
    channelMode: values.channelMode,
    targetChannels: values.targetChannels,
    channel: values.targetChannels[0] ?? "telegram",
    channelAccountOverrides: cleanOverrides,
    quietHoursStart: values.quietHoursEnabled ? values.quietHoursStart : null,
    quietHoursEnd: values.quietHoursEnabled ? values.quietHoursEnd : null,
    timezone: values.timezone || "Europe/Moscow",
  };
}

interface AutoMessageRuleSheetProps {
  open: boolean;
  onClose: () => void;
  rule: StageRuleDTO | null;
  canWrite: boolean;
}

export function AutoMessageRuleSheet({
  open,
  onClose,
  rule,
  canWrite,
}: AutoMessageRuleSheetProps) {
  const isEditing = rule !== null;

  const { data: pipelines = [] } = usePipelines();
  const { data: dealsData } = useDeals({ limit: 30 });
  const deals = dealsData?.items ?? [];

  const maxAccountsQuery = useChannelAccounts("max");
  const tgAccountsQuery = useChannelAccounts("telegram");
  const tgBotAccountsQuery = useChannelAccounts("telegram_bot");
  const waAccountsQuery = useChannelAccounts("whatsapp");

  const channelAccountsMap = useMemo(
    () => ({
      max: maxAccountsQuery.data?.items ?? [],
      telegram: tgAccountsQuery.data?.items ?? [],
      telegram_bot: tgBotAccountsQuery.data?.items ?? [],
      whatsapp: waAccountsQuery.data?.items ?? [],
    }),
    [
      maxAccountsQuery.data?.items,
      tgAccountsQuery.data?.items,
      tgBotAccountsQuery.data?.items,
      waAccountsQuery.data?.items,
    ],
  );

  const createMutation = useCreateStageRule();
  const updateMutation = useUpdateStageRule();
  const deleteMutation = useDeleteStageRule();
  const previewMutation = usePreviewAutoMessage();

  const [previewDealId, setPreviewDealId] = useState<string>("");
  const [previewResult, setPreviewResult] = useState<AutoMessagePreviewDTO | null>(null);

  const form = useForm<AutoMessageRuleFormValues>({
    resolver: zodResolver(autoMessageRuleSchema),
    defaultValues: DEFAULT_AUTO_MESSAGE_FORM_VALUES,
  });

  const watchedTriggerType = form.watch("triggerType");
  const watchedPipelineId = form.watch("pipelineId") ?? pipelines[0]?.id ?? null;
  const watchedRetentionStageFilter = form.watch("retentionStageFilter");
  const watchedGenerationMode = form.watch("generationMode");
  const watchedChannelMode = form.watch("channelMode");
  const watchedTargetChannels = form.watch("targetChannels");
  const watchedQuietHoursEnabled = form.watch("quietHoursEnabled");

  const { data: kanbanColumns = [] } = useKanban(watchedPipelineId);

  useEffect(() => {
    if (!open) return;
    setPreviewResult(null);
    if (rule) {
      form.reset(ruleToFormValues(rule));
    } else {
      form.reset({
        ...DEFAULT_AUTO_MESSAGE_FORM_VALUES,
        pipelineId: pipelines[0]?.id ?? null,
        stageId: kanbanColumns[0]?.stageId ?? null,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rule]);

  useEffect(() => {
    if (!previewDealId && deals.length > 0) {
      setPreviewDealId(deals[0]?.id ?? "");
    }
  }, [deals, previewDealId]);

  useEffect(() => {
    if (
      open &&
      !isEditing &&
      !form.getValues("stageId") &&
      kanbanColumns.length > 0
    ) {
      const wonCol = kanbanColumns.find((c) => c.isWon);
      form.setValue("stageId", (wonCol ?? kanbanColumns[0])?.stageId ?? null);
    }
  }, [open, isEditing, kanbanColumns, form]);

  const isSaving = createMutation.isPending || updateMutation.isPending;

  const handleSubmit = form.handleSubmit(async (values) => {
    if (!canWrite) return;
    const payload = formValuesToPayload(values, pipelines[0]?.id ?? null);

    try {
      if (isEditing && rule) {
        await updateMutation.mutateAsync({ id: rule.id, payload });
        toast.success("Правило автосообщения обновлено");
      } else {
        await createMutation.mutateAsync(payload);
        toast.success("Правило автосообщения создано");
      }
      onClose();
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Не удалось сохранить правило";
      form.setError("root", { message });
      toast.error(message);
    }
  });

  const handleDelete = async () => {
    if (!rule || !canWrite) return;
    try {
      await deleteMutation.mutateAsync(rule.id);
      toast.success("Правило удалено");
      onClose();
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Не удалось удалить правило",
      );
    }
  };

  const handleRunPreview = async () => {
    if (!previewDealId) {
      toast.error("Выберите сделку для предпросмотра");
      return;
    }

    const values = form.getValues();
    const draftPayload = formValuesToPayload(values, pipelines[0]?.id ?? null);

    try {
      const res = await previewMutation.mutateAsync({
        ruleId: rule?.id,
        draftRule: draftPayload,
        dealId: previewDealId,
      });
      setPreviewResult(res);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : "Не удалось построить предпросмотр",
      );
    }
  };

  const toggleChannel = (channel: AutoMessageChannel) => {
    const current = form.getValues("targetChannels");
    if (current.includes(channel)) {
      form.setValue(
        "targetChannels",
        current.filter((c) => c !== channel),
        { shouldValidate: true },
      );
    } else {
      form.setValue("targetChannels", [...current, channel], {
        shouldValidate: true,
      });
    }
  };

  return (
    <Sheet open={open} onClose={onClose} resizable width="w-[560px]">
      <div className="flex h-full flex-col bg-white text-[#111111]">
        {/* Шапка шторки */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#e5e5e5] px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Send className="h-4 w-4 shrink-0 text-[#4a38f5]" />
            <h2 className="truncate text-[13px] font-semibold text-[#111111]">
              {isEditing ? `Правило: ${rule?.name}` : "Новое правило автосообщения"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#666666] transition-colors hover:bg-black/[0.04] hover:text-[#111111]"
            aria-label="Закрыть панель"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Тело формы */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {form.formState.errors.root && (
            <div className="rounded-[8px] border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {form.formState.errors.root.message}
            </div>
          )}

          {/* Основные параметры */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex-1">
                <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                  Название правила
                </label>
                <input
                  type="text"
                  {...form.register("name")}
                  disabled={!canWrite}
                  placeholder="Например: Запрос отзыва после выдачи"
                  className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-[13px] text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20 disabled:opacity-60"
                />
                {form.formState.errors.name && (
                  <p className="mt-1 text-[11px] text-rose-600">
                    {form.formState.errors.name.message}
                  </p>
                )}
              </div>

              <div className="shrink-0 pt-4">
                <Controller
                  control={form.control}
                  name="isActive"
                  render={({ field }) => (
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-[#111111]">
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        disabled={!canWrite}
                      />
                      <span>{field.value ? "Активно" : "Пауза"}</span>
                    </label>
                  )}
                />
              </div>
            </div>
          </div>

          {/* Секция 1: Триггер */}
          <section className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-4 space-y-3">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#111111]">
              <Clock className="h-3.5 w-3.5 text-[#666666]" />
              1. Условие запуска
            </div>

            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <button
                type="button"
                disabled={!canWrite}
                onClick={() => form.setValue("triggerType", "stage_change")}
                className={cn(
                  "rounded-[8px] border px-3 py-2 text-left text-xs transition-colors",
                  watchedTriggerType === "stage_change"
                    ? "border-[#4a38f5] bg-white text-[#111111] ring-1 ring-[#4a38f5]/20"
                    : "border-[#e5e5e5] bg-white text-[#666666] hover:border-[#cccccc]",
                )}
              >
                <div className="font-semibold">Смена статуса сделки</div>
                <div className="mt-0.5 text-[11px] text-[#888888]">
                  При переходе сделки на выбранный этап воронки
                </div>
              </button>

              <button
                type="button"
                disabled={!canWrite}
                onClick={() => form.setValue("triggerType", "retention_inactive")}
                className={cn(
                  "rounded-[8px] border px-3 py-2 text-left text-xs transition-colors",
                  watchedTriggerType === "retention_inactive"
                    ? "border-[#4a38f5] bg-white text-[#111111] ring-1 ring-[#4a38f5]/20"
                    : "border-[#e5e5e5] bg-white text-[#666666] hover:border-[#cccccc]",
                )}
              >
                <div className="font-semibold">Возврат клиента</div>
                <div className="mt-0.5 text-[11px] text-[#888888]">
                  Сделка закрыта давно, а новых сделок нет
                </div>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                  Воронка
                </label>
                <select
                  value={watchedPipelineId ?? ""}
                  disabled={!canWrite}
                  onChange={(e) => {
                    form.setValue("pipelineId", e.target.value || null);
                    form.setValue("stageId", null);
                  }}
                  className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                >
                  {pipelines.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {watchedTriggerType === "stage_change" ? (
                <div>
                  <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                    Целевой этап
                  </label>
                  <select
                    {...form.register("stageId")}
                    disabled={!canWrite}
                    className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                  >
                    <option value="">Выберите этап</option>
                    {kanbanColumns.map((col) => (
                      <option key={col.stageId} value={col.stageId}>
                        {col.stageName}
                      </option>
                    ))}
                  </select>
                  {form.formState.errors.stageId && (
                    <p className="mt-1 text-[11px] text-rose-600">
                      {form.formState.errors.stageId.message}
                    </p>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                    Какие закрытые сделки
                  </label>
                  <select
                    {...form.register("retentionStageFilter")}
                    disabled={!canWrite}
                    className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                  >
                    <option value="won">Успешно реализовано</option>
                    <option value="specific_stage">Конкретный этап</option>
                    <option value="any_closed">Любые закрытые сделки</option>
                  </select>
                </div>
              )}
            </div>

            {watchedTriggerType === "stage_change" ? (
              <div className="flex items-center gap-2">
                <label className="text-xs text-[#666666]">Задержка:</label>
                <input
                  type="number"
                  min={0}
                  max={43200}
                  disabled={!canWrite}
                  {...form.register("delayMinutes", { valueAsNumber: true })}
                  className="h-8 w-24 rounded-[8px] border border-[#e5e5e5] bg-white px-2 font-mono text-[13px] tabular-nums text-[#111111] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                />
                <span className="text-xs text-[#666666]">минут (0 = сразу)</span>
              </div>
            ) : (
              <div className="space-y-3">
                {watchedRetentionStageFilter === "specific_stage" && (
                  <div>
                    <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                      Этап закрытия
                    </label>
                    <select
                      {...form.register("stageId")}
                      disabled={!canWrite}
                      className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                    >
                      <option value="">Выберите этап</option>
                      {kanbanColumns.map((col) => (
                        <option key={col.stageId} value={col.stageId}>
                          {col.stageName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                      Закрыта более чем
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        disabled={!canWrite}
                        {...form.register("retentionValue", { valueAsNumber: true })}
                        className="h-8 w-20 rounded-[8px] border border-[#e5e5e5] bg-white px-2 font-mono text-[13px] tabular-nums text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                      />
                      <select
                        {...form.register("retentionUnit")}
                        disabled={!canWrite}
                        className="h-8 flex-1 rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                      >
                        <option value="days">дней назад</option>
                        <option value="weeks">недель назад</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                      Повтор (необязательно)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      disabled={!canWrite}
                      placeholder="1 раз на сделку"
                      value={form.watch("retentionCooldownDays") ?? ""}
                      onChange={(e) =>
                        form.setValue(
                          "retentionCooldownDays",
                          e.target.value ? Number(e.target.value) : null,
                        )
                      }
                      className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2 font-mono text-[13px] tabular-nums text-[#111111] placeholder:font-sans placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Тихие часы */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e5e5e5] pt-2.5">
              <Controller
                control={form.control}
                name="quietHoursEnabled"
                render={({ field }) => (
                  <label className="flex items-center gap-2 text-xs text-[#333333] cursor-pointer">
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={!canWrite}
                    />
                    <span>Тихие часы (не отправлять ночью)</span>
                  </label>
                )}
              />
              {watchedQuietHoursEnabled && (
                <div className="flex items-center gap-1.5 text-xs text-[#666666]">
                  <span>с</span>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    disabled={!canWrite}
                    {...form.register("quietHoursStart", { valueAsNumber: true })}
                    className="h-7 w-14 rounded-[6px] border border-[#e5e5e5] bg-white px-2 font-mono text-xs tabular-nums text-[#111111]"
                  />
                  <span>до</span>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    disabled={!canWrite}
                    {...form.register("quietHoursEnd", { valueAsNumber: true })}
                    className="h-7 w-14 rounded-[6px] border border-[#e5e5e5] bg-white px-2 font-mono text-xs tabular-nums text-[#111111]"
                  />
                  <span>ч</span>
                </div>
              )}
            </div>
          </section>

          {/* Секция 2: Контент и AI */}
          <section className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#111111]">
                <MessageSquare className="h-3.5 w-3.5 text-[#666666]" />
                2. Текст и AI-генерация
              </div>
              <div className="inline-flex rounded-[6px] border border-[#e5e5e5] bg-[#fafafa] p-0.5 text-xs">
                <button
                  type="button"
                  disabled={!canWrite}
                  onClick={() => form.setValue("generationMode", "ai")}
                  className={cn(
                    "rounded-[4px] px-2.5 py-1 font-medium transition-colors",
                    watchedGenerationMode === "ai"
                      ? "bg-white text-[#4a38f5] shadow-2xs"
                      : "text-[#666666] hover:text-[#111111]",
                  )}
                >
                  AI-анализ
                </button>
                <button
                  type="button"
                  disabled={!canWrite}
                  onClick={() => form.setValue("generationMode", "template")}
                  className={cn(
                    "rounded-[4px] px-2.5 py-1 font-medium transition-colors",
                    watchedGenerationMode === "template"
                      ? "bg-white text-[#111111] shadow-2xs"
                      : "text-[#666666] hover:text-[#111111]",
                  )}
                >
                  Шаблон
                </button>
              </div>
            </div>

            {watchedGenerationMode === "ai" ? (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {AI_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      disabled={!canWrite}
                      onClick={() => {
                        form.setValue("aiPromptFormat", preset.prompt, { shouldValidate: true });
                        if (!form.getValues("externalLinkLabel")) {
                          form.setValue("externalLinkLabel", preset.linkLabel);
                        }
                      }}
                      className="rounded-[4px] border border-[#e5e5e5] bg-[#fafafa] px-2 py-1 text-[11px] font-medium text-[#333333] transition-colors hover:border-[#4a38f5]/40 hover:text-[#4a38f5]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div>
                  <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                    Нишевый формат и цель сообщения
                  </label>
                  <textarea
                    rows={4}
                    disabled={!canWrite}
                    {...form.register("aiPromptFormat")}
                    placeholder="Опишите, что и в каком тоне должен написать AI на основе данных сделки и истории клиента..."
                    className="w-full rounded-[8px] border border-[#e5e5e5] bg-white p-2.5 text-[13px] text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                  />
                  {form.formState.errors.aiPromptFormat && (
                    <p className="mt-1 text-[11px] text-rose-600">
                      {form.formState.errors.aiPromptFormat.message}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                      Глубина анализа AI
                    </label>
                    <select
                      {...form.register("contextDepth")}
                      disabled={!canWrite}
                      className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                    >
                      <option value="last_deal">Последняя сделка и переписка</option>
                      <option value="last_deal_with_items">Сделка + товары, работы, наряды</option>
                      <option value="all_contact_deals">Вся история сделок клиента</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                      Язык сообщения
                    </label>
                    <select
                      {...form.register("languageMode")}
                      disabled={!canWrite}
                      className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-[13px] text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                    >
                      <option value="auto">Авто (по диалогу клиента)</option>
                      <option value="ru">Русский</option>
                      <option value="en">English</option>
                    </select>
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                  Текст шаблона ({"{{name}}"}, {"{{deal_title}}"}, {"{{budget}}"}, {"{{link}}"})
                </label>
                <textarea
                  rows={4}
                  disabled={!canWrite}
                  {...form.register("templateText")}
                  placeholder="Здравствуйте, {{name}}! Благодарим за сделку «{{deal_title}}»."
                  className="w-full rounded-[8px] border border-[#e5e5e5] bg-white p-2.5 text-[13px] text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                />
                {form.formState.errors.templateText && (
                  <p className="mt-1 text-[11px] text-rose-600">
                    {form.formState.errors.templateText.message}
                  </p>
                )}
              </div>
            )}

            {/* Внешняя ссылка */}
            <div className="grid grid-cols-1 gap-3 border-t border-[#f0f0f0] pt-3 md:grid-cols-2">
              <div>
                <label className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                  <Link2 className="h-3 w-3" /> Внешняя ссылка
                </label>
                <input
                  type="text"
                  disabled={!canWrite}
                  {...form.register("externalLinkUrl")}
                  placeholder="https://yandex.ru/maps/org/..."
                  className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-[13px] text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none"
                />
                {form.formState.errors.externalLinkUrl && (
                  <p className="mt-1 text-[11px] text-rose-600">
                    {form.formState.errors.externalLinkUrl.message}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                  Назначение ссылки
                </label>
                <input
                  type="text"
                  disabled={!canWrite}
                  {...form.register("externalLinkLabel")}
                  placeholder="Оставить отзыв на Яндекс Картах"
                  className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-[13px] text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none"
                />
              </div>
            </div>

            {/* Запасной шаблон для AI-режима */}
            {watchedGenerationMode === "ai" && (
              <div>
                <label className="block text-[11px] font-medium uppercase tracking-wider text-[#666666] mb-1">
                  Запасной шаблон при сбое LLM / нулевом балансе (необязательно)
                </label>
                <textarea
                  rows={2}
                  disabled={!canWrite}
                  {...form.register("templateText")}
                  placeholder="Здравствуйте, {{name}}! Будем рады вашему отзыву: {{link}}"
                  className="w-full rounded-[8px] border border-[#e5e5e5] bg-white p-2 text-xs text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none"
                />
              </div>
            )}
          </section>

          {/* Секция 3: Каналы доставки */}
          <section className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 space-y-3">
            <div className="text-[12px] font-semibold text-[#111111]">
              3. Каналы доставки
            </div>

            <div className="space-y-1.5">
              {(
                [
                  {
                    value: "all_connected",
                    title: "Во все подключённые мессенджеры клиента",
                    desc: "MAX, Telegram и WhatsApp — везде, где у клиента найден контакт",
                  },
                  {
                    value: "selected",
                    title: "Только в выбранные каналы",
                    desc: "Отправка по отмеченным ниже мессенджерам",
                  },
                  {
                    value: "last_active",
                    title: "В последний активный канал сделки",
                    desc: "Туда, где шла последняя переписка с клиентом",
                  },
                ] as const
              ).map((opt) => (
                <label
                  key={opt.value}
                  className={cn(
                    "flex items-start gap-2.5 rounded-[8px] border px-3 py-2 text-xs cursor-pointer transition-colors",
                    watchedChannelMode === opt.value
                      ? "border-[#4a38f5] bg-[#fafafa]"
                      : "border-[#e5e5e5] bg-white hover:border-[#cccccc]",
                  )}
                >
                  <input
                    type="radio"
                    name="channelMode"
                    disabled={!canWrite}
                    checked={watchedChannelMode === opt.value}
                    onChange={() => form.setValue("channelMode", opt.value)}
                    className="mt-0.5 accent-[#4a38f5]"
                  />
                  <div>
                    <div className="font-medium text-[#111111]">{opt.title}</div>
                    <div className="text-[11px] text-[#888888]">{opt.desc}</div>
                  </div>
                </label>
              ))}
            </div>

            {/* Чекбоксы каналов и статусы подключений */}
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {CHANNEL_OPTIONS.map((ch) => {
                const accs =
                  ch.id === "max"
                    ? channelAccountsMap.max
                    : ch.id === "telegram"
                      ? channelAccountsMap.telegram
                      : ch.id === "telegram_bot"
                        ? channelAccountsMap.telegram_bot
                        : channelAccountsMap.whatsapp;
                const connected = accs.filter((a) => a.status === "connected");
                const isChecked = watchedTargetChannels.includes(ch.id);

                return (
                  <div
                    key={ch.id}
                    className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-xs font-medium text-[#111111] cursor-pointer">
                        {watchedChannelMode === "selected" && (
                          <input
                            type="checkbox"
                            disabled={!canWrite}
                            checked={isChecked}
                            onChange={() => toggleChannel(ch.id)}
                            className="accent-[#4a38f5]"
                          />
                        )}
                        <span>{ch.label}</span>
                      </label>
                      <TagPill color={connected.length > 0 ? "emerald" : "slate"}>
                        {connected.length > 0 ? `Подкл. (${connected.length})` : "Не подкл."}
                      </TagPill>
                    </div>

                    {connected.length > 1 && (
                      <select
                        disabled={!canWrite}
                        value={form.watch("channelAccountOverrides")?.[ch.id] ?? ""}
                        onChange={(e) => {
                          const current = { ...form.getValues("channelAccountOverrides") };
                          if (e.target.value) current[ch.id] = e.target.value;
                          else delete current[ch.id];
                          form.setValue("channelAccountOverrides", current);
                        }}
                        className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-[11px] text-[#111111]"
                      >
                        <option value="">Автовыбор аккаунта</option>
                        {connected.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.label || a.externalId}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                );
              })}
            </div>
            {form.formState.errors.targetChannels && (
              <p className="text-[11px] text-rose-600">
                {form.formState.errors.targetChannels.message}
              </p>
            )}
          </section>

          {/* Секция 4: Dry-Run Preview на реальной сделке */}
          <section className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-4 space-y-3">
            <div className="text-[12px] font-semibold text-[#111111]">
              4. Предпросмотр на реальной сделке (без отправки)
            </div>
            <div className="flex flex-col gap-2 md:flex-row">
              <select
                value={previewDealId}
                onChange={(e) => setPreviewDealId(e.target.value)}
                className="h-8 flex-1 rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
              >
                {deals.length === 0 && <option value="">Нет сделок</option>}
                {deals.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} {d.contactName ? `— ${d.contactName}` : ""}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                onClick={handleRunPreview}
                disabled={!previewDealId || previewMutation.isPending}
                className="h-8 shrink-0 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-medium text-[#111111] hover:bg-[#f5f5f5]"
              >
                {previewMutation.isPending ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-[#4a38f5]" />
                ) : (
                  <Play className="mr-1.5 h-3.5 w-3.5 text-[#4a38f5]" />
                )}
                Протестировать
              </Button>
            </div>

            {previewResult && (
              <div className="space-y-2.5 rounded-[8px] border border-[#e5e5e5] bg-white p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#666666]">
                  <span>
                    Клиент:{" "}
                    <strong className="text-[#111111]">
                      {previewResult.contactName ?? "Без имени (обращение нейтрально)"}
                    </strong>
                  </span>
                  <span className="font-mono tabular-nums">
                    Сообщений: {previewResult.contextSummary.messagesCount} · Позиций:{" "}
                    {previewResult.contextSummary.itemsCount} · Нарядов:{" "}
                    {previewResult.contextSummary.repairsCount} · Прошлых сделок:{" "}
                    {previewResult.contextSummary.pastDealsCount}
                  </span>
                  <TagPill color="sky">{previewResult.detectedLang}</TagPill>
                </div>

                {previewResult.contactBlocked ? (
                  <div className="flex items-center gap-1.5 text-rose-600">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>Отправка заблокирована: {previewResult.blockReason}</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {previewResult.resolvedTargets.map((t, idx) => (
                      <span
                        key={`${t.channel}-${idx}`}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[11px]",
                          t.available
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : "border-amber-200 bg-amber-50 text-amber-800",
                        )}
                      >
                        {t.available ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <AlertCircle className="h-3 w-3" />
                        )}
                        <span className="uppercase font-medium">{t.channel}</span>
                        <span>{t.available ? t.recipient : t.skipReason}</span>
                      </span>
                    ))}
                  </div>
                )}

                {previewResult.warning && (
                  <div className="rounded-[4px] border border-[#fef08a] bg-[#fefce8] px-2 py-1 text-[11px] text-[#854d0e]">
                    {previewResult.warning}
                  </div>
                )}

                <div className="rounded-[6px] border border-[#f0f0f0] bg-[#fafafa] p-2.5 text-[13px] leading-relaxed text-[#111111] whitespace-pre-wrap">
                  {previewResult.generatedText || "(пустой текст)"}
                </div>
              </div>
            )}
          </section>
        </form>

        {/* Футер */}
        <div className="flex h-14 shrink-0 items-center justify-between border-t border-[#e5e5e5] bg-white px-5">
          <div>
            {isEditing && canWrite && (
              <Button
                type="button"
                onClick={handleDelete}
                disabled={deleteMutation.isPending}
                className="h-8 rounded-[8px] border border-rose-200 bg-rose-50 px-3 text-[13px] font-medium text-rose-600 shadow-xs transition-colors hover:bg-rose-100"
              >
                {deleteMutation.isPending ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                )}
                Удалить
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              onClick={onClose}
              className="h-8 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-[13px] font-medium text-[#333333] hover:bg-[#f5f5f5]"
            >
              Отмена
            </Button>
            {canWrite && (
              <Button
                type="button"
                onClick={handleSubmit}
                disabled={isSaving}
                className="h-8 rounded-[8px] bg-[#4a38f5] px-4 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-[#3d2ee0] disabled:opacity-50"
              >
                {isSaving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                {isEditing ? "Сохранить" : "Создать правило"}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Sheet>
  );
}
