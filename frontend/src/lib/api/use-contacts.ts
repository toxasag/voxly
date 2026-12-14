"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { apiClient, triggerBrowserDownload, type ApiClientError, type ApiMeta } from "@/lib/api/apiClient";
import type {
  ContactChannel,
  ContactType,
  CreateContactPayload,
  SocialKind,
  UpdateContactPayload,
} from "@/schemas/contact.schema";

export type { ContactType } from "@/schemas/contact.schema";

// ---------------------------------------------------------------------------
// DTOs — mirror backend/src/modules/crm/contacts/contacts.types.ts.
//
// The API answers in camelCase; the DTO is used as-is rather than mapped back
// to snake_case, so there is one shape per concept and no silent drift.
// ---------------------------------------------------------------------------

/** Twenty: элемент composite-поля PHONES. Основной номер — первый в списке. */
export interface ContactPhoneDTO {
  number: string;
  countryCode: string;
  callingCode: string;
  isPrimary: boolean;
}

export interface ContactSocialDTO {
  kind: SocialKind;
  value: string;
}

export interface ContactDTO {
  id: string;
  firstName: string;
  lastName: string;
  middleName: string;
  /** Основной номер: он же первый элемент `phones`. */
  phone: string;
  phones: ContactPhoneDTO[];
  email: string | null;
  telegramUsername: string | null;
  telegramChatId?: number | string | null;
  whatsapp: string | null;
  socials: ContactSocialDTO[];
  jobTitle: string;
  companyName: string;
  companyId: string | null;
  companyInn?: string | null;
  birthDate?: string | null;
  channel: ContactChannel;
  name?: string | null;
  messengerId?: string | null;
  messengerName?: string | null;
  contactType: ContactType;
  /** Twenty: person.linkedinLink, группа social на карточке. */
  linkedinLink: string;
  city?: string;
  address?: string;
  sourceMetadata?: Record<string, unknown> | null;
  customFields: Record<string, unknown>;
  notes: string;
  isPersonal?: boolean;
  suppressDealCreation?: boolean;
  /** Twenty: person.createdBy — автор записи, группа system. */
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
  /** Сколько сделок ведётся через этот контакт. */
  dealsCount: number;
  /** Сколько задач привязано к контакту. */
  tasksCount: number;
}

export interface ContactsListResult {
  items: ContactDTO[];
  total: number;
  limit: number;
  offset: number;
}

export interface ContactsQueryParams {
  search?: string;
  companyId?: string;
  channel?: ContactChannel;
  contactType?: ContactType;
  contact_type?: ContactType;
  limit?: number;
  offset?: number;
  sort?: string;
  order?: "asc" | "desc";
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}

/** Metadata returned by DELETE when the contact still had linked deals. */
export type ContactDeleteStrategy = "cascade" | "transfer";

export interface ContactPreviewCardDTO {
  id: string;
  fullName: string;
  firstName: string;
  lastName: string;
  middleName: string;
  phone: string;
  phones: ContactPhoneDTO[];
  email: string | null;
  companyId: string | null;
  companyName: string;
  socials: ContactSocialDTO[];
  channel: ContactChannel;
  jobTitle: string;
  city: string;
  address: string;
}

export interface ContactPerEntityCountsDTO {
  deals: number;
  repairOrders: number;
  tasks: number;
  notes: number;
  activities: number;
  messages: number;
  invoices: number;
  transactions: number;
}

export interface ContactRelationsPreviewDTO {
  contactIds: string[];
  totalContacts: number;
  contacts: ContactPreviewCardDTO[];
  counts: {
    deals: number;
    repairOrders: number;
    tasks: number;
    notes: number;
    activities: number;
    messages: number;
    companies: number;
    invoices: number;
    paidInvoices: number;
    transactions: number;
    conversions: number;
  };
  perContactCounts: Record<string, ContactPerEntityCountsDTO>;
  hasRelations: boolean;
  hasProtectedFinance: boolean;
  items: {
    deals: Array<{ id: string; title: string; budget: number; currency: string }>;
    repairOrders: Array<{ id: string; ticketNumber: string; equipmentLabel: string; status: string }>;
    companies: Array<{ id: string; name: string }>;
  };
  conflicts: {
    names: string[];
    emails: string[];
    companies: Array<{ id: string | null; name: string }>;
    phones: string[];
    socials: ContactSocialDTO[];
    hasFieldConflicts: boolean;
  };
}

