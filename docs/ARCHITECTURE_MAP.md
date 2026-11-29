# GETVOXLY — Карта архитектуры и зависимостей (Code-Verified)

> Актуализировано по коду: **2026-11-29**. Все пути, очереди, таблицы, эндпоинты и env-переменные сверены с исходниками, `.vibecodetm-memory/IMPORTED_BY.md` и `backend/src/config/env.ts`.

---

## 1. Стек и runtime-топология

- **Backend:** Fastify 5 + TypeScript (ESM), Node 22 (`backend/`), порт `4000`, `NODE_OPTIONS="--max-old-space-size=768"`.
- **Frontend:** Next.js 15 (App Router, `frontend/`), Tailwind CSS 4 + shadcn/ui + TanStack Query v5, порт `3000`.
- **MAX Bridge:** Python 3.12 + FastAPI + PyMax (`apps/max-bridge/`), порт `3010`, сессии в `/data/max-sessions`.
- **WhatsApp (Evolution API):** контейнер `voxly-evolution-api:v2.3.7-lid`, внутренний порт `8080`, БД `evolution`, Redis DB `6`.
- **БД и кэш:** PostgreSQL 16 + `pgvector` 0.8.0 (`docker/postgres-pgvector.Dockerfile`, порт `5432`) и внешний Redis (`automation-redis-1:6379`, DB `1` для backend, DB `6` для Evolution API) в общей Docker-сети `automation_automation_net`.
- **Ingress:** `automation-npm-1` (Nginx Proxy Manager / OpenResty), терминирующий TLS для `getvoxly.ru` и `api.getvoxly.ru`.

---

## 2. Backend (`backend/src/`)

### 2.1. Модули (`backend/src/modules/*`, 21 модуль)

| Модуль | Маршрутные префиксы (`backend/src/app.ts`) | Назначение |
|---|---|---|
| `admin` | `/api/v1/admin` | Управление тенантами, метрики и конфиг платформы (`requirePlatformOwner`) |
| `ai` | `/api/v1/ai`, `/api/ai`, `/api/bots`, `/api/v1/bots`, `/api/ai-bots`, `/api/v1/ai-bots`, `/api/integrations/gemini`, `/api/v1/integrations/gemini` | AI-агенты, LLM-шлюз, база знаний (RAG/векторы), биллинг токенов |
| `analytics` | `/api/v1/analytics`, `/api/analytics` | Атрибуция, prechat-модалки, отправка конверсий (GA4, Meta, VK, Яндекс) |
| `auth` | `/auth`, `/api/v1/auth`, `/api/auth` | JWT/cookie-сессии, refresh, OTP (Telegram/MAX), сброс пароля |
| `channels` | `/api/v1/channels`, `/api/v1/channels/sites`, `/api/v1/webhooks/sites`, `/api/v1/widgets`, `/to`, `/api/v1/public/track/m`, `/api/v1/integrations/{telegram,telegram-bot,whatsapp,max}`, `/api/internal/{whatsapp,max}`, `/api/v1/public/{chat,widget}`, `/api/v1/bots/create` | Омниканальный транспорт (Telegram MTProto/Bot, WhatsApp, MAX, Webchat, сайты, трекинг ссылок) |
| `crm` | `/api/v1/crm`, `/api/crm`, `/api`, `/api/v1/leads`, `/api/v1/crm/stage-rules`, `/api/v1` (SSE stream) | Контакты, компании, сделки, лиды, задачи, заметки, таймлайн, inbox, раскладки таблиц |
| `dictionaries` | `/api/v1/dictionaries`, `/api/dictionaries` | Справочники (бренды, модели, категории СЦ) |
| `finance` | `/api/v1/finance`, `/api/v1/invoices`, `/api/v1/billing` | Кассы, транзакции, счета и КП (`document_type`), PDF, Контур.Эльба, Robokassa |
| `integrations` | `/api/v1/settings/integrations/bitrix24`, `/api/settings/integrations/bitrix24` | Синхронизация с Битрикс24 и поиск реквизитов по ИНН (`inn-lookup.service.ts`) |
| `marketplace` | `/api/v1/marketplace`, `/api/marketplace`, `/api` | Установка/удаление модулей тенанта, прайсинг, очистка данных модулей |
| `messaging` | — (внутренний реестр) | Единый интерфейс адаптеров исходящей отправки (`IMessagingAdapter`, `messaging-registry.ts`) |
| `notifications` | `/api/v1/settings/notifications`, `/api/settings/notifications`, `/api/v1`, `/api` | Каналы уведомлений, настройки пользователя, Web Push и in-app уведомления |
| `partner` | `/api/v1/partner`, `/api/partner` | Партнёрская иерархия тенантов, провижининг, имперсонация |
| `print-templates` | `/api/v1/print-templates` | Шаблоны печатных документов (акты приёма/выдачи, счета) |
| `profile` | `/api/v1/profile` | Профиль текущего пользователя |
| `quotas` | — (внутренний сервис) | Проверка и соблюдение квот тенанта (`quota.service.ts`) |
| `repairs` | `/api/v1/repairs`, `/api/v1/service` | Сервисный центр: заказы-наряды, работы, запчасти, фото |
| `services` | `/api/v1/services`, `/api/services` | Каталог услуг и работ |
| `stories` | `/api/v1/stories`, `/stories` | Рассылки/истории и правила триггеров по этапам |
| `tenant` | `/api/v1/tenant`, `/api/v1/workspaces`, `/api/workspaces` | Настройки тенанта, воркспейсы, команда, инвайты, провижининг |
| `warehouse` | `/api/v1/warehouse`, `/api/warehouse`, `/warehouse`, `/api/v1/purchase-requests` | Склад, номенклатура, FIFO-партии, заказы поставщикам, заявки на закупку |

