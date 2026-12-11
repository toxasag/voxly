"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Wrench,
  User,
  Package,
  Loader2,
  Camera,
  Flag,
  X,
  Smartphone,
  Tag,
  Layers,
  Cpu,
  Bug,
  History,
  Copy,
  Trash2,
} from "lucide-react";
import { createRepairSchema, type CreateRepairPayload } from "@/schemas/repair.schema";
import { useCurrentUser } from "@/lib/auth/use-auth";
import { useTeamMembers } from "@/lib/api/use-team";
import { useDeal } from "@/lib/api/use-deals";
import {
  useRepairDictionaries,
  useRepairMasters,
  useSearchEquipmentBySerial,
  type CreateBatchRepairPayload,
  type EquipmentIntakeItem,
  type EquipmentSearchSerialResultDTO,
  type ServiceDictionariesDTO,
} from "@/lib/api/use-repairs";
import { Sheet, SheetHeader, SheetContent } from "@/components/ui/sheet";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { toast } from "sonner";
import type { RepairTicket } from "@/lib/repairs/repairs.types";
import { formatPhone } from "@/lib/utils/phone";
import { RepairClientSection } from "./RepairClientSection";
import { DictionarySelectField } from "./DictionarySelectField";
import { EquipmentRepairHistorySheet } from "./EquipmentRepairHistorySheet";
import { cn } from "@/lib/utils";

export interface EquipmentCardItem {
  id: string;
  equipment_type: string;
  equipment_brand: string;
  equipment_model: string;
  equipment_serial: string;
  package_contents: string;
  package_contents_items: string[];
  appearance: string;
  malfunctions: string[];
  defect_description: string;
  estimated_cost: number;
  warranty_days: number;
  is_warranty_repair: boolean;
}

