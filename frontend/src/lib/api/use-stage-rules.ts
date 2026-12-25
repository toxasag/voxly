"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { apiClient, type ApiClientError } from "@/lib/api/apiClient";

export type AutoMessageTriggerType = "stage_change" | "retention_inactive";
export type RetentionStageFilter = "won" | "specific_stage" | "any_closed";
export type AutoMessageGenerationMode = "template" | "ai";
export type AutoMessageContextDepth =
  | "last_deal"
  | "last_deal_with_items"
  | "all_contact_deals";
export type AutoMessageLanguageMode = "auto" | "ru" | "en";
export type AutoMessageChannelMode = "all_connected" | "selected" | "last_active";
export type AutoMessageDeliveryStatus =
  | "scheduled"
  | "processing"
  | "sent"
  | "skipped"
  | "failed"
  | "cancelled";

export interface StageRuleDTO {
  id: string;
  tenantId: string;
  pipelineId: string | null;
  stageId: string | null;
  channelAccountId: string | null;
  channel: string;
  name: string;
  delaySeconds: number;
  templateText: string;
  mediaUrl: string | null;
  mediaType: string | null;
  isActive: boolean;
  triggerType: AutoMessageTriggerType;
  retentionDays: number | null;
  retentionStageFilter: RetentionStageFilter;
  retentionCooldownDays: number | null;
  generationMode: AutoMessageGenerationMode;
  aiPromptFormat: string;
  externalLinkUrl: string | null;
  externalLinkLabel: string | null;
  contextDepth: AutoMessageContextDepth;
  languageMode: AutoMessageLanguageMode;
  channelMode: AutoMessageChannelMode;
  targetChannels: string[];
  channelAccountOverrides: Record<string, string>;
  quietHoursStart: number | null;
  quietHoursEnd: number | null;
  timezone: string;
  sentCount: number;
  failedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateStageRulePayload {
  pipelineId?: string | null;
  stageId?: string | null;
  channelAccountId?: string | null;
  channel?: string;
  name: string;
  delaySeconds?: number;
  templateText?: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
  isActive?: boolean;
  triggerType?: AutoMessageTriggerType;
  retentionDays?: number | null;
  retentionStageFilter?: RetentionStageFilter;
  retentionCooldownDays?: number | null;
  generationMode?: AutoMessageGenerationMode;
  aiPromptFormat?: string;
  externalLinkUrl?: string | null;
  externalLinkLabel?: string | null;
  contextDepth?: AutoMessageContextDepth;
  languageMode?: AutoMessageLanguageMode;
  channelMode?: AutoMessageChannelMode;
  targetChannels?: string[];
  channelAccountOverrides?: Record<string, string>;
  quietHoursStart?: number | null;
  quietHoursEnd?: number | null;
  timezone?: string;
}

export type UpdateStageRulePayload = Partial<CreateStageRulePayload>;

export interface AutoMessageDeliveryDTO {
  id: string;
  ruleId: string;
  ruleName: string | null;
  dealId: string;
  dealTitle: string | null;
  contactId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactIdentifier: string | null;
  contactOptOut: boolean;
  dealClosedAt: string | null;
  daysSinceClosed: number | null;
  triggerType: AutoMessageTriggerType;
  idempotencyKey: string;
  channel: string;
  channelAccountId: string | null;
  recipient: string | null;
  dealMessageId: string | null;
  generatedText: string;
  generationSource: "template" | "ai" | "ai_fallback_template";
  aiModel: string | null;
  status: AutoMessageDeliveryStatus;
  skipReason: string | null;
  errorMessage: string | null;
  isFallback?: boolean;
  fallbackFromDeliveryId?: string | null;
  fallbackSentChannels?: string[];
  fallbackCount?: number;
  scheduledFor: string;
  sentAt: string | null;
  createdAt: string;
}

export interface AutoMessagePreviewTarget {
  channel: string;
  channelAccountId: string;
  recipient: string;
  accountLabel: string;
  available: boolean;
  skipReason?: string;
}

export interface AutoMessagePreviewDTO {
  dealId: string;
  dealTitle: string;
  contactName: string | null;
  contactBlocked: boolean;
  blockReason?: string;
  resolvedTargets: AutoMessagePreviewTarget[];
  contextSummary: {
    depth: AutoMessageContextDepth;
    messagesCount: number;
    notesCount: number;
    itemsCount: number;
    repairsCount: number;
    pastDealsCount: number;
    customFieldKeys: string[];
  };
  generatedText: string;
  generationSource: "template" | "ai" | "ai_fallback_template";
  detectedLang: string;
  aiModel: string | null;
  warning?: string;
}

export const STAGE_RULES_QUERY_KEY = ["stage-rules"] as const;
export const AUTO_MESSAGE_DELIVERIES_QUERY_KEY = ["stage-rules", "deliveries"] as const;
const BASE_PATH = "/api/v1/crm/stage-rules";

export function useStageRules(
  filters?: string | { stageId?: string; triggerType?: string },
): UseQueryResult<StageRuleDTO[], ApiClientError> {
  const stageId = typeof filters === "string" ? filters : filters?.stageId;
  const triggerType = typeof filters === "object" ? filters?.triggerType : undefined;
  const params = new URLSearchParams();
  if (stageId) params.set("stageId", stageId);
  if (triggerType) params.set("triggerType", triggerType);
  const qs = params.toString() ? `?${params.toString()}` : "";

  return useQuery({
    queryKey: [...STAGE_RULES_QUERY_KEY, stageId ?? "all", triggerType ?? "all"],
    queryFn: async () => {
      const res = await apiClient.get<StageRuleDTO[]>(`${BASE_PATH}${qs}`);
      return res.data;
    },
  });
}

export function useCreateStageRule(): UseMutationResult<
  StageRuleDTO,
  ApiClientError,
  CreateStageRulePayload
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.post<StageRuleDTO>(BASE_PATH, payload);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STAGE_RULES_QUERY_KEY });
    },
  });
}

