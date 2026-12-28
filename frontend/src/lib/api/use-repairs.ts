"use client";

import { useMutation, useQuery, useQueryClient, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { apiClient, triggerBrowserDownload, type ApiClientError, type ApiMeta } from "@/lib/api/apiClient";
import type { RepairStatus, RepairFilterStatus, RepairPriority, RepairPaymentStatus } from "@/lib/repairs/repairs.types";

// ---------------------------------------------------------------------------
// DTOs — mirror backend/src/modules/repairs/repairs.types.ts.
// ---------------------------------------------------------------------------

export type { RepairStatus, RepairFilterStatus, RepairPriority, RepairPaymentStatus };

export interface EquipmentDTO {
  type: string;
  brand: string;
  model: string;
  serialNumber: string;
  packageContents: string;
  packageContentsItems?: string[];
  appearance: string;
}

export interface DiagnosticsDTO {
  performed_at: string;
  performed_by: string;
  findings: string;
  recommended_action: string;
  condition_notes: string;
}

export interface RepairWorkDTO {
  id: string;
  description: string;
  masterId: string;
  masterName: string;
  quantity?: number;
  unitPrice?: number;
  cost: number;
  createdAt: string;
}

export interface RepairPartBatchAllocationDTO {
  batchId: string | null;
  batchNumber: string;
  supplierName: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
}

export interface RepairPartDTO {
  id: string;
  warehouseItemId?: string | null;
  status?: string | null;
  name: string;
  article: string;
  quantity: number;
  retailPrice: number;
  costPrice: number;
  retailTotal: number;
  costTotal: number;
  margin: number;
  markupPercent?: number;
  marginPercent?: number;
  consumedAt?: string | null;
  costSource?: string;
  isReserved?: boolean;
  batchAllocations?: RepairPartBatchAllocationDTO[];
  createdAt: string;
}

export interface RepairNoteDTO {
  id: string;
  authorId: string;
  authorName: string;
  userId?: string;
  repairId?: string;
  repairOrderId?: string;
  dealId?: string | null;
  kind: string;
  content: string;
  fromStatus: string | null;
  toStatus: string | null;
  createdAt: string;
}

export interface RepairPhotoDTO {
  id: string;
  url: string;
  caption: string;
  uploadedBy: string;
  createdAt: string;
}

export interface RepairTotalsDTO {
  worksTotal: number;
  partsRetailTotal: number;
  partsCostTotal: number;
  grandTotal: number;
  margin: number;
  marginPercent: number;
}

export interface ClientLookupDealDTO {
  id: string;
  title: string;
  description: string;
  budget: number;
  currency: string;
  stageId: string;
  stageName: string;
  stageColor: string;
  pipelineId: string;
  pipelineName: string;
  createdAt: string;
  ownerName: string | null;
}

export interface ClientMessengerSourceDTO {
  channel: "telegram" | "whatsapp" | "max" | "crm";
  name: string;
  username?: string;
  avatarUrl?: string;
  phone?: string;
  isVerified?: boolean;
}

export interface ExistingContactDTO {
  contactId: string | null;
  fullName: string;
  phone?: string | null;
  email?: string | null;
  companyId?: string | null;
  companyName?: string | null;
  repairsCount: number;
  activeDealsCount: number;
  matchedBy?: "phone" | "name" | null;
}

export interface ClientLookupCandidateDTO {
  id: string;
  firstName: string;
  lastName: string;
  middleName: string;
  fullName: string;
  phone: string;
  additionalPhones: string[];
  matchedPhone: string;
  email: string | null;
  companyId: string | null;
  companyName: string | null;
  matchKind: "exact" | "substring" | "subsequence" | "unordered";
  score: number;
}

export interface ClientLookupCompanyContactDTO {
  id: string;
  firstName: string;
  lastName: string;
  middleName: string;
  fullName: string;
  phone: string;
  email: string | null;
}

export interface ClientLookupCompanyCandidateDTO {
  id: string;
  name: string;
  inn: string;
  ogrn: string;
  bik: string;
  accountNumber: string;
  legalAddress: string;
  phone: string;
  email: string;
  contacts: ClientLookupCompanyContactDTO[];
}

export interface ClientLookupResultDTO {
  found: boolean;
  client: {
    id: string;
    firstName: string;
    lastName: string;
    middleName: string;
    phone: string;
    email: string | null;
    companyId: string | null;
    companyName: string | null;
  } | null;
  company: {
    id: string;
    name: string;
    inn: string;
    ogrn: string;
    bik: string;
    accountNumber: string;
    legalAddress: string;
  } | null;
  activeDeals: ClientLookupDealDTO[];
  candidates?: ClientLookupCandidateDTO[];
  companyCandidates?: ClientLookupCompanyCandidateDTO[];
  suggestedName?: string | null;
  suggestedSource?: "telegram" | "whatsapp" | "max" | "crm" | null;
  sources?: ClientMessengerSourceDTO[];
  channelsChecked?: string[];
  messengerLookupStatus?: "idle" | "searching" | "found" | "not_found";
  repairsCount?: number;
  existsInCrm?: boolean;
  existingContact?: ExistingContactDTO | null;
}

export interface AdditionalContact {
  name: string;
  phone: string;
  role?: string;
}

export interface DictionaryItemDTO {
  id: string;
  name: string;
  brandName?: string;
  brandId?: string;
}

export interface ServiceDictionariesDTO {
  types: DictionaryItemDTO[];
  brands: DictionaryItemDTO[];
  models: DictionaryItemDTO[];
  accessories: DictionaryItemDTO[];
  malfunctions: DictionaryItemDTO[];
  categories?: DictionaryItemDTO[];
}

export interface EquipmentHistoryWorkDTO {
  id: string;
  description: string;
  quantity?: number;
  unitPrice?: number;
  cost: number;
  masterName: string;
}

export interface EquipmentHistoryPartDTO {
  id: string;
  name: string;
  article: string;
  quantity: number;
  retailPrice: number;
  total: number;
  status: string;
}

export interface EquipmentHistoryNoteDTO {
  id: string;
  authorName: string;
  kind: string;
  content: string;
  fromStatus: string | null;
  toStatus: string | null;
  createdAt: string;
}

export interface EquipmentHistoryItemDTO {
  id: string;
  ticketNumber: string;
  receivedAt: string;
  completedAt: string | null;
  deliveredAt: string | null;
  status: string;
  paymentStatus?: RepairPaymentStatus | string;
  warrantyDays?: number;
  isWarrantyRepair?: boolean;
  defectDescription: string;
  malfunctions: string[];
  estimatedCost: number;
  finalCost: number | null;
  worksTotal?: number;
  partsRetailTotal?: number;
  effectiveTotal?: number;
  paidAmount?: number;
  unpaidAmount?: number;
  partsCostTotal?: number;
  margin?: number;
  marginPercent?: number;
  visitNumber?: number;
  daysSincePreviousDelivery?: number | null;
  isRepeatWithinWarranty?: boolean;
  repairDurationDays?: number | null;
  masterName: string;
  dealId?: string | null;
  dealTitle?: string | null;
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string;
  customerCompanyName?: string | null;
  equipmentType?: string;
  equipmentBrand?: string;
  equipmentModel?: string;
  equipmentSerial?: string;
  orderNotes?: string;
  diagnostics?: DiagnosticsDTO | null;
  works?: EquipmentHistoryWorkDTO[];
  parts?: EquipmentHistoryPartDTO[];
  notes?: EquipmentHistoryNoteDTO[];
}

export type EquipmentGroupKind = "serial" | "client_model";

export interface EquipmentRegistryUnitDTO {
  equipmentKey: string;
  groupKind: EquipmentGroupKind;
  equipmentType: string;
  equipmentBrand: string;
  equipmentModel: string;
  equipmentSerial: string;
  visitsCount: number;
  issuedVisitsCount: number;
  activeVisitsCount: number;
  rejectedVisitsCount: number;
  warrantyRepairsCount: number;
  repeatWithinWarrantyCount: number;
  firstReceivedAt: string;
  lastReceivedAt: string;
  lastDeliveredAt: string | null;
  lastOrderId: string;
  lastTicketNumber: string;
  lastStatus: string;
  lastPaymentStatus: string;
  lastDefectDescription: string;
  lastMalfunctions: string[];
  lastWorksSummary: string;
  lastMasterName: string;
  daysSincePreviousDelivery: number | null;
  activeWarrantyUntil: string | null;
  isUnderWarranty: boolean;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerCompanyName: string | null;
  ownersCount: number;
  previousOwners: string[];
  worksTotal: number;
  partsRetailTotal: number;
  ltvTotal: number;
  paidTotal: number;
  unpaidTotal: number;
  avgRepairDays: number | null;
  partsCostTotal?: number;
  margin?: number;
  marginPercent?: number;
}

export interface EquipmentHistoryLogItemDTO extends EquipmentHistoryItemDTO {
  equipmentKey: string;
  groupKind: EquipmentGroupKind;
  equipmentType: string;
  equipmentBrand: string;
  equipmentModel: string;
  equipmentSerial: string;
  worksCount: number;
  partsCount: number;
  worksSummary: string;
  partsSummary: string;
}

export interface EquipmentHistoryKpiMetaDTO {
  total: number;
  limit: number;
  offset: number;
  uniqueUnitsCount: number;
  unitsWithRepeatsCount: number;
  totalRepairsCount: number;
  issuedRepairsCount: number;
  activeRepairsCount: number;
  repeatWarrantyCount: number;
  totalLtv: number;
  totalWorks: number;
  totalPartsRetail: number;
  totalPaid: number;
  totalUnpaid: number;
  avgRepairDays: number | null;
  avgCheck: number;
  canViewMargin: boolean;
}

export interface EquipmentUnitHistorySummaryDTO {
  visitsCount: number;
  repeatWarrantyCount: number;
  warrantyRepairsCount: number;
  ltvTotal: number;
  worksTotal: number;
  partsRetailTotal: number;
  paidTotal: number;
  unpaidTotal: number;
  avgRepairDays: number | null;
  activeWarrantyUntil: string | null;
  isUnderWarranty: boolean;
  partsCostTotal?: number;
  margin?: number;
  marginPercent?: number;
}

export interface EquipmentUnitHistoryResultDTO {
  found: boolean;
  equipmentKey: string;
  groupKind: EquipmentGroupKind;
  equipment: {
    type: string;
    brand: string;
    model: string;
    serial: string;
    packageContents: string[];
  } | null;
  customer: {
    id: string;
    name: string;
    phone: string;
    email?: string | null;
    company?: {
      id: string;
      name: string;
      inn: string;
      ogrn: string;
      bik: string;
      accountNumber: string;
      legalAddress: string;
    } | null;
  } | null;
  ownersCount: number;
  previousOwners: string[];
  summary: EquipmentUnitHistorySummaryDTO;
  historyCount: number;
  history: EquipmentHistoryItemDTO[];
}

export interface EquipmentHistoryQueryParams {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  status?: string;
  paymentStatus?: RepairPaymentStatus;
  equipmentType?: string;
  equipmentBrand?: string;
  masterId?: string;
  serialMode?: "all" | "with_serial" | "without_serial";
  onlyRepeat?: boolean;
  onlyWarranty?: boolean;
  onlyDebt?: boolean;
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDir?: "asc" | "desc";
}

export interface EquipmentSearchSerialResultDTO {
  found: boolean;
  equipment: {
    type: string;
    brand: string;
    model: string;
    serial: string;
    packageContents: string[];
  } | null;
  customer: {
    id: string;
    name: string;
    phone: string;
    email?: string | null;
    company?: {
      id: string;
      name: string;
      inn: string;
      ogrn: string;
      bik: string;
      accountNumber: string;
      legalAddress: string;
    } | null;
  } | null;
  historyCount: number;
  history: EquipmentHistoryItemDTO[];
}

export interface RepairOrderDTO {
  id: string;
  ticketNumber: string;
  dealId?: string | null;
  dealTitle?: string | null;
  dealNote?: string | null;
  dealBudget?: number | null;
  dealStageName?: string | null;
  dealPaymentStatus?: RepairPaymentStatus | null;
  paidAmount?: number;
  dealPaidAmount?: number;
  companyId?: string | null;
  companyName?: string | null;
  companyInn?: string | null;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  equipment: EquipmentDTO;
  defectDescription: string;
  malfunctions?: string[];
  defectPhotos: string[];
  additionalContacts?: AdditionalContact[];
  status: RepairStatus;
  paymentStatus: RepairPaymentStatus;
  nextStatus: RepairStatus | null;
  allowedTransitions: RepairStatus[];
  priority: RepairPriority;
  masterId: string;
  masterName: string;
  estimatedCost: number;
  finalCost: number | null;
  warrantyDays?: number;
  isWarrantyRepair?: boolean;
  notes: string;
  diagnostics: DiagnosticsDTO | null;
  receivedAt: string;
  completedAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RepairOrderDetailDTO extends RepairOrderDTO {
  works: RepairWorkDTO[];
  parts: RepairPartDTO[];
  notes_log: RepairNoteDTO[];
  photos: RepairPhotoDTO[];
  totals: RepairTotalsDTO;
}

export interface RepairsListResult {
  items: RepairOrderDTO[];
  total: number;
  limit: number;
  offset: number;
  inProgressCount?: number;
  readyCount?: number;
  paidAmount?: number;
  paidCount?: number;
  unpaidAmount?: number;
  unpaidCount?: number;
}

export interface RepairsQueryParams {
  dealId?: string;
  status?: RepairStatus | "active";
  paymentStatus?: RepairPaymentStatus;
  priority?: RepairPriority;
  masterId?: string;
  customerId?: string;
  search?: string;
  limit?: number;
  offset?: number;
  sort?: string;
  order?: "asc" | "desc";
}

export interface EquipmentIntakeItem {
  equipment_type: string;
  equipment_brand: string;
  equipment_model: string;
  equipment_serial?: string;
  package_contents?: string;
  package_contents_items?: string[];
  appearance?: string;
  defect_description?: string;
  malfunctions?: string[];
  defect_photos?: string[];
  estimated_cost?: number;
  warranty_days?: number;
  is_warranty_repair?: boolean;
}

export interface CreateBatchRepairPayload {
  customer_id?: string;
  customer_name: string;
  customer_phone: string;
  customer_email?: string;
  additional_contacts?: AdditionalContact[];
  company_id?: string;
  company_name?: string;
  company_inn?: string;
  company_ogrn?: string;
  company_bik?: string;
  company_account_number?: string;
  company_legal_address?: string;
  deal_id?: string;
  priority?: RepairPriority;
  payment_status?: RepairPaymentStatus;
  master_id?: string;
  master_name?: string;
  estimated_cost?: number;
  warranty_days?: number;
  is_warranty_repair?: boolean;
  notes?: string;
  equipments: EquipmentIntakeItem[];
}

export interface CreateRepairPayload {
  deal_id?: string;
  customer_id?: string;
  customer_name: string;
  customer_phone: string;
  customer_email?: string;
  additional_contacts?: AdditionalContact[];
  company_id?: string;
  company_name?: string;
  company_inn?: string;
  company_ogrn?: string;
  company_bik?: string;
  company_account_number?: string;
  company_legal_address?: string;
  equipment_type: string;
  equipment_brand: string;
  equipment_model: string;
  equipment_serial?: string;
  package_contents?: string;
  package_contents_items?: string[];
  appearance?: string;
  defect_description?: string;
  malfunctions?: string[];
  defect_photos?: string[];
  priority?: RepairPriority;
  payment_status?: RepairPaymentStatus;
  master_id?: string;
  master_name?: string;
  estimated_cost?: number;
  warranty_days?: number;
  is_warranty_repair?: boolean;
  notes?: string;
}

export interface RepairServiceCatalogItemDTO {
  id: string;
  name: string;
  description?: string;
  defaultPrice: number;
  unit?: string;
  durationMinutes?: number | null;
  createdAt: string;
}

export interface UpdateRepairPayload {
  deal_id?: string;
  deal_title?: string;
  deal_note?: string;
  customer_id?: string;
  customer_name?: string;
  customer_phone?: string;
  customer_email?: string;
  company_id?: string;
  company_name?: string;
  company_inn?: string;
  additional_contacts?: AdditionalContact[];
  equipment_type?: string;
  equipment_brand?: string;
  equipment_model?: string;
  equipment_serial?: string;
  package_contents?: string;
  package_contents_items?: string[];
  appearance?: string;
  defect_description?: string;
  malfunctions?: string[];
  priority?: RepairPriority;
  payment_status?: RepairPaymentStatus;
  master_id?: string;
  master_name?: string;
  estimated_cost?: number;
  final_cost?: number;
  warranty_days?: number;
  is_warranty_repair?: boolean;
  notes?: string;
}

export interface ChangeStatusPayload {
  status: RepairStatus;
  comment?: string;
  diagnostics?: {
    findings: string;
    recommended_action: string;
    condition_notes?: string;
  };
}

export interface CreateWorkPayload {
  description: string;
  master_id: string;
  master_name: string;
  quantity?: number;
  unit_price?: number;
  cost?: number;
}

export interface CreateWorksBatchPayload {
  items: CreateWorkPayload[];
}

export interface CreateWorksBatchResult {
  items: RepairWorkDTO[];
  addedCount: number;
  mergedCount: number;
}

export interface UpdateWorkPayload {
  description?: string;
  master_id?: string;
  master_name?: string;
  quantity?: number;
  unit_price?: number;
  cost?: number;
}

export interface CreatePartPayload {
  warehouse_item_id?: string;
  status?: string;
  name: string;
  article?: string;
  sku?: string;
  quantity?: number;
  retail_price: number;
  price?: number;
  cost_price?: number;
  add_to_purchase_request?: boolean;
  save_to_catalog?: boolean;
  idempotency_key?: string;
}

export interface UpdatePartPayload {
  name?: string;
  article?: string;
  quantity?: number;
  retail_price?: number;
  cost_price?: number;
}

export interface CreateNotePayload {
  content: string;
}

export interface CreatePhotoPayload {
  url: string;
  caption?: string;
}

const BASE_PATH = "/api/v1/repairs";

export const DEFAULT_PAGE_SIZE = 25;

// ---------------------------------------------------------------------------
// Query keys
// ---------------------------------------------------------------------------

export const repairKeys = {
  all: ["repairs"] as const,
  lists: () => ["repairs", "list"] as const,
  list: (params: RepairsQueryParams) => ["repairs", "list", params] as const,
  detail: (id: string) => ["repairs", "detail", id] as const,
  totals: (id: string) => ["repairs", "totals", id] as const,
  works: (id: string) => ["repairs", "works", id] as const,
  parts: (id: string) => ["repairs", "parts", id] as const,
  notes: (id: string) => ["repairs", "notes", id] as const,
  photos: (id: string) => ["repairs", "photos", id] as const,
  clientLookup: (params: { phone?: string; query?: string; companyQuery?: string }) =>
    ["repairs", "client-lookup", params] as const,
  dictionaries: ["repairs", "dictionaries"] as const,
  servicesCatalog: ["repairs", "services-catalog"] as const,
  equipmentHistoryAll: ["repairs", "equipment", "history"] as const,
  equipmentHistory: (serial: string) => ["repairs", "equipment", "history", serial] as const,
  equipmentRegistry: (params: EquipmentHistoryQueryParams) =>
    ["repairs", "equipment", "history", "registry", params] as const,
  equipmentLog: (params: EquipmentHistoryQueryParams) =>
    ["repairs", "equipment", "history", "log", params] as const,
  equipmentUnit: (equipmentKey: string) =>
    ["repairs", "equipment", "history", "unit", equipmentKey] as const,
};

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export function useRepairs(
  params: RepairsQueryParams = {},
  options?: { enabled?: boolean },
): UseQueryResult<RepairsListResult, ApiClientError> {
  const limit = params.limit ?? DEFAULT_PAGE_SIZE;
  const offset = params.offset ?? 0;

  return useQuery<RepairsListResult, ApiClientError>({
    queryKey: repairKeys.list({ ...params, limit, offset }),
    queryFn: async () => {
      const res = await apiClient.get<RepairOrderDTO[]>(BASE_PATH, {
        query: {
          deal_id: params.dealId,
          status: params.status,
          payment_status: params.paymentStatus,
          priority: params.priority,
          master_id: params.masterId,
          customer_id: params.customerId,
          search: params.search,
          limit,
          offset,
          sort_by: params.sort,
          sort_dir: params.order,
        },
      });

      const meta: ApiMeta = res.meta ?? {};

      return {
        items: res.data,
        total: typeof meta.total === "number" ? meta.total : res.data.length,
        limit: typeof meta.limit === "number" ? meta.limit : limit,
        offset: typeof meta.offset === "number" ? meta.offset : offset,
        inProgressCount: typeof meta.inProgressCount === "number" ? meta.inProgressCount : undefined,
        readyCount: typeof meta.readyCount === "number" ? meta.readyCount : undefined,
        paidAmount: typeof meta.paidAmount === "number" ? meta.paidAmount : undefined,
        paidCount: typeof meta.paidCount === "number" ? meta.paidCount : undefined,
        unpaidAmount: typeof meta.unpaidAmount === "number" ? meta.unpaidAmount : undefined,
        unpaidCount: typeof meta.unpaidCount === "number" ? meta.unpaidCount : undefined,
      };
    },
    enabled: options?.enabled ?? true,
    placeholderData: (previous) => previous,
  });
}

export function useRepair(id: string | null): UseQueryResult<RepairOrderDetailDTO, ApiClientError> {
  return useQuery<RepairOrderDetailDTO, ApiClientError>({
    queryKey: repairKeys.detail(id ?? ""),
    queryFn: async () => {
      const res = await apiClient.get<RepairOrderDetailDTO>(`${BASE_PATH}/${id ?? ""}`);
      return res.data;
    },
    enabled: id !== null && id.length > 0,
  });
}

export function useRepairTotals(id: string | null): UseQueryResult<RepairTotalsDTO, ApiClientError> {
  return useQuery<RepairTotalsDTO, ApiClientError>({
    queryKey: repairKeys.totals(id ?? ""),
    queryFn: async () => {
      const res = await apiClient.get<RepairTotalsDTO>(`${BASE_PATH}/${id ?? ""}/totals`);
      return res.data;
    },
    enabled: id !== null && id.length > 0,
  });
}

export function useRepairWorks(id: string | null): UseQueryResult<RepairWorkDTO[], ApiClientError> {
  return useQuery<RepairWorkDTO[], ApiClientError>({
    queryKey: repairKeys.works(id ?? ""),
    queryFn: async () => {
      const res = await apiClient.get<RepairWorkDTO[]>(`${BASE_PATH}/${id ?? ""}/works`);
      return res.data;
    },
    enabled: id !== null && id.length > 0,
  });
}

export function useRepairParts(id: string | null): UseQueryResult<RepairPartDTO[], ApiClientError> {
  return useQuery<RepairPartDTO[], ApiClientError>({
    queryKey: repairKeys.parts(id ?? ""),
    queryFn: async () => {
      const res = await apiClient.get<RepairPartDTO[]>(`${BASE_PATH}/${id ?? ""}/parts`);
      return res.data;
    },
    enabled: id !== null && id.length > 0,
  });
}

export function useRepairNotes(id: string | null): UseQueryResult<RepairNoteDTO[], ApiClientError> {
  return useQuery<RepairNoteDTO[], ApiClientError>({
    queryKey: repairKeys.notes(id ?? ""),
    queryFn: async () => {
      const res = await apiClient.get<RepairNoteDTO[]>(`${BASE_PATH}/${id ?? ""}/notes`);
      return res.data;
    },
    enabled: id !== null && id.length > 0,
  });
}

export function useRepairPhotos(id: string | null): UseQueryResult<RepairPhotoDTO[], ApiClientError> {
  return useQuery<RepairPhotoDTO[], ApiClientError>({
    queryKey: repairKeys.photos(id ?? ""),
    queryFn: async () => {
      const res = await apiClient.get<RepairPhotoDTO[]>(`${BASE_PATH}/${id ?? ""}/photos`);
      return res.data;
    },
    enabled: id !== null && id.length > 0,
  });
}

export function useRepairClientLookup(params: {
  phone?: string;
  query?: string;
  companyQuery?: string;
  enabled?: boolean;
}): UseQueryResult<ClientLookupResultDTO, ApiClientError> {
  const phone = params.phone?.trim() ?? "";
  const query = (params.query ?? "").trim().replace(/\s+/g, " ");
  const companyQuery = (params.companyQuery ?? "").trim().replace(/\s+/g, " ");
  const isEnabled =
    (params.enabled ?? true) &&
    (phone.replace(/\D/g, "").length >= 3 || query.length >= 2 || companyQuery.length >= 2);

  return useQuery<ClientLookupResultDTO, ApiClientError>({
    queryKey: repairKeys.clientLookup({ phone, query, companyQuery }),
    queryFn: async () => {
      const searchParams = new URLSearchParams();
      if (phone) searchParams.set("phone", phone);
      if (query) searchParams.set("query", query);
      if (companyQuery) searchParams.set("company_query", companyQuery);
      const res = await apiClient.get<ClientLookupResultDTO>(`${BASE_PATH}/client-lookup?${searchParams.toString()}`);
      return res.data;
    },
    enabled: isEnabled,
    staleTime: 30_000,
  });
}

export const dictionaryKeys = {
  all: ["dictionaries"] as const,
  brands: () => ["dictionaries", "brands"] as const,
  brandModels: (brandId?: string) => ["dictionaries", "brands", brandId, "models"] as const,
};

export function useRepairDictionaries(): UseQueryResult<ServiceDictionariesDTO, ApiClientError> {
  return useQuery<ServiceDictionariesDTO, ApiClientError>({
    queryKey: repairKeys.dictionaries,
    queryFn: async () => {
      const res = await apiClient.get<ServiceDictionariesDTO>(`${BASE_PATH}/dictionaries`);
      return res.data;
    },
    staleTime: 60_000,
  });
}

export interface RepairMasterDTO {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  role: string;
}

export function useRepairMasters(): UseQueryResult<RepairMasterDTO[], ApiClientError> {
  return useQuery<RepairMasterDTO[], ApiClientError>({
    queryKey: [...repairKeys.all, "masters"],
    queryFn: async () => {
      const res = await apiClient.get<RepairMasterDTO[]>(`${BASE_PATH}/masters`);
      return res.data;
    },
    staleTime: 30_000,
  });
}

export function useBrands(): UseQueryResult<DictionaryItemDTO[], ApiClientError> {
  return useQuery<DictionaryItemDTO[], ApiClientError>({
    queryKey: dictionaryKeys.brands(),
    queryFn: async () => {
      const res = await apiClient.get<DictionaryItemDTO[]>("/api/v1/dictionaries/brands");
      return res.data;
    },
    staleTime: 60_000,
  });
}

export function useBrandModels(brandId?: string): UseQueryResult<DictionaryItemDTO[], ApiClientError> {
  const isEnabled = Boolean(brandId && brandId.trim().length > 0);
  return useQuery<DictionaryItemDTO[], ApiClientError>({
    queryKey: dictionaryKeys.brandModels(brandId),
    queryFn: async () => {
      if (!brandId) return [];
      const res = await apiClient.get<DictionaryItemDTO[]>(`/api/v1/dictionaries/brands/${brandId}/models`);
      return res.data;
    },
    enabled: isEnabled,
    staleTime: 60_000,
  });
}

export function useCreateBrand(): UseMutationResult<
  DictionaryItemDTO,
  ApiClientError,
  { name: string }
> {
  const queryClient = useQueryClient();
  return useMutation<DictionaryItemDTO, ApiClientError, { name: string }>({
    mutationFn: async ({ name }) => {
      const res = await apiClient.post<DictionaryItemDTO>("/api/v1/dictionaries/brands", { name });
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: dictionaryKeys.brands() });
      void queryClient.invalidateQueries({ queryKey: repairKeys.dictionaries });
    },
  });
}

