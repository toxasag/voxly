"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  Briefcase,
  CheckSquare,
  FileText,
  Loader2,
  MessageSquare,
  Receipt,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { CreatableCombobox } from "@/components/ui/creatable-combobox";
import {
  contactFullName,
  useBulkDeleteContacts,
  useContactRelationsPreview,
  useContacts,
  useDeleteContact,
  type BulkActionPayload,
  type ContactDTO,
  type ContactDeleteStrategy,
  type ContactDeleteSummaryDTO,
} from "@/lib/api/use-contacts";
import { formatPhone } from "@/lib/utils/phone";
import { cn } from "@/lib/utils";
import { useOverlay } from "@/lib/utils/use-scroll-lock";

interface ContactDeleteDialogProps {
  open: boolean;
  onClose: () => void;
  mode: "single" | "bulk";
  contact?: ContactDTO | null;
  bulkPayload?: BulkActionPayload | null;
  selectedCount?: number;
  onDeleted?: (summary: ContactDeleteSummaryDTO) => void;
}

function formatTargetOption(c: ContactDTO): string {
  const name = contactFullName(c) || "Без имени";
  const phone = c.phone ? formatPhone(c.phone) : "без телефона";
  const shortId = c.id.slice(-4);
  return `${name} · ${phone} · #${shortId}`;
}