export interface ContactDeleteSummaryDTO {
  count: number;
  strategy: ContactDeleteStrategy;
  transferredToContactId: string | null;
  dealsDeleted: number;
  dealsUnlinked: number;
  dealsTransferred: number;
  repairsDeleted: number;
  repairsUnlinked: number;
  repairsTransferred: number;
  tasksDeleted: number;
  tasksTransferred: number;
  notesDeleted: number;
  notesTransferred: number;
  activitiesCleaned: number;
  activitiesTransferred: number;
  messagesDeleted: number;
  protectedFinancePreserved: boolean;
}

export interface DeleteContactResult {
  id: string;
  linkedDeals: number;
  warning: string | null;
  summary?: ContactDeleteSummaryDTO;
}

export interface MergeContactsPayload {
  primary_id: string;
  loser_ids: string[];
}

export interface MergeContactsResult {
  primaryContactId: string;
  mergedContactIds: string[];
  dealsRetargeted: number;
  tasksRetargeted: number;
  repairsRetargeted?: number;
  notesRetargeted?: number;
  activitiesRetargeted?: number;
  phonesAdded: number;
  socialsAdded: number;
}

const BASE_PATH = "/api/v1/crm/contacts";

export const DEFAULT_PAGE_SIZE = 25;

// ---------------------------------------------------------------------------
// Query keys
// ---------------------------------------------------------------------------

export const contactKeys = {
  all: ["contacts"] as const,
  list: (params: ContactsQueryParams) => ["contacts", "list", params] as const,
  detail: (id: string) => ["contacts", "detail", id] as const,
};

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

/**
 * Paginated contact list.
 *
 * Search, channel filter and pagination are applied server-side, so the page
 * no longer filters a fully loaded array in memory.
 */
export function useContacts(
  params: ContactsQueryParams = {},
): UseQueryResult<ContactsListResult, ApiClientError> {
  const limit = params.limit ?? DEFAULT_PAGE_SIZE;
  const offset = params.offset ?? 0;

  return useQuery<ContactsListResult, ApiClientError>({
    queryKey: contactKeys.list({ ...params, limit, offset }),
    queryFn: async () => {
      const res = await apiClient.get<ContactDTO[]>(BASE_PATH, {
        query: {
          search: params.search,
          company_id: params.companyId,
          channel: params.channel,
          contact_type: params.contactType ?? params.contact_type,
          limit,
          offset,
          sort: params.sort ?? params.sortBy,
          order: params.order ?? params.sortOrder,
        },
      });

      const meta: ApiMeta = res.meta ?? {};

      return {
        items: res.data,
        total: typeof meta.total === "number" ? meta.total : res.data.length,
        limit: typeof meta.limit === "number" ? meta.limit : limit,
        offset: typeof meta.offset === "number" ? meta.offset : offset,
      };
    },
    // Keeps the previous page visible while the next one loads, instead of
    // collapsing the table into a skeleton on every page change.
    placeholderData: (previous) => previous,
  });
}

