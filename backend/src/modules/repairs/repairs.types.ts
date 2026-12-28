import { z } from "zod";
import { toIso, toIsoOrNull } from "../../lib/date.utils.js";

export { toIso };

// ---------------------------------------------------------------------------
// Status workflow
//
// intake → diagnostics → approval → in_progress → ready → issued
// `rejected` is a terminal side-exit reachable from any pre-issued status
// (customer declined the quote).
// ---------------------------------------------------------------------------

export const repairStatusSchema = z.enum([
  "intake",
  "waiting_parts",
  "parts_order",
  "ready",
  "issued",
  // Legacy / fallback compatibility
  "diagnostics",
  "approval",
  "in_progress",
  "rejected",
]);

export const repairPrioritySchema = z.enum(["low", "normal", "high", "urgent"]);
export const repairPaymentStatusSchema = z.enum(["unpaid", "invoiced", "partial", "paid"]);

export type RepairStatus = z.infer<typeof repairStatusSchema>;
export type RepairPriority = z.infer<typeof repairPrioritySchema>;
export type RepairPaymentStatus = z.infer<typeof repairPaymentStatusSchema>;

/** Ordered happy path: Принят → Заказ запчастей → Готов → Выдан */
export const REPAIR_STATUS_FLOW: readonly RepairStatus[] = [
  "intake",
  "waiting_parts",
  "ready",
  "issued",
] as const;

/** Allowed transitions between statuses: менеджер может переводить наряд на любой этап степпера без блокировок. */
const ALL_TRANSITION_TARGETS: readonly RepairStatus[] = [
  "intake",
  "diagnostics",
  "approval",
  "waiting_parts",
  "parts_order",
  "in_progress",
  "ready",
  "issued",
  "rejected",
];

const ALLOWED_TRANSITIONS: Record<RepairStatus, readonly RepairStatus[]> = {
  intake: ALL_TRANSITION_TARGETS.filter((s) => s !== "intake"),
  diagnostics: ALL_TRANSITION_TARGETS.filter((s) => s !== "diagnostics"),
  approval: ALL_TRANSITION_TARGETS.filter((s) => s !== "approval"),
  waiting_parts: ALL_TRANSITION_TARGETS.filter((s) => s !== "waiting_parts"),
  parts_order: ALL_TRANSITION_TARGETS.filter((s) => s !== "parts_order"),
  in_progress: ALL_TRANSITION_TARGETS.filter((s) => s !== "in_progress"),
  ready: ALL_TRANSITION_TARGETS.filter((s) => s !== "ready"),
  issued: ALL_TRANSITION_TARGETS.filter((s) => s !== "issued"),
  rejected: ALL_TRANSITION_TARGETS.filter((s) => s !== "rejected"),
};