function createEmptyEquipment(): EquipmentCardItem {
  return {
    id:
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `eq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    equipment_type: "",
    equipment_brand: "",
    equipment_model: "",
    equipment_serial: "",
    package_contents: "",
    package_contents_items: [],
    appearance: "",
    malfunctions: [],
    defect_description: "",
    estimated_cost: 0,
    warranty_days: 30,
    is_warranty_repair: false,
  };
}

function serializeIntakeSnapshot(
  values: Partial<CreateRepairPayload>,
  equipments: EquipmentCardItem[],
  photoCount: number,
): string {
  return JSON.stringify({
    deal_id: (values.deal_id ?? "").trim(),
    customer_id: (values.customer_id ?? "").trim(),
    customer_name: (values.customer_name ?? "").trim(),
    customer_phone: (values.customer_phone ?? "").trim(),
    customer_email: (values.customer_email ?? "").trim(),
    additional_contacts: values.additional_contacts ?? [],
    is_company: Boolean(values.is_company),
    company_id: (values.company_id ?? "").trim(),
    company_name: (values.company_name ?? "").trim(),
    company_inn: (values.company_inn ?? "").trim(),
    company_ogrn: (values.company_ogrn ?? "").trim(),
    company_bik: (values.company_bik ?? "").trim(),
    company_account_number: (values.company_account_number ?? "").trim(),
    company_legal_address: (values.company_legal_address ?? "").trim(),
    priority: values.priority ?? "normal",
    notes: (values.notes ?? "").trim(),
    equipments: equipments.map((eq) => ({
      equipment_type: eq.equipment_type.trim(),
      equipment_brand: eq.equipment_brand.trim(),
      equipment_model: eq.equipment_model.trim(),
      equipment_serial: eq.equipment_serial.trim(),
      package_contents: eq.package_contents.trim(),
      package_contents_items: eq.package_contents_items,
      appearance: eq.appearance.trim(),
      malfunctions: eq.malfunctions,
      defect_description: eq.defect_description.trim(),
      estimated_cost: Number(eq.estimated_cost || 0),
      warranty_days: Number(eq.warranty_days ?? 30),
      is_warranty_repair: Boolean(eq.is_warranty_repair),
    })),
    photoCount,
  });
}

interface EquipmentCardProps {
  item: EquipmentCardItem;
  index: number;
  total: number;
  onCopy: () => void;
  onRemove: () => void;
  onChange: (updated: EquipmentCardItem) => void;
  dictionaries: ServiceDictionariesDTO;
  onOpenHistory: (serial: string) => void;
  onCustomerFound?: (customer: NonNullable<EquipmentSearchSerialResultDTO["customer"]>, serial: string) => void;
  errors?: Record<string, string>;
}

function EquipmentCard({
  item,
  index,
  total,
  onCopy,
  onRemove,
  onChange,
  dictionaries,
  onOpenHistory,
  onCustomerFound,
  errors = {},
}: EquipmentCardProps) {
  // Интеллектуальный поиск оборудования по серийному номеру с дебаунсом 300мс
  const [debouncedSerial, setDebouncedSerial] = useState(item.equipment_serial);
  const lastAppliedCustomerSerialRef = useRef<string>("");

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSerial(item.equipment_serial.trim());
    }, 300);
    return () => clearTimeout(handler);
  }, [item.equipment_serial]);

  const serialSearchQuery = useSearchEquipmentBySerial(debouncedSerial);
  const searchResult = serialSearchQuery.data;

  // Автозаполнение формы при обнаружении оборудования по серийному номеру
  useEffect(() => {
    if (searchResult && searchResult.found && searchResult.equipment) {
      const eq = searchResult.equipment;
      const updates: Partial<EquipmentCardItem> = {};

      if (eq.type && !item.equipment_type) updates.equipment_type = eq.type;
      if (eq.brand && !item.equipment_brand) updates.equipment_brand = eq.brand;
      if (eq.model && !item.equipment_model) updates.equipment_model = eq.model;
      if (eq.packageContents && eq.packageContents.length > 0 && item.package_contents_items.length === 0) {
        updates.package_contents_items = eq.packageContents;
        updates.package_contents = eq.packageContents.join(", ");
      }

      if (Object.keys(updates).length > 0) {
        onChange({ ...item, ...updates });
      }
    }
  }, [searchResult, item, onChange]);

  // Автоподстановка последнего клиента при нахождении устройства по серийному номеру
  useEffect(() => {
    if (debouncedSerial.length < 3) {
      lastAppliedCustomerSerialRef.current = "";
      return;
    }
    if (
      searchResult?.found &&
      searchResult.customer &&
      lastAppliedCustomerSerialRef.current !== debouncedSerial
    ) {
      lastAppliedCustomerSerialRef.current = debouncedSerial;
      onCustomerFound?.(searchResult.customer, debouncedSerial);
    }
  }, [debouncedSerial, searchResult, onCustomerFound]);

  // Находим id выбранного бренда для каскадной фильтрации моделей
  const selectedBrandId = useMemo(() => {
    if (!item.equipment_brand) return undefined;
    const target = item.equipment_brand.trim().toLowerCase();
    const found = dictionaries.brands.find((b) => {
      const label = typeof b === "string" ? b : b?.name ?? "";
      return label.trim().toLowerCase() === target;
    });
    return typeof found === "object" && found !== null ? found.id : undefined;
  }, [dictionaries.brands, item.equipment_brand]);

  return (
    <fieldset className="space-y-3.5 rounded-lg border border-[#e5e5e5] p-4 bg-slate-50/50 shadow-2xs relative">
      <div className="flex items-center justify-between border-b border-[#e5e5e5] pb-2.5">
        <legend className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 px-1">
          <Package className="h-3.5 w-3.5 text-[#4a38f5]" />
          <span>Оборудование {total > 1 ? `#${index + 1}` : ""}</span>
        </legend>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onCopy}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-[#4a38f5] hover:text-[#4a38f5] transition-colors shadow-2xs"
            title="Копировать оборудование (сохраняет тип, бренд, модель, неисправности; серийный номер пуст)"
          >
            <Copy className="h-3.5 w-3.5 text-[#4a38f5]" />
            <span>Копировать</span>
          </button>
          {total > 1 && (
            <button
              type="button"
              onClick={onRemove}
              className="p-1 rounded-[6px] text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
              title="Удалить оборудование"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Тип и Бренд */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
        <DictionarySelectField
          label="Тип оборудования"
          required
          icon={Smartphone}
          category="type"
          mode="single"
          placeholder="Выберите тип..."
          items={dictionaries.types}
          value={item.equipment_type}
          onChange={(val) => onChange({ ...item, equipment_type: val as string })}
          error={errors.equipment_type}
        />

        <DictionarySelectField
          label="Бренд"
          required
          icon={Tag}
          category="brand"
          mode="single"
          placeholder="Выберите бренд..."
          items={dictionaries.brands}
          value={item.equipment_brand}
          onChange={(val) => {
            const nextBrand = (val as string) || "";
            const isDifferent = nextBrand.trim().toLowerCase() !== item.equipment_brand.trim().toLowerCase();
            onChange({
              ...item,
              equipment_brand: nextBrand,
              equipment_model: isDifferent ? "" : item.equipment_model,
            });
          }}
          error={errors.equipment_brand}
        />
      </div>

      {/* Модель и Серийный номер */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <DictionarySelectField
          label="Модель"
          required
          icon={Layers}
          category="model"
          brandName={item.equipment_brand}
          brandId={selectedBrandId}
          mode="single"
          placeholder={item.equipment_brand ? "Выберите модель..." : "Сначала выберите бренд"}
          items={dictionaries.models}
          value={item.equipment_model}
          onChange={(val) => onChange({ ...item, equipment_model: val as string })}
          error={errors.equipment_model}
        />

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-slate-700">Серийный номер</label>
            {serialSearchQuery.isFetching && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Loader2 className="h-3 w-3 animate-spin text-[#4a38f5]" />
                Поиск...
              </span>
            )}
          </div>
          <div className="relative">
            <input
              type="text"
              placeholder="R58N90L2AX"
              value={item.equipment_serial}
              onChange={(e) => onChange({ ...item, equipment_serial: e.target.value })}
              className="h-9 w-full rounded-lg border border-[#e5e5e5] bg-white px-3 text-xs font-mono tabular-nums text-[#111111] placeholder:text-slate-400 focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
            />
          </div>

          {/* Кнопка истории ремонтов */}
          {searchResult && searchResult.historyCount > 0 && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => onOpenHistory(item.equipment_serial)}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#4a38f5]/30 bg-[#4a38f5]/5 px-2.5 py-1 text-xs font-medium text-[#4a38f5] hover:bg-[#4a38f5]/10 transition-colors"
              >
                <History className="h-3.5 w-3.5" />
                История ремонта (найдено {searchResult.historyCount})
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Комплектация (мультиселект с чипами) */}
      <div>
        <DictionarySelectField
          label="Комплектация"
          icon={Cpu}
          category="accessory"
          mode="multi"
          placeholder="Выберите или добавьте комплектующие (Обойма, 2 АКБ, Кейс)..."
          items={dictionaries.accessories}
          value={item.package_contents_items}
          onChange={(val) => {
            const arr = val as string[];
            onChange({
              ...item,
              package_contents_items: arr,
              package_contents: arr.join(", "),
            });
          }}
        />
      </div>

      {/* Внешний вид */}
      <div className="space-y-1">
        <label className="text-xs font-medium text-slate-700">Внешний вид</label>
        <input
          type="text"
          placeholder="Например: Б/У, потертости корпуса, без видимых повреждений..."
          value={item.appearance}
          onChange={(e) => onChange({ ...item, appearance: e.target.value })}
          className="h-9 w-full rounded-lg border border-[#e5e5e5] bg-white px-3 text-xs text-[#111111] placeholder:text-slate-400 focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
        />
      </div>

      {/* Заявленные неисправности */}
      <div className="space-y-3 rounded-lg border border-[#e5e5e5] p-3.5 bg-white shadow-2xs mt-2">
        <DictionarySelectField
          label="Заявленные неисправности"
          required
          icon={Bug}
          category="malfunction"
          mode="multi"
          placeholder="Выберите неисправности (Не включается, Не стреляет, Залитие)..."
          items={dictionaries.malfunctions}
          value={item.malfunctions}
          onChange={(val) => {
            const arr = val as string[];
            const updates: Partial<EquipmentCardItem> = { malfunctions: arr };
            if (!item.defect_description) {
              updates.defect_description = arr.join(", ");
            }
            onChange({ ...item, ...updates });
          }}
          error={errors.malfunctions}
        />

        <div className="space-y-1">
          <label className="text-xs text-slate-600">Дополнительное описание неисправности</label>
          <textarea
            rows={2}
            placeholder="Подробности со слов клиента..."
            value={item.defect_description}
            onChange={(e) => onChange({ ...item, defect_description: e.target.value })}
            className="w-full rounded-lg border border-[#e5e5e5] bg-white py-2 px-3 text-xs text-[#111111] placeholder:text-slate-400 resize-none focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#f0f0f0]">
          <button
            type="button"
            role="switch"
            aria-checked={item.is_warranty_repair}
            onClick={() => onChange({ ...item, is_warranty_repair: !item.is_warranty_repair })}
            className="inline-flex items-center gap-2 text-xs text-[#111111] cursor-pointer select-none"
          >
            <span
              className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors duration-150 ${
                item.is_warranty_repair
                  ? "border-[#4a38f5] bg-[#4a38f5]"
                  : "border-[#d0d0d0] bg-[#e5e5e5]"
              }`}
            >
              <span
                className={`inline-block h-3 w-3 rounded-full bg-white shadow-2xs transition-transform duration-150 ${
                  item.is_warranty_repair ? "translate-x-3.5" : "translate-x-0.5"
                }`}
              />
            </span>
            <span>Гарантийный ремонт</span>
          </button>

          <div className="inline-flex items-center gap-2">
            <label className="text-xs text-[#666666]">Гарантия, дн.:</label>
            <input
              type="number"
              min={0}
              max={3650}
              value={item.warranty_days}
              onChange={(e) => {
                const parsed = parseInt(e.target.value, 10);
                onChange({
                  ...item,
                  warranty_days: Number.isFinite(parsed) && parsed >= 0 ? Math.min(parsed, 3650) : 0,
                });
              }}
              className="h-7 w-20 rounded-[8px] border border-[#e5e5e5] bg-white px-2 text-xs font-mono tabular-nums text-[#111111] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
            />
          </div>
        </div>
      </div>
    </fieldset>
  );
}

export interface InitialRepairEquipment {
  type: string;
  brand: string;
  model: string;
  serial: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  isWarrantyRepair?: boolean;
}

export interface RepairIntakeModalProps {
  open: boolean;
  onClose: () => void;
  // Поддерживает и одиночный, и пакетный CreateRepairPayload
  onSubmit: (payload: CreateRepairPayload & { equipments?: EquipmentIntakeItem[] }, photos: File[]) => void | Promise<void>;
  initialCustomerId?: string;
  initialDealId?: string | null;
  initialEquipment?: InitialRepairEquipment | null;
  copyFromTicket?: RepairTicket | null;
  isSubmitting?: boolean;
}

export function RepairIntakeModal({
  open,
  onClose,
  onSubmit,
  initialCustomerId,
  initialDealId,
  initialEquipment,
  copyFromTicket,
  isSubmitting = false,
}: RepairIntakeModalProps) {
  const { data: initialDeal } = useDeal(initialDealId ?? null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([]);
  const [isHistorySheetOpen, setIsHistorySheetOpen] = useState(false);
  const [historySerial, setHistorySerial] = useState<string>("");

  // Список карточек оборудования (мульти-приёмка)
  const [equipments, setEquipments] = useState<EquipmentCardItem[]>([createEmptyEquipment()]);
  const [equipmentErrors, setEquipmentErrors] = useState<Record<string, Record<string, string>>>({});
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);

  const baselineSnapshotRef = useRef<string | null>(null);
  const appliedDealIdRef = useRef<string | null>(null);
  const equipmentsRef = useRef<EquipmentCardItem[]>(equipments);
  const photosCountRef = useRef<number>(photos.length);
  const isSubmittingRef = useRef<boolean>(isSubmitting);

  useEffect(() => {
    equipmentsRef.current = equipments;
  }, [equipments]);

  useEffect(() => {
    photosCountRef.current = photos.length;
  }, [photos.length]);

  useEffect(() => {
    isSubmittingRef.current = isSubmitting;
  }, [isSubmitting]);

  const currentUser = useCurrentUser();
  const mastersQuery = useRepairMasters();
  const teamQuery = useTeamMembers();

  // Список мастеров: только активные сотрудники компании (status === 'active')
  const teamMembers = useMemo(() => {
    if (mastersQuery.data && mastersQuery.data.length > 0) {
      return mastersQuery.data;
    }
    const members = teamQuery.data?.members ?? [];
    return members
      .filter((m) => m.status === "active" && m.role !== "viewer")
      .map((m) => ({
        id: m.id,
        fullName: m.fullName,
        email: m.email,
        phone: m.phone,
        role: m.role,
      }));
  }, [mastersQuery.data, teamQuery.data]);

  const dictionariesQuery = useRepairDictionaries();
  const dictionaries: ServiceDictionariesDTO = dictionariesQuery.data ?? {
    types: [],
    brands: [],
    models: [],
    accessories: [],
    malfunctions: [],
  };

  const form = useForm<CreateRepairPayload>({
    resolver: zodResolver(createRepairSchema),
    defaultValues: {
      deal_id: "",
      customer_id: "",
      customer_name: "",
      customer_phone: "",
      customer_email: "",
      additional_contacts: [],
      is_company: false,
      company_id: "",
      company_name: "",
      company_inn: "",
      company_ogrn: "",
      company_bik: "",
      company_account_number: "",
      company_legal_address: "",
      equipment_type: "",
      equipment_brand: "",
      equipment_model: "",
      equipment_serial: "",
      package_contents: "",
      package_contents_items: [],
      appearance: "",
      defect_description: "",
      malfunctions: [],
      defect_photos: [],
      priority: "normal",
      master_id: "",
      master_name: "",
      estimated_cost: 0,
      notes: "",
    },
    mode: "onChange",
  });

  const selectedMasterId = form.watch("master_id");

  useEffect(() => {
    if (selectedMasterId) {
      const master = teamMembers.find((m) => m.id === selectedMasterId);
      if (master && form.getValues("master_name") !== master.fullName) {
        form.setValue("master_name", master.fullName, { shouldValidate: true });
      }
    }
  }, [selectedMasterId, teamMembers, form]);

  // Автовыбор мастера при загрузке участников команды или открытии
  useEffect(() => {
    if (!open) return;
    const currentId = form.getValues("master_id");
    if (!currentId && (teamMembers.length > 0 || currentUser)) {
      const self = teamMembers.find(
        (m) => (currentUser ? m.id === currentUser.id : false),
      );
      const defaultMaster = self || teamMembers[0];
      if (defaultMaster) {
        form.setValue("master_id", defaultMaster.id, { shouldValidate: true });
        form.setValue("master_name", defaultMaster.fullName, { shouldValidate: true });
      } else if (currentUser?.id) {
        form.setValue("master_id", currentUser.id, { shouldValidate: true });
        form.setValue("master_name", currentUser.name || "Сотрудник", { shouldValidate: true });
      }
    }
  }, [open, teamMembers, currentUser, form]);

  // Сброс при открытии (без сброса при асинхронной догрузке initialDeal / teamMembers)
  useEffect(() => {
    if (open) {
      appliedDealIdRef.current = null;
      form.reset();
      const firstCard = createEmptyEquipment();
      if (!copyFromTicket && initialEquipment) {
        firstCard.equipment_type = initialEquipment.type || "";
        firstCard.equipment_brand = initialEquipment.brand || "";
        firstCard.equipment_model = initialEquipment.model || "";
        firstCard.equipment_serial = initialEquipment.serial || "";
        firstCard.is_warranty_repair = Boolean(initialEquipment.isWarrantyRepair);
      }
      const initialEquipments = [firstCard];
      setEquipments(initialEquipments);
      setEquipmentErrors({});
      setPhotos([]);
      setPhotoPreviews([]);
      setIsHistorySheetOpen(false);
      setHistorySerial("");
      setCloseConfirmOpen(false);

      // Предвыбор мастера (если список уже загружен; иначе сработает отдельный эффект ниже)
      const self = teamMembers.find(
        (m) => (currentUser ? m.id === currentUser.id : false),
      );
      const defaultMaster = self || teamMembers[0];
      if (defaultMaster) {
        form.setValue("master_id", defaultMaster.id, { shouldValidate: true });
        form.setValue("master_name", defaultMaster.fullName, { shouldValidate: true });
      } else if (currentUser?.id) {
        form.setValue("master_id", currentUser.id, { shouldValidate: true });
        form.setValue("master_name", currentUser.name || "Сотрудник", { shouldValidate: true });
      }

      if (copyFromTicket) {
        if (copyFromTicket.customer_id) {
          form.setValue("customer_id", copyFromTicket.customer_id, { shouldValidate: true });
        }
        if (copyFromTicket.customer_name) {
          form.setValue("customer_name", copyFromTicket.customer_name, { shouldValidate: true });
        }
        if (copyFromTicket.customer_phone) {
          form.setValue("customer_phone", copyFromTicket.customer_phone, { shouldValidate: true });
        }
        if (copyFromTicket.customer_email) {
          form.setValue("customer_email", copyFromTicket.customer_email, { shouldValidate: true });
        }
        if (copyFromTicket.company_id || copyFromTicket.company_name || copyFromTicket.company_inn) {
          form.setValue("is_company", true, { shouldValidate: true });
        }
        if (copyFromTicket.company_id) {
          form.setValue("company_id", copyFromTicket.company_id, { shouldValidate: true });
        }
        if (copyFromTicket.company_name) {
          form.setValue("company_name", copyFromTicket.company_name, { shouldValidate: true });
        }
        if (copyFromTicket.company_inn) {
          form.setValue("company_inn", copyFromTicket.company_inn, { shouldValidate: true });
        }
        if (copyFromTicket.master_id) {
          form.setValue("master_id", copyFromTicket.master_id, { shouldValidate: true });
        }
        if (copyFromTicket.master_name) {
          form.setValue("master_name", copyFromTicket.master_name, { shouldValidate: true });
        }
        if (copyFromTicket.priority) {
          form.setValue("priority", copyFromTicket.priority, { shouldValidate: true });
        }
        if (copyFromTicket.notes) {
          form.setValue("notes", copyFromTicket.notes, { shouldValidate: true });
        }
        if (copyFromTicket.deal_id) {
          form.setValue("deal_id", copyFromTicket.deal_id, { shouldValidate: true });
        }
        if (copyFromTicket.additional_contacts && copyFromTicket.additional_contacts.length > 0) {
          form.setValue("additional_contacts", copyFromTicket.additional_contacts, { shouldValidate: true });
        }
      } else if (initialEquipment) {
        if (initialEquipment.customerId) {
          form.setValue("customer_id", initialEquipment.customerId, { shouldValidate: true });
        }
        if (initialEquipment.customerName) {
          form.setValue("customer_name", initialEquipment.customerName, { shouldValidate: true });
        }
        if (initialEquipment.customerPhone) {
          form.setValue("customer_phone", initialEquipment.customerPhone, { shouldValidate: true });
        }
      }

      if (initialCustomerId) {
        form.setValue("customer_id", initialCustomerId, { shouldValidate: true });
      }
      if (initialDealId) {
        form.setValue("deal_id", initialDealId, { shouldValidate: true });
      }

      baselineSnapshotRef.current = serializeIntakeSnapshot(
        form.getValues(),
        initialEquipments,
        0,
      );
    } else {
      appliedDealIdRef.current = null;
      baselineSnapshotRef.current = null;
      setCloseConfirmOpen(false);
    }
    // teamMembers и currentUser намеренно исключены: автовыбор мастера работает в отдельном эффекте,
    // а повторный form.reset() стирал бы введённые пользователем данные.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, form, copyFromTicket, initialCustomerId, initialDealId, initialEquipment]);

  // Автозаполнение клиента и компании из сделки после её загрузки (без сброса формы)
  useEffect(() => {
    if (!open || !initialDeal || copyFromTicket) return;
    if (appliedDealIdRef.current === initialDeal.id) return;

    const wasUntouched =
      baselineSnapshotRef.current !== null &&
      serializeIntakeSnapshot(
        form.getValues(),
        equipmentsRef.current,
        photosCountRef.current,
      ) === baselineSnapshotRef.current;

    appliedDealIdRef.current = initialDeal.id;

    form.setValue("deal_id", initialDeal.id, { shouldValidate: true });
    if (initialDeal.contactId && !form.getValues("customer_id")) {
      form.setValue("customer_id", initialDeal.contactId, { shouldValidate: true });
    }
    if (initialDeal.contactName && !form.getValues("customer_name")) {
      form.setValue("customer_name", initialDeal.contactName, { shouldValidate: true });
    }
    const dealPhone = initialDeal.contactPhone || initialDeal.contactWhatsapp || initialDeal.companyPhone;
    if (dealPhone && !form.getValues("customer_phone")) {
      form.setValue("customer_phone", dealPhone, { shouldValidate: true });
    }
    if (initialDeal.contactEmail && !form.getValues("customer_email")) {
      form.setValue("customer_email", initialDeal.contactEmail, { shouldValidate: true });
    }
    if ((initialDeal.companyId || initialDeal.companyName) && !form.getValues("company_id") && !form.getValues("company_name")) {
      form.setValue("is_company", true, { shouldValidate: true });
      if (initialDeal.companyId) {
        form.setValue("company_id", initialDeal.companyId, { shouldValidate: true });
      }
      if (initialDeal.companyName) {
        form.setValue("company_name", initialDeal.companyName, { shouldValidate: true });
      }
    }

    if (wasUntouched) {
      baselineSnapshotRef.current = serializeIntakeSnapshot(
        form.getValues(),
        equipmentsRef.current,
        photosCountRef.current,
      );
    }
  }, [open, initialDeal, copyFromTicket, form]);

  const hasUnsavedChanges = useCallback((): boolean => {
    if (!baselineSnapshotRef.current) return false;
    const currentSnapshot = serializeIntakeSnapshot(
      form.getValues(),
      equipmentsRef.current,
      photosCountRef.current,
    );
    return currentSnapshot !== baselineSnapshotRef.current;
  }, [form]);

  const handleAttemptClose = useCallback(() => {
    if (isSubmittingRef.current) return;
    if (hasUnsavedChanges()) {
      setCloseConfirmOpen(true);
      return;
    }
    onClose();
  }, [hasUnsavedChanges, onClose]);

  const handleConfirmDiscardAndClose = useCallback(() => {
    setCloseConfirmOpen(false);
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isSubmittingRef.current) return;
      if (!hasUnsavedChanges()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [open, hasUnsavedChanges]);

  // Копирование карточки оборудования
  const handleCopyEquipment = useCallback((idx: number) => {
    setEquipments((prev) => {
      const source = prev[idx];
      if (!source) return prev;
      const copy: EquipmentCardItem = {
        id:
          typeof crypto !== "undefined" && crypto.randomUUID
            ? crypto.randomUUID()
            : `eq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        equipment_type: source.equipment_type,
        equipment_brand: source.equipment_brand,
        equipment_model: source.equipment_model,
        equipment_serial: "", // Серийный номер очищен по ТЗ!
        package_contents: source.package_contents,
        package_contents_items: [...source.package_contents_items],
        appearance: source.appearance,
        malfunctions: [...source.malfunctions],
        defect_description: source.defect_description,
        estimated_cost: source.estimated_cost,
        warranty_days: source.warranty_days,
        is_warranty_repair: source.is_warranty_repair,
      };
      const updated = [...prev];
      updated.splice(idx + 1, 0, copy);
      return updated;
    });
  }, []);

  const handleRemoveEquipment = useCallback((idx: number) => {
    setEquipments((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((_, i) => i !== idx);
    });
  }, []);

  const handleEquipmentChange = useCallback((idx: number, updated: EquipmentCardItem) => {
    setEquipments((prev) => {
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
    // Синхронизируем первую карточку с формой для совместимости с валидацией zod
    if (idx === 0) {
      form.setValue("equipment_type", updated.equipment_type, { shouldValidate: true });
      form.setValue("equipment_brand", updated.equipment_brand, { shouldValidate: true });
      form.setValue("equipment_model", updated.equipment_model, { shouldValidate: true });
      form.setValue("equipment_serial", updated.equipment_serial);
      form.setValue("package_contents", updated.package_contents);
      form.setValue("package_contents_items", updated.package_contents_items);
      form.setValue("malfunctions", updated.malfunctions);
      form.setValue("defect_description", updated.defect_description);
    }
  }, [form]);

  const handlePhotosAdd = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    setPhotos((prev) => [...prev, ...files]);
    files.forEach((f) => setPhotoPreviews((prev) => [...prev, URL.createObjectURL(f)]));
  }, []);

  const handleRemovePhoto = useCallback((idx: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== idx));
    setPhotoPreviews((prev) => {
      URL.revokeObjectURL(prev[idx]);
      return prev.filter((_, i) => i !== idx);
    });
  }, []);

  const serialHistorySearch = useSearchEquipmentBySerial(historySerial);

  const handleSerialCustomerFound = useCallback(
    (customer: NonNullable<EquipmentSearchSerialResultDTO["customer"]>) => {
      const currentId = form.getValues("customer_id")?.trim() ?? "";
      const currentName = form.getValues("customer_name")?.trim() ?? "";
      const currentPhoneDigits = (form.getValues("customer_phone") ?? "").replace(/\D/g, "");

      // Не перезаписываем клиента, если он уже выбран или введён вручную
      if (currentId || currentName || currentPhoneDigits.length >= 6) {
        return;
      }

      if (customer.id) {
        form.setValue("customer_id", customer.id, { shouldDirty: true });
      }
      if (customer.name?.trim()) {
        form.setValue("customer_name", customer.name.trim(), { shouldValidate: true, shouldDirty: true });
      }
      if (customer.phone?.trim()) {
        form.setValue("customer_phone", formatPhone(customer.phone), { shouldValidate: true, shouldDirty: true });
      }
      if (customer.email?.trim() && !form.getValues("customer_email")?.trim()) {
        form.setValue("customer_email", customer.email.trim(), { shouldDirty: true });
      }
      if (customer.company && !form.getValues("company_name")?.trim()) {
        form.setValue("is_company", true, { shouldValidate: true, shouldDirty: true });
        form.setValue("company_id", customer.company.id, { shouldDirty: true });
        form.setValue("company_name", customer.company.name, { shouldValidate: true, shouldDirty: true });
        if (customer.company.inn) {
          form.setValue("company_inn", customer.company.inn, { shouldDirty: true });
        }
        if (customer.company.ogrn) {
          form.setValue("company_ogrn", customer.company.ogrn, { shouldDirty: true });
        }
        if (customer.company.bik) {
          form.setValue("company_bik", customer.company.bik, { shouldDirty: true });
        }
        if (customer.company.accountNumber) {
          form.setValue("company_account_number", customer.company.accountNumber, { shouldDirty: true });
        }
        if (customer.company.legalAddress) {
          form.setValue("company_legal_address", customer.company.legalAddress, { shouldDirty: true });
        }
      }
    },
    [form],
  );

  const handleSubmit = useCallback(
    async (e?: React.FormEvent) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }

      // 1. Обеспечиваем гарантированный выбор мастера перед валидацией
      let currentMasterId = form.getValues("master_id");
      let currentMasterName = form.getValues("master_name");
      if (!currentMasterId) {
        const self = teamMembers.find(
          (m) => (currentUser ? m.id === currentUser.id : false),
        );
        const defaultMaster = self || teamMembers[0];
        if (defaultMaster) {
          currentMasterId = defaultMaster.id;
          currentMasterName = defaultMaster.fullName;
          form.setValue("master_id", currentMasterId, { shouldValidate: true });
          form.setValue("master_name", currentMasterName, { shouldValidate: true });
        } else if (currentUser?.id) {
          currentMasterId = currentUser.id;
          currentMasterName = currentUser.name || "Сотрудник";
          form.setValue("master_id", currentMasterId, { shouldValidate: true });
          form.setValue("master_name", currentMasterName, { shouldValidate: true });
        }
      }

      // 2. Синхронизируем первую карточку оборудования в форму
      const firstEq = equipments[0] ?? createEmptyEquipment();
      form.setValue("equipment_type", firstEq.equipment_type);
      form.setValue("equipment_brand", firstEq.equipment_brand);
      form.setValue("equipment_model", firstEq.equipment_model);
      form.setValue("equipment_serial", firstEq.equipment_serial);
      form.setValue("package_contents", firstEq.package_contents);
      form.setValue("package_contents_items", firstEq.package_contents_items);
      form.setValue("malfunctions", firstEq.malfunctions);
      form.setValue("defect_description", firstEq.defect_description);
      form.setValue("appearance", firstEq.appearance);
      form.setValue("estimated_cost", firstEq.estimated_cost);
      form.setValue("warranty_days", firstEq.warranty_days);
      form.setValue("is_warranty_repair", firstEq.is_warranty_repair);

      // 3. Валидация карточек оборудования
      const newErrors: Record<string, Record<string, string>> = {};
      const missingFields: string[] = [];

      equipments.forEach((eq, idx) => {
        const itemErr: Record<string, string> = {};
        const prefix = equipments.length > 1 ? `[№${idx + 1}] ` : "";
        if (!eq.equipment_type.trim()) {
          itemErr.equipment_type = "Укажите тип оборудования";
          missingFields.push(`${prefix}Тип оборудования`);
        }
        if (!eq.equipment_brand.trim()) {
          itemErr.equipment_brand = "Укажите бренд";
          missingFields.push(`${prefix}Бренд`);
        }
        if (!eq.equipment_model.trim()) {
          itemErr.equipment_model = "Укажите модель";
          missingFields.push(`${prefix}Модель`);
        }
        const hasMalfunction =
          (eq.malfunctions && eq.malfunctions.length > 0) ||
          (eq.defect_description && eq.defect_description.trim().length >= 3);
        if (!hasMalfunction) {
          itemErr.malfunctions = "Укажите неисправность";
          missingFields.push(`${prefix}Заявленная неисправность`);
        }
        if (Object.keys(itemErr).length > 0) {
          newErrors[eq.id] = itemErr;
        }
      });

      setEquipmentErrors(newErrors);

      // 4. Валидация полей клиента и мастера через react-hook-form
      const fieldsToTrigger: (keyof CreateRepairPayload)[] = [
        "customer_name",
        "customer_phone",
        "customer_email",
        "master_id",
      ];
      if (form.getValues("is_company") || Boolean(form.getValues("company_name") || form.getValues("company_inn"))) {
        fieldsToTrigger.push("company_name");
      }
      const formValid = await form.trigger(fieldsToTrigger);
      const formErrors = form.formState.errors;

      if (formErrors.company_name) {
        missingFields.push("Название компании");
      }
      if (formErrors.customer_name) {
        missingFields.push("ФИО клиента");
      }
      if (formErrors.customer_phone) {
        missingFields.push("Телефон клиента");
      }
      if (formErrors.customer_email) {
        missingFields.push("Корректный Email");
      }
      if (formErrors.master_id) {
        missingFields.push("Ответственный мастер");
      }

      if (!formValid || Object.keys(newErrors).length > 0 || missingFields.length > 0) {
        const uniqueErrors = Array.from(new Set(missingFields));
        const errorText =
          uniqueErrors.length > 0
            ? `Заполните обязательные поля: ${uniqueErrors.slice(0, 4).join(", ")}${uniqueErrors.length > 4 ? ` и ещё ${uniqueErrors.length - 4}` : ""}`
            : "Пожалуйста, проверьте заполнение формы";

        toast.error(errorText);

        setTimeout(() => {
          const firstErrorEl = document.querySelector(
            ".border-rose-500, [aria-invalid='true'], input:invalid",
          );
          if (firstErrorEl) {
            firstErrorEl.scrollIntoView({ behavior: "smooth", block: "center" });
            if (firstErrorEl instanceof HTMLElement && typeof firstErrorEl.focus === "function") {
              firstErrorEl.focus();
            }
          }
        }, 100);
        return;
      }

      const formValues = form.getValues();

      const batchEquipments: EquipmentIntakeItem[] = equipments.map((eq) => ({
        equipment_type: eq.equipment_type,
        equipment_brand: eq.equipment_brand,
        equipment_model: eq.equipment_model,
        equipment_serial: eq.equipment_serial || undefined,
        package_contents: eq.package_contents,
        package_contents_items: eq.package_contents_items,
        appearance: eq.appearance,
        defect_description: eq.defect_description,
        malfunctions: eq.malfunctions,
        defect_photos: photoPreviews,
        estimated_cost: eq.estimated_cost,
        warranty_days: eq.warranty_days,
        is_warranty_repair: eq.is_warranty_repair,
      }));

      const finalPayload: CreateRepairPayload & { equipments?: EquipmentIntakeItem[] } = {
        ...formValues,
        master_id: currentMasterId || formValues.master_id,
        master_name: currentMasterName || formValues.master_name,
        equipment_type: firstEq.equipment_type,
        equipment_brand: firstEq.equipment_brand,
        equipment_model: firstEq.equipment_model,
        equipment_serial: firstEq.equipment_serial || undefined,
        package_contents: firstEq.package_contents,
        package_contents_items: firstEq.package_contents_items,
        appearance: firstEq.appearance,
        defect_description: firstEq.defect_description,
        malfunctions: firstEq.malfunctions,
        defect_photos: photoPreviews,
        warranty_days: firstEq.warranty_days,
        is_warranty_repair: firstEq.is_warranty_repair,
        equipments: batchEquipments,
      };

      try {
        await onSubmit(finalPayload, photos);
        onClose();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Ошибка при сохранении наряда";
        toast.error(msg);
      }
    },
    [equipments, form, photoPreviews, onSubmit, photos, onClose, teamMembers, currentUser],
  );

  if (!open) return null;
  const { errors } = form.formState;

  return (
    <>
      <Sheet open={open} onClose={handleAttemptClose} width="w-[720px]" resizable>
        <SheetHeader onClose={handleAttemptClose}>
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#4a38f5]/10">
              <Wrench className="h-4 w-4 text-[#4a38f5]" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#111111]">Приёмка оборудования</h2>
              <p className="text-xs text-[#666666]">
                {equipments.length > 1
                  ? `Оформление пакетного ремонта (${equipments.length} шт.)`
                  : "Оформление наряд-заказа на ремонт"}
              </p>
            </div>
          </div>
        </SheetHeader>

        <SheetContent className="flex flex-col h-full bg-white text-[#111111]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void handleSubmit(e);
            }}
            className="flex flex-col flex-1 min-h-0"
          >
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Блок «Клиент и сделка» (с множественными контактами) */}
              <RepairClientSection form={form} initialCustomerId={initialCustomerId} />

              {/* Карточки оборудования (мульти-приёмка с копированием) */}
              <div className="space-y-4">
                {equipments.map((eq, idx) => (
                  <EquipmentCard
                    key={eq.id}
                    item={eq}
                    index={idx}
                    total={equipments.length}
                    onCopy={() => handleCopyEquipment(idx)}
                    onRemove={() => handleRemoveEquipment(idx)}
                    onChange={(updated) => handleEquipmentChange(idx, updated)}
                    dictionaries={dictionaries}
                    onOpenHistory={(serial) => {
                      setHistorySerial(serial);
                      setIsHistorySheetOpen(true);
                    }}
                    onCustomerFound={handleSerialCustomerFound}
                    errors={equipmentErrors[eq.id]}
                  />
                ))}
              </div>

              {/* Фотографии дефектов */}
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <Camera className="h-3.5 w-3.5 text-slate-400" /> Фотографии
                </label>
                <div className="flex flex-wrap gap-2">
                  {photoPreviews.map((url, i) => (
                    <div key={url} className="relative group">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt="Превью дефекта"
                        className="h-16 w-16 rounded-lg object-cover border border-[#e5e5e5]"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto(i)}
                        className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-white shadow-xs opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  ))}
                  <label className="flex h-16 w-16 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[#cccccc] bg-slate-50 text-slate-400 hover:border-[#4a38f5] hover:text-[#4a38f5] transition-colors">
                    <Camera className="h-5 w-5" />
                    <span className="text-[10px] mt-0.5">Фото</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handlePhotosAdd}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {/* Приоритет и Ответственный мастер */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                    <Flag className="h-3.5 w-3.5 text-slate-400" /> Приоритет
                  </label>
                  <select
                    value={form.watch("priority")}
                    onChange={(e) =>
                      form.setValue("priority", e.target.value as "low" | "normal" | "high" | "urgent")
                    }
                    className="w-full rounded-lg border border-[#e5e5e5] bg-white py-2 px-3 text-sm text-[#111111] appearance-none focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                  >
                    <option value="low">Низкий</option>
                    <option value="normal">Обычный</option>
                    <option value="high">Высокий</option>
                    <option value="urgent">Срочный</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                    <User className="h-3.5 w-3.5 text-slate-400" /> Мастер *
                  </label>
                  <select
                    value={form.watch("master_id")}
                    onChange={(e) => {
                      const id = e.target.value;
                      form.setValue("master_id", id, { shouldValidate: true });
                      const m = teamMembers.find((item) => item.id === id);
                      if (m) {
                        form.setValue("master_name", m.fullName, { shouldValidate: true });
                      } else if (currentUser && currentUser.id === id) {
                        form.setValue("master_name", currentUser.name || "Сотрудник", { shouldValidate: true });
                      }
                    }}
                    className={cn(
                      "w-full rounded-lg border bg-white py-2 px-3 text-sm text-[#111111] appearance-none focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20",
                      errors.master_id ? "border-rose-500" : "border-[#e5e5e5]",
                    )}
                  >
                    <option value="" disabled>
                      {mastersQuery.isLoading || teamQuery.isLoading ? "Загрузка мастеров..." : "Выберите мастера..."}
                    </option>
                    {teamMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fullName}
                      </option>
                    ))}
                  </select>
                  {errors.master_id && (
                    <p className="text-xs text-rose-500 mt-1">{errors.master_id.message || "Выберите мастера"}</p>
                  )}
                </div>
              </div>

              {/* Примечания */}
              <div className="space-y-1.5">
                <label className="text-xs text-slate-600">Примечания к наряду</label>
                <textarea
                  rows={2}
                  placeholder="Дополнительные пожелания клиента..."
                  value={form.watch("notes")}
                  onChange={(e) => form.setValue("notes", e.target.value)}
                  className="w-full rounded-lg border border-[#e5e5e5] bg-white py-2 px-3 text-sm text-[#111111] placeholder:text-slate-400 resize-none focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
                />
              </div>
            </div>

            <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-[#e5e5e5] bg-white px-6 py-4">
              <button
                type="button"
                onClick={handleAttemptClose}
                className="rounded-lg border border-[#e5e5e5] px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  void handleSubmit(e);
                }}
                disabled={isSubmitting}
                className="flex items-center gap-2 rounded-lg bg-[#4a38f5] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#3b2be0] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Сохраняем...
                  </>
                ) : equipments.length > 1 ? (
                  `Сохранить пакет (${equipments.length} шт.)`
                ) : (
                  "Сохранить"
                )}
              </button>
            </div>
          </form>
        </SheetContent>
      </Sheet>

      {/* Шторка истории ремонтов оборудования по серийному номеру */}
      <EquipmentRepairHistorySheet
        open={isHistorySheetOpen}
        onClose={() => {
          setIsHistorySheetOpen(false);
          setHistorySerial("");
        }}
        equipment={serialHistorySearch.data?.equipment ?? null}
        history={serialHistorySearch.data?.history ?? []}
        isLoading={serialHistorySearch.isLoading || serialHistorySearch.isFetching}
      />

      {/* Подтверждение выхода при несохранённых данных */}
      <ConfirmDialog
        open={closeConfirmOpen}
        onClose={() => setCloseConfirmOpen(false)}
        onConfirm={handleConfirmDiscardAndClose}
        title="Данные не сохранены, выйти без сохранения?"
        description="Введённые данные приёмки оборудования будут потеряны."
        cancelLabel="Нет, остаться"
        confirmLabel="Да, выйти"
        variant="destructive"
      />
    </>
  );
}
