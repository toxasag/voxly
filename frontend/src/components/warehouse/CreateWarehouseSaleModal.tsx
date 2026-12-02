"use client";

import { useMemo, useState } from "react";
import { Check, Loader2, Package, Plus, Receipt, Trash2, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { useDeals } from "@/lib/api/use-deals";
import { useContacts } from "@/lib/api/use-contacts";
import { useCompanies } from "@/lib/api/use-companies";
import { useServices, type ServiceItemDTO } from "@/lib/api/use-services";
import {
  useCreateWarehouseSale,
  useWarehouseItems,
  type WarehouseItemDTO,
  type WarehouseSaleDTO,
} from "@/lib/api/use-warehouse";
import { CreateItemModal } from "@/components/warehouse/CreateItemModal";
import { CreateOrEditServiceModal } from "@/components/warehouse/CreateOrEditServiceModal";
import { formatRub } from "@/lib/utils/format";
import { useOverlay } from "@/lib/utils/use-scroll-lock";

interface CreateWarehouseSaleModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (sale: WarehouseSaleDTO, openInvoiceModal?: boolean) => void;
}

interface SaleDraftRow {
  key: string;
  itemType: "product" | "service";
  itemId: string | null;
  name: string;
  sku: string;
  unit: string;
  quantity: number;
  price: number;
}