export function canTransition(from: RepairStatus, to: RepairStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function allowedTransitionsFrom(status: RepairStatus): readonly RepairStatus[] {
  return ALLOWED_TRANSITIONS[status];
}

/** Next status on the happy path, or null at a terminal state. */
export function nextStatus(status: RepairStatus): RepairStatus | null {
  const index = REPAIR_STATUS_FLOW.indexOf(status);
  if (index === -1 || index === REPAIR_STATUS_FLOW.length - 1) return null;
  return REPAIR_STATUS_FLOW[index + 1] ?? null;
}

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

const optionalUuid = z.string().uuid().optional().or(z.literal(""));

export const diagnosticsSchema = z.object({
  findings: z.string().min(1, "Findings are required").max(4000),
  recommended_action: z.string().min(1, "Recommended action is required").max(4000),
  condition_notes: z.string().max(4000).optional().or(z.literal("")),
});

export const additionalContactSchema = z.object({
  name: z.string().min(1, "Имя контакта обязательно").max(200),
  phone: z.string().min(5, "Телефон обязателен").max(30),
  role: z.string().max(100).optional().or(z.literal("")),
});
export type AdditionalContact = z.infer<typeof additionalContactSchema>;

export const createRepairSchema = z.object({
  deal_id: optionalUuid,
  customer_id: optionalUuid,
  customer_name: z.string().min(1, "Customer name is required").max(200),
  customer_phone: z.string().min(5, "Customer phone is required").max(30),
  customer_email: z.string().email("Invalid email").optional().or(z.literal("")),
  additional_contacts: z.array(additionalContactSchema).optional(),
  is_company: z.boolean().optional(),
  company_id: optionalUuid,
  company_name: z.string().max(200).optional().or(z.literal("")),
  company_inn: z.string().optional().or(z.literal("")),
  company_ogrn: z.string().optional().or(z.literal("")),
  company_bik: z.string().optional().or(z.literal("")),
  company_account_number: z.string().optional().or(z.literal("")),
  company_legal_address: z.string().max(300).optional().or(z.literal("")),
  equipment_type: z.string().min(1, "Equipment type is required").max(100),
  equipment_brand: z.string().min(1, "Brand is required").max(100),
  equipment_model: z.string().min(1, "Model is required").max(100),
  equipment_serial: z.string().max(100).optional().or(z.literal("")),
  package_contents: z.string().max(1000).optional().or(z.literal("")),
  package_contents_items: z.array(z.string()).optional(),
  appearance: z.string().max(1000).optional().or(z.literal("")),
  defect_description: z
    .string()
    .max(4000)
    .optional()
    .or(z.literal("")),
  malfunctions: z.array(z.string()).optional(),
  defect_photos: z.array(z.string().url("Each photo must be a URL")).max(20).optional(),
  priority: repairPrioritySchema.default("normal"),
  payment_status: repairPaymentStatusSchema.optional(),
  master_id: optionalUuid,
  master_name: z.string().max(200).optional().or(z.literal("")),
  estimated_cost: z.number().nonnegative("Estimated cost cannot be negative").default(0),
  warranty_days: z.coerce.number().int().min(0).max(3650).optional(),
  is_warranty_repair: z.boolean().optional(),
  notes: z.string().max(4000).optional().or(z.literal("")),
}).superRefine((data, ctx) => {
  const isCompany = Boolean(
    data.is_company ||
    (data.company_inn && data.company_inn.trim()) ||
    (data.company_ogrn && data.company_ogrn.trim()) ||
    (data.company_bik && data.company_bik.trim()) ||
    (data.company_account_number && data.company_account_number.trim()) ||
    (data.company_legal_address && data.company_legal_address.trim())
  );

  if (isCompany && (!data.company_name || !data.company_name.trim())) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Укажите название компании",
      path: ["company_name"],
    });
  }
});

export const equipmentIntakeItemSchema = z.object({
  equipment_type: z.string().min(1, "Тип обязателен").max(100),
  equipment_brand: z.string().min(1, "Бренд обязателен").max(100),
  equipment_model: z.string().min(1, "Модель обязательна").max(100),
  equipment_serial: z.string().max(100).optional().or(z.literal("")),
  package_contents: z.string().max(1000).optional().or(z.literal("")),
  package_contents_items: z.array(z.string()).optional(),
  appearance: z.string().max(1000).optional().or(z.literal("")),
  defect_description: z.string().max(4000).optional().or(z.literal("")),
  malfunctions: z.array(z.string()).optional(),
  defect_photos: z.array(z.string()).optional(),
  estimated_cost: z.number().nonnegative().default(0),
  warranty_days: z.coerce.number().int().min(0).max(3650).optional(),
  is_warranty_repair: z.boolean().optional(),
  priority: repairPrioritySchema.default("normal"),
  master_id: z.string().uuid("master_id must be a UUID").optional().or(z.literal("")),
  master_name: z.string().optional().or(z.literal("")),
  notes: z.string().max(4000).optional().or(z.literal("")),
});
export type EquipmentIntakeItem = z.infer<typeof equipmentIntakeItemSchema>;

