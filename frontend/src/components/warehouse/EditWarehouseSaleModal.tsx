"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, CreditCard, FileCheck2, Loader2, Plus, Printer, Receipt, Save, Trash2, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { useServices, type ServiceItemDTO } from "@/lib/api/use-services";
import {
  useRealizeWarehouseSale,
  useUpdateWarehouseSale,
  useWarehouseItems,
  type WarehouseItemDTO,
  type WarehouseSaleDTO,
} from "@/lib/api/use-warehouse";
import { CreateItemModal } from "@/components/warehouse/CreateItemModal";
import { CreateOrEditServiceModal } from "@/components/warehouse/CreateOrEditServiceModal";
import { formatRub } from "@/lib/utils/format";
import { useOverlay } from "@/lib/utils/use-scroll-lock";

interface EditWarehouseSaleModalProps {
  open: boolean;
  sale: WarehouseSaleDTO | null;
  onClose: () => void;
  onPrintRealization: (dealId: string) => void;
  onGenerateInvoice?: (sale: WarehouseSaleDTO) => void;
  onPaySale?: (sale: WarehouseSaleDTO) => void;
}

interface SaleFormItem {
  key: string;
  id?: string;
  itemType: "product" | "service";
  itemId: string | null;
  name: string;
  sku: string;
  unit: string;
  quantity: number;
  price: number;
  consumedAt: string | null;
}

