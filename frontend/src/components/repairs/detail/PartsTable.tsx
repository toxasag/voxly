"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { Package, Plus, Trash2, ShoppingCart, Check, AlertCircle, Loader2, Boxes, Pencil, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { PartItem } from "@/lib/repairs/repairs.types";
import {
  useWarehouseItems,
  useWarehouseSettings,
  useCreatePurchaseRequest,
  usePurchaseRequests,
  warehouseKeys,
  type WarehouseItemDTO,
} from "@/lib/api/use-warehouse";
import { useCreatePart, useUpdatePart, useDeletePart } from "@/lib/api/use-repairs";
import { PartAddModal } from "./PartAddModal";
import { cn, matchesWarehouseItem } from "@/lib/utils";
import { useClickOutside } from "@/lib/hooks/use-click-outside";

interface PartsTableProps {
  orderId?: string;
  items: PartItem[];
  onChange?: (items: PartItem[]) => void;
  onDraftStateChange?: (draftLabel: string | null) => void;
}

function formatCost(amount: number): string {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(amount);
}

export function PartsTable({ orderId, items, onChange, onDraftStateChange }: PartsTableProps) {
  const [newName, setNewName] = useState("");
  const [newArticle, setNewArticle] = useState("");
  const [newQty, setNewQty] = useState("1");
  const [newRetail, setNewRetail] = useState("");
  const [newCostPrice, setNewCostPrice] = useState("");
  const [selectedWarehouseItem, setSelectedWarehouseItem] = useState<WarehouseItemDTO | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingPricePartId, setEditingPricePartId] = useState<string | null>(null);
  const [editingPriceValue, setEditingPriceValue] = useState("");
  const [savingPricePartId, setSavingPricePartId] = useState<string | null>(null);
  const [addToPurchaseRequest, setAddToPurchaseRequest] = useState(false);
  const [partAddModalOpen, setPartAddModalOpen] = useState(false);

  const comboboxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!onDraftStateChange) return;
    const trimmedName = newName.trim();
    const trimmedArticle = newArticle.trim();
    const hasDraft = Boolean(
      trimmedName ||
        selectedWarehouseItem !== null ||
        trimmedArticle ||
        newRetail.trim() ||
        newCostPrice.trim(),
    );
    onDraftStateChange(
      hasDraft
        ? trimmedName || selectedWarehouseItem?.name || trimmedArticle || "Новая запчасть"
        : null,
    );
  }, [newName, newArticle, newRetail, newCostPrice, selectedWarehouseItem, onDraftStateChange]);

  useEffect(() => {
    return () => {
      onDraftStateChange?.(null);
    };
  }, [onDraftStateChange]);

  const { data: warehouseItems = [], isLoading: isWarehouseLoading } = useWarehouseItems();
  const { data: warehouseSettings } = useWarehouseSettings();
  const allowNegativeStock = warehouseSettings ? Boolean(warehouseSettings.allowNegativeStock) : true;
  const { data: purchaseRequests = [] } = usePurchaseRequests(undefined, orderId);
  const createPartMutation = useCreatePart();
  const updatePartMutation = useUpdatePart();
  const deletePartMutation = useDeletePart();
  const createPurchaseMutation = useCreatePurchaseRequest();

  // Закрытие выпадающего списка при клике снаружи или Escape
  useClickOutside(comboboxRef, () => setCatalogOpen(false), catalogOpen);

  // Многословная фильтрация номенклатуры склада по названию, артикулу, бренду, категории и моделям
  const filteredWarehouseItems = warehouseItems.filter((wi) =>
    matchesWarehouseItem(wi, newName),
  );

  const queryClient = useQueryClient();

  const handleSelectWarehouseItem = (item: WarehouseItemDTO) => {
    setSelectedWarehouseItem(item);
    setNewName(item.name);
    setNewArticle(item.sku || "Б/А");
    setNewRetail(String(item.retailPrice ?? 0));
    setNewCostPrice(String(item.fifoCostPrice ?? item.costPrice ?? 0));
    setCatalogOpen(false);
  };

  const handleAdd = useCallback(async () => {
    const name = newName.trim();
    const article = newArticle.trim() || "Б/А";
    const qtyNum = parseInt(newQty, 10) || 1;
    const retailNum = isNaN(parseFloat(newRetail)) ? 0 : Math.max(0, parseFloat(newRetail));
    const costNum = isNaN(parseFloat(newCostPrice)) ? 0 : Math.max(0, parseFloat(newCostPrice));

    if (!name || qtyNum < 1) {
      return;
    }

    if (orderId) {
      try {
        await createPartMutation.mutateAsync({
          orderId,
          payload: {
            name,
            article,
            quantity: qtyNum,
            retail_price: retailNum,
            cost_price: costNum,
            warehouse_item_id: selectedWarehouseItem?.id,
            add_to_purchase_request: addToPurchaseRequest,
          },
        });
        toast.success(
          `Запчасть «${name}» добавлена${
            selectedWarehouseItem ? " (со склада)" : ""
          }${addToPurchaseRequest ? " + создана заявка на закупку" : ""}`,
        );
        setNewName("");
        setNewArticle("");
        setNewQty("1");
        setNewRetail("");
        setNewCostPrice("");
        setSelectedWarehouseItem(null);
        setAddToPurchaseRequest(false);
        setCatalogOpen(false);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Не удалось добавить запчасть");
      }
    } else {
      const newItem: PartItem = {
        id: `p${Date.now()}`,
        name,
        article,
        quantity: qtyNum,
        retail_price: retailNum,
        cost_price: costNum,
        warehouse_item_id: selectedWarehouseItem?.id,
        status: selectedWarehouseItem ? "reserved" : "used",
      };

      onChange?.([...items, newItem]);
      setNewName("");
      setNewArticle("");
      setNewQty("1");
      setNewRetail("");
      setNewCostPrice("");
      setSelectedWarehouseItem(null);
      setAddToPurchaseRequest(false);
      setCatalogOpen(false);
    }
  }, [
    newName,
    newArticle,
    newQty,
    newRetail,
    newCostPrice,
    orderId,
    selectedWarehouseItem,
    addToPurchaseRequest,
    createPartMutation,
    items,
    onChange,
  ]);

  const handleStartEditPrice = useCallback((item: PartItem) => {
    setEditingPricePartId(item.id);
    setEditingPriceValue(String(item.retail_price ?? 0));
  }, []);

  const handleCancelEditPrice = useCallback(() => {
    setEditingPricePartId(null);
    setEditingPriceValue("");
  }, []);

  const handleSaveEditPrice = useCallback(
    async (item: PartItem) => {
      const parsed = parseFloat(editingPriceValue);
      if (isNaN(parsed) || parsed < 0) {
        toast.error("Укажите корректную розничную цену");
        return;
      }
      if (Math.abs(parsed - item.retail_price) < 0.001) {
        setEditingPricePartId(null);
        return;
      }

      if (orderId) {
        setSavingPricePartId(item.id);
        try {
          await updatePartMutation.mutateAsync({
            orderId,
            partId: item.id,
            payload: { retail_price: parsed },
          });
          toast.success(
            item.warehouse_item_id && parsed > 0
              ? `Розничная цена «${item.name}» обновлена в наряде и на складе`
              : `Розничная цена «${item.name}» обновлена`,
          );
          setEditingPricePartId(null);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Не удалось обновить розничную цену");
        } finally {
          setSavingPricePartId(null);
        }
      } else {
        onChange?.(
          items.map((it) => (it.id === item.id ? { ...it, retail_price: parsed } : it)),
        );
        setEditingPricePartId(null);
      }
    },
    [editingPriceValue, orderId, updatePartMutation, items, onChange],
  );

  const handleDelete = useCallback(
    async (id: string, name: string) => {
      if (orderId) {
        setDeletingId(id);
        try {
          await deletePartMutation.mutateAsync({
            orderId,
            partId: id,
          });
          toast.success(`Запчасть «${name}» удалена (резерв снят)`);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Не удалось удалить запчасть");
        } finally {
          setDeletingId(null);
        }
      } else {
        onChange?.(items.filter((item) => item.id !== id));
      }
    },
    [orderId, deletePartMutation, items, onChange],
  );

  const handleCreatePurchase = async (
    partName: string,
    sku: string,
    qty: number,
    estPrice: number,
    itemId?: string,
  ) => {
    try {
      await createPurchaseMutation.mutateAsync({
        repair_order_id: orderId,
        item_id: itemId || (selectedWarehouseItem?.name === partName ? selectedWarehouseItem.id : undefined),
        item_name: partName,
        sku: sku || "Б/А",
        quantity: qty > 0 ? qty : 1,
        estimated_price: estPrice > 0 ? estPrice : undefined,
        comment: `Заявка из наряда на ремонт`,
      });
      void queryClient.invalidateQueries({ queryKey: [...warehouseKeys.all, "purchases"] });
      toast.success(`Заявка на закупку «${partName}» создана`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка при создании заявки на закупку");
    }
  };

  const requestedQty = parseInt(newQty, 10) || 1;
  const isStockDeficit = selectedWarehouseItem ? selectedWarehouseItem.availableStock < requestedQty : false;
  const isBlockedByStock = isStockDeficit && !allowNegativeStock;

  const isAdding = createPartMutation.isPending;
  const canAdd =
    !isAdding &&
    !isBlockedByStock &&
    newName.trim().length > 0 &&
    (parseInt(newQty, 10) || 0) >= 1;

  const totalRetail = items.reduce((sum, item) => sum + item.retail_price * item.quantity, 0);
  const totalCost = items.reduce((sum, item) => sum + item.cost_price * item.quantity, 0);
  const totalMargin = totalRetail - totalCost;

  return (
    <div className="rounded-[8px] border border-[#e5e5e5] bg-white shadow-2xs">
      <div className="flex items-center gap-2 border-b border-[#e5e5e5] px-4 py-3 bg-[#fafafa]">
        <Package className="h-4 w-4 text-[#666666]" />
        <span className="text-sm font-semibold text-[#111111]">Использованные запчасти</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-[#888888]">{items.length} позиций</span>
          {orderId && (
            <>
              <button
                type="button"
                onClick={() => setPartAddModalOpen(true)}
                className="flex items-center gap-1 rounded-[6px] border border-[#e5e5e5] bg-white px-2 py-0.5 text-xs font-medium text-[#4a38f5] hover:bg-[#4a38f5]/10 hover:border-[#4a38f5]/30 transition-colors cursor-pointer shadow-2xs"
                title="Добавить запчасть в наряд"
              >
                <Plus className="h-3 w-3" /> Добавить запчасть
              </button>
              <span className="flex items-center gap-1 rounded-[4px] bg-[#f0f0f0] px-2 py-0.5 text-[11px] text-[#666666]">
                <Boxes className="h-3 w-3 text-[#4a38f5]" /> Авторезерв со склада
              </span>
            </>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-[#e5e5e5] bg-[#fafafa]">
              <th className="px-4 py-2.5 text-left text-[11px] font-semibold text-[#666666] uppercase tracking-wider">
                Запчасть
              </th>
              <th className="px-4 py-2.5 text-left text-[11px] font-semibold text-[#666666] uppercase tracking-wider w-[120px]">
                Артикул
              </th>
              <th className="px-4 py-2.5 text-center text-[11px] font-semibold text-[#666666] uppercase tracking-wider w-[70px]">
                Кол-во
              </th>
              <th className="px-4 py-2.5 text-right text-[11px] font-semibold text-[#666666] uppercase tracking-wider w-[105px]">
                Цена
              </th>
              <th className="px-4 py-2.5 text-right text-[11px] font-semibold text-[#666666] uppercase tracking-wider w-[105px]">
                Сумма
              </th>
              <th className="px-4 py-2.5 text-right text-[11px] font-semibold text-[#666666] uppercase tracking-wider w-[105px]">
                Закупка
              </th>
              <th className="px-4 py-2.5 text-right text-[11px] font-semibold text-[#666666] uppercase tracking-wider w-[90px]">
                Наценка
              </th>
              <th className="px-4 py-2.5 w-[160px] text-right" />
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f0f0f0]">
            {items.map((item) => {
              const itemTotalRetail = item.retail_price * item.quantity;
              const itemTotalCost = item.cost_price * item.quantity;
              const margin = itemTotalRetail - itemTotalCost;
              const markupPct = itemTotalCost > 0 ? Math.round((margin / itemTotalCost) * 100) : 0;
              const allocations = item.batch_allocations ?? [];

              const whItem = item.warehouse_item_id
                ? warehouseItems.find((w) => w.id === item.warehouse_item_id)
                : warehouseItems.find((w) => w.name.toLowerCase().trim() === item.name.toLowerCase().trim());
              const isOutOfStock = whItem
                ? (whItem.availableStock <= 0 || whItem.totalStock <= 0)
                : (item.status === "needs_purchase" || item.status === "out_of_stock");
              const purchaseReq = purchaseRequests.find(
                (pr) =>
                  (item.warehouse_item_id && pr.itemId === item.warehouse_item_id) ||
                  pr.itemName.toLowerCase().trim() === item.name.toLowerCase().trim(),
              );
              const hasPurchase = !!purchaseReq;

              return (
                <tr key={item.id} className="transition-colors hover:bg-[#f5f5f5]">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-[13px] font-medium text-[#111111]">{item.name}</p>
                      {item.warehouse_item_id && (
                        <span className="inline-flex items-center rounded-[4px] bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 border border-sky-200">
                          Склад
                        </span>
                      )}
                      {item.status === "reserved" && (
                        <span className="inline-flex items-center rounded-[4px] bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 border border-amber-200">
                          Резерв
                        </span>
                      )}
                      {isOutOfStock && (
                        <span className="inline-flex items-center rounded-[4px] bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 border border-rose-200">
                          Нет в наличии
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-xs font-mono text-[#666666]">{item.article}</span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    <span className="text-[13px] font-mono text-[#111111]">{item.quantity}</span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {editingPricePartId === item.id ? (
                      <div className="inline-flex items-center justify-end gap-1">
                        <input
                          type="number"
                          min={0}
                          step={1}
                          autoFocus
                          value={editingPriceValue}
                          onChange={(e) => setEditingPriceValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void handleSaveEditPrice(item);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              handleCancelEditPrice();
                            }
                          }}
                          aria-label={`Розничная цена: ${item.name}`}
                          className="w-[78px] rounded-[6px] border border-[#4a38f5] bg-white py-0.5 px-1.5 text-right text-xs font-semibold font-mono tabular-nums text-[#111111] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20 [-moz-appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveEditPrice(item)}
                          disabled={savingPricePartId === item.id}
                          aria-label={`Сохранить цену: ${item.name}`}
                          title="Сохранить розничную цену"
                          className="rounded p-1 text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer disabled:opacity-40"
                        >
                          {savingPricePartId === item.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleCancelEditPrice}
                          disabled={savingPricePartId === item.id}
                          aria-label="Отменить редактирование цены"
                          title="Отмена"
                          className="rounded p-1 text-[#888888] hover:text-[#111111] hover:bg-[#f0f0f0] transition-colors cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleStartEditPrice(item)}
                        title="Изменить розничную цену (сохранится в наряде и карточке товара на складе)"
                        className="group/price inline-flex items-center justify-end gap-1 rounded-[4px] px-1.5 py-0.5 text-[13px] font-semibold text-[#111111] font-mono tabular-nums hover:bg-[#4a38f5]/8 hover:text-[#4a38f5] transition-colors cursor-pointer"
                      >
                        <span>{formatCost(item.retail_price)}</span>
                        <Pencil className="h-3 w-3 opacity-0 group-hover/price:opacity-100 transition-opacity text-[#4a38f5]" />
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <span className="text-[13px] font-semibold text-[#111111] font-mono tabular-nums">
                      {formatCost(itemTotalRetail)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex flex-col items-end">
                      <span className="text-[13px] text-[#666666] font-mono">
                        {formatCost(item.cost_price)}
                      </span>
                      {allocations.length > 0 && (
                        <span
                          className="text-[10px] font-mono text-[#888888]"
                          title={allocations
                            .map(
                              (a) =>
                                `${a.batchNumber ? `Партия ${a.batchNumber}` : "Без партии"}: ${a.quantity} × ${formatCost(a.unitCost)}`,
                            )
                            .join("; ")}
                        >
                          {allocations.length === 1
                            ? `FIFO: ${formatCost(allocations[0].unitCost)}`
                            : `FIFO (${allocations.length} парт.)`}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div>
                      <span className="text-[13px] font-semibold text-emerald-700 font-mono">
                        {formatCost(margin)}
                      </span>
                      <span className="block text-[10px] text-emerald-700/80">
                        {markupPct >= 0 ? `+${markupPct}%` : `${markupPct}%`}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {orderId && hasPurchase && (
                        <span
                          className="inline-flex items-center gap-1 rounded-[4px] bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 border border-sky-200"
                          title={`Заявка создана: статус ${purchaseReq.status}`}
                        >
                          <ShoppingCart className="h-3 w-3 text-sky-600" />
                          В закупке
                        </span>
                      )}
                      {orderId && !hasPurchase && isOutOfStock && (
                        <button
                          type="button"
                          onClick={() => handleCreatePurchase(item.name, item.article, item.quantity, item.cost_price, item.warehouse_item_id || whItem?.id)}
                          className="flex items-center gap-1 rounded-[4px] bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100 transition-colors cursor-pointer"
                          title="Сформировать заявку на закупку (детали нет в наличии)"
                        >
                          <ShoppingCart className="h-3 w-3 text-amber-700" />
                          Отметить для заказа
                        </button>
                      )}
                      {orderId && !hasPurchase && !isOutOfStock && (
                        <button
                          type="button"
                          onClick={() => handleCreatePurchase(item.name, item.article, item.quantity, item.cost_price, item.warehouse_item_id || whItem?.id)}
                          className="rounded p-1 text-[#888888] hover:text-[#4a38f5] hover:bg-slate-100 transition-colors"
                          title="Создать заявку на закупку"
                        >
                          <ShoppingCart className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(item.id, item.name)}
                        disabled={deletingId === item.id}
                        className="rounded p-1 text-[#888888] hover:text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-40"
                        title="Удалить запчасть"
                      >
                        {deletingId === item.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-rose-500" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center">
                  <p className="text-sm text-[#888888]">Запчасти пока не добавлены.</p>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Выбор из склада / Добавление */}
      <div className="border-t border-[#e5e5e5] bg-[#fafafa] px-4 py-3 space-y-2">
        <div className="flex items-center gap-2">
          {/* Складской автокомплит */}
          <div ref={comboboxRef} className="relative flex-1">
            <div className="relative">
              <input
                type="text"
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  setSelectedWarehouseItem(null);
                  setCatalogOpen(true);
                }}
                onFocus={() => setCatalogOpen(true)}
                placeholder="Поиск по складу или название запчасти..."
                className="w-full rounded-[8px] border border-[#e5e5e5] bg-white py-1.5 pl-3 pr-8 text-[13px] text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
              />
              <Boxes className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#888888]" />
            </div>

            {catalogOpen && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-[8px] border border-[#e5e5e5] bg-white p-1 shadow-lg">
                <div className="px-2 py-1 text-[11px] font-semibold text-[#888888] uppercase tracking-wider">
                  Номенклатура склада
                </div>
                {isWarehouseLoading && (
                  <div className="flex items-center justify-center py-3 text-xs text-[#888888]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Загрузка остатков...
                  </div>
                )}
                {!isWarehouseLoading && filteredWarehouseItems.length > 0 && (
                  <div className="space-y-0.5">
                    {filteredWarehouseItems.map((wi) => {
                      const isOutOfStock = wi.availableStock <= 0;
                      const effectiveCost = wi.fifoCostPrice ?? wi.costPrice ?? 0;
                      const margin = (wi.retailPrice ?? 0) - effectiveCost;
                      const markupPct = effectiveCost > 0 ? Math.round((margin / effectiveCost) * 100) : 0;
                      return (
                        <button
                          key={wi.id}
                          type="button"
                          onClick={() => handleSelectWarehouseItem(wi)}
                          className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[#fafafa]"
                        >
                          <div className="min-w-0 flex-1 pr-2">
                            <span className="font-medium text-[#111111] truncate block">{wi.name}</span>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#888888]">
                              {wi.sku && <span className="font-mono">{wi.sku}</span>}
                              {wi.brand && <span>{wi.sku ? "· " : ""}{wi.brand}</span>}
                              {wi.modelNames && wi.modelNames.length > 0 && (
                                <span className="truncate text-[#666666]">
                                  · {wi.modelNames.join(", ")}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <span
                              className={cn(
                                "inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold font-mono",
                                isOutOfStock
                                  ? "bg-rose-50 text-rose-700 border border-rose-200"
                                  : "bg-emerald-50 text-emerald-700 border border-emerald-200",
                              )}
                            >
                              Доступно: {wi.availableStock} {wi.unit}
                            </span>
                            <div className="flex items-center justify-end gap-2 text-[11px] font-mono mt-0.5">
                              <span className="text-[#111111] font-medium">Розница: {formatCost(wi.retailPrice)}</span>
                              <span className="text-[#666666]">
                                Закупка{(wi.activeBatchesCount ?? 0) > 0 ? " FIFO" : ""}: {formatCost(effectiveCost)}
                              </span>
                              {margin > 0 && effectiveCost > 0 && (
                                <span className="text-emerald-700 font-medium">Наценка: +{markupPct}%</span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
                {!isWarehouseLoading && filteredWarehouseItems.length === 0 && (
                  <div className="p-2 space-y-1.5">
                    <div className="text-xs text-[#888888]">
                      {warehouseItems.length === 0
                        ? "Склад пока пуст. Запчасть можно добавить вручную или через форму."
                        : "На складе позиций не найдено."}
                    </div>
                    {newName.trim().length > 0 && orderId && (
                      <button
                        type="button"
                        onClick={() => {
                          setCatalogOpen(false);
                          setPartAddModalOpen(true);
                        }}
                        className="flex w-full items-center gap-1.5 rounded-[6px] bg-[#4a38f5]/5 border border-[#4a38f5]/20 px-2.5 py-1.5 text-xs font-medium text-[#4a38f5] hover:bg-[#4a38f5]/10 transition-colors text-left cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Добавить «<span className="font-semibold">{newName.trim()}</span>» через форму
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <input
            type="text"
            value={newArticle}
            onChange={(e) => setNewArticle(e.target.value)}
            placeholder="Артикул"
            className="w-[110px] rounded-[8px] border border-[#e5e5e5] bg-white py-1.5 px-3 text-[13px] font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20"
          />
          <input
            type="number"
            min={1}
            value={newQty}
            onChange={(e) => setNewQty(e.target.value)}
            placeholder="1"
            title="Количество"
            className="w-[60px] rounded-[8px] border border-[#e5e5e5] bg-white py-1.5 px-2 text-[13px] text-center font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20 [-moz-appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <div className="relative w-[110px]">
            <input
              type="number"
              min={0}
              step={1}
              value={newRetail}
              onChange={(e) => setNewRetail(e.target.value)}
              placeholder="0"
              title="Розничная цена"
              className="w-full rounded-[8px] border border-[#e5e5e5] bg-white py-1.5 pl-2 pr-12 text-[13px] text-right font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20 [-moz-appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-[#888888]">₽ розн.</span>
          </div>
          <div className="relative w-[110px]">
            <input
              type="number"
              min={0}
              step={1}
              value={newCostPrice}
              onChange={(e) => setNewCostPrice(e.target.value)}
              placeholder="0"
              title="Себестоимость (закупка)"
              className="w-full rounded-[8px] border border-[#e5e5e5] bg-white py-1.5 pl-2 pr-11 text-[13px] text-right font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-none focus:ring-1 focus:ring-[#4a38f5]/20 [-moz-appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-[#888888]">₽ зак.</span>
          </div>
          <button
            type="button"
            onClick={handleAdd}
            disabled={!canAdd}
            className={cn(
              "shrink-0 rounded-[8px] p-2 transition-colors",
              canAdd
                ? "bg-[#4a38f5] text-white hover:bg-[#3d2ee0]"
                : "bg-[#f0f0f0] text-[#888888] cursor-not-allowed",
            )}
            title={isBlockedByStock ? "Товар отсутствует на складе (продажа в минус отключена)" : "Добавить запчасть"}
          >
            {isAdding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          </button>
        </div>

        {/* Предупреждение о наличии / нехватке на складе и действия */}
        {selectedWarehouseItem ? (
          <div className="flex items-center justify-between rounded-[6px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-xs">
            <div className="flex items-center gap-2">
              {selectedWarehouseItem.availableStock >= (parseInt(newQty, 10) || 1) ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span className="text-[#111111]">
                    В наличии на складе: <b>{selectedWarehouseItem.availableStock}</b> {selectedWarehouseItem.unit} (будет зарезервировано)
                  </span>
                </>
              ) : allowNegativeStock ? (
                <>
                  <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                  <span className="text-amber-800 font-medium">
                    Недостаточно на складе: доступно <b>{selectedWarehouseItem.availableStock}</b> {selectedWarehouseItem.unit}.{" "}
                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800 border border-amber-200">
                      Продажа в минус разрешена (дефицит)
                    </span>
                  </span>
                </>
              ) : (
                <>
                  <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
                  <span className="text-rose-800 font-medium">
                    Нет в наличии на складе: доступно <b>{selectedWarehouseItem.availableStock}</b> {selectedWarehouseItem.unit}.{" "}
                    <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-800 border border-rose-200">
                      Продажа в минус выключена (добавление заблокировано)
                    </span>
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5 cursor-pointer text-xs text-[#111111] select-none hover:text-[#4a38f5] transition-colors">
                <input
                  type="checkbox"
                  checked={addToPurchaseRequest}
                  onChange={(e) => setAddToPurchaseRequest(e.target.checked)}
                  className="h-3.5 w-3.5 rounded-[4px] border-[#e5e5e5] text-[#4a38f5] focus:ring-[#4a38f5] cursor-pointer"
                />
                <span className="text-xs font-medium">В заявку на закупку</span>
              </label>

              {selectedWarehouseItem.availableStock < (parseInt(newQty, 10) || 1) && (
                <button
                  type="button"
                  onClick={() =>
                    handleCreatePurchase(
                      selectedWarehouseItem.name,
                      selectedWarehouseItem.sku,
                      parseInt(newQty, 10) || 1,
                      selectedWarehouseItem.costPrice,
                    )
                  }
                  disabled={createPurchaseMutation.isPending}
                  className="flex items-center gap-1.5 rounded-[4px] bg-[#4a38f5] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#3d2ee0] transition-colors"
                >
                  <ShoppingCart className="h-3 w-3" />
                  В заявку на закупку
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between pt-0.5">
            <label className="flex items-center gap-2 cursor-pointer text-xs text-[#111111] select-none hover:text-[#4a38f5] transition-colors">
              <input
                type="checkbox"
                checked={addToPurchaseRequest}
                onChange={(e) => setAddToPurchaseRequest(e.target.checked)}
                className="h-4 w-4 rounded-[4px] border-[#e5e5e5] text-[#4a38f5] focus:ring-[#4a38f5] cursor-pointer"
              />
              <span className="font-medium">В заявку на закупку</span>
              {addToPurchaseRequest && (
                <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-700 border border-sky-200">
                  Создаст строку в /warehouse
                </span>
              )}
            </label>
          </div>
        )}
      </div>

      {/* Итого по запчастям */}
      {items.length > 0 && (
        <div className="border-t border-[#e5e5e5] bg-[#fafafa] px-4 py-3 flex items-center justify-between text-xs">
          <div className="flex items-center gap-4 text-[#666666]">
            <span>Закупка: <b className="font-mono text-[#111111]">{formatCost(totalCost)}</b></span>
            <span>Маржа: <b className="font-mono text-emerald-700">{formatCost(totalMargin)}</b></span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[#666666]">Итого розница:</span>
            <span className="text-sm font-bold text-[#111111] font-mono">{formatCost(totalRetail)}</span>
          </div>
        </div>
      )}

      {/* Связанные заявки на закупку */}
      {purchaseRequests.length > 0 && (
        <div className="border-t border-[#e5e5e5] bg-[#fafafa] px-4 py-2.5">
          <div className="text-[11px] font-semibold text-[#888888] uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
            <ShoppingCart className="h-3.5 w-3.5 text-[#4a38f5]" />
            Заявки на закупку по этому наряду ({purchaseRequests.length})
          </div>
          <div className="space-y-1">
            {purchaseRequests.map((pr) => {
              const statusMap = {
                pending: { label: "Ожидает закупки", color: "bg-amber-50 text-amber-700 border-amber-200" },
                ordered: { label: "Заказано у поставщика", color: "bg-sky-50 text-sky-700 border-sky-200" },
                received: { label: "Поступило на склад", color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
                cancelled: { label: "Отменено", color: "bg-rose-50 text-rose-700 border-rose-200" },
              }[pr.status];

              return (
                <div
                  key={pr.id}
                  className="flex items-center justify-between rounded-[6px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[#111111]">{pr.itemName}</span>
                    <span className="font-mono text-[11px] text-[#888888]">{pr.sku}</span>
                    <span className="font-mono text-xs text-[#666666]">× {pr.quantity} {pr.unit}</span>
                  </div>
                  <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold border", statusMap.color)}>
                    {statusMap.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {orderId && (
        <PartAddModal
          open={partAddModalOpen}
          onClose={() => setPartAddModalOpen(false)}
          orderId={orderId}
          initialName={newName}
          initialArticle={newArticle}
          onSuccess={() => {
            setNewName("");
            setNewArticle("");
            setNewQty("1");
            setNewRetail("");
            setNewCostPrice("");
            setSelectedWarehouseItem(null);
            setAddToPurchaseRequest(false);
          }}
        />
      )}
    </div>
  );
}
