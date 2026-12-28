"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { useAccounts } from "@/lib/api/use-invoices";
import { usePayWarehouseSale, type WarehouseSaleDTO } from "@/lib/api/use-warehouse";
import { localDateInputToIso, toLocalDateKey } from "@/lib/utils";
import { formatRub } from "@/lib/utils/format";
import { useOverlay } from "@/lib/utils/use-scroll-lock";

export type SalePaymentTarget = Pick<
  WarehouseSaleDTO,
  | "dealId"
  | "dealTitle"
  | "orderNumber"
  | "totalAmount"
  | "paidAmount"
  | "remainingAmount"
  | "invoiceId"
  | "invoiceNumber"
>;

interface SalePaymentModalProps {
  open: boolean;
  sale: SalePaymentTarget | null;
  onClose: () => void;
  onSuccess?: () => void;
}

export function SalePaymentModal({
  open,
  sale,
  onClose,
  onSuccess,
}: SalePaymentModalProps) {
  const { data: accounts = [], isLoading: accountsLoading } = useAccounts();
  const paySaleMutation = usePayWarehouseSale();

  const [accountId, setAccountId] = useState("");
  const [amount, setAmount] = useState("");
  const [occurredAt, setOccurredAt] = useState(() => toLocalDateKey(new Date()));
  const [description, setDescription] = useState("");

  useOverlay(open, { onEscape: onClose });

  useEffect(() => {
    if (!open || !sale) return;
    const defaultAmount = sale.remainingAmount > 0 ? sale.remainingAmount : sale.totalAmount;
    setAmount(String(defaultAmount));
    setOccurredAt(toLocalDateKey(new Date()));
    setDescription(
      sale.invoiceNumber
        ? `Оплата по счёту №${sale.invoiceNumber} (${sale.orderNumber})`
        : `Оплата по продаже ${sale.orderNumber} (${sale.dealTitle})`,
    );
  }, [open, sale]);

  useEffect(() => {
    if (accounts.length > 0 && !accountId) {
      const defaultAcc = accounts.find((a) => a.isDefault) ?? accounts[0];
      if (defaultAcc) {
        setAccountId(defaultAcc.id);
      }
    }
  }, [accounts, accountId]);

  if (!open || !sale) return null;

  const numericAmount = Number(amount);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId) {
      toast.error("Выберите счёт или кассу зачисления");
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast.error("Укажите корректную сумму оплаты");
      return;
    }

    try {
      const res = await paySaleMutation.mutateAsync({
        dealId: sale.dealId,
        payload: {
          account_id: accountId,
          amount: numericAmount,
          occurred_at: occurredAt ? localDateInputToIso(occurredAt) : undefined,
          description: description.trim() || undefined,
          invoice_id: sale.invoiceId || undefined,
        },
      });
      toast.success(
        res.invoiceMarkedPaid
          ? "Оплата принята, счёт отмечен как оплаченный"
          : "Оплата принята и отражена в финансах (ДДС)",
      );
      onSuccess?.();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Не удалось принять оплату");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-[8px] border border-[#e5e5e5] bg-white shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#e5e5e5] px-5 py-3.5 bg-[#fafafa]">
          <div>
            <h3 className="text-sm font-semibold text-[#111111]">Принять оплату по продаже</h3>
            <p className="text-[11px] text-[#666666]">
              {sale.orderNumber} · {sale.dealTitle}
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="rounded-[6px] border border-[#e5e5e5] bg-[#fafafa] p-3 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#666666]">Сумма продажи:</span>
              <span className="font-mono font-semibold text-[#111111]">
                {formatRub(sale.totalAmount)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#666666]">Уже оплачено:</span>
              <span className="font-mono font-semibold text-emerald-700">
                {formatRub(sale.paidAmount)}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-[#e5e5e5] pt-1.5">
              <span className="font-medium text-[#111111]">Остаток к доплате:</span>
              <span className="font-mono font-bold text-amber-800">
                {formatRub(sale.remainingAmount)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[#666666] mb-1">
                Сумма оплаты (₽) *
              </label>
              <input
                type="number"
                min={0.01}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
                className="h-9 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs font-mono font-semibold text-[#111111] outline-none focus:border-[#4a38f5]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#666666] mb-1">
                Дата оплаты
              </label>
              <input
                type="date"
                value={occurredAt}
                onChange={(e) => setOccurredAt(e.target.value)}
                className="h-9 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#666666] mb-1">
              Счёт / касса зачисления *
            </label>
            {accountsLoading ? (
              <div className="h-9 flex items-center text-xs text-[#888888]">
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                Загрузка счетов...
              </div>
            ) : (
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                required
                className="h-9 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
              >
                <option value="">Выберите счёт...</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({formatRub(acc.balance)})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#666666] mb-1">
              Комментарий к платежу
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Назначение платежа..."
              className="h-9 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-xs text-[#111111] outline-none focus:border-[#4a38f5]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#e5e5e5]">
            <button
              type="button"
              onClick={onClose}
              className="rounded-[6px] border border-[#e5e5e5] bg-white px-3.5 py-2 text-xs font-medium text-[#111111] hover:bg-[#f5f5f5] cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={paySaleMutation.isPending || !accountId}
              className="inline-flex items-center gap-1.5 rounded-[6px] bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {paySaleMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              Зачислить оплату
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