export function EditWarehouseSaleModal({
  open,
  sale,
  onClose,
  onPrintRealization,
  onGenerateInvoice,
  onPaySale,
}: EditWarehouseSaleModalProps) {
  const [items, setItems] = useState<SaleFormItem[]>([]);
  const [notes, setNotes] = useState("");
  const [openDropdownIdx, setOpenDropdownIdx] = useState<number | null>(null);
  const [createTarget, setCreateTarget] = useState<{ rowIdx: number; initialName: string } | null>(null);
  const [createServiceTarget, setCreateServiceTarget] = useState<{ rowIdx: number; initialName: string } | null>(null);

  useOverlay(open, { onEscape: onClose });

  const { data: allWarehouseItems = [] } = useWarehouseItems();
  const { data: allServices = [] } = useServices(undefined, open);
  const updateSaleMutation = useUpdateWarehouseSale();
  const realizeSaleMutation = useRealizeWarehouseSale();

  useEffect(() => {
    if (!open || !sale) return;
    setNotes(sale.notes || "");
    setOpenDropdownIdx(null);
    setCreateTarget(null);
    setCreateServiceTarget(null);
    setItems(
      sale.items.map((it, idx) => ({
        key: it.id || `sale_item_${idx}`,
        id: it.id,
        itemType: it.itemType === "service" ? "service" : "product",
        itemId: it.itemId,
        name: it.name,
        sku: it.sku || "",
        unit: it.unit || "шт",
        quantity: it.quantity,
        price: it.price,
        consumedAt: it.consumedAt,
      })),
    );
  }, [open, sale]);

  const totalSum = useMemo(
    () => items.reduce((sum, it) => sum + it.quantity * it.price, 0),
    [items],
  );

  if (!open || !sale) return null;

  const handleAddItem = (itemType: "product" | "service" = "product") => {
    setItems((prev) => {
      const nextIdx = prev.length;
      setOpenDropdownIdx(nextIdx);
      return [
        ...prev,
        {
          key: `new_${Date.now()}_${nextIdx}`,
          itemType,
          itemId: null,
          name: "",
          sku: "",
          unit: itemType === "service" ? "усл" : "шт",
          quantity: 1,
          price: 0,
          consumedAt: null,
        },
      ];
    });
  };

  const handleSelectServiceItem = (idx: number, svc: ServiceItemDTO) => {
    setItems((prev) => {
      const copy = [...prev];
      const cur = copy[idx];
      if (!cur) return prev;
      copy[idx] = {
        ...cur,
        itemType: "service",
        itemId: svc.id,
        name: svc.name,
        sku: "",
        unit: svc.unit || "усл",
        price: Number(svc.defaultPrice ?? 0),
      };
      return copy;
    });
    setOpenDropdownIdx(null);
    setCreateServiceTarget(null);
  };

  const handleSelectWarehouseItem = (idx: number, matched: WarehouseItemDTO) => {
    setItems((prev) => {
      const copy = [...prev];
      const cur = copy[idx];
      if (!cur) return prev;
      copy[idx] = {
        ...cur,
        itemId: matched.id,
        name: matched.name,
        sku: matched.sku || cur.sku,
        unit: matched.unit || cur.unit || "шт",
        price: Number(matched.retailPrice || matched.price || matched.costPrice || cur.price || 0),
      };
      return copy;
    });
    setOpenDropdownIdx(null);
    setCreateTarget(null);
  };

  const handleNameChange = (idx: number, val: string) => {
    setItems((prev) => {
      const copy = [...prev];
      const cur = copy[idx];
      if (!cur) return prev;
      const matched = allWarehouseItems.find(
        (wi) => wi.name.trim().toLowerCase() === val.trim().toLowerCase(),
      );
      if (matched) {
        copy[idx] = {
          ...cur,
          itemId: matched.id,
          name: matched.name,
          sku: matched.sku || cur.sku,
          unit: matched.unit || cur.unit || "шт",
          price: Number(matched.retailPrice || matched.price || matched.costPrice || cur.price || 0),
        };
      } else {
        copy[idx] = { ...cur, name: val, itemId: null };
      }
      return copy;
    });
    setOpenDropdownIdx(idx);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (items.length === 0) {
      toast.error("В продаже должна остаться хотя бы одна позиция");
      return;
    }
    const emptyIdx = items.findIndex((it) => !it.name.trim());
    if (emptyIdx !== -1) {
      toast.error(`Укажите наименование товара для позиции №${emptyIdx + 1}`);
      return;
    }

    try {
      await updateSaleMutation.mutateAsync({
        dealId: sale.dealId,
        payload: {
          notes: notes.trim(),
          items: items.map((it) => ({
            id: it.id,
            item_type: it.itemType,
            item_id: it.itemId,
            name: it.name.trim(),
            sku: it.sku,
            unit: it.unit,
            quantity: it.quantity,
            price: it.price,
          })),
        },
      });
      toast.success(`Продажа «${sale.dealTitle}» обновлена`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось обновить продажу");
    }
  };

  const handleRealize = async () => {
    try {
      const res = await realizeSaleMutation.mutateAsync(sale.dealId);
      if (res.status === "realized") {
        toast.success(`Реализация №${res.realizationNumber} проведена, товары списаны со склада`);
      } else {
        toast.warning(
          `Накладная №${res.realizationNumber} создана в черновике: не хватило остатков на складе (${res.purchaseRequestsCreated} поз. в закупке)`,
        );
      }
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось провести реализацию");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in-0 duration-150">
      <div
        className="w-full max-w-2xl rounded-2xl border border-[#e5e5e5] bg-white shadow-xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={() => setOpenDropdownIdx(null)}
      >
        <div className="flex items-center justify-between border-b border-[#e5e5e5] px-5 py-3.5 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[#111111] truncate">
              Редактирование продажи {sale.realizationNumber || sale.orderNumber}
            </h2>
            <p className="text-xs text-[#666666] truncate mt-0.5">
              Сделка: {sale.dealTitle}
              {sale.companyName ? ` · ${sale.companyName}` : sale.contactName ? ` · ${sale.contactName}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#888888] hover:bg-[#f5f5f5] hover:text-[#111111] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden p-5 gap-4">
          <div className="flex-1 flex flex-col overflow-hidden rounded-[8px] border border-[#e5e5e5] bg-white min-h-[220px]">
            <div className="flex items-center justify-between border-b border-[#e5e5e5] bg-[#fafafa] px-4 py-2 text-[11px] font-semibold text-[#666666] uppercase tracking-wider">
              <span>Позиции в продаже ({items.length} поз.)</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAddItem("product")}
                  className="inline-flex items-center gap-1 rounded-[6px] border border-[#4a38f5]/25 bg-white px-2.5 py-1 text-[11px] font-medium normal-case tracking-normal text-[#4a38f5] hover:bg-[#4a38f5]/5 transition-colors cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  Добавить товар
                </button>
                <button
                  type="button"
                  onClick={() => handleAddItem("service")}
                  className="inline-flex items-center gap-1 rounded-[6px] border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-medium normal-case tracking-normal text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
                >
                  <Wrench className="h-3 w-3" />
                  Добавить услугу
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#f0f0f0] p-1">
              {items.map((it, idx) => {
                const searchTerm = it.name.trim().toLowerCase();
                const filteredCatalog =
                  openDropdownIdx === idx
                    ? allWarehouseItems
                        .filter(
                          (wi) =>
                            !searchTerm ||
                            wi.name.toLowerCase().includes(searchTerm) ||
                            (wi.sku && wi.sku.toLowerCase().includes(searchTerm)),
                        )
                        .slice(0, 20)
                    : [];

                return (
                  <div key={it.key} className="p-3 hover:bg-[#fbfbfb] space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 relative" onClick={(e) => e.stopPropagation()}>
                        <div className="relative flex items-center">
                          <input
                            type="text"
                            required
                            value={it.name}
                            onFocus={() => setOpenDropdownIdx(idx)}
                            onChange={(e) => handleNameChange(idx, e.target.value)}
                            placeholder="Название товара или артикул..."
                            className="w-full h-8 rounded-[6px] border border-[#e5e5e5] bg-white pl-2.5 pr-20 text-[13px] font-medium text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                          />
                          {it.itemId && (
                            <span className="absolute right-2 inline-flex items-center gap-1 rounded-[4px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 pointer-events-none">
                              <Check className="h-2.5 w-2.5" />
                              Склад
                            </span>
                          )}
                        </div>

                        {openDropdownIdx === idx && (
                          <div className="absolute left-0 right-0 top-full mt-1 z-30 max-h-52 overflow-y-auto rounded-[8px] border border-[#e5e5e5] bg-white shadow-lg py-1 text-xs divide-y divide-[#f5f5f5]">
                            {it.itemType === "service" ? (
                              <>
                                {allServices
                                  .filter((s) => !searchTerm || s.name.toLowerCase().includes(searchTerm))
                                  .slice(0, 20)
                                  .map((s) => (
                                    <button
                                      key={s.id}
                                      type="button"
                                      onClick={() => handleSelectServiceItem(idx, s)}
                                      className="w-full text-left px-3 py-1.5 hover:bg-[#fbfbfb] flex items-center justify-between gap-2 cursor-pointer"
                                    >
                                      <div className="min-w-0 flex-1 font-medium text-[#111111] truncate">
                                        {s.name}
                                      </div>
                                      <span className="font-mono text-[11px] font-medium text-[#111111] shrink-0">
                                        {formatRub(s.defaultPrice)}
                                      </span>
                                    </button>
                                  ))}
                                <div className="p-1 bg-[#fbfbfb]">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenDropdownIdx(null);
                                      setCreateServiceTarget({ rowIdx: idx, initialName: it.name.trim() });
                                    }}
                                    className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded-[6px] cursor-pointer"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                    <span>Создать услугу в справочнике</span>
                                  </button>
                                </div>
                              </>
                            ) : (
                              <>
                                {filteredCatalog.length > 0 ? (
                                  filteredCatalog.map((wi) => (
                                    <button
                                      key={wi.id}
                                      type="button"
                                      onClick={() => handleSelectWarehouseItem(idx, wi)}
                                      className="w-full text-left px-3 py-1.5 hover:bg-[#fbfbfb] flex items-center justify-between gap-2 cursor-pointer"
                                    >
                                      <div className="min-w-0 flex-1">
                                        <div className="font-medium text-[#111111] truncate">{wi.name}</div>
                                        <div className="text-[11px] text-[#666666] flex items-center gap-2">
                                          {wi.sku && <span className="font-mono">{wi.sku}</span>}
                                          <span>Остаток: {wi.availableStock} {wi.unit}</span>
                                        </div>
                                      </div>
                                      <span className="font-mono text-[11px] font-medium text-[#111111] shrink-0">
                                        {formatRub(Number(wi.retailPrice || wi.price || wi.costPrice || 0))}
                                      </span>
                                    </button>
                                  ))
                                ) : (
                                  <div className="px-3 py-2 text-center text-[#888888]">
                                    Товары на складе не найдены
                                  </div>
                                )}
                                <div className="p-1 bg-[#fbfbfb]">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenDropdownIdx(null);
                                      setCreateTarget({ rowIdx: idx, initialName: it.name.trim() });
                                    }}
                                    className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#4a38f5] hover:bg-[#4a38f5]/5 rounded-[6px] cursor-pointer"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                    <span>Создать товар в базе склада</span>
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-[13px] font-bold text-[#111111]">
                          {formatRub(it.quantity * it.price)}
                        </span>
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                            title="Удалить позицию"
                            className="p-1 rounded-[6px] text-[#888888] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-1 text-xs">
                      <div>
                        {it.consumedAt ? (
                          <span className="inline-flex items-center rounded-[4px] border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                            Списано со склада
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-[4px] border border-[#e5e5e5] bg-[#f5f5f5] px-2 py-0.5 text-[11px] font-medium text-[#666666]">
                            Не списано
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="text-[11px] text-[#666666]">Кол-во:</label>
                        <input
                          type="number"
                          min={0.01}
                          step="any"
                          value={it.quantity}
                          onChange={(e) => {
                            const val = Math.max(0.01, parseFloat(e.target.value) || 1);
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, quantity: val } : row)),
                            );
                          }}
                          className="w-16 h-7 rounded-[6px] border border-[#e5e5e5] px-2 text-right font-mono text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                        />
                        <label className="text-[11px] text-[#666666] ml-1">Цена:</label>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={it.price}
                          onChange={(e) => {
                            const val = Math.max(0, parseFloat(e.target.value) || 0);
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, price: val } : row)),
                            );
                          }}
                          className="w-24 h-7 rounded-[6px] border border-[#e5e5e5] px-2 text-right font-mono text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-none"
                        />
                        <span className="text-[11px] text-[#666666]">₽</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#111111] mb-1">
              Примечания к реализации
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Комментарий к отгрузке / накладной..."
              className="w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 text-[13px] text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none resize-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e5e5e5] pt-3 shrink-0">
            <div className="text-xs text-[#666666]">
              Итого:{" "}
              <b className="font-mono text-sm font-bold text-[#111111] ml-1">
                {formatRub(totalSum)}
              </b>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onPrintRealization(sale.dealId)}
                className="flex h-8 items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-medium text-[#111111] hover:bg-[#fafafa] cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                Накладная
              </button>
              {onGenerateInvoice && (
                <button
                  type="button"
                  onClick={() => onGenerateInvoice(sale)}
                  className="flex h-8 items-center gap-1.5 rounded-[8px] border border-[#4a38f5]/30 bg-[#4a38f5]/5 px-3 text-xs font-medium text-[#4a38f5] hover:bg-[#4a38f5]/10 cursor-pointer"
                >
                  <Receipt className="h-3.5 w-3.5" />
                  Выставить счёт
                </button>
              )}
              {onPaySale && sale.paymentStatus !== "paid" && (
                <button
                  type="button"
                  onClick={() => onPaySale(sale)}
                  className="flex h-8 items-center gap-1.5 rounded-[8px] border border-emerald-200 bg-emerald-50 px-3 text-xs font-medium text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  Принять оплату
                </button>
              )}
              {sale.realizationStatus !== "realized" && (
                <button
                  type="button"
                  disabled={realizeSaleMutation.isPending}
                  onClick={handleRealize}
                  className="flex h-8 items-center gap-1.5 rounded-[8px] border border-emerald-200 bg-emerald-50 px-3 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                >
                  {realizeSaleMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileCheck2 className="h-3.5 w-3.5" />
                  )}
                  Провести реализацию
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="h-8 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-medium text-[#111111] hover:bg-[#fafafa] cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={updateSaleMutation.isPending}
                className="flex h-8 items-center gap-1.5 rounded-[8px] bg-[#4a38f5] px-4 text-xs font-medium text-white hover:bg-[#3d2ee0] disabled:opacity-50 cursor-pointer"
              >
                {updateSaleMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Сохранить
              </button>
            </div>
          </div>
        </form>
      </div>

      <CreateItemModal
        open={createTarget !== null}
        initialName={createTarget?.initialName}
        onClose={() => setCreateTarget(null)}
        onCreated={(createdItem) => {
          if (createTarget && createdItem) {
            handleSelectWarehouseItem(createTarget.rowIdx, createdItem);
          }
          setCreateTarget(null);
        }}
      />

      <CreateOrEditServiceModal
        open={createServiceTarget !== null}
        initialName={createServiceTarget?.initialName}
        onClose={() => setCreateServiceTarget(null)}
        onCreated={(createdSvc) => {
          if (createServiceTarget && createdSvc) {
            handleSelectServiceItem(createServiceTarget.rowIdx, createdSvc);
          }
          setCreateServiceTarget(null);
        }}
      />
    </div>
  );
}
