import type { TagColor } from "@/components/ui/tag";
import {
  getRepairPaymentStatusLabel,
  getRepairStatusLabel,
  type RepairPaymentStatus,
  type RepairStatus,
} from "@/lib/repairs/repairs.types";

export function formatHistoryCurrency(amount: number | null | undefined): string {
  if (amount == null) return "—";
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatHistoryDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    }).format(d);
  } catch {
    return iso;
  }
}

export function formatTicketBadge(ticketNumber: string): string {
  const trimmed = (ticketNumber ?? "").trim();
  if (!trimmed) return "—";
  return trimmed.startsWith("№") ? trimmed : `№${trimmed}`;
}

export function getStatusTagColor(status: string): { label: string; color: TagColor } {
  const normalized = status.toLowerCase() as RepairStatus;
  const label = getRepairStatusLabel(normalized) ?? status;
  switch (normalized) {
    case "ready":
    case "issued":
      return { label, color: "emerald" };
    case "waiting_parts":
    case "parts_order":
    case "approval":
      return { label, color: "amber" };
    case "diagnostics":
    case "in_progress":
    case "intake":
      return { label, color: "sky" };
    case "rejected":
      return { label, color: "rose" };
    default:
      return { label, color: "slate" };
  }
}

export function getPaymentTagColor(status: string | undefined): { label: string; color: TagColor } {
  const normalized = (status ?? "unpaid").toLowerCase() as RepairPaymentStatus;
  const label = getRepairPaymentStatusLabel(normalized);
  switch (normalized) {
    case "paid":
      return { label, color: "emerald" };
    case "partial":
      return { label, color: "amber" };
    case "invoiced":
      return { label, color: "sky" };
    default:
      return { label, color: "slate" };
  }
}
