"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { apiClient, type ApiClientError } from "@/lib/api/apiClient";

export type WebsiteScanMode = "standard" | "full";
export type WebsiteScanStatus = "idle" | "scanning" | "ready" | "failed";

export interface RecentScannedPageDTO {
  url: string;
  title: string;
}

export interface ScanHistoryItemDTO {
  scanned_at: string;
  pages_count: number;
  status: "ready" | "failed";
  mode: WebsiteScanMode;
}

export interface TenantWebsiteScanDTO {
  id: string;
  url: string;
  domain: string;
  status: WebsiteScanStatus;
  error_message: string;
  total_discovered: number;
  pages_scanned: number;
  pages_with_content: number;
  pages_indexed: number;
  service_pages: number;
  pricing_pages: number;
  contact_pages: number;
  about_pages: number;
  avg_images_per_page: number;
  pdf_pages: number;
  recent_pages: RecentScannedPageDTO[];
  scan_history: ScanHistoryItemDTO[];
  last_scanned_at: string | null;
  created_at: string;
  updated_at: string;
}

export const websiteScanKeys = {
  all: ["tenant", "website-scans"] as const,
};

export function useWebsiteScans(): UseQueryResult<TenantWebsiteScanDTO[], ApiClientError> {
  return useQuery({
    queryKey: websiteScanKeys.all,
    queryFn: async () => {
      const res = await apiClient.get<TenantWebsiteScanDTO[]>("/api/v1/tenant/website-scans");
      return res.data;
    },
    refetchInterval: (query) => {
      const items = query.state.data;
      if (Array.isArray(items) && items.some((item) => item.status === "scanning")) {
        return 2500;
      }
      return false;
    },
  });
}

export function useStartWebsiteScan(): UseMutationResult<
  TenantWebsiteScanDTO,
  ApiClientError,
  { url: string; mode?: WebsiteScanMode }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.post<TenantWebsiteScanDTO>(
        "/api/v1/tenant/website-scans",
        payload,
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: websiteScanKeys.all });
    },
  });
}

export function useRescanWebsite(): UseMutationResult<
  TenantWebsiteScanDTO,
  ApiClientError,
  { id: string; mode?: WebsiteScanMode }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, mode }) => {
      const res = await apiClient.post<TenantWebsiteScanDTO>(
        `/api/v1/tenant/website-scans/${id}/rescan`,
        { mode: mode ?? "standard" },
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: websiteScanKeys.all });
    },
  });
}

export function useDeleteWebsiteScan(): UseMutationResult<
  void,
  ApiClientError,
  string
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id) => {
      await apiClient.delete(`/api/v1/tenant/website-scans/${id}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: websiteScanKeys.all });
    },
  });
}
