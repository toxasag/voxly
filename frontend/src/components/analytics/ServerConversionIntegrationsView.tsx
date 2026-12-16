"use client";

import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Info,
  KeyRound,
  Loader2,
  Megaphone,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  useAnalyticsIntegrations,
  useCreateAnalyticsIntegration,
  useUpdateAnalyticsIntegration,
  useDeleteAnalyticsIntegration,
  useTestAnalyticsIntegrationById,
  useReplayAnalyticsConversions,
  useAnalyticsConversionAttempts,
  useAnalyticsOAuthStatus,
  useStartAnalyticsOAuth,
  useAnalyticsOAuthResources,
  useConnectAnalyticsOAuth,
  useGoogleAdsFeedUrl,
  useVerifyYandexAgencyCounter,
  useYandexAgencyCounters,
  type AnalyticsAuthMode,
  type AnalyticsIntegrationDTO,
  type AnalyticsOAuthProvider,
  type AnalyticsProvider,
  type CanonicalAnalyticsProvider,
  type GoogleGa4StreamOptionDTO,
  type VerifyYandexAgencyCounterResult,
  type YandexCounterOptionDTO,
  normalizeAnalyticsProvider,
} from "@/lib/api/use-analytics-integrations";
import { useAuth } from "@/lib/auth/use-auth";
import { TagPill } from "@/components/ui/tag";
import { Skeleton } from "@/components/shared/Skeleton";
import { Sheet, SheetHeader, SheetContent } from "@/components/ui/sheet";
import { YandexAgencyAccountCard } from "@/components/analytics/YandexAgencyAccountCard";
import { toast } from "sonner";

interface ProviderMeta {
  provider: CanonicalAnalyticsProvider;
  name: string;
  badge: string;
  description: string;
  counterLabel: string;
  counterPlaceholder: string;
  tokenLabel: string;
  tokenPlaceholder: string;
  tokenKey: string;
  hasTestEventCode?: boolean;
}

const PROVIDERS_CATALOG: ProviderMeta[] = [
  {
    provider: "yandex",
    name: "Яндекс Метрика",
    badge: "Offline API / CHATS",
    description: "Передача офлайн-конверсий, автоцели «Чат» и сквозных UTM-меток по ClientID и Yandex UID (ym_uid).",
    counterLabel: "Номер счётчика (Counter ID)",
    counterPlaceholder: "Например: 98765432",
    tokenLabel: "OAuth-токен Яндекс",
    tokenPlaceholder: "y0_AgA...",
    tokenKey: "oauthToken",
  },
  {
    provider: "ga4",
    name: "Google Analytics 4",
    badge: "Measurement Protocol v2",
    description: "Серверная отправка событий (Lead, Purchase, chat_message) напрямую в поток данных GA4.",
    counterLabel: "Measurement ID",
    counterPlaceholder: "G-XXXXXXXXXX",
    tokenLabel: "API Secret",
    tokenPlaceholder: "Секретный ключ потока данных",
    tokenKey: "apiSecret",
  },
  {
    provider: "google_ads",
    name: "Google Ads",
    badge: "API & GA4 MP",
    description: "Серверная передача офлайн-конверсий по GCLID/GBRAID/WBRAID через связанный поток GA4 или напрямую через Google Ads API v17.",
    counterLabel: "Customer ID (CID)",
    counterPlaceholder: "123-456-7890",
    tokenLabel: "Conversion Action ID / Label",
    tokenPlaceholder: "123456789 или dOAeCP6H_b0dEJ3mu4pF",
    tokenKey: "conversionLabel",
  },
  {
    provider: "meta",
    name: "Meta / Facebook Pixel",
    badge: "Conversions API (CAPI)",
    description: "Серверный трекинг сделок и обращений с хэшированием контактов (SHA-256) в обход блокировщиков.",
    counterLabel: "Pixel ID",
    counterPlaceholder: "123456789012345",
    tokenLabel: "Access Token (CAPI)",
    tokenPlaceholder: "EAA...",
    tokenKey: "accessToken",
    hasTestEventCode: true,
  },
  {
    provider: "vk",
    name: "ВКонтакте",
    badge: "Events API / VK RTRG",
    description: "Передача конверсий по сделкам и суммам заказов в рекламный пиксель ВКонтакте (VK Ads).",
    counterLabel: "ID пикселя (VK-RTRG)",
    counterPlaceholder: "VK-RTRG-123456-XXXXX",
    tokenLabel: "Access Token",
    tokenPlaceholder: "vk1.a...",
    tokenKey: "accessToken",
  },
];

interface YandexGoalGuide {
  id: string;
  name: string;
  identifier: string;
  aliases: string[];
  triggerCondition: string;
  type: string;
  payloadInfo: string;
}

const YANDEX_GOALS: YandexGoalGuide[] = [
  {
    id: "lead",
    name: "Новый квалифицированный лид",
    identifier: "lead",
    aliases: ["submit_lead", "lead_qualified"],
    triggerCondition: "Получены контакты клиента (телефон, email, telegram) или сделка переведена в этап «Новый лид»",
    type: "JavaScript-событие",
    payloadInfo: "Передаётся ClientID, номер телефона, email и UTM-метки источника",
  },
  {
    id: "purchase",
    name: "Успешная продажа / Оплата",
    identifier: "purchase",
    aliases: ["sale", "order_paid"],
    triggerCondition: "Сделка успешно закрыта и переведена в статус «Успешно реализована»",
    type: "JavaScript-событие",
    payloadInfo: "Передаётся сумма сделки (бюджет в рублях), валюта RUB и ClientID",
  },
  {
    id: "chat",
    name: "Первое сообщение в онлайн-чат на сайте",
    identifier: "chat",
    aliases: ["getvoxly_messenger_click", "first_message"],
    triggerCondition: "Посетитель отправил первое входящее сообщение через веб-чат на сайте и создалась сделка в CRM",
    type: "JavaScript-событие",
    payloadInfo: "Передаётся ClientID посетителя, yclid и URL страницы",
  },
  {
    id: "whatsapp",
    name: "Заявка из WhatsApp (подтверждённый диалог)",
    identifier: "whatsapp",
    aliases: ["wa", "WhatsApp"],
    triggerCondition: "Серверная конверсия отправляется автоматически только после реального входящего сообщения в WhatsApp и создания сделки в CRM",
    type: "JavaScript-событие",
    payloadInfo: "Передаётся ClientID / yclid, склеенный через Zero-Width метку, телефон или окно перехода",
  },
  {
    id: "telegram",
    name: "Заявка из Telegram (подтверждённый диалог)",
    identifier: "telegram",
    aliases: ["tg", "Telegram"],
    triggerCondition: "Серверная конверсия отправляется автоматически только после реального входящего сообщения в Telegram и создания сделки в CRM",
    type: "JavaScript-событие",
    payloadInfo: "Передаётся ClientID / yclid, склеенный через /start-токен, Zero-Width метку или окно перехода",
  },
  {
    id: "max",
    name: "Заявка из MAX (подтверждённый диалог)",
    identifier: "max",
    aliases: ["MAX"],
    triggerCondition: "Серверная конверсия отправляется автоматически только после реального входящего сообщения в MAX и создания сделки в CRM",
    type: "JavaScript-событие",
    payloadInfo: "Передаётся ClientID / yclid, склеенный через /start-токен, имя, телефон или временное окно",
  },
];