### 2.2. Плагины и базовые сервисы (`backend/src/plugins/*`, `backend/src/services/*`)

- `backend/src/plugins/authenticate.ts`: глобальный `onRequest`-хук; пропускает `PUBLIC_PATHS`, извлекает JWT из `Authorization: Bearer`, cookie (`getvoxly_auth_token` / `access_token`) или `?token=`, выставляет `setRequestTenant(user.tenant_id)` и `request.installed_modules`.
- `backend/src/plugins/authorize.ts`: `requirePermission`, `requireAnyPermission`, `requireModule`, `requireAnyModule`, `requireRole`, `requirePlatformOwner` (включает `setRequestCrossTenant()`), `ModuleNotInstalledError` (403).
- `backend/src/plugins/auth-cache.ts`: Redis-кэш на 30 сек (`AUTH_CACHE_TTL_SECONDS = 30`) для пользователя и установленных модулей.
- `backend/src/plugins/errorHandler.ts`: нормализация `ZodError`, `AppError`, ошибок валидации Fastify в `{ status: "error", requestId, error: { code, message, details? } }`.
- `backend/src/services/`: `chat.service.ts` (`GatewayChatProvider`), `embeddings.service.ts` (`EMBEDDING_DIMENSIONS = 1536`), `credentials-cipher.ts` (AES-256-GCM), `email.service.ts` (SMTP), `max.service.ts` (MAX Bot API), `geo-enrichment.service.ts`, `auth-maintenance.service.ts`, `bot-messages.ts`.

---

## 3. База данных, RLS и миграции

- **Контекст тенанта (`backend/src/db/client.ts`):** `pg.Pool` (`DEFAULT_MAX_CLIENTS = 20`, `statement_timeout = 120_000`, `idle_in_transaction_session_timeout = 60_000`) + `AsyncLocalStorage` (`tenantStore`).
  - `withTenant(tenantId, handler)` запускает транзакцию и выполняет `SELECT set_config('app.tenant_id', $1, true)`.
  - `query()` / `transaction()` применяют `app.tenant_id` и `app.platform_scope` и сбрасывают их через `RESET` в `finally` перед возвратом коннекта в пул.
- **RLS-модель (`backend/src/db/schema.sql`, `0002_rls_enforce.sql`):**
  - В `schema.sql` объявлено **76** `CREATE TABLE`; RLS (`ENABLE` + `FORCE ROW LEVEL SECURITY`) включён для **42** таблиц через `current_tenant_id()` / `platform_scope()`.
  - Приложение подключается под непривилегированной ролью `app_user` (`NOSUPERUSER NOBYPASSRLS`), миграции запускаются под владельцем `getvoxly` (`MIGRATION_DATABASE_URL`).
  - Таблицы пре-авторизации (`otp_codes`, `refresh_tokens`, `auth_sessions`, `password_reset_tokens`) намеренно исключены из RLS.