export const createBatchRepairSchema = z.object({
  deal_id: optionalUuid,
  customer_id: optionalUuid,
  customer_name: z.string().min(1, "Customer name is required").max(200),
  customer_phone: z.string().min(5, "Customer phone is required").max(30),
  customer_email: z.string().email("Invalid email").optional().or(z.literal("")),
  additional_contacts: z.array(additionalContactSchema).optional(),
  is_company: z.boolean().optional(),
  company_id: optionalUuid,
  company_name: z.string().max(200).optional().or(z.literal("")),
  company_inn: z.string().optional().or(z.literal("")),
  company_ogrn: z.string().optional().or(z.literal("")),
  company_bik: z.string().optional().or(z.literal("")),
  company_account_number: z.string().optional().or(z.literal("")),
  company_legal_address: z.string().max(300).optional().or(z.literal("")),
  equipments: z.array(equipmentIntakeItemSchema).min(1, "Добавьте хотя бы одно оборудование"),
  defect_photos: z.array(z.string()).optional(),
  priority: repairPrioritySchema.default("normal"),
  payment_status: repairPaymentStatusSchema.optional(),
  master_id: optionalUuid,
  master_name: z.string().max(200).optional().or(z.literal("")),
  estimated_cost: z.number().nonnegative().default(0),
  notes: z.string().max(4000).optional().or(z.literal("")),
}).superRefine((data, ctx) => {
  const isCompany = Boolean(
    data.is_company ||
    (data.company_inn && data.company_inn.trim()) ||
    (data.company_ogrn && data.company_ogrn.trim()) ||
    (data.company_bik && data.company_bik.trim()) ||
    (data.company_account_number && data.company_account_number.trim()) ||
    (data.company_legal_address && data.company_legal_address.trim())
  );

  if (isCompany && (!data.company_name || !data.company_name.trim())) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Укажите название компании",
      path: ["company_name"],
    });
  }
});
export type CreateBatchRepairPayload = z.infer<typeof createBatchRepairSchema>;

export interface RepairMasterDTO {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  role: string;
}

export const renameDictionaryItemSchema = z.object({
  name: z.string().min(1, "Наименование не может быть пустым").max(200),
});
export type RenameDictionaryItemPayload = z.infer<typeof renameDictionaryItemSchema>;

export const updateRepairSchema = z.object({
  deal_id: optionalUuid,
  deal_title: z.string().max(300).optional().or(z.literal("")),
  deal_note: z.string().max(4000).optional().or(z.literal("")),
  customer_id: optionalUuid,
  customer_name: z.string().min(1).max(200).optional(),
  customer_phone: z.string().min(5).max(30).optional(),
  customer_email: z.string().email("Invalid email").optional().or(z.literal("")),
  company_id: optionalUuid,
  company_name: z.string().max(200).optional().or(z.literal("")),
  company_inn: z.string().optional().or(z.literal("")),
  additional_contacts: z.array(additionalContactSchema).optional(),
  equipment_type: z.string().min(1).max(100).optional(),
  equipment_brand: z.string().min(1).max(100).optional(),
  equipment_model: z.string().min(1).max(100).optional(),
  equipment_serial: z.string().max(100).optional().or(z.literal("")),
  package_contents: z.string().max(1000).optional().or(z.literal("")),
  package_contents_items: z.array(z.string()).optional(),
  appearance: z.string().max(1000).optional().or(z.literal("")),
  defect_description: z.string().max(4000).optional(),
  malfunctions: z.array(z.string()).optional(),
  priority: repairPrioritySchema.optional(),
  payment_status: repairPaymentStatusSchema.optional(),
  master_id: optionalUuid,
  master_name: z.string().max(200).optional().or(z.literal("")),
  estimated_cost: z.number().nonnegative().optional(),
  final_cost: z.number().nonnegative().optional(),
  warranty_days: z.coerce.number().int().min(0).max(3650).optional(),
  is_warranty_repair: z.boolean().optional(),
  notes: z.string().max(4000).optional().or(z.literal("")),
});

export const createRepairServiceCatalogSchema = z.object({
  name: z.string().min(1, "Name is required").max(200),
  description: z.string().max(2000).optional(),
  default_price: z.number().nonnegative("Price cannot be negative").default(0),
  unit: z.string().max(30).optional(),
  duration_minutes: z.number().int().nonnegative().nullable().optional(),
});
export type CreateRepairServiceCatalogPayload = z.infer<typeof createRepairServiceCatalogSchema>;