export function useContact(
  id: string | null,
): UseQueryResult<ContactDTO, ApiClientError> {
  return useQuery<ContactDTO, ApiClientError>({
    queryKey: contactKeys.detail(id ?? ""),
    queryFn: async () => {
      const res = await apiClient.get<ContactDTO>(`${BASE_PATH}/${id ?? ""}`);
      return res.data;
    },
    enabled: id !== null && id.length > 0,
  });
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export function useCreateContact(): UseMutationResult<
  ContactDTO,
  ApiClientError,
  CreateContactPayload
> {
  const queryClient = useQueryClient();

  return useMutation<ContactDTO, ApiClientError, CreateContactPayload>({
    mutationFn: async (payload) => {
      const res = await apiClient.post<ContactDTO>(BASE_PATH, payload);
      return res.data;
    },
    onSuccess: () => {
      // Invalidating the root key refreshes every cached page and filter
      // combination; a new contact can land on any of them.
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
    },
  });
}

export interface UpdateContactVariables {
  id: string;
  payload: UpdateContactPayload;
}

export function useUpdateContact(): UseMutationResult<
  ContactDTO,
  ApiClientError,
  UpdateContactVariables
> {
  const queryClient = useQueryClient();

  return useMutation<ContactDTO, ApiClientError, UpdateContactVariables>({
    mutationFn: async ({ id, payload }) => {
      const res = await apiClient.patch<ContactDTO>(`${BASE_PATH}/${id}`, payload);
      return res.data;
    },
    onSuccess: (contact) => {
      queryClient.setQueryData(contactKeys.detail(contact.id), contact);
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["repairs"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["crm-chat"] });
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

export type DeleteContactVariables =
  | string
  | {
      id: string;
      strategy?: ContactDeleteStrategy;
      target_contact_id?: string;
    };

export type ContactRelationsPreviewInput =
  | { ids: string[] }
  | BulkActionPayload;

export function useContactRelationsPreview(
  input: ContactRelationsPreviewInput | null,
  enabled = true,
): UseQueryResult<ContactRelationsPreviewDTO, ApiClientError> {
  return useQuery<ContactRelationsPreviewDTO, ApiClientError>({
    queryKey: ["contacts", "relations-preview", input] as const,
    queryFn: async () => {
      const res = await apiClient.post<ContactRelationsPreviewDTO>(
        `${BASE_PATH}/relations-preview`,
        input,
      );
      return res.data;
    },
    enabled: enabled && input !== null,
  });
}

/**
 * Soft delete (or transfer links to another contact before soft delete).
 */
export function useDeleteContact(): UseMutationResult<
  DeleteContactResult,
  ApiClientError,
  DeleteContactVariables
> {
  const queryClient = useQueryClient();

  return useMutation<DeleteContactResult, ApiClientError, DeleteContactVariables>({
    mutationFn: async (variables) => {
      const id = typeof variables === "string" ? variables : variables.id;
      const queryParams =
        typeof variables === "string"
          ? undefined
          : {
              strategy: variables.strategy,
              target_contact_id: variables.target_contact_id,
            };

      const res = await apiClient.delete<
        { id: string; deleted: boolean; summary?: ContactDeleteSummaryDTO } | undefined
      >(`${BASE_PATH}/${id}`, queryParams ? { query: queryParams } : undefined);

      const meta: ApiMeta = res.meta ?? {};

      return {
        id,
        linkedDeals: typeof meta.linkedDeals === "number" ? meta.linkedDeals : 0,
        warning: typeof meta.warning === "string" ? meta.warning : null,
        summary: res.data?.summary,
      };
    },
    onSuccess: (result) => {
      queryClient.removeQueries({ queryKey: contactKeys.detail(result.id) });
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["repairs"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["crm-chat"] });
    },
  });
}

export interface BulkActionPayload {
  mode: "ids" | "all";
  ids?: string[];
  excluded_ids?: string[];
  filters?: Record<string, unknown>;
}

export type BulkDeleteContactsPayload = BulkActionPayload & {
  strategy?: ContactDeleteStrategy;
  target_contact_id?: string;
};

export function useBulkDeleteContacts(): UseMutationResult<
  ContactDeleteSummaryDTO,
  ApiClientError,
  BulkDeleteContactsPayload
> {
  const queryClient = useQueryClient();
  return useMutation<ContactDeleteSummaryDTO, ApiClientError, BulkDeleteContactsPayload>({
    mutationFn: async (payload) => {
      const res = await apiClient.post<ContactDeleteSummaryDTO>(`${BASE_PATH}/bulk-delete`, payload);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["repairs"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["crm-chat"] });
    },
  });
}

export function useSetContactPersonal(): UseMutationResult<
  ContactDTO,
  ApiClientError,
  { id: string; is_personal: boolean }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, is_personal }) =>
      (await apiClient.patch<ContactDTO>(`${BASE_PATH}/${id}/personal`, { is_personal })).data,
    onSuccess: (contact) => {
      queryClient.setQueryData(contactKeys.detail(contact.id), contact);
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["crm-chat", "contact", contact.id] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

/**
 * Ручное слияние контактов.
 *
 * Переносит сделки, задачи, телефоны и соцсети дубликатов в основной контакт,
 * а дубликаты архивирует / soft-deletes.
 */
export function useMergeContacts(): UseMutationResult<
  MergeContactsResult,
  ApiClientError,
  MergeContactsPayload
> {
  const queryClient = useQueryClient();

  return useMutation<MergeContactsResult, ApiClientError, MergeContactsPayload>({
    mutationFn: async (payload) => {
      const res = await apiClient.post<MergeContactsResult>(`${BASE_PATH}/merge`, payload);
      return res.data;
    },
    onSuccess: (result) => {
      for (const id of result.mergedContactIds) {
        queryClient.removeQueries({ queryKey: contactKeys.detail(id) });
      }
      void queryClient.invalidateQueries({ queryKey: contactKeys.detail(result.primaryContactId) });
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["repairs"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["crm-chat"] });
    },
  });
}

