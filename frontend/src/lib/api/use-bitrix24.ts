"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/apiClient";

export const LEAD_SOURCES = [
  "whatsapp",
  "max",
  "telegram_personal",
  "telegram_bot",
  "site_widget",
  "manual",
] as const;

export type LeadSource = (typeof LEAD_SOURCES)[number];

export interface SimpleWidgetDTO {
  id: string;
  name: string;
  site_domain: string;
  site_name?: string | null;
  site_url?: string | null;
  status: string;
  created_at?: string;
}

export interface Bitrix24ConfigDTO {
  webhook_url: string;
  is_enabled: boolean;
  allowed_sources?: LeadSource[];
  selected_widget_ids?: string[];
  custom_source_id?: string;
  send_utm_marks?: boolean;
  send_geo_data?: boolean;
  last_lead_id: string | null;
  last_sync_at: string | null;
  last_error: string | null;
}

export interface UpdateBitrix24Payload {
  webhook_url?: string;
  is_enabled?: boolean;
  allowed_sources?: (LeadSource | string)[];
  selected_widget_ids?: string[];
  custom_source_id?: string;
  send_utm_marks?: boolean;
  send_geo_data?: boolean;
}

export interface TestBitrix24Response {
  success: boolean;
  leadId?: number | string;
  message: string;
  error?: string;
  details?: string;
}

export type Bitrix24SyncStatus = "success" | "error" | "skipped" | "pending";
export type Bitrix24SyncLogFilter = "all" | "sent" | "failed" | "pending" | "skipped";
export type Bitrix24DeliveryStatus = "sent" | "failed" | "pending" | "skipped";
export type Bitrix24SyncLogSortKey = "created_at" | "deal" | "client" | "source" | "status";
export type Bitrix24SortDirection = "asc" | "desc";

export interface Bitrix24ChannelStats {
  source_id: string;
  sent: number;
  failed: number;
  last_sent_at: string | null;
  last_error_at: string | null;
}

export interface Bitrix24SyncLogsSummary {
  total: number;
  sent: number;
  failed: number;
  pending: number;
  skipped: number;
}

export interface Bitrix24SyncLogDTO {
  id: string;
  deal_id: string | null;
  deal_title: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  status: Bitrix24SyncStatus;
  delivery_status?: Bitrix24DeliveryStatus;
  stage_name?: string | null;
  source_id?: string | null;
  channel_domain?: string | null;
  /** Для строк-ошибок: ID лида, с которым эта же сделка была отправлена позже. */
  resolved_lead_id?: string | null;
  bitrix_lead_id: string | null;
  response_status: number | null;
  error_message: string | null;
  lead_source: string | null;
  widget_name: string | null;
  request_payload: Record<string, unknown> | null;
  response_body: Record<string, unknown> | null;
  created_at: string;
}

export interface Bitrix24LogsResponse {
  data: Bitrix24SyncLogDTO[];
  logs: Bitrix24SyncLogDTO[];
  total: number;
  summary?: Bitrix24SyncLogsSummary;
  limit: number;
  offset: number;
}

export const bitrix24Keys = {
  all: ["settings", "integrations", "bitrix24"] as const,
  config: () => [...bitrix24Keys.all, "config"] as const,
  widgets: () => [...bitrix24Keys.all, "widgets"] as const,
  logs: (params?: {
    limit?: number;
    page?: number;
    status?: Bitrix24SyncLogFilter;
    search?: string;
    sourceId?: string;
    sortBy?: Bitrix24SyncLogSortKey;
    sortDir?: Bitrix24SortDirection;
  }) => [...bitrix24Keys.all, "logs", params] as const,
  channelStats: () => [...bitrix24Keys.all, "channel-stats"] as const,
};

export function useTenantWidgets() {
  return useQuery({
    queryKey: bitrix24Keys.widgets(),
    queryFn: async () => {
      const res = await apiClient.get<SimpleWidgetDTO[]>(
        "/api/v1/settings/integrations/bitrix24/widgets",
      );
      return res.data;
    },
    staleTime: 60_000,
  });
}

export function useBitrix24Config() {
  return useQuery({
    queryKey: bitrix24Keys.config(),
    queryFn: async () => {
      const res = await apiClient.get<Bitrix24ConfigDTO>(
        "/api/v1/settings/integrations/bitrix24",
      );
      return res.data;
    },
    staleTime: 60_000,
  });
}

export function useUpdateBitrix24Config() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: UpdateBitrix24Payload) => {
      const res = await apiClient.put<Bitrix24ConfigDTO>(
        "/api/v1/settings/integrations/bitrix24",
        payload,
      );
      return res.data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(bitrix24Keys.config(), data);
    },
  });
}