export function useUpdateStageRule(): UseMutationResult<
  StageRuleDTO,
  ApiClientError,
  { id: string; payload: UpdateStageRulePayload }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, payload }) => {
      const res = await apiClient.patch<StageRuleDTO>(`${BASE_PATH}/${id}`, payload);
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STAGE_RULES_QUERY_KEY });
    },
  });
}

export function useToggleStageRule(): UseMutationResult<
  StageRuleDTO,
  ApiClientError,
  { id: string; isActive: boolean }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, isActive }) => {
      const res = await apiClient.patch<StageRuleDTO>(`${BASE_PATH}/${id}/toggle`, { isActive });
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STAGE_RULES_QUERY_KEY });
    },
  });
}

export function useDeleteStageRule(): UseMutationResult<void, ApiClientError, string> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete<void>(`${BASE_PATH}/${id}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STAGE_RULES_QUERY_KEY });
    },
  });
}

export function useAutoMessageDeliveries(filters?: {
  ruleId?: string;
  status?: string;
  limit?: number;
}): UseQueryResult<{ items: AutoMessageDeliveryDTO[]; total: number }, ApiClientError> {
  const params = new URLSearchParams();
  if (filters?.ruleId) params.set("ruleId", filters.ruleId);
  if (filters?.status) params.set("status", filters.status);
  if (filters?.limit) params.set("limit", String(filters.limit));
  const qs = params.toString() ? `?${params.toString()}` : "";

  return useQuery({
    queryKey: [
      ...AUTO_MESSAGE_DELIVERIES_QUERY_KEY,
      filters?.ruleId ?? "all",
      filters?.status ?? "all",
      filters?.limit ?? 50,
    ],
    queryFn: async () => {
      const res = await apiClient.get<AutoMessageDeliveryDTO[]>(`${BASE_PATH}/deliveries${qs}`);
      const total = typeof res.meta?.total === "number" ? res.meta.total : res.data.length;
      return { items: res.data, total };
    },
  });
}

export function usePreviewAutoMessage(): UseMutationResult<
  AutoMessagePreviewDTO,
  ApiClientError,
  { ruleId?: string; draftRule?: CreateStageRulePayload; dealId: string }
> {
  return useMutation({
    mutationFn: async (payload) => {
      const res = await apiClient.post<AutoMessagePreviewDTO>(`${BASE_PATH}/preview`, payload);
      return res.data;
    },
  });
}

export interface SetContactOptOutResult {
  contactId: string;
  optOut: boolean;
  cancelledDeliveries: number;
}

export function useSetContactAutoMessageOptOut(): UseMutationResult<
  SetContactOptOutResult,
  ApiClientError,
  { contactId: string; optOut: boolean }
> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ contactId, optOut }) => {
      const res = await apiClient.patch<SetContactOptOutResult>(
        `${BASE_PATH}/contacts/${contactId}/opt-out`,
        { optOut },
      );
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: AUTO_MESSAGE_DELIVERIES_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["contacts"] });
    },
  });
}