export function useCreateBrandModel(): UseMutationResult<
  DictionaryItemDTO,
  ApiClientError,
  { brandId: string; name: string }
> {
  const queryClient = useQueryClient();
  return useMutation<DictionaryItemDTO, ApiClientError, { brandId: string; name: string }>({
    mutationFn: async ({ brandId, name }) => {
      const res = await apiClient.post<DictionaryItemDTO>(`/api/v1/dictionaries/brands/${brandId}/models`, { name });
      return res.data;
    },
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: dictionaryKeys.brandModels(variables.brandId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.dictionaries });
    },
  });
}

export function useRepairServicesCatalog(
  enabled = true,
): UseQueryResult<RepairServiceCatalogItemDTO[], ApiClientError> {
  return useQuery<RepairServiceCatalogItemDTO[], ApiClientError>({
    queryKey: repairKeys.servicesCatalog,
    queryFn: async () => {
      const res = await apiClient.get<RepairServiceCatalogItemDTO[]>(`${BASE_PATH}/catalog/services`);
      return res.data;
    },
    staleTime: 60_000,
    enabled,
  });
}

export function useAddRepairServiceToCatalog(): UseMutationResult<
  RepairServiceCatalogItemDTO,
  ApiClientError,
  { name: string; description?: string; default_price?: number; unit?: string; duration_minutes?: number | null }
