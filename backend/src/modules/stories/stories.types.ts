import type { StoryStyling } from "../channels/outbound-registry.js";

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

export const DEFAULT_STORY_DAILY_LIMIT = 10;
export const DEFAULT_STORY_JITTER_MINUTES = 2;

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

export const STORY_CHANNEL_CAPABILITIES: Record<StoryChannel, StoryChannelCapability> = {
  telegram: {
    channel: "telegram",
    label: "Telegram (личный MTProto)",
    supported: true,
    supportsTextOnly: false,
    supportsPhoto: true,
    supportsVideo: true,
    supportsNativeLinkArea: true,
    supportsReactions: true,
    supportsGeo: true,
    supportsWeather: true,
    supportsPoll: false,
    supportsMention: true,
    supportsHashtag: true,
    supportsChannelPostRepost: true,
    supportsCaptionEntities: true,
    supportsPrivacy: true,
    supportsPinned: true,
    supportsNoForwards: true,
    supportsBurnInOverlay: true,
    supportsRemoteDelete: true,
    allowedTtlSeconds: [21600, 43200, 86400, 172800],
    defaultTtlSeconds: 86400,
    defaultDailyLimit: DEFAULT_STORY_DAILY_LIMIT,
    defaultMinIntervalMinutes: 10,
  },
  telegram_bot: {
    channel: "telegram_bot",
    label: "Telegram Business (Bot API)",
    supported: true,
    supportsTextOnly: false,
    supportsPhoto: true,
    supportsVideo: true,
    supportsNativeLinkArea: true,
    supportsReactions: true,
    supportsGeo: true,
    supportsWeather: true,
    supportsPoll: false,
    supportsMention: true,
    supportsHashtag: true,
    supportsChannelPostRepost: false,
    supportsCaptionEntities: true,
    supportsPrivacy: false,
    supportsPinned: true,
    supportsNoForwards: true,
    supportsBurnInOverlay: true,
    supportsRemoteDelete: true,
    allowedTtlSeconds: [21600, 43200, 86400, 172800],
    defaultTtlSeconds: 86400,
    defaultDailyLimit: DEFAULT_STORY_DAILY_LIMIT,
    defaultMinIntervalMinutes: 10,
  },
  whatsapp: {
    channel: "whatsapp",
    label: "WhatsApp (Evolution API)",
    supported: true,
    supportsTextOnly: true,
    supportsPhoto: true,
    supportsVideo: true,
    supportsNativeLinkArea: false,
    supportsReactions: false,
    supportsGeo: false,
    supportsWeather: false,
    supportsPoll: false,
    supportsMention: false,
    supportsHashtag: false,
    supportsChannelPostRepost: false,
    supportsCaptionEntities: false,
    supportsPrivacy: true,
    supportsPinned: false,
    supportsNoForwards: false,
    supportsBurnInOverlay: true,
    supportsRemoteDelete: true,
    allowedTtlSeconds: [86400],
    defaultTtlSeconds: 86400,
    defaultDailyLimit: DEFAULT_STORY_DAILY_LIMIT,
    defaultMinIntervalMinutes: 15,
  },
  instagram: {
    channel: "instagram",
    label: "Instagram (Graph API OAuth)",
    supported: true,
    supportsTextOnly: false,
    supportsPhoto: true,
    supportsVideo: true,
    supportsNativeLinkArea: false,
    supportsReactions: false,
    supportsGeo: false,
    supportsWeather: false,
    supportsPoll: false,
    supportsMention: false,
    supportsHashtag: false,
    supportsChannelPostRepost: false,
    supportsCaptionEntities: false,
    supportsPrivacy: false,
    supportsPinned: false,
    supportsNoForwards: false,
    supportsBurnInOverlay: true,
    supportsRemoteDelete: true,
    allowedTtlSeconds: [86400],
    defaultTtlSeconds: 86400,
    defaultDailyLimit: DEFAULT_STORY_DAILY_LIMIT,
    defaultMinIntervalMinutes: 10,
  },
  vk: {
    channel: "vk",
    label: "ВКонтакте (VK API OAuth)",
    supported: true,
    supportsTextOnly: false,
    supportsPhoto: true,
    supportsVideo: true,
    supportsNativeLinkArea: true,
    supportsReactions: false,
    supportsGeo: true,
    supportsWeather: false,
    supportsPoll: true,
    supportsMention: true,
    supportsHashtag: true,
    supportsChannelPostRepost: false,
    supportsCaptionEntities: false,
    supportsPrivacy: false,
    supportsPinned: false,
    supportsNoForwards: false,
    supportsBurnInOverlay: true,
    supportsRemoteDelete: true,
    allowedTtlSeconds: [86400],
    defaultTtlSeconds: 86400,
    defaultDailyLimit: DEFAULT_STORY_DAILY_LIMIT,
    defaultMinIntervalMinutes: 10,
  },
  max: {
    channel: "max",
    label: "MAX",
    supported: false,
    unsupportedReason:
      "В публичном Bot API (platform-api2.max.ru) и web-протоколе MAX пока нет методов публикации/удаления сторис.",
    supportsTextOnly: false,
    supportsPhoto: false,
    supportsVideo: false,
    supportsNativeLinkArea: false,
    supportsReactions: false,
    supportsGeo: false,
    supportsWeather: false,
    supportsPoll: false,
    supportsMention: false,
    supportsHashtag: false,
    supportsChannelPostRepost: false,
    supportsCaptionEntities: false,
    supportsPrivacy: false,
    supportsPinned: false,
    supportsNoForwards: false,
    supportsBurnInOverlay: true,
    supportsRemoteDelete: false,
    allowedTtlSeconds: [21600, 43200, 86400, 172800],
    defaultTtlSeconds: 86400,
    defaultDailyLimit: DEFAULT_STORY_DAILY_LIMIT,
    defaultMinIntervalMinutes: 10,
  },
};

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
  burnedMediaUrl: string | null;
  mediaType: StoryMediaType;
  text: string;
  linkUrl: string | null;
  linkText: string | null;
  styling: StoryStyling;
  ttlSeconds: number;
  autoDeleteAfterMinutes: number | null;
  deleteAt: string | null;
  deletedAt: string | null;
  externalStoryId: string | null;
  externalMeta: Record<string, unknown>;
  errorMessage: string | null;
  batchId: string | null;
  slotIndex: number | null;
  timezone: string;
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
  status?: StoryStatus;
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
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  postsPerDay: number; // 1..10
  slotTimes: string[]; // ["09:00", "12:00", ...]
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
