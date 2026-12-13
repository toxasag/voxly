"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/apiClient";

export type AnalyticsProvider =
  | "yandex"
  | "ga4"
  | "google_ads"
  | "meta"
  | "vk"
  | "yandex_metrika"
  | "google_analytics_4"
  | "meta_pixel"
  | "vk_ads";

export type CanonicalAnalyticsProvider = "yandex" | "ga4" | "google_ads" | "meta" | "vk";
export type AnalyticsAuthMode = "platform_agency" | "custom_token";

export function normalizeAnalyticsProvider(provider: string): CanonicalAnalyticsProvider {
  switch (provider) {
    case "yandex_metrika":
    case "yandex":
      return "yandex";
    case "google_analytics_4":
    case "ga4":
      return "ga4";
    case "meta_pixel":
    case "meta":
      return "meta";
    case "vk_ads":
    case "vk":
      return "vk";
    case "google_ads":
    default:
      return "google_ads";
  }
}

export interface AnalyticsEventRules {
  onLeadCreated?: boolean;
  onDealWon?: boolean;
  onFirstMessage?: boolean;
  stageIds?: string[];
}

export interface AnalyticsIntegrationDTO {
  id: string;
  provider: AnalyticsProvider;
  canonicalProvider?: CanonicalAnalyticsProvider;
  name?: string;
  siteName: string;
  siteUrl: string | null;
  counterId: string | null;
  channelAccountId: string | null;
  isDefault: boolean;
  authMode?: AnalyticsAuthMode;
  config: Record<string, unknown>;
  credentials?: Record<string, unknown>;
  eventRules?: AnalyticsEventRules;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateIntegrationPayload {
  provider: AnalyticsProvider;
  name?: string;
  siteName?: string;
  siteUrl?: string | null;
  counterId?: string | null;
  channelAccountId?: string | null;
  isDefault?: boolean;
  authMode?: AnalyticsAuthMode;
  isActive?: boolean;
  config?: Record<string, unknown>;
  credentials?: Record<string, unknown>;
  eventRules?: AnalyticsEventRules;
}

export interface UpdateIntegrationPayload {
  id?: string;
  name?: string;
  siteName?: string;
  siteUrl?: string | null;
  counterId?: string | null;
  channelAccountId?: string | null;
  isDefault?: boolean;
  authMode?: AnalyticsAuthMode;
  isActive?: boolean;
  config?: Record<string, unknown>;
  credentials?: Record<string, unknown>;
  eventRules?: AnalyticsEventRules;
}

export interface TestIntegrationResult {
  provider: AnalyticsProvider;
  success: boolean;
  eventName: string;
  status: number;
  responseSnippet?: string;
  error?: string;
}

export interface TestQueueResult {
  jobId: string;
  provider: AnalyticsProvider;
  status: "enqueued" | "failed";
  message: string;
}

export interface TestQueueStatus {
  jobId: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  responseSnippet: string | null;
  deliveredAt: string | null;
}

export interface ConversionDeliveryAttemptDTO {
  id: string;
  tenantId: string;
  dealId: string | null;
  dealTitle: string | null;
  provider: string;
  eventKey: string;
  eventName: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  responseSnippet: string | null;
  isTest: boolean;
  jobId: string | null;
  deliveredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReplayConversionsResult {
  queuedCount: number;
  results: TestIntegrationResult[];
}

export const analyticsIntegrationsKeys = {
  all: ["analytics", "integrations"] as const,
  detail: (provider: string) => ["analytics", "integrations", provider] as const,
  jobStatus: (jobId: string) => ["analytics", "jobStatus", jobId] as const,
};

export function useAnalyticsIntegrations() {
  return useQuery({
    queryKey: analyticsIntegrationsKeys.all,
    queryFn: async (): Promise<AnalyticsIntegrationDTO[]> => {
      const res = await apiClient.get<AnalyticsIntegrationDTO[]>(
        "/api/v1/analytics/integrations",
      );
      return res.data ?? [];
    },
  });
}

export function useCreateAnalyticsIntegration() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CreateIntegrationPayload): Promise<AnalyticsIntegrationDTO> => {
      const res = await apiClient.post<AnalyticsIntegrationDTO>(
        "/api/v1/analytics/integrations",
        payload,
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: analyticsIntegrationsKeys.all });
    },
  });
}

export function useUpdateAnalyticsIntegration() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      id,
      provider,
      payload,
    }: {
      id?: string;
      provider?: AnalyticsProvider;
      payload: UpdateIntegrationPayload;
    }): Promise<AnalyticsIntegrationDTO> => {
      const targetId = id || payload.id;
      const url = targetId
        ? `/api/v1/analytics/integrations/${targetId}`
        : `/api/v1/analytics/integrations/${provider || "yandex"}`;

      const res = await apiClient.patch<AnalyticsIntegrationDTO>(url, payload);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: analyticsIntegrationsKeys.all });
    },
  });
}