export function ContactDeleteDialog({
  open,
  onClose,
  mode,
  contact = null,
  bulkPayload = null,
  selectedCount = 0,
  onDeleted,
}: ContactDeleteDialogProps) {
  const [strategy, setStrategy] = useState<ContactDeleteStrategy>("cascade");
  const [targetContactId, setTargetContactId] = useState<string>("");
  const [targetSearch] = useState("");

  useOverlay(open, { onEscape: onClose });

  const previewInput = useMemo(() => {
    if (!open) return null;
    if (mode === "single" && contact) return { ids: [contact.id] };
    if (mode === "bulk" && bulkPayload) return bulkPayload;
    return null;
  }, [open, mode, contact, bulkPayload]);

  const previewQuery = useContactRelationsPreview(previewInput, open && previewInput !== null);
  const targetContactsQuery = useContacts({
    search: targetSearch.trim() || undefined,
    limit: 50,
  });

  const deleteContactMutation = useDeleteContact();
  const bulkDeleteMutation = useBulkDeleteContacts();
  const isSubmitting = deleteContactMutation.isPending || bulkDeleteMutation.isPending;

  const preview = previewQuery.data;

  // При открытии с защищённой финансовой историей предлагаем перенос связей по умолчанию
  useEffect(() => {
    if (!open) {
      setStrategy("cascade");
      setTargetContactId("");
      return;
    }
    if (preview?.hasProtectedFinance) {
      setStrategy("transfer");
    }
  }, [open, preview?.hasProtectedFinance]);

  const excludedIdSet = useMemo(() => {
    const set = new Set(preview?.contactIds ?? []);
    if (mode === "single" && contact) set.add(contact.id);
    return set;
  }, [preview?.contactIds, mode, contact]);

  const targetCandidates = useMemo(() => {
    const list = targetContactsQuery.data?.items ?? [];
    return list.filter((item) => !excludedIdSet.has(item.id));
  }, [targetContactsQuery.data?.items, excludedIdSet]);

  const targetLabelToId = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of targetCandidates) {
      map.set(formatTargetOption(c), c.id);
    }
    return map;
  }, [targetCandidates]);

  const selectedTargetLabel = useMemo(() => {
    const found = targetCandidates.find((c) => c.id === targetContactId);
    return found ? formatTargetOption(found) : "";
  }, [targetCandidates, targetContactId]);

  const handleConfirm = useCallback(async () => {
    if (strategy === "transfer" && !targetContactId) {
      toast.error("Выберите целевой контакт для переноса связей");
      return;
    }

    try {
      if (mode === "single" && contact) {
        const res = await deleteContactMutation.mutateAsync({
          id: contact.id,
          strategy,
          target_contact_id: strategy === "transfer" ? targetContactId : undefined,
        });

        const summary: ContactDeleteSummaryDTO = res.summary ?? {
          count: 1,
          strategy,
          transferredToContactId: strategy === "transfer" ? targetContactId : null,
          dealsDeleted: 0,
          dealsUnlinked: 0,
          dealsTransferred: 0,
          repairsDeleted: 0,
          repairsUnlinked: 0,
          repairsTransferred: 0,
          tasksDeleted: 0,
          tasksTransferred: 0,
          notesDeleted: 0,
          notesTransferred: 0,
          activitiesCleaned: 0,
          activitiesTransferred: 0,
          messagesDeleted: 0,
          protectedFinancePreserved: false,
        };

        if (res.warning) {
          toast.warning(res.warning);
        } else if (strategy === "transfer") {
          toast.success(
            `Контакт ${contactFullName(contact)} удалён, связи перенесены (сделок: ${summary.dealsTransferred}, нарядов: ${summary.repairsTransferred}, задач: ${summary.tasksTransferred})`,
          );
        } else {
          toast.success(`Контакт ${contactFullName(contact)} удалён`);
        }

        onDeleted?.(summary);
        onClose();
        return;
      }

      if (mode === "bulk" && bulkPayload) {
        const summary = await bulkDeleteMutation.mutateAsync({
          ...bulkPayload,
          strategy,
          target_contact_id: strategy === "transfer" ? targetContactId : undefined,
        });

        if (summary.protectedFinancePreserved) {
          toast.warning(
            `Удалено контактов: ${summary.count}. Сделки и наряды с оплатами сохранены и отвязаны`,
          );
        } else if (strategy === "transfer") {
          toast.success(
            `Удалено контактов: ${summary.count}. Связи перенесены (сделок: ${summary.dealsTransferred}, нарядов: ${summary.repairsTransferred})`,
          );
        } else {
          toast.success(`Удалено контактов: ${summary.count}`);
        }

        onDeleted?.(summary);
        onClose();
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось удалить контакт(ы)");
    }
  }, [
    strategy,
    targetContactId,
    mode,
    contact,
    bulkPayload,
    deleteContactMutation,
    bulkDeleteMutation,
    onDeleted,
    onClose,
  ]);

  if (!open) return null;

  const targetCountLabel =
    mode === "single" && contact
      ? contactFullName(contact) || "Без имени"
      : `${preview?.totalContacts ?? selectedCount} конт.`;

  const hasRelations = Boolean(preview?.hasRelations);
  const canConfirm =
    !previewQuery.isLoading &&
    !previewQuery.isError &&
    !isSubmitting &&
    (strategy === "cascade" || Boolean(targetContactId));

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-[16px] border border-[#e5e5e5] bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#e5e5e5] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
              <Trash2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#111111]">
                {mode === "single" ? `Удалить контакт: ${targetCountLabel}` : `Удалить контакты (${targetCountLabel})`}
              </h2>
              <p className="text-[11px] text-[#666666]">
                Проверка связанных сделок, нарядов, задач и финансовых документов
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded-[6px] p-1 text-[#888888] hover:bg-[#fafafa] hover:text-[#111111] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70vh] overflow-y-auto px-5 py-4 space-y-4 text-xs">
          {previewQuery.isLoading ? (
            <div className="flex items-center justify-center py-8 text-[#666666]">
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
              Проверяем связанные сущности…
            </div>
          ) : previewQuery.isError ? (
            <div className="rounded-[8px] border border-rose-200 bg-rose-50 p-3 text-rose-700">
              Не удалось проверить связи контакта: {previewQuery.error.message}
            </div>
          ) : !hasRelations ? (
            <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3.5 text-[#666666] leading-relaxed">
              Активных связанных сделок, нарядов, задач, заметок и счетов не найдено.
              {mode === "single" ? " Контакт" : " Выбранные контакты"} будет безопасно перемещён в корзину.
            </div>
          ) : (
            <>
              {/* Сводка связей */}
              <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3 space-y-2.5">
                <div className="flex items-center gap-1.5 font-semibold text-[#111111]">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                  Найдены связанные записи
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                    <Briefcase className="h-3.5 w-3.5 text-[#4a38f5]" />
                    <span className="text-[#666666]">Сделки:</span>
                    <span className="font-mono font-semibold text-[#111111]">{preview?.counts.deals}</span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                    <Wrench className="h-3.5 w-3.5 text-[#4a38f5]" />
                    <span className="text-[#666666]">Наряды:</span>
                    <span className="font-mono font-semibold text-[#111111]">{preview?.counts.repairOrders}</span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                    <CheckSquare className="h-3.5 w-3.5 text-[#666666]" />
                    <span className="text-[#666666]">Задачи:</span>
                    <span className="font-mono font-semibold text-[#111111]">{preview?.counts.tasks}</span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                    <FileText className="h-3.5 w-3.5 text-[#666666]" />
                    <span className="text-[#666666]">Заметки:</span>
                    <span className="font-mono font-semibold text-[#111111]">{preview?.counts.notes}</span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                    <MessageSquare className="h-3.5 w-3.5 text-[#666666]" />
                    <span className="text-[#666666]">Чаты/история:</span>
                    <span className="font-mono font-semibold text-[#111111]">
                      {(preview?.counts.messages ?? 0) + (preview?.counts.activities ?? 0)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                    <Receipt className="h-3.5 w-3.5 text-[#666666]" />
                    <span className="text-[#666666]">Счета / оплата:</span>
                    <span className="font-mono font-semibold text-[#111111]">
                      {preview?.counts.invoices}/{preview?.counts.transactions}
                    </span>
                  </div>
                </div>

                {preview && (preview.items.deals.length > 0 || preview.items.repairOrders.length > 0) && (
                  <div className="pt-1.5 border-t border-[#e5e5e5] space-y-1 text-[11px] text-[#666666]">
                    {preview.items.deals.slice(0, 3).map((d) => (
                      <div key={d.id} className="truncate">
                        Сделка: <span className="text-[#111111] font-medium">{d.title}</span>
                      </div>
                    ))}
                    {preview.items.repairOrders.slice(0, 3).map((r) => (
                      <div key={r.id} className="truncate">
                        Наряд {r.ticketNumber}:{" "}
                        <span className="text-[#111111] font-medium">{r.equipmentLabel}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {preview?.hasProtectedFinance && (
                <div className="flex items-start gap-2 rounded-[8px] border border-emerald-200 bg-emerald-50 p-3 text-[#14532d]">
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
                  <div className="leading-relaxed">
                    Обнаружены оплаченные счета ({preview.counts.paidInvoices}) или проведённые платежи (
                    {preview.counts.transactions}). При удалении они <strong>не будут удалены</strong> —
                    связанные сделки/наряды сохранятся и отвяжутся, либо вы можете перенести их на другой контакт.
                  </div>
                </div>
              )}

              {/* Выбор стратегии */}
              <div className="space-y-2">
                <label className="font-semibold text-[#111111] block">
                  Выберите действие со связанными сущностями
                </label>

                <button
                  type="button"
                  onClick={() => setStrategy("transfer")}
                  className={cn(
                    "w-full text-left rounded-[8px] border p-3 transition-colors cursor-pointer",
                    strategy === "transfer"
                      ? "border-[#4a38f5] bg-[#4a38f5]/5"
                      : "border-[#e5e5e5] bg-white hover:bg-[#fafafa]",
                  )}
                >
                  <div className="flex items-center gap-2 font-semibold text-[#111111]">
                    <ArrowRightLeft className="h-3.5 w-3.5 text-[#4a38f5]" />
                    Перенести связи на другой контакт
                  </div>
                  <p className="mt-1 text-[11px] text-[#666666]">
                    Все сделки, наряды, задачи, заметки, переписки и счета сохранятся и будут привязаны
                    к выбранному контакту перед удалением текущего.
                  </p>
                </button>

                {strategy === "transfer" && (
                  <div className="pl-2 space-y-1.5">
                    <label className="text-[11px] font-medium text-[#666666] block">
                      Целевой контакт для переноса
                    </label>
                    <CreatableCombobox
                      value={selectedTargetLabel}
                      options={targetCandidates.map(formatTargetOption)}
                      placeholder={
                        targetContactsQuery.isLoading
                          ? "Загрузка контактов..."
                          : "Выберите контакт для переноса связей..."
                      }
                      onChange={(label) => {
                        const matchedId = targetLabelToId.get(label) ?? "";
                        setTargetContactId(matchedId);
                      }}
                    />
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setStrategy("cascade")}
                  className={cn(
                    "w-full text-left rounded-[8px] border p-3 transition-colors cursor-pointer",
                    strategy === "cascade"
                      ? "border-rose-500 bg-rose-50/50"
                      : "border-[#e5e5e5] bg-white hover:bg-[#fafafa]",
                  )}
                >
                  <div className="flex items-center gap-2 font-semibold text-rose-700">
                    <Trash2 className="h-3.5 w-3.5" />
                    Удалить вместе со связями
                  </div>
                  <p className="mt-1 text-[11px] text-[#666666]">
                    Сделки без оплат (и их сообщения), неоплаченные наряды, задачи, заметки и история активностей
                    будут удалены/очищены. Оплаченные счета и транзакции останутся нетронутыми.
                  </p>
                </button>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[#e5e5e5] bg-[#fafafa]">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="h-8 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-medium text-[#111111] hover:bg-[#f0f0f0] transition-colors disabled:opacity-50"
          >
            Отмена
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={!canConfirm}
            className={cn(
              "h-8 rounded-[8px] px-4 text-xs font-medium text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5",
              strategy === "transfer" ? "bg-[#4a38f5] hover:bg-[#3d2ee0]" : "bg-rose-600 hover:bg-rose-500",
            )}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Выполняем…
              </>
            ) : strategy === "transfer" ? (
              "Перенести и удалить"
            ) : (
              "Удалить"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
