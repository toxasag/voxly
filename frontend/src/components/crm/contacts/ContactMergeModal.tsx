"use client";

import { useState, useMemo, useCallback, useEffect } from "react";
import {
  GitMerge,
  ArrowLeftRight,
  Search,
  User,
  Loader2,
  AlertCircle,
  Building2,
  Phone,
  Mail,
  CheckCircle2,
  Wrench,
  Briefcase,
  CheckSquare,
  FileText,
  MessageSquare,
  Receipt,
} from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetHeader, SheetContent } from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EntityChip } from "@/components/crm/shared/EntityChip";
import {
  contactFullName,
  useContactRelationsPreview,
  useContacts,
  useMergeContacts,
  type ContactDTO,
  type ContactPreviewCardDTO,
  type MergeContactsResult,
} from "@/lib/api/use-contacts";
import { formatPhone } from "@/lib/utils/phone";
import { cn } from "@/lib/utils";
import { useOverlay } from "@/lib/utils/use-scroll-lock";

// ---------------------------------------------------------------------------
// Модальное окно слияния контактов (Twenty CRM Merge Pattern).
//
// Поддерживает объединение 2+ контактов (из таблицы или карточки):
// - до подтверждения загружает preflight-сводку всех связанных сущностей
//   (сделки, наряды repair_orders, задачи, заметки, чаты/сообщения, счета/платежи)
//   и конфликтующие поля;
// - позволяет выбрать целевой (основной) контакт через Select или кнопкой «Поменять местами»;
// - переносит все связи и дополняет поля в одной транзакции.
// ---------------------------------------------------------------------------

interface ContactMergeModalProps {
  open: boolean;
  onClose: () => void;
  primaryContact: ContactDTO;
  secondaryContact?: ContactDTO | null;
  selectedContacts?: ContactDTO[];
  selectedContactIds?: string[];
  onMerged?: (result: MergeContactsResult) => void;
}

function toPreviewCard(c: ContactDTO): ContactPreviewCardDTO {
  return {
    id: c.id,
    fullName: contactFullName(c) || "Без имени",
    firstName: c.firstName,
    lastName: c.lastName,
    middleName: c.middleName,
    phone: c.phone,
    phones: c.phones,
    email: c.email,
    companyId: c.companyId,
    companyName: c.companyName,
    socials: c.socials,
    channel: c.channel,
    jobTitle: c.jobTitle,
    city: c.city ?? "",
    address: c.address ?? "",
  };
}

function formatContactOptionLabel(c: ContactPreviewCardDTO): string {
  const name = c.fullName || "Без имени";
  const phonePart = c.phone ? formatPhone(c.phone) : "без телефона";
  const companyPart = c.companyName ? ` · ${c.companyName}` : "";
  return `${name} (${phonePart}${companyPart})`;
}