export function ServerConversionIntegrationsView() {
  const { user } = useAuth();
  const isPlatformOwner = user?.platform_role === "platform_owner";
  const queryClient = useQueryClient();

  const { data: integrations = [], isLoading, refetch } = useAnalyticsIntegrations();
  const createMutation = useCreateAnalyticsIntegration();
  const updateMutation = useUpdateAnalyticsIntegration();
  const deleteMutation = useDeleteAnalyticsIntegration();
  const testMutation = useTestAnalyticsIntegrationById();
  const replayMutation = useReplayAnalyticsConversions();
  const { data: attempts = [] } = useAnalyticsConversionAttempts();
  const { data: oauthStatus } = useAnalyticsOAuthStatus();
  const startOAuthMutation = useStartAnalyticsOAuth();
  const connectOAuthMutation = useConnectAnalyticsOAuth();
  const verifyAgencyCounterMutation = useVerifyYandexAgencyCounter();
  const { data: googleAdsFeed } = useGoogleAdsFeedUrl("GetVoxly Lead");

  const [oauthProvider, setOauthProvider] = useState<AnalyticsOAuthProvider | null>(null);
  const [oauthSessionId, setOauthSessionId] = useState<string | null>(null);
  const [isOAuthSheetOpen, setIsOAuthSheetOpen] = useState(false);
  const [selectedGoogleStreamId, setSelectedGoogleStreamId] = useState<string>("");
  const [selectedYandexCounterId, setSelectedYandexCounterId] = useState<string>("");
  const [oauthSiteName, setOauthSiteName] = useState<string>("");
  const [oauthSiteUrl, setOauthSiteUrl] = useState<string>("");
  const [oauthAutoSetupGoals, setOauthAutoSetupGoals] = useState<boolean>(true);

  const {
    data: oauthResources = [],
    isLoading: isLoadingOAuthResources,
    isError: isOAuthResourcesError,
  } = useAnalyticsOAuthResources(oauthProvider, oauthSessionId);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const providerParam = params.get("oauth_provider");
    const sessionParam = params.get("oauth_session");
    const errorParam = params.get("oauth_error");

    if (errorParam) {
      toast.error(`Ошибка OAuth-авторизации: ${errorParam}`);
      params.delete("oauth_error");
      params.delete("oauth_provider");
      window.history.replaceState({}, "", `${window.location.pathname}?${params.toString()}`);
      return;
    }

    const agencyConnected = params.get("oauth_agency_connected");
    if (agencyConnected === "yandex") {
      toast.success("Агентский аккаунт Яндекс Метрики подключён!");
      void queryClient.invalidateQueries({ queryKey: ["analytics", "oauthStatus"] });
      void queryClient.invalidateQueries({ queryKey: ["analytics", "agencyYandexCounters"] });
      params.delete("oauth_agency_connected");
      const nextSearch = params.toString();
      window.history.replaceState(
        {},
        "",
        nextSearch ? `${window.location.pathname}?${nextSearch}` : window.location.pathname,
      );
      return;
    }

    if (
      (providerParam === "google" || providerParam === "yandex") &&
      sessionParam
    ) {
      setOauthProvider(providerParam);
      setOauthSessionId(sessionParam);
      setIsOAuthSheetOpen(true);
      params.delete("oauth_session");
      params.delete("oauth_provider");
      const nextSearch = params.toString();
      window.history.replaceState(
        {},
        "",
        nextSearch ? `${window.location.pathname}?${nextSearch}` : window.location.pathname,
      );
    }
  }, []);

  useEffect(() => {
    if (!oauthProvider || oauthResources.length === 0) return;
    if (oauthProvider === "google") {
      const streams = oauthResources as GoogleGa4StreamOptionDTO[];
      const first = streams[0];
      if (first && !selectedGoogleStreamId) {
        setSelectedGoogleStreamId(first.streamId);
        setOauthSiteName(first.streamName || first.propertyName);
        setOauthSiteUrl(first.defaultUri || "");
      }
    } else {
      const counters = oauthResources as YandexCounterOptionDTO[];
      const first = counters[0];
      if (first && !selectedYandexCounterId) {
        setSelectedYandexCounterId(first.counterId);
        setOauthSiteName(first.name);
        setOauthSiteUrl(first.site ? (first.site.startsWith("http") ? first.site : `https://${first.site}`) : "");
      }
    }
  }, [oauthProvider, oauthResources, selectedGoogleStreamId, selectedYandexCounterId]);

  const handleStartOAuth = async (provider: AnalyticsOAuthProvider) => {
    try {
      const returnUrl = `${window.location.origin}${window.location.pathname}`;
      const res = await startOAuthMutation.mutateAsync({ provider, returnUrl });
      if (res?.url) {
        window.location.href = res.url;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(msg);
    }
  };

  const handleConfirmOAuthConnect = async () => {
    if (!oauthProvider || !oauthSessionId) return;
    const cleanName = oauthSiteName.trim() || "Основной сайт";

    try {
      if (oauthProvider === "google") {
        const streams = oauthResources as GoogleGa4StreamOptionDTO[];
        const selected = streams.find((s) => s.streamId === selectedGoogleStreamId);
        if (!selected) {
          toast.error("Выберите поток данных GA4");
          return;
        }
        await connectOAuthMutation.mutateAsync({
          provider: "google",
          payload: {
            sessionId: oauthSessionId,
            propertyId: selected.propertyId,
            streamId: selected.streamId,
            measurementId: selected.measurementId,
            siteName: cleanName,
            siteUrl: oauthSiteUrl.trim() || null,
            createKeyEvents: oauthAutoSetupGoals,
          },
        });
        toast.success(`GA4 ${selected.measurementId} подключён, API Secret и ключевые события настроены!`);
      } else {
        const counters = oauthResources as YandexCounterOptionDTO[];
        const selected = counters.find((c) => c.counterId === selectedYandexCounterId);
        if (!selected) {
          toast.error("Выберите счётчик Яндекс Метрики");
          return;
        }
        await connectOAuthMutation.mutateAsync({
          provider: "yandex",
          payload: {
            sessionId: oauthSessionId,
            counterId: selected.counterId,
            siteName: cleanName,
            siteUrl: oauthSiteUrl.trim() || null,
            createGoals: oauthAutoSetupGoals,
          },
        });
        toast.success(`Счётчик Яндекс Метрики ${selected.counterId} подключён и цели настроены!`);
      }
      setIsOAuthSheetOpen(false);
      setOauthSessionId(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Ошибка подключения: ${msg}`);
    }
  };

  const handleReplayConversions = async () => {
    try {
      const res = await replayMutation.mutateAsync();
      const sentCount = res.results.filter((r) => r.success).length;
      toast.success(
        `Синхронизация завершена: обработано ${res.queuedCount} сделок, успешно отправлено ${sentCount} конверсий`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`Ошибка синхронизации: ${msg}`);
    }
  };

  // Фильтрация и поиск
  const [selectedSiteFilter, setSelectedSiteFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Тестирование конкретных счетчиков
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, { success: boolean; status: number; message: string }>
  >({});

  // Slide-over Sheet для добавления / редактирования
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<AnalyticsIntegrationDTO | null>(null);

  // Форма в Sheet
  const [sheetProvider, setSheetProvider] = useState<CanonicalAnalyticsProvider>("yandex");
  const [sheetAuthMode, setSheetAuthMode] = useState<AnalyticsAuthMode>("custom_token");
  const [sheetName, setSheetName] = useState("");
  const [sheetSiteUrl, setSheetSiteUrl] = useState("");
  const [sheetCounterId, setSheetCounterId] = useState("");
  const [sheetToken, setSheetToken] = useState("");
  const [sheetDeveloperToken, setSheetDeveloperToken] = useState("");
  const [sheetGa4MeasurementId, setSheetGa4MeasurementId] = useState("");
  const [sheetGa4ApiSecret, setSheetGa4ApiSecret] = useState("");
  const [sheetTestEventCode, setSheetTestEventCode] = useState("");
  const [sheetFeedTz, setSheetFeedTz] = useState(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  });
  const [sheetFeedCurrency, setSheetFeedCurrency] = useState("");
  const [sheetIsActive, setSheetIsActive] = useState(true);
  const [sheetEventRules, setSheetEventRules] = useState({
    onLeadCreated: true,
    onDealWon: true,
    onFirstMessage: true,
  });
  const [copiedGoal, setCopiedGoal] = useState<string | null>(null);
  const [agencyVerifyCreateGoals, setAgencyVerifyCreateGoals] = useState(true);
  const [agencyVerifyResult, setAgencyVerifyResult] =
    useState<VerifyYandexAgencyCounterResult | null>(null);
  const [agencyCounterSearch, setAgencyCounterSearch] = useState("");

  const { data: agencyCounters = [], isLoading: isLoadingAgencyCounters } =
    useYandexAgencyCounters(
      isSheetOpen &&
        sheetProvider === "yandex" &&
        sheetAuthMode === "platform_agency" &&
        isPlatformOwner &&
        Boolean(oauthStatus?.yandexAgencyConnected),
    );

  const filteredAgencyCounters = useMemo(() => {
    const q = agencyCounterSearch.trim().toLowerCase();
    if (!q) return agencyCounters;
    return agencyCounters.filter(
      (c) =>
        c.counterId.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.site.toLowerCase().includes(q),
    );
  }, [agencyCounters, agencyCounterSearch]);

  // Уникальные сайты для фильтра в тулбаре
  const uniqueSites = useMemo(() => {
    const set = new Set<string>();
    integrations.forEach((item) => {
      const url = item.siteUrl?.trim();
      if (url) {
        try {
          const host = new URL(url.startsWith("http") ? url : `https://${url}`).hostname.replace(/^www\./, "");
          set.add(host);
        } catch {
          set.add(url);
        }
      } else if (item.siteName?.trim()) {
        set.add(item.siteName.trim());
      }
    });
    return Array.from(set);
  }, [integrations]);

  const computedSheetFeedUrl = useMemo(() => {
    if (!googleAdsFeed?.feedUrl) return "";
    try {
      const url = new URL(googleAdsFeed.feedUrl);
      const cleanSite = sheetSiteUrl.trim();
      if (cleanSite) {
        try {
          const parsedSite = new URL(
            /^https?:\/\//i.test(cleanSite) ? cleanSite : `https://${cleanSite}`,
          );
          url.searchParams.set(
            "site",
            parsedSite.hostname.replace(/^www\./i, "").toLowerCase(),
          );
        } catch {
          url.searchParams.delete("site");
        }
      } else {
        url.searchParams.delete("site");
      }

      if (sheetFeedTz.trim()) {
        url.searchParams.set("tz", sheetFeedTz.trim());
      } else {
        url.searchParams.delete("tz");
      }

      const cleanCurrency = sheetFeedCurrency.trim().toUpperCase();
      if (/^[A-Z]{3}$/.test(cleanCurrency)) {
        url.searchParams.set("currency", cleanCurrency);
      } else {
        url.searchParams.delete("currency");
      }
      return url.toString();
    } catch {
      return googleAdsFeed.feedUrl;
    }
  }, [googleAdsFeed?.feedUrl, sheetSiteUrl, sheetFeedTz, sheetFeedCurrency]);

  // Отфильтрованные интеграции
  const filteredIntegrations = useMemo(() => {
    return integrations.filter((item) => {
      // Фильтр по сайту
      if (selectedSiteFilter !== "all") {
        const itemSite = item.siteUrl || item.siteName || "";
        if (!itemSite.toLowerCase().includes(selectedSiteFilter.toLowerCase())) {
          return false;
        }
      }

      // Поисковый запрос
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = (item.name || item.siteName || "").toLowerCase().includes(q);
        const matchesUrl = (item.siteUrl || "").toLowerCase().includes(q);
        const matchesCounter = (item.counterId || "").toLowerCase().includes(q);
        const matchesProvider = item.provider.toLowerCase().includes(q);
        if (!matchesName && !matchesUrl && !matchesCounter && !matchesProvider) {
          return false;
        }
      }

      return true;
    });
  }, [integrations, selectedSiteFilter, searchQuery]);

  const openCreateSheet = (providerPrefill: CanonicalAnalyticsProvider = "yandex") => {
    setEditingItem(null);
    setSheetProvider(providerPrefill);
    setSheetAuthMode(
      providerPrefill === "yandex" && oauthStatus?.yandexAgencyConnected
        ? "platform_agency"
        : "custom_token",
    );
    setSheetName("");
    setSheetSiteUrl("");
    setSheetCounterId("");
    setSheetToken("");
    setSheetDeveloperToken("");
    setSheetGa4MeasurementId("");
    setSheetGa4ApiSecret("");
    setSheetTestEventCode("");
    setSheetIsActive(true);
    setAgencyVerifyResult(null);
    setAgencyCounterSearch("");
    setSheetEventRules({
      onLeadCreated: true,
      onDealWon: true,
      onFirstMessage: true,
    });
    setIsSheetOpen(true);
  };

  const openEditSheet = (item: AnalyticsIntegrationDTO) => {
    const canonical = normalizeAnalyticsProvider(item.provider);
    setEditingItem(item);
    setSheetProvider(canonical);
    setSheetAuthMode(
      canonical === "yandex" && item.authMode === "platform_agency"
        ? "platform_agency"
        : "custom_token",
    );
    setSheetName(item.name || item.siteName || "");
    setSheetSiteUrl(item.siteUrl || "");
    setSheetCounterId(item.counterId || "");
    setAgencyVerifyResult(null);
    setAgencyCounterSearch("");

    const cfg = item.config || item.credentials || {};
    const meta = PROVIDERS_CATALOG.find((p) => p.provider === canonical);
    const tokenVal = meta ? (cfg[meta.tokenKey] as string) || "" : "";
    setSheetToken(tokenVal);
    setSheetDeveloperToken((cfg.developerToken as string) || "");
    setSheetGa4MeasurementId((cfg.ga4MeasurementId as string) || "");
    setSheetGa4ApiSecret((cfg.ga4ApiSecret as string) || "");
    setSheetTestEventCode((cfg.testEventCode as string) || "");

    setSheetIsActive(item.isActive);
    setSheetEventRules({
      onLeadCreated: item.eventRules?.onLeadCreated ?? true,
      onDealWon: item.eventRules?.onDealWon ?? true,
      onFirstMessage: item.eventRules?.onFirstMessage ?? true,
    });
    setIsSheetOpen(true);
  };

  const handleSaveSheet = async () => {
    if (!sheetName.trim()) {
      toast.error("Укажите понятное название сайта или счётчика");
      return;
    }
    if (!sheetCounterId.trim()) {
      toast.error("Укажите ID счётчика или пикселя");
      return;
    }

    const meta = PROVIDERS_CATALOG.find((p) => p.provider === sheetProvider);
    const credentials: Record<string, unknown> = {
      counterId: sheetCounterId.trim(),
    };

    if (sheetProvider === "yandex") {
      credentials.counterId = sheetCounterId.trim();
      if (sheetAuthMode === "custom_token") {
        credentials.oauthToken = sheetToken.trim();
      }
    } else if (sheetProvider === "ga4") {
      credentials.measurementId = sheetCounterId.trim();
      credentials.apiSecret = sheetToken.trim();
    } else if (sheetProvider === "google_ads") {
      credentials.conversionId = sheetCounterId.trim();
      credentials.customerId = sheetCounterId.trim();
      credentials.conversionLabel = sheetToken.trim();
      credentials.conversionActionId = sheetToken.trim();
      credentials.accessToken = sheetToken.trim();
      if (sheetDeveloperToken.trim()) {
        credentials.developerToken = sheetDeveloperToken.trim();
      }
      if (sheetGa4MeasurementId.trim()) {
        credentials.ga4MeasurementId = sheetGa4MeasurementId.trim();
      }
      if (sheetGa4ApiSecret.trim()) {
        credentials.ga4ApiSecret = sheetGa4ApiSecret.trim();
      }
    } else if (sheetProvider === "meta") {
      credentials.pixelId = sheetCounterId.trim();
      credentials.accessToken = sheetToken.trim();
      if (sheetTestEventCode.trim()) {
        credentials.testEventCode = sheetTestEventCode.trim();
      }
    } else if (sheetProvider === "vk") {
      credentials.pixelId = sheetCounterId.trim();
      credentials.accessToken = sheetToken.trim();
    }

    try {
      const effectiveAuthMode: AnalyticsAuthMode =
        sheetProvider === "yandex" ? sheetAuthMode : "custom_token";

      if (editingItem?.id) {
        await updateMutation.mutateAsync({
          id: editingItem.id,
          payload: {
            name: sheetName.trim(),
            siteName: sheetName.trim(),
            siteUrl: sheetSiteUrl.trim() || null,
            counterId: sheetCounterId.trim(),
            authMode: effectiveAuthMode,
            isActive: sheetIsActive,
            credentials,
            config: credentials,
            eventRules: sheetEventRules,
          },
        });
        toast.success(`Настройки счётчика «${sheetName}» обновлены`);
      } else {
        await createMutation.mutateAsync({
          provider: sheetProvider,
          name: sheetName.trim(),
          siteName: sheetName.trim(),
          siteUrl: sheetSiteUrl.trim() || null,
          counterId: sheetCounterId.trim(),
          authMode: effectiveAuthMode,
          isActive: sheetIsActive,
          credentials,
          config: credentials,
          eventRules: sheetEventRules,
        });
        toast.success(`Счётчик «${sheetName}» успешно подключён`);
      }

      setIsSheetOpen(false);
      void refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Ошибка при сохранении счётчика");
    }
  };

  const handleToggleActive = async (item: AnalyticsIntegrationDTO) => {
    try {
      await updateMutation.mutateAsync({
        id: item.id,
        payload: {
          isActive: !item.isActive,
        },
      });
      toast.success(
        item.isActive ? `Счётчик «${item.name || item.siteName}» отключён` : `Счётчик «${item.name || item.siteName}» активирован`,
      );
      void refetch();
    } catch {
      toast.error("Не удалось изменить статус активности");
    }
  };

  const handleDelete = async (item: AnalyticsIntegrationDTO) => {
    if (!confirm(`Удалить подключение «${item.name || item.siteName}»?`)) return;

    try {
      await deleteMutation.mutateAsync(item.id);
      toast.success(`Счётчик «${item.name || item.siteName}» удалён`);
      void refetch();
    } catch {
      toast.error("Не удалось удалить счётчик");
    }
  };

  const handleTest = async (item: AnalyticsIntegrationDTO) => {
    setTestingId(item.id);
    try {
      const res = await testMutation.mutateAsync(item.id);
      const isSuccess = res.status >= 200 && res.status < 300;
      setTestResults((prev) => ({
        ...prev,
        [item.id]: {
          success: isSuccess,
          status: res.status,
          message: isSuccess
            ? (res.responseSnippet || `Конверсия доставлена (HTTP ${res.status})`)
            : `Ошибка доставки (HTTP ${res.status}): ${res.error || "Проверьте токены"}`,
        },
      }));

      if (isSuccess) {
        toast.success(res.responseSnippet || `Счётчик успешно проверен`);
      } else {
        toast.error(`Ответ ${res.status}: ${res.error || "Ошибка авторизации или ID"}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Сбой отправки тестового события");
    } finally {
      setTestingId(null);
    }
  };

  const handleCopyGoal = (identifier: string) => {
    void navigator.clipboard.writeText(identifier);
    setCopiedGoal(identifier);
    toast.success(`Идентификатор «${identifier}» скопирован`);
    setTimeout(() => {
      setCopiedGoal((current) => (current === identifier ? null : current));
    }, 2000);
  };

  const copyToClipboard = (text: string, label: string) => {
    void navigator.clipboard.writeText(text);
    toast.success(`${label} скопирован в буфер обмена`);
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-full rounded-[8px]" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Skeleton className="h-44 w-full rounded-[8px]" />
          <Skeleton className="h-44 w-full rounded-[8px]" />
        </div>
      </div>
    );
  }

  const handleVerifyAgencyCounter = async () => {
    if (!sheetCounterId.trim()) {
      toast.error("Сначала укажите номер счётчика (Counter ID)");
      return;
    }
    try {
      const res = await verifyAgencyCounterMutation.mutateAsync({
        counterId: sheetCounterId.trim(),
        createGoals: agencyVerifyCreateGoals,
      });
      setAgencyVerifyResult(res);
      if (!sheetName.trim() && res.name) {
        setSheetName(res.name);
      }
      if (!sheetSiteUrl.trim() && res.site) {
        setSheetSiteUrl(res.site.startsWith("http") ? res.site : `https://${res.site}`);
      }
      if (res.warning) {
        toast.warning(res.warning);
      } else {
        toast.success(
          res.createdGoals.length > 0
            ? `Доступ подтверждён (${res.permission}), создано целей: ${res.createdGoals.length}`
            : `Доступ к счётчику «${res.name}» подтверждён (${res.permission})`,
        );
      }
    } catch (err) {
      setAgencyVerifyResult(null);
      toast.error(err instanceof Error ? err.message : "Не удалось проверить доступ к счётчику");
    }
  };

  const activeCount = integrations.filter((i) => i.isActive).length;

  return (
    <div className="space-y-6">
      {isPlatformOwner && <YandexAgencyAccountCard oauthStatus={oauthStatus} />}

      {/* Быстрое подключение аналитики в 1 клик (OAuth + Google Ads Feed) */}
      <div className="rounded-[8px] border border-[#e5e5e5] bg-white p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#4a38f5]" />
              <h3 className="text-xs font-semibold text-[#111111]">
                Подключение в 1 клик (без ручного копирования токенов)
              </h3>
            </div>
            <p className="mt-1 text-[11px] text-[#666666]">
              Авторизуйтесь в Google или Яндексе, выберите свой сайт — система сама создаст API Secret, цели и ключевые события.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={startOAuthMutation.isPending || !oauthStatus?.googleConfigured}
              onClick={() => void handleStartOAuth("google")}
              title={
                oauthStatus?.googleConfigured
                  ? "Авторизоваться через Google и выбрать поток GA4"
                  : "Требуются GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET на сервере"
              }
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] transition-colors hover:border-[#4a38f5] hover:text-[#4a38f5] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <BarChart3 className="h-3.5 w-3.5 text-[#4a38f5]" />
              <span>Подключить Google (GA4)</span>
            </button>
            <button
              type="button"
              disabled={startOAuthMutation.isPending || !oauthStatus?.yandexConfigured}
              onClick={() => void handleStartOAuth("yandex")}
              title={
                oauthStatus?.yandexConfigured
                  ? "Авторизоваться через Яндекс и выбрать счётчик Метрики"
                  : "Требуются YANDEX_OAUTH_CLIENT_ID / YANDEX_OAUTH_CLIENT_SECRET на сервере"
              }
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] transition-colors hover:border-[#4a38f5] hover:text-[#4a38f5] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Target className="h-3.5 w-3.5 text-[#4a38f5]" />
              <span>Подключить Яндекс Метрику</span>
            </button>
            {googleAdsFeed?.feedUrl && (
              <button
                type="button"
                onClick={() => copyToClipboard(googleAdsFeed.feedUrl, "Ссылка CSV-фида Google Ads")}
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#4a38f5]/8 px-3 py-1.5 text-xs font-medium text-[#4a38f5] transition-colors hover:bg-[#4a38f5]/15"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>CSV-фид для Google Ads</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Верхний тулбар: сводка, фильтры сайтов, поиск и кнопка добавления */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-[#e5e5e5] pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedSiteFilter("all")}
            className={`rounded-[6px] px-3 py-1.5 text-xs font-medium transition-colors ${
              selectedSiteFilter === "all"
                ? "bg-[#4a38f5] text-white shadow-2xs"
                : "border border-[#e5e5e5] bg-white text-[#666666] hover:bg-[#fafafa] hover:text-[#111111]"
            }`}
          >
            Все сайты ({integrations.length})
          </button>
          {uniqueSites.map((site) => (
            <button
              key={site}
              type="button"
              onClick={() => setSelectedSiteFilter(site)}
              className={`rounded-[6px] px-3 py-1.5 text-xs font-medium transition-colors ${
                selectedSiteFilter === site
                  ? "bg-[#4a38f5] text-white shadow-2xs"
                  : "border border-[#e5e5e5] bg-white text-[#666666] hover:bg-[#fafafa] hover:text-[#111111]"
              }`}
            >
              {site}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#888888]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по сайту или ID..."
              className="h-8 w-44 sm:w-56 rounded-[8px] border border-[#e5e5e5] bg-white pl-8 pr-3 text-xs text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden focus:ring-1 focus:ring-[#4a38f5]/20"
            />
          </div>

          <button
            type="button"
            onClick={handleReplayConversions}
            disabled={replayMutation.isPending || activeCount === 0}
            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-medium text-[#111111] shadow-2xs transition-colors hover:bg-[#fbfbfb] disabled:opacity-50 shrink-0 cursor-pointer"
            title="Отправить конверсии по всем недавним сделкам в подключенные счетчики"
          >
            {replayMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4a38f5]" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 text-[#666666]" />
            )}
            <span>Синхронизировать сделки</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateSheet()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[#4a38f5] px-3.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-[#3d2ee0] shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Добавить счётчик / пиксель</span>
          </button>
        </div>
      </div>

      {/* Информационная строка */}
      <div className="flex items-center justify-between text-xs text-[#666666]">
        <div>
          Активно подключений: <span className="font-semibold text-[#111111]">{activeCount}</span> из{" "}
          <span className="font-semibold text-[#111111]">{integrations.length}</span>
        </div>
        <div className="flex items-center gap-2 text-[#888888]">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          <span>Все токены защищены аппаратным шифрованием (AES-256-GCM)</span>
        </div>
      </div>

      {/* Состояние пустого списка */}
      {filteredIntegrations.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[12px] border border-dashed border-[#e5e5e5] bg-[#fafafa]/50 p-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-[#4a38f5]">
            <Radio className="h-6 w-6" />
          </div>
          <h3 className="mt-4 text-[14px] font-semibold text-[#111111]">
            {searchQuery || selectedSiteFilter !== "all"
              ? "По заданным фильтрам счётчики не найдены"
              : "Нет подключенных счётчиков и пикселей"}
          </h3>
          <p className="mt-1.5 max-w-md text-xs text-[#666666]">
            Подключите Яндекс Метрику, Google Analytics 4, Meta Pixel или VK Рекламу для ваших лендингов и сайтов. Серверные конверсии отправляются в фоновом режиме даже при блокировщиках рекламы.
          </p>
          <div className="mt-5 flex flex-wrap gap-2 justify-center">
            {PROVIDERS_CATALOG.map((p) => (
              <button
                key={p.provider}
                type="button"
                onClick={() => openCreateSheet(p.provider)}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] shadow-2xs hover:border-[#cccccc] hover:bg-[#fafafa] transition-colors"
              >
                <Plus className="h-3 w-3 text-[#4a38f5]" />
                <span>+ {p.name}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        /* Сетка карточек активных подключений */
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredIntegrations.map((item) => {
            const canonical = normalizeAnalyticsProvider(item.provider);
            const meta = PROVIDERS_CATALOG.find((p) => p.provider === canonical);
            const isTesting = testingId === item.id;
            const testResult = testResults[item.id];
            const rules = item.eventRules || { onLeadCreated: true, onDealWon: true, onFirstMessage: true };

            return (
              <div
                key={item.id}
                className="flex flex-col justify-between rounded-[8px] border border-[#e5e5e5] bg-white p-4 shadow-2xs transition-colors hover:border-[#cccccc]"
              >
                <div className="space-y-3">
                  {/* Шапка карточки */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#e5e5e5] bg-[#fafafa]">
                        {canonical === "yandex" && <BarChart3 className="h-4 w-4 text-red-600" />}
                        {canonical === "ga4" && <BarChart3 className="h-4 w-4 text-amber-500" />}
                        {canonical === "google_ads" && <Megaphone className="h-4 w-4 text-sky-600" />}
                        {canonical === "meta" && <Globe className="h-4 w-4 text-blue-600" />}
                        {canonical === "vk" && <Share2 className="h-4 w-4 text-blue-500" />}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h4 className="text-[13px] font-semibold text-[#111111]">
                            {item.name || item.siteName || "Сайт"}
                          </h4>
                          <span className="rounded-[4px] bg-[#f5f5f5] px-1.5 py-0.5 text-[10px] font-medium text-[#666666]">
                            {meta?.name || canonical}
                          </span>
                          {canonical === "yandex" && item.authMode === "platform_agency" && (
                            <span className="rounded-[4px] border border-[#4a38f5]/20 bg-[#4a38f5]/8 px-1.5 py-0.5 text-[10px] font-medium text-[#4a38f5]">
                              Агентский доступ
                            </span>
                          )}
                        </div>
                        {item.siteUrl && (
                          <a
                            href={item.siteUrl.startsWith("http") ? item.siteUrl : `https://${item.siteUrl}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-[#666666] hover:text-[#4a38f5] hover:underline"
                          >
                            <span>{item.siteUrl.replace(/^https?:\/\//, "")}</span>
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <TagPill color={item.isActive ? "emerald" : "slate"}>
                        {item.isActive ? "Активен" : "Отключен"}
                      </TagPill>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={item.isActive}
                        aria-label={item.isActive ? `Отключить ${item.name || item.siteName}` : `Активировать ${item.name || item.siteName}`}
                        onClick={() => handleToggleActive(item)}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden focus:ring-2 focus:ring-[#4a38f5]/20 ${
                          item.isActive ? "bg-[#4a38f5]" : "bg-[#e5e5e5]"
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                            item.isActive ? "translate-x-4" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Идентификаторы и правила событий */}
                  <div className="rounded-[6px] bg-[#fbfbfb] p-2.5 border border-[#f0f0f0] space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#666666] font-medium">{meta?.counterLabel.split(" ")[0] || "ID"}:</span>
                      <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#111111]">
                        <span>{item.counterId || "—"}</span>
                        {item.counterId && (
                          <button
                            type="button"
                            onClick={() => copyToClipboard(item.counterId!, "ID счётчика")}
                            className="text-[#888888] hover:text-[#111111] cursor-pointer"
                            title="Скопировать"
                          >
                            <Copy className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Фильтры событий */}
                    <div className="flex items-center gap-1.5 pt-1 border-t border-[#f0f0f0] text-[10px]">
                      <span className="text-[#888888] mr-1">События:</span>
                      <span
                        className={`rounded-[4px] px-1.5 py-0.5 font-medium ${
                          rules.onLeadCreated !== false
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-[#f5f5f5] text-[#888888]"
                        }`}
                      >
                        Лид
                      </span>
                      <span
                        className={`rounded-[4px] px-1.5 py-0.5 font-medium ${
                          rules.onDealWon !== false
                            ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                            : "bg-[#f5f5f5] text-[#888888]"
                        }`}
                      >
                        Продажа
                      </span>
                      <span
                        className={`rounded-[4px] px-1.5 py-0.5 font-medium ${
                          rules.onFirstMessage !== false
                            ? "bg-sky-50 text-sky-700 border border-sky-200"
                            : "bg-[#f5f5f5] text-[#888888]"
                        }`}
                      >
                        Чат
                      </span>
                    </div>
                  </div>

                  {/* Результат тестовой отправки */}
                  {testResult && (
                    <div
                      className={`flex items-start gap-2 rounded-[6px] p-2.5 text-[11px] ${
                        testResult.success
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          : "bg-rose-50 text-rose-800 border border-rose-200"
                      }`}
                    >
                      {testResult.success ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                      )}
                      <div className="flex-1 space-y-1">
                        <div className="font-medium leading-snug">{testResult.message}</div>
                        {!testResult.success && canonical === "yandex" && (
                          <div className="text-[10px] text-rose-700/90 leading-relaxed border-t border-rose-200/60 pt-1 mt-1">
                            Рекомендация: проверьте номер счётчика и наличие OAuth-токена с правами metrika:read и metrika:write в настройках.
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Действия карточки */}
                <div className="mt-4 flex items-center justify-between border-t border-[#f0f0f0] pt-3 text-xs">
                  <button
                    type="button"
                    onClick={() => handleTest(item)}
                    disabled={isTesting || !item.isActive}
                    className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 py-1 text-xs font-medium text-[#111111] shadow-2xs hover:border-[#cccccc] hover:bg-[#fafafa] disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    {isTesting ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin text-[#4a38f5]" />
                        <span>Отправка...</span>
                      </>
                    ) : (
                      <>
                        <Send className="h-3 w-3 text-[#666666]" />
                        <span>Тест</span>
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditSheet(item)}
                      className="inline-flex items-center gap-1 rounded-[6px] p-1.5 text-[#666666] hover:bg-[#f5f5f5] hover:text-[#111111] transition-colors cursor-pointer"
                      title="Настроить"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(item)}
                      className="inline-flex items-center gap-1 rounded-[6px] p-1.5 text-rose-500 hover:bg-rose-50 hover:text-rose-600 transition-colors cursor-pointer"
                      title="Удалить"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Журнал отправки серверных конверсий */}
      <div className="rounded-[8px] border border-[#e5e5e5] bg-white shadow-2xs overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#e5e5e5] px-4 py-3 bg-[#fbfbfb]">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-[#4a38f5]" />
            <h3 className="text-xs font-semibold text-[#111111]">
              Журнал отправки серверных конверсий
            </h3>
            <span className="rounded-full bg-[#f0f0f0] px-2 py-0.5 text-[10px] font-medium text-[#666666]">
              {attempts.length}
            </span>
          </div>
          <div className="text-[11px] text-[#666666]">
            Автообновление каждые 5 сек
          </div>
        </div>

        {attempts.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#888888]">
            Нет записей о попытках отправки конверсий. Нажмите «Синхронизировать сделки» или отправьте тестовую конверсию.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#e5e5e5] bg-[#fafafa] text-[11px] font-medium text-[#666666]">
                  <th className="py-2.5 px-3">Статус</th>
                  <th className="py-2.5 px-3">Событие</th>
                  <th className="py-2.5 px-3">Сделка</th>
                  <th className="py-2.5 px-3">Провайдер</th>
                  <th className="py-2.5 px-3">HTTP / Ответ</th>
                  <th className="py-2.5 px-3 text-right">Время</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0]">
                {attempts.map((attempt) => {
                  const isSent = attempt.status === "sent";
                  const isFailed = attempt.status === "failed";
                  return (
                    <tr key={attempt.id} className="hover:bg-[#fbfbfb] transition-colors">
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            isSent
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : isFailed
                                ? "bg-rose-50 text-rose-700 border border-rose-200"
                                : "bg-amber-50 text-amber-700 border border-amber-200"
                          }`}
                        >
                          {isSent ? (
                            <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                          ) : isFailed ? (
                            <XCircle className="h-3 w-3 text-rose-600" />
                          ) : (
                            <Loader2 className="h-3 w-3 animate-spin text-amber-600" />
                          )}
                          <span>{isSent ? "Отправлено" : isFailed ? "Ошибка" : "В очереди"}</span>
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-[#111111]">
                        {attempt.eventName}
                      </td>
                      <td className="py-2 px-3 max-w-[200px] truncate text-[#111111]">
                        {attempt.dealTitle || (attempt.isTest ? "Тестовое событие" : "—")}
                      </td>
                      <td className="py-2 px-3 uppercase text-[11px] font-medium text-[#666666]">
                        {attempt.provider === "yandex" ? "Яндекс Метрика" : attempt.provider}
                      </td>
                      <td className="py-2 px-3 text-[11px] max-w-[240px] truncate">
                        {attempt.lastStatus && (
                          <span
                            className={`mr-1.5 font-mono font-semibold ${
                              attempt.lastStatus >= 200 && attempt.lastStatus < 300
                                ? "text-emerald-600"
                                : "text-rose-600"
                            }`}
                          >
                            [{attempt.lastStatus}]
                          </span>
                        )}
                        <span className="text-[#666666]" title={attempt.lastError || attempt.responseSnippet || ""}>
                          {attempt.lastError || attempt.responseSnippet || "OK"}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right text-[11px] text-[#888888] font-mono whitespace-nowrap">
                        {attempt.deliveredAt
                          ? new Date(attempt.deliveredAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
                          : new Date(attempt.createdAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Выдвижная шторка (Sheet) для добавления / редактирования счётчика */}
      <Sheet open={isSheetOpen} onClose={() => setIsSheetOpen(false)} width="w-[520px]">
        <SheetHeader onClose={() => setIsSheetOpen(false)}>
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-[#4a38f5]" />
            <span className="font-semibold text-[14px] text-[#111111]">
              {editingItem ? "Настройка счётчика аналитики" : "Подключение нового счётчика"}
            </span>
          </div>
        </SheetHeader>

        <SheetContent className="p-6 space-y-6">
          {/* Выбор провайдера (только для новых, для редактирования можно переключить) */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-[#666666]">Провайдер веб-аналитики</label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PROVIDERS_CATALOG.map((p) => {
                const isSelected = sheetProvider === p.provider;
                return (
                  <button
                    key={p.provider}
                    type="button"
                    onClick={() => {
                      setSheetProvider(p.provider);
                      if (!editingItem) {
                        setSheetAuthMode(
                          p.provider === "yandex" && oauthStatus?.yandexAgencyConnected
                            ? "platform_agency"
                            : "custom_token",
                        );
                        setAgencyVerifyResult(null);
                      }
                    }}
                    className={`flex flex-col items-start gap-1 rounded-[8px] border p-2.5 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? "border-[#4a38f5] bg-indigo-50/40 text-[#111111]"
                        : "border-[#e5e5e5] bg-white text-[#666666] hover:border-[#cccccc] hover:bg-[#fafafa]"
                    }`}
                  >
                    <span className="text-xs font-semibold">{p.name}</span>
                    <span className="text-[10px] text-[#888888] line-clamp-1">{p.badge}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Название сайта и URL */}
          <div className="space-y-4 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa]/40 p-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#111111]">
                Название сайта / проекта <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={sheetName}
                onChange={(e) => setSheetName(e.target.value)}
                placeholder="Например: Основной сайт mpro.ru или Лендинг звука"
                className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden focus:ring-1 focus:ring-[#4a38f5]/20"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#111111]">
                Адрес сайта (домен или URL)
              </label>
              <input
                type="text"
                value={sheetSiteUrl}
                onChange={(e) => setSheetSiteUrl(e.target.value)}
                placeholder="https://mpro.ru"
                className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden focus:ring-1 focus:ring-[#4a38f5]/20"
              />
              <p className="text-[11px] text-[#888888]">
                Используется для маршрутизации: конверсии отправляются в этот счётчик, если лид пришёл с указанного сайта.
              </p>
            </div>
          </div>

          {/* Параметры подключения провайдера */}
          {(() => {
            const meta = PROVIDERS_CATALOG.find((p) => p.provider === sheetProvider)!;
            return (
              <div className="space-y-4 rounded-[8px] border border-[#e5e5e5] bg-white p-4">
                <div className="border-b border-[#f0f0f0] pb-2">
                  <h4 className="text-xs font-semibold text-[#111111]">Параметры {meta.name}</h4>
                  <p className="text-[11px] text-[#666666]">{meta.description}</p>
                </div>

                {sheetProvider === "yandex" && (
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-[#111111]">
                      Способ авторизации в Яндекс.Метрике
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSheetAuthMode("platform_agency");
                          setAgencyVerifyResult(null);
                        }}
                        className={`rounded-[8px] border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                          sheetAuthMode === "platform_agency"
                            ? "border-[#4a38f5] bg-[#4a38f5]/5 text-[#111111]"
                            : "border-[#e5e5e5] bg-white text-[#666666] hover:bg-[#fafafa]"
                        }`}
                      >
                        <div className="font-semibold">Агентский доступ GETVOXLY</div>
                        <div className="mt-0.5 text-[10px] text-[#888888]">
                          Без ввода токена, по гостевому доступу
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSheetAuthMode("custom_token");
                          setAgencyVerifyResult(null);
                        }}
                        className={`rounded-[8px] border px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                          sheetAuthMode === "custom_token"
                            ? "border-[#4a38f5] bg-[#4a38f5]/5 text-[#111111]"
                            : "border-[#e5e5e5] bg-white text-[#666666] hover:bg-[#fafafa]"
                        }`}
                      >
                        <div className="font-semibold">Свой OAuth-токен</div>
                        <div className="mt-0.5 text-[10px] text-[#888888]">
                          Токен приложения владельца счётчика
                        </div>
                      </button>
                    </div>
                  </div>
                )}

                {sheetProvider === "yandex" &&
                  sheetAuthMode === "platform_agency" &&
                  isPlatformOwner &&
                  oauthStatus?.yandexAgencyConnected && (
                    <div className="space-y-2 rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#111111]">
                          Выбор из доступных счётчиков агентского аккаунта
                        </span>
                        <span className="text-[10px] text-[#888888]">
                          {isLoadingAgencyCounters ? "Загрузка..." : `${agencyCounters.length} шт.`}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={agencyCounterSearch}
                        onChange={(e) => setAgencyCounterSearch(e.target.value)}
                        placeholder="Фильтр по ID, названию или домену..."
                        className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2.5 text-[11px] text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden"
                      />
                      {isLoadingAgencyCounters ? (
                        <div className="flex items-center gap-2 py-3 text-[11px] text-[#666666]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4a38f5]" />
                          <span>Загружаем счётчики Метрики...</span>
                        </div>
                      ) : filteredAgencyCounters.length === 0 ? (
                        <div className="py-2 text-[11px] text-[#888888]">
                          Счётчики не найдены. Введите Counter ID вручную ниже.
                        </div>
                      ) : (
                        <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                          {filteredAgencyCounters.map((counter) => (
                            <button
                              key={counter.counterId}
                              type="button"
                              onClick={() => {
                                setSheetCounterId(counter.counterId);
                                if (!sheetName.trim()) setSheetName(counter.name);
                                if (!sheetSiteUrl.trim() && counter.site) {
                                  setSheetSiteUrl(
                                    counter.site.startsWith("http")
                                      ? counter.site
                                      : `https://${counter.site}`,
                                  );
                                }
                                setAgencyVerifyResult(null);
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded-[6px] border px-2.5 py-1.5 text-left text-[11px] transition-colors cursor-pointer ${
                                sheetCounterId.trim() === counter.counterId
                                  ? "border-[#4a38f5] bg-[#4a38f5]/5"
                                  : "border-[#e5e5e5] bg-white hover:bg-[#fafafa]"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="truncate font-medium text-[#111111]">{counter.name}</div>
                                <div className="truncate font-mono text-[10px] text-[#666666]">
                                  ID: {counter.counterId}
                                  {counter.site ? ` · ${counter.site}` : ""}
                                </div>
                              </div>
                              <span
                                className={`shrink-0 rounded-[4px] px-1.5 py-0.5 text-[10px] font-medium ${
                                  counter.canWrite
                                    ? "bg-emerald-50 text-emerald-700"
                                    : "bg-amber-50 text-amber-700"
                                }`}
                              >
                                {counter.permission || "view"}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#111111]">
                    {meta.counterLabel} <span className="text-rose-500">*</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={sheetCounterId}
                      onChange={(e) => {
                        setSheetCounterId(e.target.value);
                        setAgencyVerifyResult(null);
                      }}
                      placeholder={meta.counterPlaceholder}
                      className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden focus:ring-1 focus:ring-[#4a38f5]/20"
                    />
                    {sheetProvider === "yandex" && sheetAuthMode === "platform_agency" && (
                      <button
                        type="button"
                        disabled={
                          verifyAgencyCounterMutation.isPending ||
                          !oauthStatus?.yandexAgencyConnected ||
                          !sheetCounterId.trim()
                        }
                        onClick={() => void handleVerifyAgencyCounter()}
                        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-medium text-[#111111] transition-colors hover:border-[#4a38f5] hover:text-[#4a38f5] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                      >
                        {verifyAgencyCounterMutation.isPending && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#4a38f5]" />
                        )}
                        <span>Проверить доступ</span>
                      </button>
                    )}
                  </div>
                </div>

                {sheetProvider === "yandex" && sheetAuthMode === "platform_agency" ? (
                  <div className="space-y-3">
                    {!oauthStatus?.yandexAgencyConnected ? (
                      <div className="flex items-start gap-2 rounded-[8px] border border-amber-200 bg-amber-50/70 p-3 text-[11px] text-amber-800">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>
                          Агентский аккаунт Яндекс.Метрики ещё не подключён администратором платформы. Вы можете переключиться на «Свой OAuth-токен».
                        </span>
                      </div>
                    ) : (
                      <>
                        <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#111111]">
                          <input
                            type="checkbox"
                            checked={agencyVerifyCreateGoals}
                            onChange={(e) => setAgencyVerifyCreateGoals(e.target.checked)}
                            className="rounded-[4px] border-[#e5e5e5] text-[#4a38f5] focus:ring-[#4a38f5]"
                          />
                          <span>
                            При проверке автоматически создать цели в Метрике (lead, purchase, chat и др.)
                          </span>
                        </label>

                        {agencyVerifyResult && (
                          <div
                            className={`rounded-[8px] border p-3 text-[11px] space-y-1 ${
                              agencyVerifyResult.canWrite
                                ? "border-emerald-200 bg-emerald-50/60 text-emerald-800"
                                : "border-amber-200 bg-amber-50/70 text-amber-800"
                            }`}
                          >
                            <div className="font-semibold">
                              {agencyVerifyResult.name} (ID: {agencyVerifyResult.counterId}) · права: {agencyVerifyResult.permission}
                            </div>
                            {agencyVerifyResult.site && (
                              <div className="text-[10px]">Домен: {agencyVerifyResult.site}</div>
                            )}
                            {agencyVerifyResult.createdGoals.length > 0 && (
                              <div className="text-[10px]">
                                Созданы цели: {agencyVerifyResult.createdGoals.join(", ")}
                              </div>
                            )}
                            {agencyVerifyResult.warning && (
                              <div className="text-[11px] font-medium">{agencyVerifyResult.warning}</div>
                            )}
                          </div>
                        )}

                        <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3.5 space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111111]">
                            <ShieldCheck className="h-3.5 w-3.5 text-[#4a38f5]" />
                            <span>Как выдать доступ без OAuth-токена</span>
                          </div>
                          <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#666666] leading-relaxed">
                            <li>
                              Откройте настройки вашего счётчика в Яндекс.Метрике → раздел{" "}
                              <span className="font-medium text-[#111111]">«Доступ»</span>.
                            </li>
                            <li>
                              Нажмите <span className="font-medium text-[#111111]">«Добавить пользователя»</span> и укажите логин{" "}
                              <code className="rounded bg-black/[0.04] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#111111]">
                                {oauthStatus.yandexAgencyLogin || "агентский аккаунт GETVOXLY"}
                              </code>
                              .
                            </li>
                            <li>
                              Выберите уровень прав{" "}
                              <span className="font-medium text-[#111111]">«Редактирование»</span> (права «Только просмотр» недостаточно для загрузки конверсий) и нажмите «Проверить доступ».
                            </li>
                          </ol>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#111111]">{meta.tokenLabel}</label>
                    <input
                      type="password"
                      value={sheetToken}
                      onChange={(e) => setSheetToken(e.target.value)}
                      placeholder={meta.tokenPlaceholder}
                      className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden focus:ring-1 focus:ring-[#4a38f5]/20"
                    />
                    <p className="text-[10px] text-[#888888]">
                      {editingItem && sheetToken.includes("***")
                        ? "Токен сохранён в зашифрованном виде. Оставьте как есть, чтобы не менять."
                        : "Токен надёжно шифруется и используется только для серверных вызовов."}
                    </p>
                  </div>
                )}

                {sheetProvider === "yandex" && sheetAuthMode === "custom_token" && (
                  <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111111]">
                        <KeyRound className="h-3.5 w-3.5 text-[#4a38f5]" />
                        <span>Инструкция: как получить OAuth-токен Яндекс</span>
                      </div>
                      <a
                        href="https://oauth.yandex.ru/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4a38f5] hover:underline"
                      >
                        <span>oauth.yandex.ru</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5 text-[11px] text-[#666666] leading-relaxed">
                      <li>
                        Войдите в Яндекс под аккаунтом владельца счётчика и перейдите на{" "}
                        <a
                          href="https://oauth.yandex.ru/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-[#4a38f5] hover:underline"
                        >
                          oauth.yandex.ru
                        </a>
                        . Нажмите <span className="font-medium text-[#111111]">«Создать приложение»</span>.
                      </li>
                      <li>
                        В блоке <span className="font-medium text-[#111111]">«Платформы»</span> выберите{" "}
                        <span className="font-medium text-[#111111]">«Веб-сервисы»</span> и укажите Redirect URI:{" "}
                        <code className="rounded bg-black/[0.04] px-1 py-0.5 font-mono text-[10px] text-[#111111]">
                          https://oauth.yandex.ru/verification_code
                        </code>
                      </li>
                      <li>
                        В разделе <span className="font-medium text-[#111111]">«Доступ к данным»</span> найдите{" "}
                        <span className="font-medium text-[#111111]">«Яндекс Метрика»</span> и отметьте права:
                        <div className="mt-1 flex flex-wrap gap-1">
                          <span className="rounded-[4px] border border-[#e5e5e5] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#111111]">
                            metrika:read (чтение)
                          </span>
                          <span className="rounded-[4px] border border-[#e5e5e5] bg-white px-1.5 py-0.5 font-mono text-[10px] text-[#111111]">
                            metrika:write (запись конверсий)
                          </span>
                        </div>
                      </li>
                      <li>
                        Сохраните приложение и получите токен авторизации (начинается на{" "}
                        <code className="font-mono font-semibold text-[#111111]">y0_...</code>).
                      </li>
                    </ol>
                  </div>
                )}

                {meta.hasTestEventCode && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#111111]">Test Event Code (опционально)</label>
                    <input
                      type="text"
                      value={sheetTestEventCode}
                      onChange={(e) => setSheetTestEventCode(e.target.value)}
                      placeholder="Например: TEST12345"
                      className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden focus:ring-1 focus:ring-[#4a38f5]/20"
                    />
                  </div>
                )}

                {sheetProvider === "google_ads" && (
                  <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fbfbfb] p-3.5 space-y-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111111]">
                      <Info className="h-3.5 w-3.5 text-[#4a38f5]" />
                      <span>Способы доставки офлайн-конверсий в Google Ads</span>
                    </div>

                    <div className="rounded-[6px] border border-indigo-100 bg-indigo-50/40 p-2.5 text-[11px] text-[#444444] leading-relaxed space-y-1">
                      <p className="font-semibold text-[#111111]">
                        1. Через связанный поток GA4 (рекомендуется):
                      </p>
                      <p className="text-[10.5px] text-[#666666]">
                        Укажите Measurement ID и API Secret потока GA4, связанного с вашим Google Ads. Все конверсии по GCLID будут передаваться в GA4 и автоматически импортироваться в Google Рекламу без получения Developer Token.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <div className="space-y-1">
                        <label className="text-[10px] font-medium text-[#666666]">
                          GA4 Measurement ID (опционально)
                        </label>
                        <input
                          type="text"
                          value={sheetGa4MeasurementId}
                          onChange={(e) => setSheetGa4MeasurementId(e.target.value)}
                          placeholder="G-XXXXXXXXXX"
                          className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] font-medium text-[#666666]">
                          GA4 API Secret (опционально)
                        </label>
                        <input
                          type="password"
                          value={sheetGa4ApiSecret}
                          onChange={(e) => setSheetGa4ApiSecret(e.target.value)}
                          placeholder="Секрет потока GA4"
                          className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden"
                        />
                      </div>
                    </div>

                    <div className="border-t border-[#f0f0f0] pt-2 space-y-1">
                      <label className="text-[10px] font-medium text-[#666666]">
                        2. Или Google Ads Developer Token (для прямого API):
                      </label>
                      <input
                        type="password"
                        value={sheetDeveloperToken}
                        onChange={(e) => setSheetDeveloperToken(e.target.value)}
                        placeholder="Developer Token из MCC (если есть прямой доступ к Google Ads API)"
                        className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden"
                      />
                    </div>

                    {googleAdsFeed?.feedUrl && (
                      <div className="border-t border-[#f0f0f0] pt-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] font-semibold text-[#111111]">
                            3. Автоматический HTTPS CSV-фид (без API-ключей):
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              copyToClipboard(
                                computedSheetFeedUrl || googleAdsFeed.feedUrl,
                                "Ссылка CSV-фида Google Ads",
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-[5px] border border-[#e5e5e5] bg-white px-2 py-0.5 text-[10px] font-medium text-[#111111] hover:border-[#4a38f5] hover:text-[#4a38f5]"
                          >
                            <Copy className="h-2.5 w-2.5" />
                            <span>Копировать URL</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                          <div className="space-y-1">
                            <label className="text-[10px] font-medium text-[#666666]">
                              Часовой пояс фида (IANA)
                            </label>
                            <input
                              type="text"
                              list="google-ads-feed-tz-list"
                              value={sheetFeedTz}
                              onChange={(e) => setSheetFeedTz(e.target.value)}
                              placeholder="UTC, Asia/Dubai, Europe/Moscow"
                              className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs font-mono text-[#111111] placeholder:text-[#888888] focus:border-[#4a38f5] focus:outline-hidden"
                            />
                            <datalist id="google-ads-feed-tz-list">
                              <option value="UTC" />
                              <option value="Asia/Dubai" />
                              <option value="Europe/Moscow" />
                              <option value="Europe/London" />
                              <option value="Europe/Berlin" />
                              <option value="America/New_York" />
                              <option value="Asia/Almaty" />
                              <option value="Asia/Tbilisi" />
                            </datalist>
                          </div>
                          <div className="space-y-1">
                            <label className="text-[10px] font-medium text-[#666666]">
                              Валюта фида (ISO)
                            </label>
                            <select
                              value={sheetFeedCurrency}
                              onChange={(e) => setSheetFeedCurrency(e.target.value)}
                              className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-hidden"
                            >
                              <option value="">Авто (из сделки)</option>
                              <option value="USD">USD</option>
                              <option value="EUR">EUR</option>
                              <option value="AED">AED</option>
                              <option value="RUB">RUB</option>
                              <option value="GBP">GBP</option>
                              <option value="KZT">KZT</option>
                              <option value="GEL">GEL</option>
                              <option value="TRY">TRY</option>
                            </select>
                          </div>
                        </div>
                        <input
                          type="text"
                          readOnly
                          value={computedSheetFeedUrl || googleAdsFeed.feedUrl}
                          className="h-7 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-2 text-[10px] font-mono text-[#666666]"
                        />
                        <p className="text-[10px] text-[#888888]">
                          Один фид передаёт 3 цели (CRM Chat, CRM Lead, CRM Purchase) за 30 дней с дедупликацией по Order ID. В Google Рекламе: Цели → Загрузки → Расписания → HTTPS.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Цели в Яндекс Метрике (JavaScript-события) */}
          {sheetProvider === "yandex" && (
            <div className="space-y-3 rounded-[8px] border border-[#e5e5e5] bg-white p-4">
              <div className="border-b border-[#f0f0f0] pb-2">
                <div className="flex items-center gap-1.5">
                  <Target className="h-4 w-4 text-[#4a38f5]" />
                  <h4 className="text-xs font-semibold text-[#111111]">
                    Цели в Яндекс Метрике (JavaScript-события)
                  </h4>
                </div>
                <p className="mt-0.5 text-[11px] text-[#666666]">
                  Создайте в интерфейсе Яндекс Метрики цели с типом «JavaScript-событие» и скопируйте идентификаторы ниже:
                </p>
              </div>

              <div className="space-y-2.5">
                {YANDEX_GOALS.map((goal) => {
                  const isCopied = copiedGoal === goal.identifier;
                  return (
                    <div
                      key={goal.id}
                      className="rounded-[6px] border border-[#e5e5e5] bg-[#fbfbfb] p-3 space-y-1.5 transition-colors hover:border-[#cccccc]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[#111111]">{goal.name}</span>
                          <span className="rounded-[4px] bg-[#f0f0f0] px-1.5 py-0.5 text-[10px] font-medium text-[#666666]">
                            {goal.type}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopyGoal(goal.identifier)}
                          className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                            isCopied
                              ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                              : "border-[#e5e5e5] bg-white text-[#111111] hover:border-[#cccccc] hover:bg-[#fafafa]"
                          }`}
                        >
                          {isCopied ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-600" />
                              <span>Скопировано</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3 text-[#666666]" />
                              <span>Скопировать</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[#666666]">Идентификатор цели:</span>
                        <code className="rounded-[4px] border border-[#e5e5e5] bg-white px-2 py-0.5 font-mono text-xs font-semibold text-[#4a38f5]">
                          {goal.identifier}
                        </code>
                        {goal.aliases.length > 0 && (
                          <span className="text-[10px] text-[#888888]">
                            (алиасы: {goal.aliases.join(", ")})
                          </span>
                        )}
                      </div>

                      <p className="text-[11px] text-[#666666] leading-relaxed">
                        {goal.triggerCondition}
                      </p>
                      <div className="text-[10px] text-[#888888]">
                        Данные: {goal.payloadInfo}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Правила отправки конверсий (Event Rules) */}
          <div className="space-y-3 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa]/30 p-4">
            <h4 className="text-xs font-semibold text-[#111111]">События и воронки</h4>
            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sheetEventRules.onLeadCreated}
                  onChange={(e) =>
                    setSheetEventRules((prev) => ({ ...prev, onLeadCreated: e.target.checked }))
                  }
                  className="rounded-[4px] border-[#e5e5e5] text-[#4a38f5] focus:ring-[#4a38f5]"
                />
                <span className="text-[#111111]">Создание лида (Lead / submit_lead)</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sheetEventRules.onDealWon}
                  onChange={(e) =>
                    setSheetEventRules((prev) => ({ ...prev, onDealWon: e.target.checked }))
                  }
                  className="rounded-[4px] border-[#e5e5e5] text-[#4a38f5] focus:ring-[#4a38f5]"
                />
                <span className="text-[#111111]">Успешная продажа (Purchase / выиграна)</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sheetEventRules.onFirstMessage}
                  onChange={(e) =>
                    setSheetEventRules((prev) => ({ ...prev, onFirstMessage: e.target.checked }))
                  }
                  className="rounded-[4px] border-[#e5e5e5] text-[#4a38f5] focus:ring-[#4a38f5]"
                />
                <span className="text-[#111111]">Первое сообщение в чат / мессенджер (Chat)</span>
              </label>
            </div>
          </div>

          {/* Переключатель активности */}
          <div className="flex items-center justify-between rounded-[8px] border border-[#e5e5e5] bg-white p-3">
            <div>
              <div className="text-xs font-semibold text-[#111111]">Активность счётчика</div>
              <div className="text-[11px] text-[#666666]">
                Включите передачу данных, чтобы серверные конверсии отправлялись в фоновом режиме
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSheetIsActive(!sheetIsActive)}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                sheetIsActive ? "bg-[#4a38f5]" : "bg-[#e5e5e5]"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                  sheetIsActive ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          {/* Кнопки действий */}
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setIsSheetOpen(false)}
              className="rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-2 text-xs font-medium text-[#666666] hover:bg-[#fafafa] hover:text-[#111111] transition-colors cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={handleSaveSheet}
              disabled={createMutation.isPending || updateMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#4a38f5] px-4 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-[#3d2ee0] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {(createMutation.isPending || updateMutation.isPending) && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
              <span>{editingItem ? "Сохранить изменения" : "Подключить счётчик"}</span>
            </button>
          </div>
        </SheetContent>
      </Sheet>

      {/* Шторка выбора потока GA4 или счётчика Яндекс Метрики после OAuth */}
      <Sheet open={isOAuthSheetOpen} onClose={() => setIsOAuthSheetOpen(false)} width="w-[520px]">
        <SheetHeader onClose={() => setIsOAuthSheetOpen(false)}>
          <h3 className="text-sm font-semibold text-[#111111]">
            {oauthProvider === "google"
              ? "Выберите поток Google Analytics 4"
              : "Выберите счётчик Яндекс Метрики"}
          </h3>
        </SheetHeader>
        <SheetContent className="p-6 space-y-5">
          <p className="text-xs text-[#666666]">
            Система автоматически создаст необходимые API-ключи и цели.
          </p>

          {isLoadingOAuthResources && (
            <div className="flex items-center gap-2 py-8 text-xs text-[#666666]">
              <Loader2 className="h-4 w-4 animate-spin text-[#4a38f5]" />
              <span>Загружаем доступные счётчики из вашего аккаунта...</span>
            </div>
          )}

          {isOAuthResourcesError && (
            <div className="rounded-[8px] border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              Не удалось загрузить список ресурсов. Попробуйте повторить авторизацию.
            </div>
          )}

          {!isLoadingOAuthResources && !isOAuthResourcesError && (
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-medium text-[#111111]">
                  {oauthProvider === "google" ? "Поток данных GA4" : "Счётчик Метрики"}
                </label>
                {oauthResources.length === 0 ? (
                  <p className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3 text-xs text-[#666666]">
                    В выбранном аккаунте не найдено ни одного ресурса.
                  </p>
                ) : oauthProvider === "google" ? (
                  <div className="space-y-1.5">
                    {(oauthResources as GoogleGa4StreamOptionDTO[]).map((stream) => (
                      <label
                        key={stream.streamId}
                        className={`flex cursor-pointer items-center justify-between rounded-[8px] border p-3 text-xs transition-colors ${
                          selectedGoogleStreamId === stream.streamId
                            ? "border-[#4a38f5] bg-[#4a38f5]/5"
                            : "border-[#e5e5e5] bg-white hover:bg-[#fafafa]"
                        }`}
                      >
                        <div>
                          <div className="font-semibold text-[#111111]">
                            {stream.streamName} ({stream.propertyName})
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-[#666666]">
                            {stream.measurementId}
                            {stream.defaultUri ? ` · ${stream.defaultUri}` : ""}
                          </div>
                        </div>
                        <input
                          type="radio"
                          name="oauth_google_stream"
                          checked={selectedGoogleStreamId === stream.streamId}
                          onChange={() => {
                            setSelectedGoogleStreamId(stream.streamId);
                            setOauthSiteName(stream.streamName || stream.propertyName);
                            setOauthSiteUrl(stream.defaultUri || "");
                          }}
                          className="text-[#4a38f5]"
                        />
                      </label>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {(oauthResources as YandexCounterOptionDTO[]).map((counter) => (
                      <label
                        key={counter.counterId}
                        className={`flex cursor-pointer items-center justify-between rounded-[8px] border p-3 text-xs transition-colors ${
                          selectedYandexCounterId === counter.counterId
                            ? "border-[#4a38f5] bg-[#4a38f5]/5"
                            : "border-[#e5e5e5] bg-white hover:bg-[#fafafa]"
                        }`}
                      >
                        <div>
                          <div className="font-semibold text-[#111111]">{counter.name}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-[#666666]">
                            ID: {counter.counterId}
                            {counter.site ? ` · ${counter.site}` : ""}
                          </div>
                        </div>
                        <input
                          type="radio"
                          name="oauth_yandex_counter"
                          checked={selectedYandexCounterId === counter.counterId}
                          onChange={() => {
                            setSelectedYandexCounterId(counter.counterId);
                            setOauthSiteName(counter.name);
                            setOauthSiteUrl(
                              counter.site
                                ? counter.site.startsWith("http")
                                  ? counter.site
                                  : `https://${counter.site}`
                                : "",
                            );
                          }}
                          className="text-[#4a38f5]"
                        />
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#111111]">Название проекта / сайта</label>
                <input
                  type="text"
                  value={oauthSiteName}
                  onChange={(e) => setOauthSiteName(e.target.value)}
                  className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-hidden"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#111111]">URL сайта</label>
                <input
                  type="text"
                  value={oauthSiteUrl}
                  onChange={(e) => setOauthSiteUrl(e.target.value)}
                  placeholder="https://vertexsiam.com"
                  className="h-8 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 text-xs text-[#111111] focus:border-[#4a38f5] focus:outline-hidden"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-3 text-xs text-[#111111]">
                <input
                  type="checkbox"
                  checked={oauthAutoSetupGoals}
                  onChange={(e) => setOauthAutoSetupGoals(e.target.checked)}
                  className="rounded-[4px] border-[#e5e5e5] text-[#4a38f5]"
                />
                <span>
                  {oauthProvider === "google"
                    ? "Автоматически отметить ключевые события (generate_lead, purchase, Chat, Telegram, WhatsApp, VK, MAX)"
                    : "Автоматически создать JS-цели (lead, purchase, chat, telegram, whatsapp, vk, max)"}
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsOAuthSheetOpen(false)}
                  className="rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 py-2 text-xs font-medium text-[#666666] hover:bg-[#fafafa]"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={connectOAuthMutation.isPending || oauthResources.length === 0}
                  onClick={() => void handleConfirmOAuthConnect()}
                  className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#4a38f5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3d2ee0] disabled:opacity-50"
                >
                  {connectOAuthMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Подключить и настроить</span>
                </button>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