> {
  const queryClient = useQueryClient();

  return useMutation<
    RepairServiceCatalogItemDTO,
    ApiClientError,
    { name: string; description?: string; default_price?: number; unit?: string; duration_minutes?: number | null }
  >({
    mutationFn: async (payload) => {
      const res = await apiClient.post<RepairServiceCatalogItemDTO>(`${BASE_PATH}/catalog/services`, payload);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.servicesCatalog });
      void queryClient.invalidateQueries({ queryKey: ["services"] });
    },
  });
}

export function useDeleteRepairServiceFromCatalog(): UseMutationResult<
  { success: boolean },
  ApiClientError,
  string
> {
  const queryClient = useQueryClient();

  return useMutation<{ success: boolean }, ApiClientError, string>({
    mutationFn: async (id: string) => {
      const res = await apiClient.delete<{ success: boolean }>(`${BASE_PATH}/catalog/services/${id}`);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.servicesCatalog });
    },
  });
}

export function useSearchEquipmentBySerial(serial: string): UseQueryResult<EquipmentSearchSerialResultDTO, ApiClientError> {
  const trimmed = serial.trim();
  const isEnabled = trimmed.length >= 3;

  return useQuery<EquipmentSearchSerialResultDTO, ApiClientError>({
    queryKey: repairKeys.equipmentHistory(trimmed),
    queryFn: async () => {
      const res = await apiClient.get<EquipmentSearchSerialResultDTO>(
        `${BASE_PATH}/equipment/search-serial?serial=${encodeURIComponent(trimmed)}`,
      );
      return res.data;
    },
    enabled: isEnabled,
    staleTime: 30_000,
  });
}