export function useFindDuplicateContacts(
  phone: string | null | undefined,
  excludeId?: string,
): UseQueryResult<ContactDTO[], ApiClientError> {
  return useQuery<ContactDTO[], ApiClientError>({
    queryKey: ["contacts", "duplicates", phone, excludeId] as const,
    queryFn: async () => {
      if (!phone) return [];
      const res = await apiClient.get<ContactDTO[]>(
        `${BASE_PATH}/duplicates?phone=${encodeURIComponent(phone)}${excludeId ? `&exclude_id=${excludeId}` : ""}`,
      );
      return res.data;
    },
    enabled: Boolean(phone && phone.trim().length >= 4),
  });
}

export function useContactLookup(
  phone: string | null | undefined,
): UseQueryResult<ContactDTO | null, ApiClientError> {
  return useQuery<ContactDTO | null, ApiClientError>({
    queryKey: ["contacts", "lookup", phone] as const,
    queryFn: async () => {
      if (!phone) return null;
      const res = await apiClient.get<ContactDTO | null>(
        `${BASE_PATH}/lookup?phone=${encodeURIComponent(phone)}`,
      );
      return res.data;
    },
    enabled: Boolean(phone && phone.trim().replace(/[^\d+]/g, "").length >= 4),
  });
}

export interface EnrichContactResult {
  contactId: string;
  phone: string;
  ok: boolean;
  enrichedFields: string[];
  channelsChecked: string[];
  error?: string;
}

export function useEnrichContact(): UseMutationResult<
  EnrichContactResult,
  ApiClientError,
  string