- **Миграции (`backend/src/db/migrations/`):**
  - **145** файлов миграций (`0001_platform_role.sql` … `0143_invoices_document_type.sql`, включая `0021_contact_indexes_and_validation.js`).
  - На проде в таблице `pgmigrations` также 145 записей (голова `0143_invoices_document_type`).
  - В каталоге есть исторические дубли номеров: `0114_*` (2 файла) и `0128_*` (2 файла).

---

## 4. Очереди BullMQ (12 очередей) и Redis

Инфраструктура: `backend/src/infrastructure/redis.ts` (`REDIS_URL`; в `production` `requireDurableQueue` бросает `DURABLE_QUEUE_UNAVAILABLE` при отсутствии Redis), `queue-metrics.ts` (`registerBullQueue`), `queue.ts` (`QueueManager`, `concurrency: 5`, `attempts: 5`, `exponential` 1000ms), `worker.ts` (`initBackgroundWorker` / `shutdownWorker` из `server.ts`).

### 4.1. Очереди `QueueManager` (префикс `qm-`, `backend/src/infrastructure/queue.ts`)

| Очередь | Воркер (`backend/src/worker.ts`) | Продюсеры |
|---|---|---|
| `qm-ai-usage` | `chargeAiUsage` (`worker.ts:18`) | Прямых вызовов `enqueue` в `backend/src/` не найдено |
| `qm-timeline-sync` | `runChannelHistorySync` (`worker.ts:23`) | `backend/src/modules/channels/channel-history-sync.service.ts:248` |
| `qm-broadcasts` | заглушка (`worker.ts:42`) | Только тест `backend/src/tests/queue-worker.test.ts:15` |
| `qm-task-reminders` | `TaskRemindersService.checkAndDispatchReminders` (`worker.ts:48`) | Фактический запуск идёт по `setInterval` (`task-reminders.service.ts:285-301`) |
| `qm-notifications` | `notifyTaskAssignment` (`worker.ts:53`) | `backend/src/modules/crm/tasks/tasks.routes.ts:119` |
| `qm-invoice_reminders` | `processInvoiceReminder` (`worker.ts:61`) | `backend/src/modules/finance/invoice-reminders.service.ts:69` (`setInterval` на `:96`) |
| `qm-knowledge-indexing` | `KnowledgeBaseService.indexDocument` (`worker.ts:69`) | `backend/src/modules/ai/ai.routes.ts:955, 978` |

### 4.2. Standalone-очереди

| Очередь | Файл (`new Queue` / `new Worker`) | Продюсеры |
|---|---|---|
| `conversion-events` | `backend/src/modules/analytics/conversion-dispatcher.service.ts:212, 226` | `analytics-integrations.service.ts`, `attribution-engine.service.ts`, `deals.service.ts`, `sites.service.ts`, `app.ts:858` |
| `notifications-queue` | `backend/src/modules/notifications/notification.queue.ts:90, 105` | `deals.service.ts`, `crm-pipeline.service.ts`, `tasks.routes.ts`, `sites.service.ts`, `push-notification.routes.ts` |
| `tenant-provisioning` | `backend/src/modules/tenant/tenant-provisioning.queue.ts:51, 66` | `backend/src/modules/partner/partner.service.ts:198` |
| `lead-notifications` | `backend/src/modules/crm/leads/lead-notification.queue.ts:192, 213` | `deals.service.ts`, `crm-pipeline.service.ts`, `leads.routes.ts`, `sites.service.ts` |
| `kb` | `backend/src/modules/ai/knowledge-base.queue.ts:75, 96` | `ai.routes.ts:382, 445, 1121`, `bot-alias.routes.ts:130, 155, 197` |

---

## 5. Frontend (`frontend/src/*`) и `apps/max-bridge`