function buildEquipmentHistoryApiQuery(
  params: EquipmentHistoryQueryParams,
): Record<string, string | number | boolean | undefined> {
  return {
    search: params.search || undefined,
    date_from: params.dateFrom || undefined,
    date_to: params.dateTo || undefined,
    status: params.status && params.status !== "all" ? params.status : undefined,
    payment_status: params.paymentStatus || undefined,
    equipment_type: params.equipmentType || undefined,
    equipment_brand: params.equipmentBrand || undefined,
    master_id: params.masterId || undefined,
    serial_mode: params.serialMode && params.serialMode !== "all" ? params.serialMode : undefined,
    only_repeat: params.onlyRepeat ? true : undefined,
    only_warranty: params.onlyWarranty ? true : undefined,
    only_debt: params.onlyDebt ? true : undefined,
    limit: params.limit ?? DEFAULT_PAGE_SIZE,
    offset: params.offset ?? 0,
    sort_by: params.sortBy || undefined,
    sort_dir: params.sortDir || undefined,
  };
}

export function useEquipmentRegistry(
  params: EquipmentHistoryQueryParams,
  options?: { enabled?: boolean },
): UseQueryResult<{ items: EquipmentRegistryUnitDTO[]; meta: EquipmentHistoryKpiMetaDTO }, ApiClientError> {
  return useQuery<{ items: EquipmentRegistryUnitDTO[]; meta: EquipmentHistoryKpiMetaDTO }, ApiClientError>({
    queryKey: repairKeys.equipmentRegistry(params),
    queryFn: async () => {
      const res = await apiClient.get<EquipmentRegistryUnitDTO[]>(`${BASE_PATH}/equipment/registry`, {
        query: buildEquipmentHistoryApiQuery(params),
      });
      const rawMeta = (res.meta ?? {}) as Partial<EquipmentHistoryKpiMetaDTO>;
      return {
        items: res.data,
        meta: {
          total: rawMeta.total ?? res.data.length,
          limit: rawMeta.limit ?? (params.limit ?? DEFAULT_PAGE_SIZE),
          offset: rawMeta.offset ?? (params.offset ?? 0),
          uniqueUnitsCount: rawMeta.uniqueUnitsCount ?? 0,
          unitsWithRepeatsCount: rawMeta.unitsWithRepeatsCount ?? 0,
          totalRepairsCount: rawMeta.totalRepairsCount ?? 0,
          issuedRepairsCount: rawMeta.issuedRepairsCount ?? 0,
          activeRepairsCount: rawMeta.activeRepairsCount ?? 0,
          repeatWarrantyCount: rawMeta.repeatWarrantyCount ?? 0,
          totalLtv: rawMeta.totalLtv ?? 0,
          totalWorks: rawMeta.totalWorks ?? 0,
          totalPartsRetail: rawMeta.totalPartsRetail ?? 0,
          totalPaid: rawMeta.totalPaid ?? 0,
          totalUnpaid: rawMeta.totalUnpaid ?? 0,
          avgRepairDays: rawMeta.avgRepairDays ?? null,
          avgCheck: rawMeta.avgCheck ?? 0,
          canViewMargin: Boolean(rawMeta.canViewMargin),
        },
      };
    },
    enabled: options?.enabled ?? true,
    staleTime: 30_000,
  });
}