> {
  const queryClient = useQueryClient();

  return useMutation<EnrichContactResult, ApiClientError, string>({
    mutationFn: async (contactId: string) => {
      const res = await apiClient.post<EnrichContactResult>(
        `${BASE_PATH}/${contactId}/enrich`,
        {},
      );
      return res.data;
    },
    onSuccess: (_, contactId) => {
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      void queryClient.invalidateQueries({ queryKey: contactKeys.detail(contactId) });
      void queryClient.invalidateQueries({ queryKey: ["repairs"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
    },
  });
}
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * ФИО в порядке «Фамилия Имя Отчество».
 *
 * Порядок русский, а не как у Twenty (`firstName lastName`): в списках контактов
 * ищут по фамилии, и она должна стоять первой. Пустые части опускаются —
 * обязательно только имя.
 */
export function contactFullName(contact: ContactDTO): string {
  return [contact.lastName, contact.firstName, contact.middleName]
    .filter((part) => part !== "")
    .join(" ");
}

/** Короткое имя для чипов и заголовков: «Имя Фамилия», без отчества. */
export function contactShortName(contact: ContactDTO): string {
  return [contact.firstName, contact.lastName].filter((part) => part !== "").join(" ");
}

/** Prefills the edit form from a DTO, converting camelCase back to the payload shape. */
export function toContactFormValues(contact: ContactDTO): CreateContactPayload {
  const customFields: Record<string, string> = {};

  for (const [key, value] of Object.entries(contact.customFields)) {
    if (value !== null && value !== undefined) customFields[key] = String(value);
  }

  return {
    first_name: contact.firstName,
    last_name: contact.lastName,
    middle_name: contact.middleName,
    phones: contact.phones.map((phone) => ({
      number: phone.number,
      country_code: phone.countryCode,
      calling_code: phone.callingCode,
    })),
    email: contact.email ?? "",
    socials: contact.socials.map((social) => ({ kind: social.kind, value: social.value })),
    // job_title здесь отсутствовал: форма правки открывалась с пустой должностью
    // и PATCH затирал её при любом сохранении.
    job_title: contact.jobTitle,
    company_name: contact.companyName,
    company_id: contact.companyId ?? "",
    channel: contact.channel,
    linkedin_link: contact.linkedinLink,
    city: contact.city ?? "",
    address: contact.address ?? "",
    notes: contact.notes,
    custom_fields: customFields,
  };
}

// ---------------------------------------------------------------------------
// Импорт и экспорт контактов (ETL)
// ---------------------------------------------------------------------------

export interface ContactImportParseResultDTO {
  headers: string[];
  sampleRows: string[][];
  rows?: string[][];
  allRows?: string[][];
  totalRows: number;
  detectedDelimiter?: string;
  suggestedMapping: Record<string, string>;
}

export interface ContactImportValidatePayload {
  rows: string[][];
  mapping: Record<string, string>;
  skipFirstRow?: boolean;
}

export interface ContactImportDuplicateDTO {
  rowIndex: number;
  existingContactId: string;
  existingName: string;
  field: "phone" | "email";
  value: string;
  rowPreview?: string;
}

export interface ContactImportValidateResultDTO {
  totalRows: number;
  validRows: number;
  validCount?: number;
  duplicatesCount: number;
  duplicateCount?: number;
  duplicates: ContactImportDuplicateDTO[];
  errorsCount: number;
  errorCount?: number;
  errors: { rowIndex: number; error: string }[];
  sampleParsed: {
    rowIndex: number;
    fullName: string;
    phone: string;
    email?: string;
    companyName?: string;
  }[];
  sampleValid?: Array<{
    first_name: string;
    last_name?: string;
    phone?: string;
    email?: string;
    company_name?: string;
    company_inn?: string;
    birth_date?: string;
  }>;
}

export interface ContactImportCommitPayload {
  rows: string[][];
  mapping: Record<string, string>;
  skipFirstRow?: boolean;
  duplicateStrategy: "skip" | "update" | "create_anyway";
  createDeal?: boolean;
  dealOptions?: {
    titleMode: "field" | "random" | "template";
    titleField?: string;
    titleTemplate?: string;
    pipelineId?: string;
    stageId?: string;
  };
  triggerResearch?: boolean;
}

export interface ContactImportCommitResultDTO {
  total: number;
  imported: number;
  importedCount?: number;
  updated: number;
  updatedCount?: number;
  skipped: number;
  skippedCount?: number;
  dealsCreated: number;
  dealsCreatedCount?: number;
  researchTriggered: number;
  researchTriggeredCount?: number;
  errorCount?: number;
  errors?: { rowIndex: number; error: string }[];
}

export function useParseContactImport() {
  return useMutation<
    ContactImportParseResultDTO,
    ApiClientError,
    FormData | { fileBase64?: string; csvText?: string; filename?: string; delimiter?: string }
  >({
    mutationFn: async (payload) => {
      const res = await apiClient.post<ContactImportParseResultDTO>(
        "/api/v1/crm/contacts/import/parse",
        payload,
      );
      return res.data;
    },
  });
}

export function useValidateContactImport() {
  return useMutation<ContactImportValidateResultDTO, ApiClientError, ContactImportValidatePayload>({
    mutationFn: async (payload) => {
      const res = await apiClient.post<ContactImportValidateResultDTO>(
        "/api/v1/crm/contacts/import/validate",
        payload,
      );
      return res.data;
    },
  });
}

export function useCommitContactImport() {
  const queryClient = useQueryClient();
  return useMutation<ContactImportCommitResultDTO, ApiClientError, ContactImportCommitPayload>({
    mutationFn: async (payload) => {
      const res = await apiClient.post<ContactImportCommitResultDTO>(
        "/api/v1/crm/contacts/import/commit",
        payload,
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export interface ExportContactsPayload {
  format?: "csv" | "xlsx";
  search?: string;
  channel?: ContactChannel;
  contact_type?: ContactType;
  contactType?: ContactType;
}

export async function downloadContactsExport(payload: ExportContactsPayload = {}): Promise<void> {
  const { blob, filename } = await apiClient.downloadBlob("/api/v1/crm/contacts/export", {
    method: "POST",
    body: {
      format: payload.format || "csv",
      search: payload.search,
      channel: payload.channel,
      contact_type: payload.contactType ?? payload.contact_type,
    },
  });
  const fallback = payload.format === "xlsx" ? "contacts.xlsx" : "contacts.csv";
  triggerBrowserDownload(blob, filename ?? fallback);
}

export function useExportContacts() {
  return useMutation({
    mutationFn: (payload: ExportContactsPayload = {}) => downloadContactsExport(payload),
  });
}