export function useTestBitrix24Connection() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload?: { webhook_url?: string }) => {
      const res = await apiClient.post<TestBitrix24Response>(
        "/api/v1/settings/integrations/bitrix24/test",
        payload ?? {},
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: bitrix24Keys.config() });
    },
  });
}

export function useBitrix24Logs(
  params: {
    limit?: number;
    page?: number;
    status?: Bitrix24SyncLogFilter;
    search?: string;
    sourceId?: string;
    sortBy?: Bitrix24SyncLogSortKey;
    sortDir?: Bitrix24SortDirection;
  } = {},
) {
  const limit = params.limit ?? 50;
  const page = params.page ?? 1;
  const status = params.status ?? "all";
  const search = params.search?.trim() || undefined;
  const sourceId = params.sourceId?.trim() || undefined;
  const sortBy = params.sortBy ?? "created_at";
  const sortDir = params.sortDir ?? "desc";

  return useQuery({
    queryKey: bitrix24Keys.logs({ limit, page, status, search, sourceId, sortBy, sortDir }),
    queryFn: async (): Promise<Bitrix24LogsResponse> => {
      const qs = new URLSearchParams();
      qs.set("limit", String(limit));
      qs.set("page", String(page));
      qs.set("status", status);
      if (search) qs.set("search", search);
      if (sourceId) qs.set("sourceId", sourceId);
      qs.set("sortBy", sortBy);
      qs.set("sortDir", sortDir);

      const res = await apiClient.get<Bitrix24SyncLogDTO[] | Bitrix24LogsResponse>(
        `/api/v1/settings/integrations/bitrix24/logs?${qs.toString()}`,
      );
      const meta = (res.meta ?? {}) as { total?: number; summary?: Bitrix24SyncLogsSummary };
      const raw = res.data;

      let logs: Bitrix24SyncLogDTO[] = [];
      let total = 0;
      let summary: Bitrix24SyncLogsSummary | undefined = meta.summary;

      if (Array.isArray(raw)) {
        logs = raw;
        total = typeof meta.total === "number" ? meta.total : logs.length;
      } else if (raw && typeof raw === "object") {
        const rawObj = raw as Bitrix24LogsResponse;
        logs = Array.isArray(rawObj.logs)
          ? rawObj.logs
          : Array.isArray(rawObj.data)
            ? rawObj.data
            : [];
        total = typeof rawObj.total === "number"
          ? rawObj.total
          : typeof meta.total === "number"
            ? meta.total
            : logs.length;
        if (!summary && rawObj.summary) {
          summary = rawObj.summary;
        }
      }

      return {
        data: logs,
        logs,
        total,
        summary,
        limit,
        offset: (page - 1) * limit,
      };
    },
    staleTime: 10_000,
    refetchInterval: 15_000,
  });
}

export function useBitrix24ChannelStats() {
  return useQuery({
    queryKey: bitrix24Keys.channelStats(),
    queryFn: async (): Promise<Bitrix24ChannelStats[]> => {
      const res = await apiClient.get<Bitrix24ChannelStats[]>(
        "/api/v1/settings/integrations/bitrix24/channel-stats",
      );
      return Array.isArray(res.data) ? res.data : [];
    },
    staleTime: 10_000,
    refetchInterval: 30_000,
  });
}

export function useRetryBitrix24Sync() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (logOrDealId: string) => {
      const res = await apiClient.post<{ success: boolean; leadId?: number | string; error?: string }>(
        `/api/v1/settings/integrations/bitrix24/retry/${logOrDealId}`,
        {},
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: bitrix24Keys.logs() });
      void queryClient.invalidateQueries({ queryKey: bitrix24Keys.channelStats() });
      void queryClient.invalidateQueries({ queryKey: bitrix24Keys.config() });
      void queryClient.invalidateQueries({ queryKey: ["settings", "notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}

export function useReplayFailedBitrixSync() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async () => {
      const res = await apiClient.post<{
        processed: number;
        success: number;
        failed: number;
        results: Array<{ dealId: string; success: boolean; leadId?: string | number; error?: string }>;
      }>("/api/v1/settings/integrations/bitrix24/replay-failed", {});
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: bitrix24Keys.logs() });
      void queryClient.invalidateQueries({ queryKey: bitrix24Keys.channelStats() });
      void queryClient.invalidateQueries({ queryKey: bitrix24Keys.config() });
      void queryClient.invalidateQueries({ queryKey: ["settings", "notifications"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
    },
  });
}
