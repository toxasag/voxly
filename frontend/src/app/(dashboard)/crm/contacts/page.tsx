"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Briefcase,
  Building2,
  Calendar,
  Clock,
  ChevronDown,
  Download,
  GitMerge,
  Handshake,
  Linkedin,
  Mail,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  Truck,
  Upload,
  User,
  UserCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { ContactModal } from "@/components/crm/contacts/ContactModal";
import { ContactImportDialog } from "@/components/crm/contacts/ContactImportDialog";
import { DrawerCreateContact } from "@/components/crm/deals/DrawerCreateContact";
import { Sheet } from "@/components/ui/sheet";
import { ContactCard } from "@/components/crm/contacts/ContactCard";
import { ContactMergeModal } from "@/components/crm/contacts/ContactMergeModal";
import { ContactDeleteDialog } from "@/components/crm/contacts/ContactDeleteDialog";
import { DropdownMenu, MenuItem } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/shared/EmptyState";
import { SkeletonTable } from "@/components/shared/Skeleton";
import { Guard } from "@/components/shared/Guard";
import { type RecordColumn } from "@/components/crm/shared/RecordTable";
import { SyncedRecordTable } from "@/components/crm/shared/SyncedRecordTable";
import { RecordCellShell, RecordCellEditor } from "@/components/crm/shared/RecordCell";
import {
  CompanyBadgeCell,
  ContactAvatarCell,
  CreatorCell,
  PillBadge,
  formatDateTwenty,
} from "@/components/crm/shared/twenty-table-helpers";
import { TagPill } from "@/components/ui/tag";
import { CompanyCard } from "@/components/crm/companies/CompanyCard";
import { TableBulkBar } from "@/components/crm/shared/TableBulkBar";
import {
  WarehousePagination,
  type WarehouseLimit,
} from "@/components/warehouse/WarehousePagination";
import { useTableSelection } from "@/lib/hooks/use-table-selection";
import { useCompany, useCompanyStats } from "@/lib/api/use-companies";
import { formatPhone } from "@/lib/utils/phone";
import { formatDateTime, timeAgo } from "@/lib/utils";
import { useRecordParam } from "@/lib/utils/use-record-param";
import {
  DEFAULT_PAGE_SIZE,
  contactFullName,
  toContactFormValues,
  useContacts,
  useCreateContact,
  useUpdateContact,
  useExportContacts,
  type ContactDTO,
} from "@/lib/api/use-contacts";
import type { ContactChannel, CreateContactPayload } from "@/schemas/contact.schema";
import { cn } from "@/lib/utils";

const CHANNEL_TAG_COLORS: Record<ContactChannel, "sky" | "emerald" | "violet" | "amber" | "cyan"> = {
  telegram: "sky", whatsapp: "emerald", max: "violet", rumax: "violet", phone: "amber", email: "cyan", web_form: "sky",
};

const CHANNEL_FILTERS = [
  { value: "all", label: "Все" },
  { value: "max", label: "MAX" },
  { value: "telegram", label: "Telegram" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "rumax", label: "RuMAX" },
  { value: "phone", label: "Телефон" },
  { value: "email", label: "E-mail" },
  { value: "web_form", label: "Форма сайта" },
] as const;

const CONTACT_TYPE_FILTERS = [
  { value: "all", label: "Все" },
  { value: "customer", label: "Клиенты" },
  { value: "vendor", label: "Поставщики" },
] as const;

const PAGE_SIZE = DEFAULT_PAGE_SIZE;
const SEARCH_DEBOUNCE_MS = 300;

/** Russian plural form for the contacts counter in the page subtitle. */
function contactsPlural(count: number): string {
  const mod100 = count % 100;
  if (mod100 >= 11 && mod100 <= 14) return "контактов";

  switch (count % 10) {
    case 1:
      return "контакт";
    case 2:
    case 3:
    case 4:
      return "контакта";
    default:
      return "контактов";
  }
}

function ContactsPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const sortParam = searchParams.get("sort");
  const orderParam = searchParams.get("order");
  const sortColumn = sortParam || null;
  const sortAsc = orderParam === "asc";

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [channelFilter, setChannelFilter] = useState<ContactChannel | "all">("all");
  const [contactTypeFilter, setContactTypeFilter] = useState<"all" | "customer" | "vendor">("all");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<WarehouseLimit>(25);

  const handleSortChange = useCallback(
    (columnId: string | null, asc: boolean) => {
      const next = new URLSearchParams(searchParams.toString());
      if (columnId) {
        next.set("sort", columnId);
        next.set("order", asc ? "asc" : "desc");
      } else {
        next.delete("sort");
        next.delete("order");
      }
      setPage(1);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ContactDTO | null>(null);

  const exportMutation = useExportContacts();

  const handleExport = useCallback(
    async (format: "csv" | "xlsx") => {
      try {
        toast.info(`Экспорт контактов в ${format.toUpperCase()} запущен...`);
        await exportMutation.mutateAsync({
          format,
          search: search || undefined,
          channel: channelFilter !== "all" ? channelFilter : undefined,
          contact_type: contactTypeFilter !== "all" ? contactTypeFilter : undefined,
        });
        toast.success(`Файл контактов (${format.toUpperCase()}) успешно скачан`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Не удалось экспортировать контакты");
      }
    },
    [exportMutation, search, channelFilter, contactTypeFilter],
  );
  /**
   * Открытая карточка хранится идентификатором, а не объектом.
   *
   * Прежде здесь лежал снимок ContactDTO. Правка поля на карточке уходила на
   * сервер и сохранялась, но снимок в состоянии не обновлялся, и значение на
   * экране оставалось старым до закрытия и повторного открытия карточки.
   * Проверено в браузере: PATCH уходил с верным телом, БД содержала новое
   * значение, карточка показывала прежнее. По идентификатору запись берётся из
   * того же кэша, что и таблица, поэтому обновляется вместе с ней.
   *
   * Сам идентификатор живёт в адресе (`?record=`), а не только в состоянии: поиск
   * в палитре обязан открывать саму запись, а у карточки контакта своего маршрута
   * нет. Побочно это даёт работающую кнопку «назад» на телефоне и ссылку на
   * карточку, которую можно отправить коллеге.
   */
  const { recordId: detailId, openRecord: setDetailId, closeRecord: closeDetail } =
    useRecordParam();
  /**
   * Карточка компании, открытая по клику на название компании.
   *
   * Отдельным запросом, а не из кэша списка компаний: у контакта может стоять
   * компания, которой нет на текущей странице списка.
   */
  const {
    recordId: companyDetailId,
    openRecord: setCompanyDetailId,
    closeRecord: closeCompanyDetail,
  } = useRecordParam("company");
  const [deleteTarget, setDeleteTarget] = useState<ContactDTO | null>(null);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [bulkMergeOpen, setBulkMergeOpen] = useState(false);
  const [knownContacts, setKnownContacts] = useState<Map<string, ContactDTO>>(() => new Map());
  const [editing, setEditing] = useState<{ rowId: string; columnId: string } | null>(null);

  // Debounced so typing does not fire a request per keystroke.
  useEffect(() => {
    const handle = setTimeout(() => {
      const nextSearch = searchInput.trim();
      setSearch((prev) => {
        if (prev !== nextSearch) {
          setPage(1);
        }
        return nextSearch;
      });
    }, SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(handle);
  }, [searchInput]);

  const query = useContacts({
    search: search.length > 0 ? search : undefined,
    channel: channelFilter === "all" ? undefined : channelFilter,
    contactType: contactTypeFilter === "all" ? undefined : contactTypeFilter,
    limit,
    offset: (page - 1) * limit,
    sort: sortColumn ?? undefined,
    order: sortColumn ? (sortAsc ? "asc" : "desc") : undefined,
  });

  const createContact = useCreateContact();
  const updateContact = useUpdateContact();
  const companyDetail = useCompany(companyDetailId);
  const companyStats = useCompanyStats(companyDetailId);

  const contacts = query.data?.items ?? [];

  // Кэшируем просмотренные карточки со всех страниц для корректного слияния 2+ контактов
  useEffect(() => {
    if (contacts.length === 0) return;
    setKnownContacts((prev) => {
      const next = new Map(prev);
      for (const c of contacts) {
        next.set(c.id, c);
      }
      return next;
    });
  }, [contacts]);
  /** Запись для карточки берётся из текущего списка: обновляется вместе с ним. */
  const detailTarget = detailId === null
    ? null
    : contacts.find((contact) => contact.id === detailId) ?? null;
  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const hasFilters = search.length > 0 || channelFilter !== "all" || contactTypeFilter !== "all";

  const pageContactIds = useMemo(() => contacts.map((c) => c.id), [contacts]);
  const contactsFiltersPayload = useMemo(
    () => ({
      search: search.length > 0 ? search : undefined,
      channel: channelFilter !== "all" ? channelFilter : undefined,
      contact_type: contactTypeFilter !== "all" ? contactTypeFilter : undefined,
    }),
    [search, channelFilter, contactTypeFilter],
  );
  const selection = useTableSelection({
    filterKey: JSON.stringify(contactsFiltersPayload),
    totalCount: total,
  });

  // Deleting the last row of the last page would otherwise leave the user on an
  // empty page with no way back.
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const handleCreate = useCallback(
    async (payload: CreateContactPayload) => {
      const created = await createContact.mutateAsync(payload);
      toast.success(`Контакт ${contactFullName(created)} создан`);
    },
    [createContact],
  );

  const handleUpdate = useCallback(
    async (payload: CreateContactPayload) => {
      if (editTarget === null) return;

      const updated = await updateContact.mutateAsync({ id: editTarget.id, payload });
      toast.success(`Контакт ${contactFullName(updated)} обновлён`);
      setEditTarget(null);
      // Синхронизировать карточку вручную больше не нужно: она читает запись из
      // кэша списка, который инвалидируется мутацией.
    },
    [editTarget, updateContact],
  );

  const handleDelete = useCallback((contact: ContactDTO) => {
    setDeleteTarget(contact);
  }, []);

  const selectedBulkPayload = useMemo(
    () => (bulkDeleteConfirmOpen ? selection.buildBulkPayload(contactsFiltersPayload) : null),
    [bulkDeleteConfirmOpen, selection, contactsFiltersPayload],
  );

  const selectedMergeIds = useMemo(
    () => (selection.isAllSelected ? [] : Array.from(selection.selectedIds)),
    [selection.isAllSelected, selection.selectedIds],
  );

  const selectedMergeContacts = useMemo(() => {
    const result: ContactDTO[] = [];
    for (const id of selectedMergeIds) {
      const found = contacts.find((c) => c.id === id) ?? knownContacts.get(id);
      if (found) result.push(found);
    }
    return result;
  }, [selectedMergeIds, contacts, knownContacts]);

  const editInitialValues = useMemo(
    () => (editTarget === null ? undefined : toContactFormValues(editTarget)),
    [editTarget],
  );

  const subtitle = query.isLoading
    ? "Загрузка…"
    : `${total} ${contactsPlural(total)} · страница ${page} из ${totalPages}`;

  // Правка прямо в таблице: имя, должность и телефон — поля, которые чаще всего
  // уточняют по ходу разговора, ради них не стоит открывать модалку.
  const commitContact = useCallback(
    (contact: ContactDTO, payload: Parameters<typeof updateContact.mutate>[0]["payload"]) => {
      setEditing(null);
      updateContact.mutate(
        { id: contact.id, payload },
        { onError: (error) => toast.error(error.message) },
      );
    },
    [updateContact],
  );

  const isEditing = useCallback(
    (rowId: string, columnId: string): boolean => editing?.rowId === rowId && editing.columnId === columnId,
    [editing],
  );

  const contactColumns = useMemo<RecordColumn<ContactDTO>[]>(() => [
    {
      id: "name",
      header: "Имя",
      icon: User,
      width: 240,
      sortValue: (contact) => contactFullName(contact),
      render: (contact) =>
        isEditing(contact.id, "name") ? (
          <RecordCellEditor
            value={contactFullName(contact)}
            onCancel={() => setEditing(null)}
            onCommit={(value) => {
              const parts = value.trim().split(/\s+/).filter((part) => part !== "");

              if (parts.length === 0) {
                toast.error("Укажите хотя бы имя");
                setEditing(null);
                return;
              }

              if (parts.length === 1) {
                commitContact(contact, { first_name: parts[0] ?? "", last_name: "", middle_name: "" });
                return;
              }

              commitContact(contact, {
                last_name: parts[0] ?? "",
                first_name: parts[1] ?? "",
                middle_name: parts.slice(2).join(" "),
              });
            }}
          />
        ) : (
          <RecordCellShell
            editable
            isLabelIdentifier
            onStartEdit={() => setEditing({ rowId: contact.id, columnId: "name" })}
          >
            <ContactAvatarCell name={contactFullName(contact)} />
          </RecordCellShell>
        ),
    },
    {
      id: "contact_type",
      header: "Тип",
      icon: Users,
      width: 120,
      sortValue: (contact) => (contact.contactType === "vendor" ? "Поставщик" : "Клиент"),
      render: (contact) => (
        <RecordCellShell align="left">
          {contact.contactType === "vendor" ? (
            <TagPill color="amber" className="gap-1">
              <Truck className="h-3 w-3" />
              Поставщик
            </TagPill>
          ) : (
            <TagPill color="emerald" className="gap-1">
              <UserCheck className="h-3 w-3" />
              Клиент
            </TagPill>
          )}
        </RecordCellShell>
      ),
    },
    {
      id: "email",
      header: "Электронные п...",
      icon: Mail,
      width: 200,
      sortValue: (contact) => contact.email ?? "",
      render: (contact) => (
        <RecordCellShell isEmpty={contact.email === null || contact.email === ""} emptyLabel="e-mail">
          {contact.email ? (
            <PillBadge>{contact.email}</PillBadge>
          ) : null}
        </RecordCellShell>
      ),
    },
    {
      id: "created_by",
      header: "Кем создано",
      icon: UserCheck,
      width: 140,
      sortValue: (contact) => contact.createdByName ?? contact.createdBy ?? "",
      render: (contact) => (
        <RecordCellShell align="left">
          <CreatorCell
            createdBy={contact.createdBy}
            createdByName={contact.createdByName}
          />
        </RecordCellShell>
      ),
    },
    {
      id: "company",
      header: "Компания",
      icon: Building2,
      width: 190,
      sortValue: (contact) => contact.companyName,
      render: (contact) => (
        <RecordCellShell isEmpty={contact.companyName === ""} emptyLabel="компанию">
          {contact.companyName !== "" ? (
            contact.companyId !== null ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  if (contact.companyId !== null) setCompanyDetailId(contact.companyId);
                }}
                className="inline-flex min-w-0 items-center rounded hover:underline cursor-pointer"
              >
                <CompanyBadgeCell name={contact.companyName} />
              </button>
            ) : (
              <CompanyBadgeCell name={contact.companyName} />
            )
          ) : null}
        </RecordCellShell>
      ),
    },
    {
      id: "phone",
      header: "Телефоны",
      icon: Phone,
      width: 180,
      sortValue: (contact) => contact.phone,
      render: (contact) => {
        const [primary, ...rest] = contact.phones;
        return (
          <RecordCellShell isEmpty={primary === undefined} emptyLabel="телефон">
            {primary !== undefined ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <PillBadge>{formatPhone(primary.number, primary.countryCode)}</PillBadge>
                {rest.length > 0 && (
                  <span
                    title={rest.map((p) => formatPhone(p.number, p.countryCode)).join(", ")}
                    className="shrink-0 rounded-[4px] border border-[#e5e5e5] bg-[#f5f5f5] px-1.5 text-xs text-[#666666]"
                  >
                    +{rest.length}
                  </span>
                )}
              </div>
            ) : null}
          </RecordCellShell>
        );
      },
    },
    {
      id: "created",
      header: "Дата создания",
      icon: Calendar,
      width: 160,
      sortValue: (contact) => contact.createdAt,
      render: (contact) => (
        <RecordCellShell align="left">
          <span
            title={formatDateTime(contact.createdAt)}
            className="text-[13px] text-[#111111] whitespace-nowrap font-normal"
          >
            {formatDateTwenty(contact.createdAt)}
          </span>
        </RecordCellShell>
      ),
    },
    {
      id: "jobTitle",
      header: "Должность",
      icon: Briefcase,
      width: 170,
      sortValue: (contact) => contact.jobTitle,
      render: (contact) =>
        isEditing(contact.id, "jobTitle") ? (
          <RecordCellEditor
            value={contact.jobTitle}
            onCancel={() => setEditing(null)}
            onCommit={(value) => commitContact(contact, { job_title: value.trim() })}
          />
        ) : (
          <RecordCellShell
            editable
            isEmpty={contact.jobTitle === ""}
            emptyLabel="должность"
            onStartEdit={() => setEditing({ rowId: contact.id, columnId: "jobTitle" })}
          >
            <span className="truncate text-xs text-[#666666]">{contact.jobTitle}</span>
          </RecordCellShell>
        ),
    },
    {
      id: "linkedin",
      header: "LinkedIn",
      icon: Linkedin,
      width: 140,
      sortValue: (contact) => contact.linkedinLink,
      render: (contact) => (
        <RecordCellShell isEmpty={!contact.linkedinLink} emptyLabel="LinkedIn">
          {contact.linkedinLink ? (
            <span className="truncate text-xs text-[#4a38f5]">{contact.linkedinLink}</span>
          ) : null}
        </RecordCellShell>
      ),
    },
    {
      id: "city",
      header: "Город",
      icon: Building2,
      width: 140,
      hideable: true,
      defaultHidden: true,
      sortValue: (contact) => contact.city ?? "",
      render: (contact) =>
        isEditing(contact.id, "city") ? (
          <RecordCellEditor
            value={contact.city ?? ""}
            onCancel={() => setEditing(null)}
            onCommit={(value) => commitContact(contact, { city: value.trim() })}
          />
        ) : (
          <RecordCellShell
            editable
            isEmpty={!contact.city}
            emptyLabel="город"
            onStartEdit={() => setEditing({ rowId: contact.id, columnId: "city" })}
          >
            <span className="truncate text-xs text-[#111111]">{contact.city}</span>
          </RecordCellShell>
        ),
    },
    {
      id: "address",
      header: "Адрес",
      icon: MapPin,
      width: 180,
      hideable: true,
      defaultHidden: true,
      sortValue: (contact) => contact.address ?? "",
      render: (contact) =>
        isEditing(contact.id, "address") ? (
          <RecordCellEditor
            value={contact.address ?? ""}
            onCancel={() => setEditing(null)}
            onCommit={(value) => commitContact(contact, { address: value.trim() })}
          />
        ) : (
          <RecordCellShell
            editable
            isEmpty={!contact.address}
            emptyLabel="адрес"
            onStartEdit={() => setEditing({ rowId: contact.id, columnId: "address" })}
          >
            <span className="truncate text-xs text-[#111111]">{contact.address}</span>
          </RecordCellShell>
        ),
    },
    {
      id: "channel",
      header: "Канал",
      icon: Tag,
      width: 130,
      hideable: true,
      defaultHidden: true,
      sortValue: (contact) => contact.channel,
      render: (contact) => (
        <RecordCellShell>
          <TagPill color={CHANNEL_TAG_COLORS[contact.channel]}>{contact.channel}</TagPill>
        </RecordCellShell>
      ),
    },
    {
      id: "deals",
      header: "Сделок",
      icon: Handshake,
      width: 104,
      align: "right",
      hideable: true,
      defaultHidden: true,
      sortValue: (contact) => contact.dealsCount,
      render: (contact) => (
        <RecordCellShell align="right">
          <span className={cn("tabular-nums text-xs", contact.dealsCount > 0 ? "text-[#111111]" : "text-[#aaaaaa]")}>
            {contact.dealsCount}
          </span>
        </RecordCellShell>
      ),
    },
  ], [isEditing, commitContact]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-[#111111]">Контакты</h1>
          <p className="mt-1 text-xs text-[#666666]">{subtitle}</p>
        </div>
        <div className="flex items-center gap-2">
          {query.isFetching && !query.isLoading && (
            <span className="flex items-center gap-1.5 text-xs text-[#666666]">
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />Обновляем
            </span>
          )}

          {/* Экспорт контактов */}
          <DropdownMenu
            trigger={
              <button
                type="button"
                disabled={exportMutation.isPending}
                className="flex h-8 items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-xs font-medium text-[#111111] shadow-2xs transition-colors hover:border-[#cccccc] hover:bg-[#f7f7f7] disabled:opacity-50 cursor-pointer"
                title="Экспорт контактов в Excel или CSV"
              >
                <Download className="h-3.5 w-3.5 text-[#666666]" />
                <span className="hidden sm:inline">Экспорт</span>
                <ChevronDown className="h-3 w-3 text-[#888888]" />
              </button>
            }
          >
            <MenuItem
              label="Экспорт в Excel (.xlsx)"
              hint="XLSX"
              onSelect={() => handleExport("xlsx")}
            />
            <MenuItem
              label="Экспорт в CSV (.csv)"
              hint="CSV (UTF-8)"
              onSelect={() => handleExport("csv")}
            />
          </DropdownMenu>

          {/* Импорт контактов */}
          <Guard requiredPermission="contacts:write">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="flex h-8 items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-2.5 text-xs font-medium text-[#111111] shadow-2xs transition-colors hover:border-[#cccccc] hover:bg-[#f7f7f7] cursor-pointer"
              title="Импорт контактов из Excel или CSV"
            >
              <Upload className="h-3.5 w-3.5 text-[#666666]" />
              <span className="hidden sm:inline">Импорт</span>
            </button>
          </Guard>

          <Guard requiredPermission="contacts:write">
            <button type="button" onClick={() => setCreateOpen(true)}
              className="flex items-center gap-1.5 rounded-[8px] bg-[#4a38f5] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#3b2be0]">
              <Plus className="h-3.5 w-3.5" />Создать контакт
            </button>
          </Guard>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative max-w-xs flex-1">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#888888]" />
          <input type="search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Поиск по имени, телефону, e-mail, компании..." aria-label="Поиск контактов"
            className="h-8 w-full rounded-[4px] border border-[#e5e5e5] bg-white py-1.5 pl-8 pr-3 text-xs text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20" />
        </div>

        {/* Фильтры типа: Все / Клиенты / Поставщики */}
        <div className="flex items-center gap-1 border-r border-[#e5e5e5] pr-2">
          {CONTACT_TYPE_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() => {
                setContactTypeFilter(filter.value);
                setPage(1);
              }}
              aria-pressed={contactTypeFilter === filter.value}
              className={cn(
                "shrink-0 whitespace-nowrap rounded-[8px] border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                contactTypeFilter === filter.value
                  ? "border-[#4a38f5] bg-[#4a38f5]/10 text-[#4a38f5] font-semibold"
                  : "border-[#e5e5e5] bg-white text-[#666666] hover:bg-[#fafafa] hover:text-[#111111]",
              )}
            >
              {filter.label}
            </button>
          ))}
        </div>

        {/*
          Фильтры каналов на 360px не помещались в ряд и выносили страницу за
          край. Как на задачах: горизонтальная прокрутка до `md:`, с `md:` —
          обычный перенос. Найдено браузерной проверкой.
        */}
        <div className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
          {CHANNEL_FILTERS.map((filter) => (
            <button key={filter.value} type="button"
              onClick={() => { setChannelFilter(filter.value === "all" ? "all" : filter.value); setPage(1); }}
              aria-pressed={channelFilter === filter.value}
              className={cn("shrink-0 whitespace-nowrap rounded-[8px] border px-2.5 py-1 text-xs font-medium transition-colors",
                channelFilter === filter.value
                  ? "border-[#4a38f5] bg-[#4a38f5]/10 text-[#4a38f5]"
                  : "border-[#e5e5e5] bg-white text-[#666666] hover:bg-[#fafafa] hover:text-[#111111]")}>
              {filter.label}
            </button>
          ))}
        </div>
      </div>

      {query.isLoading ? (
        <SkeletonTable rows={6} columns={5} />
      ) : query.isError ? (
        <div className="rounded-[8px] border border-rose-200 bg-rose-50 p-6" role="alert">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div className="flex-1">
              <h3 className="text-sm font-semibold text-rose-900">Не удалось загрузить контакты</h3>
              <p className="mt-1 text-sm text-rose-700">{query.error.message}</p>
              <button type="button" onClick={() => void query.refetch()}
                className="mt-3 flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] shadow-2xs transition-colors hover:bg-[#fafafa]">
                <RefreshCw className="h-3.5 w-3.5 text-[#666666]" />Повторить
              </button>
            </div>
          </div>
        </div>
      ) : contacts.length === 0 ? (
        <EmptyState icon={Users}
          title={hasFilters ? "Нет контактов по фильтру" : "Нет контактов"}
          description={hasFilters
            ? "Измените поисковый запрос или фильтр по каналу."
            : "Создайте первый контакт, чтобы начать работу."}
          action={hasFilters ? (
            <button type="button" onClick={() => { setSearchInput(""); setChannelFilter("all"); setContactTypeFilter("all"); setPage(1); selection.clear(); }}
              className="rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#fafafa]">
              Сбросить фильтры
            </button>
          ) : (
            <Guard requiredPermission="contacts:write">
              <button type="button" onClick={() => setCreateOpen(true)}
                className="rounded-[8px] bg-[#4a38f5] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#3b2be0]">
                Создать контакт
              </button>
            </Guard>
          )} />
      ) : (
        <div>
          <SyncedRecordTable
            rows={contacts}
            getRowId={(contact) => contact.id}
            columns={contactColumns}
            tableId="contacts"
            serverSort={true}
            selectable={true}
            selectedIds={selection.getPageSelectedIds(pageContactIds)}
            sortColumn={sortColumn}
            sortAsc={sortAsc}
            onSortChange={handleSortChange}
            onSelectionChange={(next) => selection.onPageSelectionChange(next, pageContactIds)}
            onRowClick={editing === null ? (contact) => setDetailId(contact.id) : undefined}
            // Enter на ячейке в фокусе открывает тот же редактор, что и клик:
            // состояние правки уже описано парой {rowId, columnId}.
            onCellEdit={(contact, columnId) => setEditing({ rowId: contact.id, columnId })}
            bulkBar={
              <TableBulkBar
                selectedCount={selection.effectiveSelectedCount}
                totalCount={total}
                isAllSelected={selection.isAllSelected}
                excludedCount={selection.excludedCount}
                entityNamePlural="контактов"
                pageItemCount={contacts.length}
                onSelectAll={selection.selectAllAcrossPages}
                onClearSelection={selection.clear}
                onDelete={() => setBulkDeleteConfirmOpen(true)}
              >
                {!selection.isAllSelected && selection.effectiveSelectedCount >= 2 && (
                  <Guard requiredPermission="contacts:write">
                    <button
                      type="button"
                      onClick={() => setBulkMergeOpen(true)}
                      className="flex items-center gap-1.5 rounded-[8px] border border-[#4a38f5]/30 bg-[#4a38f5]/10 px-3 py-1.5 text-xs font-medium text-[#4a38f5] hover:bg-[#4a38f5]/15 transition-colors cursor-pointer"
                    >
                      <GitMerge className="h-3.5 w-3.5" />
                      <span>Объединить контакты</span>
                    </button>
                  </Guard>
                )}
              </TableBulkBar>
            }
            pagination={
              <WarehousePagination
                total={total}
                page={page}
                pages={totalPages}
                limit={limit}
                entityLabel="контактов"
                onPageChange={setPage}
                onLimitChange={(newLimit) => {
                  setLimit(newLimit as WarehouseLimit);
                  setPage(1);
                }}
                disabled={query.isLoading}
              />
            }
          />
        </div>
      )}

      <Sheet open={createOpen} onClose={() => setCreateOpen(false)} resizable>
        <DrawerCreateContact
          onBack={() => setCreateOpen(false)}
          onClose={() => setCreateOpen(false)}
          onCreated={() => {
            setCreateOpen(false);
            void query.refetch();
          }}
          onSuccess={() => {
            setCreateOpen(false);
            void query.refetch();
          }}
        />
      </Sheet>

      {editTarget !== null && (
        <ContactModal open onClose={() => setEditTarget(null)} onSubmit={handleUpdate} initial={editInitialValues} />
      )}

      <ContactImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSuccess={() => void query.refetch()}
      />

      {detailTarget !== null && (
        <ContactCard contact={detailTarget}
          onClose={() => closeDetail()}
          onEdit={() => { setEditTarget(detailTarget); closeDetail(); }}
          onDelete={() => handleDelete(detailTarget)}
          onOpenCompany={(companyId) => setCompanyDetailId(companyId)} />
      )}

      {/* Карточка компании поверх карточки контакта: переход по связи, как у
          Twenty, где relation-чип открывает запись в той же боковой панели. */}
      {companyDetail.data !== undefined && (
        <CompanyCard
          company={companyDetail.data}
          stats={companyStats.data}
          statsLoading={companyStats.isLoading}
          onClose={() => closeCompanyDetail()}
        />
      )}

      {bulkMergeOpen && selectedMergeIds.length >= 2 && (
        <ContactMergeModal
          open={bulkMergeOpen}
          onClose={() => setBulkMergeOpen(false)}
          primaryContact={selectedMergeContacts[0] ?? contacts[0]!}
          selectedContacts={selectedMergeContacts}
          selectedContactIds={selectedMergeIds}
          onMerged={(result) => {
            setBulkMergeOpen(false);
            selection.clear();
            if (detailId !== null && result.mergedContactIds.includes(detailId)) {
              setDetailId(result.primaryContactId);
            }
            void query.refetch();
          }}
        />
      )}

      <ContactDeleteDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        mode="single"
        contact={deleteTarget}
        onDeleted={() => {
          if (deleteTarget && detailId === deleteTarget.id) {
            closeDetail();
          }
          setDeleteTarget(null);
        }}
      />

      <ContactDeleteDialog
        open={bulkDeleteConfirmOpen}
        onClose={() => setBulkDeleteConfirmOpen(false)}
        mode="bulk"
        bulkPayload={selectedBulkPayload}
        selectedCount={selection.effectiveSelectedCount}
        onDeleted={() => {
          if (detailId !== null && selection.isRowSelected(detailId)) {
            closeDetail();
          }
          selection.clear();
          void query.refetch();
        }}
      />
    </div>
  );
}

export default function ContactsPage() {
  // Cosmetic gate: the API enforces contacts:read on every request.
  return (
    <Guard
      requiredPermission="contacts:read"
      fallback={
        <EmptyState icon={Users} title="Нет доступа к контактам"
          description="У вашей роли нет права contacts:read. Запросите доступ у администратора рабочего пространства." />
      }
    >
      <Suspense fallback={<SkeletonTable rows={10} />}>
        <ContactsPageContent />
      </Suspense>
    </Guard>
  );
}