export function useDeleteAnalyticsIntegration() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string): Promise<void> => {
      await apiClient.delete(`/api/v1/analytics/integrations/${id}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: analyticsIntegrationsKeys.all });
    },
  });
}

export function useTestAnalyticsIntegrationById() {
  return useMutation({
    mutationFn: async (id: string): Promise<TestIntegrationResult> => {
      const res = await apiClient.post<TestIntegrationResult>(
        `/api/v1/analytics/integrations/${id}/test`,
        {},
      );
      return res.data;
    },
  });
}

export function useTestAnalyticsIntegration() {
  return useMutation({
    mutationFn: async (provider: AnalyticsProvider): Promise<TestIntegrationResult> => {
      const res = await apiClient.post<TestIntegrationResult>(
        `/api/v1/analytics/integrations/${provider}/test`,
        {},
      );
      return res.data;
    },
  });
}

export function useTestQueueAnalyticsIntegration() {
  return useMutation({
    mutationFn: async (provider: AnalyticsProvider): Promise<TestQueueResult> => {
      const res = await apiClient.post<TestQueueResult>(
        `/api/v1/analytics/integrations/${provider}/test-queue`,
        {},
      );
      return res.data;
    },
  });
}

export function useTestQueueStatus(provider: AnalyticsProvider, jobId: string | null) {
  return useQuery({
    queryKey: analyticsIntegrationsKeys.jobStatus(jobId || ""),
    queryFn: async (): Promise<TestQueueStatus> => {
      const res = await apiClient.get<TestQueueStatus>(
        `/api/v1/analytics/integrations/${provider}/test-queue/${jobId}`,
      );
      return res.data;
    },
    enabled: Boolean(jobId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "sent" || status === "failed") {
        return false;
      }
      return 1500;
    },
  });
}

export function useReplayAnalyticsConversions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<ReplayConversionsResult> => {
      const res = await apiClient.post<ReplayConversionsResult>(
        "/api/v1/analytics/integrations/replay",
        {},
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["analytics", "attempts"] });
    },
  });
}

export function useAnalyticsConversionAttempts() {
  return useQuery({
    queryKey: ["analytics", "attempts"],
    queryFn: async (): Promise<ConversionDeliveryAttemptDTO[]> => {
      const res = await apiClient.get<ConversionDeliveryAttemptDTO[]>(
        "/api/v1/analytics/integrations/attempts",
      );
      return res.data ?? [];
    },
    refetchInterval: 5000,
  });
}

export type AnalyticsOAuthProvider = "google" | "yandex";

export interface AnalyticsOAuthStatusDTO {
  googleConfigured: boolean;
  yandexConfigured: boolean;
  yandexAgencyConnected: boolean;
  yandexAgencyLogin: string | null;
  yandexAgencyUpdatedAt: string | null;
}

export interface GoogleGa4StreamOptionDTO {
  propertyId: string;
  propertyName: string;
  streamId: string;
  streamName: string;
  measurementId: string;
  defaultUri: string | null;
}

export interface YandexCounterOptionDTO {
  counterId: string;
  name: string;
  site: string;
  codeStatus: string;
  permission?: string;
  canWrite?: boolean;
}

export interface VerifyYandexAgencyCounterResult {
  counterId: string;
  name: string;
  site: string;
  permission: string;
  canWrite: boolean;
  createdGoals: string[];
  warning: string | null;
}

export function useAnalyticsOAuthStatus() {
  return useQuery({
    queryKey: ["analytics", "oauthStatus"],
    queryFn: async (): Promise<AnalyticsOAuthStatusDTO> => {
      const res = await apiClient.get<AnalyticsOAuthStatusDTO>("/api/v1/analytics/oauth/status");
      return (
        res.data ?? {
          googleConfigured: false,
          yandexConfigured: false,
          yandexAgencyConnected: false,
          yandexAgencyLogin: null,
          yandexAgencyUpdatedAt: null,
        }
      );
    },
    staleTime: 60_000,
  });
}

export function useStartAnalyticsOAuth() {
  return useMutation({
    mutationFn: async (params: {
      provider: AnalyticsOAuthProvider;
      returnUrl?: string;
    }): Promise<{ url: string }> => {
      const res = await apiClient.post<{ url: string }>(
        `/api/v1/analytics/oauth/${params.provider}/start`,
        { returnUrl: params.returnUrl },
      );
      return res.data;
    },
  });
}

export function useAnalyticsOAuthResources(
  provider: AnalyticsOAuthProvider | null,
  sessionId: string | null,
) {
  return useQuery({
    queryKey: ["analytics", "oauthResources", provider, sessionId],
    enabled: Boolean(provider && sessionId),
    queryFn: async (): Promise<GoogleGa4StreamOptionDTO[] | YandexCounterOptionDTO[]> => {
      const res = await apiClient.get<GoogleGa4StreamOptionDTO[] | YandexCounterOptionDTO[]>(
        `/api/v1/analytics/oauth/${provider}/resources?sessionId=${encodeURIComponent(sessionId || "")}`,
      );
      return res.data ?? [];
    },
  });
}

export function useConnectAnalyticsOAuth() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      provider: AnalyticsOAuthProvider;
      payload: Record<string, unknown>;
    }): Promise<unknown> => {
      const res = await apiClient.post<unknown>(
        `/api/v1/analytics/oauth/${params.provider}/connect`,
        params.payload,
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: analyticsIntegrationsKeys.all });
    },
  });
}

export interface GoogleAdsFeedUrlOptions {
  conversionName?: string;
  site?: string;
  tz?: string;
  currency?: string;
  days?: number;
}

export function useGoogleAdsFeedUrl(optionsOrName: string | GoogleAdsFeedUrlOptions = {}) {
  const opts: GoogleAdsFeedUrlOptions =
    typeof optionsOrName === "string" ? { conversionName: optionsOrName } : optionsOrName;

  return useQuery({
    queryKey: [
      "analytics",
      "googleAdsFeedUrl",
      opts.conversionName ?? "",
      opts.site ?? "",
      opts.tz ?? "",
      opts.currency ?? "",
      opts.days ?? "",
    ],
    queryFn: async (): Promise<{ feedUrl: string; conversionName: string }> => {
      const sp = new URLSearchParams();
      if (opts.conversionName) sp.set("conversionName", opts.conversionName);
      if (opts.site) sp.set("site", opts.site);
      if (opts.tz) sp.set("tz", opts.tz);
      if (opts.currency) sp.set("currency", opts.currency);
      if (opts.days) sp.set("days", String(opts.days));
      const qs = sp.toString();
      const res = await apiClient.get<{ feedUrl: string; conversionName: string }>(
        `/api/v1/analytics/google-ads-feed-url${qs ? `?${qs}` : ""}`,
      );
      return res.data;
    },
    staleTime: 60_000,
  });
}

export function useVerifyYandexAgencyCounter() {
  return useMutation({
    mutationFn: async (params: {
      counterId: string;
      createGoals?: boolean;
    }): Promise<VerifyYandexAgencyCounterResult> => {
      const res = await apiClient.post<VerifyYandexAgencyCounterResult>(
        "/api/v1/analytics/oauth/yandex/agency/verify-counter",
        params,
      );
      return res.data;
    },
  });
}

export function useStartYandexAgencyOAuth() {
  return useMutation({
    mutationFn: async (params: { returnUrl?: string }): Promise<{ url: string }> => {
      const res = await apiClient.post<{ url: string }>(
        "/api/v1/analytics/oauth/yandex/agency/start",
        { returnUrl: params.returnUrl },
      );
      return res.data;
    },
  });
}

export function useSaveYandexAgencyToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      oauthToken: string;
      accountLogin?: string | null;
    }): Promise<{
      connected: boolean;
      accountLogin: string | null;
      accountName: string | null;
      updatedAt: string | null;
      countersTotal: number;
    }> => {
      const res = await apiClient.post<{
        connected: boolean;
        accountLogin: string | null;
        accountName: string | null;
        updatedAt: string | null;
        countersTotal: number;
      }>("/api/v1/analytics/oauth/yandex/agency/token", params);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["analytics", "oauthStatus"] });
      void queryClient.invalidateQueries({ queryKey: ["analytics", "agencyYandexCounters"] });
    },
  });
}

export function useDisconnectYandexAgency() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<{ disconnected: boolean }> => {
      const res = await apiClient.delete<{ disconnected: boolean }>(
        "/api/v1/analytics/oauth/yandex/agency",
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["analytics", "oauthStatus"] });
      void queryClient.invalidateQueries({ queryKey: ["analytics", "agencyYandexCounters"] });
    },
  });
}

export function useYandexAgencyCounters(enabled: boolean) {
  return useQuery({
    queryKey: ["analytics", "agencyYandexCounters"],
    enabled,
    queryFn: async (): Promise<YandexCounterOptionDTO[]> => {
      const res = await apiClient.get<YandexCounterOptionDTO[]>(
        "/api/v1/analytics/oauth/yandex/agency/counters",
      );
      return res.data ?? [];
    },
    staleTime: 60_000,
  });
}