export function useEquipmentHistoryLog(
  params: EquipmentHistoryQueryParams,
  options?: { enabled?: boolean },
): UseQueryResult<{ items: EquipmentHistoryLogItemDTO[]; meta: EquipmentHistoryKpiMetaDTO }, ApiClientError> {
  return useQuery<{ items: EquipmentHistoryLogItemDTO[]; meta: EquipmentHistoryKpiMetaDTO }, ApiClientError>({
    queryKey: repairKeys.equipmentLog(params),
    queryFn: async () => {
      const res = await apiClient.get<EquipmentHistoryLogItemDTO[]>(`${BASE_PATH}/equipment/log`, {
        query: buildEquipmentHistoryApiQuery(params),
      });
      const rawMeta = (res.meta ?? {}) as Partial<EquipmentHistoryKpiMetaDTO>;
      return {
        items: res.data,
        meta: {
          total: rawMeta.total ?? res.data.length,
          limit: rawMeta.limit ?? (params.limit ?? DEFAULT_PAGE_SIZE),
          offset: rawMeta.offset ?? (params.offset ?? 0),
          uniqueUnitsCount: rawMeta.uniqueUnitsCount ?? 0,
          unitsWithRepeatsCount: rawMeta.unitsWithRepeatsCount ?? 0,
          totalRepairsCount: rawMeta.totalRepairsCount ?? 0,
          issuedRepairsCount: rawMeta.issuedRepairsCount ?? 0,
          activeRepairsCount: rawMeta.activeRepairsCount ?? 0,
          repeatWarrantyCount: rawMeta.repeatWarrantyCount ?? 0,
          totalLtv: rawMeta.totalLtv ?? 0,
          totalWorks: rawMeta.totalWorks ?? 0,
          totalPartsRetail: rawMeta.totalPartsRetail ?? 0,
          totalPaid: rawMeta.totalPaid ?? 0,
          totalUnpaid: rawMeta.totalUnpaid ?? 0,
          avgRepairDays: rawMeta.avgRepairDays ?? null,
          avgCheck: rawMeta.avgCheck ?? 0,
          canViewMargin: Boolean(rawMeta.canViewMargin),
        },
      };
    },
    enabled: options?.enabled ?? true,
    staleTime: 30_000,
  });
}