- **Маршруты App Router (`frontend/src/app/**/page.tsx`):** **46** страниц:
  - Корень/публичные: `/`, `/onboarding`, `/superadmin`, `/widget`.
  - `(admin)`: `/tenants`.
  - `(auth)`: `/login`, `/register`, `/reset-password`, `/accept-invite`, `/invite/[token]`.
  - `(dashboard)`: `/dashboard`, `/inbox`, `/crm/{deals,deals/[id],contacts,companies,tasks}`, `/repairs`, `/repairs/[id]`, `/repairs/[id]/print/{intake,completion}`, `/services`, `/warehouse`, `/finance`, `/analytics`, `/channels/sites`, `/integrations/[channel]`, `/marketing/{funnels,stories}`, `/marketplace`, `/menu`, `/modules/ai-bots`, `/modules/ai-bots/[id]`, `/partner`, `/settings`, `/settings/{billing,caller-id,notifications,profile,referral,team}`, `/admin/{billing,integrations,logs,metrics,tenants}`.
- **API-клиент и схемы:** **50** файлов в `frontend/src/lib/api/` + **13** Zod-схем в `frontend/src/schemas/`.
- **Ключевые провайдеры, компоненты и хуки:**
  - `AuthProvider` (`frontend/src/lib/auth/use-auth.tsx`): глобальный контекст сессии, ролей, прав, установленных модулей (`useTenantModules`), имперсонации и потоков входа (OTP, код, пароль, сброс).
  - `QueryProvider` (`frontend/src/lib/api/QueryProvider.tsx`): SSR-безопасный `QueryClient` (`staleTime: 30_000`, `gcTime: 300_000`, `refetchOnWindowFocus: false`, без ретраев на 4xx `ApiClientError`).
  - `apiClient` (`frontend/src/lib/api/apiClient.ts`): `fetch`-обёртка с `Bearer`, авто-refresh на `401`, нормализацией `ApiClientError`.
  - `use-deals.ts` (`frontend/src/lib/api/use-deals.ts`): TanStack Query хуки для сделок, канбана, таймлайна, позиций и экспорта.
  - `Sheet` (`frontend/src/components/ui/sheet.tsx`): боковая шторка (`100dvh` на mobile, ресайз на desktop, `useOverlay`).
  - `RecordTable` (`frontend/src/components/crm/shared/RecordTable.tsx`): CSS Grid таблица (строка `32px`, sticky-колонки, сохранение раскладки).
  - `Skeleton` (`frontend/src/components/shared/Skeleton.tsx`): `Skeleton` и `SkeletonTable`.
  - `CreateItemModal` (`frontend/src/components/warehouse/CreateItemModal.tsx`): создание номенклатуры склада с привязкой справочников СЦ и автозаявкой на закупку.
  - `ChatWidget` (`frontend/src/components/widgets/ChatWidget.tsx`): встраиваемый виджет веб-чата с эффектом печати и RU/EN локализацией.
  - `useRecordParam` (`frontend/src/lib/utils/use-record-param.ts`): синхронизация `?record=<id>` с `router.push` / `router.replace`.
  - `useScrollLock` (`frontend/src/lib/utils/use-scroll-lock.ts`): LIFO-стек оверлеев (`useOverlay`, `useScrollLock`, `Escape` только для верхнего слоя).
- **`apps/max-bridge` (`apps/max-bridge/src/main.py`):** Python 3.12 + FastAPI + `PyMax` (`WebClient` + `AutoRefreshQrAuthFlow`), порт `3010`, **14** эндпоинтов (`/health` + 13 защищённых `Authorization: Bearer` через `VOXLY_TOKEN_MAX_BRIDGE` / `VOXLY_SERVICE_TOKEN`). Лимит медиа `OUTBOUND_MEDIA_MAX_BYTES = 20 MB`, обратные вызовы в backend идут на `/api/internal/max/*` с заголовком `X-Voxly-Service: max-bridge`.

---

## 6. Интеграции: код, env и ограничения

