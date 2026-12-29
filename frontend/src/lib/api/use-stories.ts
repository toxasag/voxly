"use client";

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { apiClient, type ApiClientError } from "@/lib/api/apiClient";

export type StoryChannel =
  | "telegram"
  | "telegram_bot"
  | "whatsapp"
  | "instagram"
  | "vk"
  | "max";

export type StoryMediaType = "photo" | "video";

export type StoryStatus =
  | "draft"
  | "scheduled"
  | "publishing"
  | "published"
  | "deleting"
  | "deleted"
  | "failed"
  | "cancelled";

export type StoryRotationMode = "all_accounts" | "round_robin" | "sequential";

export interface StoryAreaCoordinates {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
}

export type StoryMediaArea =
  | { type: "url"; url: string; label?: string; coordinates?: StoryAreaCoordinates }
  | { type: "suggested_reaction"; emoji: string; dark?: boolean; flipped?: boolean; coordinates?: StoryAreaCoordinates }
  | { type: "geo_point"; lat: number; long: number; coordinates?: StoryAreaCoordinates }
  | { type: "venue"; lat: number; long: number; title: string; address: string; coordinates?: StoryAreaCoordinates }
  | { type: "weather"; emoji: string; temperatureC: number; color?: number; coordinates?: StoryAreaCoordinates }
  | { type: "channel_post"; channelPeer: string; msgId: number; coordinates?: StoryAreaCoordinates }
  | { type: "poll"; question: string; answers: string[]; color?: string; coordinates?: StoryAreaCoordinates }
  | { type: "mention"; mention: string; coordinates?: StoryAreaCoordinates }
  | { type: "hashtag"; hashtag: string; coordinates?: StoryAreaCoordinates };

export interface StoryStyling {
  mediaAreas?: StoryMediaArea[];
  captionEntities?: Array<{
    type: "bold" | "italic" | "code" | "mention" | "hashtag" | "url";
    offset: number;
    length: number;
    url?: string;
  }>;
  privacy?: "all" | "contacts" | "close_friends" | "selected_users";
  privacyUserIds?: string[];
  pinned?: boolean;
  noforwards?: boolean;
  ttlSeconds?: number;
  whatsappStyle?: {
    textOnly?: boolean;
    backgroundColor?: string;
    font?: 1 | 2 | 3 | 4 | 5;
    allContacts?: boolean;
    statusJidList?: string[];
  };
  vkOptions?: {
    addToNews?: boolean;
    linkText?: string;
    linkUrl?: string;
    groupId?: string;
  };
  burnInOverlay?: boolean;
  overlayText?: string;
  overlayStickerLabel?: string;
  overlayPosition?: "top" | "center" | "bottom";
  overlayBgColor?: string;
  overlayEmoji?: string;
}

export interface StoryChannelCapability {
  channel: StoryChannel;
  label: string;
  supported: boolean;
  unsupportedReason?: string;
  supportsTextOnly: boolean;
  supportsPhoto: boolean;
  supportsVideo: boolean;
  supportsNativeLinkArea: boolean;
  supportsReactions: boolean;
  supportsGeo: boolean;
  supportsWeather: boolean;
  supportsPoll: boolean;
  supportsMention: boolean;
  supportsHashtag: boolean;
  supportsChannelPostRepost: boolean;
  supportsCaptionEntities: boolean;
  supportsPrivacy: boolean;
  supportsPinned: boolean;
  supportsNoForwards: boolean;
  supportsBurnInOverlay: boolean;
  supportsRemoteDelete: boolean;
  allowedTtlSeconds: number[];
  defaultTtlSeconds: number;
  defaultDailyLimit: number;
  defaultMinIntervalMinutes: number;
}

export interface StoryAccountCapabilityDTO {
  accountId: string;
  channel: StoryChannel;
  label: string;
  externalId: string;
  status: string;
  capabilities: StoryChannelCapability;
  usedToday: number;
  scheduledToday: number;
  dailyLimit: number;
  hasBusinessConnection?: boolean;
  businessConnectionId?: string | null;
}

export interface StoryCapabilitiesResponseDTO {
  accounts: StoryAccountCapabilityDTO[];
  channels: StoryChannelCapability[];
  oauthConfigured: {
    instagram: boolean;
    vk: boolean;
  };
  defaults: {
    dailyLimit: number;
    minIntervalMinutesDefault: number;
    minIntervalMinutesWhatsapp: number;
    jitterMinutes: number;
  };
}

