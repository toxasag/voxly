"use client";

import Link from "next/link";
import {
  History,
  Wrench,
  Calendar,
  Banknote,
  User,
  Phone,
  Building2,
  Package,
  MessageSquare,
  FileText,
  Loader2,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { Sheet, SheetHeader, SheetContent } from "@/components/ui/sheet";
import { TagPill, type TagColor } from "@/components/ui/tag";
import type {
  EquipmentGroupKind,
  EquipmentHistoryItemDTO,
  EquipmentUnitHistorySummaryDTO,
} from "@/lib/api/use-repairs";

interface EquipmentRepairHistorySheetProps {
  open: boolean;
  onClose: () => void;
  equipment: {
    type: string;
    brand: string;
    model: string;
    serial: string;
    packageContents?: string[];
  } | null;
  history: EquipmentHistoryItemDTO[];
  isLoading?: boolean;
  groupKind?: EquipmentGroupKind;
  summary?: EquipmentUnitHistorySummaryDTO;
  ownersCount?: number;
  previousOwners?: string[];
  onCreateRepair?: () => void;
}

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return dateStr;
  }
}

function formatCurrency(amount: number | null | undefined): string {
  if (amount == null) return "—";
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatTicketLabel(ticketNumber: string): string {
  const trimmed = (ticketNumber ?? "").trim();
  if (!trimmed) return "—";
  return trimmed.startsWith("№") ? trimmed : `№${trimmed}`;
}

function getStatusBadge(status: string): { label: string; color: TagColor } {
  switch (status.toLowerCase()) {
    case "intake":
    case "received":
      return { label: "Принят", color: "slate" };
    case "diagnostics":
      return { label: "Диагностика", color: "sky" };
    case "approval":
      return { label: "Согласование", color: "amber" };
    case "in_progress":
    case "in-progress":
      return { label: "В работе", color: "sky" };
    case "waiting_parts":
    case "parts_order":
      return { label: "Заказ запчастей", color: "amber" };
    case "ready":
    case "completed":
      return { label: "Готов", color: "emerald" };
    case "issued":
      return { label: "Выдан", color: "emerald" };
    case "delivered":
      return { label: "Выдан клиенту", color: "emerald" };
    case "rejected":
    case "cancelled":
      return { label: "Отменён", color: "rose" };
    default:
      return { label: status, color: "slate" };
  }
}

function getPaymentBadge(paymentStatus: string | undefined): { label: string; color: TagColor } | null {
  switch ((paymentStatus ?? "").toLowerCase()) {
    case "paid":
      return { label: "Оплачен", color: "emerald" };
    case "partial":
      return { label: "Частично оплачен", color: "amber" };
    case "invoiced":
      return { label: "Счёт выставлен", color: "sky" };
    default:
      return null;
  }
}

function formatShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return new Intl.DateTimeFormat("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(d);
  } catch {
    return dateStr;
  }
}