export interface RepairServiceCatalogRow {
  id: string;
  tenant_id: string;
  name: string;
  description?: string | null;
  default_price: string;
  unit?: string | null;
  duration_minutes?: number | null;
  created_at: Date | string;
}

export interface RepairServiceCatalogItemDTO {
  id: string;
  name: string;
  description: string;
  defaultPrice: number;
  unit: string;
  durationMinutes: number | null;
  createdAt: string;
}

export const changeStatusSchema = z.object({
  status: repairStatusSchema,
  comment: z.string().max(2000).optional().or(z.literal("")),
  /** Required when moving diagnostics → approval. */
  diagnostics: diagnosticsSchema.optional(),
});

export const changePaymentStatusSchema = z.object({
  payment_status: repairPaymentStatusSchema,
});
export type ChangePaymentStatusPayload = z.infer<typeof changePaymentStatusSchema>;

export const createWorkSchema = z.object({
  description: z.string().min(1, "Description is required").max(500),
  master_id: z.string().uuid("master_id must be a UUID"),
  master_name: z.string().min(1, "Master name is required").max(200),
  quantity: z.number().positive("Quantity must be positive").default(1),
  unit_price: z.number().nonnegative("Unit price cannot be negative").optional(),
  cost: z.number().nonnegative("Cost cannot be negative").optional(),
});

export const createWorksBatchSchema = z.object({
  items: z
    .array(createWorkSchema)
    .min(1, "At least one work item is required")
    .max(100, "Cannot add more than 100 work items at once"),
});

export const updateWorkSchema = createWorkSchema.partial();

export const createPartBaseSchema = z.object({
  warehouse_item_id: z.string().uuid().optional().nullable(),
  name: z.string().min(1, "Part name is required").max(200),
  article: z.string().max(100).optional().or(z.literal("")),
  sku: z.string().max(100).optional().or(z.literal("")),
  quantity: z.number().int().positive("Quantity must be at least 1").default(1),
  retail_price: z.number().nonnegative("Retail price cannot be negative").default(0),
  price: z.number().nonnegative("Price cannot be negative").optional(),
  cost_price: z.number().nonnegative("Cost price cannot be negative").default(0),
  status: z.enum(["used", "reserved", "needs_purchase"]).optional(),
  add_to_purchase_request: z.boolean().optional().default(false),
  save_to_catalog: z.boolean().optional().default(false),
  idempotency_key: z.string().max(100).optional(),
});

export const updatePartSchema = createPartBaseSchema.partial();

export const createPartSchema = z.preprocess(
  (val: unknown) => {
    if (typeof val !== "object" || val === null) return val;
    const obj = val as Record<string, unknown>;
    const copy = { ...obj };
    if (copy.article === undefined && copy.sku !== undefined) {
      copy.article = copy.sku;
    }
    if (copy.retail_price === undefined && copy.price !== undefined) {
      copy.retail_price = copy.price;
    }
    if (typeof copy.quantity === "string") {
      const parsed = parseInt(copy.quantity, 10);
      if (!isNaN(parsed)) copy.quantity = parsed;
    }
    if (typeof copy.retail_price === "string") {
      const parsed = parseFloat(copy.retail_price);
      if (!isNaN(parsed)) copy.retail_price = parsed;
    }
    if (typeof copy.price === "string") {
      const parsed = parseFloat(copy.price);
      if (!isNaN(parsed)) copy.price = parsed;
    }
    if (typeof copy.cost_price === "string") {
      const parsed = parseFloat(copy.cost_price);
      if (!isNaN(parsed)) copy.cost_price = parsed;
    }
    return copy;
  },
  createPartBaseSchema.transform((data) => ({
    warehouse_item_id: data.warehouse_item_id ?? undefined,
    name: data.name.trim(),
    article: (data.article?.trim() || data.sku?.trim() || "Б/А"),
    quantity: data.quantity,
    retail_price: data.retail_price ?? data.price ?? 0,
    cost_price: data.cost_price,
    status: data.status,
    add_to_purchase_request: data.add_to_purchase_request,
    save_to_catalog: data.save_to_catalog,
    idempotency_key: data.idempotency_key,
  })),
);