export interface StoryPostDTO {
  id: string;
  tenantId: string;
  channelAccountId: string | null;
  channelAccountLabel?: string | null;
  channel: StoryChannel;
  mediaUrl: string;
  burnedMediaUrl?: string | null;
  mediaType: StoryMediaType;
  text: string;
  linkUrl: string | null;
  linkText: string | null;
  styling?: StoryStyling;
  ttlSeconds?: number;
  autoDeleteAfterMinutes?: number | null;
  deleteAt?: string | null;
  deletedAt?: string | null;
  externalStoryId?: string | null;
  errorMessage?: string | null;
  batchId?: string | null;
  slotIndex?: number | null;
  timezone?: string;
  viewsCount: number;
  reactionsCount: number;
  status: StoryStatus;
  scheduledAt: string | null;
  postedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoryScheduleBatchDTO {
  id: string;
  tenantId: string;
  name: string;
  startDate: string;
  endDate: string;
  postsPerDay: number;
  slotTimes: string[];
  channelAccountIds: string[];
  rotationMode: StoryRotationMode;
  ttlSeconds: number;
  autoDeleteAfterMinutes: number | null;
  dailyLimitOverride: number | null;
  minIntervalMinutes: number | null;
  jitterMinutes: number;
  timezone: string;
  status: "active" | "paused" | "completed" | "cancelled";
  postsCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateStoryPayload {
  channelAccountId?: string | null;
  channel?: StoryChannel;
  mediaUrl: string;
  burnedMediaUrl?: string | null;
  mediaType?: StoryMediaType;
  text?: string;
  linkUrl?: string | null;
  linkText?: string | null;
  styling?: StoryStyling;
  ttlSeconds?: number;
  autoDeleteAfterMinutes?: number | null;
  scheduledAt?: string | null;
  deleteAt?: string | null;
  timezone?: string;
  saveAsDraft?: boolean;
  overrideAntiSpam?: boolean;
  dailyLimitOverride?: number | null;
  minIntervalMinutes?: number | null;
}

export interface UpdateStoryPayload {
  channelAccountId?: string | null;
  mediaUrl?: string;
  burnedMediaUrl?: string | null;
  mediaType?: StoryMediaType;
  text?: string;
  linkUrl?: string | null;
  linkText?: string | null;
  styling?: StoryStyling;
  ttlSeconds?: number;
  autoDeleteAfterMinutes?: number | null;
  scheduledAt?: string | null;
  deleteAt?: string | null;
  timezone?: string;
  status?: "draft" | "scheduled" | "cancelled";
}

export interface StoryBatchCreativeInput {
  mediaUrl: string;
  burnedMediaUrl?: string | null;
  mediaType?: StoryMediaType;
  text?: string;
  linkUrl?: string | null;
  linkText?: string | null;
  styling?: StoryStyling;
}

export interface CreateStoryBatchPayload {
  name: string;
  startDate: string;
  endDate: string;
  postsPerDay: number;
  slotTimes: string[];
  channelAccountIds: string[];
  rotationMode?: StoryRotationMode;
  ttlSeconds?: number;
  autoDeleteAfterMinutes?: number | null;
  dailyLimitOverride?: number | null;
  minIntervalMinutes?: number | null;
  jitterMinutes?: number;
  timezone?: string;
  overrideAntiSpam?: boolean;
  creatives: StoryBatchCreativeInput[];
}

export interface StoryBatchPreviewSlotDTO {
  date: string;
  slotTime: string;
  scheduledAt: string;
  deleteAt: string | null;
  channelAccountId: string;
  channelAccountLabel: string;
  channel: StoryChannel;
  creativeIndex: number;
  mediaUrl: string;
  mediaType: StoryMediaType;
  text: string;
  supported: boolean;
  warning?: string;
}

export interface StoryBatchPreviewDTO {
  totalSlots: number;
  daysCount: number;
  warnings: string[];
  blockedReasons: string[];
  slots: StoryBatchPreviewSlotDTO[];
}

export const STORIES_QUERY_KEY = ["stories"] as const;
const BASE_PATH = "/api/v1/stories";

export function useStoryCapabilities(): UseQueryResult<
  StoryCapabilitiesResponseDTO,
  ApiClientError
> {
  return useQuery({
    queryKey: [...STORIES_QUERY_KEY, "capabilities"],
    queryFn: async () => {
      const res = await apiClient.get<StoryCapabilitiesResponseDTO>(`${BASE_PATH}/capabilities`);
      return res.data;
    },
    staleTime: 30_000,
  });
}

export function useStories(options?: {
  channel?: string;
  channelAccountId?: string;
  status?: string;
  limit?: number;
  offset?: number;
}): UseQueryResult<{ items: StoryPostDTO[]; total: number }, ApiClientError> {
  const queryParams = new URLSearchParams();
  if (options?.channel) queryParams.set("channel", options.channel);
  if (options?.channelAccountId) queryParams.set("channelAccountId", options.channelAccountId);
  if (options?.status) queryParams.set("status", options.status);
  if (options?.limit) queryParams.set("limit", String(options.limit));
  if (options?.offset) queryParams.set("offset", String(options.offset));
  const qs = queryParams.toString();

  return useQuery({
    queryKey: [...STORIES_QUERY_KEY, "list", options],
    queryFn: async () => {
      const res = await apiClient.get<{ items: StoryPostDTO[]; total: number }>(
        `${BASE_PATH}${qs ? `?${qs}` : ""}`,
      );
      return res.data;
    },
  });
}

export function useStoryCalendar(options: {
  from: string;
  to: string;
  channel?: string;
  channelAccountId?: string;
  status?: string;
}): UseQueryResult<{ items: StoryPostDTO[]; total: number }, ApiClientError> {
  const queryParams = new URLSearchParams();
  queryParams.set("from", options.from);
  queryParams.set("to", options.to);
  if (options.channel) queryParams.set("channel", options.channel);
  if (options.channelAccountId) queryParams.set("channelAccountId", options.channelAccountId);
  if (options.status) queryParams.set("status", options.status);

  return useQuery({
    queryKey: [...STORIES_QUERY_KEY, "calendar", options],
    queryFn: async () => {
      const res = await apiClient.get<{ items: StoryPostDTO[]; total: number }>(
        `${BASE_PATH}/calendar?${queryParams.toString()}`,
      );
      return res.data;
    },
  });
}

export function useCreateStory(): UseMutationResult<StoryPostDTO, ApiClientError, CreateStoryPayload> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload) => (await apiClient.post<StoryPostDTO>(BASE_PATH, payload)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STORIES_QUERY_KEY });
    },
  });
}