| Интеграция | Ключевые файлы | Env-переменные (`backend/src/config/env.ts`) | Ограничения и решения |
|---|---|---|---|
| **Telegram (OTP + MTProto)** | `auth/telegram.service.ts`, `channels/telegram-{bot,mtproto,auth,transport}.service.ts`, `channels/telegram-integration.routes.ts`, `services/credentials-cipher.ts` | `TELEGRAM_AUTH_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `CREDENTIALS_ENCRYPTION_KEY`, `PUBLIC_API_URL` | Без токена бота → `503 TELEGRAM_UNAVAILABLE`; без пары `API_ID`/`API_HASH` → `503 TELEGRAM_MTPROTO_UNAVAILABLE`. `StringSession` шифруется AES-256-GCM (в prod обязателен `CREDENTIALS_ENCRYPTION_KEY`), не хранит `pts/qts`. |
| **WhatsApp (Evolution API)** | `channels/whatsapp-evolution.service.ts`, `channels/whatsapp-integration.routes.ts` | `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_WEBHOOK_SECRET` (min 16) | Вебхук проверяет `x-evolution-webhook-secret` (fail-closed `401`); недоступность API → `503 EVOLUTION_API_UNAVAILABLE`. |
| **MAX (`max-bridge` + Bot)** | `services/max.service.ts`, `channels/max-{bridge,native-auth}.service.ts`, `channels/max-integration.routes.ts`, `apps/max-bridge/src/main.py` | `MAX_BOT_TOKEN`, `MAX_BOT_USERNAME`, `MAX_WEBHOOK_SECRET`, `MAX_BRIDGE_URL`, `VOXLY_SERVICE_TOKEN`, `NODE_EXTRA_CA_CERTS` | Без `MAX_BOT_TOKEN` → `503 MAX_UNAVAILABLE`; без `max-bridge` → `503 MAX_BRIDGE_UNAVAILABLE`. В `backend/Dockerfile` обязателен `russian_trusted_root_ca_pem.crt` для TLS к `platform-api2.max.ru`. |
| **Контур.Эльба** | `finance/elba.client.ts`, `finance/finance-organizations.service.ts`, `finance/invoices.service.ts` | Ключи хранятся в БД (`elba_api_key_enc`, шифрование через `CREDENTIALS_ENCRYPTION_KEY`) | Таймаут 20с; для юрлиц (ИНН 10) КПП передаётся только при `kpp.length === 9 && inn.length !== 12`; при `withNDS = false` отправляются `ndsRate: null, sumsWithNDS: null`; поиск контрагента поддерживает async `taskId`. |
| **Robokassa** | `finance/billing/robokassa.client.ts`, `finance/billing/billing.service.ts` | `ROBOKASSA_MERCHANT_LOGIN`, `ROBOKASSA_PASSWORD_1`, `ROBOKASSA_PASSWORD_2`, `ROBOKASSA_IS_TEST`, `ROBOKASSA_HASH_ALGO`, `ROBOKASSA_TAX` | Без логина/паролей → `503 ROBOKASSA_NOT_CONFIGURED`. Подпись учитывает raw UTF-8 `Receipt` (54-ФЗ), сортировку `Shp_*`, сравнение `OutSum` с допуском `< 0.01`. |
| **LLM и Эмбеддинги** | `services/chat.service.ts` (`GatewayChatProvider`), `ai/agent-pipeline.service.ts`, `ai/gateway/smart-model-router.ts`, `ai/knowledge.service.ts`, `services/embeddings.service.ts` | `LLM_API_BASE_URL`, `LLM_API_KEY`, `LLM_EMBEDDING_MODEL`, `GEMINI_API_KEYS`, `REDIS_URL` | `EMBEDDING_DIMENSIONS = 1536` жёстко привязана к `vector(1536)` в `0015_knowledge_base.sql`. Без LLM → `503 LLM_UNAVAILABLE`; без пары `LLM_API_*` → `503 EMBEDDINGS_UNAVAILABLE`. `AgentPipelineService`: `MIN_BALANCE_KOPECKS = 100`, `FALLBACK_MODEL = "glm-4.5"`. |

---

## 7. Граф зависимостей («Меняешь А — проверь Б»)

По данным статических обратных импортов (`.vibecodetm-memory/IMPORTED_BY.md`):

1. `frontend/src/lib/utils.ts` (**185** импортов) — форматирование дат/денег/строк; затрагивает почти все страницы и таблицы.
2. `backend/src/db/client.ts` (**126** импортов) — пул Postgres, `withTenant`, `AsyncLocalStorage`, `set_config` / `RESET`. Любая правка может сломать RLS-изоляцию во всех модулях.
3. `frontend/src/lib/api/apiClient.ts` (**103** импорта) — транспорт, refresh JWT, `ApiClientError`; затрагивает все API-хуки.
4. `backend/src/plugins/errorHandler.ts` (**70** импортов) — формат ошибок `{ status: "error", requestId, error }` и классы исключений.
5. `frontend/src/lib/api/use-deals.ts` (**43** импорта) — канбан, карточка сделки, документы, аналитика, сайт-дровер.
6. `frontend/src/components/ui/sheet.tsx` (**40** импортов) — все CRM/ремонтные/админские шторки.
7. `frontend/src/components/shared/Skeleton.tsx` (**38** импортов) — состояния загрузки таблиц и страниц.
8. `frontend/src/lib/auth/use-auth.tsx` (**37** импортов) — `AuthProvider`, права, проверка установленных модулей.
9. `backend/src/infrastructure/redis.ts` (**21** импорт) — кэш авторизации, rate-limiter LLM, все 12 очередей BullMQ, presence, auth-сессии.
10. `backend/src/lib/table-query.ts` (**21** импорт) — пагинация/сортировка/фильтры списков CRM, финансов и админки.
11. `frontend/src/lib/api/use-warehouse.ts` (**21** импорт) — склад, закупки, СЦ (`PartsTable`), сделки (`DealProductsServicesTab`).
12. `frontend/src/lib/api/use-channels.ts` (**20** импортов) и `frontend/src/lib/utils/use-scroll-lock.ts` (**20** импортов) и `frontend/src/lib/api/use-contacts.ts` (**19** импортов).

---

## 8. Пайплайн деплоя, CI и зафиксированные грабли

- **CI (`.github/workflows/`):** `backend-ci.yml`, `frontend-ci.yml`, `rls-audit.yml` (`pgvector/pgvector:pg16`), `security.yml` (запрещает `@ts-ignore`, `@ts-expect-error`, `: any` в `backend/src` и `frontend/src`), `android-companion.yml`.
- **Деплой (`scripts/deploy.sh`, `scripts/remote-build.sh`):**
  1. Требует `GETVOXLY_RELEASE_APPROVED=yes` и `GETVOXLY_RESTORE_VERIFIED`.
  2. Локально запускает `npx tsc --noEmit` и `vitest` (полный прогон при доступном `127.0.0.1:5432`, иначе 8 unit-тестов без БД).
  3. На VPS (`/opt/getvoxly`) делает бэкап исходников, `pg_dump -Fc` и теги отката Docker-образов.
  4. `rsync` синхронизирует `backend/`, `frontend/`, `apps/max-bridge/`, `docker-compose.yml` (без `.env`, `node_modules`, `.next`).
  5. Сборка идёт **на сервере** через `setsid docker-compose build` (`remote-build.sh`).
  6. Миграции выполняются автоматически при старте контейнера `backend` в `backend/docker-entrypoint.sh` через `MIGRATION_DATABASE_URL` до `exec node dist/server.js`.
  7. Health-гейты: `pgmigrations`, `docker` `healthy`, `127.0.0.1:3000/login`, `127.0.0.1:4000/health`, `https://getvoxly.ru/login`, `https://api.getvoxly.ru/health`.
- **Грабли:**
  - `backend/src/release-manifest.json` статичен и не обновляется автоматически при сборке — `/health` показывает устаревшие `gitCommit` и `migrations.head` (`0062`), даже когда применены все 145 миграций.
  - В окружении с `NODE_ENV=production` команда `npm ci` пропускает `devDependencies` (включая `typescript`) — локально нужно `npm ci --include=dev`.
  - В `backend/src/db/migrations/` присутствуют дубли номеров `0114_*` и `0128_*`; на проде в `pgmigrations` есть историческая запись `0021_contact_indexes_and_validation` (в репо это `.js`).
  - `docker-compose.yml` завязан на внешнюю сеть `automation_automation_net` и внешний контейнер `automation-redis-1` — на чистой машине без них `docker compose up` не поднимется.