export const createNoteSchema = z.object({
  content: z.string().min(1, "Note content is required").max(4000),
});

export const createPhotoSchema = z.object({
  url: z.string().url("Photo url must be a valid URL").max(500),
  caption: z.string().max(200).optional().or(z.literal("")),
});

export type CreateRepairPayload = z.infer<typeof createRepairSchema>;
export type UpdateRepairPayload = z.infer<typeof updateRepairSchema>;
export type ChangeStatusPayload = z.infer<typeof changeStatusSchema>;
export type CreateWorkPayload = z.infer<typeof createWorkSchema>;
export type CreateWorksBatchPayload = z.infer<typeof createWorksBatchSchema>;
export type UpdateWorkPayload = z.infer<typeof updateWorkSchema>;
export type CreatePartPayload = z.infer<typeof createPartSchema>;
export type UpdatePartPayload = z.infer<typeof updatePartSchema>;
export type CreateNotePayload = z.infer<typeof createNoteSchema>;
export type CreatePhotoPayload = z.infer<typeof createPhotoSchema>;
export type DiagnosticsPayload = z.infer<typeof diagnosticsSchema>;

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export interface DiagnosticsData {
  performed_at: string;
  performed_by: string;
  findings: string;
  recommended_action: string;
  condition_notes: string;
}

export interface RepairOrderRow {
  id: string;
  tenant_id: string;
  ticket_number: string;
  deal_id: string | null;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  equipment_type: string;
  equipment_brand: string;
  equipment_model: string;
  equipment_serial: string;
  package_contents: string;
  package_contents_items?: string[];
  appearance: string;
  defect_description: string;
  malfunctions?: string[];
  defect_photos: string[];
  additional_contacts?: AdditionalContact[];
  status: RepairStatus;
  payment_status?: string | null;
  priority: RepairPriority;
  master_id: string;
  master_name: string;
  estimated_cost: string;
  final_cost: string | null;
  warranty_days?: number | string | null;
  is_warranty_repair?: boolean | null;
  notes: string;
  diagnostics: DiagnosticsData | null;
  received_at: Date | string;
  completed_at: Date | string | null;
  delivered_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  deal_title?: string | null;
  deal_notes?: string | null;
  deal_budget?: string | number | null;
  deal_stage_name?: string | null;
  deal_payment_status?: string | null;
  paid_amount?: string | number | null;
  deal_paid_amount?: string | number | null;
  company_id?: string | null;
  company_name?: string | null;
  company_inn?: string | null;
  customer_email?: string | null;
}

export interface RepairWorkRow {
  id: string;
  repair_order_id: string;
  description: string;
  master_id: string;
  master_name: string;
  quantity?: number | string;
  unit_price?: number | string;
  cost: string;
  created_at: Date | string;
}

export interface RepairPartRow {
  id: string;
  repair_order_id: string;
  warehouse_item_id?: string | null;
  status?: string | null;
  name: string;
  article: string;
  quantity: number;
  retail_price: string;
  cost_price: string;
  consumed_at?: Date | string | null;
  cost_source?: string | null;
  is_reserved?: boolean;
  created_at: Date | string;
}

export interface RepairPartBatchAllocationDTO {
  batchId: string | null;
  batchNumber: string;
  supplierName: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
}

export interface RepairNoteRow {
  id: string;
  repair_order_id: string;
  author_id: string;
  author_name: string;
  kind: string;
  content: string;
  from_status: string | null;
  to_status: string | null;
  created_at: Date | string;
}