export function useEquipmentUnitHistory(
  equipmentKey: string | null,
): UseQueryResult<EquipmentUnitHistoryResultDTO, ApiClientError> {
  const trimmed = (equipmentKey ?? "").trim();
  return useQuery<EquipmentUnitHistoryResultDTO, ApiClientError>({
    queryKey: repairKeys.equipmentUnit(trimmed),
    queryFn: async () => {
      const res = await apiClient.get<EquipmentUnitHistoryResultDTO>(`${BASE_PATH}/equipment/unit-history`, {
        query: { equipment_key: trimmed },
      });
      return res.data;
    },
    enabled: trimmed.length > 0,
    staleTime: 30_000,
  });
}

export async function downloadEquipmentHistoryCsv(
  mode: "units" | "log",
  params: EquipmentHistoryQueryParams,
): Promise<void> {
  const { blob, filename } = await apiClient.downloadBlob(`${BASE_PATH}/equipment/export`, {
    query: {
      ...buildEquipmentHistoryApiQuery(params),
      mode,
    },
  });
  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerBrowserDownload(blob, filename ?? `equipment-history-${mode}-${dateStamp}.csv`);
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export function useCreateRepair(): UseMutationResult<RepairOrderDTO, ApiClientError, CreateRepairPayload> {
  const queryClient = useQueryClient();

  return useMutation<RepairOrderDTO, ApiClientError, CreateRepairPayload>({
    mutationFn: async (payload) => {
      const res = await apiClient.post<RepairOrderDTO>(BASE_PATH, payload);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: ["companies"] });
      void queryClient.invalidateQueries({ queryKey: ["contacts"] });
    },
  });
}

export function useCreateBatchRepair(): UseMutationResult<RepairOrderDTO[], ApiClientError, CreateBatchRepairPayload> {
  const queryClient = useQueryClient();

  return useMutation<RepairOrderDTO[], ApiClientError, CreateBatchRepairPayload>({
    mutationFn: async (payload) => {
      const res = await apiClient.post<RepairOrderDTO[]>(`${BASE_PATH}/batch`, payload);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: ["companies"] });
      void queryClient.invalidateQueries({ queryKey: ["contacts"] });
    },
  });
}

export function useAddRepairDictionaryItem(): UseMutationResult<
  { id: string; name: string; brandId?: string; brandName?: string },
  ApiClientError,
  { category: string; name: string; brand_name?: string; brand_id?: string }
> {
  const queryClient = useQueryClient();

  return useMutation<
    { id: string; name: string; brandId?: string; brandName?: string },
    ApiClientError,
    { category: string; name: string; brand_name?: string; brand_id?: string }
  >({
    mutationFn: async ({ category, name, brand_name, brand_id }) => {
      const res = await apiClient.post<{ id: string; name: string; brandId?: string; brandName?: string }>(
        `${BASE_PATH}/dictionaries/${category}`,
        {
          name,
          brand_name,
          brand_id,
        },
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.dictionaries });
      void queryClient.invalidateQueries({ queryKey: dictionaryKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["warehouse", "brands"] });
      void queryClient.invalidateQueries({ queryKey: ["warehouse", "categories"] });
    },
  });
}

export function useRenameRepairDictionaryItem(): UseMutationResult<
  { id: string; name: string },
  ApiClientError,
  { category: string; id: string; name: string }
> {
  const queryClient = useQueryClient();

  return useMutation<{ id: string; name: string }, ApiClientError, { category: string; id: string; name: string }>({
    mutationFn: async ({ category, id, name }) => {
      const res = await apiClient.patch<{ id: string; name: string }>(`${BASE_PATH}/dictionaries/${category}/${id}`, {
        name,
      });
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.dictionaries });
      void queryClient.invalidateQueries({ queryKey: dictionaryKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["warehouse", "brands"] });
      void queryClient.invalidateQueries({ queryKey: ["warehouse", "categories"] });
      void queryClient.invalidateQueries({ queryKey: ["warehouse", "items"] });
      void queryClient.invalidateQueries({ queryKey: ["warehouse", "models"] });
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
    },
  });
}

export function useDeleteRepairDictionaryItem(): UseMutationResult<
  { success: boolean; id: string },
  ApiClientError,
  { category: string; id: string }