export function useUpdateStory(): UseMutationResult<
  StoryPostDTO,
  ApiClientError,
  { id: string; payload: UpdateStoryPayload }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, payload }) =>
      (await apiClient.patch<StoryPostDTO>(`${BASE_PATH}/${id}`, payload)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STORIES_QUERY_KEY });
    },
  });
}

export function usePublishStory(): UseMutationResult<StoryPostDTO, ApiClientError, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await apiClient.post<StoryPostDTO>(`${BASE_PATH}/${id}/publish`)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STORIES_QUERY_KEY });
    },
  });
}

export function useDeleteStoryRemote(): UseMutationResult<StoryPostDTO, ApiClientError, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await apiClient.post<StoryPostDTO>(`${BASE_PATH}/${id}/delete-remote`)).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STORIES_QUERY_KEY });
    },
  });
}

export function useDeleteStory(): UseMutationResult<void, ApiClientError, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete<void>(`${BASE_PATH}/${id}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STORIES_QUERY_KEY });
    },
  });
}

export function useStoryBatches(): UseQueryResult<StoryScheduleBatchDTO[], ApiClientError> {
  return useQuery({
    queryKey: [...STORIES_QUERY_KEY, "batches"],
    queryFn: async () => (await apiClient.get<StoryScheduleBatchDTO[]>(`${BASE_PATH}/batches`)).data,
  });
}

export function usePreviewStoryBatch(): UseMutationResult<
  StoryBatchPreviewDTO,
  ApiClientError,
  CreateStoryBatchPayload
> {
  return useMutation({
    mutationFn: async (payload) =>
      (await apiClient.post<StoryBatchPreviewDTO>(`${BASE_PATH}/batch/preview`, payload)).data,
  });
}

export function useCreateStoryBatch(): UseMutationResult<
  { batch: StoryScheduleBatchDTO; createdCount: number; warnings: string[] },
  ApiClientError,
  CreateStoryBatchPayload
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (
        await apiClient.post<{
          batch: StoryScheduleBatchDTO;
          createdCount: number;
          warnings: string[];
        }>(`${BASE_PATH}/batch`, payload)
      ).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STORIES_QUERY_KEY });
    },
  });
}

export function useCancelStoryBatch(): UseMutationResult<void, ApiClientError, string> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await apiClient.delete<void>(`${BASE_PATH}/batches/${id}`);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STORIES_QUERY_KEY });
    },
  });
}

export function useUploadStoryMedia(): UseMutationResult<
  { url: string; filename: string; mimeType: string; sizeBytes: number },
  Error,
  File
> {
  return useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/v1/crm/upload", {
        method: "POST",
        body: formData,
        credentials: "include",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        throw new Error(err.message || err.error || `Ошибка загрузки файла (${res.status})`);
      }
      const json = (await res.json()) as {
        data: { url: string; filename: string; mimeType: string; sizeBytes: number };
      };
      return json.data;
    },
  });
}

export function useStartStoryOAuth(): UseMutationResult<
  { url: string },
  ApiClientError,
  { provider: "instagram" | "vk"; returnUrl?: string }
> {
  return useMutation({
    mutationFn: async ({ provider, returnUrl }) => {
      const qs = returnUrl ? `?returnUrl=${encodeURIComponent(returnUrl)}` : "";
      return (await apiClient.get<{ url: string }>(`${BASE_PATH}/oauth/${provider}/start${qs}`)).data;
    },
  });
}

export function useConnectInstagramManual(): UseMutationResult<
  { id: string; label: string; username: string },
  ApiClientError,
  { label?: string; igUserId: string; accessToken: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (
        await apiClient.post<{ id: string; label: string; username: string }>(
          `${BASE_PATH}/oauth/instagram/manual`,
          payload,
        )
      ).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STORIES_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["channels"] });
    },
  });
}

export function useConnectVkManual(): UseMutationResult<
  { id: string; label: string; externalId: string },
  ApiClientError,
  { label?: string; accessToken: string; groupId?: string }
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload) =>
      (
        await apiClient.post<{ id: string; label: string; externalId: string }>(
          `${BASE_PATH}/oauth/vk/manual`,
          payload,
        )
      ).data,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STORIES_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: ["channels"] });
    },
  });
}