export interface RepairPhotoRow {
  id: string;
  repair_order_id: string;
  url: string;
  caption: string;
  uploaded_by: string;
  created_at: Date | string;
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export interface RepairWorkDTO {
  id: string;
  description: string;
  masterId: string;
  masterName: string;
  quantity: number;
  unitPrice: number;
  cost: number;
  createdAt: string;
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
  /** retailPrice × quantity */
  retailTotal: number;
  /** costPrice × quantity */
  costTotal: number;
  /** retailTotal − costTotal */
  margin: number;
  /** Наценка от себестоимости: (retailTotal − costTotal) / costTotal × 100 */
  markupPercent?: number;
  /** Маржа от цены продажи: (retailTotal − costTotal) / retailTotal × 100 */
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

/** Money breakdown for a repair order. */
export interface RepairTotalsDTO {
  worksTotal: number;
  partsRetailTotal: number;
  partsCostTotal: number;
  grandTotal: number;
  /** grandTotal − partsCostTotal */
  margin: number;
  /** margin ÷ grandTotal, as a percentage rounded to 1 decimal. */
  marginPercent: number;
}

export interface RepairOrderDTO {
  id: string;
  ticketNumber: string;
  dealId: string | null;
  dealTitle?: string | null;
  dealNote?: string | null;
  dealBudget?: number | null;
  dealStageName?: string | null;
  dealPaymentStatus?: RepairPaymentStatus | null;
  paidAmount: number;
  dealPaidAmount: number;
  companyId?: string | null;
  companyName?: string | null;
  companyInn?: string | null;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  equipment: {
    type: string;
    brand: string;
    model: string;
    serialNumber: string;
    packageContents: string;
    packageContentsItems?: string[];
    appearance: string;
  };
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
  warrantyDays: number;
  isWarrantyRepair: boolean;
  notes: string;
  diagnostics: DiagnosticsData | null;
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

// ---------------------------------------------------------------------------
// Mappers
// ---------------------------------------------------------------------------

export function toRepairOrderDTO(row: RepairOrderRow): RepairOrderDTO {
  return {
    id: row.id,
    ticketNumber: row.ticket_number,
    dealId: row.deal_id ?? null,
    dealTitle: row.deal_title ?? null,
    dealNote: row.deal_notes ?? null,
    dealBudget: row.deal_budget !== undefined && row.deal_budget !== null ? Number(row.deal_budget) : null,
    dealStageName: row.deal_stage_name ?? null,
    dealPaymentStatus:
      (row.deal_payment_status as RepairPaymentStatus) ||
      (row.payment_status as RepairPaymentStatus) ||
      "unpaid",
    paidAmount: Math.round(Number(row.paid_amount ?? 0) * 100) / 100,
    dealPaidAmount: Math.round(Number(row.deal_paid_amount ?? row.paid_amount ?? 0) * 100) / 100,
    companyId: row.company_id ?? null,
    companyName: row.company_name ?? null,
    companyInn: row.company_inn ?? null,
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email ?? null,
    equipment: {
      type: row.equipment_type,
      brand: row.equipment_brand,
      model: row.equipment_model,
      serialNumber: row.equipment_serial,
      packageContents: row.package_contents,
      packageContentsItems: Array.isArray(row.package_contents_items) ? row.package_contents_items : [],
      appearance: row.appearance,
    },
    defectDescription: row.defect_description,
    malfunctions: Array.isArray(row.malfunctions) ? row.malfunctions : [],
    defectPhotos: row.defect_photos,
    additionalContacts: Array.isArray(row.additional_contacts) ? row.additional_contacts : [],
    status: row.status,
    paymentStatus: (row.payment_status as RepairPaymentStatus) || (row.status === "issued" ? "paid" : "unpaid"),
    nextStatus: nextStatus(row.status),
    allowedTransitions: [...allowedTransitionsFrom(row.status)],
    priority: row.priority,
    masterId: row.master_id,
    masterName: row.master_name,
    estimatedCost: Number(row.estimated_cost),
    finalCost: row.final_cost === null ? null : Number(row.final_cost),
    warrantyDays: row.warranty_days != null ? Number(row.warranty_days) : 30,
    isWarrantyRepair: Boolean(row.is_warranty_repair ?? false),
    notes: row.notes,
    diagnostics: row.diagnostics,
    receivedAt: toIso(row.received_at),
    completedAt: toIsoOrNull(row.completed_at),
    deliveredAt: toIsoOrNull(row.delivered_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function toRepairWorkDTO(row: RepairWorkRow): RepairWorkDTO {
  const qty = Number(row.quantity ?? 1);
  const cost = Number(row.cost);
  const unitPrice =
    row.unit_price != null ? Number(row.unit_price) : qty > 0 ? cost / qty : cost;
  return {
    id: row.id,
    description: row.description,
    masterId: row.master_id,
    masterName: row.master_name,
    quantity: qty,
    unitPrice: Math.round(unitPrice * 100) / 100,
    cost: cost,
    createdAt: toIso(row.created_at),
  };
}

export function toRepairPartDTO(
  row: RepairPartRow,
  batchAllocations?: RepairPartBatchAllocationDTO[],
): RepairPartDTO {
  const retailPrice = Number(row.retail_price);
  const costPrice = Number(row.cost_price);
  const retailTotal = Math.round(retailPrice * row.quantity * 100) / 100;
  const costTotal = Math.round(costPrice * row.quantity * 100) / 100;
  const margin = Math.round((retailTotal - costTotal) * 100) / 100;
  const markupPercent = costTotal > 0 ? Math.round((margin / costTotal) * 1000) / 10 : 0;
  const marginPercent = retailTotal > 0 ? Math.round((margin / retailTotal) * 1000) / 10 : 0;

  return {
    id: row.id,
    warehouseItemId: row.warehouse_item_id ?? null,
    status: row.status ?? "used",
    name: row.name,
    article: row.article,
    quantity: row.quantity,
    retailPrice,
    costPrice,
    retailTotal,
    costTotal,
    margin,
    markupPercent,
    marginPercent,
    consumedAt: row.consumed_at ? toIso(row.consumed_at) : null,
    costSource: row.cost_source ?? "manual",
    isReserved: Boolean(row.is_reserved),
    batchAllocations: batchAllocations ?? [],
    createdAt: toIso(row.created_at),
  };
}

export function toRepairNoteDTO(
  row: RepairNoteRow & { deal_id?: string | null },
): RepairNoteDTO {
  return {
    id: row.id,
    authorId: row.author_id,
    authorName: row.author_name,
    userId: row.author_id,
    repairId: row.repair_order_id,
    repairOrderId: row.repair_order_id,
    dealId: row.deal_id ?? null,
    kind: row.kind,
    content: row.content,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    createdAt: toIso(row.created_at),
  };
}

export function toRepairPhotoDTO(row: RepairPhotoRow): RepairPhotoDTO {
  return {
    id: row.id,
    url: row.url,
    caption: row.caption,
    uploadedBy: row.uploaded_by,
    createdAt: toIso(row.created_at),
  };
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

export interface DictionaryItemDTO {
  id: string;
  name: string;
  brandId?: string;
  brandName?: string;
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
  orderNotes?: string;
  diagnostics?: DiagnosticsData | null;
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
  courierTotal: number;
  partsTotal: number;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  unbilledAmount: number;
  sameDeal: boolean;
  isCurrent: boolean;
  createdAt: string;
}


/** Sums works and parts into the order's money breakdown. */
export function calculateTotals(
  works: RepairWorkDTO[],
  parts: RepairPartDTO[],
): RepairTotalsDTO {
  const worksTotal = works.reduce((sum, work) => sum + work.cost, 0);
  const partsRetailTotal = parts.reduce((sum, part) => sum + part.retailTotal, 0);
  const partsCostTotal = parts.reduce((sum, part) => sum + part.costTotal, 0);
  const grandTotal = worksTotal + partsRetailTotal;
  const margin = grandTotal - partsCostTotal;

  return {
    worksTotal,
    partsRetailTotal,
    partsCostTotal,
    grandTotal,
    margin,
    marginPercent: grandTotal === 0 ? 0 : Math.round((margin / grandTotal) * 1000) / 10,
  };
}