> {
  const queryClient = useQueryClient();

  return useMutation<{ success: boolean; id: string }, ApiClientError, { category: string; id: string }>({
    mutationFn: async ({ category, id }) => {
      const res = await apiClient.delete<{ success: boolean; id: string }>(`${BASE_PATH}/dictionaries/${category}/${id}`);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.dictionaries });
      void queryClient.invalidateQueries({ queryKey: dictionaryKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["warehouse", "brands"] });
      void queryClient.invalidateQueries({ queryKey: ["warehouse", "categories"] });
      void queryClient.invalidateQueries({ queryKey: ["warehouse", "items"] });
      void queryClient.invalidateQueries({ queryKey: ["warehouse", "models"] });
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
    },
  });
}

export function useUpdateRepair(): UseMutationResult<RepairOrderDTO, ApiClientError, { id: string; payload: UpdateRepairPayload }> {
  const queryClient = useQueryClient();

  return useMutation<RepairOrderDTO, ApiClientError, { id: string; payload: UpdateRepairPayload }>({
    mutationFn: async ({ id, payload }) => {
      const res = await apiClient.patch<RepairOrderDTO>(`${BASE_PATH}/${id}`, payload);
      return res.data;
    },
    onSuccess: (order) => {
      queryClient.setQueryData(repairKeys.detail(order.id), (old: RepairOrderDetailDTO | undefined) => {
        if (!old) return old;
        return { ...old, ...order };
      });
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(order.id) });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: ["contacts"] });
      if (order.customerId) {
        void queryClient.invalidateQueries({ queryKey: ["contacts", order.customerId, "deals-history"] });
      }
    },
  });
}

export function useDeleteRepair(): UseMutationResult<void, ApiClientError, string> {
  const queryClient = useQueryClient();

  return useMutation<void, ApiClientError, string>({
    mutationFn: async (id) => {
      await apiClient.delete(`${BASE_PATH}/${id}`);
    },
    onSuccess: (_, id) => {
      queryClient.removeQueries({ queryKey: repairKeys.detail(id) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useChangeRepairStatus(): UseMutationResult<RepairOrderDTO, ApiClientError, { id: string; payload: ChangeStatusPayload }> {
  const queryClient = useQueryClient();

  return useMutation<RepairOrderDTO, ApiClientError, { id: string; payload: ChangeStatusPayload }>({
    mutationFn: async ({ id, payload }) => {
      const res = await apiClient.patch<RepairOrderDTO>(`${BASE_PATH}/${id}/status`, payload);
      return res.data;
    },
    onSuccess: (order) => {
      queryClient.setQueryData(repairKeys.detail(order.id), (old: RepairOrderDetailDTO | undefined) => {
        if (!old) return old;
        return { ...old, ...order };
      });
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(order.id) });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: ["contacts"] });
      if (order.customerId) {
        void queryClient.invalidateQueries({ queryKey: ["contacts", order.customerId, "deals-history"] });
      }
    },
  });
}

export function useUpdateRepairPaymentStatus(): UseMutationResult<
  RepairOrderDTO,
  ApiClientError,
  { id: string; paymentStatus: RepairPaymentStatus }
> {
  const queryClient = useQueryClient();

  return useMutation<RepairOrderDTO, ApiClientError, { id: string; paymentStatus: RepairPaymentStatus }>({
    mutationFn: async ({ id, paymentStatus }) => {
      const res = await apiClient.patch<RepairOrderDTO>(`${BASE_PATH}/${id}/payment-status`, {
        payment_status: paymentStatus,
      });
      return res.data;
    },
    onSuccess: (order) => {
      queryClient.setQueryData(repairKeys.detail(order.id), (old: RepairOrderDetailDTO | undefined) => {
        if (!old) return old;
        return { ...old, ...order };
      });
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(order.id) });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: ["contacts"] });
      if (order.customerId) {
        void queryClient.invalidateQueries({ queryKey: ["contacts", order.customerId, "deals-history"] });
      }
    },
  });
}