export function EquipmentRepairHistorySheet({
  open,
  onClose,
  equipment,
  history,
  isLoading = false,
  groupKind,
  summary,
  ownersCount,
  previousOwners,
  onCreateRepair,
}: EquipmentRepairHistorySheetProps) {
  if (!open) return null;

  return (
    <Sheet open={open} onClose={onClose} width="w-[640px]" resizable>
      <SheetHeader onClose={onClose}>
        <div className="flex items-center justify-between gap-3 w-full pr-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#4a38f5]/10 text-[#4a38f5]">
              <History className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#111111] truncate">
                История ремонтов оборудования
              </h2>
              <p className="text-xs text-[#666666] truncate">
                {equipment?.brand} {equipment?.model}{" "}
                <span className="font-mono tabular-nums">
                  (S/N: {equipment?.serial || "не указан"})
                </span>
              </p>
            </div>
          </div>

          {onCreateRepair && (
            <button
              type="button"
              onClick={onCreateRepair}
              className="inline-flex shrink-0 items-center gap-1.5 h-7 rounded-[8px] bg-[#4a38f5] px-2.5 text-xs font-medium text-white shadow-2xs transition-colors hover:bg-[#3d2ee0] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Принять в ремонт
            </button>
          )}
        </div>
      </SheetHeader>

      <SheetContent className="flex flex-col h-full bg-white text-[#111111] overflow-y-auto p-6 space-y-5">
        {/* Карточка оборудования */}
        {equipment && (
          <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#666666] uppercase tracking-wider">
                Паспорт устройства
              </span>
              {groupKind === "client_model" && (
                <TagPill color="slate">Группировка: Клиент + Модель (без S/N)</TagPill>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 pt-1 text-xs">
              <div>
                <span className="text-[#888888]">Тип:</span>{" "}
                <span className="font-medium text-[#111111]">{equipment.type || "—"}</span>
              </div>
              <div>
                <span className="text-[#888888]">Бренд:</span>{" "}
                <span className="font-medium text-[#111111]">{equipment.brand || "—"}</span>
              </div>
              <div>
                <span className="text-[#888888]">Модель:</span>{" "}
                <span className="font-medium text-[#111111]">{equipment.model || "—"}</span>
              </div>
              <div>
                <span className="text-[#888888]">Серийный номер:</span>{" "}
                <span className="font-mono tabular-nums font-semibold text-[#111111]">
                  {equipment.serial || "—"}
                </span>
              </div>
            </div>

            {equipment.packageContents && equipment.packageContents.length > 0 && (
              <div className="pt-1 text-[11px] text-[#666666]">
                <span className="text-[#888888]">Комплектация: </span>
                <span className="text-[#111111]">{equipment.packageContents.join(", ")}</span>
              </div>
            )}

            {ownersCount && ownersCount > 1 && previousOwners && previousOwners.length > 0 && (
              <div className="pt-1 text-[11px] text-[#666666]">
                <span className="text-[#888888]">Прежние владельцы ({ownersCount - 1}): </span>
                <span className="text-[#111111]">{previousOwners.join(", ")}</span>
              </div>
            )}

            {summary && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-[#e5e5e5]">
                <div className="rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                  <span className="block text-[10px] text-[#888888]">Визитов / повторов</span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-[#111111]">
                    {summary.visitsCount}
                    {summary.repeatWarrantyCount > 0 ? ` (${summary.repeatWarrantyCount} повт.)` : ""}
                  </span>
                </div>
                <div className="rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                  <span className="block text-[10px] text-[#888888]">LTV (Раб / Запч)</span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-[#111111]">
                    {formatCurrency(summary.ltvTotal)}
                  </span>
                  <span className="block font-mono text-[10px] tabular-nums text-[#666666]">
                    {formatCurrency(summary.worksTotal)} / {formatCurrency(summary.partsRetailTotal)}
                  </span>
                </div>
                <div className="rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                  <span className="block text-[10px] text-[#888888]">Оплачено / Долг</span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700">
                    {formatCurrency(summary.paidTotal)}
                  </span>
                  {summary.unpaidTotal > 0 ? (
                    <span className="block font-mono text-[10px] tabular-nums text-rose-600">
                      Долг: {formatCurrency(summary.unpaidTotal)}
                    </span>
                  ) : (
                    <span className="block text-[10px] text-[#888888]">Без долга</span>
                  )}
                </div>
                <div className="rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                  <span className="block text-[10px] text-[#888888]">Гарантия</span>
                  {summary.activeWarrantyUntil ? (
                    <span
                      className={`font-mono text-[11px] font-medium tabular-nums ${
                        summary.isUnderWarranty ? "text-emerald-700" : "text-[#666666]"
                      }`}
                    >
                      {summary.isUnderWarranty ? "до " : "истекла "}
                      {formatShortDate(summary.activeWarrantyUntil)}
                    </span>
                  ) : (
                    <span className="text-[11px] text-[#888888]">—</span>
                  )}
                </div>
                <div className="rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                  <span className="block text-[10px] text-[#888888]">Средний срок</span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-[#111111]">
                    {summary.avgRepairDays != null ? `${summary.avgRepairDays} дн.` : "—"}
                  </span>
                </div>
                {summary.margin !== undefined && (
                  <div className="rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                    <span className="block text-[10px] text-[#888888]">Маржа</span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-[#111111]">
                      {formatCurrency(summary.margin)} ({summary.marginPercent ?? 0}%)
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Список прошлых ремонтов */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#111111] uppercase tracking-wider">
              Прошлые обращения ({history.length})
            </h3>
          </div>

          {isLoading && history.length === 0 ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-5 w-5 animate-spin text-[#4a38f5]" />
            </div>
          ) : history.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-[#e5e5e5] p-6 text-center text-xs text-slate-400">
              Предыдущих обращений по данному серийному номеру не найдено.
            </div>
          ) : (
            <div className="space-y-3">
              {history.map((item) => {
                const badge = getStatusBadge(item.status);
                const paymentBadge = getPaymentBadge(item.paymentStatus);
                const works = item.works ?? [];
                const parts = item.parts ?? [];
                const notes = item.notes ?? [];
                const commentNotes = notes.filter((n) => n.kind !== "status");
                const statusNotes = notes.filter((n) => n.kind === "status");
                const hasAnyNoteContent = Boolean(
                  item.orderNotes?.trim() ||
                    item.diagnostics?.findings?.trim() ||
                    item.diagnostics?.recommended_action?.trim() ||
                    notes.length > 0,
                );

                return (
                  <div
                    key={item.id}
                    className="rounded-[8px] border border-[#e5e5e5] bg-white p-4 shadow-2xs hover:border-[#cccccc] transition-colors space-y-3"
                  >
                    {/* Шапка квитанции */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#f0f0f0]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/repairs/${item.id}`}
                          className="font-mono text-xs font-semibold text-[#4a38f5] hover:underline"
                        >
                          {formatTicketLabel(item.ticketNumber)}
                        </Link>
                        <TagPill color={badge.color}>{badge.label}</TagPill>
                        {paymentBadge && <TagPill color={paymentBadge.color}>{paymentBadge.label}</TagPill>}
                        {item.isWarrantyRepair && (
                          <TagPill color="amber">
                            <span className="inline-flex items-center gap-1">
                              <ShieldCheck className="h-3 w-3" />
                              Гарантийный
                            </span>
                          </TagPill>
                        )}
                        {item.isRepeatWithinWarranty && item.daysSincePreviousDelivery != null && (
                          <TagPill color={item.daysSincePreviousDelivery <= 14 ? "rose" : "amber"}>
                            Повтор через {item.daysSincePreviousDelivery} дн.
                          </TagPill>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 text-xs text-[#666666]">
                        <Calendar className="h-3.5 w-3.5 text-slate-400" />
                        <span className="font-mono tabular-nums">{formatDate(item.receivedAt)}</span>
                      </div>
                    </div>

                    {/* Клиент и сделка CRM */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-[6px] border border-[#f0f0f0] bg-[#fafafa] p-2.5 text-xs">
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[#111111]">
                          <User className="h-3.5 w-3.5 text-[#888888] shrink-0" />
                          <span className="font-medium">{item.customerName || "Клиент не указан"}</span>
                        </div>
                        {item.customerPhone && (
                          <div className="flex items-center gap-1.5 text-[#666666]">
                            <Phone className="h-3 w-3 text-[#888888] shrink-0" />
                            <span className="font-mono tabular-nums">{item.customerPhone}</span>
                          </div>
                        )}
                        {item.customerCompanyName && (
                          <div className="flex items-center gap-1.5 text-[#666666]">
                            <Building2 className="h-3 w-3 text-[#888888] shrink-0" />
                            <span>{item.customerCompanyName}</span>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[#666666]">
                          <FileText className="h-3.5 w-3.5 text-[#888888] shrink-0" />
                          <span>Сделка:</span>
                          {item.dealId && item.dealTitle ? (
                            <Link
                              href={`/crm/deals?record=${item.dealId}`}
                              className="font-medium text-[#4a38f5] hover:underline truncate"
                            >
                              {item.dealTitle}
                            </Link>
                          ) : (
                            <span className="text-[#888888]">—</span>
                          )}
                        </div>
                        {item.deliveredAt && (
                          <div className="text-[11px] text-[#666666]">
                            Выдан: <span className="text-[#111111]">{formatDate(item.deliveredAt)}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Неисправности */}
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-medium text-[#888888]">
                        Заявленные дефекты:
                      </span>
                      {item.malfunctions && item.malfunctions.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {item.malfunctions.map((m) => (
                            <span
                              key={m}
                              className="rounded-[4px] bg-slate-100 border border-slate-200/80 px-1.5 py-0.5 text-[11px] text-slate-700 font-medium"
                            >
                              {m}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      {item.defectDescription && (
                        <p className="text-xs text-[#333333] bg-[#fafafa] p-2 rounded-[4px] border border-[#f0f0f0]">
                          {item.defectDescription}
                        </p>
                      )}
                    </div>

                    {/* Выполненные работы */}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#888888]">
                        <Wrench className="h-3 w-3" />
                        <span>Выполненные работы ({works.length})</span>
                      </div>
                      {works.length > 0 ? (
                        <div className="space-y-1">
                          {works.map((w) => (
                            <div
                              key={w.id}
                              className="flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-[4px] bg-[#fafafa] border border-[#f0f0f0]"
                            >
                              <div className="min-w-0">
                                <span className="text-[#111111] font-medium">{w.description}</span>
                                {w.masterName && (
                                  <span className="text-[11px] text-[#888888] ml-1.5">
                                    ({w.masterName})
                                  </span>
                                )}
                              </div>
                              <span className="font-mono tabular-nums text-[#111111] shrink-0">
                                {w.quantity && w.quantity > 1 && w.unitPrice != null
                                  ? `${w.quantity} × ${formatCurrency(w.unitPrice)} = ${formatCurrency(w.cost)}`
                                  : formatCurrency(w.cost)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-[#888888]">Работы не указаны</p>
                      )}
                    </div>

                    {/* Использованные товары и запчасти */}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#888888]">
                        <Package className="h-3 w-3" />
                        <span>Товары и запчасти ({parts.length})</span>
                      </div>
                      {parts.length > 0 ? (
                        <div className="space-y-1">
                          {parts.map((p) => (
                            <div
                              key={p.id}
                              className="flex items-center justify-between gap-2 text-xs py-1.5 px-2.5 rounded-[4px] bg-[#fafafa] border border-[#f0f0f0]"
                            >
                              <div className="min-w-0">
                                <span className="text-[#111111] font-medium">{p.name}</span>
                                {p.article && p.article !== "Б/А" && (
                                  <span className="font-mono text-[11px] text-[#888888] ml-1.5">
                                    [{p.article}]
                                  </span>
                                )}
                              </div>
                              <span className="font-mono tabular-nums text-[#111111] shrink-0">
                                {p.quantity} × {formatCurrency(p.retailPrice)} = {formatCurrency(p.total)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-[#888888]">Запчасти не использовались</p>
                      )}
                    </div>

                    {/* Комментарии, заметки и история статусов */}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#888888]">
                        <MessageSquare className="h-3 w-3" />
                        <span>Комментарии и заметки</span>
                      </div>
                      {!hasAnyNoteContent ? (
                        <p className="text-[11px] text-[#888888]">Комментариев нет</p>
                      ) : (
                        <div className="space-y-1.5">
                          {item.orderNotes?.trim() && (
                            <div className="rounded-[4px] border border-[#f0f0f0] bg-[#fafafa] px-2.5 py-1.5 text-xs text-[#333333]">
                              <span className="text-[#888888]">Примечание: </span>
                              {item.orderNotes}
                            </div>
                          )}

                          {item.diagnostics?.findings?.trim() && (
                            <div className="rounded-[4px] border border-[#f0f0f0] bg-[#fafafa] px-2.5 py-1.5 text-xs text-[#333333] space-y-0.5">
                              <div>
                                <span className="text-[#888888]">Диагностика: </span>
                                {item.diagnostics.findings}
                              </div>
                              {item.diagnostics.recommended_action?.trim() && (
                                <div>
                                  <span className="text-[#888888]">Рекомендация: </span>
                                  {item.diagnostics.recommended_action}
                                </div>
                              )}
                            </div>
                          )}

                          {commentNotes.map((n) => (
                            <div
                              key={n.id}
                              className="rounded-[4px] border border-[#4a38f5]/15 bg-[#4a38f5]/[0.03] px-2.5 py-1.5 text-xs text-[#111111] space-y-0.5"
                            >
                              <div className="flex items-center justify-between text-[11px] text-[#666666]">
                                <span className="font-medium text-[#111111]">{n.authorName || "Сотрудник"}</span>
                                <span>{formatDate(n.createdAt)}</span>
                              </div>
                              <p className="text-[#222222]">{n.content}</p>
                            </div>
                          ))}

                          {statusNotes.length > 0 && (
                            <div className="rounded-[4px] border border-[#f0f0f0] bg-[#fafafa] px-2.5 py-1.5 space-y-1">
                              {statusNotes.map((n) => (
                                <div
                                  key={n.id}
                                  className="flex items-center justify-between gap-2 text-[11px] text-[#666666]"
                                >
                                  <span className="truncate">
                                    {n.content}
                                    {n.authorName ? ` — ${n.authorName}` : ""}
                                  </span>
                                  <span className="shrink-0 text-[#888888]">{formatDate(n.createdAt)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Мастер и стоимость */}
                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#f0f0f0] text-xs">
                      <div className="flex items-center gap-1.5 text-[#666666]">
                        <User className="h-3.5 w-3.5 text-slate-400" />
                        <span>
                          Мастер: <strong className="text-[#111111] font-medium">{item.masterName || "—"}</strong>
                        </span>
                      </div>

                      <div className="flex items-center justify-end gap-1.5 text-[#666666]">
                        <Banknote className="h-3.5 w-3.5 text-slate-400" />
                        <div className="text-right">
                          <div>
                            <span>Стоимость: </span>
                            <strong className="font-mono tabular-nums text-[#111111]">
                              {item.effectiveTotal != null
                                ? formatCurrency(item.effectiveTotal)
                                : item.finalCost != null
                                  ? formatCurrency(item.finalCost)
                                  : formatCurrency(item.estimatedCost)}
                            </strong>
                          </div>
                          {(item.worksTotal != null || item.partsRetailTotal != null) && (
                            <div className="font-mono text-[10px] tabular-nums text-[#888888]">
                              Раб: {formatCurrency(item.worksTotal ?? 0)} · Запч:{" "}
                              {formatCurrency(item.partsRetailTotal ?? 0)}
                              {item.unpaidAmount && item.unpaidAmount > 0 ? (
                                <span className="text-rose-600 ml-1">
                                  · Долг: {formatCurrency(item.unpaidAmount)}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