export function CreateWarehouseSaleModal({
  open,
  onClose,
  onCreated,
}: CreateWarehouseSaleModalProps) {
  const [dealMode, setDealMode] = useState<"new" | "existing">("new");
  const [selectedDealId, setSelectedDealId] = useState("");
  const [dealTitle, setDealTitle] = useState("");
  const [contactId, setContactId] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [notes, setNotes] = useState("");
  const [realizeNow, setRealizeNow] = useState(false);

  const [items, setItems] = useState<SaleDraftRow[]>([
    {
      key: `row_${Date.now()}`,
      itemType: "product",
      itemId: null,
      name: "",
      sku: "",
      unit: "шт",
      quantity: 1,
      price: 0,
    },
  ]);

  const [openDropdownIdx, setOpenDropdownIdx] = useState<number | null>(null);
  const [createItemTarget, setCreateItemTarget] = useState<{ rowIdx: number; initialName: string } | null>(null);
  const [createServiceTarget, setCreateServiceTarget] = useState<{ rowIdx: number; initialName: string } | null>(null);

  useOverlay(open, { onEscape: onClose });

  const { data: allWarehouseItems = [] } = useWarehouseItems();
  const { data: allServices = [] } = useServices(undefined, open);
  const { data: dealsResult } = useDeals({ limit: 100 }, { enabled: open });
  const { data: contactsResult } = useContacts({ limit: 100 });
  const { data: companiesResult } = useCompanies({ limit: 100 });
  const createSaleMutation = useCreateWarehouseSale();

  const deals = dealsResult?.items ?? [];
  const contacts = contactsResult?.items ?? [];
  const companies = companiesResult?.items ?? [];

  const totalAmount = useMemo(
    () => items.reduce((sum, it) => sum + Number(it.quantity || 0) * Number(it.price || 0), 0),
    [items],
  );

  if (!open) return null;

  const updateRow = (idx: number, patch: Partial<SaleDraftRow>) => {
    setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const addRow = (itemType: "product" | "service") => {
    setItems((prev) => [
      ...prev,
      {
        key: `row_${Date.now()}_${prev.length}`,
        itemType,
        itemId: null,
        name: "",
        sku: "",
        unit: itemType === "service" ? "усл" : "шт",
        quantity: 1,
        price: 0,
      },
    ]);
  };

  const removeRow = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
    setOpenDropdownIdx(null);
  };

  const handleSelectProduct = (idx: number, wh: WarehouseItemDTO) => {
    updateRow(idx, {
      itemType: "product",
      itemId: wh.id,
      name: wh.name,
      sku: wh.sku || "",
      unit: wh.unit || "шт",
      price: Number(wh.retailPrice ?? 0),
    });
    setOpenDropdownIdx(null);
  };

  const handleSelectService = (idx: number, svc: ServiceItemDTO) => {
    updateRow(idx, {
      itemType: "service",
      itemId: svc.id,
      name: svc.name,
      sku: "",
      unit: svc.unit || "усл",
      price: Number(svc.defaultPrice ?? 0),
    });
    setOpenDropdownIdx(null);
  };

  const handleSubmit = async (openInvoiceModal: boolean) => {
    const valid = items.filter((it) => it.name.trim() && Number(it.quantity) > 0);
    if (valid.length === 0) {
      toast.error("Добавьте хотя бы один товар или услугу");
      return;
    }
    if (dealMode === "existing" && !selectedDealId) {
      toast.error("Выберите сделку CRM для привязки продажи");
      return;
    }

    try {
      const created = await createSaleMutation.mutateAsync({
        deal_id: dealMode === "existing" ? selectedDealId : null,
        title: dealMode === "new" ? dealTitle.trim() || undefined : undefined,
        contact_id: dealMode === "new" && contactId ? contactId : null,
        company_id: dealMode === "new" && companyId ? companyId : null,
        notes: notes.trim() || undefined,
        realize_now: realizeNow,
        items: valid.map((it) => ({
          item_type: it.itemType,
          item_id: it.itemId,
          name: it.name.trim(),
          sku: it.sku.trim(),
          unit: it.unit.trim() || "шт",
          quantity: Number(it.quantity),
          price: Number(it.price),
        })),
      });
      toast.success(
        realizeNow
          ? "Продажа оформлена и проведена со списанием со склада"
          : "Продажа оформлена",
      );
      onCreated?.(created, openInvoiceModal);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось оформить продажу");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl rounded-[8px] border border-[#e5e5e5] bg-white shadow-xl flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#e5e5e5] px-5 py-3.5 bg-[#fafafa]">
          <div>
            <h3 className="text-sm font-semibold text-[#111111]">Оформить продажу</h3>
            <p className="text-[11px] text-[#666666]">
              Подбор товаров со склада и услуг с привязкой к сделке CRM
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[6px] p-1 text-[#888888] hover:bg-[#f0f0f0] hover:text-[#111111] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Блок выбора / создания сделки */}
          <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#111111]">Сделка CRM и контрагент</span>
              <div className="inline-flex rounded-[6px] border border-[#e5e5e5] bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setDealMode("new")}
                  className={`rounded-[4px] px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    dealMode === "new" ? "bg-[#4a38f5] text-white" : "text-[#666666] hover:text-[#111111]"
                  }`}
                >
                  Создать новую сделку
                </button>
                <button
                  type="button"
                  onClick={() => setDealMode("existing")}
                  className={`rounded-[4px] px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    dealMode === "existing" ? "bg-[#4a38f5] text-white" : "text-[#666666] hover:text-[#111111]"
                  }`}
                >
                  Привязать к существующей
                </button>
              </div>
            </div>

            {dealMode === "existing" ? (
              <div>
                <select
                  value={selectedDealId}
                  onChange={(e) => setSelectedDealId(e.target.value)}
                  className="h-9 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
                >
                  <option value="">Выберите сделку CRM...</option>
                  {deals.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                      {d.contactName ? ` — ${d.contactName}` : ""}
                      {d.companyName ? ` (${d.companyName})` : ""}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-[#666666] mb-1">
                    Название продажи / сделки
                  </label>
                  <input
                    type="text"
                    value={dealTitle}
                    onChange={(e) => setDealTitle(e.target.value)}
                    placeholder="Например: Продажа запчастей"
                    className="h-8 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#666666] mb-1">
                    Контакт (необязательно)
                  </label>
                  <select
                    value={contactId}
                    onChange={(e) => setContactId(e.target.value)}
                    className="h-8 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
                  >
                    <option value="">Не выбран</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.phone ? `(${c.phone})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#666666] mb-1">
                    Компания (необязательно)
                  </label>
                  <select
                    value={companyId}
                    onChange={(e) => setCompanyId(e.target.value)}
                    className="h-8 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
                  >
                    <option value="">Не выбрана</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Таблица товаров и услуг */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-[#111111]">Позиции продажи (товары и услуги)</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => addRow("product")}
                  className="inline-flex items-center gap-1 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1 text-xs font-medium text-[#4a38f5] hover:bg-[#4a38f5]/5 cursor-pointer"
                >
                  <Package className="h-3.5 w-3.5" />
                  + Товар со склада
                </button>
                <button
                  type="button"
                  onClick={() => addRow("service")}
                  className="inline-flex items-center gap-1 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                >
                  <Wrench className="h-3.5 w-3.5" />
                  + Услуга
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {items.map((row, idx) => {
                const q = row.name.trim().toLowerCase();
                const filteredProducts =
                  row.itemType === "product"
                    ? (q
                        ? allWarehouseItems.filter(
                            (w) =>
                              w.name.toLowerCase().includes(q) ||
                              (w.sku || "").toLowerCase().includes(q),
                          )
                        : allWarehouseItems
                      ).slice(0, 20)
                    : [];

                const filteredServices =
                  row.itemType === "service"
                    ? (q
                        ? allServices.filter((s) => s.name.toLowerCase().includes(q))
                        : allServices
                      ).slice(0, 20)
                    : [];

                return (
                  <div
                    key={row.key}
                    className="grid grid-cols-12 gap-2 items-center rounded-[6px] border border-[#e5e5e5] bg-[#fafafa] p-2"
                  >
                    <div className="col-span-12 md:col-span-6 relative">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            row.itemType === "service"
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-sky-50 text-sky-700 border border-sky-200"
                          }`}
                        >
                          {row.itemType === "service" ? "Услуга" : "Товар"}
                        </span>
                        <input
                          type="text"
                          value={row.name}
                          onFocus={() => setOpenDropdownIdx(idx)}
                          onChange={(e) => {
                            updateRow(idx, { name: e.target.value, itemId: null });
                            setOpenDropdownIdx(idx);
                          }}
                          placeholder={
                            row.itemType === "service"
                              ? "Начните ввод услуги из справочника..."
                              : "Начните ввод товара со склада..."
                          }
                          className="h-8 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
                        />
                      </div>

                      {openDropdownIdx === idx && (
                        <div className="absolute left-0 right-0 top-9 z-30 max-h-52 overflow-y-auto rounded-[6px] border border-[#e5e5e5] bg-white shadow-lg">
                          {row.itemType === "product" ? (
                            <>
                              {filteredProducts.map((w) => (
                                <button
                                  key={w.id}
                                  type="button"
                                  onClick={() => handleSelectProduct(idx, w)}
                                  className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-[#f5f5f5] cursor-pointer"
                                >
                                  <span className="truncate font-medium text-[#111111]">
                                    {w.name}
                                    {w.sku ? (
                                      <span className="ml-1.5 font-mono text-[10px] text-[#888888]">
                                        {w.sku}
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="ml-2 shrink-0 font-mono text-[11px] text-[#666666]">
                                    ост: {w.availableStock ?? w.totalStock} {w.unit} ·{" "}
                                    {formatRub(w.retailPrice)}
                                  </span>
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenDropdownIdx(null);
                                  setCreateItemTarget({ rowIdx: idx, initialName: row.name.trim() });
                                }}
                                className="flex w-full items-center gap-1.5 border-t border-[#e5e5e5] bg-[#fafafa] px-3 py-2 text-xs font-medium text-[#4a38f5] hover:bg-[#f0f0f0] cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Создать новый товар на складе
                              </button>
                            </>
                          ) : (
                            <>
                              {filteredServices.map((s) => (
                                <button
                                  key={s.id}
                                  type="button"
                                  onClick={() => handleSelectService(idx, s)}
                                  className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-[#f5f5f5] cursor-pointer"
                                >
                                  <span className="truncate font-medium text-[#111111]">
                                    {s.name}
                                  </span>
                                  <span className="ml-2 shrink-0 font-mono text-[11px] text-[#666666]">
                                    {formatRub(s.defaultPrice)} / {s.unit}
                                  </span>
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenDropdownIdx(null);
                                  setCreateServiceTarget({ rowIdx: idx, initialName: row.name.trim() });
                                }}
                                className="flex w-full items-center gap-1.5 border-t border-[#e5e5e5] bg-[#fafafa] px-3 py-2 text-xs font-medium text-emerald-700 hover:bg-[#f0f0f0] cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Создать новую услугу в справочнике
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="col-span-4 md:col-span-2">
                      <input
                        type="number"
                        min={0.01}
                        step="0.01"
                        value={row.quantity}
                        onChange={(e) => updateRow(idx, { quantity: Number(e.target.value) })}
                        className="h-8 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-right font-mono text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
                        title="Количество"
                      />
                    </div>

                    <div className="col-span-4 md:col-span-2">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={row.price}
                        onChange={(e) => updateRow(idx, { price: Number(e.target.value) })}
                        className="h-8 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-right font-mono text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
                        title="Цена за единицу"
                      />
                    </div>

                    <div className="col-span-3 md:col-span-1 text-right font-mono text-xs font-semibold text-[#111111]">
                      {formatRub(Number(row.quantity || 0) * Number(row.price || 0))}
                    </div>

                    <div className="col-span-1 text-right">
                      <button
                        type="button"
                        onClick={() => removeRow(idx)}
                        disabled={items.length <= 1}
                        className="rounded p-1 text-[#888888] hover:bg-red-50 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
            <div>
              <label className="block text-[11px] font-medium text-[#666666] mb-1">
                Примечание к продаже / накладной
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Комментарий..."
                className="h-8 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
              />
            </div>

            <label className="flex items-center gap-2 pt-4 text-xs text-[#111111] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={realizeNow}
                onChange={(e) => setRealizeNow(e.target.checked)}
                className="h-4 w-4 rounded border-[#cccccc] accent-[#4a38f5]"
              />
              <span>Сразу провести реализацию и списать товары со склада (FIFO)</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e5e5e5] bg-[#fafafa] px-5 py-3">
          <div className="text-xs font-medium text-[#111111]">
            Итого: <span className="font-mono text-sm font-bold">{formatRub(totalAmount)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-[6px] border border-[#e5e5e5] bg-white px-3.5 py-1.5 text-xs font-medium text-[#111111] hover:bg-[#f5f5f5] cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit(false)}
              disabled={createSaleMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#4a38f5]/30 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#4a38f5] hover:bg-[#4a38f5]/5 disabled:opacity-50 cursor-pointer"
            >
              {createSaleMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Оформить продажу
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit(true)}
              disabled={createSaleMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#4a38f5] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#3d2ee0] disabled:opacity-50 cursor-pointer"
            >
              <Receipt className="h-3.5 w-3.5" />
              Оформить и выставить счёт
            </button>
          </div>
        </div>
      </div>

      <CreateItemModal
        open={Boolean(createItemTarget)}
        initialName={createItemTarget?.initialName}
        onClose={() => setCreateItemTarget(null)}
        onCreated={(created) => {
          if (createItemTarget) {
            handleSelectProduct(createItemTarget.rowIdx, created);
          }
          setCreateItemTarget(null);
        }}
      />

      <CreateOrEditServiceModal
        open={Boolean(createServiceTarget)}
        initialName={createServiceTarget?.initialName}
        onClose={() => setCreateServiceTarget(null)}
        onCreated={(created) => {
          if (createServiceTarget) {
            handleSelectService(createServiceTarget.rowIdx, created);
          }
          setCreateServiceTarget(null);
        }}
      />
    </div>
  );
}