export function useCreateWork(): UseMutationResult<RepairWorkDTO, ApiClientError, { orderId: string; payload: CreateWorkPayload }> {
  const queryClient = useQueryClient();

  return useMutation<RepairWorkDTO, ApiClientError, { orderId: string; payload: CreateWorkPayload }>({
    mutationFn: async ({ orderId, payload }) => {
      const res = await apiClient.post<RepairWorkDTO>(`${BASE_PATH}/${orderId}/works`, payload);
      return res.data;
    },
    onSuccess: (work, variables) => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.works(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.totals(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.equipmentHistoryAll });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useCreateWorksBatch(): UseMutationResult<
  CreateWorksBatchResult,
  ApiClientError,
  { orderId: string; payload: CreateWorksBatchPayload }
> {
  const queryClient = useQueryClient();

  return useMutation<
    CreateWorksBatchResult,
    ApiClientError,
    { orderId: string; payload: CreateWorksBatchPayload }
  >({
    mutationFn: async ({ orderId, payload }) => {
      const res = await apiClient.post<RepairWorkDTO[]>(`${BASE_PATH}/${orderId}/works/batch`, payload);
      const meta = (res.meta ?? {}) as Record<string, unknown>;
      const addedCount = typeof meta.addedCount === "number" ? meta.addedCount : res.data.length;
      const mergedCount = typeof meta.mergedCount === "number" ? meta.mergedCount : 0;
      return {
        items: res.data,
        addedCount,
        mergedCount,
      };
    },
    onSuccess: (_, variables) => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.works(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.totals(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: repairKeys.equipmentHistoryAll });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useUpdateWork(): UseMutationResult<RepairWorkDTO, ApiClientError, { orderId: string; workId: string; payload: UpdateWorkPayload }> {
  const queryClient = useQueryClient();

  return useMutation<RepairWorkDTO, ApiClientError, { orderId: string; workId: string; payload: UpdateWorkPayload }>({
    mutationFn: async ({ orderId, workId, payload }) => {
      const res = await apiClient.patch<RepairWorkDTO>(`${BASE_PATH}/${orderId}/works/${workId}`, payload);
      return res.data;
    },
    onSuccess: (work, variables) => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.works(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.totals(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.equipmentHistoryAll });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useDeleteWork(): UseMutationResult<{ id: string; deleted: boolean }, ApiClientError, { orderId: string; workId: string }> {
  const queryClient = useQueryClient();

  return useMutation<{ id: string; deleted: boolean }, ApiClientError, { orderId: string; workId: string }>({
    mutationFn: async ({ orderId, workId }) => {
      const res = await apiClient.delete<{ id: string; deleted: boolean }>(`${BASE_PATH}/${orderId}/works/${workId}`);
      return res.data ?? { id: workId, deleted: true };
    },
    onSuccess: (_, variables) => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.works(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.totals(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: repairKeys.equipmentHistoryAll });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useCreatePart(): UseMutationResult<RepairPartDTO, ApiClientError, { orderId: string; payload: CreatePartPayload }> {
  const queryClient = useQueryClient();

  return useMutation<RepairPartDTO, ApiClientError, { orderId: string; payload: CreatePartPayload }>({
    mutationFn: async ({ orderId, payload }) => {
      const res = await apiClient.post<RepairPartDTO>(`${BASE_PATH}/${orderId}/parts`, payload);
      return res.data;
    },
    onSuccess: (_, variables) => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.parts(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.totals(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: repairKeys.equipmentHistoryAll });
      void queryClient.invalidateQueries({ queryKey: ["warehouse"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useUpdatePart(): UseMutationResult<RepairPartDTO, ApiClientError, { orderId: string; partId: string; payload: UpdatePartPayload }> {
  const queryClient = useQueryClient();

  return useMutation<RepairPartDTO, ApiClientError, { orderId: string; partId: string; payload: UpdatePartPayload }>({
    mutationFn: async ({ orderId, partId, payload }) => {
      const res = await apiClient.patch<RepairPartDTO>(`${BASE_PATH}/${orderId}/parts/${partId}`, payload);
      return res.data;
    },
    onSuccess: (_, variables) => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.parts(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.totals(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: repairKeys.equipmentHistoryAll });
      void queryClient.invalidateQueries({ queryKey: ["warehouse"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useDeletePart(): UseMutationResult<{ id: string; deleted: boolean }, ApiClientError, { orderId: string; partId: string }> {
  const queryClient = useQueryClient();

  return useMutation<{ id: string; deleted: boolean }, ApiClientError, { orderId: string; partId: string }>({
    mutationFn: async ({ orderId, partId }) => {
      const res = await apiClient.delete<{ id: string; deleted: boolean }>(`${BASE_PATH}/${orderId}/parts/${partId}`);
      return res.data ?? { id: partId, deleted: true };
    },
    onSuccess: (_, variables) => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.parts(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.totals(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: repairKeys.equipmentHistoryAll });
      void queryClient.invalidateQueries({ queryKey: ["warehouse"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useCreateNote(): UseMutationResult<RepairNoteDTO, ApiClientError, { orderId: string; payload: CreateNotePayload }> {
  const queryClient = useQueryClient();

  return useMutation<RepairNoteDTO, ApiClientError, { orderId: string; payload: CreateNotePayload }>({
    mutationFn: async ({ orderId, payload }) => {
      const res = await apiClient.post<RepairNoteDTO>(`${BASE_PATH}/${orderId}/notes`, payload);
      return res.data;
    },
    onSuccess: (data, variables) => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.notes(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.equipmentHistoryAll });
      if (data?.dealId) {
        void queryClient.invalidateQueries({ queryKey: ["notes", "list", "deal", data.dealId] });
      }
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
    },
  });
}

export const useCreateRepairNote = useCreateNote;

export function useDeleteRepairNote(): UseMutationResult<
  { id: string; deleted: boolean },
  ApiClientError,
  { orderId: string; noteId: string }
> {
  const queryClient = useQueryClient();

  return useMutation<
    { id: string; deleted: boolean },
    ApiClientError,
    { orderId: string; noteId: string }
  >({
    mutationFn: async ({ orderId, noteId }) => {
      const res = await apiClient.delete<{ id: string; deleted: boolean }>(
        `${BASE_PATH}/${orderId}/notes/${noteId}`,
      );
      return res.data;
    },
    onSuccess: (_, variables) => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.notes(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.equipmentHistoryAll });
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
    },
  });
}

export function useCreatePhoto(): UseMutationResult<RepairPhotoDTO, ApiClientError, { orderId: string; payload: CreatePhotoPayload }> {
  const queryClient = useQueryClient();

  return useMutation<RepairPhotoDTO, ApiClientError, { orderId: string; payload: CreatePhotoPayload }>({
    mutationFn: async ({ orderId, payload }) => {
      const res = await apiClient.post<RepairPhotoDTO>(`${BASE_PATH}/${orderId}/photos`, payload);
      return res.data;
    },
    onSuccess: (_, variables) => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.photos(variables.orderId) });
      void queryClient.invalidateQueries({ queryKey: repairKeys.detail(variables.orderId) });
    },
  });
}

// ---------------------------------------------------------------------------
// Batch Operations
// ---------------------------------------------------------------------------

export interface BatchUpdateStatusResult {
  updated: number;
  ids: string[];
  errors: { id: string; error: string }[];
}

export type BatchRepairScopePayload = {
  mode?: "ids" | "all";
  ids?: string[];
  excluded_ids?: string[];
  filters?: Record<string, unknown>;
};

export function useBatchUpdateRepairStatus(): UseMutationResult<
  BatchUpdateStatusResult,
  ApiClientError,
  BatchRepairScopePayload & { status: RepairStatus; comment?: string }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.post<BatchUpdateStatusResult>(`${BASE_PATH}/batch-status`, payload);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useBatchUpdateRepairPaymentStatus(): UseMutationResult<
  { updated: number; ids: string[] },
  ApiClientError,
  BatchRepairScopePayload & { paymentStatus: RepairPaymentStatus }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ paymentStatus, ...scope }) => {
      const res = await apiClient.post<{ updated: number; ids: string[] }>(`${BASE_PATH}/batch-payment-status`, {
        ...scope,
        payment_status: paymentStatus,
      });
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useBatchDeleteRepairs(): UseMutationResult<
  { count: number; ids: string[] },
  ApiClientError,
  BatchRepairScopePayload
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.post<{ count: number; ids: string[] }>(`${BASE_PATH}/batch-delete`, payload);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: repairKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export interface DealActDTO {
  id: string;
  ticketNumber: string;
  dealId: string | null;
  equipmentType: string;
  equipmentBrand: string;
  equipmentModel: string;
  equipmentSerial: string;
  customerName: string;
  customerPhone: string;
  status: string;
  paymentStatus: string;
  worksTotal: number;
  courierTotal?: number;
  partsTotal: number;
  totalAmount: number;
  paidAmount?: number;
  remainingAmount?: number;
  unbilledAmount?: number;
  sameDeal?: boolean;
  isCurrent: boolean;
  createdAt: string;
}

export function useDealActs(repairOrderId: string | null): UseQueryResult<DealActDTO[], ApiClientError> {
  return useQuery<DealActDTO[], ApiClientError>({
    queryKey: ["repairs", repairOrderId, "deal-acts"],
    queryFn: async () => {
      if (!repairOrderId) return [];
      const res = await apiClient.get<DealActDTO[]>(`${BASE_PATH}/${repairOrderId}/deal-acts`);
      return res.data;
    },
    enabled: Boolean(repairOrderId),
  });
}

export { useCompanyInnLookup, type CompanyInnLookupResult } from "./use-companies";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function repairFullName(ticket: RepairOrderDTO): string {
  return `${ticket.customerName} (${ticket.customerPhone})`;
}