export function ContactMergeModal({
  open,
  onClose,
  primaryContact,
  secondaryContact = null,
  selectedContacts,
  selectedContactIds,
  onMerged,
}: ContactMergeModalProps) {
  const initialParticipants = useMemo<ContactDTO[]>(() => {
    if (selectedContacts && selectedContacts.length >= 2) {
      return selectedContacts;
    }
    const list: ContactDTO[] = [primaryContact];
    if (secondaryContact && secondaryContact.id !== primaryContact.id) {
      list.push(secondaryContact);
    }
    return list;
  }, [primaryContact, secondaryContact, selectedContacts]);

  const [participants, setParticipants] = useState<ContactDTO[]>(initialParticipants);
  const [primaryId, setPrimaryId] = useState<string>(initialParticipants[0]?.id ?? primaryContact.id);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    setParticipants(initialParticipants);
    setPrimaryId(initialParticipants[0]?.id ?? primaryContact.id);
    setSearchQuery("");
  }, [open, initialParticipants, primaryContact.id]);

  useOverlay(open, { onEscape: onClose });

  const mergeMutation = useMergeContacts();

  const previewIds = useMemo(() => {
    if (selectedContactIds && selectedContactIds.length >= 2) {
      return selectedContactIds;
    }
    return participants.map((p) => p.id);
  }, [selectedContactIds, participants]);

  const previewQuery = useContactRelationsPreview(
    previewIds.length >= 2 ? { ids: previewIds } : null,
    open && previewIds.length >= 2,
  );

  // Поиск кандидатов при открытии с одним контактом из ContactCard
  const contactsQuery = useContacts({
    search: searchQuery.trim().length > 0 ? searchQuery.trim() : undefined,
    limit: 10,
  });

  const participantCards = useMemo<ContactPreviewCardDTO[]>(() => {
    const map = new Map<string, ContactPreviewCardDTO>();
    for (const p of participants) {
      map.set(p.id, toPreviewCard(p));
    }
    for (const pc of previewQuery.data?.contacts ?? []) {
      map.set(pc.id, pc);
    }
    return previewIds
      .map((id) => map.get(id))
      .filter((item): item is ContactPreviewCardDTO => item !== undefined);
  }, [participants, previewQuery.data?.contacts, previewIds]);

  const primaryCard = useMemo(
    () => participantCards.find((c) => c.id === primaryId) ?? toPreviewCard(primaryContact),
    [participantCards, primaryId, primaryContact],
  );

  const loserCards = useMemo(
    () => participantCards.filter((c) => c.id !== primaryCard.id),
    [participantCards, primaryCard.id],
  );

  const candidates = useMemo(() => {
    const list = contactsQuery.data?.items ?? [];
    const existingSet = new Set(participantCards.map((c) => c.id));
    return list.filter((item) => !existingSet.has(item.id));
  }, [contactsQuery.data?.items, participantCards]);

  const handleSwap = useCallback(() => {
    if (loserCards.length !== 1 || !loserCards[0]) return;
    setPrimaryId(loserCards[0].id);
  }, [loserCards]);

  const handleSelectSecondaryCandidate = useCallback((contact: ContactDTO) => {
    setParticipants((prev) => {
      if (prev.some((p) => p.id === contact.id)) return prev;
      return [...prev, contact];
    });
  }, []);

  const handleClearSecondary = useCallback((contactId: string) => {
    setParticipants((prev) => prev.filter((p) => p.id !== contactId));
  }, []);

  const handleExecuteMerge = useCallback(async () => {
    if (loserCards.length === 0) return;

    try {
      const result = await mergeMutation.mutateAsync({
        primary_id: primaryCard.id,
        loser_ids: loserCards.map((c) => c.id),
      });

      toast.success(
        `Объединено контактов: ${result.mergedContactIds.length + 1}. Сделок: ${result.dealsRetargeted}, нарядов: ${result.repairsRetargeted ?? 0}, задач: ${result.tasksRetargeted}, номеров: ${result.phonesAdded}`,
      );
      onMerged?.(result);
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Не удалось объединить контакты",
      );
    }
  }, [primaryCard.id, loserCards, mergeMutation, onMerged, onClose]);

  if (!open) return null;

  const preview = previewQuery.data;
  const counts = preview?.counts;
  const perContactCounts = preview?.perContactCounts ?? {};
  const isMultiMerge = participantCards.length > 2;
  const firstLoser = loserCards[0] ?? null;

  return (
    <Sheet open={open} onClose={onClose} width="w-[660px]" resizable>
      <SheetHeader onClose={onClose}>
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#4a38f5]/10 text-[#4a38f5]">
            <GitMerge className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#111111]">
              {isMultiMerge ? `Слияние контактов (${participantCards.length})` : "Слияние контактов"}
            </h2>
            <p className="text-xs text-[#666666]">
              Объединение связей, нарядов, сделок и контактов в одну основную карточку
            </p>
          </div>
        </div>
      </SheetHeader>

      <SheetContent className="flex flex-col h-full bg-white text-[#111111]">
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Пояснение */}
          <div className="flex items-start gap-2.5 rounded-[8px] border border-[#fef08a] bg-[#fefce8] p-3 text-xs text-[#854d0e]">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#ca8a04]" />
            <div className="leading-relaxed">
              Все сделки, наряды, задачи, заметки, активности, дополнительные номера телефонов и профили
              мессенджеров будут перенесены в <strong>Основной контакт</strong>. Дубликаты будут архивированы.
            </div>
          </div>

          {/* Выбор целевого контакта */}
          {participantCards.length >= 2 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[#111111]">
                  Целевой (основной) контакт — в него перенесутся все связи
                </label>
                {loserCards.length === 1 && (
                  <button
                    type="button"
                    onClick={handleSwap}
                    className="flex items-center gap-1 rounded-[6px] border border-[#e5e5e5] bg-white px-2 py-1 text-[11px] font-medium text-[#111111] transition-colors hover:bg-[#fafafa]"
                  >
                    <ArrowLeftRight className="h-3 w-3 text-[#666666]" />
                    Поменять местами
                  </button>
                )}
              </div>
              <Select value={primaryCard.id} onValueChange={setPrimaryId}>
                <SelectTrigger aria-label="Целевой контакт">
                  <SelectValue placeholder="Выберите основной контакт..." />
                </SelectTrigger>
                <SelectContent>
                  {participantCards.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {formatContactOptionLabel(c)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Карточки сопоставления */}
          <div className="space-y-2.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#666666] block">
              Сопоставление записей
            </span>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Основной контакт */}
              <div className="rounded-[8px] border-2 border-[#4a38f5] bg-white p-3 shadow-2xs relative">
                <div className="absolute top-2 right-2 flex items-center gap-1 rounded-[4px] bg-[#4a38f5]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#4a38f5]">
                  <CheckCircle2 className="h-3 w-3" />
                  Основной
                </div>
                <div className="flex items-center gap-2 mb-2 pr-16">
                  <EntityChip name={primaryCard.fullName} size="sm" />
                  <span className="font-semibold text-xs text-[#111111] truncate">
                    {primaryCard.fullName}
                  </span>
                </div>
                <div className="space-y-1.5 text-xs text-[#666666] pt-1 border-t border-[#f0f0f0]">
                  <div className="flex items-center gap-1.5 truncate">
                    <Phone className="h-3 w-3 shrink-0 text-[#888888]" />
                    <span>{primaryCard.phone ? formatPhone(primaryCard.phone) : "Нет телефона"}</span>
                  </div>
                  {primaryCard.email && (
                    <div className="flex items-center gap-1.5 truncate">
                      <Mail className="h-3 w-3 shrink-0 text-[#888888]" />
                      <span className="truncate">{primaryCard.email}</span>
                    </div>
                  )}
                  {primaryCard.companyName && (
                    <div className="flex items-center gap-1.5 truncate">
                      <Building2 className="h-3 w-3 shrink-0 text-[#888888]" />
                      <span className="truncate">{primaryCard.companyName}</span>
                    </div>
                  )}
                  <div className="text-[11px] text-[#888888] pt-1">
                    {(() => {
                      const pc = perContactCounts[primaryCard.id];
                      if (!pc) {
                        const dto = participants.find((p) => p.id === primaryCard.id);
                        return `Сделок: ${dto?.dealsCount ?? 0} · Задач: ${dto?.tasksCount ?? 0}`;
                      }
                      return `Сделок: ${pc.deals} · Нарядов: ${pc.repairOrders} · Задач: ${pc.tasks}`;
                    })()}
                  </div>
                </div>
              </div>

              {/* Дубликат (или список дубликатов при >=3) */}
              {loserCards.length === 0 ? (
                <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3 flex flex-col items-center justify-center py-6 text-center">
                  <User className="h-6 w-6 text-[#888888] mb-1.5" />
                  <span className="text-xs font-medium text-[#111111]">Выберите дубликат</span>
                  <span className="text-[11px] text-[#888888] mt-0.5">
                    найдите контакт ниже в списке
                  </span>
                </div>
              ) : loserCards.length === 1 && firstLoser ? (
                <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3 relative">
                  <div className="flex items-center justify-between mb-2">
                    <span className="rounded-[4px] bg-rose-50 border border-rose-200 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                      Дубликат (удаляется)
                    </span>
                    {!selectedContacts && !selectedContactIds && (
                      <button
                        type="button"
                        onClick={() => handleClearSecondary(firstLoser.id)}
                        className="text-[11px] text-[#888888] hover:text-[#111111]"
                      >
                        Сменить
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 mb-2">
                    <EntityChip name={firstLoser.fullName} size="sm" />
                    <span className="font-semibold text-xs text-[#111111] truncate">
                      {firstLoser.fullName}
                    </span>
                  </div>
                  <div className="space-y-1.5 text-xs text-[#666666] pt-1 border-t border-[#e5e5e5]">
                    <div className="flex items-center gap-1.5 truncate">
                      <Phone className="h-3 w-3 shrink-0 text-[#888888]" />
                      <span>{firstLoser.phone ? formatPhone(firstLoser.phone) : "Нет телефона"}</span>
                    </div>
                    {firstLoser.email && (
                      <div className="flex items-center gap-1.5 truncate">
                        <Mail className="h-3 w-3 shrink-0 text-[#888888]" />
                        <span className="truncate">{firstLoser.email}</span>
                      </div>
                    )}
                    {firstLoser.companyName && (
                      <div className="flex items-center gap-1.5 truncate">
                        <Building2 className="h-3 w-3 shrink-0 text-[#888888]" />
                        <span className="truncate">{firstLoser.companyName}</span>
                      </div>
                    )}
                    <div className="text-[11px] text-[#888888] pt-1">
                      {(() => {
                        const pc = perContactCounts[firstLoser.id];
                        if (!pc) {
                          const dto = participants.find((p) => p.id === firstLoser.id);
                          return `Сделок: ${dto?.dealsCount ?? 0} · Задач: ${dto?.tasksCount ?? 0}`;
                        }
                        return `Сделок: ${pc.deals} · Нарядов: ${pc.repairOrders} · Задач: ${pc.tasks}`;
                      })()}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3 space-y-2 max-h-[190px] overflow-y-auto">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-700">
                    Дубликаты к объединению ({loserCards.length})
                  </div>
                  {loserCards.map((loser) => {
                    const pc = perContactCounts[loser.id];
                    return (
                      <div
                        key={loser.id}
                        className="rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[#111111] truncate">
                            {loser.fullName}
                          </span>
                          <span className="text-[11px] font-mono text-[#666666] shrink-0">
                            {loser.phone ? formatPhone(loser.phone) : "—"}
                          </span>
                        </div>
                        {pc && (
                          <div className="text-[10px] text-[#888888] mt-0.5">
                            Сделок: {pc.deals} · Нарядов: {pc.repairOrders} · Задач: {pc.tasks}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Preflight-сводка связей и конфликтов */}
          {loserCards.length > 0 && (
            <div className="space-y-3">
              {previewQuery.isLoading ? (
                <div className="flex items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3 py-2.5 text-xs text-[#666666]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Проверка связанных сущностей и конфликтов…
                </div>
              ) : counts ? (
                <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3 space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#666666]">
                    Сводка переносимых связей
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                      <Briefcase className="h-3.5 w-3.5 text-[#4a38f5]" />
                      <span className="text-[#666666]">Сделки:</span>
                      <span className="font-mono font-semibold text-[#111111]">{counts.deals}</span>
                    </div>
                    <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                      <Wrench className="h-3.5 w-3.5 text-[#4a38f5]" />
                      <span className="text-[#666666]">Наряды:</span>
                      <span className="font-mono font-semibold text-[#111111]">{counts.repairOrders}</span>
                    </div>
                    <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                      <CheckSquare className="h-3.5 w-3.5 text-[#4a38f5]" />
                      <span className="text-[#666666]">Задачи:</span>
                      <span className="font-mono font-semibold text-[#111111]">{counts.tasks}</span>
                    </div>
                    <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                      <FileText className="h-3.5 w-3.5 text-[#666666]" />
                      <span className="text-[#666666]">Заметки:</span>
                      <span className="font-mono font-semibold text-[#111111]">{counts.notes}</span>
                    </div>
                    <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                      <MessageSquare className="h-3.5 w-3.5 text-[#666666]" />
                      <span className="text-[#666666]">Сообщения:</span>
                      <span className="font-mono font-semibold text-[#111111]">{counts.messages}</span>
                    </div>
                    <div className="flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1.5">
                      <Receipt className="h-3.5 w-3.5 text-[#666666]" />
                      <span className="text-[#666666]">Счета / оплата:</span>
                      <span className="font-mono font-semibold text-[#111111]">
                        {counts.invoices}/{counts.transactions}
                      </span>
                    </div>
                  </div>

                  {preview?.conflicts && (
                    <div className="pt-2 border-t border-[#e5e5e5] space-y-1 text-xs">
                      <div className="font-medium text-[#111111]">
                        {preview.conflicts.hasFieldConflicts
                          ? "Различающиеся поля (сохранятся значения Основного контакта, недостающие дополнятся):"
                          : "Поля контактов готовы к объединению без конфликтов:"}
                      </div>
                      {preview.conflicts.names.length > 1 && (
                        <div className="text-[#666666]">
                          <span className="text-[#888888]">ФИО:</span>{" "}
                          {preview.conflicts.names.join(" · ")}{" "}
                          <span className="text-[#4a38f5] font-medium">→ останется {primaryCard.fullName}</span>
                        </div>
                      )}
                      {preview.conflicts.phones.length > 0 && (
                        <div className="text-[#666666]">
                          <span className="text-[#888888]">Все номера сохранятся:</span>{" "}
                          {preview.conflicts.phones.map((p) => formatPhone(p)).join(", ")}
                        </div>
                      )}
                      {preview.conflicts.emails.length > 1 && (
                        <div className="text-[#666666]">
                          <span className="text-[#888888]">E-mail:</span>{" "}
                          {preview.conflicts.emails.join(" · ")}
                        </div>
                      )}
                      {preview.conflicts.companies.length > 1 && (
                        <div className="text-[#666666]">
                          <span className="text-[#888888]">Компании:</span>{" "}
                          {preview.conflicts.companies.map((c) => c.name).join(" · ")}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}

          {/* Поиск дубликата (когда модалка открыта для 1 контакта) */}
          {loserCards.length === 0 && !selectedContacts && !selectedContactIds && (
            <div className="space-y-2">
              <label className="text-xs font-semibold text-[#111111] block">
                Поиск дубликата для объединения
              </label>
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#888888]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Поиск по имени, телефону или email…"
                  className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white pl-8 pr-3 text-xs text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                />
              </div>

              <div className="rounded-[8px] border border-[#e5e5e5] bg-white divide-y divide-[#f0f0f0] max-h-[220px] overflow-y-auto">
                {contactsQuery.isLoading ? (
                  <div className="flex items-center justify-center p-4 text-xs text-[#888888]">
                    <Loader2 className="h-4 w-4 animate-spin mr-2" /> Загрузка контактов…
                  </div>
                ) : candidates.length === 0 ? (
                  <div className="p-4 text-center text-xs text-[#888888]">
                    Контакты не найдены
                  </div>
                ) : (
                  candidates.map((contact) => (
                    <button
                      key={contact.id}
                      type="button"
                      onClick={() => handleSelectSecondaryCandidate(contact)}
                      className="w-full flex items-center justify-between p-2.5 text-left hover:bg-[#fafafa] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <EntityChip name={contactFullName(contact)} size="sm" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#111111] truncate">
                            {contactFullName(contact)}
                          </div>
                          <div className="text-[11px] text-[#666666] truncate">
                            {contact.phone ? formatPhone(contact.phone) : "Нет телефона"}
                            {contact.companyName ? ` · ${contact.companyName}` : ""}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs text-[#4a38f5] font-medium shrink-0 ml-2">
                        Выбрать
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Подвал с кнопками действия */}
        <div className="flex items-center justify-end gap-2 border-t border-[#e5e5e5] px-6 py-3 bg-[#fafafa]">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 text-xs font-medium text-[#111111] transition-colors hover:bg-[#f0f0f0]"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={loserCards.length === 0 || mergeMutation.isPending}
            onClick={handleExecuteMerge}
            className={cn(
              "flex h-8 items-center gap-1.5 rounded-[8px] bg-[#4a38f5] px-4 text-xs font-medium text-white shadow-xs transition-colors hover:bg-[#3d2ee0] disabled:opacity-50 disabled:pointer-events-none",
            )}
          >
            {mergeMutation.isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Объединение…
              </>
            ) : (
              <>
                <GitMerge className="h-3.5 w-3.5" />
                Объединить контакты
              </>
            )}
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
