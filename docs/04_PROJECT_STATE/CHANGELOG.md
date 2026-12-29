- **Connected MAX Stories via Native App TLS v11 Protocol (2026-12-29)**:
  - `backend/src/modules/messaging/adapters/max/max-protocol.ts`: добавлены профили `ANDROID` (`26.46.0` / `build 6964` / `GCM`) и `DESKTOP` (`26.46.0` / `Windows 11`), фабрика `openMaxTransport()` (raw TLS `api.oneme.ru:443` `ver=11` + обратная совместимость `web` WS `ver=10`), опциональный `ver` в `packMaxFrame`, опкоды сторис `208..220` (`STORIES_SEND = 215`, `STORIES_DELETE = 218`, `NOTIF_STORIES_UPDATE = 216` и др.), `MaxStorySettingBit` и `buildMaxStorySettingsBitmask()`.
  - `backend/src/modules/channels/max-native-auth.service.ts`: перевод QR-авторизации на `DESKTOP` TLS `ver=11` (с fallback на `web` WS) и входа по телефону на `ANDROID` TLS `ver=11`; сохранение `user_agent` в `channel_accounts.credentials`.
  - `backend/src/modules/messaging/adapters/max/MaxTsAdapter.ts`, `backend/src/modules/stories/stories.types.ts`, `backend/src/server.ts`: перевод `ActiveSession` на `MaxRpcTransport`, ACK на `NOTIF_STORIES_UPDATE`, реализованы `uploadStoryMediaWithRpc` (`PHOTO_UPLOAD type=1`, `VIDEO_UPLOAD type=3`), `publishStory` (с разовым fallback на изолированную TLS `DESKTOP` сессию для старых `web`-сессий), `deleteStory`; включена поддержка `max` в `STORY_CHANNEL_CAPABILITIES` и регистрация publisher/deleter в `server.ts`.
  - `frontend/src/components/marketing/stories/StoryEditorSheet.tsx`: включены Canvas 9:16 burn-in, нативный слой ссылки (`clickableLink`), выбор приватности (`Все` / `Только контакты`) и запрет сохранения для `max`.

- **Added Stories Engine v2 (Calendar, Batch 1–10/day, Auto-Delete & IG/VK OAuth) (2026-12-29)**:
  - `backend/src/db/migrations/0155_stories_scheduler_and_oauth_channels.sql`, `backend/src/db/schema.sql`, `backend/src/modules/admin/admin-tenants.routes.ts`: добавлен канал `vk` в `channel_accounts` и `marketplace_modules`, создана таблица `story_schedule_batches` с `ENABLE/FORCE ROW LEVEL SECURITY`, расширена `story_posts` (`batch_id`, `slot_index`, `timezone`, `external_story_id`, `external_meta`, `styling`, `ttl_seconds`, `auto_delete_after_minutes`, `delete_at`, `deleted_at`, `burned_media_url`, `error_message`, `idempotency_key`).
  - `backend/src/modules/channels/` (`outbound-registry.ts`, `whatsapp-evolution.service.ts`, `telegram-transport.service.ts`, `telegram-bot.service.ts`), `backend/src/modules/stories/` (`stories.types.ts`, `instagram-stories.service.ts`, `vk-stories.service.ts`, `stories-scheduler.service.ts`, `stories.service.ts`, `stories.routes.ts`), `backend/src/infrastructure/queue.ts`, `backend/src/worker.ts`, `backend/src/server.ts`: добавлены реальная публикация и удаление сторис для Telegram MTProto (`CanSendStory`, `MediaArea*`, `captionEntities`, `privacyRules`, `DeleteStories`), Telegram Business (`postStory`/`deleteStory`), WhatsApp Evolution (`status@broadcast`), Instagram (Meta Graph API OAuth) и VK (`stories.save`/`stories.delete` OAuth); MAX честно помечен неподдерживаемым; добавлены очередь BullMQ `stories`, минутный sweep, автоудаление по `delete_at`, пакетный планировщик 1–10 сторис/день (до 90 дней), мягкий антиспам (10/день, 10–15 мин, джиттер ±2 мин с переопределением), HMAC-state и AES-256-GCM токены.
  - `backend/src/config/env.ts`, `.env.example`, `backend/.env.example`, `docker-compose.yml`, `docker-compose.standalone.yml`: добавлены `META_APP_ID`, `META_APP_SECRET`, `META_OAUTH_REDIRECT_URI`, `VK_APP_ID`, `VK_APP_SECRET`, `VK_OAUTH_REDIRECT_URI`.
  - `frontend/src/schemas/stories.schema.ts`, `frontend/src/lib/stories/canvas-burn-in.ts`, `frontend/src/lib/api/use-stories.ts`, `frontend/src/components/marketing/stories/` (`SocialOAuthConnectCard.tsx`, `StoryCalendarView.tsx`, `StoryEditorSheet.tsx`, `StoryBatchPlanner.tsx`), `frontend/src/app/(dashboard)/marketing/stories/page.tsx`: реализованы 3 вкладки (`Календарь` День/Неделя/Месяц, `Пакетный планировщик` 1–10/день, `Журнал` на `RecordTable` + `RecordCellShell`), адаптивный редактор оформления с Canvas 9:16 burn-in и выбором времени публикации/автоудаления.
  - Тесты: обновлены `backend/src/tests/stories-service.test.ts` и `frontend/src/app/marketing-stories.test.tsx`.

- **Added Partial Company Name Lookup in Repair Intake & Shared CRM Searches (2026-12-28)**:
  - `backend/src/modules/repairs/` (`repairs.types.ts`, `repairs.routes.ts`, `repairs.service.ts`): расширен `GET /api/v1/repairs/client-lookup` (и `/lookup-client`) параметром `company_query` и массивом `companyCandidates` (реквизиты + batch-подгруженные контакты, плюс строковые `contacts.company_name` без `company_id`); текстовый поиск по `query` переведён с `LIMIT 1` на множественную выборку до 15 с `LEFT JOIN companies` и нормализацией пробелов/токенов; в `buildRepairsWhereClause` добавлен поиск нарядов по `ct.company_name`, `companies.name` и `companies.inn`.
  - `backend/src/modules/crm/companies/companies.service.ts`, `backend/src/modules/crm/contacts/contacts.service.ts`: в `CompaniesService.list` добавлена нормализация пробелов, многотокенный `ILIKE` и `legal_address`; в `ContactsService.list` добавлены нормализация пробелов и поиск по `comp.inn`.
  - `frontend/src/lib/api/use-repairs.ts`, `frontend/src/components/repairs/RepairClientSection.tsx`, `frontend/src/components/repairs/detail/ContactPickerModal.tsx`: в форме «Приёмка оборудования» реализованы выпадающие подсказки частичного поиска для полей «Название компании / контрагента *» (с автоподстановкой реквизитов и единственного контакта или чипами выбора из нескольких контактов) и «ФИО клиента *»; в `ContactPickerModal` уточнён placeholder.

- **Added Auto-Messages Fallback Fan-Out & Error Visibility (2026-12-25)**:
  - `backend/src/db/migrations/0154_auto_messages_fallback_tracking.sql`, `backend/src/db/schema.sql`: добавлены `is_fallback` и `fallback_from_delivery_id` с частичным индексом `idx_auto_msg_deliveries_fallback` в `auto_message_deliveries`.
  - `backend/src/modules/crm/deals/contact-channel-resolver.ts`: добавлен `FALLBACK_CHANNEL_PRIORITY` и метод `resolveAllAvailableChannelsForDeal()` (возвращает все доступные каналы кроме `excludeChannels`, исключает фиктивный `webchat` без реальной сессии, строго уважает `auto_messages_opt_out`, `is_personal`, `suppress_deal_creation`).
  - `backend/src/modules/crm/deals/stage-rules.service.ts`: при сбое первичной доставки (`!sender`, `sendResult.ok === false`, `catch`) добавлен одноуровневый веерный `triggerFallbackFanOut()` с переиспользованием `generated_text` (0 лишних LLM-вызовов), защитой от дублей и рекурсии (`is_fallback = true`); проброшены `username`/`phone` в `sender(...)`; в `listDeliveries` добавлены `fallbackSentChannels` и `fallbackCount`.
  - `frontend/src/lib/api/use-stage-rules.ts`, `frontend/src/app/(dashboard)/marketing/auto-messages/page.tsx`: исправлено скрытие `errorMessage` для `status === 'failed'`, добавлены бейджи `Резерв` и `→ <каналы>` / `Резерв: N` внутри `RecordCellShell`.

- **Extended Auto-Messages Deliveries Log & Contact Opt-Out (2026-12-25)**:
  - `backend/src/db/migrations/0153_contacts_auto_messages_opt_out.sql`, `backend/src/db/schema.sql`, `backend/src/modules/crm/contacts/` (`contacts.types.ts`, `contacts.service.ts`), `backend/src/modules/crm/deals/` (`contact-channel-resolver.ts`, `auto-message-context.service.ts`, `auto-messages-retention.service.ts`, `stage-rules.service.ts`, `stage-rules.routes.ts`): добавлена колонка `contacts.auto_messages_opt_out` с частичным индексом; журнал `GET /deliveries` возвращает контакт (`contactId`, `contactName`, `contactPhone`, `contactIdentifier`, `contactOptOut`) и закрытие сделки (`dealClosedAt`, `daysSinceClosed`); добавлен `PATCH /contacts/:contactId/opt-out` с отменой запланированных доставок; флаг `auto_messages_opt_out` учитывается в `ContactChannelResolver`, retention-сканере и `processDeliveryJob`.
  - `frontend/src/lib/api/use-stage-rules.ts`, `frontend/src/schemas/auto-messages.schema.ts`, `frontend/src/app/(dashboard)/marketing/auto-messages/page.tsx`: в журнал доставок добавлены колонки «Контакт» (с переходом в `/crm/contacts?record=<id>`), ссылка на сделку (`/crm/deals?record=<id>`), колонка «Закрытие сделки» (дата + дней с закрытия) и переключатель «Не писать» (`Switch`) с человекочитаемыми причинами пропуска; все ячейки обёрнуты в `RecordCellShell`.

- **Added Universal Marketing Auto-Messages Module (2026-12-24)**:
  - `backend/src/db/migrations/0152_auto_messages_engine.sql`, `backend/src/db/schema.sql`, `backend/src/modules/admin/admin-tenants.routes.ts`: расширена таблица `mailing_stage_rules` (типы `stage_change` / `retention_inactive`, AI-настройки, внешняя ссылка, глубина контекста, язык, режимы каналов, тихие часы, `deleted_at`) и добавлена таблица `auto_message_deliveries` с уникальным ключом идемпотентности и `ENABLE/FORCE ROW LEVEL SECURITY`.
  - `backend/src/infrastructure/queue.ts`, `backend/src/worker.ts`, `backend/src/modules/ai/ai-usage-queue.ts`, `backend/src/modules/crm/deals/deals.service.ts`: добавлена очередь BullMQ `auto-messages` с поддержкой `delayMs`, разрешён `agentId?: string | null` в `chargeAiUsage`, в `bulkMove` добавлена простановка `closed_at` и вызов `notifyDealStageChanged`.
  - `backend/src/modules/crm/deals/` (`contact-channel-resolver.ts`, `auto-message-context.service.ts`, `auto-message-generator.service.ts`, `auto-messages-retention.service.ts`, `stage-rules.service.ts`, `stage-rules.routes.ts`), `backend/src/server.ts`: реализован общий резолвер каналов (MAX/TG/TG-Bot/WA с проверками `writeFirstRestricted`, `is_personal`, `suppress_deal_creation`), универсальный 3-уровневый сборщик CRM-контекста (с очисткой технического веб-трекинга и плейсхолдеров имён), AI-генератор (`GatewayChatProvider` + автоопределение языка + обязательная ссылка + `MessageRefinerService` + `chargeAiUsage` + fallback на шаблон), retention-планировщик и REST API (`/deliveries`, `/preview`, `PATCH /:id`, `PATCH /:id/toggle`).
  - `frontend/src/lib/navigation/nav-items.ts`, `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/schemas/auto-messages.schema.ts`, `frontend/src/lib/api/use-stage-rules.ts`, `frontend/src/components/marketing/AutoMessageRuleSheet.tsx`, `frontend/src/app/(dashboard)/marketing/auto-messages/page.tsx`, `frontend/src/app/(dashboard)/marketing/funnels/page.tsx`: раздел «Маркетинг → Авто сообщение» на `RecordTable` + `Sheet` с `?record=<id>`, вкладками «Правила» и «Журнал отправок», пресетами AI, выбором каналов и Dry-Run предпросмотром на реальной сделке; с `/marketing/funnels` настроен редирект.

- **Added Commercial Proposals (KP) & Invoices on Deal Products/Services Tab (2026-11-27)**:
  - `backend/src/db/migrations/0143_invoices_document_type.sql`, `backend/src/modules/finance/` (`finance.types.ts`, `invoices.service.ts`, `invoices.routes.ts`, `invoice-html.service.ts`, `invoice-pdf.service.ts`, `invoice-reminders.service.ts`), `backend/src/services/email.service.ts`: добавлен `document_type` (`'invoice' | 'proposal'`), нумерация КП с префиксом `КП`, отдельные шаблоны печати HTML и PDF для Коммерческого предложения (без банковского платёжного поручения и QR-оплаты, со сроком действия и примечаниями), фильтрация `GET /api/v1/invoices` по `deal_id` и `document_type` (раздел `/finance` по умолчанию показывает только счета, напоминания об оплате игнорируют КП), добавлена отправка PDF клиенту в MAX / Telegram / WhatsApp и на E-mail с PDF-вложением.
  - `frontend/src/components/crm/deals/` (`DealDocumentsSection.tsx`, `GenerateDealDocumentModal.tsx`, `DealProductsServicesTab.tsx`), `frontend/src/lib/api/use-invoices.ts`: на вкладку «Услуги/Товары» сделки добавлен блок «Документы по сделке (КП и счета)» с кнопками «Сформировать КП» и «Сформировать счёт», печатью, скачиванием PDF, отправкой клиенту (мессенджеры и E-mail), конвертацией «Счёт из КП», выгрузкой в Контур.Эльбу, отметкой оплаты, редактированием и удалением.

- **Fixed Orphaned/Duplicate Purchase Requests in CRM Deals (2026-11-27)**:
  - `backend/src/modules/crm/deals/deals.service.ts`: `deleteDealItem` и `softDelete` теперь удаляют связанные не заказанные (`status = 'pending'`, `supplier_order_id IS NULL`) заявки в `purchase_requests` вместо оставления осиротевших записей с `deal_item_id = NULL`; `updateDealItem` синхронизирует количество (с учётом остатка склада), название, SKU, ед. изм. и закупочную цену связанной `pending`-заявки и возвращает актуальный статус заявки в DTO.
  - `backend/src/modules/warehouse/warehouse.service.ts`: `createPurchaseRequest` дедуплицирует повторные запросы по одному `deal_item_id` (обновляет существующую `pending`-заявку вместо создания дубля).
  - `frontend/src/components/crm/deals/DealProductsServicesTab.tsx`, `frontend/src/lib/api/use-warehouse.ts`, `frontend/src/app/(dashboard)/warehouse/page.tsx`: кнопка при дефиците «Добавить и в закупку» теперь добавляет товар в сделку и создаёт привязанную к `deal_item_id` заявку (убрано создание отвязных `deal_item_id = null` дублей); в блок «Заявки на закупку по этой сделке» добавлена кнопка удаления ожидающих заявок; ссылка «Открыть на складе» ведёт сразу на `/warehouse?section=purchases`; мутации заявок инвалидируют кэш сделок (`["deals"]`).

- **Fixed Infinite Notifications Loop (429 Storm), DealDrawer Error State & Contact Creation UX (2026-11-27)**:
  - `frontend/src/lib/notifications/use-inapp-notifications.ts`, `DealDrawer.tsx`, `crm/deals/[id]/page.tsx`: стабилизированы колбэки `markEntityRead` / `markOneRead` / `markAllRead` (зависимость от `mutation.mutate` вместо нестабильного объекта `mutation`), инвалидация `notifications` переведена с `onSettled` на `onSuccess`, добавлена `useRef`-дедупликация в `DealDrawer` и `crm/deals/[id]/page.tsx` — полностью устранён шторм ~6 000–12 000 req/min, вызывавший `HTTP 429 Rate limit exceeded`.
  - `frontend/src/components/crm/deals/DealDrawer.tsx`: ошибка загрузки сделки (например `429`/сеть) больше не маскируется под «Сделка не найдена» — добавлен заголовок «Не удалось загрузить сделку» и кнопка «Повторить».
  - `frontend/src/components/crm/deals/DrawerCreateContact.tsx`: убрана слепая запись `socials: max/whatsapp` и `channel: "max"` из номера телефона до ресёрча, заменены вводящие в заблуждение серые плейсхолдеры номера, добавлен debounce 350 мс на поиск дублей контактов.
  - `frontend/src/components/crm/deals/DrawerCreateDeal.tsx`: убран дублирующийся вывод имени владельца рядом с `UserAvatar`.

- **Fixed Local Datetime Double-Shift Across Finance, Warehouse & Repairs Forms (2026-11-26)**:
  - `frontend/src/lib/utils.ts`: расширен `toLocalDateTimeInput` для `Date | string` и добавлен `localDateInputToIso` (сохраняет точное текущее время при выборе сегодняшней даты в `input[type="date"]` и локальный полдень для других дат).
  - `CreateTransactionModal.tsx`, `EditTransactionModal.tsx`, `InvoiceCreateModal.tsx`, `InvoicePaymentModal.tsx`, `TransactionsTable.tsx`, `WarehouseIntakeDialog.tsx`, `IntakeModal.tsx`, `GenerateInvoiceModal.tsx`: убраны все `new Date().toISOString().slice(0, 16|10)`, вызывавшие двойной сдвиг времени на `-3 часа` (UTC вместо локальной таймзоны в `datetime-local`) и ночной сдвиг даты / `03:00` при `type="date"`.

- **Added Paid & Due Summary Cards to Repairs Stats Bar (2026-11-26)**:
  - `backend/src/modules/repairs/` (`repairs.service.ts`, `repairs.routes.ts`): `GET /api/v1/repairs` теперь возвращает в `meta` агрегаты `paidAmount`, `paidCount`, `unpaidAmount`, `unpaidCount` по всей отфильтрованной выборке с учётом итоговой стоимости наряда (работы + запчасти / `final_cost`, без отказных в «К оплате»).
  - `frontend/src/lib/api/use-repairs.ts`, `frontend/src/app/(dashboard)/repairs/page.tsx`: в строку статистики `/repairs` добавлены карточки «Оплачено» и «К оплате» (сумма в ₽ + количество заказов) в единую 5-колоночную строку `md:grid-cols-5`.

- **Synced Repair Order Part Retail Prices to Warehouse Cards (2026-11-26)**:
  - `backend/src/modules/repairs/repairs.service.ts`: в `addPart` (с фоллбэком поиска товара по точному `name`, когда артикул пустой/`Б/А`) и `updatePart` (переведён в `withTenant` + `assertEditable`) добавлена синхронизация `warehouse_items.retail_price` при установке `retail_price > 0` в наряде (нулевая цена не затирает прайс склада).
  - `frontend/src/lib/api/use-repairs.ts`: `useCreatePart`, `useUpdatePart` и `useDeletePart` теперь инвалидируют `["warehouse"]`, чтобы `/warehouse` и автодополнение запчастей сразу показывали обновлённые цены и остатки.
  - `frontend/src/components/repairs/detail/PartsTable.tsx`: добавлено инлайн-редактирование розничной цены прямо в таблице запчастей наряда с сохранением в наряде и на складе.
  - `frontend/src/components/warehouse/WarehouseIntakeDialog.tsx`: при оприходовании по заказу поставщику сохраняется существующая `retailPrice` товара со склада вместо принудительной перезаписи формулой `закупка × 1.4`.

- **Added Multi-Select Bulk Service Addition in Repair Order Work Items (2026-11-26)**:
  - `backend/src/modules/repairs/` (`repairs.types.ts`, `repairs.service.ts`, `repairs.routes.ts`): добавлен транзакционный эндпоинт `POST /api/v1/repairs/:id/works/batch` (`createWorksBatchSchema`, `addWorksBatch`) для пакетного добавления до 100 услуг с дедупликацией по названию/цене и однократным пересчётом стоимости наряда и бюджета сделки.
  - `frontend/src/lib/api/use-repairs.ts`: добавлен хук `useCreateWorksBatch()`.
  - `frontend/src/components/repairs/detail/WorkItemsTable.tsx` и `ServiceCatalogDialog.tsx`: реализован мультивыбор услуг чекбоксами прямо в выпадающем каталоге «Выполненные работы» (с «Выбрать все» / «Снять все», счётчиком количества в списке, панелью редактирования выбранных услуг и пакетной кнопкой «Добавить выбранные (N)») и в модальном окне «Справочник услуг».

- **Fixed MAX Phone Auth Captcha Handling & QR Fallback UX (2026-11-26)**:
  - Диагностировано на живом WebSocket MAX (`wss://api.oneme.ru/websocket`): отправка SMS через `opcode 17 (START_AUTH)` требует `captchaToken` от VK Captcha (`opcode 224` → `https://id.vk.ru/not_robot_captcha?domain=web.max.ru...`), которая жёстко ограничена заголовком `Content-Security-Policy: frame-ancestors web.max.ru ...` и возвращает `captcha.validation-failed` («Проверка не пройдена, попробуйте ещё раз») вне домена `web.max.ru`.
  - `max-native-auth.service.ts`: добавлены `language: "ru"` в `START_AUTH`, извлечение `callOutParams.trackId` и понятная ошибка `MAX_CAPTCHA_REQUIRED` вместо «Проверка не пройдена».
  - `ConnectMaxModal.tsx`: добавлено предупреждение о капче VK в SMS-вкладке, кнопка быстрого перехода к QR-коду при `MAX_CAPTCHA_REQUIRED` и корректный перезапуск QR без сброса выбранного провайдера при переключении вкладок.

- **Fixed MAX Forwarded Multi-Photo Ingestion & `.bin` Media Serving (2026-11-26)**:
  - `mime.utils.ts`, `media.service.ts`, `app.ts`: добавлено определение MIME по magic bytes (`detectMimeFromBuffer` / `detectMimeFromFileHeader`), замена заглушки `file.bin` на реальное расширение (`.webp`, `.jpg`, `.png`, `.mp4`, `.ogg`) при сохранении и корректный `Content-Type` / `inline` на `GET /uploads/:filename` даже для уже сохранённых legacy `_file.bin` вложений (ранее блокировались браузером из-за `X-Content-Type-Options: nosniff` + `application/octet-stream`).
  - `MaxTsAdapter.ts`, `max-attachments.ts`, `messaging-registry.ts`, `max-integration.routes.ts`, `crm-pipeline.service.ts`: обход вложенных `FORWARD`-ссылок MAX и сохранение **всех** вложений сообщения (`[0..N]` вместо одного `attachments[0]`) с ключами `msgId` / `${msgId}:att:${idx}`, метаданными `is_forwarded` / `external_attachment_id` и защитой текстовой дедупликации от коллизий при разных `external_message_id`.
  - `CrmChatView.tsx`: исправлено чтение токена в `getAuthTokenForUrl()` через `readAccessToken()` (`getvoxly_auth_token` вместо несуществующего `getvoxly_access_token`) и добавлен `ChatImageAttachment` с fallback-ссылкой при ошибке загрузки.

- **Fixed MAX Phone Resolution & Third-Party Phone Protection (2026-11-26)**:
  - `channel-identity.ts` & `crm-pipeline.service.ts`: добавлены `isThirdPartyPhoneContext` / `extractSelfPhoneFromText`; входящий пайплайн для `max` и `whatsapp` больше не подставляет чужие телефоны из текста переписки (например, контакты монтажников/водителей) в `contacts.phone`, не объединяет по ним контакты в `findContact` и не запускает по ним обогащение.
  - `MaxTsAdapter.ts` & `messaging-registry.ts`: кеш `contactCache` разделён по `${channelAccountId}:${userId}`, `lookupContactInfo` возвращает раздельные `firstName`/`lastName` и дозапрашивает `CONTACT_INFO (32)` при отсутствии телефона, добавлен `lookupProfileByUserId` (с проверкой `CHAT_INFO (48)`), а `persistSessionUpdate` сохраняет собственный телефон аккаунта в `credentials`.
  - `enrichment.service.ts`, `max-identity.ts`, `max-integration.routes.ts`, `channel-history-sync.service.ts`: `CrmEnrichmentService` и синк истории MAX теперь определяют телефон и пустую фамилию клиента по `max_user_id`/`max_chat_id` через активные аккаунты тенанта даже при скрытом поиске по номеру (`46`) или пустом `contacts.phone`.

- **Fixed `/integrations/max` History Sync & Direct Link UI (2026-11-26)**:
  - `channel-history-sync.service.ts`: удалён несуществующий фильтр `deleted_at IS NULL` у таблицы `pipelines` (исправляло ошибку `column "deleted_at" does not exist` при синке истории MAX); добавлена изоляция ошибок отдельных контактов (например, контактов-поставщиков) в MAX-цикле.
  - `ChannelAccountLinksCard.tsx`, `ChannelAccountsTable.tsx`, `use-max-auth.ts`: в блоке `Прямая ссылка (Direct Link)` на странице MAX заменена ошибочная метка `MTProto` на `MAX Web` / `Переход в профиль MAX`, добавлен вывод причины при ошибке синка, переключение disabled → connected при наличии `credentials` и остановка polling при `status === "error"`.

### Improved · Двухэтапная переработка интеграции личных аккаунтов MAX и нативный клиент `web.max.ru` (2026-11-26)

- **Wave 1 (`max-bridge` & Session Resilience)**:
  - Сервис `apps/max-bridge` перенесён в единый репозиторий GETVOXLY (`Dockerfile`, `src/main.py`, `requirements.txt`), добавлена сборка в `docker-compose.yml` и шаг обновления в `scripts/deploy.sh` / `scripts/remote-build.sh`.
  - В `apps/max-bridge/src/main.py` реализован `VoxlyWebClient(WebClient)` с `relogin=False` (запрет тихого удаления `web.db` при временных сбоях; сброс только при фатальных `login.token`/`login.blocked`/`login.flood`/`user.not.found`), закрытием временного `pending-*` `WebClient` до переноса в `{bot_id}/`, стабильным `device_id`/`user_agent`, автообновлением QR и ограниченным ожиданием 2FA.
  - В `channel_accounts.credentials` сохраняется AES-256-GCM бэкап `encrypted_session`, `/api/internal/max/bots/active` отдаёт неудалённые аккаунты для восстановления на старте, добавлен двусторонний синк статусов (`POST /bots/status`) и ручная проверка сессии (`POST /accounts/:id/check`, `AUTH_MANAGED_CHANNELS`, `supportsSessionCheck` в `ChannelAccountsTable.tsx`).
- **Wave 2 (`native-ts` `MaxTsAdapter` по протоколу `web.max.ru`)**:
  - Реализован `backend/src/modules/messaging/adapters/max/max-protocol.ts`: бинарный framing `ver=10` (10B BE header), MessagePack с поддержкой `BigInt` (`ext type 1`), LZ4-блочная компрессия (`MFLIMIT=12`, `LASTLITERALS=5`) и zstd-декомпрессия.
  - Переработан `MaxTsAdapter.ts` (`MaxCommand`/`MaxOpcode`): `SessionInit (6)`, `LOGIN (19)`/`AUTH_CONFIRM (23)`, `cmd=1` ACK для `1`/`128`/`137`, дедупликация `lastInSeq`, 35s read-timeout, jittered reconnect backoff, `cmd=2` retry queue, фото/файловый upload (`80`/`87`/`136`), `getPrivateDialogs`, `downloadMedia`, `lookupProfileByPhone (46)`, управление сессиями (`96`/`97`) и безопасный резолв `userId -> XOR chatId`.
  - Добавлен `max-native-auth.service.ts` (нативный QR `288`/`289`/`291`, резервный вход по телефону/SMS/звонку `17`/`18`/`294` и 2FA `115`), маршруты `/auth/phone/*`, `/accounts/:id/sessions`, `/accounts/:id/sessions/close-others`, `/accounts/:id/provider` и UI выбора провайдера/входа по телефону и управления сессиями в `ConnectMaxModal.tsx` и `ChannelAccountsTable.tsx`.

### Improved · Сквозная серверная сортировка, cross-page выбор «Выбрать все N» и пагинация таблиц (2026-11-26)

- **Unified Server-Side Sorting & SQL Indexes**: Добавлен общий модуль `backend/src/lib/table-query.ts` (`buildSortOrderBy` со строгим whitelist колонок, `NULLS LAST` на `LOWER(NULLIF(BTRIM(...), ''))`, детерминированный tie-breaker `id DESC`) и миграция `0141_table_sorting_indexes.sql`. Серверная сортировка охватывает все фильтрованные данные в Складе (номенклатура по FIFO-себестоимости `COALESCE(fifo.fifo_cost_price, i.cost_price, 0)`, партии, заявки, заказы поставщикам, движения), CRM (контакты, компании, задачи, сделки), Ремонтах, Финансах (операции, счета), Услугах и Системных логах; при смене сортировки страница сбрасывается на `page = 1`. `RecordTable` поддерживает `serverSort` с отключением локального `.sort()`.
- **Cross-Page Multi-Selection (`excluded_ids` + active filters)**: Добавлен хук `frontend/src/lib/hooks/use-table-selection.ts` и обновлён `TableBulkBar` (поддержка счётчика `Выбрано X из N` при исключениях). Унифицирован контракт `mode: "ids" | "all"`, `excluded_ids`, `filters` (включая `tasks.service.ts` и `deals.service.ts` с фильтром по активному срезу `preset` и поиску, Склад с экспортами/массовым редактированием/заявками/удалением, Ремонты и Финансы/Счета).
- **Server Pagination**: Устранены захардкоженные лимиты (`limit: 25` в Ремонтах, `limit: 100` в Финансах, `limit: 200` в Задачах, обрезка таблиц Складом/Сделками/Услугами) — подключён `WarehousePagination` (25–250 строк) и серверные мета-счётчики (`presetCounts`, `inProgressCount`, `readyCount`).

### Improved · Плавный автоскролл при печати и замедление набора в виджете (2026-11-24)

- **Sticky Auto-Scroll During Typing**: В React-виджете (`ChatWidget.tsx`) и standalone embed-скрипте (`widget.js`, `widget-script.ts`) внедрена sticky-логика прокрутки на каждом тике посимвольной печати (`typeWriter` / `typeNextChar`). Сообщение больше не сползает под поле ввода, удерживая нижний край над полем ввода; при ручном чтении истории пользователем вверх (>100px) автоскролл не перехватывает экран до отправки нового сообщения или возврата к низу.
- **2x Slower Realistic Typing Speed**: Скорость печати замедлена в 2 раза — интервал между символами увеличен с 12 мс до 24 мс синхронно во всех компонентах (`ChatWidget.tsx`, `WidgetSettings.tsx`, `widget/page.tsx`, `widget.js`, `widget-script.ts`). Обновлены пресеты скорости в настройках: 48 мс («Плавная»), 24 мс («Норм»), 12 мс («Быстрая»).

### Changed · Единые модалки создания товаров и услуг из /warehouse во всех модулях (2026-11-27)

- **Unified Item Creation (`CreateItemModal`)**: Все точки создания нового товара — заказ поставщику (`CreateSupplierOrderModal`), карточка наряда (`PartAddModal` в `/repairs/[id]`) и карточка сделки CRM (`DealProductAddModal` в `/crm/deals/[id]`) — переведены на единую каноническую модалку `CreateItemModal` из `/warehouse` (с полными полями: Наименование, Артикул/SKU, Бренд, Категория, Подходит к моделям, Ед. изм., Мин. остаток, Себестоимость, Розничная цена) и автоматической привязкой созданного `warehouse_item_id`.
- **Unified Service Creation (`CreateOrEditServiceModal`)**: Все точки создания новой услуги — диалог справочника (`ServiceCatalogDialog`), таблица работ наряда (`WorkItemsTable`) и вкладка сделок (`DealProductsServicesTab`) — переведены на единую каноническую модалку `CreateOrEditServiceModal` из `/warehouse` (Наименование, Описание, Базовая цена, Ед. измерения, Длительность) с синхронной инвалидацией кэшей `/services` и `/repairs/catalog/services`.

### Fixed · Модалка заказа поставщику: автозаполнение по ИНН и создание товара (2026-11-27)

- **INN Lookup for New Suppliers**: В `CreateSupplierOrderModal.tsx` и `EditSupplierOrderModal.tsx` в блоке создания нового контрагента-поставщика добавлен автоматический поиск реквизитов через `GET /api/v1/crm/companies/lookup-inn` при вводе 10/12 цифр ИНН и кнопка «Заполнить по ИНН» с сохранением названия, КПП, ОГРН и юридического адреса.
- **Deduplicated Add Item Button**: В `CreateSupplierOrderModal.tsx` удалена дублирующая кнопка `+ Добавить товар` в шапке таблицы позиций, оставлена единственная кнопка `+ Добавить ещё одну позицию`.
- **Inline Warehouse Item Creation**: HTML `<datalist>` заменён на интерактивный комбобокс поиска по номенклатуре (название/артикул, остаток, закупочная цена) с формой быстрого создания нового товара в базе склада (`POST /api/v1/warehouse/items`) и мгновенной привязкой `itemId`; в `useCreateWarehouseItem` исправлена инвалидация префикса `["warehouse", "items"]`.

### Added · Частичное оприходование заказов поставщикам и Landed Cost (2026-11-24)

- **Partial Receiving & Receipt History**: Добавлена миграция `0137_supplier_order_partial_receipts_and_landed_cost.sql` (`supplier_order_items.received_quantity`, таблицы `supplier_order_receipts`, `supplier_order_receipt_items`, `supplier_order_receipt_costs` с RLS, поля себестоимости в `warehouse_batches` и флаг `is_capitalized_cost` в `transactions`). При приёмке можно указывать фактическое количество по каждой строке (`0 <= qty <= remaining`, серверная блокировка `FOR UPDATE`), заказ получает статус «Частично оприходован» (`partially_received`) с прогрессом `Принято X из Y` и кнопкой «Доприходовать», а история всех приёмок хранится в карточке заказа.
- **Landed Cost Allocation into FIFO Batches**: Добавлена чистая утилита распределения доп. расходов (`backend/src/modules/warehouse/landed-cost.utils.ts` и клиентский предпросмотр `frontend/src/lib/warehouse/landed-cost.ts`) с методами `by_value` (по умолчанию), `by_quantity` и `manual`, с точностью до копейки и отнесением остатка округления на последнюю активную строку. Итоговая цена единицы (`base_purchase_price + unit_landed_cost`) записывается в `warehouse_batches.purchase_price`, автоматически прокидываясь в FIFO-списание нарядов (`/repairs`), сделки CRM, оценку склада и COGS.
- **Finance & P&L Consistency (No Double Counting)**: Каждый доп. расход (доставка, курьер и др.) создаёт отдельную расходную операцию в `/finance` со списанием со счёта, выбранной статьёй расхода, `created_by` и флагом `is_capitalized_cost = true`. Отчёт P&L (`FinanceService.pnl`, `ProfitLossView.tsx`) исключает капитализированные расходы из операционных и выводит их справочно в `capitalizedCosts`, исключая двойной учёт с FIFO COGS.

### Fixed · Связка Склад ↔ Финансы: автокатегория «Закупка запчастей» и автор операции (2026-11-24)

- **Auto-Category for Supplier Orders**: При оплате заказа поставщику (`paySupplierOrder`, `createReceiptFromSupplierOrder`) и при оприходовании с расходом (`intakeBatch`, `intakeDocument`) расходная операция автоматически получает `category_id` и `category_name` категории «Закупка запчастей» (существующей категории тенанта либо создаваемой автоматически), а также `supplier_order_id` и `repair_order_id`.
- **Transaction Author Preservation**: Исправлена запись `created_by` при оплате заказа поставщику, переводах между счетами, дублировании и редактировании операций (`updateTransaction` возвращает `createdById`/`createdByName` и восстанавливает пустого автора).
- **Bidirectional Warehouse ↔ Finance Consistency**: Удаление расходной операции в `/finance` откатывает статус связанного заказа поставщику из `paid` в `pending_payment`; отмена/удаление оплаченного заказа мягко удаляет проводку и пересчитывает баланс кассы; добавлена двусторонняя инвалидация кэшей TanStack Query и миграция-бэкфилл `0135`.

### Added · Персистентность фильтров на страницах ремонтов и сделок (2026-11-24)

- **Shared Persisted Filters Hook**: Добавлен хук `usePersistedFilters` (`frontend/src/lib/hooks/use-persisted-filters.ts`) с изоляцией `localStorage` по `tenant:userId:page`, приоритетом явных URL-параметров, безопасной SSR-гидрацией, защитой от битых/устаревших значений и сохранением сторонних параметров URL (`?record=`, `?dealId=`).
- **Repairs (`/repairs`)**: Статус, фильтр оплаты и поиск сохраняются между переходами и перезагрузкой; запрос `useRepairs` ожидает гидрации фильтров без лишнего дефолтного рефетча; добавлена кнопка «Сбросить» и очистка поиска.
- **CRM Deals (`/crm/deals`)**: Срез («Все сделки», «В работе», «Крупные», «Успешные»), воронка, поиск и сортировка сохраняются между переходами и F5 с защитой от удалённого `pipelineId` и кнопкой «Сбросить».

### Fixed · Бессрочная пауза AI при ответе с телефона и пауза по кнопке в CRM (2026-11-24)

- **Indefinite Native Takeover Pause**: При ответе оператора с телефона (WhatsApp, Telegram, MAX) в `processNativeOutbound` и `telegram-bot-integration` выставляется бессрочная пауза (`ai_paused_until = '9999-12-31'`) с причиной `messenger_takeover` на все активные сделки контакта. AI-агент не возобновляет ответы, пока оператор явно не нажмет «Снять с паузы» в интерфейсе.
- **Explicit Button Pause in System**: В `CrmChatView.tsx` удален автоматический вызов паузы `handleInputActivity` при фокусе или наборе текста в `TelegramComposer`. Открытие чата в веб-CRM не ставит автопаузу; пауза включается исключительно по клику на кнопку «Пауза».
- **Accurate AI Status & Manual Takeover**: В `deal-messaging.service.ts` метод `getAiStatus` возвращает `status: 'paused'` и `isPaused: true` для причин `messenger_takeover` и `manual_takeover` вне зависимости от даты. Ручная пауза в CRM и отправка исходящих сообщений через CRM переводят диалог в режим ручного перехвата.
- **Migration of Active Deals**: Все 30 активных сделок MPRO, находившиеся в режиме ручного перехвата, переведены на бессрочную паузу до явного снятия оператором.

### Fixed · Каскадное удаление сообщений чата при soft-delete сделок и точный подсчёт CRM (2026-11-24)

- **Cascade Deal Messages Cleanup**: Создана миграция 0131 и триггер `trg_deals_soft_delete_messages`: при soft-delete сделки (`deleted_at = now()`) все сообщения переписок (`deal_messages`) автоматически каскадно удаляются. Удалены 1082 осиротевших сообщения удалённых сделок.
- **Accurate CRM Knowledge Stats**: `getCrmStats` считает только неудалённые сделки (`d.deleted_at IS NULL`) и реальные сообщения мессенджеров (`dm.channel != 'system'`), поддерживая изоляцию по привязанным каналам агента (`agent_id`).
- **Cascade Deletion in Services**: В `deals.service.ts`, `contacts.service.ts` и `companies.service.ts` реализовано каскадное удаление связанных сделок и их сообщений чата при удалении контакта или компании.
- **Multi-Messenger Labeling**: В `synthesizeFromCrm` добавлена поддержка и явная маркировка всех каналов мессенджеров (Telegram, WhatsApp, MAX, онлайн-чат).

### Added · Каскадный роутер NoirLight, Паспорт компании и изоляция каналов MPRO (2026-11-24)

- **NoirLight Cascading Router**: Добавлены модели `glm-4.5`, `qwen3.8-27b`, `glm-5.3`, `qwen-omni-plus`, `nemotron-super` с провайдером NoirLight и мгновенным каскадным переходом между ними и Google Gemini (`gemini-3.5-flash`, `gemini-3.5-flash-lite`).
- **Company Profile Summary (Human-in-the-Loop)**: Создана миграция 0130 (`company_profile_summary`, `company_profile_approved`). LLM синтезирует эталонный паспорт компании из базы знаний/сайта; утвержденный пользователем паспорт внедряется в системный промпт через `<approved_company_profile>` с наивысшим приоритетом над сырыми чанками RAG.
- **Simplified Bot Onboarding**: Упрощено создание нового AI-бота до 3-4 ключевых полей (Название, Сайт, Имя консультанта с синхронизацией из виджета, Модель) с возможностью раскрыть расширенную конфигурацию.
- **MPRO Multi-Messenger Regional Isolation**: Созданы изолированные агенты для WhatsApp Пхукет (`+66827612885`) и Бали (`+62881037492717`) с фильтрацией CRM-сообщений при синтезе базы знаний.

### Added · Кнопка редактирования услуг в справочнике (2026-11-23)

- **Edit Service Button & Modal**: В диалоговом окне «Справочник услуг» (`ServiceCatalogDialog.tsx`), `ServiceItem.tsx` и странице `/services` добавлена кнопка «Редактировать» с модальным окном изменения наименования, цены, единиц измерения и описания услуги.
- **Backend PUT Endpoint**: В `services.routes.ts` и `repairs.routes.ts` зарегистрирован метод `PUT /api/services/:id` и `PUT /catalog/services/:id` с валидацией входных данных и обновлением каталога.
- **Client Cache Synchronization**: Хук `useUpdateService` вызывает `PUT /api/services/:id` и автоматически инвалидирует кеши справочников для синхронного обновления карточек и нарядов.
- **Components & Routing**: Созданы компоненты `ServiceItem`, `ServiceList`, `EditServiceModal`, shadcn-совместимый `Button`, а также страница `app/(dashboard)/services/page.tsx` с роутом `/services`.

### Added · Склад и наряды на ремонт: статус резерва и закупки (2026-11-23)

- **Warehouse Items Status**: В `GET /api/v1/warehouse/items` добавлены поля `reserved`, `status` и `stockStatus` (`"reserved" | "in_stock" | "out_of_stock"`).
- **Bulk Purchase Requests**: Добавлен эндпоинт `POST /api/v1/purchase-requests` с поддержкой массива `itemIds` для создания заявок на закупку.
- **Floating Action Bar**: На странице `/warehouse` добавлена кнопка «Сформировать заявку» для выбранных позиций со статусом резерва или дефицитом.
- **Sorting in Warehouse**: Интерактивная сортировка таблицы склада по каждому из 9 заголовков с сохранением направления.
- **PartsTable Out-of-Stock**: В таблице запчастей карточки ремонта `/repairs/[id]` добавлен бейдж «Нет в наличии» и действие «Отметить для заказа» / «В закупке».

### Added · Security notifications — пароль изменён (2026-10-28)

Добавлен брендированный `sendPasswordChangedEmail`. Уведомление отправляется
асинхронно после смены пароля из профиля и после восстановления по ссылке;
ошибка SMTP логируется и не откатывает уже успешную операцию.


Legacy `POST /auth/login` больше не выдаёт токены без подтверждения: endpoint
возвращает `401 SECOND_FACTOR_REQUIRED`. Рабочий поток использует отдельные
`/auth/code/request` и `/auth/login/verify`; silent session restoration через
`/auth/me`/`/auth/refresh` не затронут.


Код авторизации теперь явно переводит `CODE_NOT_DELIVERED` и `TENANT_INACTIVE`,
показывает ошибку на форме, а таймаут `awaiting_bot` завершает polling, очищает
сессию и возвращает пользователя к повторному запросу вместо вечного ожидания.


Команды приглашений теперь возвращают `inviteUrl` только если письмо не было
доставлено. UI показывает одноразовую ссылку, позволяет выделить и скопировать
её; повторная отправка также копирует свежую ссылку в буфер. Токен не хранится в
ответе при успешной отправке письма.


Добавлен `module-data-purge-maintenance.service.ts`: после `purge_after` сервис
платформенно выбирает ожидающие журналы, выполняет tenant-scoped окончательное
удаление мягко скрытых строк, учитывает фильтр канала для общей таблицы
`channel_accounts`, помечает журнал `purged_at` и работает пакетами до 100
журналов. Планировщик подключён к graceful shutdown в `server.ts`.


Исправлены регрессии контрактных тестов после перехода на реальные Query hooks и
единый `RecordTable`: тестовые QueryClient-обёртки для Inbox, Stories и AI balance,
актуальные моки CompanyCard, проверки прямой ссылки сделки и WYSIWYG-композитора,
адаптивное меню колонок, типографика строк, фильтры задач и состав навигации.

Проверено: frontend typecheck, 45 файлов / 285 тестов и production build.


Добавлен `.github/workflows/frontend-ci.yml`: `npm ci`, frontend typecheck,
Vitest и production build выполняются на PR и push в `master`. Добавлен contract
тест, который предотвращает удаление корневых `loading.tsx`, `error.tsx` и
`global-error.tsx` recovery boundaries.


### Added · Reliability — WhatsApp lead provider result persistence (2026-10-28)

Lead notifications now send configured WhatsApp destinations through the existing
Evolution API adapter instead of log-only dispatch. Successful delivery persists
`delivered_channel`, provider message id and sanitized provider response in the
new migration `0056_lead_notification_provider_result.sql`; failed delivery keeps
the durable lease retryable and records the error.


### Added · Observability — BullMQ queue metrics (2026-10-28)

Добавлен безопасный metrics collector для зарегистрированных BullMQ queues:
waiting, active, completed, failed, delayed и возраст старшей ожидающей/активной
задачи. `/health` возвращает эти агрегаты без URL, паролей и payload jobs.
Ошибки отдельной очереди попадают в её `error`, не ломая health response целиком.

Подключены очереди knowledge base, lead notifications и conversion dispatch.
Добавлен contract test для стабильной формы metrics.


Ошибочный API envelope теперь содержит `requestId` из Fastify для сопоставления
с логами. `/health` возвращает состояние `redis.configured/connected`; в
production отсутствие соединения Redis переводит readiness в HTTP 503, потому
что бизнес-критичные очереди fail-closed.

Добавлены контрактные тесты для Redis health и request correlation. Полные
queue metrics (waiting/active/failed/delayed/oldest age) требуют подключения к
BullMQ Redis и вынесены в следующий runtime-срез.


Добавлена миграция `0055_conversion_delivery_attempts`: tenant/deal/provider
ledger с уникальным `event_key`, статусами `pending/sent/failed`, lease,
счётчиком попыток, HTTP-статусом, ошибкой, сокращённым ответом провайдера и
сохранённым payload. Conversion dispatcher теперь захватывает запись до
сетевого вызова и переводит её в `sent` только после успеха; повторный worker
не отправляет уже успешно доставленное событие.

Добавлен unit-тест детерминированности ключа события. DB-интеграционный прогон
ожидает CI PostgreSQL smoke.


Добавлен `.github/workflows/backend-ci.yml`: `npm ci`, backend typecheck,
production build, RLS classifier и полный Vitest suite выполняются на PR и push
в `master`.

`QueueManager`, lead notifications, knowledge indexing и conversion dispatch больше
не принимают новые in-memory jobs в production без Redis: вместо тихой потери
критичной задачи выбрасывается `DURABLE_QUEUE_UNAVAILABLE`. Development/test
поведение сохранено для локальных unit-тестов.


Добавлена миграция `0054_lead_notification_deliveries`: tenant-scoped ledger
с уникальностью `(tenant_id, deal_id)`, числом попыток, lease на пять минут,
статусами `pending/failed/sent`, временем успешной доставки и последней ошибкой.
Воркер теперь атомарно получает lease перед внешними провайдерами, освобождает
его с ошибкой при неудаче и переводит запись в `sent` только после подтверждённой
доставки. Старое `deals.lead_notified_at` сохранено для обратной совместимости,
но больше не является единственным механизмом координации.

Реальный DB-интеграционный прогон миграции и delivery ещё требует PostgreSQL/CI;
локально подтверждены typecheck и unit-проверки после установки зависимостей.


Расширен изолированный аудит RLS: synthetic fixtures теперь создают счета и
`invoice_items` для обоих тестовых арендаторов, а `audit-smoke.mjs` проверяет
видимость parent-scoped строк при переключении `app.tenant_id` между Alpha и
Beta. Это дополняет статический аудит проверкой фактического parent-scope,
не дублирующего `tenant_id` в `invoice_items`.

Локальный запуск smoke пока не объявлен успешным: в текущей среде отсутствуют
PostgreSQL runtime и `.audit/runtime.json`. Выполнены `tsc --noEmit`, синтаксическая
проверка `.mjs`, 4/4 теста классификатора RLS и `git diff --check`.

### Changed · CI — RLS smoke applies current durable ledgers (2026-10-28)

Audit database preparation now applies migrations `0054` and `0055` after the
bootstrap schema, so the RLS workflow tests the actual durable lead-notification
and conversion-attempt tables rather than an older schema snapshot. Fixtures and
smoke verify tenant-scoped visibility for delivery rows alongside invoices and
`invoice_items`; CI also asserts both ledger tables exist before the runtime run.


Повторная попытка запуска не изменила ограничение: Docker socket недоступен
(`permission denied`), PostgreSQL CLI/runtime и `.audit/runtime.json` отсутствуют.
Vitest не предназначен для `.mjs`-теста и закономерно сообщил `No test files found`;
правильный запуск выполнен через `node --test`, результат 4/4. Backend typecheck
и синтаксическая проверка smoke прошли.

### Tooling — команды RLS-аудита

В `backend/package.json` добавлены явные команды для воспроизводимого запуска:

```bash
npm run audit:prepare
npm run audit:seed
npm run audit:fixtures
npm run audit:rls -- "$DATABASE_URL"
npm run audit:smoke
```

Первые три команды работают только в изолированной среде с PostgreSQL и создают
локальный runtime; `audit:rls` принимает только URL этой базы. Production URL
нельзя передавать в audit-инструменты.

Для CI добавлен `.github/workflows/rls-audit.yml`: GitHub Actions поднимает
PostgreSQL 16 + pgvector, задаёт admin-параметры через переменные окружения,
создаёт отдельную audit-БД/роль и выполняет typecheck, классификатор, статический
RLS-аудит и runtime smoke. Локальный `audit-db.mjs` теперь поддерживает
`PGHOST`, `PGPORT`, `PGDATABASE`, `AUDIT_ADMIN_USER` и `AUDIT_ADMIN_PASSWORD`,
но сохраняет запрет на production URL.


### Added · Changed · Fixed — Twenty CRM Gap Audit Parity & Unified Timeline (2026-10-19 / 2026-10-20, deploy)

Реализация 4 ключевых блоков дорожной карты адаптации GetVoxly под эталонную архитектуру Twenty CRM:
- **Unified Activity Timeline:** Миграция `0035` создала junction-таблицы `note_targets` и `task_targets` со строгой RLS-изоляцией `tenant_isolation`. Реализован сервис `TimelineService` (`timeline.service.ts`), объединяющий сообщения мессенджеров, заметки, задачи и историю стадий сделок в единый хронологический поток карточки (`RecordTimelineTab.tsx`) со структурированным форматированием и фильтрами.
- **Tasks Calendar View & Deadline Reminders:** Календарное представление месяца `TasksCalendarView.tsx` со срезами задач, быстрым переключением статусов и бэкенд-сервисом напоминаний дедлайнов `task-reminders.service.ts`.
- **Structured Note Editor:** Интерактивный Markdown-редактор `StructuredNoteEditor.tsx` и `NoteFormattedBody` с кликабельными чекбоксами в режиме чтения.
- **Finance & Service Center Operations:** Приём платежей по счетам `InvoicePaymentModal.tsx` и печатный заказ-наряд `RepairWorkOrderModal.tsx` (А4, суммы прописью).
- **Contacts Deduplication & Avatars:** Диалог слияния дубликатов `ContactMergeModal.tsx` и поддержка аватаров клиентов из мессенджеров через `avatar_url` в `RecordDetailShell.tsx` и `EntityChip.tsx`.
- **Боевой деплой:** Образы `backend` и `frontend` собраны и обновлены на VPS (150.241.98.135), контейнеры healthy, внешние healthcheck эндпоинты отдают HTTP 200.

### Security · Fixed · Docs — безопасный baseline (2026-09-21, локально)

Ручное начисление AI-баланса ограничено platform_owner; tenant-owner получает 403, UI объясняет отсутствие онлайн-оплаты. Paid checkout ещё не реализован. RecordField больше не перехватывает Enter/Space дочерней кнопки или ссылки; добавлены 7 regression tests, из них 3 падали до исправления.

Audit runtime проверяет точный local target и очищает credentials; seed не создаёт повторные CRM-записи, добавлены viewer/platform и module fixtures. Deploy исключает audit artifacts, проверяет target, требует approval/restore reference, сохраняет release artifacts, пересоздаёт только выбранные сервисы и отклоняет нездоровый HTTP/container результат. Проверен mock-тестами, не запускался на VPS.

Проверки: frontend 265, backend 225, audit runtime 9, deploy mocks 5, API/SQL smoke 37 assertions; типизация основного кода и audit entry points. Детали и блокеры: `BROWSER_VERIFICATION.md`, `IMPLEMENTATION_LOG.md`. Откат локальных изменений: backup manifest `~/.claude/backups/getvoxly/20260921-130930`. Production не менялся.

### Added · Roadmap sync & production hardening (2026-10-28)

Зафиксированы исключения текущего этапа: реальный биллинг, Service Center и Finance не изменялись. Roadmap сверён с кодом: отмечены реализованные Query hooks/табличный вид CRM, ConfirmDialog, recovery boundaries, AI usage/context/log API и существующий CI.

Добавлены практические улучшения вне исключённых блоков:
- backend structured `onResponse` logging с request id, status, duration и tenant/user context без credentials/body;
- root `not-found.tsx` для frontend;
- security workflow с high-severity dependency audit, typecheck, запретом unsafe TypeScript patterns и `git diff --check`.

Проверено: backend typecheck/build и 26 тестов; frontend typecheck и 6 тестов; diff hygiene.


Закрыт `M1.6.8`: добавлена очередь `notifications` в backend queue manager и обработчик `task-assigned`. При создании задачи с исполнителем сервер ставит tenant-scoped job; worker получает актуальные данные задачи и сотрудника, проверяет `tenant_id`, и отправляет уведомление в Telegram при наличии привязанного чата. Ошибка доставки возвращает job в retry-механику очереди, отсутствие Telegram-конфигурации не создаёт ложное успешное уведомление. Production остаётся fail-closed без Redis через `requireDurableQueue`.

Проверено: backend typecheck, build, 26 DB-независимых тестов и `git diff --check`.

### Added · Finance — напоминания о просроченных счетах (2026-10-28)

Закрыт `M3.2.7`: добавлена durable-очередь `invoice_reminders`, почтовый шаблон и ежечасный планировщик. Воркер выбирает только счета текущего арендатора, отправляет письмо владельцу или контактному e-mail компании, после успешной доставки атомарно ставит `reminder_sent_at`; повторная отправка одного счёта не выполняется. Миграция `0057_invoice_reminders.sql` и `schema.sql` синхронизированы. Production без Redis остаётся fail-closed.


Даты в формате `YYYY-MM-DD`.

Типы изменений: `Added`, `Changed`, `Fixed`, `Security`, `Removed`, `Docs`.

---

### Added · Fixed — вкладки карточек из БД, этап 6 плана (2026-09-03)

Пункты 27–30: состав вкладок контакта, компании и сделки больше не зашит в
TypeScript-массивы. Миграции `0024` / `0025`, таблица в `schema.sql`, сид для
существующих и новых арендаторов (`ensureTenantDefaults`), GET/PATCH
`/api/v1/crm/page-layouts/:objectType/tabs`. Фронт: `useTabsRenderer` +
`resolvePageLayoutTabs` (фильтр active → module → permission; неизвестный
`tab_key` пропускается молча — защита от отката фронта). Карточки и оба экрана
сделки переведены на реестр содержимого.

**Исправлен баг в сервисе до появления тестов:** UPDATE подставлял SET-поля
начиная с `$3`, а `$3` уже был `tab_key` — PATCH перетирал ключ значением
заголовка. Нумерация SET теперь с `$4`.

Проверено: backend `page-layout-tabs.test.ts` 7/7, frontend resolve + deal-tabs
10/10, `tsc --noEmit` чист с обеих сторон.

**Деплой на прод 2026-09-03:** `sh scripts/deploy.sh all` — EXIT 0, 25 миграций,
`page_layout_tabs` засеяна (33 строки на 3 tenant), контейнеры healthy,
`portal:200` ×3, API health ok.

**Пункт 29a.** Полная страница сделки: с `md:` «Главная» слева колонкой 320px,
остальные вкладки справа. На телефоне колонка не появляется (`hidden` нет —
контент в потоке, триггер «Главная» только `md:hidden`). Дровер не тронут.

**Модуль = вставка вкладок.** Установка `service_center` вставляет на контакт
вкладку «Ремонты» (position 20, `service_center:read`). Отключение скрывает
(`is_active=false`), не удаляет. `module_data_purges` внесена в `schema.sql` —
чистая установка больше не ломает toggle.

**Finance.** Установка `finance` вставляет на компанию вкладку «Счета».
`GET /invoices` принимает `company_id` — иначе карточка показала бы чужие счета.

**Адрес открытой сделки.** Дровер сделок переведён с локального состояния на
`?record=` (`useRecordParam`), как контакты и компании. На телефоне «назад»
закрывает карточку, а не уводит со страницы; ссылку на сделку можно отправить.
Кнопка закрытия панели получила `aria-label="Закрыть"`.

**Канбан сделок.** Колонки этапов больше не ломаются на второй ряд: `auto-fit`
заменён на горизонтальную ленту фиксированной ширины 280px со скроллом, как
RecordBoard у Twenty.

### Added · Changed — системные этапы, состав карточки, выравнивание (2026-09-04)

**Состав карточки канбана.** «Внешний вид карточки» теперь перечисляет все поля
сделки, а не «Бюджет» и «Описание»; «Компактно» убрано — оно меняло отступы, а не
состав. Пустые поля не рендерятся.

**Системные этапы.** Миграция `0028` (`stages.is_system`): «Новый лид»,
«Успешно реализовано» и «Закрыто и не реализовано» нельзя переименовать,
перекрасить, переместить и удалить. Порядок закреплён — вход первый, успех
предпоследний, провал последний; цвета amber / emerald / rose. Новый этап
вставляется перед закрывающими, а не после них.

**Выравнивание.** Шапки колонок канбана получили фиксированную высоту и
`shrink-0` у иконок — до этого высота зависела от длины названия этапа.

### Added · Changed — ресайз колонок и панелей, единая шкала шрифтов (2026-09-04)

**Ресайз колонок канбана** — хват на правой границе, 200–480px, хранится в
`kanbanColumnWidth` внутри раскладки сделок, поэтому переезжает между браузерами.

**Ресайз боковой панели** — карточка контакта/компании и дровер сделки тянутся за
левый край, 360–800px, значение в `localStorage`. На телефоне панель по-прежнему
во весь экран (`w-full`, ширина только с `md:`).

**Единая шкала шрифтов.** 182 произвольных размера (`text-[9px]`, `text-[10px]`,
`text-[11px]`, `text-[13px]`) заменены на `text-xs` / `text-sm` — ту же шкалу,
которой набран сайдбар. Именно произвольные значения давали «скачущий» текст.
Проверка: `grep "text-\[[0-9]*px\]"` по `frontend/src` возвращает пусто.

**Найден корень разнобоя.** Замена произвольных размеров сама проблему не
закрыла: `body` не задавал размер, и весь неразмеченный текст наследовал
браузерные 16px — включая ячейки `RecordTable` на страницах контактов, компаний,
сделок и задач. Рядом с `text-xs` заголовком колонок это выглядело как «крупный
шрифт и косая вёрстка». Теперь база — `text-sm` на `body`, плюс явный `text-sm`
на контейнерах строк таблицы.

---

### Fixed · Added — чат заработал как переписка: дубли сделок, отправка, автообновление (2026-09-01)

Три дефекта, найденные сверкой кода перед работой над мобильной вёрсткой
(`M7.8.1`–`M7.8.10`). Порядок здесь обратный обычному: сначала
работоспособность, потом оформление — оформлять чат, пока переписка
односторонняя, нечего.

**Канал плодил дубли сделок на каждое сообщение.** `processIncoming` находил или
создавал контакт, получал `contactId`, а сделку создавал **не передав
`contact_id`**: в payload были только `title`, `description`, `budget`,
`currency`, `pipeline_id`, `stage_id`, `custom_fields`. При этом
`findActiveDeal` ищет открытую сделку именно по `contact_id` — условие не
выполнялось, и каждое следующее сообщение того же клиента создавало новую
сделку. База наполнялась мусором на работающем проде. Побочные следствия того же
дефекта: секция «Сделки» на карточке контакта (`M7.6.15`) фильтрует по
`contact_id` и была пуста на всех автосозданных сделках, а `contactName` в
таблице сделок — пустым. Правка — одна строка; тест на два сообщения от одного
клиента падал на прежнем коде в трёх проверках из четырёх.

**Ответ менеджера не доходил до клиента.** `POST /crm/deals/:id/messages`
вызывал `createMessage`, который только писал строку в `deal_messages`: в
`deals.service.ts` не было ни одного обращения к транспорту (проверено поиском
по `sendReply|sendMessage|transport` — ноль совпадений), а
`TelegramTransportService.sendReply` был приватным и вызывался только из ветки
AI-ответа. Менеджер печатал в карточке, сообщение появлялось в таймлайне, клиент
в Telegram не получал ничего. Чат работал как журнал, а не как переписка.

Отправку нельзя было вызвать напрямую: транспорт живёт в `server.ts`, а не в
`buildApp`, потому что держит постоянные MTProto-сокеты по всем подключённым
аккаунтам — в тестах это означало бы сетевые соединения на каждый прогон.
Поэтому добавлен реестр исходящих (`modules/channels/outbound-registry.ts`):
транспорт регистрирует себя при старте процесса, маршрут спрашивает отправителя
по каналу. Прямой импорт дал бы обратную зависимость `channels → server`.

Порядок шагов в `DealMessagingService`: запись со статусом `pending` → отправка →
обновление статуса. Обратный порядок терял бы текст ответа при отказе сети.
Отказ доставки **не** превращается в 5xx: ответ остаётся `201` со
`deliveryStatus: "failed"` и причиной, потому что сообщение сохранено, а ошибка
5xx оставила бы фронт в неизвестности — сохранён текст или нет.

Получатель берётся из контакта сделки: для Telegram это `telegram_chat_id`, а не
`telegram_username` — username мог измениться после первого сообщения.
Аккаунт-отправитель — тот, на который клиент писал последним в этом канале: у
арендатора может быть несколько аккаунтов одного канала, и ответ обязан уйти с
нужного.

Миграция `0022` добавляет `deal_messages.delivery_status`
(`neutral|pending|sent|failed`) и `delivery_error`. Статус хранится на строке
сообщения, а не показывается тостом: тост исчезает, а неотправленное сообщение
осталось бы висеть в таймлайне как отправленное, и менеджер ждал бы ответа на то,
что до клиента не дошло. В интерфейсе такая строка получает рамку `rose-500/30`,
подпись «Не доставлено» и текст причины — в обеих реализациях чата (`ChatTab` в
дровере и `CenterPanel` на странице сделки). Текст ошибки Telegram передаётся как
есть: `USER_IS_BLOCKED` и `FLOOD_WAIT` требуют разных действий оператора.
Внутренние заметки (`source: "system"`, `direction: "neutral"`) доставлять некуда,
и они остаются в `neutral` — иначе выглядели бы как неотправленное клиенту
сообщение.

**Входящие сообщения не появлялись без перезагрузки.** `useDealTimeline` был
обычным `useQuery` без `refetchInterval`, без SSE и без вебсокета, а инвалидация
стояла только после собственной отправки: ответ клиента менеджер видел, лишь
нажав F5. Добавлен опрос раз в 5 секунд, включаемый флагом `live` только у
открытой вкладки чата — постоянный опрос по всем сделкам был бы лишней
нагрузкой, поэтому решение принимает вкладка, а не хук.
`refetchIntervalInBackground` не включён (по умолчанию `false`), поэтому в
неактивной вкладке браузера опрос останавливается сам, а возвращение к вкладке
даёт свежие данные через `refetchOnWindowFocus`.

**Тесты.** Серверных стало 189 вместо 177: 4 на автосоздание из канала
(`crm-pipeline.test.ts`) и 8 на отправку (`deal-messaging.test.ts`, транспорт
подменён отправителем-заглушкой — живой MTProto означал бы сетевые соединения и
чужие сообщения в тестах). Фронтовых 16 вместо 13: 3 на `useDealTimeline`.
Каждый набор прогонялся на прежнем коде и падал — приём, который в этом проекте
уже дважды находил реальные дефекты.

Тест `live` идёт на настоящих таймерах, в отличие от двух остальных в файле: с
подменёнными React Query обновляет кеш, но рассылку подписчикам выполняет своим
планировщиком, и `result.current` остаётся на прежних данных при уже выполненном
запросе — тест проверял бы внутренности библиотеки, а не то, что видит менеджер.

**Что осталось из этого же разбора и вынесено отдельно:** чистка уже
накопившихся дублей сделок, палитра поиска на реальных данных.

---

### Added · Fixed — фундамент мобильного режима (2026-09-01)

Этап 1 плана мобильной вёрстки (`M7.10.1`–`M7.10.10`). Раскладку страниц пока не
меняет: это основа, на которой строятся остальные этапы.

**`viewport` — первым пунктом.** До этой правки мобильный браузер отдавал
вымышленную ширину 980px и масштабировал готовую страницу: ни один медиазапрос и
ни один `md:`-класс не срабатывали как задумано, то есть адаптации не было в
принципе. Ставится первым именно поэтому — иначе всё остальное проверялось бы в
неверном масштабе. `maximumScale` и `userScalable` не заданы намеренно: запрет
масштабирования ломает доступность для тех, кому нужен зум, а интерфейсу ничего не
даёт.

**Брейкпоинт 768px, запрос `max-width: 767px`.** Проверено, что брейкпоинты в
проекте дефолтные: `globals.css` содержит только `@import "tailwindcss"` без блока
`@theme`, а `tailwind.config.ts` в Tailwind 4 без директивы `@config` вообще не
загружается — файл есть, но не действует. Значит `md:` = `min-width: 768px`, и при
запросе `max-width: 768px` на ровно 768px истинны оба условия: `md:`-классы
применяются, и хук говорит «мобильный». На планшете в портрете вышла бы смесь
режимов. 767px делает хук точным дополнением к `md:`.

У Twenty здесь `768px` — отклонение осознанное: у них раскладка на
styled-components со своими медиазапросами, а не на утилитах Tailwind, поэтому
пересечение на одном пикселе им ничего не ломает.

Хуки на `useSyncExternalStore` из React 19, а не на `react-responsive`, как у
Twenty: зависимости в проекте нет, а у `useSyncExternalStore` есть отдельный
серверный снимок, поэтому значение при SSR задаётся явно, а не выводится из
отсутствия `window`.

`useIsTouchDevice` — отдельный хук на `(hover: none) and (pointer: coarse)`.
Ширина окна говорит о месте под раскладку, а не о способе ввода: узкое окно на
десктопе всё ещё поддерживает hover, планшет в ландшафте — нет.

**18 независимых блокировок прокрутки сведены в одну.** Пересчитано точно: 18
компонентов, 33 обращения к `document.body.style.overflow`. Каждый снимал
блокировку безусловно, поэтому тот, кто закрывается первым, возвращал прокрутку
фону у всех, кто ещё открыт. Воспроизводится и без мобильного: карточка контакта →
«Удалить» → `ConfirmDialog` поверх; закрытие подтверждения возвращает прокрутку при
открытой карточке. На телефоне заметнее — фон уезжает под пальцем.

**Тест на эту правку нашёл второй дефект, которого в плане не было: Escape
закрывал все оверлеи разом.** Те же 18 компонентов вешали каждый свой слушатель
`keydown` на `document`, поэтому в том же сценарии нажатие над диалогом
подтверждения убирало и диалог, и карточку под ним — человек терял контекст, хотя
отменил только удаление.

Дефект той же природы, что и прокрутка: несколько независимых претендентов на одно
глобальное состояние. Поэтому решение одно — стек открытых оверлеев. Прокрутка
блокируется, пока стек не пуст; Escape достаётся только верхнему. Для оверлеев с
отправкой есть опция `disabled`: Escape посреди запроса терял бы введённые данные
при уже начатом сохранении, и событие при отказе не проваливается ниже — иначе
закрылась бы карточка под диалогом, который сам закрываться отказался.

Стек живёт в модуле, а не в React-контексте: провайдер пришлось бы поставить в
корневой layout и протащить во все 18 компонентов, часть из которых лежит в разных
ветках дерева. Состояние описывает единственный `document.body` и единственную
клавиатуру — глобально по природе, ровно как сам DOM.

**Тесты.** Фронтовых стало 47: 8 на хуки определения режима, 7 на стек оверлеев, 5
на вложенные оверлеи из настоящих компонентов. Последний файл существует потому,
что тесты хука сами по себе не доказывают перевод 18 компонентов: хук был бы
зелёным, а компонент по-прежнему трогал бы `document.body` напрямую.

Каждый набор прогонялся на прежнем поведении: подмена границы на 768px роняет 4 из
8, безусловное снятие блокировки — 5 из 7, рассылка Escape всем — 1 из 5.

Отдельно стоит отметить: первая версия теста на запрос хука была написана неверно
— проверяла запрос по карте заранее засеянных результатов, где он истинен для
всего, что подготовил тест. Обнаружено сразу, потому что проверка «спрашивает
767px, а не 768px» прошла в обе стороны.

**Разделы вне CRM, поехавшие от включения `viewport`.** Правка `viewport` не
только починила адаптацию, но и сделала видимыми места, где её не было: пока
браузер масштабировал страницу с вымышленных 980px, безусловный `grid-cols-3`
выглядел приемлемо. Исправлены `finance`, `repairs` и `settings/referral` — везде
три KPI-карточки с суммами в рублях делили 360px по ~110px на карточку. Граница
взята `sm:` (640px), а не `md:`: три карточки помещаются уже на 640px, проверено —
суммы не обрезаются.

В `repairs/[id]` колонка `w-[320px] min-w-[320px]` не давала себя сжать: на 360px
она занимала весь экран, а контент рядом получал отрицательное место и уезжал за
край. Жёсткая высота `h-[calc(100vh-4rem)]` ушла под `md:` — на телефоне две
области с собственной прокруткой поделили бы экран пополам, оставив по паре строк
в каждой. Степпер статусов (шесть шагов с подписями, около 400px минимум) получил
горизонтальную прокрутку: `flex-1` сжимал только соединители, а сами узлы и
подписи — нет.

**Проверено браузером** на 360 / 639 / 640 / 768px: границы точные, на 768px
десктопная раскладка возвращается целиком. Такая проверка до включения `viewport`
была невозможна — браузер масштабировал страницу, и замеры не отражали реальность.

Закреплено тестом `src/app/responsive-layout.test.ts` по исходникам, а не рендером:
дефект чисто статический (адаптивный префикс в классе либо есть, либо нет), а
рендер каждой страницы потребовал бы моков всех её запросов. Браузерная проверка
однократна и не переживает правку файла — тест переживает.

**Тест нашёл два места, которых план не называл:** `(admin)/tenants` с тем же
`grid-cols-3` (исправлено) и `superadmin` с `min-w-[900px]`. Во втором нарушения
нет: таблица уже лежит в `overflow-x-auto`, и фиксированная ширина там задаёт
ширину прокручиваемого содержимого — ровно то, что нужно широкой таблице. Правило
теста уточнено вместо правки кода.

**Оболочка портала на мобильном: сайдбара нет, навигация в нижнем баре и на
`/menu`.** Это то, из-за чего портал на телефоне был непригоден целиком, а не
местами: сайдбар `w-60` оставался в потоке, контент получал отступ 240px, и
страница уезжала за край экрана ровно на ширину панели — измеренные 774px против
360.

Сайдбар скрыт классом `hidden md:flex`, а не веткой по `useIsMobile`: `matchMedia`
недоступен при SSR, и структурная зависимость от хука дала бы вспышку сайдбара на
телефоне при каждой загрузке.

Перед этим навигационные списки и правило видимости вынесены из `Sidebar.tsx` (556
строк → 429) в `lib/navigation/nav-items.ts`. Порядок именно такой, а не обратный:
`/menu` показывает те же разделы, и вторая копия правил разошлась бы — скрытый в
сайдбаре раздел остался бы видимым в меню, а пользователь получил бы «нет доступа»
по ссылке из меню.

Меню — маршрут, а не выдвижная панель: системная кнопка «назад» обязана закрывать
меню, а не уводить со страницы, и маршрут даёт это бесплатно. Панель потребовала
бы перехвата истории вручную. Так же у Twenty.

Нижний бар — три кнопки: Панель, Поиск, Меню. Полный список не поместился бы,
разделов больше десятка вместе с модулями и каналами. Поиск в центре не по
симметрии: это самая доступная точка для большого пальца, и на телефоне
единственный путь к палитре — поля с ⌘K там нет. Бар прячется под открытым
оверлеем: он `fixed` с `z-30`, иначе кнопки висят поверх формы, перекрывая
последнее поле и кнопку отправки.

Первая версия бара опрашивала счётчик оверлеев в `requestAnimationFrame` — 60
перерисовок в секунду впустую. Заменено на подписку `useHasOpenOverlay()` через
`useSyncExternalStore`, с уведомлением из `acquire`/`release`.

**Проверка в браузере нашла два дефекта, которых в плане не было.**

Первый: после скрытия сайдбара переполнение осталось — 534px против 360. Причина в
шапке: поле поиска `flex-1 max-w-md` без `min-w-0` не сжимается ниже размера
содержимого («Поиск сделок, контактов, наряд-заказов…» плюс `⌘K` — около 374px), и
правая группа кнопок уезжала за край. `max-w-*` тут бесполезен: он ограничивает
сверху, а не снизу. Поле скрыто на мобильном, его роль играет кнопка в баре, слева
вместо него логотип с названием арендатора.

Второй: `CommandMenu` оказался 19-м оверлеем портала, не попавшим в общий стек.
Палитра открывалась, а прокрутка фона оставалась и бар не прятался. Escape у неё
тоже обрабатывался отдельно, то есть закрыл бы заодно карточку под палитрой. Ни
один из двух дефектов тестами не ловился — оба видны только на собранной странице.

Итоговые замеры: 360px — сайдбар `display: none`, бар `flex`, отступ слева 0,
отступ снизу 80px, переполнения нет; 767px — то же; 768px — десктоп возвращается
целиком. Кнопка «Выйти» в меню долистывается и не уходит под бар.

Фронтовых тестов 71: 13 на навигационные списки, 8 на бар. Проверка скрытия идёт
через настоящий `ConfirmDialog`, а не мок счётчика — иначе тест проверял бы сам
себя. Её первая версия сравнивала классы подстрокой и была ложно-зелёной:
`md:hidden` содержит `hidden`.

**Палитра поиска (⌘K) искала по вымышленным данным.** `searchEntities`
фильтровала три массива из `lib/crm/mock-deals.ts` и `lib/repairs/mock-repairs.ts`,
а найденная запись открывала список раздела: `ENTITY_HREF` содержал `/crm/deals`
без идентификатора, поэтому найденная сделка открывала воронку целиком и
пользователь искал её глазами заново.

Срочным это стало из-за предыдущей правки: поиск — одна из трёх кнопок мобильного
бара, то есть на телефоне главный путь навигации. Заглушка там означает, что
основной способ найти запись показывает то, чего нет.

Новый хук `lib/api/use-global-search.ts` — четыре параллельных запроса по сделкам,
контактам, компаниям и ремонтам. Сводного эндпоинта на бэкенде нет, а добавлять
его — отдельная работа с полнотекстовым индексом по нескольким таблицам; каждый
список уже умеет `?search=`, и параллельные запросы дают тот же результат без
изменения контракта API. Задержка ввода 300 мс, как на списках: без неё «иванов»
дал бы 6 × 4 = 24 обращения. Ремонты запрашиваются только при установленном
модуле — иначе эндпоинт отвечает 403 `MODULE_NOT_INSTALLED`.

**Попутно пришлось сделать пункт про `?record=`** — без него правка не достигала
цели: у карточек контакта и компании своего маршрута нет, они панель поверх списка,
и ссылка на запись выражается параметром. `lib/utils/use-record-param.ts`
синхронизирует состояние с адресом: `push` при открытии, `replace` при закрытии —
одинаковый метод копил бы историю, и «назад» снова открывало бы только что
закрытую карточку. Побочные следствия полезны и на десктопе: карточку можно
отправить ссылкой, обновление страницы возвращает её же, а на телефоне системная
кнопка «назад» закрывает карточку вместо ухода со страницы.

Три состояния вместо одного: «идёт поиск», «не удалось выполнить поиск», «ничего
не найдено». Прежде поиск шёл по массивам в памяти и был мгновенным, поэтому
существовало только последнее — с запросом к API при медленной сети палитра
утверждала бы, что записи нет, пока ответ в пути.

**Дефект в собственной первой версии, найденный при написании теста:**
`fetchSource` глотал любую ошибку. Состояние отказа в палитре оказывалось
недостижимым мёртвым кодом, а недоступный бэкенд выглядел как «ничего не найдено»
— пользователь решил бы, что записи нет, и завёл её второй раз. Теперь 403 и 404
проглатываются (нет права или модуля — «здесь искать нечего»), остальное
пробрасывается наружу.

Результаты сгруппированы по видам записей: до четырёх источников по пять записей —
двадцать строк, в которых сделка и ремонт неразличимы без заголовка.

**Мёртвый код из предыдущей итерации снят.** Удалены `lib/crm/mock-deals.ts` и
осиротевший `lib/crm/deals.types.ts` — каталог `lib/crm/` целиком. Из
`lib/repairs/mock-repairs.ts` убран `MOCK_REPAIR_TICKETS`: палитра была его
единственным потребителем, файл сократился с 375 до 62 строк. Остальные наборы там
держат формы приёмки ремонтов и уйдут вместе со своими эндпоинтами.

Фронтовых тестов 95: 12 на палитру, 9 на параметр адреса, 3 на открытие карточки
на самой странице. Проверено браузером на 360px: палитра открывается кнопкой бара,
запросы уходят на реальные эндпоинты с `?search=`, ремонты не запрашиваются без
модуля. Открытие карточки по `?record=` в браузере проверить не удалось — страница
закрыта гейтом `contacts:read`, а фиктивная cookie прав не даёт; закрыто
рендер-тестом с подменёнными правами.

**Раскладка колонок теперь следует за сотрудником между браузерами.** Backend:
миграция `0023_record_table_layouts`, tenant- и user-scoped JSONB-таблица с FORCE
RLS, GET/PUT `/api/v1/crm/table-layouts/:tableId`. Каждая DB-операция фильтрует
`tenant_id`, `user_id`, `table_id`; тесты доказывают изоляцию и между коллегами в
одном tenant, и между tenant.

`RecordTable` и `useRecordTableLayout` остаются Query-free: их unit-тесты и
локальные таблицы с произвольными id не требуют QueryProvider. Только
`SyncedRecordTable` на четырёх CRM-страницах подключает TanStack Query.

Приоритет источников строгий: серверная раскладка побеждает localStorage — иначе
устройство с устаревшим кэшем затёрло бы настройку с другого браузера. LocalStorage
остаётся fallback и миграцией старых настроек: legacy-раскладка отправляется только
после успешного GET с `data: null`; ошибка GET означает offline, а не подтверждение
пустого сервера, поэтому миграция не идёт.

**Поиск теперь включает задачи.** Backend `GET /crm/tasks` получил `search` по
заголовку и описанию; палитра делает пятый запрос и группирует результаты под
«Задачи». Переход `/crm/tasks?record=<id>` отдельно читает DTO и открывает
существующую форму правки — ссылка из палитры открывает саму задачу, а не список.

**Браузерная проверка выполнена, и она нашла дефект, невидимый для тестов.**
Встроенный Playwright был недоступен, поэтому `playwright-core` поставлен вне
проекта, а Chromium взят из системного кэша. Форма входа требует OTP из Telegram —
сессия ставится токенами `POST /auth/login` в localStorage и cookie, ровно как это
делает `session.ts`.

На 360px страницы задач и контактов **переполнялись по-настоящему**:
`document.scrollWidth > window.innerWidth`, а элементы за краем лежали вне
прокручиваемой области таблицы. Причина — ряд быстрых фильтров: четыре кнопки с
иконками требуют около 370px, а `flex` сам не переносит и не прокручивает. Рендер-
тесты этого не ловили, потому что jsdom не считает геометрию. Исправлено
горизонтальной прокруткой до `md:` с переносом от `md:` и `shrink-0` на кнопках,
закреплено тестом по исходникам.

Итоговые замеры. Задачи на 360px: первая колонка схлопывается 300 → 38px, подпись
заголовка уходит, ресайз-хватов 0, перетаскиваний 0, скролл таблицы есть, меню
колонок 326px помещается без обрезки. Все четыре страницы CRM: данные видны,
переполнения нет, сайдбар скрыт, бар 64px, `pb-80px`, последняя строка не под баром.
На 1280px сайдбар возвращается, бар скрыт. Ошибок страницы нет.

Отдельно стоит отметить свою ошибку в самой проверке: после правки ряд фильтров тоже
стал `overflow-x-auto` и оказался первым в DOM, поэтому прокручивался он, а не
таблица — схлопывание показывало «300px». Проверка исправлена на поиск контейнера с
`--rt-col-title`.

**Деплой завершён 2026-09-03**, дважды: первый раз с серверной раскладкой и поиском
задач, второй — после исправления рядов фильтров, найденного браузерной проверкой.
`sh scripts/deploy.sh all` каждый раз прогонял backend typecheck и 214 тестов,
frontend typecheck, синхронизировал оба дерева, собирал образы и пересоздавал
контейнеры. Миграция `0023_record_table_layouts` применена автоматически — на проде
23 миграции. Все три контейнера healthy; изнутри сервера `front:200 api:200`,
снаружи трижды `portal:200`, API health: `{"status":"ok","database":"up"}`.

Тот же дефект «первый прокручиваемый контейнер» нашёлся и в `tasks-table.test.tsx`:
тест упал на полном прогоне после правки фильтров и исправлен так же — поиском
контейнера с `--rt-col-title`.

---

## 2026-09-03, пункты 17, 22, 23 плана (серверное представление + стек карточек)

**Пункт 22:** вид (канбан/список) сохраняется в серверном представлении
(`record_table_layouts.layout.viewMode`) — раньше `useState("kanban")` сбрасывал
выбор при каждом заходе. План требовал хранить `view_mode` рядом с раскладкой
колонок, и она теперь реализована одним JSONB в `record_table_layouts`, а не
парой таблиц `record_views` + `record_view_fields`. Расширена Zod-схема с
`viewMode?: "kanban" | "table"`, поле необязательное — раскладки, сохранённые до
появления поля, остаются годными. Хук `useDealsViewMode` дублирует логику
раскладки: сервер важнее localStorage, но до ответа показывается кэш, иначе
канбан мигает при каждой загрузке. Сохранение — PUT всей раскладки разом, иначе
ширины колонок стирались бы. 8 тестов компонента (не `renderHook` из-за
устаревших замыканий), backend tsc чистый.

**Пункт 23 подтверждён и исправлен:** поиск **не** фильтровал канбан —
`filteredDeals` шли в список, канбан получал `kanban.data` напрямую. Пользователь
вводил запрос и не видел реакции; на телефоне это заметнее, потому что канбан
режим по умолчанию. Добавлена `filteredColumns` с тем же поиском, счётчики и
суммы колонок пересчитываются по отфильтрованному составу. 6 тестов страницы
целиком (рендер, клик, ввод запроса, проверка скрытия/показа карточек и счётчика).

**Пункт 17 подтверждён:** вложенный стек карточек уже работал — `?record=` для
контакта, `?company=` для вложенной карточки; каждая делает `push` при открытии
и `replace` при закрытии, поэтому аппаратная кнопка «назад» на телефоне закрывает
верхнюю, а не уводит со страницы. Дефект был в покрытии, а не в реализации.
Написано 4 теста: запись в историю при открытии, рендер обеих по двум параметрам,
возврат к контакту при закрытии компании, сохранение фильтра списка. Моки
контакта и компании сверены с DTO — `requisites` и `address` вложены, а не
плоские, иначе карточка падала на `company.requisites.inn`.

**Браузерная проверка подтвердила пункт 22** прямо: свежий профиль браузера
открыл таблицу (`hasColumnsMenu: true`), хотя localStorage был пуст — вид пришёл
с сервера. Первый контекст переключил на список и дождался PUT
`/table-layouts/deals` со статусом 200, тело запроса содержит `viewMode: "table"`.
После перезагрузки того же профиля вернулся список, не канбан. Полная проверка
пункта 23 сорвалась на импорте `playwright-core` (Node 26 + старая версия
библиотеки), но фильтрация канбана закреплена 3 тестами страницы. Временная база
и стек удалены.

**Деплой завершён 2026-09-03, третий за день.** Все изменения только фронтенд:
бэкенд расширен схемой Zod, но миграций не добавлял — поле живёт в существующем
JSONB. Финальные замеры: 224 фронт-теста (прибавились `use-deals-view-mode.test`,
`deals-view.test`, `card-stack.test`), 214 серверных, обе типизации, сборка
(`next build` 14.3s) и линт чистые.

Git-репозитория в рабочем каталоге нет, поэтому создать commit технически невозможно:
вместо фиктивного «зафиксировано» факт выкладки записан здесь и в roadmap.

**Страница задач переведена на общую таблицу записей.** Задачи были единственной
страницей CRM со своей `<table>` и шестью жёстко заданными `<th>`, из-за чего её
обходил **весь** мобильный режим, сделанный в предыдущей итерации: схлопывание
первой колонки при горизонтальном скролле, отключение ресайза и перетаскивания,
адаптивное меню колонок. Не работали и десктопные возможности — выбор видимых
колонок, их порядок и ширины между визитами.

Отметка выполнения ушла внутрь первой колонки, а не осталась отдельной ячейкой
слева: у `RecordTable` служебная колонка одна — чекбоксы выделения, — а
идентификатором записи считается первая колонка описания. Статус и название теперь
вместе, поэтому строка остаётся опознаваемой и при схлопывании до 38px виден хотя бы
значок выполнения.

Сортировка приоритета идёт по весу, а не по алфавиту: «Высокий» шёл бы перед
«Низким», а «Средний» между ними — случайно верно для двух значений из трёх. Пустой
срок сортируется в конец: задача без даты не «самая срочная».

Кнопки правки и удаления теперь видны на мобильном без наведения — и в таблице, и в
карточках канбана. Тот же класс дефектов, что у стрелок переноса в канбане сделок:
`opacity-0 group-hover` рассчитан на курсор, которого на телефоне нет.

**Общий предел времени тестов поднят с 5 до 20 секунд.** Ложные падения по тайм-ауту
случались уже трижды, и каждый раз лечились точечным значением в отдельном тесте:
тесты страниц рендерят страницу целиком и при параллельном прогоне файлов в пять
секунд не укладываются. Теперь предел общий, точечные значения сняты как избыточные.

Фронтовых тестов 192: 15 на страницу задач. Три падали до перевода — ровно те, что
проверяют управление колонками и сортировку.

Своя ошибка в тестовых данных стоит упоминания: пользователь описан полем `name`
вместо `fullName`, из-за чего `UserAvatar` падал на `undefined.trim()` и **вся
страница отрисовывалась пустой**. Восемь тестов сообщали «элемент не найден», а
настоящая причина была видна только в stderr.

**Браузерная проверка этого шага не выполнена: инструменты Playwright стали
недоступны посреди работы.** Мобильный режим закрыт рендер-тестами с подменой
`matchMedia`; чего они не покрывают — фактическую геометрию на 360px и переполнение
страницы.

**Вёрстка страниц на мобильном: палитра, карточка записи, тулбар, канбан.** Этап 4
плана — только классы и раскладка, поэтому выкладывается и откатывается одним
деплоем.

**Палитра поиска — случай, где отступ был дефектом, а не оформлением.** `pt-[15vh]`
вместе с `max-h-[50vh]` у списка оставляли результаты под экранной клавиатурой: она
занимает около 40% высоты, отступ ещё 15%, и на список приходилась узкая полоса.
Данные в поиске уже настоящие, а дойти до них пальцем было нельзя — при том что поиск
одна из трёх кнопок нижнего бара. Замерено после правки: список занимает 89% высоты
против прежних ~35%. Подсказки физической клавиатуры (`ESC`, `↑ ↓`, `↵`) скрыты: они
относятся к тому, чего на телефоне нет.

`RecordDetailShell` на телефоне занимает весь экран: `max-w-[500px]` там ничего не
ограничивает, а рамка слева выглядит как обрезанное окно. Кнопка закрытия — 44×44px,
и это не косметика: на мобильном она единственный способ закрыть карточку, потому что
фона за ней не видно и клик по фону недоступен.

**Тулбар сделок: в ряду остаются поиск и переключатель вида.** Контролов там восемь —
план называл шесть, не посчитав «НАСТРОИТЬ» и «НОВАЯ СДЕЛКА», — и на 360px они
переносятся в четыре строки, вытесняя доску за пределы экрана. Замерено: 2 строки
против 3 на десктопе.

Важнее самого скрытия то, что скрытое осталось доступным: воронка и сводка «N сделок:
сумма» переехали в меню «⋯». Скрыть, не перенеся, значило бы отнять возможность
сменить воронку и узнать, сколько денег в ней лежит. Режим «НАСТРОИТЬ» не переносится
— он строится на перетаскивании и inline-правке названий в узких колонках, то есть
пальцем не работает в принципе.

**Канбан: отключение перетаскивания вскрыло скрытую зависимость.** Стрелки переноса
между этапами были под `opacity-0 group-hover`, то есть появлялись только по
наведению курсора. Отключив drag на мобильном и не тронув стрелки, канбан остался бы
вообще без способа сменить этап сделки. Теперь на мобильном они видны всегда.

Фронтовых тестов 177: 7 на палитру, 9 на карточку сделки и оболочку записи, 11 на
тулбар. Проверено браузером на 360 / 767 / 768px — граница ровно на 768px во всех
четырёх правках.

Пункт про перевод страницы задач на `RecordTable` вынесен отдельно: это переработка
на 250 строк, а не правка классов, и смешивать её с откатываемым одним деплоем
этапом не стоит.

По ходу поймал несколько своих ошибок в тестах: JSX-комментарий перед `return`
сломал сборку, `getByText("Навигация")` брал заголовок секции вместо подсказки
клавиш, роль пунктов меню оказалась `menuitem`, а не `button`. Отдельно стоит
отметить замер в браузере, который искал «1 500 000» обычным пробелом:
`Intl.NumberFormat` даёт неразрывный, сводка в меню была на месте, а замер уверял в
обратном — проверять пришлось повторно.

**Таблица записей на мобильном.** Этап 3 плана — то, ради чего делались две
предыдущие итерации. `RecordTable` стал единственным местом, где `useIsMobile`
меняет поведение, а не классы, и это оправдано: меняется состав обработчиков, а не
геометрия, поэтому вспышка при гидратации не видна.

Отключаются три вещи, каждая по своей причине. Чекбоксы выделения: колонка занимает
28px из 360px, а массовые операции пальцем всё равно неудобны — флаг передаётся и в
`useRecordTableLayout`, иначе слева осталась бы пустая полоса в шаблоне грида, хуже
самих чекбоксов. Хваты ресайза: полоса 4px пальцем не берётся, зато перехватывает
начало горизонтального скролла. Перетаскивание колонок: удержание начинается тем же
жестом, что и скролл доски, и таблица либо не скроллится, либо не переставляет
колонки.

**Первая колонка схлопывается до 38px при прокрутке вправо.** Она залипающая, и её
260px на 360px экране не оставляли места остальным. Замерено в браузере: полезная
площадь под остальные колонки растёт с 66px — обрезок «Телефона» — до 288px, где
«Email» виден целиком плюс часть «Компании». Переопределяется значение CSS-переменной
ширины, а не шаблон грида: тем же путём, что и ресайз, поэтому браузер пересчитывает
раскладку сам. Подпись заголовка убирается — в 38px она не читается, а обрезанный
текст выглядит как ошибка вёрстки; индикатор сортировки остаётся.

Меню колонок на мобильном разворачивается на всю ширину: `w-56` с `absolute right-2`
прижимал его к краю экрана. Проверено — 326px помещается целиком, ни одна подпись не
обрезана.

**Скелетон таблицы приведён к форме страницы**, чего требует `AGENTS.md`:
`SkeletonTable rows={5} columns={6}` рисовал шесть полос по 50px там, где в таблицу
влезает две. Колонки после второй скрыты классом — не хуком: при SSR хук дал бы
вспышку шести колонок, то есть ровно то, от чего избавляемся.

Сортировка, меню, горизонтальный скролл и залипание работают одинаково на любом
экране: отключается ввод указателем, а не возможности.

Фронтовых тестов 150: 17 на мобильный режим таблицы, 5 на скелетон. Пять падали до
реализации. Проверено браузером на 360 / 767 / 768px — граница ровно на 768px, где
возвращаются чекбоксы, хваты, перетаскивание и полный скелетон.

Своя ошибка по ходу: прокрутку в тесте задавал через `dispatchEvent(new
Event("scroll"))`, а React такое событие не подхватывает — обработчик не вызывался
вовсе, и тест падал на верной реализации. Проверил отдельным опытом, заменил на
`fireEvent.scroll`.

**Раскладка колонок таблицы вынесена в отдельный хук.** Условие мобильного режима
таблицы, которое план требовал сделать до него: ветки для узкого экрана нужны и
раскладке, и разметке, и в одном файле их пришлось бы переносить дважды — сначала
внутрь, потом наружу при вынесении. `RecordTable.tsx` сократился с 817 до 681
строки, `use-record-table-layout.ts` — 302 строки.

Граница проведена по ответственности: в хуке состояние и вычисления, не зависящие
от разметки. Фокус ячеек, выделение строк и сортировка остались в компоненте,
потому что живут вместе с обработчиками клавиатуры и DOM.

**Вынесение нашло два дефекта, оба перенесённых из прежнего кода.**

Первый: битая запись раскладки затирала `defaultHidden`. Поля разбирались по
отдельности с подстановкой значений по умолчанию, и структура вида
`{widths: "нет", order: 42}` давала `hidden: []` — пустой список делал видимой
колонку, скрытую по умолчанию. Теперь запись годна только целиком: внутри одной
версии формата все три поля пишет наш же код, поэтому неверный тип означает
негодную запись, а не «поле по умолчанию».

Второй: первую колонку можно было скрыть. Условие `column.hideable !== false`
истинно для `undefined`, а флаг не выставлен ни на одной странице — пользователь мог
убрать «ФИО» из таблицы контактов и получить строки, в которых запись не опознать.
Комментарий к типу при этом обещал обратное. Запрет теперь по идентификатору первой
колонки из описания, а не по позиции в текущем порядке: перестановка колонок
идентификатор не меняет.

**`localStorage` отсутствовал в тестовом окружении.** jsdom 26 его не поднимает,
Node предупреждает про `--localstorage-file`. Добавлена реализация в памяти в
`src/tests/setup.ts`: файл пришлось бы чистить между тестами и он переживал бы
прогон, а состояние в памяти умирает вместе с процессом. Там же очистка между
тестами — таблица начала хранить раскладку, и тест страницы контактов упал в общем
прогоне, проходя в одиночку: сохранённая чужая раскладка скрывала колонку, которую
он искал.

Проверено в браузере на изолированной странице (страницы CRM закрыты гейтами прав,
а фиктивная cookie их не даёт): ресайз меняет ширину 260 → 350px во время
перетаскивания без участия React, пишет в хранилище на отпускании и восстанавливает
после перезагрузки; перестановка колонок работает и сохраняется; «ФИО» заблокирована
в меню с подписью «всегда» и не перетаскивается.

Фронтовых тестов 128: 19 на хук раскладки, 14 на компонент. По ходу поймал две свои
ошибки в тестах — помощник не рендерил таблицу, и значение параметра по умолчанию
подставлялось на явный `undefined`, из-за чего тест «без tableId» проверял не то,
что заявлял, — и три неверных предположения о коде: подпись кнопки сброса,
направление первой сортировки, способ проверки `disabled`.

**Новый документ `docs/01_ARCHITECTURE/01_05_UI_CONVENTIONS.md`.** Правил вёрстки в
`docs/` не было вовсе: единственные упоминания брейкпоинтов лежали в этом журнале,
то есть в записи о прошлом, а не в правилах на будущее. Зафиксированы граница
768px, разделение «структура на CSS — поведение на хуке» с объяснением про SSR, два
хука вместо одного и `useOverlay` как единственный способ работы с оверлеями.

Раздел Layout Rules в `AGENTS.md` и `.cursorrules` дополнен: он прямо противоречил
плану, требуя сайдбар `w-60` без оговорки про мобильный, где сайдбара нет вовсе.

---

### Changed · Removed — у сделки один экран деталей вместо двух (2026-09-01)

Пункты 19–21 плана мобильной вёрстки (`M7.9.1`–`M7.9.7`). Сделано до адаптации, а
не после: иначе мобильный режим пришлось бы делать в двух местах.

**Экранов деталей было два, и второй был слабее.** `DealDrawer` давал пять
вкладок и inline-правку, а `/crm/deals/[id]` — три жёсткие колонки (`w-[32%]` /
`flex-1` / `w-[22%]`), из которых две заполнены заглушками: «Эндпоинты связей …
реализуются отдельными вертикальными срезами» и «Данные связанных задач появятся
вместе со срезом связей с задачами». Ни задач, ни заметок, ни правки, а в
«Деталях» — сырые `stageId` и `pipelineId` вместо названий.

Чат при этом был написан дважды: `ChatTab` в дровере и `CenterPanel` на странице.
Насколько это дорого, стало видно на предыдущей итерации — статус доставки
сообщения пришлось добавлять в оба места буквально одинаковым кодом.

Содержимое вкладок вынесено в `components/crm/deals/deal-tabs.tsx`, откуда его
берут и панель, и страница. Оболочку выбирает вызывающий, потому что именно она и
различает два способа открытия: панель 480px справа при открытии из списка, весь
экран при переходе по ссылке. `DealDrawer` сократился с 445 строк до 86.

Порядок вкладок — Главная 10 → Чат 15 → Задачи 30 → Заметки 40 → Файлы 50 —
совпадает с позициями будущих строк `page_layout_tabs`, поэтому этап перевода
вкладок в данные их не пересчитывает.

**Страницу нельзя было просто удалить:** на неё ведут уведомления
(`NotificationDropdown`) и запасная ветка карточки канбана (`DealCard` без
`onOpen`) — ссылки стали бы битыми. Поэтому она осталась точкой входа по ссылке с
тем же адресом и тем же гейтом `deals:read`, но рендерит общее содержимое.
Названия этапов берутся из канбана по воронке самой сделки: показывать UUID
вместо «Новый лид» было главной претензией к прежней версии. Содержимое
ограничено `max-w-3xl` — оно рассчитано на панель 500px и на широком мониторе
растянулось бы во всю ширину.

**Мёртвый код снят.** `LeftPanel.tsx`, `RightPanel.tsx` и
`DealRelationsPanel.tsx` не импортировались нигде — остатки того же раннего среза,
что и сама страница. Вместе с `CenterPanel.tsx` удалён и каталог
`components/crm/deals/detail/`. `lib/crm/deals.types.ts` осиротел наполовину: его
держит `lib/crm/mock-deals.ts`, откуда палитра поиска берёт вымышленные записи —
снимется вместе с переводом палитры на реальные данные.

**Тесты.** Фронтовых стало 27: 5 на состав вкладок (`deal-tabs.test.tsx`) и 6 на
страницу (`deal-detail-page.test.tsx`). Тест состава существует ровно затем, чтобы
второй, более слабый экран не появился снова: он сверяет, что панель и страница
получают одинаковый список, и что состав не расходится с `DEAL_TAB_IDS`, который
станет ключами в `page_layout_tabs`.

Тесты страницы прогнаны на прежней реализации — падают 5 из 6. Шестая проверка
(ссылка «Назад к воронке») проходила и там, и это правильный результат: выход со
страницы был и раньше.

---

### Fixed — контакт из канала наполняется профилем, а не идентификатором (2026-09-01)

Продолжение того же разбора (`M7.8.11`–`M7.8.20`): отвечает на вопрос «как
наполняется информация при получении контакта из Telegram».

**В карточку попадал числовой id вместо имени.** Транспорт передавал
`senderName: batch.peerId`, а `processIncoming` разбирал это как ФИО через
`split(" ")`: в контакте оказывалось имя вида `123456789`, а в заголовке сделки —
«Заявка от 123456789 (Telegram)». Профиль Telegram не запрашивался вовсе —
проверено поиском по `getEntity|firstName|username|phone` по транспорту, ноль
совпадений, — поэтому реальные имя, `@username` и номер не заполнялись ничем,
хотя MTProto их отдаёт.

Добавлен запрос `getEntity(peerId)` перед записью в CRM: контакт создаётся один
раз, и заполнить имя потом будет нечем. `getEntity`, а не `GetFullUser`: полный
профиль здесь не нужен, а этот метод использует внутренний кэш GramJS и часто
обходится без сетевого вызова, когда peer уже известен по тому же сообщению.
Отказ проглатывается и не мешает сохранить переписку: закрытые настройки
приватности — обычная причина, а не сбой.

Без профиля имя становится `«Клиент»`, а не идентификатором: сам идентификатор
остаётся в `telegram_chat_id`, где ему и место. `senderName` разбирается как ФИО
только если не похож на идентификатор (`/^@?\d+$/`) — тогда это осмысленное имя
из другого канала.

**В `socials` писалась нерабочая ссылка.** Прежний код записывал `@{chatId}`,
то есть `t.me/123456789` — такой адрес не открывается, нужен username. Теперь
пишется `@username` из профиля, а без него не пишется ничего: пустая секция
честнее нерабочей ссылки.

**`chatId` подставлялся в телефон.** Числовой id Telegram попадал в колонку
`phone`, по которой ищет `findContactByPhone` — в поиске по номеру появлялись
записи с идентификатором вместо номера. Для WhatsApp `chatId` действительно
номер, и оттуда он берётся.

**Мессенджер клиента из MAX в карточке не появлялся.** Условие проверяло
`channel === "telegram"` и только его, хотя MAX разрешён в `channel_accounts`.
Перевод слага в вид соцсети теперь идёт таблицей и покрывает MAX, WhatsApp и
Instagram.

**Найдено при этом же разборе: слаги каналов расходятся.** В
`channel_accounts.channel` мессенджер называется `max`, а `contacts.channel`
знает только `rumax` (`contactChannelSchema`, то же во фронте). Приведение типа
`input.channel as "telegram" | ... | "email"` скрывало расхождение от
компилятора, а `CHECK` на колонке нет — в БД попадало значение `max`, которого
нет в перечислении фронта, и цвет метки канала не находился. Перевод стал
таблицей; каналы без своего значения (`avito`, `instagram`) остаются `phone`,
потому что канал переписки видно в самих сообщениях.

**Кэш профилей** (`modules/channels/profile-cache.ts`): сутки для найденного
профиля, 10 минут для отсутствующего. Без кэша каждое сообщение постоянного
клиента означало бы запрос к Telegram, хотя имя не меняется месяцами — лишний
вызов на путь ответа и повод упереться во `FLOOD_WAIT`. Отрицательный результат
кэшируется тоже: закрытый настройками приватности профиль не откроется в
следующую минуту. Предел 5000 записей: кэш живёт всё время работы процесса и без
предела растёт по записи на каждого написавшего клиента — утечка, заметная только
через недели. Записи отключённого аккаунта снимаются: при переподключении сессия
другая, а с ней и права на просмотр профилей.

**Ещё один дефект, найденный уже своим тестом.** У известного клиента заголовок
новой сделки собирался из профиля, а профиль мог стать недоступным — появлялась
бы «Заявка от Клиент» при заполненном ФИО в карточке. Теперь имя берётся из самой
записи контакта. Профиль при этом существующий контакт не переписывает: менеджер
мог поправить ФИО руками.

**Раскладка вынесена в отдельный модуль.** После добавления профиля
`crm-pipeline.service.ts` перевалил за 500 строк — границу канона `caveman-save`.
Разделение по ответственности, а не по объёму: в пайплайне остались поиск
контакта, сделка и запись сообщения (транзакции и БД), в `channel-identity.ts` —
чистые преобразования «что пришло из канала» → «что записать в карточку». 346 и
194 строки соответственно.

**Тесты.** Серверных стало 209: 13 на раскладку профиля и каналы
(`crm-pipeline-profile.test.ts`) и 7 на TTL и вытеснение в кэше
(`profile-cache.test.ts`, поддельное время — как у буфера входящих: это чистая
механика, без сети и БД). Все 11 первых падали на прежнем коде.

Отдельно стоит отметить: проверка на заголовок сделки известного клиента сначала
была написана неверно — `toContain` по списку заголовков находил заголовок первой
сделки и прошла бы и без правки. Обнаружено ровно тем приёмом, который канон и
требует: тест прогнали на прежнем коде, он не упал. Исправлено на проверку
заголовка конкретной новой сделки по её id.

**Почта в этом пути не заполняется никогда** — ни один канал её не приносит,
`contacts.email` остаётся `NULL` до ручного ввода. Это не дефект: «наполнение при
получении контакта» покрывает имя, username, телефон и мессенджер, но не e-mail.

---

### Changed · Fixed — модель контакта по Twenty: ФИО, телефоны, соцсети, связи (2026-08-31)

Разобраны замечания по карточке контакта на `voxly.getvoxly.ru/crm/contacts`
(`M7.6.1`–`M7.6.20`). Источник решений — `~/Desktop/twenty-src`.

**Обязательным осталось только имя.** Фамилия, телефон и компания были помечены
`*` и валидировались как обязательные — на уровне БД тоже (`NOT NULL`). У Twenty
на `Person` nullable всё, кроме идентификатора: клиент из мессенджера часто
известен одним именем, у физлица нет компании, номер бывает скрыт настройками
приватности. Миграция `0020` снимает `NOT NULL` с `last_name`, `phone`,
`company_name` и добавляет `middle_name` — отчества в их `FULL_NAME` нет, это
наша специфика.

**Телефон стал списком с проверкой номера.** Раньше в поле принималось что
угодно. Перенесена их модель composite-типа `PHONES`: основной номер лежит в
колонках `phone` / `phone_country_code` / `phone_calling_code`, дополнительные —
в `additional_phones JSONB` массивом `{number, countryCode, callingCode}`.
Раздельно не ради симметрии с Twenty, а потому что по основному номеру ищет
транспорт каналов — по индексируемой колонке, а не по JSONB. На фронте та же
библиотека, что у них, `libphonenumber-js`: селектор кода страны, форматирование
по ходу ввода, хранение в E.164. Код страны (ISO-2) и код звонка — разные
колонки, потому что один код звонка принадлежит нескольким странам (`+1` — США и
Канада), и по нему нельзя выбрать флаг.

**Поиск контакта теперь идёт по всем номерам.** `crm-pipeline` сверял только
основной, и звонок со второго номера создавал дубль контакта. Условие стало
`phone = $2 OR additional_phones @> ...` с GIN-индексом.

**Telegram и WhatsApp переехали в «Социальные сети» списком.** Двух колонок не
хватало: у клиента бывает MAX, Viber, VK. Сети лежат в `socials JSONB`
(`{kind, value}`). Колонки `telegram_username` и `whatsapp` сохранены и
синхронизируются сервисом при каждой записи: по ним ищет транспорт каналов и
запросы интеграций, и перевод их на JSONB потребовал бы менять эти пути
одновременно.

**Найдена причина пустого `/crm/companies` при заполненных компаниях в
контактах.** Название компании лежало у контакта строкой `company_name` и записи
в `companies` не создавало — контакт ссылался на организацию, которой нет.
Миграция создаёт компанию для каждого непустого названия без связи и проставляет
`company_id`; сервис делает то же при создании и правке контакта. Дедупликация по
`lower(btrim(name))`: первый вариант миграции с `DISTINCT` по паре
(name, name_key) создал две компании из «ООО ТехКорп» и «ооо техкорп» —
воспроизведено на postgres:16 и исправлено на `DISTINCT ON`. Попутно очищены
заглушки «Не указана», которые писал `crm-pipeline` при автосоздании контакта из
входящего сообщения: это отсутствие данных, а не название.

**`contacts.company_id` получил настоящий `FOREIGN KEY`.** Колонка была UUID без
`REFERENCES`, поэтому в ней мог оказаться идентификатор удалённой компании, а
карточка молча показывала пустую связь. Висячие ссылки обнулены до добавления
ключа, удаление компании теперь ставит `NULL`.

**Два ограничения `CHECK` пришлось переписать.** Проверка структуры JSONB
подзапросом с `jsonb_array_elements` не создаётся: PostgreSQL отвечает «cannot
use subquery in check constraint». Проверено на postgres:16, заменено на
`jsonb_path_exists` с предикатом, ищущим неподходящий элемент. Там же выяснилось,
что `UPDATE ... FROM LATERAL` не видит целевую таблицу — связывание контактов с
компаниями переведено на коррелированный подзапрос.

**Карточка стала работать как у них.** ФИО правится в карточке по частям
(разбор строки «Петров Иван Сергеевич» обратно на три части врёт на двойных
фамилиях); клик по компании открывает карточку компании; секция «Сделки»
создаёт сделку прямо из карточки, как их
`RecordDetailRelationSectionDropdownToMany` с `onCreate`; появились вкладки
«Задачи» у контакта и компании; секция «Контакты» у компании показывает сами
записи с переходом, а не счётчик. Для секции сделок в `GET /crm/deals` добавлены
фильтры `contact_id` / `company_id` — без них связанные сделки было нечем
запросить.

**Заметки и задачи дочинены.** `useUpdateNote` существовал, но правки в UI не
было — добавлена по месту. В форме задачи исполнитель выбирается из пользователей
тенанта (раньше жёстко подставлялся текущий), а связанная запись выбирается
вместе с типом: бэкенд принимает только пару `linked_entity_type` +
`linked_entity_id`, и выбор одного типа отклонялся валидацией. Закрывает
`M7.4.11`.

**Тест нашёл незакрытый путь того же дефекта.** Написаны интеграционные тесты
модели контакта (`src/tests/contacts-model.test.ts`, 15 проверок), и один из них
не прошёл: при недействительном или принадлежащем чужому арендатору `company_id`
связь снималась, а название оставалось у контакта строкой без записи в
`companies` — ровно то поведение, из-за которого список компаний и был пуст.
Теперь такой запрос идёт по обычному разбору названия, и у своего арендатора
создаётся своя компания.

Проверено: `tsc --noEmit` на фронте и бэкенде без ошибок, `next lint` по
изменённым файлам чист, `next build` проходит; `schema.sql` и миграция `0020`
применены на пустой postgres:16 и на слепке старой схемы с данными, повторный
прогон миграции идемпотентен, отрицательный случай (битый элемент массива
телефонов) отклоняется ограничением; вся серверная сюита — 167 тестов в 9 файлах —
зелёная.

### Fixed — правки по локальному ревью: ввод телефонов и соцсетей, блокировки миграции (2026-08-31)

Ревью нашло четыре дефекта, которые прошли `tsc`, `next lint` и `next build`
(`M7.7.1`–`M7.7.12`). Причина в том, что поведение компонентов никто не выполнял:
тест-раннера на фронте не было.

**Главный сценарий запроса не работал вовсе.** `PhonesInput` и `SocialsInput`
рендерились прямо из пропа `value`, отбрасывая пустые значения перед `onChange` —
поэтому кнопки «Добавить номер» и «Добавить сеть» не добавляли строку: новая
пустая запись отфильтровывалась, `value` не менялся, строка не появлялась. То
есть ввести второй телефон или второй мессенджер через интерфейс было нельзя, при
том что список на бэкенде и в карточке работал. По той же причине выбор сети до
ввода значения откатывался на Telegram. Оба компонента переведены на собственное
состояние строк; наружу по-прежнему уходят только заполненные записи, но рендер
от этого не зависит.

**Регулярка съедала весь номер.** Национальная часть вычислялась как
`number.replace(/^\+\d+/, "")`. `\d+` жадный и не ограничен длиной кода страны,
поэтому на `+79161234567` он снимает не префикс, а весь номер и возвращает пустую
строку. Следствия: сохранённые номера показывались в редакторе пустыми полями (и
любой ввод поверх их перезаписывал), а смена кода страны обнуляла номер. Заменено
на разбор через `libphonenumber-js`.

**Черновики ввода были привязаны к индексу строки**, а сохранение меняет и длину
списка, и порядок («сделать основным»). После удаления первого номера поле
показывало пустоту при непустом значении второго — «Сохранить» записал бы не то,
что видел пользователь. Ключом стал стабильный идентификатор строки.

**Миграция копировала название компании между арендаторами.** В обнулении висячих
ссылок проверялось только существование компании, без сверки `tenant_id`. Так как
до этой миграции `company_id` был UUID без `REFERENCES`, в нём могла лежать ссылка
на компанию другого арендатора: она проходила проверку, принималась новым внешним
ключом и следующим шагом подставляла чужое название в `contacts.company_name` и в
поисковый индекс. Добавлена сверка арендатора в оба места; перед разрушающими
шагами исходные значения сохраняются в `contacts_company_backfill_0020` с
отметкой `was_cross_tenant` — кросс-тенантные ссылки это инцидент изоляции, его
нужно разобрать, а не занулить молча.

**Миграция закрывала `contacts` на всё время прогона.** Раннер оборачивает прогон
в одну транзакцию, поэтому `ACCESS EXCLUSIVE`, взятый первым `ALTER TABLE`,
держался до `COMMIT` — включая семь массовых `UPDATE`, валидацию двух `CHECK`,
валидацию внешнего ключа и сборку двух GIN-индексов. На пустой тестовой базе это
незаметно, на проде — окно, в котором таблица недоступна и на чтение. Теперь
`CHECK` и FK добавляются как `NOT VALID`, а индексы и `VALIDATE CONSTRAINT`
вынесены в `0021`.

**`0021` пришлось написать на JavaScript.** `CREATE INDEX CONCURRENTLY` не
работает ни в SQL-миграции, ни с `--no-single-transaction`: проверено на
postgres:16, оба варианта падают с `25001 cannot run inside a transaction block`,
потому что при снятом общем `BEGIN` раннер оборачивает каждый файл по отдельности.
Работает только `pgm.noTransaction()` из JS-миграции. Заодно выяснилось, что
загрузчик раннера выбирает обработчик по расширению файла, а не по
`migration-file-language`, поэтому `.js` рядом с `.sql` работает без правки
конфига.

**Backfill переписывал `updated_at`** всем затронутым контактам через триггер
`set_updated_at()`: после выкладки «недавно изменённые» показали бы всю таблицу
одной секундой. Триггер выключается на время миграции.

**Смена связи при правке задачи молча терялась:** форма показывала селекторы типа
и записи, но `UpdateTaskPayload` полей связи не содержал — приходил тост «Задача
обновлена», а связь оставалась прежней. Поля добавлены; бэкенд пару уже принимал.

Проверено: добавлен тест-раннер фронтенда (Vitest + jsdom + Testing Library) и 13
тестов на оба компонента ввода — они падают на прежней реализации (проверил,
вернув старую регулярку: 3 из 8 тестов красные) и проходят на новой. `tsc` на
фронте и бэкенде чист. Миграции `0020` и `0021` прогнаны настоящим раннером
`node-pg-migrate` на слепке старой схемы с данными, включая контакт с
кросс-тенантной ссылкой: `updated_at` сохранён, ссылка переведена на компанию
своего арендатора и зафиксирована в снимке, все три индекса `indisvalid`, все три
ограничения `convalidated`. `schema.sql` применяется на чистой базе.

### Security · Fixed — изоляция арендаторов в сделках (2026-08-31)

Два места, где изоляция держалась не на проверке, а на удаче (`M7.7.13`,
`M7.7.14`). Найдено ревью в коде, который правки контакта не затрагивали.

**Имя пользователя чужого арендатора попадало в ответ.** Подписи связей в
выборке сделок собирались JOIN-ами только по id. Для компании и контакта это
прикрывал RLS, а `users` в список таблиц под RLS не входит — поэтому чужой
`owner_id` подставлял в `ownerName` имя пользователя другого арендатора. Тем же
дефектом были затронуты подписи автора в контактах, компаниях и заметках, включая
JOIN, добавленный в этой же итерации.

Закрыть `users` политикой нельзя, и это не упущение: вход ищет пользователя по
e-mail и телефону до того, как арендатор известен (`auth.service.ts`,
`auth-session.service.ts`), и под RLS такой запрос вернул бы ноль строк —
аутентификация перестала бы работать. Поэтому предикат по арендатору проставлен
явно в каждом JOIN. Счётчики связей в `LATERAL`-подзапросах тоже сверяют
арендатора: они считали по `company_id`/`contact_id` без него.

**`PATCH /deals/:id` принимал чужие ссылки.** Он писал `stage_id`, `contact_id`,
`company_id` и `owner_id` прямо из тела запроса, тогда как `createInTx` и
`moveStage` принадлежность проверяли. FK тут не страховка: у `deals.contact_id` и
`company_id` его нет вовсе, а `stages.id` и `users.id` уникальны глобально. То
есть свою сделку можно было привязать к стадии, контакту, компании или
ответственному другого арендатора, попутно обойдя проверку «стадия принадлежит
воронке сделки». Добавлена проверка каждой переданной ссылки; пустая строка
по-прежнему означает «снять связь» и проверки не требует.

Проверено: 10 тестов в `deals-isolation.test.ts` — подписи чужих компании,
контакта и ответственного не попадают в ответ, `PATCH` отклоняет каждую из
четырёх чужих ссылок, свои ссылки принимаются. Убедился, что тесты ловят прежнее
поведение: со снятыми предикатами и отключённой проверкой падают 5 из 10 (и это
же подтвердило, что для компании и контакта работал RLS, а настоящей утечкой был
`users`). Вся серверная сюита — 177 тестов в 10 файлах.

**Заголовок заметки дошёл до интерфейса.** Колонка `notes.title` и её валидация
существовали с `M7.5.2` (у Twenty `Note.title` тоже nullable), но UI заголовок не
отправлял и не показывал — задать его было нельзя. Теперь есть поле при создании,
правка вместе с текстом и показ в списке. Остался необязательным: у короткой
заметки заголовок дублировал бы первую строку.

### Deployed · Fixed — выкладка паритета Twenty и регламент деплоя по ключу (2026-08-31)

Задеплоено накопленное с 25 августа: паритет карточек и таблиц записей с Twenty
(`M7.5.1`–`M7.5.10`, `M7.5.12`, `M7.5.14`–`M7.5.17`), включая исправление
`createdByName` при создании записи, которое оставалось невыложенным.

**Диагноз блокировки оказался другим, чем записано 25 августа.** В прошлой
итерации отказ SSH был отнесён к `MaxStartups` и порогу fail2ban. Проверка это
опровергла: во время отказов банлист был пуст (`Currently banned: 0`), `INPUT` в
iptables открыт, цепочек fail2ban не существовало, а сами обрывы **не попадали в
журнал sshd вовсе** — то есть пакеты не доходили до демона. Замер показал
случайность: 1 успешный вход из 5 на новых соединениях против 8 из 8 внутри уже
установленного. Это потери на канале, а не защита сервера.

Отсюда решение — `ControlMaster` в `~/.ssh/config`: одно соединение держится
10 минут и пропускает через себя все команды деплоя, переподключений не
возникает. Поднятый до `60:30:120` `MaxStartups` эффекта не дал (established на
момент отказов было 2) и возвращён к `30:30:100`.

**fail2ban ослаблен, потому что банил сам деплой.** `maxretry` 4 → 10,
`bantime` 1 час → 10 минут, нарастание срока выключено. Причина конкретна:
отброшенное по `MaxStartups` соединение пишет в журнал `Connection closed
[preauth]`, и фильтр `sshd` считает его неудачной попыткой — выкладка
блокировала себе доступ на середине. Защищённость почти не изменилась: пароли
отключены, подбирать нечего, jail снимает нагрузку с `sshd`, а не предотвращает
вход. Эталон конфига — `deploy/fail2ban-jail.local`.

**Найдено при настройке белого списка:** `ifconfig.me` вернул `109.95.217.174`,
тогда как SSH шёл с `45.131.214.254` — HTTP и SSH выходят разными маршрутами.
Первая попытка внести адрес в `ignoreip` защиты не давала, банился фактический
адрес. Правильный источник — `journalctl -u ssh | grep 'Accepted publickey'`.

**Сборка вынесена в отсоединённый процесс** (`scripts/remote-build.sh`,
`setsid`): образ frontend собирается дольше, чем держится сессия при обрыве, и
потеря SSH убивала `docker-compose` на середине шага. Ожидание идёт по маркеру
`BUILD_EXIT` в логе, а не по фиксированной паузе — время сборки зависит от кеша
слоёв и загрузки машины, которая делится со стеком `automation`.

Пересоздание контейнеров сделано через `stop` + `rm` + `up`, а не `restart`:
`restart` переиспользует контейнер со старым образом, и свежая сборка на прод не
попала бы.

Добавлены `scripts/deploy.sh` (проверки → синхронизация → сборка → пересоздание
→ проверка, остановка на первой ошибке) и `docs/05_OPERATIONS/05_02_DEPLOY.md`.

Проверено: три контейнера `healthy`, 19 миграций применены (последняя —
`0019_twenty_parity_fields_and_notes`), изнутри `localhost:3000/login` и
`localhost:4000/health` → `200`, снаружи `getvoxly.ru/login` отдаёт страницу
входа, `api.getvoxly.ru/health` → `{"status":"ok","database":"up"}`. До выкладки
локально: `tsc --noEmit` без ошибок на обеих сторонах, 152 теста бэкенда.

Отмечено в регламенте: одиночный `000` от `curl` — потеря пакета на том же
канале, а не отказ сервиса, поэтому проверка идёт сначала изнутри сервера и
внешняя делается тремя попытками.

---

### Added · Fixed — карточки записей и заметки по образцу Twenty CRM (2026-08-25)

Источник — исходники Twenty в `~/Desktop/twenty-src`, а не скриншоты: **приложенные скриншоты прочитать не удалось** (модель не принимает изображения на вход). Состав и порядок полей взяты из метаданных представлений `*RecordPageFields`, поведение — из реализации record page.

**Группы полей карточек.** Из `compute-standard-{person,company,opportunity}-view-fields.util.ts` и `getStandardViewFieldGroupNames`:

| Запись | Группы и поля |
|---|---|
| Контакт | `Общее`: emails, phones (+ наши telegram, whatsapp, канал) · `Работа`: company, jobTitle · `Социальные сети`: linkedinLink · `Система`: createdAt, createdBy |
| Компания | `Общее`: domainName, accountOwner · `Бизнес`: annualRevenue · `Контакты`: address, linkedinLink (+ наши phone, email) · `Система`: createdAt, createdBy |
| Сделка | `Сделка`: amount, stage, closeDate (+ наша воронка) · `Связи`: company, pointOfContact, owner · `Система`: createdAt, createdBy |

Поля с `isVisible: false` у Twenty (`updatedAt`, `updatedBy`) уходят в свёрнутый блок — воспроизведено группой «Ещё» с `defaultExpanded={false}`, как их `More (N)`.

**Модель полей.** Миграция `0019_twenty_parity_fields_and_notes.sql`:
- `contacts.linkedin_link`, `companies.linkedin_link` — их `linkedinLink`. Одна колонка вместо `LinksMetadata` с `additionalLinks`: второй профиль у человека редкость, а JSONB заставил бы карточку разбирать структуру ради строки;
- `companies.annual_revenue NUMERIC(18,2)` — их `annualRevenue` (`CurrencyMetadata`). `NUMERIC`, а не float: у них ту же роль играет `amountMicros` целым числом;
- `companies.address_city/street/country/postcode` — подполя их `AddressMetadata`. `legal_address` **оставлен отдельно**: юридический адрес из реквизитов — другое по смыслу поле;
- `contacts.created_by`, `companies.created_by` — их `createdBy` (`ActorMetadata`). Запись может создать AI-агент из входящего сообщения, и на карточке это нужно отличать от ручного ввода.

**Заметки** — новый модуль `/api/v1/crm/notes` (таблица, сервис, роуты, RLS). Полиморфная связь выражена тремя nullable-FK с `CHECK` на ровно одну заполненную цель: пара `(target_type, target_id)` не даёт ссылочной целостности, а здесь её обеспечивает БД, и `ON DELETE CASCADE` убирает заметки вместе с записью. Своего права `notes:*` нет — каждый роут сверяет право по типу цели (`contacts:write` для заметки о контакте), иначе право пришлось бы выдавать каждой роли и оно расходилось бы с доступом к самой записи. Вкладка «Заметки» добавлена на карточки контакта, компании и сделки.

**Общий слой карточки.** `RecordField` / `RecordFieldGroup` / `RecordRelationSection` (`components/crm/shared/RecordField.tsx`) и `RecordDetailShell` — геометрия из их констант: колонка лейбла **90px** (`labelWidth: 90`), ширина панели **500px** (`theme.sidePanelWidth`), высота полосы вкладок **40px** (`TabListHeight`). Правка по одинарному клику, Enter сохраняет, **Escape тоже сохраняет** — это их поведение (`onEscape` вызывает persist), неочевидное, но осознанно перенесённое. Пустое поле показывает имя поля бледным текстом как плейсхолдер (их `StyledEmptyField`), иначе строка не кликается и выглядит сломанной вёрсткой.

**Fixed — потеря данных при правке.** `toContactFormValues` не заполняла `job_title`, а `toCompanyFormValues` — `domain_name`: форма правки открывалась с пустым полем и `PATCH` затирал значение при каждом сохранении.

**Fixed — автор записи в ответе.** `POST`/`PATCH` контакта и компании возвращали `RETURNING` без соединений, поэтому `createdByName` и агрегаты приходили пустыми, и карточка сразу после создания показывала автора как «Система». Теперь запись перечитывается после записи.

Проверено на проде: миграция применена (19 применено, 0 ожидает), полный цикл заметок (создание → чтение → правка → `404` на чужую цель → soft-delete), сохранение и очистка `annual_revenue` в `null`, адрес и `createdByName`. Бэкенд: 152 теста, включая RLS-изоляцию. Типизация `tsc --noEmit` без ошибок на обеих сторонах.

**Не задеплоено:** исправление `createdByName` при создании — VPS перестал принимать SSH (`kex_exchange_identification: Connection closed`) после серии подключений; сайт при этом отвечает `200`. Симптом совпадает с `MaxStartups 10:30:60` и порогом `fail2ban` из `docs/05_OPERATIONS/05_01_SERVER_ACCESS.md` §6. Снятие бана — через VNC-консоль провайдера: `fail2ban-client set sshd unbanip <IP>`.

---

### Added · Fixed — поведение таблицы записей по образцу Twenty (2026-08-25)

**Ресайз колонок через CSS-переменные** (`M7.5.12`). Ширины живут в `--rt-col-<id>`, а перетаскивание пишет их прямо в DOM через `style.setProperty`, минуя состояние React; в состояние ширина попадает один раз — на отпускании кнопки. У Twenty это `updateRecordTableCSSVariable`, и причина не стилистическая: при записи в состояние каждый кадр перетаскивания перерисовывал бы все видимые ячейки. Проверено в браузере: во время движения inline-стиль показывал `220px`, после отпускания в localStorage легло `240px`.

**Клавиатурная навигация** (`M7.5.14`) — три уровня, как у них: фокус строки → фокус ячейки → редактор. Стрелки вверх/вниз ходят по строкам, `Enter` входит в строку и затем открывает редактор, стрелки влево/вправо переносят фокус через границу строки (вправо на последней колонке уводит на начало следующей), `Escape` поднимается ячейка → строка → ничего. Каждый переход проверен в браузере пошагово.

**Перетаскивание и видимость колонок** (`M7.5.15`, `M7.5.16`). Порядок меняется перетаскиванием заголовка на нативном HTML5 DnD — новая зависимость не понадобилась. Первая колонка закреплена (`draggable="false"`), как их `isLabelIdentifier`: без идентификатора строку не опознать. Меню «Колонки» скрывает и показывает колонки, поддерживает `defaultHidden` и сброс раскладки.

Раскладка хранится в **localStorage**, а не на сервере. У Twenty это строки `ViewField` в БД, потому что представление общее для рабочего пространства; у нас таблицы описаны кодом, серверной сущности представления нет. Следствие — раскладка не переезжает между браузерами; это осознанный размен, отложенный в `M7.5.18`.

**Клик по первой колонке открывает запись** (`M7.5.17`), а не редактор — их `useOpenRecordTableCell`. Редактор открывается только когда значение пустое: иначе свежесозданную строку нельзя было бы назвать. Проверены обе ветки.

**Fixed — карточка показывала устаревшие значения.** Страницы контактов и компаний держали в `useState` **снимок** записи. Правка поля на карточке уходила на сервер и сохранялась, но снимок не обновлялся, и на экране оставалось прежнее значение до закрытия и повторного открытия карточки. Диагностировано в браузере: `PATCH` уходил с верным телом (`job_title: "Менеджер"`), БД содержала новое значение, карточка — прежнее. Теперь хранится только идентификатор, а запись берётся из того же кэша, что и таблица.

**Fixed — стрелки переставали работать после первого нажатия.** `RecordCellShell` имела свой `tabIndex` и держала фокус в локальном состоянии, а таблица — свой, в позиции `{row, column}`. Клик по ячейке забирал DOM-фокус у сетки, её обработчик клавиш перестава́л получать события, и фокус уходил в `body`. Обнаружено проверкой переноса через границу строки. Исправлено так же, как у Twenty: фокус целиком принадлежит таблице, ячейка только отображает значение.

Проверено локально в браузере на реальных страницах CRM (контакты, компании, канбан и список сделок) с локальным бэкендом и БД: группы полей всех трёх карточек, правка на месте, создание заметок на контакте и сделке. Для повторения есть `backend/scripts/seed-local.mjs`. Сборка фронтенда и 152 теста бэкенда проходят, `tsc --noEmit` без ошибок с обеих сторон.

**Не задеплоено:** по той же причине, что и предыдущий блок — SSH на VPS закрыт.

---

### Security · Docs — защита SSH после инцидента 25.08.2026 и регламент доступа к серверу

**Инцидент.** Прод перестал отвечать, SSH не пускал. Причина — **188 758 попыток подбора пароля SSH с 916 IP** за одну загрузку: `sshd` порождал процесс на каждую попытку, userspace перестал получать CPU. Ping отвечал (это делает ядро), а sshd, прокси и Node — нет; исходящий трафик умирал (DNS к 8.8.8.8 и 1.1.1.1, NTP — таймауты). Версия про нехватку ресурсов не подтвердилась: OOM в журнале нет, диск был занят на 37%, память свободна. Восстановлено перезагрузкой из панели провайдера.

**Защита.** Установлен `fail2ban` (jail `sshd`, `backend = systemd` — `/var/log/auth.log` на этой системе не ведётся): бан после 4 неудач за 10 минут на час, с нарастанием ×24 за повтор до недели. В `sshd_config`: `PasswordAuthentication no`, `PermitRootLogin prohibit-password`, `MaxAuthTries 3`, `MaxStartups 10:30:60`. Пароль root сменён, резервная копия конфига — `/etc/ssh/sshd_config.bak-2026-08-25`. Вход по ключу проверен в новом соединении до закрытия сессии, вход по паролю отвергается (`Permission denied (publickey)`).

Отмечено в документе: в `/etc/ssh/sshd_config` отсутствует `Include`, поэтому drop-in файлы в `sshd_config.d/` игнорируются — правки только в основной файл.

**Документация.** Новый раздел `docs/05_OPERATIONS/` с файлом `05_01_SERVER_ACCESS.md`: параметры подключения и отпечаток ключа, пароль root для VNC-консоли, подключение с другой машины, диагностика «сайт не открывается» по шагам от ping до логов контейнеров, порядок действий при зависании (изнутри не лечится — нужен hard reset), разбор инцидента, снятие собственного бана через консоль, частые операции и деплой. Зафиксировано, что порты 80/443 держит контейнер `automation-npm-1` (Nginx Proxy Manager), а не системный nginx (`systemctl status nginx` → `inactive`), и что compose на сервере вызывается как `docker-compose` (v5.0.2). Все команды проверены на живом сервере.

---

### Added — таблица записей и модель полей по образцу Twenty CRM

Разобраны исходники Twenty (`packages/twenty-front/src/modules/object-record/record-table/**`, `packages/twenty-ui/src/data-display/Chip`) и перенесены буквально.

**`RecordTable`** (`components/crm/shared/RecordTable.tsx`) — геометрия из их констант: строка **32px**, колонка чекбокса **28px**, минимальная ширина колонки **104px**, отступ контента ячейки **8px**. Первая колонка и чекбокс залипают при горизонтальном скролле со сдвигом на ширину чекбокса; ширины колонок задаются тремя свойствами (`width`/`min-width`/`max-width`) и меняются перетаскиванием правой границы; границы «безграничных» ячеек красятся прозрачным цветом вместо `border: none`, иначе строка дёргалась бы на пиксель. Снизу — итоговая строка с агрегатами по колонкам.

**`RecordCell`** — три состояния ячейки как у них: display → focus (Tab/клик, рамка внутрь) → edit (Enter или двойной клик). Enter сохраняет, Escape отменяет, блюр сохраняет. Пустое значение рисует плейсхолдер «Указать …» (их `Set {label}`).

**Модель полей.** Миграция `0018_records_display.sql` переносит смысл стандартных объектов Twenty:
- `deals.owner_id` — ответственный **отдельно** от `created_by`: сделку создаёт AI-агент из входящего сообщения, а ведёт живой менеджер (у Twenty это `owner` и `createdBy: ActorMetadata`);
- `deals.close_date` — прогнозная дата закрытия (их `closeDate`);
- `deals.position DOUBLE PRECISION` — порядок карточки в колонке канбана (их `position`); дробный тип позволяет вставлять карточку средним между соседями без перенумерации всей колонки;
- `contacts.job_title` (их `jobTitle`), `companies.domain_name` (их `domainName` — ключ дедупликации компаний).

**Страницы.** Сделки, контакты и компании переведены на `RecordTable` с inline-правкой: у сделок — название, сумма, этап (через эндпоинт смены стадии, чтобы писалась история переходов) и дата закрытия; у контактов — имя, должность, телефон; у компаний — название и домен. Добавлены колонки-связи чипами (компания, контактное лицо, ответственный) и агрегаты (сделок у контакта; контактов, сделок и суммы у компании) — считаются LATERAL-подзапросами и JOIN'ами в одном запросе, без N+1. Карточки канбана получили чипы компании и контактного лица.

---

### Added — UI-слой в стиле Twenty CRM (таблицы, чипы, карточка рекорда)

Из Twenty перенесены три фирменных паттерна, адаптированных под тёмную палитру проекта:

- **`CrmTable`** (`components/crm/shared/`) — общая типизированная таблица: компактные строки с hover-подсветкой, заголовки 11px uppercase с сортировкой по клику (каретка ▲/▼), первая колонка — номер строки, который на ховере превращается в чекбокс (как выбор записей в Twenty), слоты массовых действий и пагинации.
- **`EntityChip`** — квадратный аватар записи со скруглением: цвет детерминирован хешем имени (один контакт/компания везде одного цвета), инициалы или иконка Lucide; рядом подпись с truncate.
- **`TagPill`** — мягкая цветная пилюля для перечислений (этапы сделок, каналы связи); классы литеральные, ключи совпадают с палитрой стадий.

Применено: список сделок (чип + тэг этапа + бюджет справа + владелец + относительная дата, сортируемые колонки), таблицы контактов и компаний (чипы имён и компаний, тэги каналов), страница `/crm/companies` переписана из минифицированной в читаемую без потери функций (поиск, пагинация, модалки, статистика). Карточка рекорда в дровере сделки переведена на layout полей «иконка + лейбл / значение» с секциями «О сделке» и «Системная информация», этап показывается цветным тэгом.

Добавлены `timeAgo()` (относительные даты как в Twenty: «5 мин», «Вчера») и пустое состояние `TableEmptyState`. Бэкенд не менялся.

---

### Added — CRM operational core и Slide-Over Drawer (M7.5.18, фронтенд)

**Backend:** создан `CrmPipelineService` (`backend/src/modules/crm/crm-pipeline.service.ts`), который связывает транспорт каналов с ядром CRM:
- Дедупликация контактов по `phone` и `telegram_chat_id`.
- Автосоздание контакта и сделки «Заявка от {Имя} ({Канал})» в первом этапе воронки при первом обращении.
- Поиск активной открытой сделки (исключая `closed_won`/`closed_lost`) и добавление сообщения в существующий таймлайн.
- Сохранение всех входящих сообщений клиента и исходящих ответов агента/менеджера в `deal_messages` с полями `channel_account_id`, `source` и `direction`.

Миграция `0016_crm_pipeline_fields.sql`: добавлены `contacts.telegram_chat_id` и `deal_messages.channel_account_id`.

`TelegramTransportService.handleBatch` теперь вызывает `CrmPipelineService.processIncoming` перед запросом к модели и `saveAgentReply` после ответа, поэтому переписка сохраняется независимо от того, ответил агент или нет.

**Frontend:** `/crm/deals` переведён на Twenty-style Slide-Over Drawer:
- Карточка сделки открывает drawer справа (~480 px) вместо отдельной страницы.
- Четыре вкладки: Главная, Чат, Задачи, Файлы.
- В чате добавлен переключатель «Автопилот» (включён/выключен).
- Канбан сохраняет drag-and-drop и кнопки перемещения по этапам.

---

## [Unreleased]

### Added — тулбар воронки сделок и визуальный редактор стадий

Верхняя строка `/crm/deals` собрана по единой схеме: селектор воронки,
переключатель вида Канбан/Список, поиск с ⌘K (на странице перехватывает шорткат
у себя, глобальная палитра остаётся доступной по клику), сводка «N сделок: X ₽»
по текущему фильтру, меню ••• (экспорт CSV, внешний вид карточки, поиск дублей,
массовые действия, сортировка из пяти вариантов, автообновление 30 с), кнопки
«Настроить» и «Новая сделка».

**Режим «Настроить»** переводит канбан в редактирование: переименование этапа по
Enter, палитра цвета, стрелки перестановки, удаление пустого пользовательского
этапа, добавление нового. Для этого добавлены эндпоинты
`POST/PATCH/DELETE /deals/pipelines/:pipelineId/stages/:stageId` (`deals:write`):
удаление запрещено для `is_won`/`is_lost`-стадий и непустых этапов; перестановка —
два PATCH с обменом `sort_order`. Миграция `0017_stages_color.sql`: `stages.color`
хранит **ключ пресета** (`amber…slate`), а не CSS — динамические классы Tailwind
не компилируются, а произвольный hex позволил бы сломать контраст.

**Список** — табличное представление той же воронки с массовыми действиями:
выбор строк, перенос на этап и удаление последовательными вызовами существующих
одиночных эндпоинтов (отдельный bulk-API не нужен при объёмах воронки арендатора).

Хедер платформы и `<main>` растянуты на всю свободную ширину (`w-full min-w-0`),
сайдбар анимируется за 200 мс и сохраняет свернутое состояние в cookie, читаемой
на сервере при SSR — без мигания при обновлении страницы.

---

## [Unreleased]

### Deployed — база знаний на продакшене (pgvector 0.8.0)

Образ БД собран на сервере из `docker/postgres-pgvector.Dockerfile`, контейнер
пересоздан на нём, миграция `0015` применена автоматически при старте бэкенда.

Перед сменой образа снят полный дамп (`pg_dumpall`, 67 таблиц) — смена образа БД
необратима на уровне тома, и без бэкапа откат означал бы потерю данных. После
пересоздания данные целы: 3 арендатора, 2 пользователя, 40 таблиц, pgvector
0.8.0, все три таблицы базы знаний под RLS с `FORCE`, HNSW-индекс на месте,
`app_user` получил 8 грантов.

Стек: `db`, `backend`, `frontend` — все `healthy`; `api.getvoxly.ru/health` и
`app.getvoxly.ru` отвечают `200` извне.

Попутно удалено 509 МБ мусора: `frontend/frontend/node_modules` от прошлого
деплоя. Каталог не исчезал сам, потому что `node_modules` исключён из rsync, и
`--delete` его не трогал.

**Ключ LLM исчерпал лимит OpenRouter.** Переменные переданы бэкенду верно
(`vectorisationAvailable: true`, ключ виден в контейнере), но все 13 моделей
эмбеддингов на шлюзе отвечают `403 Key limit exceeded` либо `Your project has been
denied access`. Проверено по каждой модели отдельно. Chat при этом работает через
`auto/*` (маршрутизируется на Gemini) — не работает именно то, что идёт через
OpenRouter.

Обработка отказа проверена на живом проде и корректна: документ получает статус
`failed` с текстом причины, фрагменты не создаются, эндпоинт отвечает
`502 EMBEDDINGS_FAILED`. Загрузка документов заработает после пополнения ключа —
изменений в коде для этого не требуется.

### Added — транспорт сообщений Telegram и пайплайн ответа агента (M7.5.16)

Пункты 3 и 4 задания: приём входящих через MTProto, дебаунс, ответ моделью с
контекстом базы знаний, мульти-сообщенная отправка и списание баланса.

**Слушатель входящих** (`telegram-transport.service.ts`). Работает через GramJS от
имени подключённого аккаунта, а не через бота: клиенты пишут в личку компании, и
бот их сообщений не видит. Соединения живут всё время работы процесса — подписка
на `NewMessage` требует постоянного сокета, поэтому здесь клиент не закрывается
после вызова, в отличие от `TelegramMtprotoService`.

Список аккаунтов сверяется раз в минуту, а не только при старте: аккаунт могли
подключить или отключить после запуска. Опрос вместо `LISTEN/NOTIFY` — тот
потребовал бы отдельного соединения из пула, а задержка до минуты незаметна.

Фильтруется всё, кроме личных сообщений от клиента: группы, каналы, собственные
исходящие (`incoming: true` — иначе агент отвечал бы на свои же реплики и диалог
зациклился бы) и медиа без подписи (распознавание голоса не реализовано, а «не
понял» на голосовое хуже молчания оператора).

**Дебаунс 15–20 секунд** (`incoming-buffer.ts`). Человек пишет очередями коротких
реплик; отвечать на каждую значит трижды вызвать модель, трижды списать деньги и
получить три несвязных ответа. Задержка случайная в окне, а не фиксированная:
одинаковая пауза читается как автоответчик.

Два ограничения, которых в задании не было, но без них поведение ломается:
- **жёсткий дедлайн 60 секунд** от первого сообщения — иначе клиент, который
  печатает не останавливаясь, продлевал бы окно бесконечно и не получил бы ответа
  никогда;
- **предел буфера** (30 сообщений / 8000 символов) — иначе промпт растёт без
  границы, а платить за него нечем оправдать. Отброшенные сообщения попадают в
  лог, а не исчезают молча.

Буфер в памяти процесса, не в Redis: он живёт секунды и осмыслен только вместе с
MTProto-соединением в том же процессе. При падении контейнера соединение
обрывается, и восстанавливать буфер некуда — клиент напишет снова. (Redis в стеке
есть, но принадлежит сторонним сервисам `automation-*`.)

**Пайплайн** (`agent-pipeline.service.ts`): поиск контекста в базе знаний (порог
0.75) → вызов модели с требованием JSON → списание. Отправка сознательно не здесь:
она зависит от транспорта, а решение «что ответить» — нет. Это позволяет
тестировать пайплайн без живого Telegram и переиспользовать для остальных каналов.

Отвечает только агент со `status = active` и `mode = autoreply`. `suggester`
готовит черновики оператору, и отправлять их клиенту напрямую означало бы
игнорировать выбор настройки.

Баланс проверяется **до** вызова (порог 100 копеек): стоимость известна только
после ответа, поэтому без предварительной проверки арендатор уходил бы в минус на
каждом сообщении. Списание идёт в одной транзакции с записью в `ai_usage_log` —
иначе возможны обе половины по отдельности: расход без объяснения или бесплатное
пользование. `GREATEST(..., 0)` не даёт балансу стать отрицательным: разница —
потеря платформы, и она лучше, чем показанный в интерфейсе долг.

Расход списывается и когда ответ непригоден: токены провайдер уже потратил, и не
записать их означало бы, что платформа платит за них сама. При отказе самого
вызова журнал пишется без списания — токенов не было.

**Формат ответа** (`agent-reply.ts`): модель обязана вернуть
`{message1, message2, message3}`. Разбор свободного текста по пустым строкам
ломался бы на любом списке в ответе. Извлекается JSON из markdown-блока и из
ответа с предисловием — модели оборачивают его даже при `response_format`.
Читаются строго ключи `message1..3`: `reasoning` или `notes` не должны уйти
клиенту. Непригодный ответ означает молчание, а не отправку сырого JSON от имени
компании.

**Отправка**: «печатает» → пауза → сообщение, для каждого сообщения. Статус
ставится перед каждым, а не один раз: Telegram гасит его через ~5 секунд, а пауза
доходит до 4.5. Ошибка отправки прерывает остаток — если Telegram отклонил первую
реплику (блокировка, flood wait), остальные тем более не уйдут, а попытки продлили
бы ограничение.

**Найдено при проверке на живом процессе: RLS скрывала аккаунты от слушателя.**
Комментарий в первой версии утверждал, что прямой `SELECT` из фонового процесса
сработает. Проверка это опровергла: `channel_accounts` под RLS, вне
tenant-контекста `current_tenant_id()` — NULL, и политика не пропускает ни одной
строки. Подтверждено запросом под `app_user` с пустым GUC — ноль строк при
существующем подключённом аккаунте. Слушатель молчал бы всегда, ничего не сообщая.

Добавлен `runWithPlatformScope()` в `db/client.ts`: чтение идёт в
platform-scope, а все записи (`last_sync_at`, статус ошибки) и весь пайплайн — в
`runWithTenantContext(tenantId)`, потому что `WITH CHECK` политики не содержит
`platform_scope()` и в platform-scope UPDATE молча не затронул бы ни одной строки.
После исправления слушатель на живом процессе находит аккаунт, пытается
подключиться и корректно логирует отказ по недействительной сессии.

**Тесты:** +41 (152 всего). `incoming-buffer.test.ts` (22) — дебаунс на фиктивных
таймерах, включая продление окна, жёсткий дедлайн, разделение диалогов по
`chat_id` и аккаунту, накопление во время обработки предыдущей пачки, разбор JSON
и диапазон паузы. `agent-pipeline.test.ts` (19) — выбор агента, режимы, баланс и
точные суммы списания, журнал, подстановка контекста и изоляция арендаторов.
Провайдеры подменены заглушками: живой вызов означал бы платный трафик и разный
результат в каждом прогоне.

**Задеплоено:** бэкенд пересобран и перезапущен, стек healthy. Слушатель
запускается и корректно ничего не подключает — на проде нет подключённых
Telegram-аккаунтов. Полная проверка на живом диалоге возможна после подключения
аккаунта в `/settings/channels` и пополнения ключа LLM.

### Added — база знаний AI-агентов на pgvector (RAG) и привязка к каналам

Реализованы пункты 1, 2 и 5 задания. Дебаунс входящих и мульти-отправка ответов
(пункты 3 и 4) вынесены следующим шагом: они требуют транспорта сообщений,
которого ещё нет — в `channels/` нет ни приёма входящих, ни отправки (`M7.5.16`
открыт), поэтому реализовывать их сейчас значило бы писать код, который нечем
вызвать.

**Образ БД собирается, а не берётся готовым.** Задание называет «подготовленный
образ postgres:16-alpine с pgvector 0.8.0». Такого образа не существует: pgvector
публикует только Debian-теги — проверено в Docker Hub, из 32 тегов ни одного с
`alpine`. Переход на Debian сменил бы libc с musl на glibc, то есть библиотеку
сортировки строк, а существующий том `getvoxly_pg_data` создан под musl: все 66
текстовых индексов, включая UNIQUE по `lower(email)` и `slug`, разошлись бы с
данными до полного `REINDEX DATABASE` под эксклюзивными блокировками.
Практически это выглядит как «пользователь есть в таблице, но не находится по
e-mail». Поэтому `docker/postgres-pgvector.Dockerfile` собирает расширение из
исходников на том же alpine.

Сборка идёт с `with_llvm=no`. Образ PostgreSQL собран с `--with-llvm`
(`LLVM_CONFIG=/usr/lib/llvm21/bin/llvm-config`), поэтому PGXS по умолчанию
требует clang/llvm той же мажорной версии для bitcode под JIT-инлайнинг. Названных
в первой попытке `clang19`/`llvm19` в Alpine 3.24 нет вовсе, а установка полного
`llvm21` (≈1 ГБ) падает при распаковке. Bitcode здесь не нужен: он ускоряет
интерпретацию выражений, а векторный поиск ограничен обходом HNSW-индекса.
Проверено на живом контейнере: `CREATE EXTENSION`, HNSW по `vector(1536)` и
оператор `<=>` работают, схема проекта разворачивается без ошибок (38 таблиц),
миграция применяется к уже существующей БД и идемпотентна.

**Миграция `0015_knowledge_base.sql`** добавляет `knowledge_base_documents`,
`knowledge_base_chunks` и `ai_agent_channel_bindings` под RLS с `FORCE`.

Отступления от структуры в задании, каждое по причине:

- `ai_agent_channel_bindings` получила `tenant_id`. Без неё RLS-политика этой
  таблицы невыразима: оба внешних ключа ведут на таблицы под RLS, а политика не
  может опираться на их чтение — вне tenant-контекста оно вернуло бы ноль строк.
- Политики сверяются через `current_tenant_id()`, а не через прямой
  `current_setting('app.tenant_id')::uuid`, как в задании. Функция объявлена в
  `schema.sql`, приводит пустую строку к NULL и перехватывает
  `invalid_text_representation`; прямой каст падал бы с `22P02` на любом запросе
  вне контекста вместо того, чтобы просто не вернуть строк.
- HNSW, а не IVFFlat: последний требует обучения на существующих данных и на
  пустой таблице даёт негодный индекс, а база знаний наполняется постепенно.
- Добавлены `error_message` у документа (иначе «не удалось обработать» без причины
  не говорит, повторять ли попытку) и `UNIQUE (document_id, chunk_index)` (иначе
  повторная векторизация порождала бы дубли фрагментов).

**Провайдер моделей.** Ключа в проекте не было; получен доступ к
OpenAI-совместимому шлюзу. Один адрес и один ключ на все модели вместо ключа на
провайдера: иначе каждая новая модель в каталоге означала бы правку окружения.
Вызовы идут через `EmbeddingProvider` (`.cursorrules` §1 запрещает прямой `fetch`
к провайдерам из сервисов).

`text-embedding-3-small` подтверждён живым вызовом — ровно 1536 значений, что
соответствует типу колонки. Размерность проверяется на каждом ответе: колонка и
так отклонит вектор другой длины, но с невнятной ошибкой БД посреди вставки
пачки, часть которой уже записана.

Без ключа деградация честная, а не имитация: загрузка отвечает
`503 EMBEDDINGS_UNAVAILABLE` **до** создания документа (проверено — мусорных
строк не появляется), поиск возвращает пустой результат вместо ошибки, чтобы
отсутствие базы знаний не ломало сам вызов модели, а интерфейс показывает
предупреждение до попытки загрузки.

**Чанкование.** 1000–1500 символов с перекрытием 200, разрез ищется по границе
абзаца, затем предложения, затем пробела. Разрез посреди предложения ухудшает
поиск: фрагмент теряет подлежащее или отрицание, и его вектор перестаёт
соответствовать смыслу. Перекрытие нужно потому, что ответ может лежать на стыке.

**Порог отсечения подобран по замерам, а не назначен.** Первоначальные 0.6
отсекали валидный вопрос — агент отвечал бы «в документах ничего нет» при наличии
прямого ответа. Измерено на реальном регламенте:

| Вопрос | Расстояние | |
|---|---|---|
| гарантия на ремонт | 0.35 | по теме |
| стоимость диагностики | 0.49 | по теме |
| срок возврата денег | 0.65 | по теме, формулировка расходится с текстом |
| погода в Москве | 0.84 | не по теме |
| рецепт борща | 0.90 | не по теме |

Итоговое значение 0.75 лежит в разрыве между 0.65 и 0.84. Порог обязателен: без
него поиск всегда возвращает четыре фрагмента, и модель получала бы случайный
текст как «найденное в документах» — прямой путь к уверенным выдумкам.

**Загрузка файлов.** txt, md, docx, pdf; предел 10 МБ. Тип определяется по
расширению, а не по MIME из запроса: браузеры присылают
`application/octet-stream` для docx. Обрезанный по лимиту файл отклоняется
(`truncated`), иначе в базу попал бы неполный документ, выглядящий как успешно
загруженный. Нулевой байт вырезается — PostgreSQL отклоняет его в `TEXT`, а в pdf
он встречается.

**Интерфейс.** Две вкладки на странице агента, а не в модальном окне настроек: и
документ, и привязка требуют существующего `agentId`, поэтому в окне создания эти
разделы показывали бы органы управления, которые ничего не делают до первого
сохранения.

Привязка каналов сохраняется целиком (PUT со списком), а не по одной: интерфейс
отправляет итоговое состояние чекбоксов, и вычисление разницы на клиенте
расходилось бы при редактировании из двух вкладок. Замена выполняется одной
транзакцией — между двумя отдельными запросами агент оказался бы без каналов.

**Проверено в браузере** на локальном стеке: обе вкладки открываются, документ
загружается текстом (`1 фрагмент · 396 Б`) и файлом (txt и docx, текст из docx
извлечён), список показывает статусы, неподдерживаемый `.exe` отклоняется с
`400 UNSUPPORTED_DOCUMENT_TYPE`, привязка канала сохраняется и снимается, ошибок
в консоли нет.

**Тесты:** +34 (111 всего). `knowledge-text.test.ts` (12) — чанкование без БД и
сети, включая защиту от зацикливания на тексте без пробелов.
`knowledge-base.test.ts` (22) — размерность вектора, RLS на всех трёх таблицах,
каскады (документ → фрагменты, агент → база знаний, аккаунт → привязка),
ранжирование, права и гейт модуля. Провайдер подменён детерминированной
заглушкой: живой вызов означал бы зависимость от внешней сети и платный трафик в
каждом прогоне.

**Найдено тестом:** `GET /agents/:id/knowledge` для чужого или несуществующего
агента отвечал `200` с пустым списком. Данные не утекали, но интерфейс по
неверному URL показывал бы «база знаний пуста» вместо «агент не найден», а
поведение расходилось с `GET /agents/:id`. Добавлена проверка существования
агента.

### Fixed — семь находок код-ревью этой же итерации

Ревью изменений, описанных ниже, нашло семь проблем; четыре из них внесли или
закрепили сами эти изменения.

**1. Тестовый харнесс менял пароль рабочей роли `app_user`.** `CREATE ROLE` и
`ALTER ROLE` — операции уровня **кластера**, а не базы, и харнесс безусловно
выполнял `ALTER ROLE app_user PASSWORD '<тестовый>'`. Проверено: роль на машине
разработчика существует, и прогон тестов её пароль перезаписывал — локальная или
рабочая база на том же кластере теряла доступ. Тесты переведены на отдельную
роль `getvoxly_test_app_user`; подстановка `app_user` через `TEST_APP_ROLE`
отклоняется явной проверкой (проверено — прогон падает с внятным сообщением).
Попутно добавлен `NOINHERIT`: миграция `0002` задаёт его рабочей роли, и без
него тест проверял роль с иным набором прав, чем на проде.

**2. Пустой телефон ломал вход (регрессия резолва по e-mail).** Новый
`resolveLoginTarget` оборачивает колонку в `coalesce(u.phone, '')`, поэтому для
`phone IS NULL` возвращается пустая строка, а `??` на строку не реагирует —
заглушка не подставлялась. Все такие сессии делили ключ `''`. Проверено в SQL:
прежний запрос отдавал `NULL`, новый `''`. Проверка переведена на длину строки.

**3. Гашение прежних сессий входа ключевалось телефоном.** Остаток той же
проблемы, что исправлял `M0.12.6`: адресат резолвится по e-mail, а supersede-UPDATE
матчил по `phone`, который уникален только внутри арендатора. Сотрудник компании B
гасил непогашенную сессию входа однофамильца из компании A — её код перестал бы
работать. Ключом стал `user_id` всюду, где пользователь известен (`login` и
`link`); `register` остаётся на телефоне, там пользователя ещё нет.

Заодно `consumeVerifiedIn` сверяет владельца по `user_id`, а не по номеру: это
строже (идентификатор уникален глобально) и снимает отказ у пользователя без
телефона, у которого в сессии стоит заглушка.

**4. Очистка `refresh_tokens` не ограничивала рост таблицы.** `issueTokens` пишет
`replaced_by` **старой** строке, указывая на новую, поэтому условие
`NOT EXISTS (child.replaced_by = t.id)` истинно только для головы цепочки, а
`NOT EXISTS` вычисляется по снимку начала оператора и каскада не даёт: снималось
одно звено за прогон. При ротации раз в 15 минут это ~96 новых строк в сутки
против одной удаляемой — таблица, которую сервис должен ограничивать,
продолжала расти. Теперь ссылки разрываются (`replaced_by = NULL`) и вся
просроченная цепочка удаляется в одной транзакции. `ON DELETE CASCADE` по-прежнему
не подходит: он снёс бы вместе со старым звеном все свежие, включая действующую
сессию. Тест переписан с «одно звено за прогон» на «цепочка из четырёх исчезает
за один», плюс проверка, что действующий токен со ссылкой из просроченного
остаётся.

**5. Сброс пароля мог попасть в удалённую строку.** `PasswordResetService.request`
не был переведён на новый `activeUserPredicate`. `idx_users_tenant_email_active`
частичный (`WHERE deleted_at IS NULL`), поэтому увольнение с повторным
приглашением того же адреса законно оставляет старую удалённую строку рядом с
новой живой, а `ORDER BY created_at LIMIT 1` выбирал удалённую: письмо приходило,
ссылка работала, пароль менялся у мёртвой строки, а настоящий аккаунт оставался с
прежним при уже погашенной ссылке. Тот же запрос матчил и приглашённого с
`password_hash IS NULL`.

**6. Ассерт изоляции допускал код, означающий дефект.** `expect([404, 200])` —
`200` маршрут возвращает только когда удаление действительно произошло и у
контакта были связанные сделки, то есть ровно при межарендном удалении, которое
тест запрещает. Ассерт не мог упасть; заменён на строгий `404`.

**7. Комментарий обещал больше, чем сделано.** Заглушка телефона скрывает
личность в хранимой строке, но форма ответа `/auth/code/request` всё ещё
различима: адрес с привязанным ботом отвечает `delivered: true, deep_link: null`,
неизвестный — `delivered: false` со ссылкой. Комментарий приведён к факту, а
остаточный оракул зафиксирован как известный с описанием того, что потребовало бы
его устранение.

**Найдено при исправлении:** лимит 5/мин на `/auth/forgot-password` считается по
IP, а все инъекции идут с `127.0.0.1`, поэтому шестой запрос к эндпоинту получал
`429` и падал не тот тест, который лимит исчерпал. Добавлен
`uniqueRemoteAddress()` — разные адреса вместо повышения лимита в тестовой
конфигурации: лимит часть поведения, и подменять его значит проверять не то, что
работает на проде.

Тестов стало 77 (было 72): пять новых закрывают исправленные регрессии.

### Security — счётчик попыток кода не работал вовсе (найдено новыми тестами)

Самый серьёзный итог этой итерации, и он не был запланирован — его вскрыли первые
же интеграционные тесты.

`verifyCode`, `verifyOtp` и `refreshToken` выполняли записи-«штрафы» внутри
транзакции, а затем бросали из её тела исключение. `transaction()` в этом случае
делает `ROLLBACK`, поэтому записи не сохранялись:

1. **Ограничение попыток кода отсутствовало.** `attempts = attempts + 1`
   откатывался вместе с ошибкой «Неверный код», счётчик навсегда оставался на
   нуле, и шестизначный код можно было подбирать без ограничения — лимит
   `OTP_MAX_ATTEMPTS` не срабатывал никогда. Тест ожидал `429` на попытке после
   исчерпанных, получал `200`.
2. **Утечка refresh-токена не приводила к отзыву сессий.** Повторное
   предъявление отозванного токена должно гасить всю семью (эта ветка и написана
   ради обнаружения кражи), но `UPDATE ... revoked_at` откатывался, и все
   остальные сессии пользователя продолжали работать. Оставался лишь текст
   ошибки.
3. Гашение исчерпанной и просроченной сессии не сохранялось, поэтому строка
   продолжала считаться действующей.

Исправление одинаково в трёх местах: исход покидает транзакцию **значением**
(размеченное объединение `VerifyCodeOutcome` / `VerifyOtpOutcome` /
`RefreshOutcome`), а исключение формируется вызывающим уже после коммита.
`FOR UPDATE` сохранён — запись идёт в той же транзакции, что и чтение под
блокировкой, поэтому параллельные проверки по-прежнему сериализуются. Вынести
инкремент за транзакцию было бы хуже: два одновременных запроса прочитали бы
одно значение и записали одно и то же.

### Added — интеграционные тесты: 72 теста, 4 файла (M6.3.3)

**Почему это было первым приоритетом.** Тестов в `backend/` не существовало (0
файлов `*.test.ts`), каждая итерация проверялась одноразовыми скриптами, которые
затем удалялись. Регрессия auth-потока не ловилась автоматически — и, как
показано выше, две дыры в нём уже существовали.

Vitest 2.1.9, `app.inject()` вместо Supertest: инъекция проходит полный конвейер
Fastify (хуки, схемы, обработчик ошибок), поэтому реальный сокет ничего не
добавляет, а отсутствие порта снимает вопрос его занятости.

**База поднимается под `app_user`, а не под суперпользователем.** Это не
формальность: политики объявлены с `FORCE ROW LEVEL SECURITY`, но суперпользователь
обходит их через `rolbypassrls`, поэтому тесты изоляции под `postgres` проходили
бы независимо от того, работает ли изоляция. Схема применяется из `schema.sql`
целиком, а не прогоном миграций: миграции `0001`–`0014` писались как заплатки к
работающему проду, а `schema.sql` описывает чистую установку.

- `auth.test.ts` (34) — вход по паролю, второй фактор, регистрация, ротация
  refresh, восстановление пароля, вебхуки, гейт аутентификации.
- `invite.test.ts` (16) — приглашения, активация, права по роли, мягкое удаление
  сотрудника с немедленным закрытием доступа.
- `tenant-isolation.test.ts` (12) — RLS на чтение **и** на запись, гейт модулей,
  права внутри арендатора.
- `auth-maintenance.test.ts` (10) — очистка: и что удаляется, и что сохраняется.

`pool: "forks"` с `singleFork`: файлы делят одну физическую БД, параллельные
воркеры чистили бы таблицы друг у друга, и падения выглядели бы как флаки.

### Fixed — адресат кода второго фактора резолвился по телефону (M0.12.6)

`UNIQUE (tenant_id, phone)` допускает один номер у сотрудников разных компаний, а
прежний резолв брал первую строку с этим номером по `created_at` среди **всех**
арендаторов. При совпадении номера код входа уходил в чат чужого аккаунта, а его
владелец получал сообщение о входе, которого не совершал.

Резолв переведён на e-mail, и адресат читается из той же строки `users`, что и
телефон, — «телефон одного, чат другого» стало невозможно по построению. Отбор
совпадает с выборками входа через общий `activeUserPredicate()`: прежде условия
жили в двух файлах независимо, и удалённый либо ещё не активированный однофамилец
перехватывал выборку, а войти всё равно не мог.

Попутно закрыт смежный дефект: `register` больше не переиспользует существующие
привязки. Учётной записи ещё нет, законной привязки быть не может, а прежний путь
был тупиковым и без атаки — `idx_users_telegram_chat_id` уникален, поэтому
перенос чужого чата на создаваемого владельца завершался
`TELEGRAM_ALREADY_LINKED` уже после погашения кода.

### Fixed — неудачная доставка после /start оставляла код-призрак (M0.12.7)

Сбой отправки сразу после `/start` сбрасывал только `delivered_at`, оставляя
`code_hash` заполненным при уже погашенном deep-link токене. Последствия
двойные: `verifyCode` видел непустой хеш и вместо честного `CODE_NOT_DELIVERED`
списывал попытки за код, которого пользователь не получал (пять таких попыток
гасили сессию целиком), а повторное нажатие «Start» ничего не находило — токен
был снят.

Шаг привязки откатывается целиком, и токен возвращается **тот же**: ссылка,
показанная в браузере, должна продолжать работать.

### Fixed — ошибка в форме регистрации расходовала код (M0.12.8)

`/auth/register` гасил подтверждённую сессию до вставок, поэтому любая
последующая ошибка (`SLUG_TAKEN`, занятый e-mail, занятый Telegram) оставляла код
израсходованным: чтобы исправить одно поле, пользователь был обязан запросить
новый код и снова открыть бота.

Гашение передано внутрь транзакции создания арендатора (`consumeVerifiedIn(tx)`),
поэтому при ошибке оно откатывается вместе с ней. Защита от повторного
использования не ослабла: `FOR UPDATE` на строке сессии сериализует две
одновременные регистрации по одному коду, и второй достаётся «Код уже
использован», а не второй арендатор. Проверено тестом: неудачная попытка с
занятым поддоменом, затем успешная — тем же кодом.

### Security — время ответа /auth/forgot-password выдавало существование адреса (M0.12.11)

Тело ответа было одинаковым и раньше, а время — нет: для известного адреса
запрос ждал SMTP-обмен (сотни миллисекунд у внешнего провайдера, секунды таймаута
при недоступности), для неизвестного возвращался сразу. Разница измерима с
клиента, поэтому единый текст ничего не скрывал.

Отправка больше не ожидается. Разрыв устранён не полностью — известный адрес
по-прежнему выполняет транзакцию записи токена, это единицы миллисекунд против
одного `SELECT`; убран именно сетевой обмен с внешним сервисом. Полное
выравнивание потребовало бы фиктивных записей для неизвестных адресов, то есть
роста таблицы от чужого перебора.

### Added — очистка просроченных строк аутентификации (M0.8.12)

Четыре таблицы росли без ограничения: ни одна строка в них не удалялась никогда —
код, сессия и ссылка восстановления только помечались `consumed_at`, а
refresh-токен `revoked_at`. Объём растёт линейно от трафика: строка на каждую
попытку входа и на каждое обновление токена.

Не BullMQ, хотя `.cursorrules` §8 называет его для фоновых задач: Redis в
развёрнутом стеке нет (три контейнера), и очередь пришлось бы вводить вместе с
новым сервисом ради одной периодической задачи. Работа идемпотентна, повторный
или пропущенный запуск ничего не портит, поэтому достаточно расписания в процессе
API.

Сроки хранения разные и не нулевые:

- `otp_codes`, `auth_sessions` — 1 день. Удалив просроченный код немедленно,
  сервер отвечал бы «Неверный код» вместо «Срок действия истёк», а это разные
  указания пользователю.
- `password_reset_tokens` — 7 дней: `requested_ip` в них единственный след того,
  кто запрашивал восстановление.
- `refresh_tokens` — 30 дней: слишком ранняя очистка превратила бы кражу токена в
  обычный «Invalid refresh token» без отзыва остальных сессий.
- Приглашения: снимается **только токен**, строка `users` остаётся. Она занимает
  место в тарифе и видна администратору со статусом «Приглашён»; молчаливое
  исчезновение сотрудника и уменьшение счёта — решение администратора, а не задачи
  обслуживания.

`refresh_tokens.replaced_by` ссылается на ту же таблицу без `ON DELETE`, поэтому
удаляются только звенья, на которые никто не ссылается: цепочка ротации
разбирается с хвоста за несколько прогонов. Каскад был бы неверен — он снёс бы
вместе со старым звеном все свежие, включая действующую сессию.

### Fixed — цикл перезагрузок при работе на localhost (M0.13.15)

**Прежняя формулировка задачи была неверной.** Она указывала на cookie с
`Domain=.getvoxly.ru`, которая «не ставится на localhost». Проверено в браузере:
cookie ставится корректно, `cookieDomainAttribute()` опускает `Domain` для
однометочного хоста и для IP-адреса, оба значения читаются обратно.

Настоящая причина — навигация. `TenantPortalGuard` сравнивал
`currentTenantSlug() !== tenantSlug`, а на localhost первое всегда `null`:
однометочный хост по построению не может быть портулом арендатора. Условие
срабатывало, и гейт присваивал `window.location.href = tenantPortalUrl(...)`,
который в таких окружениях возвращает **относительный путь текущей страницы** —
`slug.localhost` не разрешается в DNS (проверено, `ENOTFOUND`). Полная
перезагрузка на тот же адрес, снова тот же вывод, и так по кругу. Восстановление
сессии повторялось на каждой итерации — отсюда наблюдавшийся «цикл
`/auth/refresh`», хотя каждый вызов отвечал `200`. Ломала навигация, а не сессия.

Решение вынесено в `shouldRedirectToOwnPortal()` — единый источник, учитывающий
`tenantHostsSupported()`. Прежде условие было записано в трёх местах
(`TenantPortalGuard`, `LoginForm`, `PhoneOtpAuth`) и во всех трёх не учитывало
окружения без персональных хостов.

**Проверено в браузере локально** (Next dev + Fastify + PostgreSQL с RLS под
`app_user`): `/crm/contacts` открывается за один `/auth/refresh` вместо
бесконечной серии, сайдбар и права отрисованы, пустое состояние контактов на
месте.

### Fixed — кадрирование аватара: изображение сжималось по горизонтали (M0.14.8)

**Найденная причина.** Preflight Tailwind объявляет `img { max-width: 100% }`, и
это правило перебивало инлайновую ширину: у тестового снимка 900×400 при зуме 1
изображение рисовалось шириной 288 px вместо 648 по расчёту. Проверено в браузере —
`inlineStyle.width: 842.4px` против `computed.width: 288px`. Пропорции ломались, а
перетаскивание выглядело неработающим, потому что картинка была не того размера, из
которого исходила математика.

**Второй дефект, вскрытый замерами.** Ограничение рамки считалось по формуле
`min(width, height) / zoom` с одинаковым пределом по обеим осям. Для снимка 900×400
это давало по вертикали диапазон нулевой ширины: центр «прилипал» к середине, и
вертикальное перетаскивание не работало вовсе. Замер показывал невозможную
комбинацию `gapTop: -432` и `gapBottom: -432` при рамке 288 px.

- `maxWidth`/`maxHeight: "none"` на изображении.
- Ограничение переведено на семантику «cover» с независимым расчётом по каждой
  оси: короткая сторона всегда заполняет рамку целиком, двигать можно вдоль
  длинной. Если по оси изображение короче рамки, центр фиксируется по середине —
  попытка поджать к краю втянула бы в кадр пустоту.
- Зум сохраняет точку фокуса и поджимается **в одном обновлении** со сменой
  масштаба. Прежде поджатие выполнялось отдельным `useEffect` после рендера, и кадр
  успевал мигнуть с пустым фоном по краю.
- `displayScale` стал общим для отрисовки и обработчика перетаскивания: раньше это
  были два независимых выражения, и картинка могла отставать от курсора.
- Колесо мыши масштабирует множителем, а не сложением: при большом приближении
  фиксированный шаг почти не давал эффекта, при малом проскакивал предел.

**Проверено в браузере на продакшене** (снимок 900×400 с сеткой): базовый рендер
648×288 без пустого фона; перетаскивание на 120 px сдвигает изображение ровно на
120 px; далёкое перетаскивание упирается в границу (`gapL: 0`); при переборе зума
1 → 4 → 1 → 2.2 → 3 точка фокуса сохраняется, а худший зазор остаётся ≤ 0, то есть
пустой фон в кадр не попадает. Итоговый файл — WebP **ровно 256×256**, 918 байт
(измерено разбором заголовка VP8X из БД).

### Changed — AI-агенты: реальные данные вместо моков (M4.1.11, M4.2.1, M4.2.3)

**Что было.** Список агентов жил в `useState(MOCK_BOTS)`: карточки «Помощник по
продажам», «Статус ремонта» и ещё одна были захардкожены в
`lib/ai-bots/mock-ai-bots.ts`, показывались одинаково всем арендаторам и исчезали
при перезагрузке. Создание агента «работало» до F5 — выглядело как сохранение, но им
не было. Второй экран настройки (`/settings/ai`) правил ещё один захардкоженный
агент из `marketplace-data.ts`.

**Что стало.** Миграция `0014` добавила `ai_agents` под RLS; список и страница
агента читают данные через `use-ai-agents.ts` (TanStack Query). Удалены
`mock-ai-bots.ts`, `use-bots.ts`, `MOCK_AI_AGENTS` и экран `/settings/ai` — ссылка в
хабе настроек теперь ведёт в модуль, где живут сами агенты.

Пустое состояние: «У вас пока нет AI-агентов» с кнопкой «Создать AI-агента». Панель
поиска и фильтров скрывается, пока агентов нет: элементы управления над пустым
списком выглядят как сбой загрузки.

Заготовки промптов сохранены отдельным справочником
(`lib/ai-bots/prompt-templates.ts`) и переписаны по-русски. Это не моки агентов:
пустое поле промпта требовало бы от пользователя знания структуры. Переменные
извлекаются из текста шаблона, а не перечисляются рядом — заданный руками список
расходится с телом при первой правке.

Пробный чат остался на локальной имитации потока (ключей LLM нет), но над ним
появилось предупреждение: ответы формируются в браузере, модель не вызывается,
баланс не расходуется. Показывать выдуманные ответы как настоящие было бы обманом.

### Added — баланс ИИ и наценка на токены (M4.2.11, M4.2.12)

**Почему баланс в деньгах, а не в токенах.** Существующая
`tenants.ai_tokens_balance` хранит остаток в штуках токенов, но цена 1000 токенов
различается между моделями в десятки раз (DeepSeek 11 копеек против Opus 810).
«Остаток 200 000 токенов» не отвечает на вопрос, надолго ли его хватит. Введена
`ai_balance_kopecks`; старая колонка помечена устаревшей и оставлена — на неё
ссылаются платформенные экраны и контракт `03_04`.

Суммы — целые копейки (`BIGINT`). `NUMERIC` с плавающей точкой недопустим:
`0.1 + 0.2 ≠ 0.3`, и остаток со временем расходился бы с суммой операций.

- `/settings/billing` разделён на два блока: «Абонентская плата» (модули и каналы) и
  «Баланс ИИ (токены)». В одном блоке было непонятно, почему при «к оплате 1500 ₽»
  списывают ещё и за токены.
- Виджет баланса: текущая сумма, оценка остатка в токенах, расход за месяц и число
  запросов, кнопка пополнения с суммами 500 / 1000 / 5000 ₽. При остатке ниже 500 ₽
  сумма подсвечивается и появляется предупреждение.
- `ai-pricing.ts` — единственное место, где токены превращаются в деньги. Каталог
  цен на сервере, потому что цена служит основанием для списания. Округление вверх
  на итоговой сумме, а не на промежуточных: иначе тысячи вызовов по 0.4 копейки
  списывались бы как ноль.
- `ai_usage_log` хранит **и** себестоимость, **и** списанную сумму: наценку могли
  изменить после вызова, и пересчёт задним числом дал бы неверную маржу.
- Наценка (`ai_markup_percent`, по умолчанию 30 %) правится в `/admin/tenants`
  на месте, без диалога. Диапазон −100…1000 % проверяется в Zod **и** `CHECK` в
  БД: запрос можно отправить минуя интерфейс. Отрицательная допустима как скидка,
  ниже −100 % расход пополнял бы баланс.
- Инкремент баланса выполняется в БД (`ai_balance_kopecks + $2`), а не чтением и
  записью в приложении: два одновременных пополнения потеряли бы одно.
- Пополнение зачисляется напрямую и пишется в `ai_balance_topups` как `manual`:
  платёжного провайдера нет, и интерфейс говорит это прямо.

Права разделены: агенты — `ai_bots:read` / `ai_bots:configure`, баланс —
`billing:manage`. Настройка ботов не должна давать право пополнять счёт. Баланс не
закрыт гейтом модуля: он виден в биллинге и при отключённом `ai_bots`, иначе
арендатор не увидел бы, за что с него списали.

**Проверено на продакшене:** пополнение через интерфейс 1000 → 1500 ₽ с
пересчётом оценки токенов; наценка 42 % сохранилась на сервере, значение 9999 %
отклонено с возвратом прежнего; список агентов пуст без моков; созданный через API
агент отображается, дубликат имени в другом регистре отклонён (409).

### Fixed — три дефекта, найденных при проверке

1. **`NaN%` в шкале расхода агента.** Лимит токенов на агента заменён общим
   балансом, `tokens_limit` стал равен 0, и деление на ноль давало `NaN` в карточке
   и в статистике. Шкала показывается только при наличии лимита, иначе выводится
   просто израсходованное число.
2. **`inconsistent types deduced for parameter $1` (42P08) при пополнении.** Один
   параметр подставлялся и в `tenant_id` (uuid), и в `entity_id` (text) журнала
   аудита. Каст на одной позиции не помогает — id передаётся отдельными
   параметрами.
3. **`404` на только что созданного агента.** Чтение шло внутри транзакции, а
   `getAgent` берёт из пула другое соединение и не видел ещё не зафиксированную
   строку. Чтение вынесено за границу транзакции.

### Ops — инцидент: диск заполнен, PostgreSQL в аварийном восстановлении

При деплое база вошла в crash-loop: `PANIC: could not write to file
"pg_logical/replorigin_checkpoint.tmp": No space left on device`. Вход в систему
отвечал `500`, `/health` — `database: down`.

Причина — мои же пересборки образов с `--no-cache` в этой и предыдущих итерациях:
194 «висячих» образа заняли 56.8 ГБ, диск заполнился на 100 %. Удалены **только**
untagged-образы (`docker image prune -f`, ни один не использовался контейнерами),
освобождено 62 ГБ, занято стало 30 %.

После перезапуска БД целостность проверена: 14 миграций, 3 арендатора,
пользователи, установленные модули, созданные агент и пополнение — всё на месте.
Перед миграцией `0014` снят дамп (`backup-before-0014.sql`).

Вывод на будущее: `--no-cache` при каждой сборке на этой машине недопустим —
нужен `docker image prune` в процедуре деплоя.

### Docs

- Новый контракт `03_07_AI_API.md`: агенты, баланс, тарификация, наценка.
- `01_02_DATABASE_SCHEMA.md`: блок «ИИ: агенты, баланс, расход»; число таблиц
  приведено к фактическому (37), RLS — к 23 таблицам.
- `00_INDEX.md`: добавлен `03_07`, снята пометка «контракта AI нет».

---

### Added — Telegram: подключение реальных пользовательских аккаунтов через MTProto (M7.5.3)

**Что изменилось по сути.** Канал Telegram перестал быть записью в таблице:
пользователь подключает свой аккаунт по коду из приложения, включая облачный
пароль. Проверено на живом Telegram — аккаунт `@genadich_agency` подключён,
сохранённая сессия отвечает `alive: true`.

**Библиотека и её фактический API.** Установлен `telegram` (GramJS) 2.26.22.
Задание называет `client.signIn({ ... })` — такого метода в этой версии нет
(сверено по типам). Ближайший `client.signInUser()` принимает колбэки
(`phoneCode: () => Promise<string>`) и рассчитан на интерактивный CLI, который
ждёт ввода в том же процессе. HTTP-обмен разорван на два запроса, живого стека
между ними нет, поэтому использованы низкоуровневые `Api.auth.SignIn` и
`Api.auth.CheckPassword`, а 2FA считается через SRP-помощник `computeCheck`.

**Состояние между шагами хранится в БД, а не в памяти.** MTProto привязывает
`phone_code_hash` к auth_key конкретного соединения: новый клиент с пустой
сессией получает `PHONE_CODE_INVALID` на верный код. Миграция
`0013_telegram_mtproto.sql` добавляет `telegram_auth_sessions` под RLS с TTL
10 минут, лимитом 5 попыток и признаком `requires_2fa`. Память процесса не
подходит — контейнер перезапускается; Redis в проекте нет.

**Шифрование секретов сделано сразу, а не отложено (закрывает `M7.5.4`).**
Сохранённая StringSession — это полный доступ к аккаунту Telegram: чтение всех
личных чатов и отправка от имени владельца. Дампа БД или резервной копии
достаточно, чтобы получить чужие переписки, а RLS от этого не защищает — она
ограничивает запросы приложения, а не доступ к файлам базы. Хранить такое
открытым текстом было бы несоразмерно риску, поэтому
`services/credentials-cipher.ts`: AES-256-GCM, конверт
`v1:<iv>:<tag>:<ciphertext>`. GCM, а не CBC — подмена значения в БД
обнаруживается при расшифровке. Ключ `CREDENTIALS_ENCRYPTION_KEY` обязателен,
когда включён MTProto (проверка в `config/env.ts`), принимается hex и base64.
Шифруется и незавершённая сессия: в ней уже есть auth_key соединения.

**API.** `POST /api/v1/integrations/telegram/auth/send-code` и `/auth/sign-in`
под `tenant:admin` + установленным модулем `telegram`.

- `phone`, `phoneCodeHash` и `name` во втором запросе **не принимаются**, хотя
  задание их перечисляет: они сохранены на первом шаге. Иначе подменой полей
  можно было бы завершить подключение под чужим номером, а `phoneCodeHash` от
  другой сессии сломал бы вход.
- Запрос пароля возвращается как `200` с `status: "password_required"`: код уже
  принят, это следующий шаг мастера, а не ошибка ввода. Задание допускает 400 или
  200.
- Пароль отправляется тем же маршрутом без кода — код одноразовый, повторный
  `auth.SignIn` Telegram отклоняет. Ветвление идёт по `requires_2fa` из сессии.
- Ошибки протокола переведены в человеческие тексты: `FLOOD_WAIT_120` →
  «повторите через 2 мин», `PHONE_CODE_INVALID` → «Неверный код из Telegram».
  Попытку расходуют только ошибки ввода — сбои сети не приближают к блокировке.
- `POST /accounts/:id/check` проверяет живость сессии: пользователь может отозвать
  сеанс в Telegram, и подключение продолжало бы выглядеть активным.
- Ручное создание Telegram-аккаунта через общий CRUD каналов теперь отклоняется
  (`400 CHANNEL_REQUIRES_AUTH_FLOW`): запись без сессии выглядела бы подключённой,
  не работала и занимала место по тарифу.

**Мастер подключения.** Три шага в одном окне: телефон с маской ввода
(`89855014040` → `+7 985 501 40 40`) → код с таймером повторной отправки 60 с →
облачный пароль через существующий `PasswordField`. Шаг 2FA появляется только
когда Telegram его запросил, вместе с подсказкой к паролю. Предупреждение о том,
что CRM получит доступ к переписке, показывается **до** ввода номера, а не после
подключения.

Фейковая тестовая запись бота удалена из списка.

**Сеть.** Проверено с сервера до написания кода: Telegram DC доступны напрямую
(DC1, DC2, тестовый DC — 443 открыт), присланный SOCKS5 отклоняет соединение,
поэтому прокси не подключался.

### Fixed — автозаполнение браузера подставляло чужие данные в мастер Telegram

Обнаружено при проверке в браузере: Chrome заполнил поля своими сохранёнными для
сайта значениями — в «Название подключения» попало `985`, а в поле облачного
пароля 2FA подставился пароль от CRM, после чего форма отправилась. Поля получили
`autoComplete="off"`.

Для телефона это тоже `off`, а не `tel`: подключается аккаунт Telegram, который
обычно не совпадает с номером профиля в CRM, и браузер подставлял туда номер
владельца — код ушёл бы на другой телефон.

### Docs

- `03_06_CHANNELS_API.md`: раздел MTProto — почему два запроса, зачем состояние в
  БД, таблица кодов ошибок, что сохраняется в `channel_accounts`.
- Раздел о хранении секретов переписан: шифрование реализовано, вместо описания
  открытого хранения.

---

### Added — разделы каналов связи в сайдбаре и страницы интеграций (M7.5)

**Задача.** Связать девять модулей маркетплейса с пунктами сайдбара и завести
страницы интеграций для пяти каналов.

**Расхождение с заданием, выясненное до написания кода.** В задании слаги каналов
указаны с префиксом: `integration_telegram`, `integration_whatsapp` и так далее.
В БД их нет — проверено на живой базе: `marketplace_modules` содержит
`telegram`, `whatsapp`, `max`, `avito`, `instagram`, и эти же значения лежат в
`installed_modules` у трёх арендаторов (21 строка) и в `entity_id` журнала
`tenant_audit_log`, по которому определяется, начислялся ли пробный период.

Взяты слаги из БД, а не из задания: переименование потребовало бы миграции данных
в трёх таблицах, а категория `integration` в каталоге уже отделяет каналы от
прочих модулей — префикс в слаге не добавил бы информации. Тот же довод, по
которому `ai_bots` не стал `ai_agents`. Если бы код пошёл по заданию,
`requireModule` искал бы `integration_telegram` в списке, где лежит `telegram`, и
каждый канал отвечал бы «модуль не установлен».

**Найденная причина, по которой каналы не могли появиться в меню.** Список
модулей существовал в трёх местах независимо: `ModuleSlug` (три слага),
`marketplace.types.ts` (девять) и фильтр в `use-auth.tsx`, где три слага были
перечислены вручную. Маркетплейс каналы продавал, а `requireModule` и `<Guard>` о
них не знали. Добавить пункт в сайдбар было недостаточно: `tenant.installedModules`
никогда не содержал каналов, и `<Guard requiredModule="telegram">` показывал бы
«Модуль отключён» при подключённом канале.

- `MODULE_SLUGS` / `CHANNEL_SLUGS` в `types/index.ts` — единый источник на
  бэкенде; `moduleSlugSchema` маркетплейса собирается из него, а не перечисляет
  слаги заново.
- Фильтр в `use-auth.tsx` переведён на `isModuleSlug` вместо трёх сравнений.
- `lib/modules/registry.ts` — реестр «слаг → маршрут, иконка, подпись, право».
  Прежде эта связь жила внутри `Sidebar.tsx`; теперь новый модуль добавляется
  одной записью, а не правкой сайдбара, страницы и гейта по отдельности.

**Сайдбар.** Девять модулей связаны с пунктами меню. Каналы вынесены в отдельный
блок «Каналы связи» с заголовком, как «Управление платформой»: их до пяти, и в
общем списке они вытеснили бы разделы CRM за пределы экрана. Заголовок блока
появляется только когда подключён хотя бы один канал.

Пункт теперь требует **и** установленного модуля, **и** права на раздел. Прежде
проверялась только установка, поэтому менеджер видел «Финансы», проходил по ссылке
и получал заглушку «нет доступа». `tenant:admin` трактуется как надмножество —
так же, как в `useHasPermission` и в `requirePermission` на сервере.

Разметка ссылки вынесена в `SidebarLink`: тот же блок нужен трём спискам, и
четвёртая копия для каналов разошлась бы с остальными при первой правке стилей.

**Хранение подключений.** Миграция `0012_channel_accounts.sql`: одна таблица на
все пять каналов под RLS, мягкое удаление, частичный уникальный индекс на
`(tenant_id, channel, external_id) WHERE deleted_at IS NULL` — повторная привязка
означала бы двойную доставку сообщений и двойной счёт, но удалённое подключение не
должно мешать привязать аккаунт снова.

Одна таблица, а не пять: набор полей у каналов совпадает, различается только
способ авторизации, который лежит в `credentials JSONB`. Следствие — очистка
данных при отключении модуля обязана фильтровать по `channel`
(`ModuleDataService.channelFilter`), иначе отключение Telegram скрыло бы и
аккаунты WhatsApp. Добавлено во все три метода: `preview`, `softDelete`, `restore`.

**API.** `GET/POST/PATCH/DELETE /api/v1/channels/:channel/accounts` под
`tenant:admin`. Новый гейт `requireModuleFromParam`: пять каналов обслуживаются
одной группой роутов, поэтому слаг известен только в момент запроса. Неизвестный
слаг даёт `404`, а не `403 MODULE_NOT_INSTALLED` — иначе опечатка в URL выглядела
бы как отключённый модуль. Право проверяется до установки модуля, иначе рядовой
сотрудник по URL узнавал бы состав модулей арендатора.

Лимит подключений сверяется с оплаченным `quantity` (`409
CHANNEL_LIMIT_REACHED`). Проверка на сервере, а не только в интерфейсе: число
аккаунтов — тарифная величина, и запрос можно отправить минуя UI, получив пять
подключений по цене одного. В интерфейсе кнопка при исчерпанном лимите
скрывается, а не блокируется, и вместо неё показывается ссылка в маркетплейс.

`credentials` наружу не отдаётся: в выборках вместо колонки идёт признак
`(credentials <> '{}') AS has_credentials`. Клиенту нужен только факт
заполненности, а попадание токенов в ответ означало бы утечку при первом же
логировании запроса на клиенте.

**Страницы.** Один динамический маршрут `/integrations/[channel]` на пять
каналов: различаются только название, иконка и подсказка идентификатора, а они уже
в реестре. Шапка со статусом, бейджем пробного периода и счётчиком «N из M
аккаунтов по тарифу»; таблица подключений со статусом соединения и датой привязки;
модальное окно подключения на React Hook Form + Zod.

Состояние `pending` («Требуется авторизация») отделено от `error` («Ошибка
соединения»): аккаунт создан, но не авторизован — это исходное состояние, а не
сбой. Модальное окно и пустое состояние прямо говорят, что обмен сообщениями
заработает после подключения транспорта, — обещать работающий канал было бы
неправдой.

`/integrations` добавлен в `PROTECTED_PREFIXES` middleware: `<Guard>` живёт в
браузере и не заменяет проверку сессии до рендера.

### Fixed — битые ссылки быстрых действий

Три пункта меню «Создать» в шапке вели на несуществующие маршруты:
`/deals/new`, `/modules/service-center/new`, `/modules/ai-bots/new` — ни одного
такого маршрута в приложении нет, все три давали 404. Заменены на `/crm/deals`,
`/repairs?create=1` (параметр уже читает страница ремонтов) и `/modules/ai-bots`.
`moduleSlug` в них типизирован `ModuleSlug` вместо `string`.

### Docs

- Новый контракт `03_06_CHANNELS_API.md`.
- `01_02_DATABASE_SCHEMA.md`: добавлены `channel_accounts` и `module_data_purges`
  (вторая не была описана с прошлой итерации), число таблиц приведено к
  фактическому — документ заявлял 27, в БД 32.
- `00_INDEX.md`: в перечень контрактов добавлены `03_04`, `03_05` (существовали,
  но не были перечислены) и `03_06`.

---

### Added — кроп аватара, фиксация базовой CRM, реальное удаление данных модуля, русификация (M0.14)

**Кадрирование аватара.** Прежде область обрезки выбиралась автоматически по
центру, и на портретных снимках, где лицо смещено вверх, оно срезалось. Добавлено
модальное окно с зумом (ползунок, кнопки ±, колесо мыши) и перетаскиванием.

Реализовано на canvas без `react-easy-crop`. Библиотека проверена: версия 6.2.3
совместима с React 19, весит ~300 КБ — отказ не из-за несовместимости, а из-за
несоразмерности зависимости одному экрану. Состояние хранится в координатах
*исходного* изображения, а не экрана: экранные зависят от размера окна, и при его
изменении рамка «прыгала» бы. `lib/utils/avatar.ts` разделён на загрузку файла и
кодирование выбранной области.

**Базовая CRM зафиксирована.** Переключатель убран, вместо него статичная плашка
«Базовый тариф». Запрет держится на трёх уровнях: интерфейс не показывает
переключатель, API отвечает `409 BASE_MODULE_REQUIRED`, а в БД стоит триггер —
запрос можно отправить и минуя интерфейс. Причина не косметическая: на контакты и
сделки `core_crm` ссылаются остальные модули (`repair_orders.customer_id` →
`contacts`), и его отключение сделало бы систему неработоспособной.

**Отключение модуля теперь действительно удаляет данные.** Проверка перед работой
показала, что предложенный текст предупреждения был неправдой: бэкенд удалял
только строку в `installed_modules`, на неё не ссылается ни один внешний ключ и
нет триггеров, поэтому заказ-наряды и счета оставались в БД, а `requireModule`
лишь закрывал к ним доступ. Обещать удаление и не удалять — хуже, чем не обещать.

По решению владельца продукта удаление сделано реальным, но **мягким, с окном
восстановления 30 дней**, а не немедленным `DELETE`: отключение модуля — один
клик, а сервисный центр за год содержит всю историю ремонтов; безвозвратное
уничтожение по одному клику несоразмерно действию даже с подтверждением.

- Миграция `0010_module_data_purge.sql`: `deleted_at` для `transactions` и
  `cash_accounts` (у `repair_orders`, `invoices` он уже был), журнал
  `module_data_purges` под RLS, триггер запрета `core_crm`.
- `ModuleDataService`: `preview` считает, что потеряется; `softDelete` помечает и
  пишет журнал в той же транзакции, что снятие установки; `restore` возвращает
  **ровно те** строки, которые скрыло последнее отключение — сверка по моменту из
  журнала, иначе включение «оживило» бы и записи, удалённые пользователем вручную.
- Дочерние таблицы (`repair_notes`, `repair_parts`, `repair_photos`,
  `repair_works`, `invoice_items`) колонку не получили: они уходят каскадом
  (`ON DELETE CASCADE`) при окончательной очистке, а до неё недоступны вместе с
  родителем.
- В `finance.service.ts` добавлены 5 фильтров `deleted_at IS NULL`: без них
  «удалённые» кассы и операции остались бы видимыми. `repair_orders` фильтровался
  уже.
- Новый `GET /marketplace/modules/:slug/impact` — числа для диалога. Отдельный
  эндпоинт, а не поле в списке: подсчёт нужен только при открытии диалога.

**Диалог подтверждения называет числа, а не абстракции.** «Скрыто будет: 3 кассы»
вместо «данные будут заблокированы», плюс точные условия хранения. Кнопка
подтверждения недоступна, пока последствия не загружены: подтверждать вслепую то,
что затрагивает данные, нельзя.

**Русификация.** Переведено больше, чем перечислено в задании, — иначе разделы
остались бы наполовину английскими:

- `/analytics`: четыре KPI, заголовки всех графиков, а также **данные** —
  месяцы (`Jan` → `Янв`), этапы воронки, названия ремонтов, имена мастеров,
  подписи легенд (`Revenue`/`Expenses`), тултипы и `vs last month`.
- `/modules/ai-bots`: режимы (`Suggester` → «Подсказки», `Auto-reply` →
  «Автоответы»), статусы, сущности контекста, названия и описания всех четырёх
  ботов, системные промпты, шаблоны, история чата, переменные промптов, имена в
  логах.
- Попутно найдено в других разделах: `Sales Assistant` в `/settings/ai` и
  `Bank Transfer`/`Card` в выплатах (`ReferralTab`, `marketplace-data`).
- Добавлены функции склонения: «3 кассы», «48 ремонтов», «320 сделок».

### Fixed — триггер запрета core_crm блокировал удаление арендатора (0011)

Побочный эффект миграции `0010`, обнаруженный при очистке тестовых данных:
`DELETE FROM tenants` каскадом удаляет строки `installed_modules`, триггер
срабатывал и на них, и удаление арендатора становилось невозможным. Это ломало бы
и будущий GDPR-purge.

Триггер теперь пропускает удаление, когда исчезает сам арендатор: признак —
отсутствие строки в `tenants` (при каскаде родитель удаляется первым). Проверено
на проде: арендатор удаляется, отключение `core_crm` живым арендатором
по-прежнему отклоняется.

### Verification — UI и локализация (2026-08-23, прод)

Проверено в браузере на `qaui.getvoxly.ru` — изолированный тестовый арендатор,
удалён после проверки.

- **Маркетплейс:** у «Базовой CRM» плашка «Базовый тариф» и **нет** переключателя;
  у остальных модулей переключатель на месте.
- **Диалог отключения** «Финансы и счета»: «Скрыто будет: • 3 кассы», условия
  хранения 30 дней, красная кнопка «Да, отключить».
- **Полный цикл на живых данных:** подтверждение → `installed: false`,
  `GET /finance/accounts` → **403**; повторное подключение → **200** и все **3
  кассы восстановлены**.
- **Кроп аватара:** окно открылось (заголовок, ползунок 1–4, кнопки ±, подсказка);
  зум масштабирует изображение 512 → 2048 px (ровно ×4), кнопка «−» уменьшает,
  перетаскивание мышью сдвигает; «Применить» сохранило **WebP ровно 256×256**,
  окно закрылось, аватар появился в сайдбаре.
- **`/analytics`:** ни одного латинского слова в отрендеренном тексте.
- **`/modules/ai-bots`** и страница бота: ни одной англоязычной строки из списка,
  все ожидаемые русские присутствуют.
- **`core_crm` на проде** нельзя отключить даже прямым SQL.

На стенде дополнительно: миграции `0010` и `0011` идемпотентны (два прогона),
`impact` для базового модуля возвращает `isBaseModule: true`, отключение через API
даёт `409 BASE_MODULE_REQUIRED`.

Миграции `0010` и `0011` применились на проде **автоматически через entrypoint** —
первая практическая проверка раннера из `M6.2.7` в реальном деле.

Сборка: `tsc --noEmit` — 0 ошибок в обоих пакетах; `next build` — 31/31 страниц;
три контейнера `healthy`.

### Known limitations — удаление данных модуля

- **Окончательной очистки нет.** `purge_after` рассчитывается и пишется в журнал,
  но фонового задания, которое удалит данные после 30 дней, не существует —
  строки останутся помеченными навсегда. Нужен воркер (`M0.14.5`), логически это
  та же незакрытая задача, что `M0.8.12`.
- **Восстановление сверяет момент с точностью до секунды.** `deleted_at`
  выставляется одним `now()` на транзакцию, а сравнение идёт окном ±1 секунда:
  запись, удалённая пользователем вручную в ту же секунду, была бы восстановлена
  вместе с остальными. Вероятность мала, но это не строгая гарантия.
- **Каналы и AI-агенты своих таблиц не имеют,** поэтому для них отключение
  скрывать нечего — диалог честно сообщает «данных пока нет».

### Added — инструмент версионированных миграций (M6.2.7)

Девять миграций применялись вручную через `psql`, версионной истории не было:
порядок и факт применения держались в голове и в этом файле. Каждое изменение
схемы на проде было ручной операцией без отката — это была самая срочная из
открытых задач.

**Выбран `node-pg-migrate` 9.x.** Решение проверено эмпирически до внедрения, а
не по документации: раннер принимает существующие `.sql` без изменения формата,
создаёт таблицу истории `pgmigrations`, повторный `up` идемпотентен, а `down` без
секции откатa отказывается работать с внятной ошибкой вместо порчи схемы. Главное
— у него есть штатный флаг `--fake`, которым существующая БД помечается
актуальной; иначе baseline пришлось бы делать ручными вставками в системную
таблицу.

**Миграции применяются отдельной ролью и до старта Node.** Задание допускало
прогон внутри `server.ts`, но здесь это невозможно: приложение подключается как
`app_user` — роль, намеренно лишённая прав ради работающего RLS. Проверено на
проде: `CREATE TABLE` от её имени отдаёт `permission denied for schema public`.
Выдать ей права на схему означало бы обесценить изоляцию арендаторов, ради
которой она и создавалась. Поэтому прогон выполняет `docker-entrypoint.sh`
отдельным подключением под роль-владельцем (`MIGRATION_DATABASE_URL`), живущим
только на время миграций.

При падении миграции контейнер не стартует вовсе — осознанно: приложение на
схеме, которая не доехала, работает хуже, чем не работает совсем (часть запросов
проходит, часть падает на отсутствующих колонках, данные пишутся наполовину).

**Baseline — не удобство, а единственный возможный путь.** Миграции `0001`–`0009`
инкрементальны: они изменяют схему, созданную `schema.sql`. Проверено — на пустой
БД они падают с `relation "users" does not exist`. Поэтому entrypoint определяет
состояние (`scripts/migrate-plan.mjs`) и выбирает действие: таблицы есть, истории
нет → пометить применёнными; истории нет и таблиц нет → обычный прогон.

Скрипты: `migrate:up`, `migrate:down`, `migrate:create`, `migrate:status`,
`migrate:baseline`, `migrate:dry`. Команды `status` у раннера нет — написан
`scripts/migrate-status.mjs`: показывает применённые с датами, ожидающие и
отдельно «сирот» (строки в истории без файла — признак удалённой после применения
миграции, из-за которой история перестаёт быть воспроизводимой). Возвращает код
`2` при наличии ожидающих, чтобы годиться для проверок в CI.

### Fixed — три дефекта чистой установки, вскрытые раннером (M6.2.10)

Сверка двух путей — `schema.sql` против цепочки миграций — показала, что **любая
новая установка была нерабочей**. Дефекты не проявлялись на проде, потому что
миграции применялись вручную к уже работающей БД, а `schema.sql` выполнялся один
раз, до появления большинства миграций. Ровно эту слепую зону раннер и закрывает.

- **`users.platform_role` отсутствовал в `schema.sql`,** хотя миграция `0001` его
  добавляет. `authenticate.ts` выбирает эту колонку в каждом запросе, поэтому
  аутентификация падала бы на первом же обращении. Колонка добавлена в
  `schema.sql`.
- **Сид использовал `ON CONFLICT (tenant_id, phone)`,** а миграция `0008`
  заменила это ограничение частичным индексом (`WHERE deleted_at IS NULL AND
  phone <> ''`), чтобы уволенного сотрудника можно было пригласить снова под тем
  же номером. `ON CONFLICT` требует ограничения, совпадающего по предикату,
  поэтому вставка падала с `there is no unique or exclusion constraint matching
  the ON CONFLICT specification` — владелец не создавался, и установка оставалась
  без пользователей. Цель конфликта заменена на первичный ключ: он существует
  всегда и не зависит от частичных индексов.
- **Сид не задавал `activated_at`,** а все выборки входа требуют
  `activated_at IS NOT NULL` (введено в `0008`, чтобы приглашённый без пароля не
  считался существующим пользователем). Владелец создавался, но войти не мог.

Проверено на чистой БД: `POST /auth/login` сид-владельцем → `200`,
`platform_role: platform_owner`, 19 прав, `GET /api/v1/profile` → `200`. До
исправлений ни одно из трёх условий не выполнялось.

### Fixed — раннер подключался неверной ролью в контейнере

Первый деплой ушёл в restart-loop: baseline падал с `permission denied for schema
public` при создании `pgmigrations`, хотя `MIGRATION_DATABASE_URL` был передан в
контейнер и конфиг разрешал его правильно.

Причина найдена чтением исходника CLI: `DB_CONNECTION` инициализируется из
`process.env.DATABASE_URL` **до** чтения конфига (строка 227 в
`bin/node-pg-migrate.js`), а значение из конфига применяется через `??=` — то
есть только когда переменной нет. В контейнере `DATABASE_URL` задан и указывает
на `app_user`, поэтому конфиг игнорировался. Локально дефект не проявлялся:
там `DATABASE_URL` не выставлен.

Исправлено флагом `-d MIGRATION_DATABASE_URL` во всех npm-скриптах. Заодно из
`resolveDatabaseUrl` убран откат на `DATABASE_URL`: он указывает на роль без прав
на DDL, и такой откат давал бы не рабочий запуск, а невнятную ошибку прав.

### Verification — миграции (2026-08-23, прод)

Все четыре состояния БД, которые различает entrypoint, проверены:
пустая → `up`, схема без истории → `baseline`, история есть → `up`, БД
недоступна → `wait` и контейнер падает с кодом `1` (приложение не запускается).

- **Baseline на копии прод-БД** (полный `pg_dump` → отдельная база): 9 миграций
  помечены, SQL не исполнялся, данные целы — 3 арендатора, 2 пользователя, 31
  таблица.
- **Baseline на реальной БД**: история заполнена, данные не изменились, контейнер
  `healthy`, ошибок уровня 50/60 — 0.
- **Автоприменение новой миграции**: добавлен файл `0010`, перезапуск контейнера
  → `### MIGRATION 0010 (UP) ###`, таблица создана, статус `10 применено`.
  Проверочная миграция и её строка в истории удалены, состояние возвращено к 9.
- **`migrate:create`** даёт корректную нумерацию (`0010_...`), а не метку времени:
  формат задан `migration-filename-format: index`, иначе новые файлы
  рассинхронизировались бы с девятью существующими.
- **Обнаружение «сирот»**: удалённая после применения миграция отображается как
  `[?]` с пояснением, а не молча пропадает.
- **Идемпотентность миграции `0009`** на копии прод-дампа: два прогона без ошибок.

Сборка: `tsc --noEmit` — 0 ошибок; API `/health` → `ok`, `app.getvoxly.ru/login`
→ `200`; три контейнера `healthy`.

### Docs — порядок работы с миграциями

Создан `docs/01_ARCHITECTURE/01_04_DATABASE_MIGRATIONS.md`: команды, почему нужна
отдельная роль, ловушка с `-d MIGRATION_DATABASE_URL`, как добавить миграцию (с
обязательным шагом «обновить `schema.sql`» и проверкой обоих путей через `diff`
схем), что делает entrypoint, чего ожидать от откатa и как проверить состояние на
сервере. Без этого раннер бесполезен: следующий разработчик не знает порядка.

### Known limitations — миграции

- **Откат существующих миграций невозможен.** У `0001`–`0009` нет секций
  `-- Down Migration`, и `migrate:down` отвечает `User has disabled down migration
  on file`. Единственный путь назад — восстановление из дампа (`M6.2.11`).
- **`schema.sql` не генерируется из миграций.** Это два независимых пути, и
  синхронность держится на дисциплине: при каждой миграции нужно править и его.
  Runbook требует сверять схемы через `diff`, но автоматической проверки нет —
  стоит добавить её в CI вместе с интеграционными тестами (`M6.3.3`).
- **Параллельный запуск падает, а не ждёт.** Раннер берёт advisory-блокировку, и
  режим по умолчанию — `fail`: второй процесс получает ошибку вместо ожидания.
  Одновременного применения одной миграции это не допускает (что и требовалось),
  но при масштабировании до нескольких реплик backend вторая упадёт на старте.
  Тогда понадобится `--advisory-lock-mode wait`.

### Added — личный профиль и навигация (M0.13.16, M0.13.17)

Под профиль не существовало **ничего**: ни эндпоинта чтения или изменения своих
данных, ни смены пароля с проверкой текущего, ни колонки аватара, ни привязки
канала уже вошедшим пользователем. Данные о себе клиент получал только из ответа
на вход, то есть менять их было нечем.

**Решение по аватарам — Base64, принято осознанно.** Загрузки файлов в проекте
нет ни в каком виде: ни `@fastify/multipart`, ни S3/MinIO, ни тома для медиа, ни
раздачи статики. Вариант с MinIO — правильный на перспективу, но это отдельная
инфраструктурная задача с риском на проде. Выбран компромисс: клиент
(`lib/utils/avatar.ts`) центрально обрезает изображение, масштабирует до 256×256
и кодирует в WebP с откатом на JPEG (Safari до 14 не кодирует WebP и молча вернул
бы PNG втрое тяжелее), качество снижается ступенями `0.8 → 0.6 → 0.45`. Сервер
проверяет **и** MIME, **и** фактический размер декодированных данных — заголовок
data-URI задаёт клиент, доверять ему нельзя; SVG запрещён, он исполняет скрипты
при рендере. Проверено: PNG 1200×800 весом 622 КБ → WebP 256×256 на 47 КБ.
Переносится на объектное хранилище заменой одного поля (`M0.13.19`).

**Миграция `0009_user_profile.sql`:**

- `users.avatar_url TEXT` — прежде `tenant.service.ts` отдавал `avatarUrl: null`
  захардкоженным значением.
- `auth_sessions.user_id` + назначение `link` в CHECK. Без первого связать сессию
  с учётной записью было нечем: телефон и e-mail задаёт вызывающий публичного
  `/auth/code/request`. Инвариант `auth_sessions_link_needs_user` закреплён
  CHECK-ограничением, а не обещанием кода — иначе баг создал бы `link`-сессию без
  владельца, и webhook привязал бы канал в никуда.

**`/api/v1/profile`** — отдельная группа, а не расширение `/auth`: та сознательно
не регистрирует `authenticatePlugin`. Прав не требуется: это собственные данные,
и `tenant:admin` закрыл бы профиль от рядового сотрудника.

- `GET` / `PATCH` — имя, телефон, аватар. **E-mail изменить нельзя:** он служит
  логином и адресом восстановления пароля, поэтому смена требует подтверждения
  владения новым адресом (`M0.13.18`). Молча позволить её означало бы дать увести
  учётную запись через профиль; поле показано как `disabled` с объяснением.
- `POST /password` — смена с проверкой текущего пароля. Отзываются все сессии,
  **кроме текущей**: смена должна вытеснить того, кто вошёл на другом устройстве,
  но выкидывать самого пользователя сразу после успешного действия — потеря
  контекста без причины.
- `POST /channels/:channel/link` + `POST /channels/verify` + `DELETE` — привязка и
  отвязка каналов. Владелец берётся из токена, а не из тела запроса; адресат по
  телефону **не** ищется, потому что цель — привязать конкретный чат, а не
  воспользоваться чужой существующей привязкой.
- `LAST_CHANNEL` не даёт снять единственный канал: код второго фактора приходит
  только в бота, и учётная запись осталась бы без способа войти.

**Свойство безопасности сохранено:** webhook по-прежнему не пишет в `users`.
Адресат попадает туда только из `linkVerifiedRecipient` после проверки кода.
Проверено на стенде — после `bot_started` колонка пользователя остаётся `NULL`, а
сессию другого пользователя предъявить нельзя (`401`).

`linkVerifiedRecipient` теперь возвращает исход
(`linked | already_linked | taken | skipped`) вместо `void`: для настроек нужно
различать «привязано» и «занято другой учётной записью» (`409 CHANNEL_TAKEN`).
При входе исход игнорируется — вход уже состоялся, и занятый чат не должен его
ломать.

**Навигация.**

- Из нижнего блока сайдбара **убран дублирующий пункт «Настройки»**: те же
  разделы уже собраны в меню компании сверху.
- Блок пользователя стал ссылкой на `/settings/profile`. Прежде он выглядел
  интерактивным (hover менял фон), но клик ничего не делал.
- **Выход закрыт подтверждением.** Прежде клик по иконке немедленно завершал
  сессию, и промах по кнопке рядом с профилем выбрасывал из системы.
- Аватар и имя в сайдбаре читаются из профиля, а не из токена: токен не содержит
  `avatar_url`, и после смены фото сайдбар показывал бы прежнее значение до
  перезагрузки.

**Попутно устранены два дубля и одна находка code review.** `VALID_PERMISSIONS`
был объявлен в двух файлах — вынесен в `config/permissions.ts`. Тексты сообщений
ботов дублировались в `telegram.service.ts` и `max.service.ts` — вынесены в
`services/bot-messages.ts`; там же закрыт `M0.12.13`: срок действия кода берётся
из `OTP_TTL_MINUTES`, а не из захардкоженных «5 минут», которые начинали врать
при первом изменении настройки. Появилось назначение «привязки аккаунта» —
прежде код для привязки пришёл бы с подписью «для входа».

### Verification — профиль и навигация (2026-08-23, прод)

Проверено **в браузере на `qaprof.getvoxly.ru`** — изолированный тестовый
арендатор, удалён после проверки; реальные арендаторы не затронуты.

- `/settings/profile`: инициалы «АП», Telegram «Привязан ID: 4242001», MAX «Не
  привязан» с кнопкой; e-mail отрендерен `disabled`.
- Сохранение имени → значение в БД и **обновление сайдбара без перезагрузки**.
- Загрузка аватара: PNG 1200×800 (622 КБ) → `data:image/webp` 256×256, 47 КБ;
  сохранён в БД и появился в сайдбаре.
- Смена пароля: «глаз» переключает `password → text`, поля очищаются, тост
  показан; **текущая сессия выжила** (`/auth/refresh` → 200), вход старым паролем
  → 401, новым → 200.
- Привязка MAX: кнопка выдала deep-link, опрос сам заметил доставку («Код
  отправлен в MAX»), код подтверждён → «Привязан ID: 5150042».
- Отвязка MAX через диалог → канал снят, вернулась кнопка «Привязать MAX».
- Единственный канал: кнопка «Отвязать» заблокирована с подсказкой-объяснением.
- Сайдбар: `/settings` в основной навигации — 0 ссылок (дубль устранён),
  `/settings/profile` — 1, кнопка выхода одна, диалог «Выйти из системы?»
  появляется и не завершает сессию до подтверждения.

На стенде с реальной БД дополнительно прогнаны: отклонение SVG и превышения
размера аватара, отклонение обычного URL вместо data-URI, `PHONE_TAKEN`,
`INVALID_CURRENT_PASSWORD`, совпадение нового пароля с текущим,
`CHANNEL_ALREADY_LINKED`, `CHANNEL_TAKEN` (чат другой учётной записи),
`LAST_CHANNEL`, `CHANNEL_NOT_LINKED`, отказ на чужую сессию привязки и `401` на
всех эндпоинтах без токена. Миграция `0009` идемпотентна: два прогона на копии
прод-дампа проходят без ошибок; `link` без `user_id` отклоняется CHECK.

Сборка: `tsc --noEmit` — 0 ошибок в обоих пакетах; `next build` — 31/31 страниц.
На проде три контейнера `healthy`, оба webhook зарегистрированы.

### Docs — синхронизация трекинга (по прямому требованию)

Блок «Next to Execute» в `ROADMAP_TASKS.md` **сверен с кодовой базой**, а не с
памятью: каждый пункт проверен наличием файла или строки. Удалено то, что уже
работает, — он предлагал «подключить доставку OTP» (`M0.6.2`) при живых
`telegram.service.ts` и `max.service.ts`, «сделать `GET /tenant`» (`M0.6.10`) при
существующих `/tenant/info` и `/tenant/modules`, «добавить смену пароля в UI» при
готовой `/settings/profile`, а также `M7.3.6`–`M7.3.8`, закрытые ранее.

Отмечены `[x]`: `M0.6.2`, `M0.6.10`, `M0.8.14`, `M0.12.12`, `M0.13.16`,
`M0.13.17`, `M0.13.20`, `M5.2.2`. Добавлены `M7.5.1` (страницы интеграций
каналов) и `M7.5.2` (омниканальный Inbox) — модули каналов уже продаются в
маркетплейсе, но интерфейса для них нет: подключить канал можно, работать с ним
негде.

Подтверждено проверкой, что **не** сделано: миграций-раннера нет (0 скриптов с
`migrate`), интеграционных тестов нет (0 файлов `*.test.ts`), таблиц `ai_*` нет,
`@fastify/cookie` не установлен.

### Added — управление сотрудниками, тариф и настройки (M5.2.2, M0.13)

Разделы `/settings/team` и `/settings/billing` нельзя было сделать «как UI на
моках»: список сотрудников API отдавал, но **приглашения, смены роли, удаления и
самого понятия «Приглашён» не существовало вовсе**. Кнопки в такой странице не
работали бы, а CHANGELOG этого проекта прямо называет такой подход дефектом
(«создавая впечатление работы»). Поэтому сначала построен недостающий бэкенд.

**Миграция `0008_team_management.sql`.**

- `users.password_hash` и `users.phone` стали nullable: их задаёт сам сотрудник
  при активации, а до этого строку нельзя было создать вообще. Инвариант
  `users_active_needs_password` закреплён CHECK-ограничением, а не обещанием
  приложения — иначе баг оставил бы учётную запись, в которую нельзя войти, но
  которая занимает платное место.
- `invite_token_hash` (только SHA-256), `invited_at`, `invite_expires_at`,
  `activated_at`, `invited_by`, `deleted_at`.
- **Мягкое удаление обязательно, а не предпочтительно:** на `users(id)` ссылаются
  `deals.created_by`, `crm_tasks.assignee_id`, `invoices.created_by`,
  `repair_notes.author_id`, `repair_photos.uploaded_by` и
  `deal_stage_history.changed_by` без `ON DELETE`, поэтому Postgres отклонил бы
  удаление сотрудника, успевшего создать хоть одну запись.
- `UNIQUE (tenant_id, email)` и `(tenant_id, phone)` заменены частичными
  индексами по живым строкам: иначе уволенного нельзя было бы пригласить снова
  под тем же адресом.
- `tenants.trial_ends_at` — пробный период аккаунта. Прежде он существовал только
  у каждого модуля, и «осталось X дней» по аккаунту показать было нечем;
  единственным источником был платформенный `/admin/tenants` под
  `requirePlatformOwner`, куда арендатор получает `403`.
- Закрыты индексы из findings `M0.12.12`: `idx_users_phone_digits` и
  `idx_users_email_lower` — выражения совпадают с запросами байт в байт, иначе
  планировщик их не выберет.

**`config/permissions.ts` — единый справочник прав.** `VALID_PERMISSIONS` был
объявлен дважды (`plugins/authenticate.ts` и `modules/auth/auth.service.ts`), а
карты «роль → права» не существовало: владелец получал полный набор списком, а
других пользователей создать было нельзя. Добавлены `ROLE_PERMISSIONS` для пяти
ролей, `ROLE_LABELS` и `ASSIGNABLE_ROLES` (без `owner` — второй владелец через
приглашение означал бы неограниченную передачу прав на биллинг).

**Изоляция удалённых и неактивированных.** `resolveUser` в `authenticate.ts` и
все три выборки входа (`findByEmail`, `findByPhone`, `findById`) получили
`deleted_at IS NULL AND activated_at IS NOT NULL`. Без первого условия уволенный
сотрудник работал бы до истечения 15-минутного access-токена, а выданный ранее
refresh-токен восстанавливал бы сессию и после; без второго приглашённый с
`password_hash = NULL` ронял бы argon2 вместо честного отказа.

**Эндпоинты** (контракт — `docs/03_API_CONTRACTS/03_05_TENANT_AND_TEAM_API.md`):
`GET /tenant/info`, `GET /tenant/team`, `POST /tenant/team/invite`,
`PATCH /tenant/team/:id`, `DELETE /tenant/team/:id`,
`POST /tenant/team/:id/resend` — под `tenant:admin`; публичные
`GET /auth/invite` и `POST /auth/invite/accept` для активации.

- **Лимит мест проверяется на сервере.** `409 SEAT_LIMIT_CONFIRMATION_REQUIRED`
  с ценой в сообщении, пока клиент не передал `confirm_extra_seat`. Предупредить
  в модальном окне недостаточно: запрос можно отправить минуя интерфейс.
- Тариф мест читается из каталога маркетплейса (`core_crm`: 10 включённых,
  200 ₽ за следующего), а не из константы — иначе цифра на странице разошлась бы
  с биллингом при первом изменении тарифа.
- Повторное приглашение того же адреса обновляет строку под `FOR UPDATE`, а не
  создаёт вторую: частичный уникальный индекс иначе отдал бы `23505`.
- Удаление отзывает все refresh-токены сотрудника в той же транзакции.
- `CANNOT_MODIFY_SELF` не даёт администратору понизить или удалить себя и
  оставить арендатора без управления сотрудниками; `CANNOT_MODIFY_OWNER`
  защищает владельца.

**Frontend.**

- `/settings/team` — счётчик «N из 10 базовых» либо «10 базовых + K
  дополнительных», карточки занятых мест и цены следующего сотрудника, таблица с
  ролью и статусом, меню действий (смена роли, повторное приглашение, удаление).
  Подтверждение платного места — второй шаг того же модального окна, а не
  отдельный диалог: цена относится к уже заполненной форме, и повторный ввод был
  бы потерей введённого.
- `/settings/billing` — текущий тариф, остаток триала, детализация по позициям с
  расчётом (`2 польз. — включено 10 в пакет`, `2 × 500 ₽ за агент`), итог и сумма
  после пробных периодов. **Способы оплаты показаны честным состоянием «не
  подключено»:** платёжного провайдера нет, и кнопка, ведущая в никуда, была бы
  хуже явной подписи с адресом для счёта.
- `/accept-invite` — серверный компонент читает токен из `searchParams`, форма
  показывает компанию и роль до ввода пароля.
- `/settings` — индекс разделов. Нужен потому, что пункт «Настройки» ведёт на
  `/settings`: без него он отдавал бы 404. Заодно собрал `/settings/ai` и
  `/settings/referral`, которые существовали, но были недостижимы из навигации.
- **Sidebar:** блок компании стал выпадающим меню — стрелка `ChevronsUpDown`
  обещала меню, которого не существовало (кнопка была без обработчика). Внизу
  добавлен пункт «Настройки».
- **Маркетплейс:** «Оплатить и управлять подпиской» на плашке суммы и
  «Управление пользователями» на карточке базовой CRM (показывается по
  `billingKind === "per_seat"` — именно её тариф зависит от числа пользователей).
- Инвалидация после мутаций команды затрагивает и биллинг: число пользователей
  входит в тариф `per_seat`, поэтому сумма на соседней странице обязана
  измениться.

### Verification — сотрудники и биллинг (2026-08-21, прод)

Проверено **в браузере на `qacheck.getvoxly.ru`** — изолированный тестовый
арендатор, созданный и удалённый после проверки; реальные арендаторы не
затронуты. Локально проверить UI не удалось: восстановление сессии опирается на
cookie с `Domain=.getvoxly.ru`, которая на `localhost` не ставится, из-за чего
провайдер уходил в цикл `/auth/refresh` и упирался в rate limit. На проде
архитектура поддоменов работает, и вход прошёл штатной формой.

- Вход по паролю + код → редирект на поддомен арендатора. Кликабельная ссылка
  «Подключить Telegram через @GetVoxlybot» и опрос статуса доставки подтверждены
  вживую (требования прошлой итерации).
- `/settings/team`: «1 из 10 базовых пользователей», «Следующий сотрудник —
  Бесплатно», владелец помечен «Это вы» без действий.
- Приглашение через модальное окно: счётчик 1→2, статус «Приглашён», роль
  «Мастер», «Активных 1 · 1 приглашено».
- `/settings/billing`: триал 11 дней до 01.09.2026; позиции 600 + 500 + 0 + 0 +
  500 = **1 600 ₽**, после триалов 3 100 ₽ — арифметика сходится с каталогом.
- Sidebar-dropdown: три пункта с описаниями, переход в `/settings/team` работает.
- Маркетплейс: обе кнопки ведут в `/settings/team` и `/settings/billing`.
- `/accept-invite`: показаны компания, e-mail и роль, два поля пароля с «глазами»;
  активация → `200`, в БД `activated_at` заполнен, токен погашен, телефон
  сохранён, статус в списке стал «Активен».
- Эндпоинты без токена → `401`; `GET /auth/invite` с подложным токеном →
  `400 INVALID_INVITE_TOKEN`.

На стенде с реальной БД дополнительно прогнаны: заполнение 10 мест, отказ 11-го
без подтверждения и успех с ним, `CANNOT_MODIFY_SELF` на смене своей роли и
удалении себя, приведение прав при смене роли на `admin` (18 прав, есть
`tenant:admin`, нет `billing:manage`), мягкое удаление с сохранением строки,
блокировка входа до активации и мгновенная потеря доступа удалённым по живому
access-токену. Миграция `0008` идемпотентна: два прогона на копии прод-дампа
проходят без ошибок. Попытка вставки `installed_modules` вне tenant-контекста
была отклонена RLS — изоляция арендаторов работает.

Сборка: `tsc --noEmit` — 0 ошибок в обоих пакетах; `next build` — 30/30 страниц.
На проде все три контейнера `healthy`, ошибок уровня 50/60 в логах нет.

### Known limitations — сотрудники и биллинг

- **Оплаты нет.** Провайдер не подключён (`M5.2.6`, `M5.2.10`): привязка карты,
  автопродление, история платежей и счёт по ИНН отсутствуют. Кнопки на
  `/settings/billing` открывают пояснение с адресом `admin@getvoxly.ru`, а не
  имитируют оплату. Реквизитов самого арендатора (ИНН, КПП) в `tenants` нет.
- **Письма приглашений уходят только при настроенном SMTP.** `emailSent: false`
  возвращается честно, и интерфейс сообщает, что письмо не отправлено, но ссылку
  в этом случае придётся передать сотруднику вручную — вывода ссылки в UI нет.
- **Просроченные приглашения не вычищаются** — та же задача `M0.8.12`.
- **Локальная разработка UI требует обхода:** cookie-домен `.getvoxly.ru` делает
  вход на `localhost` неработоспособным. Это существовавшее поведение, но оно
  стоило времени при проверке; стоит либо ослабить `cookieDomainAttribute` для
  `localhost`, либо задокументировать способ входа в dev.

### Added — авторизация через MAX и восстановление пароля (M0.8.11, M0.9)

**Транспорт MAX (@id505030516451_bot).** Канал был объявлен в UI и в схеме БД, но
любой запрос через него отвечал `503 MAX_UNAVAILABLE`, а кнопка «Получить код»
была заблокирована — подключиться было нечем.

- **`services/max.service.ts`** переписан: прежняя версия не компилировалась
  (импорты `../../config/env.js` из `src/services/`, дважды объявленная
  `escapeHtml`) и обращалась к API по образцу Telegram. Фактический контракт
  MAX иной: база `platform-api2.max.ru`, токен в заголовке `Authorization`
  (передача через query не поддерживается), адресат в query
  `POST /messages?user_id=…`, разметка через `format: "html"` вместо
  `parse_mode`, результат — по HTTP-коду, конверта `ok` нет. Экранирование HTML
  тоже было нерабочим: заменяло `&` на `&`, то есть ни на что.
- **Миграция `0006_max_auth.sql`** дополнена `auth_sessions.max_user_id`. Без
  этой колонки канал не мог работать так же, как Telegram: код генерируется
  только когда известен адресат, а после привязки по deep-link сессия должна
  помнить, кому он отправлен. `users.max_user_id` — с частичным уникальным
  индексом: один MAX-аккаунт не должен управлять несколькими учётными записями.
- **`AuthSessionService`**: канал стал параметром всего пути, а не ветвлением в
  каждой функции. Поиск адресата, доставка, привязка по `/start` и чтение
  подтверждённой сессии работают одинаково для обоих каналов, различаясь
  колонкой и транспортом. `verifiedChatId` заменён на `verifiedRecipient`,
  возвращающий оба идентификатора.
- **`POST /auth/max/webhook`** с проверкой `X-Max-Bot-Api-Secret`. Структура
  обновления MAX отличается: событие в `update_type`, отправитель в `user` либо
  `message.sender`, токен привязки в `payload` события `bot_started` (разбор
  текста `/start auth_<token>` оставлен как дополнительный путь).
- **Подписка на события при каждом старте** (`POST /subscriptions`), а не
  однократно: MAX автоматически отписывает бота, если endpoint не отвечает
  успехом 8 часов, поэтому после простоя подписку нужно восстанавливать.
  Платформа принимает только HTTPS на 443 — при `PUBLIC_API_URL` на `http`
  регистрация пропускается с ошибкой в логе, а не молча не работает.
- **Оба webhook исключены из rate limit.** Для MAX это существеннее, чем для
  Telegram: платформа делает до 10 повторов и отписывает бота после 8 часов
  неудач, поэтому троттлинг отключил бы канал целиком.
- **Токен deep-link сверяется вместе с каналом.** Ссылка, выданная для Telegram,
  не привязывает MAX-аккаунт и наоборот.
- **`MAX_ALREADY_LINKED` (409)** при регистрации на уже привязанный MAX-аккаунт —
  раньше нарушение `idx_users_max_user_id` выглядело бы как занятый поддомен.

**Восстановление пароля.** Прежде сбросить пароль было нельзя: при неверном
пароле пользователю оставалось обратиться к администратору.

- **Миграция `0007_password_reset.sql`** — таблица `password_reset_tokens`.
  Хранится только SHA-256 от токена (как у `refresh_tokens`), поэтому дамп
  таблицы нельзя переиграть как переход по ссылке. Вне RLS по той же причине,
  что `otp_codes`: строка ищется по хешу токена до появления tenant-контекста.
- **`POST /auth/forgot-password`** (лимит 5/мин). Ответ идентичен для известного
  и неизвестного адреса, включая случай отказа SMTP — иначе эндпоинт стал бы
  инструментом проверки, зарегистрирован ли e-mail. TTL ссылки 60 минут,
  прежние невыданные ссылки гасятся.
- **`POST /auth/reset-password`** (лимит 10/мин). Токен одноразовый, выборка под
  `FOR UPDATE` против параллельных переходов по одной ссылке. **Все активные
  refresh-токены отзываются:** сброс используют и когда доступ считают
  скомпрометированным, а уцелевшая сессия обесценила бы смену пароля.
- **`EmailService.sendPasswordResetEmail`** — брендированное письмо с кнопкой и
  дублирующей текстовой ссылкой: часть почтовых клиентов вырезает
  кнопки-таблицы, и без дублирования перейти было бы нечем.

**Формы авторизации.**

- **`PasswordField`** — общий компонент с иконкой глаза (`Eye`/`EyeOff`),
  используется во входе, регистрации и сбросе. `tabIndex={-1}` у переключателя:
  иначе он вставал бы между полем пароля и кнопкой отправки при обходе с
  клавиатуры; состояние озвучивается через `aria-pressed`.
- **Восстановление доступа в форме входа:** при `401` под полем пароля
  появляется «Забыли пароль? Восстановить доступ», по нажатию уходит
  `POST /auth/forgot-password` и показывается toast «Ссылка для восстановления
  пароля отправлена на ваш e-mail». Ссылка доступна и до первой ошибки —
  пользователь, который уже знает, что забыл пароль, не должен сначала получать
  отказ.
- **Кликабельные подсказки подключения вместо жёлтого текста.** Блок
  `awaiting_bot` показывает «Подключить {канал} через @{бот}» со ссылкой на
  бота; тексты и тосты берут название канала из ответа сервера, а не жёстко
  «Telegram». Кнопка «Получить код» больше не блокируется при выборе MAX.
- **Страница `/reset-password`** — серверный компонент читает `token` из
  `searchParams`, поэтому форма не мигает состоянием «ссылка без токена» до
  гидрации. Два поля с показом пароля, отдельные состояния для неполной ссылки
  и успешной смены.
- **`CREDENTIAL_PATHS` в `apiClient`** расширен путями восстановления, `code/*`
  и `login/verify`: `401`/`400` там окончательны, и попытка «обновить токен»
  уводила бы на `/login` вместо показа ошибки в форме.

### Deployed — 2026-08-21, VPS 150.241.98.135

Развёрнуто на прод: миграции `0006`/`0007` применены к живой БД, оба контейнера
пересобраны (фронтенд — `--no-cache`), все три сервиса `healthy`.

Проверено на публичных адресах: `GET /health` → `{"status":"ok","database":"up"}`;
`/login`, `/register`, `/reset-password` → `200`; `POST /auth/forgot-password`
для неизвестного адреса → единый ответ `200`; `POST /auth/reset-password` с
подложным токеном → `400 INVALID_RESET_TOKEN`; `POST /auth/max/webhook` без
секрета и с неверным секретом → `401`. В разметке `/login` — 1 переключатель
пароля, в `/register` и `/reset-password` — по 2 (всего 5 полей), с
`aria-label`, `aria-pressed` и `pr-11`. Ошибок уровня 50/60 в логах нет.

Бэкапы перед развёртыванием: `/root/getvoxly-backups/db-20260821-160515.sql.gz`
и `code-20260821-160515.tar.gz`.

**Потребовалась установка корневого сертификата Минцифры.** При первом запуске
регистрация MAX-webhook падала с `fetch failed`, хотя токен и секрет заданы
верно. Причина не в конфигурации: `platform-api2.max.ru` предъявляет сертификат,
выпущенный «Russian Trusted Sub CA» (Минцифры), которого нет в стандартном
наборе `ca-certificates` — `openssl s_client` давал
`verify error:num=20: unable to get local issuer certificate`. Документация MAX
это предупреждение содержит, но требование легко пропустить.

Диагностика показала **две** независимые причины, и одной установки сертификата
в образ было недостаточно:

1. Корень отсутствовал в системном store образа → добавлен в `backend/Dockerfile`
   (`COPY certs/… /usr/local/share/ca-certificates/` + `update-ca-certificates`).
   Сертификаты положены в репозиторий (`backend/certs/`), а не скачиваются на
   сборке: загрузка с внешнего URL сделала бы сборку зависимой от доступности
   `gu-st.ru` и подменяемой. SHA-256 корня зафиксирован в комментарии Dockerfile.
2. **Node игнорирует системный store** и использует свой вкомпилированный набор
   корней. После шага 1 `wget` из контейнера к `platform-api2.max.ru` проходил, а
   `fetch` из Node по-прежнему падал с `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`.
   Решено переменной `NODE_EXTRA_CA_CERTS` в compose.

После обоих шагов в логе старта: `MAX webhook registered`. Скачанный Sub CA не
совпал по отпечатку с тем, что отдаёт сервер (MAX использует другой промежуточный),
но оба подписаны одним корнем, и живая цепочка с ним проверяется на
`Verify return code: 0 (ok)` — поэтому в доверенные достаточно добавить корень.

### Security — по итогам code review этой итерации

Три критические находки, устранены и проверены на живой БД.

- **Пустой `MAX_WEBHOOK_SECRET` останавливал запуск API.** Переменная сделана
  необязательной, чтобы отсутствие MAX-бота не мешало работе, но
  `${MAX_WEBHOOK_SECRET:-}` в compose подставляет в контейнер **пустую строку**,
  а не отсутствие значения. `.optional()` в Zod допускает только `undefined`,
  поэтому `""` не проходил проверку формата, `getEnv()` бросал исключение до
  `listen()`, и `restart: unless-stopped` уводил бэкенд в restart-loop — падал
  весь API, а не только канал MAX. Добавлен хелпер `optionalNonEmpty`,
  приравнивающий пустую строку к «не задано»; применён также к
  `MAX_BOT_TOKEN`, `TELEGRAM_AUTH_BOT_TOKEN` и `TELEGRAM_WEBHOOK_SECRET`.
- **Webhook-и ботов не проверяли секрет, если он не задан.** Условие
  «проверяем, если значение непустое» означало, что развёртывание без секрета
  принимает поддельные обновления от кого угодно, кто узнает URL, — с
  привязкой произвольного `user_id` к живой сессии подтверждения. Теперь
  отсутствие ожидаемого секрета трактуется как отказ (`401`), сравнение
  выполняется constant-time (`AuthService.safeEqual`), а `config/env.ts` не даёт
  серверу подняться, если задан токен бота без секрета его webhook. Правило
  применено и к Telegram, где действовала та же схема.
- **Привязка бота записывалась любому пользователю с совпавшим телефоном.**
  `UPDATE users` в обработчике `/start` был ограничен только цифрами телефона и
  условием «колонка пуста», а телефон в `register`-сессии никем не подтверждён.
  Достаточно было знать чужой номер: запросить код на регистрацию, открыть
  deep-link своим ботом — и `telegram_chat_id`/`max_user_id` жертвы указывал бы
  на чужой чат, куда затем уходили её коды входа (обход второго фактора, в том
  числе через границу арендатора). Запись в `users` из `/start` убрана целиком.
  Адресат запоминается только там, где владение доказано: новый
  `linkVerifiedRecipient` вызывается из успешного `POST /auth/login/verify`
  (предъявлены пароль **и** код) и обновляет строку по `users.id`, а при
  регистрации адресат переносится на создаваемого владельца из подтверждённой
  сессии. Дефект существовал для Telegram и до этой итерации.

Дополнительно:

- **Исключение webhook-ов из rate limit сужено.** Полное отсутствие лимита на
  публичном обработчике, пишущем в БД, заменено на потолок 600/мин у каждого
  маршрута (реальный трафик бота ниже: MAX держит не более 30 rps на домен).
  Исключение из общего лимита сверяется по точному пути — `startsWith`
  освобождал и произвольные суффиксы вида `/auth/max/webhookX`.
- **argon2 вынесен из транзакций.** Хеширование кода вычислялось в списке
  параметров `INSERT`/`UPDATE` внутри `transaction()`, то есть десятки
  миллисекунд CPU на пуле libuv из 4 потоков удерживали соединение из пула
  (max 10) и взятые блокировки. Хеш считается до `BEGIN` в `requestCode` и
  `bindRecipient`.

### Fixed — блокеры сборки frontend

Оба дефекта существовали до этой итерации и роняли `next build`, то есть
блокировали деплой.

- **`TransactionsTable`**: три `useMemo` вызывались после early-return по
  `isLoading`/`isError`, из-за чего порядок хуков менялся между рендерами.
  `next build` падал на `react-hooks/rules-of-hooks`. Хуки подняты до ветвей.
- **`/finance`**: `useSearchParams()` без границы Suspense — пререндер страницы
  завершался ошибкой `missing-suspense-with-csr-bailout`. Содержимое вынесено в
  `FinancePageContent`, обёрнутый в `Suspense` (как уже сделано в `/repairs` и
  `/crm/deals`); `Suspense` в этом файле импортировался, но не использовался.

### Verification — исправления по code review (2026-08-21)

Проверено на живой БД (`app.inject()`, перехваченный `fetch`):

- **Валидация окружения:** оба MAX-поля пустые → запуск проходит (канал
  выключен); токен задан + секрет пуст → отказ с явным сообщением; токен +
  корректный секрет → проходит; секрет с недопустимыми символами → отказ; то же
  правило подтверждено для Telegram.
- **Webhook:** без заголовка → `401`, с неверным секретом → `401`, с верным →
  `200`.
- **Попытка перехвата:** запрос `register`-кода на телефон существующего
  пользователя и открытие deep-link «чужим» аккаунтом MAX оставляет
  `users.max_user_id` жертвы равным `NULL`.
- **Легитимный вход:** после `/start` привязка ещё `NULL`; после успешного
  `login/verify` (пароль + код) → `users.max_user_id` заполнен.
- **Регистрация без регрессий** на обоих каналах: `201`, адресат перенесён на
  владельца (`max_user_id=777001` для MAX, `telegram_chat_id=777002` для
  Telegram, вторая колонка `NULL`).

`tsc --noEmit` — 0 ошибок в обоих пакетах; `npm run build` проходит; `next build`
собирает 26/26 страниц.

### Verification — MAX и сброс пароля (2026-08-21)

Проверено на живом PostgreSQL 16.15 (локальный экземпляр, отдельная БД
`getvoxly_check`): `schema.sql` применяется без ошибок, миграции `0001`, `0004`–
`0007` идемпотентны — два последовательных прогона проходят с одними `NOTICE …
already exists`. `0003_tenant_slug.sql` падает на `role "app_user" does not
exist`, если не применён `0002_rls_enforce.sql`; это существовавшее поведение,
не связанное с изменениями.

Сценарии прогнаны через `app.inject()` на собранном приложении с реальной БД и
перехваченным сетевым вызовом к платформам:

- **MAX, первая привязка:** `code/request` → `delivered: false` + deep-link
  `https://max.ru/id505030516451_bot?start=auth_…`, код не сгенерирован;
  webhook `bot_started` с `payload` → `max_user_id` привязан, код отправлен,
  deep-link погашен; вызов ушёл на
  `https://platform-api2.max.ru/messages?user_id=…` с токеном в заголовке и
  `format: html`.
- **Повторный `/start` по тому же токену** кода не выдаёт (токен погашен).
- **Регистрация с MAX-сессией** → `201`, `users.max_user_id` заполнен,
  `telegram_chat_id` остался `NULL`.
- **Повторный запрос кода** для того же пользователя → `delivered: true`,
  `deep_link: null`.
- **Кросс-канальная привязка отклонена:** deep-link Telegram, предъявленный
  MAX-webhook, оставляет сессию нетронутой.
- **Telegram без регрессий:** deep-link `t.me/GetVoxlybot`, привязка `chat_id`,
  `parse_mode: HTML`, регистрация `201`.
- **Сброс пароля:** ответы `forgot-password` для известного и неизвестного
  адреса побайтово совпадают; для неизвестного строка не создаётся; подложный
  токен → `400 INVALID_RESET_TOKEN`; валидный → пароль перезаписан (новый
  проверяется argon2, старый отвергается), активных refresh-токенов `0`;
  повторное использование ссылки → `400`; вход с новым паролем → `200`.
- **`503 MAX_UNAVAILABLE`** возвращается только при отсутствии `MAX_BOT_TOKEN`.

Сборка: `tsc --noEmit` — 0 ошибок в `backend/` и `frontend/`; `npm run build`
проходит в обоих пакетах; `next build` собирает 26/26 страниц, включая
`/reset-password` (остаются только ESLint-предупреждения в ранее существовавших
компонентах).

### Known limitations — MAX и сброс пароля

- **Приём сообщений от MAX end-to-end не проверен.** Подписка создана
  (`MAX webhook registered`), обработчик отвечает `401` на запрос без секрета, но
  реальное событие `bot_started` от платформы не приходило: для этого нужно
  открыть бота живым аккаунтом MAX. Путь привязки проверен только через
  `app.inject()` с перехваченным `fetch`.
- **Требование корневого сертификата Минцифры относится к любому новому
  окружению.** На VPS он установлен и вкомпилирован в образ, но на локальной
  машине без него вызовы к MAX API будут падать с `fetch failed`. Для локальной
  разработки: `NODE_EXTRA_CA_CERTS=backend/certs/russian_trusted_root_ca_pem.crt`.
- **Миграции применяются вручную** (`M6.2.7` открыт): `0006` и `0007` уже
  применены на прод-БД, но для любого другого окружения их нужно выполнить до
  пересборки контейнеров, иначе запросы к `max_user_id` и
  `password_reset_tokens` будут падать.
- **Просроченные `password_reset_tokens` не вычищаются** — та же незакрытая
  задача `M0.8.12`, что и для `auth_sessions`.
- **Смена пароля не уведомляется письмом** (`M0.9.9`): факт смены виден только
  по завершённым сессиям.

### Added — Frontend ↔ Backend wiring (M7.3 sprint)

- **`use-repairs.ts`** — полный набор TanStack Query хуков для Сервисного центра:
  `useRepairs`, `useRepair`, `useRepairWorks`, `useRepairParts`,
  `useRepairNotes`, `useRepairPhotos`, `useRepairTotals` + мутации
  `useCreateRepair`, `useUpdateRepair`, `useDeleteRepair`,
  `useChangeRepairStatus`, `useCreateWork`, `useUpdateWork`, `useDeleteWork`,
  `useCreatePart`, `useUpdatePart`, `useDeletePart`, `useCreateNote`,
  `useCreatePhoto`. Типы DTO зеркалят `backend/src/modules/repairs/repairs.types.ts`.
- **`use-invoices.ts`** — TanStack Query слой для Финансов:
  `useAccounts`, `useTransactions`, `useInvoices`, `useInvoice`, `usePnl`
  + мутации `useCreateAccount`, `useTransfer`, `useCreateTransaction`,
  `useCreateInvoice`, `useCreateInvoiceFromRepair`, `useUpdateInvoice`,
  `useMarkInvoicePaid`.
- **Страница `/repairs`** переведена с `MOCK_REPAIR_TICKETS` на `useRepairs`:
  серверная пагинация/фильтр/поиск, статистика «всего / в работе / готовы»,
  `RepairIntakeModal` отправляет `CreateRepairPayload` в `/api/v1/repairs`,
  после создания открывается `RepairReceiptModal`.
- **Страница `/repairs/[id]`** теперь запрашивает `useRepair`, `useRepairWorks`,
  `useRepairParts` и рендерит реальные работы/запчасти через
  `WorkItemsTable` + `PartsTable` + `FinancialSummary`.
- **Страница `/finance`** переведена с `MOCK_ACCOUNTS`/`MOCK_TRANSACTIONS`/
  `MOCK_INVOICES` на `useAccounts`, `useTransactions`, `useInvoices`, `usePnl`:
  KPI-карточки считаются из ответа, вкладка «Счета» использует `InvoiceDTO`,
  «P&L» — `PnlDTO`.
- **Схемы Zod** приведены в соответствие с backend:
  `finance.schema.ts` — `category_name`, `occurred_at`, `category_id`,
  `repair_order_id`, `invoice_id`; `invoice.schema.ts` — `source`,
  `source_label`, `company_id`, `deal_id`, `repair_order_id`, `vat_rate` 0…100;
  `repair.schema.ts` — `defect_photos`, `priority`, `equipment_serial`,
  `package_contents`, `appearance`.
- **`/admin/tenants`** переведён с `MOCK_PLATFORM_TENANTS` на `useAdminTenants`:
  DTO бэкенда маппится в `PlatformTenant` с дефолтами для полей, которых
  нет в текущем API (`owner_name`, `slug`, `installed_modules` и т.д.);
  `ReferralTab` остаётся на моках до появления бэкенд-эндпоинта.
- **Типизация `AccountBalance`** упрощена: удалено поле `type` (оно не
  возвращается `/api/v1/finance/accounts`); `BalanceCards` и `TransferModal`
  переведены на универсальные иконки.

### Verification

- `tsc --noEmit` — 0 ошибок в `frontend/` и `backend/`.
- `next build` — 25/25 страниц собираются, только ESLint-предупреждения
  (неиспользуемые импорты в ранее существовавших компонентах).
- Backend `npm run build` проходит без ошибок.

### Known limitations

- **Аналитика (`/analytics`) и AI-боты (`/ai-bots`) остаются на моках:**
  соответствующие backend-модули не реализованы.
- **Рефералы (`/admin/tenants` → Referral Program) остаются на моках:**
  `GET /api/v1/admin/referrals` не существует.
- **Справочники ремонтов** (мастера, типы оборудования, клиенты для приёмки)
  загружаются из `mock-repairs.ts`: бэкенд пока не экспонирует этих списков.
- **`AccountDTO` не содержит `type`:** иконки счётов в `BalanceCards` пока
  единые (Wallet), цветовая кодировка по типу будет возвращена вместе с
  полем `type` в API.

### Added — тарифная модель маркетплейса и пробный период

Прежняя схема описывала тариф одним числом `price_monthly`, чего для новых
условий недостаточно: базовая CRM считается как пакет + доплата за сотрудников,
AI-агенты и каналы — за каждую единицу. Держать формулу только в коде означало
бы, что цена в БД и цена в интерфейсе могут разойтись, поэтому модель вынесена
в схему.

**Миграция `0005_marketplace_pricing.sql`:**

- `marketplace_modules.billing_kind` (`flat` | `per_seat` | `per_unit`) с
  CHECK-ограничением, плюс `base_price`, `unit_price`, `included_units`,
  `unit_label`, `is_multi`, `category`, `icon`, `trial_days`, `features`,
  `sort_order`.
- `installed_modules.quantity` (CHECK `>= 1`) и `installed_modules.trial_ends_at`.
- Каталог из 9 модулей с русскими названиями и актуальными ценами.

**Цены:**

| Модуль | Модель | Цена |
|---|---|---|
| Базовая CRM | `per_seat` | 600 ₽/мес за 10 пользователей, далее +200 ₽ за каждого |
| Сервисный центр | `flat` | 500 ₽/мес |
| Финансы и счета | `flat` | 500 ₽/мес |
| AI-агенты | `per_unit` | 500 ₽/мес за агента, мульти |
| Telegram, WhatsApp, MAX, Avito, Instagram | `per_unit` | 500 ₽/мес за аккаунт, мульти |

**`modules/marketplace/pricing.ts`** — расчёт вынесен в отдельный модуль на
чистых данных: одна и та же функция считает сумму и для карточки, и для сводки
по подписке, поэтому цифра в интерфейсе не может разойтись со счётом.
Отрицательный излишек мест отсекается (`Math.max(0, …)`): при 3 пользователях из
10 включённых доплаты нет, а не «минус 7 мест».

**Пробный период 14 дней** начисляется при первой установке модуля
(`trial_ends_at = now() + trial_days * INTERVAL '1 day'`). Повторное включение
после отключения новых дней не даёт — история проверяется по
`tenant_audit_log`, потому что строка `installed_modules` при отключении
удаляется. Активность считается на сервере: браузерные часы можно перевести, и
клиент показал бы «бесплатно» для уже платного модуля.

**Новые эндпоинты:** `GET /api/v1/marketplace/billing` (сумма сейчас и после
окончания пробных, число пользователей) и
`PATCH /api/v1/marketplace/modules/:slug/quantity`. `POST …/toggle` принимает
`quantity`.

Число пользователей для `per_seat` считается по таблице `users` на сервере, а не
приходит от клиента: иначе стоимость подписки задавал бы браузер. Количество
ограничено сотней — опечатка в интерфейсе не должна превращаться в счёт на сотни
тысяч рублей.

### Changed — страница `/marketplace`

- Мок-данные (`MOCK_MARKETPLACE_MODULES` с ценами 1990/2490/3990 и «GramJS
  Telegram Gateway») заменены реальным API через TanStack Query.
- Счётчик подключений для мульти-модулей: `−` / `+`, подпись со склонением
  («1 агент», «3 агента», «5 агентов») и расчёт `N × 500 ₽`.
- Бейджи: «14 дней бесплатно» для неподключённого модуля и «Бесплатно ещё N дн.»
  для активного пробного периода.
- Полоса подписки сверху: сумма к оплате и, при активных пробных, сумма после их
  окончания — иначе счёт вырос бы неожиданно.
- Иконки приходят из каталога по имени, а не задаются в коде по слагу: новый
  канал добавляется одной строкой в БД без правки фронтенда.

Слаг `ai_bots` **не переименован** в `ai_agents`, хотя отображается как
«AI-агенты»: он используется типом `ModuleSlug`, гейтом `requireModule`,
компонентом `<Guard>` и строками `installed_modules` существующих арендаторов.
Переименование потребовало бы миграции данных ради косметики.

### Verification — live VPS (2026-08-20)

- Миграция проверена на отдельной БД на состоянии «до»: старые записи
  (Service Center 1990, Finance 2490, AI Bots 3990) перезаписаны, установленный
  модуль сохранил подключение и получил `quantity = 1`; повторный запуск
  идемпотентен. На проде каталог из 9 модулей, названия в `installed_modules`
  подтянуты к новым.
- Формулы: 11 проверок, включая границы — 10 пользователей → 600 ₽,
  11 → 800 ₽, 15 → 1600 ₽, 0 → 600 ₽; `per_unit` при `quantity = 0` → 500 ₽.
- API: `GET /modules` отдаёт все 9 с корректной моделью и суммами; подключение
  Telegram выдало `trialEndsAt` через 14 дней; `PATCH …/quantity` изменил
  количество на 3; `quantity` у `flat`-модуля отклонён; `quantity: 200` →
  `VALIDATION_ERROR`.
- **Пробный период не выдаётся дважды**: отключение и повторное включение
  Telegram вернуло `trialEndsAt: null`.
- Сводка: при 5 подключённых модулях (2 в пробном) — 1500 ₽ сейчас и 3600 ₽
  после окончания пробных.
- Страница: SSR-разметка отдаётся на русском в светлой теме, в бандле найдены
  все 15 контрольных строк нового интерфейса, старых мок-данных нет ни одной из
  7 проверенных подстрок.
- Следы тестовых переключений на портале `voxly` откатаны, включая записи
  журнала: иначе владелец не получил бы честные 14 дней при реальном подключении.
- `tsc --noEmit` — 0 ошибок в обоих пакетах; `next build` — 25/25 страниц;
  контейнеры `healthy`; стек `/opt/automation` не затронут.

### Known limitations — тарификация

- **Списаний нет.** Модель и суммы посчитаны, но платёжный провайдер не
  подключён, счетов за подписку система не выставляет и доступ по окончании
  пробного периода не ограничивает (`M5.2.6`, `M5.2.10`).
- **Каналы — только тарифные позиции.** Подключение Telegram/WhatsApp/MAX/
  Avito/Instagram создаёт запись в `installed_modules` и влияет на сумму, но
  транспорта сообщений за ними пока нет: экранов чатов и приёма сообщений в
  проекте не существует. Из перечисленного реально работает только
  Telegram-бот авторизации — это отдельный механизм.
- **`quantity` не сверяется с фактом.** Можно указать 5 AI-агентов, создав
  одного: связи между счётчиком тарифа и реальными сущностями нет.
- **Пробный период привязан к модулю, а не к аккаунту канала.** Задание
  описывало trial «для каждого подключаемого аккаунта»; сейчас
  `installed_modules` — одна строка на модуль, поэтому второй и последующие
  аккаунты того же канала попадают в уже начатый период. Для отдельных сроков
  нужна таблица подключений с записью на аккаунт.
- **Тариф `per_seat` для базовой CRM не гейтит добавление пользователей**:
  сумма пересчитывается, но лимит не проверяется.

### Added — почтовый сервис (Nodemailer + SMTP.bz)

- **`backend/src/services/email.service.ts`** — транспорт создаётся один раз и
  переиспользуется (пул на 3 соединения): создание транспорта на каждое письмо
  открывало бы новое TLS-соединение и упиралось в лимиты провайдера. Таймауты
  10/10/20 с, чтобы зависший SMTP не держал HTTP-запрос пользователя.
- Методы `sendVerificationEmail(to, code)`, `sendWelcomeEmail(to, subdomain)`,
  `sendTestEmail(to)` и `verifyConnection()`.
- **Брендированный HTML-шаблон**: логотип Voxly, прехедер, блок кода или кнопка,
  подпись команды. Вёрстка на таблицах и inline-стилях — Outlook и Mail.ru
  игнорируют внешние стили, flexbox и grid. У каждого письма есть текстовая
  версия: без неё спам-фильтры понижают рейтинг, а часть клиентов показывает
  пустое тело.
- **`POST /api/v1/admin/test-email`** под `requirePlatformOwner`. Сначала
  `verify()` соединения, затем письмо; при отказе — `502` с причиной. Адрес
  по умолчанию — почта самого владельца, чтобы эндпоинт нельзя было
  использовать как отправщик на произвольные адреса.
- Приветственное письмо при регистрации отправляется **без ожидания**: арендатор
  уже создан, и недоступность SMTP не должна превращать успешную регистрацию в
  ошибку. Отказ только логируется.

Порт 465 (неявный TLS) выбран после проверки с сервера: 465, 587, 25 и 2525 все
открыты, поэтому fallback на 587/STARTTLS не потребовался. `SMTP_PASS` лежит в
`.env` (режим 600), остальные параметры — в compose: они не секретны.

### Changed — светлая тема по умолчанию

- `<html class="light">` в разметке + инлайновый блокирующий скрипт, который
  включает тёмную **только** при явно сохранённом выборе. Порядок инвертирован
  относительно прежней логики: раньше дефолтом была тёмная, и скрипт искал
  `=== 'light'`.
- Палитра светлой темы задана в hex, а не oklch, чтобы совпадала с требованиями
  буквально: фон страницы `#f8fafc`, карточки и сайдбар `#ffffff`, границы
  `#e2e8f0`, основной текст `#0f172a`, вторичный `#475569`.
- **Акцент переведён на оранжевый** через переопределение токенов на `:root`:
  `--color-amber-500: #f97316`, `--color-amber-400: #ea580c`. Токен `amber-500`
  в разметке остался историческим именем — так акцент стал единым в обеих темах
  без правки сотен вхождений.
- Отдельно переопределены границы карточек: `slate-800` служит и фоном
  приподнятой поверхности, и цветом границы, а в светлой теме одно значение не
  может быть и почти белым фоном, и видимой границей.

### Changed — полная русификация интерфейса

Переведены сайдбар и шапка, все страницы CRM, модули (Сервисный центр, Финансы,
AI-боты, Маркетплейс), админ-разделы, модальные окна, пустые состояния,
уведомления и все toast-сообщения. Заголовок и описание приложения тоже на
русском.

Переводились **только** видимые строки. Ключи объектов, `value` селектов, слаги
модулей и статусы (`closed_won`, `in_progress`, `intake`) оставлены как есть:
они сравниваются с данными бэкенда, и их перевод сломал бы фильтры и переходы
статусов.

### Fixed — расхождения, обнаруженные при проверке

- **Русский и светлая тема не доезжали до браузера.** Файлы на сервере
  оставались прежними: в `/opt/getvoxly/frontend/src/app/layout.tsx` стояло
  `className="dark"`, а в `Sidebar.tsx` — английские подписи. Правки существовали
  только локально. Исправлено синхронизацией и пересборкой с `--no-cache` после
  `stop` + `rm` контейнера.
- **В UI показывался домен `getvoxly.com`** вместо `getvoxly.ru` — в мастере
  онбординга и в двух админ-компонентах (4 вхождения). Пользователь видел
  неверный адрес своего портала.

### Changed — портал и почта владельца платформы

- Создан арендатор `Voxly Platform` со слагом **`voxly`**
  (`c0000000-0000-0000-0000-000000000001`), суперадмин перепривязан к нему с
  `demo`. Портал владельца — `https://voxly.getvoxly.ru`.
- Почта суперадмина: `anton@genadich.com` (заменяет `anton@genadich.ru` и
  `anton@test.getvox.ly`). `telegram_chat_id = 5973721183` и
  `platform_role = 'platform_owner'` сохранены — в `SET` их нет.
- Новому арендатору установлены все три модуля: без них Сервисный центр,
  Финансы и AI-боты исчезли бы из навигации владельца.
- `02-seed.sql` приведён к тем же значениям, иначе чистая установка воссоздала
  бы старый `demo` и прежнюю почту.

### Verification — live VPS (2026-08-20)

- `POST /api/v1/admin/test-email` → `200`, `sent: true`,
  `messageId: <0beff7cf-…@getvoxly.ru>`, `connectionVerified: true`. Письмо
  доставлено на `anton@genadich.com`. Под токеном обычного владельца
  арендатора — `403`.
- 14 страниц портала проверены запросами с сессией: на всех
  `<html class="light">` и **ноль** англоязычных остатков из контрольного списка
  из 27 подстрок. Страница входа: `class="light"`, скрипт ставит `light` по
  умолчанию, все ожидаемые русские строки на месте, английских нет.
- `SELECT` по требованию задания: пользователь `anton@genadich.com` —
  `platform_owner`, `tenant_id = c0000000-…`; тенант `voxly` — `Voxly Platform`.
- `https://voxly.getvoxly.ru/login` → `200`; `/dashboard` без сессии → `307` на
  `/login`. Запрос кода входа вернул `delivered: true` без deep-link — код
  доставлен в Telegram напрямую.
- `tsc --noEmit` — 0 ошибок в обоих пакетах; `next build` — 25/25 страниц,
  Middleware 34.5 kB; контейнеры `db`/`backend`/`frontend` — `healthy`; стек
  `/opt/automation` не затронут.

### Known limitations — почта и локализация

- **Домен `getvoxly.ru` в SMTP не проверен на SPF/DKIM/DMARC.** Письма уходят и
  доставляются, но без корректных DNS-записей часть провайдеров может
  складывать их в спам. Настройка записей — на стороне DNS, не кода.
- **`sendVerificationEmail` реализован, но не подключён к потоку входа.** Код
  подтверждения доставляется через Telegram; e-mail остаётся резервным каналом
  для будущего сценария «код на почту», которого в UI пока нет.
- **Мок-данные остались частично на английском** (`lib/mock/*`): это фикстуры
  для незавершённых экранов, а не UI-строки. Заменятся вместе с подключением
  соответствующих API.
- **Светлая тема проверена на структуру, не на попиксельный контраст.** Точечные
  места с полупрозрачными наложениями (`bg-slate-800/50`) переопределены
  вручную; полный визуальный аудит всех экранов в светлой теме не выполнялся.

### Added — авторизация через Telegram-бота (@GetVoxlybot)

- **`modules/auth/telegram.service.ts`** — доставка кодов через Bot API:
  `sendMessage` при известном `chat_id`, deep-link `?start=auth_<token>` при
  первой привязке, приветствие и сообщение о просроченной ссылке. Явный таймаут
  10 с: без него зависший вызов Bot API держал бы HTTP-запрос пользователя.
- **`modules/auth/auth-session.service.ts`** + таблица `auth_sessions`
  (миграция `0004_telegram_auth.sql`) — OTP на этапе регистрации, когда
  пользователя ещё нет. Прежняя `otp_codes` ключуется по телефону
  существующего пользователя и для этого не годилась. Хранит связку
  «телефон + e-mail + канал», хеш кода, `deep_link_token` и признаки
  `delivered/verified/consumed`.
- **`users.telegram_chat_id`** с частичным уникальным индексом: один
  Telegram-аккаунт не может управлять несколькими учётными записями, иначе в
  один чат приходили бы коды для разных логинов.
- **Новые эндпоинты:** `POST /auth/code/request` (лимит 5/мин — каждый вызов
  отправляет сообщение в чужой чат), `GET /auth/code/status` (опрос доставки),
  `POST /auth/telegram/webhook`, `POST /auth/login/verify` (пароль + код).
- **Автоматическая регистрация webhook при старте** (`server.ts`).

### Fixed — у бота был прописан webhook на удалённый сервис

`getWebhookInfo` показал `https://api.getvoxly.ru/bots/platform/webhook` —
адрес снятого легаси-стека, отдающий `404`. Telegram молча доставлял туда все
обновления, поэтому привязка чата не работала бы даже при корректном коде.
Адрес теперь прописывается автоматически на старте, чтобы он не мог разойтись
с фактическим маршрутом. Проверено: `url` указывает на живой эндпоинт,
`pending_update_count: 0`, `last_error` отсутствует.

### Changed — экраны входа и регистрации

- **`/register` сведён к пяти полям:** адрес портала (slug с живой проверкой),
  e-mail, пароль, повтор пароля, телефон, плюс переключатель Telegram/MAX и
  поле кода. Поля «Название компании» и «Имя» убраны — значения выводятся из
  slug и e-mail. Кнопка «Зарегистрироваться» активна только после доставки кода.
- **`/login`:** e-mail, пароль, выбор канала доставки и код. Пароль проверяется
  **до** кода: код не должен служить заменой пароля.
- **MAX** присутствует в UI, но транспорт не подключён: канал возвращает
  `MAX_UNAVAILABLE` с понятным текстом вместо тихого отказа.

### Added — единый интерфейс владельца платформы

- Блок «Управление платформой» в том же сайдбаре, что и CRM: «Все компании»,
  «Тарифы и биллинг», «Метрики системы», «Системные логи». Видимость по
  `platform_role`, а не по тенантной роли `owner`.
- Страницы `/admin/tenants|billing|metrics|logs` внутри группы `(dashboard)`,
  поэтому сайдбар и заголовок общие с рабочей CRM.
- **`admin-platform.routes.ts`** — `GET /api/v1/admin/billing` (распределение по
  планам, расчётный MRR) и `GET /api/v1/admin/logs` (аудит по всем арендаторам,
  фильтр и пагинация). Оба под `requirePlatformOwner`.
- **`PlatformOwnerGuard`** — состояние «Доступ закрыт» вместо пустой страницы.

### Verification — live VPS (2026-08-20)

Проверено на реальной регистрации пользователя, а не только синтетически:

- Создан арендатор `remtoua` (`trial`); в `auth_sessions` запись прошла путь
  `delivered → verified → consumed`, в `users` привязан
  `telegram_chat_id = 8837637076`. Бот доставил код в чат.
- Повторный запрос кода для этого пользователя вернул `delivered: true` без
  deep-link — привязанный чат больше не требует открывать бота.
- Webhook: `/start auth_<token>` с корректным секретом → `200` и привязка; без
  секрета → `401`; выдуманный `chat_id` → в логах
  `Bad Request: chat not found`, сессия помечается недоставленной, а не «висит».
- `MAX_UNAVAILABLE` возвращается на выбор MAX.
- `/admin/*` под токеном `platform_owner` → `200` на всех четырёх; под токеном
  обычного владельца арендатора → `403` на всех четырёх, при этом его
  `/crm/contacts` → `200`; без токена → `401`.
- Браузер: `/register` содержит ровно 5 полей (`slug`, `email`, `password`,
  `password_confirm`, `phone`), переключатель Telegram/MAX, кнопки «Получить
  код» и «Зарегистрироваться», ссылку «Войти». `/login` — e-mail, пароль,
  выбор канала, «Войти», ссылка «Зарегистрировать компанию».
- Браузер: у `platform_owner` в сайдбаре виден блок «УПРАВЛЕНИЕ ПЛАТФОРМОЙ» с
  4 ссылками, все страницы отдают реальные данные (2 компании, 1 активная,
  1 пробная). У обычного владельца блока нет, прямой переход на `/admin/tenants`
  показывает «Доступ закрыт».
- Миграция `0004` проверена на отдельной БД, повторный запуск идемпотентен;
  в схеме 29 таблиц. `tsc --noEmit` — 0 ошибок в обоих пакетах,
  `next build` — 25/25 страниц, Middleware 34.5 kB.

### Known limitations — Telegram-авторизация

- **Коды и сессии живут в PostgreSQL, а не в Redis.** В задании допускалось «в
  памяти / Redis», но Redis в стек не развёрнут, а память процесса не подошла
  бы: при перезапуске контейнера все ожидающие подтверждения сессии
  обнулились бы. Отдельная таблица с TTL решает это без нового инфраструктурного
  компонента; чистка просроченных строк пока не автоматизирована (нужен cron
  или BullMQ).
- **Частичный сигнал перебора на `/auth/code/request`.** Ответ различает
  «чат привязан» и «не привязан», а не «пользователь существует»: известный
  e-mail без привязанного Telegram отвечает так же, как неизвестный. Полностью
  одинаковым ответ сделать не удалось, не отказавшись от deep-link для новых
  пользователей.
- **MAX (RuMAX) не подключён** — значение допускается схемой, отправка
  отвечает `503 MAX_UNAVAILABLE`.
- **Вход по паролю без кода остаётся доступен** (`POST /auth/login`): его
  использует восстановление сессии и он нужен для обратной совместимости.
  Обязательный второй фактор — это `/auth/login/verify`, который использует
  новая форма. Чтобы 2FA стала обязательной, старый маршрут нужно закрыть
  отдельным решением (это меняет поведение существующих клиентов).
- **`tenants.name` и имя владельца заполняются автоматически** из slug и
  e-mail: полей в форме больше нет, а UI смены названия ещё не сделан
  (`M5.1.2`).
- **Раздел «Системные логи» показывает аудит действий, а не stdout приложения.**
  Логи pino пишутся в контейнер, агрегатора нет — читать файлы контейнера из
  HTTP-обработчика небезопасно, поэтому раздел честно оговаривает это в UI.
- **Тарифы и MRR — расчётные.** Таблиц `plans`/`subscriptions` нет (`M5.2.7`),
  платёжный провайдер не подключён; прайс задан в коде, а сумма считается как
  «цена × число активных». В UI выведена явная оговорка.

### Fixed — цикл редиректа на /login

Найдена и устранена корневая причина, а не симптом: **`middleware.ts` никогда не
исполнялся в production**. Файл лежал в `frontend/middleware.ts`, но приложение
использует каталог `src/`, поэтому Next.js требует `src/middleware.ts`.
Подтверждено сборкой: `middleware-manifest.json` содержал `"middleware": {}` —
ноль записей. Следствия:

- Защита маршрутов работала только на клиенте. Любой защищённый URL отдавал
  `200` без токена, а редирект на `/login` выполнял уже смонтированный React —
  отсюда «молчаливая перезагрузка» вместо ошибки.
- Все прежние правки матчера (спринт 12) не имели эффекта, хотя выглядели
  корректно.

После переноса в `src/middleware.ts` middleware компилируется (34.5 kB) и
проверено `curl`: защищённый маршрут без cookie → `307 → /login?redirect=…`,
с cookie → `200`, `/login` при активной сессии → `307` в приложение.

Дополнительно устранены три механизма, каждый из которых сам по себе
воспроизводил цикл:

- **Cookie была host-only и session-only.** Без `Domain=.getvoxly.ru` она не
  отправлялась на `firma.getvoxly.ru`, а без `Max-Age` исчезала при
  перезапуске браузера, тогда как refresh-токен в `localStorage` оставался.
  Хранилища расходились: middleware считал пользователя гостем, приложение —
  авторизованным.
- **`401` от `/auth/login` трактовался как истёкшая сессия.** `apiClient`
  запускал refresh, затем чистил сессию и уводил на `/login`. Неверный пароль
  выглядел как перезагрузка формы без сообщения. Добавлен список
  `CREDENTIAL_PATHS`: для `/auth/*` ответ `401` — это финальный ответ, а не
  повод обновлять токен.
- **`/login` не отпускал уже авторизованного пользователя.** Теперь и
  middleware, и сама форма уводят его в приложение; `?redirect=` не может
  указывать на `/login`.

### Fixed — прочее

- **Сессия не переживала переход на поддомен.** `localStorage` привязан к
  origin, поэтому после входа на `app.getvoxly.ru` и редиректа на
  `demo.getvoxly.ru` refresh-токена там не было: сессия не восстанавливалась,
  права оставались пустыми и каждая страница показывала «No access to
  contacts». Обнаружено в браузере — URL выглядел авторизованным, а интерфейс
  нет. Оба токена продублированы в cookie с `Domain=.getvoxly.ru`.
- **CORS блокировал вход со всех поддоменов.** `CORS_ORIGIN` перечислял три
  фиксированных хоста, поэтому preflight с `Origin: https://firma.getvoxly.ru`
  падал и войти из портала арендатора было невозможно. Добавлен
  `corsOriginMatcher()` с шаблоном `https://*.getvoxly.ru`, раскрывающимся
  ровно в одну метку: `getvoxly.ru.evil.com` и `a.b.getvoxly.ru` отклоняются
  (15 проверок).
- **Переключатель темы не работал.** Он ставил класс `light` на `<html>`, но в
  проекте нет ни одного варианта `dark:` и ни одного правила на `.light` —
  внешний вид не менялся, а выбор не сохранялся. Tailwind 4 компилирует утилиты
  в `var(--color-slate-*)`, поэтому светлая тема сделана переопределением этих
  переменных в `globals.css`: существующая разметка не менялась. Выбор хранится
  в `localStorage` и применяется инлайновым скриптом до первой отрисовки, чтобы
  не было вспышки тёмной темы.

### Added — персональные поддомены арендаторов

- **`tenants.slug`** (миграция `0003_tenant_slug.sql`): уникальный глобально,
  с CHECK-ограничением формата DNS-метки, плюс таблица `reserved_slugs`
  (32 служебных имени: `api`, `app`, `www`, `admin`, `n8n`, `baserow` и др.).
  Миграция заполняет slug существующим арендаторам транслитерацией имени,
  разводит коллизии суффиксом из `id` и идемпотентна.
- **`POST /auth/register`** — создаёт арендатора, его поддомен и владельца
  (роль `owner`, 19 permissions) в одной транзакции и сразу выдаёт токены.
  Гонку двух регистраций за один slug разрешает уникальный индекс: `23505`
  переводится в ошибку поля, а не в `500`.
- **`GET /auth/slug-available`** — живая проверка занятости для формы.
  Носит рекомендательный характер; арбитром остаётся индекс в БД.
- **`tenant.slug` в ответах `/auth/*`**, чтобы frontend знал, на какой поддомен
  перенаправлять.
- **`src/middleware.ts`** извлекает поддомен из `Host` и передаёт его в
  приложение заголовком `x-tenant-slug`. Хосты `getvoxly.ru`, `www`, `app`,
  `api`, `admin` считаются платформенными, а не арендаторскими;
  `/superadmin` на поддомене арендатора недоступен.
- **`/register`** — форма на русском: автогенерация slug из названия компании с
  транслитерацией кириллицы («ООО Ромашка Плюс» → `ooo-romashka-plyus`),
  индикатор занятости, подтверждение пароля. После регистрации владелец
  попадает на `https://{slug}.getvoxly.ru/dashboard`.
- **`TenantPortalGuard`** возвращает пользователя в свой портал, если он открыл
  чужой поддомен. Это навигационное удобство, а не контроль доступа: изоляцию
  обеспечивают токен и RLS.
- **Формы входа и регистрации переведены на русский** целиком, включая
  Zod-сообщения и тексты ошибок сервера (`Invalid email or password` →
  «Неверный e-mail или пароль»). Ошибки показываются и на поле, и как toast.

### Verification — live VPS (2026-08-20)

- `curl`: preflight allowed для `demo/firma/app/getvoxly.ru`, blocked для
  `evil.com`, `getvoxly.ru.evil.com`, `a.b.getvoxly.ru`.
- `curl` по цепочке редиректов: защищённый маршрут без cookie → ровно 1 редирект
  на `/login`; `/login` с cookie → ровно 1 редирект в приложение. Цикла нет.
- Регистрация через API: `201`, slug `firma`, роль `owner`, 19 permissions;
  повторный slug → «Этот поддомен уже занят», `api` → «зарезервирован».
- Изоляция: новый арендатор видит `0` контактов demo-арендатора,
  `/admin/metrics` → `403`.
- Браузер (чистый контекст): неверный пароль показывает «Неверный e-mail или
  пароль» и форма сохраняет значения; верный — вход и переход на
  `demo.getvoxly.ru/crm/contacts`, cookies scoped на `.getvoxly.ru`, в сайдбаре
  «Test Tenant / demo.getvoxly.ru» и все три модуля.
- Браузер: регистрация «Ромашка Плюс» → `romashka.getvoxly.ru/dashboard`;
  открытие чужого портала возвращает в свой.
- Тема: фон меняется с `oklch(0.129…)` на `oklch(0.984…)`, выбор сохраняется
  после перезагрузки.
- Юнит-проверки логики: 16 кейсов разбора `Host`, 15 кейсов CORS.
- Миграция `0003` проверена на отдельной БД, включая имена `--`, пустое,
  кириллицу, дубликаты и >63 символов; повторный запуск успешен. Первая версия
  падала на CHECK (имя `--` давало slug `-84591a`) — порядок шагов исправлен.
- Тестовые арендаторы удалены: в БД остались 1 арендатор и 1 пользователь.
- В схеме теперь 28 таблиц (добавлена `reserved_slugs`); `tsc --noEmit` — 0 ошибок
  в обоих пакетах, `next build` собирает `/register` и Middleware (34.5 kB).

### Known limitations — регистрация и поддомены

- **E-mail не подтверждается.** `POST /auth/register` создаёт арендатора сразу,
  поэтому занять поддомен можно с любым адресом (`M0.7.10`).
- **Rate limit общий** — 100 запросов в минуту на IP. Для `/auth/register` и
  `/auth/slug-available` этого мало: поддомены можно перебирать и занимать
  пачками (`M0.7.11`).
- **Поддомен нельзя изменить после регистрации** — интерфейса нет, только прямой
  `UPDATE` в БД (`M0.7.9`, вместе с `M5.1.2`).
- **`platform_scope` и `x-tenant-slug` — не credential.** Заголовок ставит
  middleware, и подделать его извне нельзя (Next.js перезаписывает входящий), но
  строить на нём авторизацию нельзя: доступ определяют токен и RLS.
- **Токены по-прежнему доступны JS.** Теперь их две копии (localStorage и
  cookie без `httpOnly`), что не меняет модель угроз по сравнению с прежней
  версией, но расширяет поверхность: при XSS утекает и refresh-токен. Целевое
  состояние — `httpOnly`-cookie со стороны backend (`M0.6.5`).
- **Локальная разработка остаётся на одном origin.** `slug.localhost` не
  разрешается, поэтому `tenantPortalUrl()` возвращает относительный путь, и
  поведение поддоменов на localhost не воспроизводится.

### Added

- Superadmin-панель платформы: глобальная роль `platform_owner`
  (`users.platform_role`, миграция `0001_platform_role.sql`), гейт
  `requirePlatformOwner` в бэкенде, `GET/PATCH /api/v1/admin/tenants`
  (счётчики пользователей/модулей, смена плана), новый
  `GET /api/v1/admin/metrics` (счётчики сущностей, размер/uptime/коннекты БД,
  заглушка очереди до BullMQ), фронт `/superadmin` с
  `PlatformOwnerGuard` + middleware-защитой, хуки `lib/api/use-admin.ts`.
  Тенантная роль `owner` больше не открывает платформенные роуты.
- Production-деплой на VPS (`/opt/getvoxly`, docker compose): `backend/Dockerfile`
  (node:22-alpine, two-stage, порт 4000), `frontend/Dockerfile` (Next.js
  Standalone, порт 3000), `backend/src/db/02-seed.sql` (владелец +79150946944,
  роль owner, все модули установлены). Сервисы подключены к внешней сети
  `automation_automation_net` для проксирования через Nginx Proxy Manager:
  `api.getvoxly.ru` → backend:4000, `app/getvoxly.ru` → frontend:3000 (SSL
  Let's Encrypt, хосты npm 5/6/7).
- Легаси-стек `docker_*` (twenty, saas portal/api/worker, bot-services,
  ai-telegram/whatsapp workers, evolution-api, gramjs/max bridges, traefik,
  pgbouncer/postgres-control, redis) снят вместе с сетью `docker_voxly-net` и
  его volumes. Стек `/opt/automation` (n8n, nocodb, npm, postgres, redis,
  baserow) и сеть `automation_automation_net` не затронуты.

### Verification — live VPS (2026-08-20)

Проверено на 150.241.98.135, а не только статически:

- `docker ps`: `getvoxly-db-1` (35h, healthy), `getvoxly-backend-1` и
  `getvoxly-frontend-1` (24h, healthy). Контейнеров `docker-*` не осталось;
  все пять `automation-*` + `baserow` живы.
- `docker network ls` — только `automation_automation_net` и штатные
  bridge/host/none; `docker_voxly-net` удалена.
- `docker volume ls` — `getvoxly_pg_data` и `baserow_data`; чужих volumes нет.
- БД: 27 таблиц в `public`, 18 таблиц с включённым RLS и 18 политик,
  `repair_counters` с PK `(tenant_id, counter_type, year)`. Seed-пользователь
  `+79150946944` — `role=owner`, `platform_role=platform_owner`, 19 permissions;
  установлены `service_center`, `finance`, `ai_bots`.
- `GET /health` → `200 {"status":"ok","database":"up"}` локально и через
  `https://api.getvoxly.ru/health`. `https://getvoxly.ru` и
  `https://app.getvoxly.ru` → `200`.
- Ресурсы: RAM 9.7Gi total / 6.4Gi available, диск `/` 72G из 99G (77%).

### Security — реально работающая изоляция арендаторов (RLS)

До этой итерации RLS был декоративным: политики существовали, но не
ограничивали ни одной строки. Причин было две, и обе обязательны к устранению —
одной недостаточно:

1. `FORCE ROW LEVEL SECURITY` не был выставлен, а владелец таблиц не подпадает
   под политики без него.
2. Приложение подключалось ролью `getvoxly`, которая в образе postgres является
   `SUPERUSER` с `rolbypassrls`. Такую роль не останавливает даже `FORCE`.

Что сделано:

- **`backend/src/db/migrations/0002_rls_enforce.sql`** — новая роль `app_user`
  (`NOSUPERUSER`, `NOBYPASSRLS`, только DML-права), `FORCE ROW LEVEL SECURITY`
  на 18 таблицах, `ALTER DEFAULT PRIVILEGES` (иначе таблицы будущих миграций
  оказались бы недоступны приложению). Владелец `getvoxly` остаётся только для
  миграций и `docker-entrypoint-initdb.d`. Роль создаётся через `\gexec`, а не
  `DO`-блоком: psql не подставляет переменные внутри dollar-quoted строк, и
  секрет попал бы в БД буквальным текстом.
- **`backend` подключается как `app_user`** (`DATABASE_URL` в compose).
- **Автоматический tenant-контекст в `db/client.ts`.** GUC `app.tenant_id`
  выставляется на каждом checkout соединения из пула, а не в каждом вызове:
  ~40 существующих `query()` пришлось бы переводить руками, и любой
  пропущенный молча возвращал бы 0 строк после включения RLS. Значение
  сбрасывается (`RESET`) при возврате соединения в пул, иначе следующий запрос
  унаследовал бы чужой tenant.
- **`invoice_items` получил явный `WITH CHECK`.** Под `FORCE` политика без него
  использует для записи выражение `USING`, что отклоняло бы вставку позиций
  счёта в той же транзакции, где создаётся сам счёт.
- **Платформенный скоуп для superadmin.** Панель считает метрики по всем
  арендаторам, поэтому `requirePlatformOwner` (уже проверивший
  `users.platform_role`) выставляет `app.platform_scope=on`, а политики
  пропускают такие чтения. В `WITH CHECK` этот признак сознательно не входит:
  читать за всех нужно, писать от их имени — нет.

### Fixed

- **`POST /auth/login` возвращал `401` для сид-владельца.** Хеш в `02-seed.sql`
  не соответствовал заявленному паролю `test-password-123` (и ни одному
  другому), поэтому вход по e-mail на проде был невозможен. Хеш перегенерирован
  той же библиотекой argon2id, которой пароль проверяется, и сверен парой
  `verify(hash, password) = true` / `verify(hash, "wrong") = false`.
- **Секреты вынесены из репозитория.** `POSTGRES_PASSWORD` и `JWT_SECRET` были
  литералами в `docker-compose.yml`; теперь читаются из `.env` (режим `600`,
  вне git) с обязательной проверкой `${VAR:?}`. Прежние значения считаются
  раскрытыми и заменены, пароль роли `getvoxly` в живой БД тоже сменён.
  Добавлены `.gitignore` и `.env.example`.
- **`AsyncLocalStorage.enterWith()` не доживал до запроса.** Первая версия
  tenant-контекста использовала `enterWith` в хуке `authenticate`; значение
  терялось на первом же `await`, потому что continuation возобновляется в том
  фрейме, который был захвачен при её планировании. Симптомы на проде были
  ровно такие: `42501 new row violates row-level security policy` при создании
  контакта и пустой `installed_modules` (все модули выглядели неустановленными
  → каждый module-gated маршрут отдал бы 403). Заменено на `run()` со
  изменяемым holder-объектом: scope открывается в `app.ts` хуком `onRequest` в
  callback-форме, а `authenticate` дописывает в него tenant.

### Verification — live VPS (2026-08-20)

Изоляция проверена на живой БД ролью `app_user`, а не только статически:

| Проверка | Результат |
|---|---|
| Без tenant-контекста | 0 строк |
| Контекст тенанта A | видит только свою запись |
| A читает B явным `WHERE tenant_id = B` | 0 строк |
| Контекст тенанта B | видит только свою запись |
| Кросс-тенантная запись | `ERROR: new row violates row-level security policy` |
| `platform_scope=on` | видит обоих арендаторов |
| Запись под `platform_scope` | отклонена |
| `invoices` + `invoice_items` в одной транзакции | проходит, позиции не видны второму тенанту |

End-to-end через API и браузер:

- `POST /auth/login` (локально и через `https://api.getvoxly.ru`) отдаёт
  `access_token` + `refresh_token`.
- В БД лежали 2 контакта разных арендаторов; `GET /api/v1/crm/contacts` под
  токеном тенанта A вернул ровно 1, а поиск по имени чужой записи — 0.
- `POST /api/v1/crm/contacts` создаёт запись под `FORCE` RLS.
- `GET /api/v1/marketplace/modules` — все три модуля `installed: true`;
  module-gated `GET /api/v1/repairs` отвечает `200`.
- `GET /api/v1/admin/metrics` и `/admin/tenants` считают по всей платформе.
- Браузер: `https://app.getvoxly.ru/login` → вход по e-mail → редирект на
  `/crm/contacts`, реальные tenant/пользователь в сайдбаре, все три модуля в
  навигации.
- `tsc --noEmit` — 0 ошибок; `docker-compose build` обоих образов успешен;
  контейнеры `db`/`backend`/`frontend` — `healthy`; стек `/opt/automation`
  (5 контейнеров + baserow) не затронут.
- Тестовые данные и служебная БД `rls_test` удалены: в БД остались 1 арендатор,
  1 пользователь, 0 контактов.

### Known limitations

- `schema.sql` и `02-seed.sql` монтируются в `docker-entrypoint-initdb.d`,
  поэтому применяются **только на первом старте чистого volume**. Изменения
  схемы на работающей БД идут отдельными миграциями, но версионной истории
  по-прежнему нет (`M6.2.7` открыт): миграции применяются вручную.
- Вне tenant-контекста (`/health`, поиск пользователя и OTP до входа) запросы
  идут без GUC. Это осознанно: `users`, `otp_codes`, `refresh_tokens` и
  `tenants` не под политикой tenant_isolation, иначе вход был бы невозможен —
  их изоляцию держат явные `WHERE`.
- `platform_scope` — это GUC на общем пуле, а не отдельная роль. Признак
  выставляется только гейтом `requirePlatformOwner` после проверки
  `users.platform_role`, но защита здесь на уровне приложения, не БД.
- Пароль владельца задан статически в сиде и одинаков для новых установок —
  его нужно менять после первого входа. Механизма смены пароля в UI нет.
- Redis/BullMQ не развёрнуты, поэтому очереди (`notifications`,
  `service_notifications`, `invoice_reminders`, `ai_bots`) не работают, а
  `/health` не проверяет Redis.

---

## Спринт 13 — 2026-08-18 — Companies, Deals & Tasks API Wiring

Второй frontend-вертикальный срез после Контактов: Компании, Kanban Сделок,
таймлайн сделки и Задачи переведены с mock/local state на TanStack Query v5 и
реальные Fastify endpoints.

### Added

- `frontend/src/lib/api/use-companies.ts`: `useCompanies`, `useCompanyStats`,
  `useCreateCompany`, `useUpdateCompany`; mutations инвалидируют `['companies']`.
- `frontend/src/lib/api/use-deals.ts`: `usePipelines`, `useDeals`, `useKanban`,
  `useDeal`, `useMoveDealStage`, `useDealTimeline`, `useSendDealMessage`.
  `useMoveDealStage` применяет optimistic update, rollback при ошибке и
  инвалидирует Kanban после завершения.
- `frontend/src/lib/api/use-tasks.ts`: `useTasks`, `useToggleTaskStatus`,
  `useCreateTask`; статусная мутация оптимистично обновляет все cached task
  lists и откатывает их при ошибке.
- `GET /api/v1/crm/deals/pipelines`: tenant-scoped каталог воронок. Он был
  необходим, потому что существующие `GET /deals/kanban` и `POST /deals`
  требуют обязательный UUID `pipeline_id`, но endpoint каталога отсутствовал.

### Changed

- Companies page использует серверный поиск и пагинацию вместо `MOCK_COMPANIES`.
  `CompanyModal` синхронизирован с backend-реквизитами: INN 10/12 цифр, OGRN
  13/15, BIK 9, account number 20; серверные `VALIDATION_ERROR` раскладываются
  через `form.setError`. `CompanyCard` — реальный slide-over со статистикой
  `GET /companies/:id/stats`.
- Deals Kanban получает реальный pipeline catalog и projection. Старые
  hardcoded `STAGE_ORDER`, mock deals, менеджеры и локальный move удалены из
  основной доски. Drag-and-drop и Prev/Next вызывают
  `PATCH /deals/:id/stage`.
- Deal detail загружает `GET /deals/:id` и timeline через
  `GET /deals/:id/messages`; отправка вызывает `POST /deals/:id/messages`.
  Фабричная timeline и fabricated relation panels удалены из detail view.
- Tasks page использует server-side `today`, `overdue`, `my` filters и сохраняет
  Table/Kanban переключатель. Checkbox вызывает `PATCH /tasks/:id/status` с
  optimistic update. Создание задачи использует реальный текущий user UUID;
  mock manager IDs больше не отправляются.
- `company.schema.ts` и `task.schema.ts` приведены к backend Zod contracts.
- API contract `03_02_CRM_API.md` дополнен pipeline catalog и описывает
  ограничения Task DTO: users catalog endpoint пока отсутствует, поэтому UI
  показывает сокращённый `assigneeId`, а не выдуманное имя.

### Fixed

- Не оставил ложную поддержку «создать сделку» через старый `CreateDealModal`:
  он требовал mock contact/company/manager IDs и не мог сформировать валидный
  backend payload (pipeline/stage UUIDs обязательны). Создание сделки остаётся
  отдельным следующим срезом после появления real selectors для контактов,
  компаний и stages.
- Не оставил ложные `deals_count`/`tasks_count` в API-driven DTO: backend их не
  возвращает. Старая UI-модель с fabricated counters не используется в новых
  real views.

### Known limitations

- В schema.sql нет seed pipelines/stages и API не создаёт их. При пустом tenant
  Kanban показывает корректный EmptyState «No pipelines configured».
- Users catalog endpoint отсутствует, `crm_tasks.assignee_id` в БД NOT NULL.
  Поэтому создание задачи назначает её текущему пользователю из auth token;
  `unassigned` не добавлялся в UI, несмотря на старое backend-описание.
- Старые `LeftPanel`, `RightPanel`, `DealRelationsPanel`, `CreateDealModal` и
  mock-компоненты остаются в repository для незавершённых relation/create
  срезов, но не используются в реальных страницах Companies/Deals/Tasks.
- Живой PostgreSQL недоступен в окружении (нет psql и docker daemon), поэтому
  SQL execution на данных tenant не выполнялся.

### Verification

- Frontend `tsc --noEmit` — 0 ошибок.
- Frontend `next build` — успешно, 19/19 страниц.
- Backend `npm run typecheck` — 0 ошибок.
- Backend `npm run build` — успешно.
- Runtime `app.inject()`: все новые company/deal/task paths защищены Bearer;
  pipeline route не перехватывается `/:id`; 9 защитных маршрутных проверок.


## Спринт 12 — 2026-08-18 — Подключение Frontend к Backend

Первый сквозной срез: React Query, реальная аутентификация и модуль Контактов
на живом API. До этого спринта frontend не выполнял ни одного HTTP-запроса —
`apiClient` не был импортирован нигде (эпик M7).

### Added

- **`@tanstack/react-query` v5.101.4** установлен (требование `.cursorrules` §1;
  ранее отсутствовал в `package.json`). `QueryProvider`
  (`lib/api/QueryProvider.tsx`) создаёт `QueryClient` внутри `useState`, а не на
  уровне модуля: общий инстанс при SSR утёк бы кэшем одного пользователя в
  ответ другому. Ретраи отключены для 4xx (детерминированы) и для мутаций
  (неидемпотентны).
- **`lib/auth/session.ts`** — единый источник правды о хранении токенов,
  общий для `apiClient`, `use-auth` и Edge-middleware.
- **`lib/api/use-contacts.ts`** — `useContacts`, `useContact`,
  `useCreateContact`, `useUpdateContact`, `useDeleteContact`. Мутации
  инвалидируют корневой ключ `['contacts']`, поскольку новая запись может
  попасть на любую закэшированную страницу или комбинацию фильтров.
- **`components/shared/Skeleton.tsx`** — `Skeleton` и `SkeletonTable`. shadcn/ui
  в проекте не установлен, поэтому это самостоятельная реализация с тем же API
  (`<Skeleton className="h-12 w-full" />`), что и примитив, на который ссылается
  PRD; замена на настоящий не потребует правок в местах вызова.

### Changed

- **`apiClient` переписан.** Абсолютный `baseURL` из
  `NEXT_PUBLIC_API_URL` (по умолчанию `http://localhost:4000`) — прежний
  `fetch(path)` без хоста уходил на origin Next.js, а не на Fastify.
  Добавлены: типизированные query-параметры (пустые и `undefined` не
  отправляются, так как backend различает отсутствующий и пустой ключ),
  `credentials: "include"` под будущие httpOnly-cookie, обработка `204`,
  и `ApiClientError.fieldErrors()` — маппинг `details` в форму, пригодную для
  `form.setError`.
- **Прозрачное обновление токена.** При `401` выполняется один
  `POST /auth/refresh`, затем исходный запрос повторяется; при неудаче сессия
  очищается и происходит переход на `/login` с сохранением целевого пути.
  Параллельные `401` разделяют один вызов refresh.
- **`use-auth.tsx` работает на реальном API.** `login`, `sendOtp`,
  `loginWithOtp`, `logout` вызывают `/auth/*`. Профиль, роль и **права**
  приходят из ответа сервера — захардкоженный набор из 19 permissions удалён,
  поэтому `<Guard>` наконец отражает реальные права. Восстановление сессии при
  монтировании идёт через `/auth/refresh`, то есть отозванный доступ и
  изменённые права вступают в силу при перезагрузке. Добавлены хуки
  `usePermissions`, `useHasPermission` (учитывает `tenant:admin` как
  надмножество, как в `authorize.ts`), `useIsModuleInstalled`.
- **`PhoneOtpAuth.tsx`** подключён к `useAuth`. Удалены: сравнение кода с
  литералом `"123456"`, фиктивные задержки и редирект на несуществующий
  `/contacts`. Ошибки backend показываются на соответствующем поле. Редирект
  после входа читает `?redirect=`, но принимает только относительные пути —
  иначе параметр стал бы open-redirect.
- **`AuthProvider` поднят в корневой layout.** Он требуется и на `/login`
  (форма OTP вызывает `useAuth`), а провайдер в каждой группе означал бы
  несколько независимых сессий, каждая со своим `/auth/refresh`.
- **`contact.schema.ts` синхронизирована с backend**: `phone` обязателен,
  добавлен обязательный `company_name`, `company_id` проверяется как UUID,
  плоские `custom_position`/`custom_department` заменены на запись
  `custom_fields` (то, что ожидает колонка JSONB). Ранее клиент отправлял
  payload, который сервер отклонял.
- **`ContactModal`** принимает асинхронный `onSubmit` и раскладывает
  `VALIDATION_ERROR` по полям через `form.setError`; ошибки, не сопоставимые с
  полем, показываются в баннере формы. Поля переведены на `register()` вместо
  `watch`/`setValue` на каждый ввод, кнопка окрашена в `amber-500` по палитре
  (была `sky-600`), у всех полей появились `id` и связанные `label`.
- **`ContactCard`** читает DTO API (camelCase). Убраны `deals_count` /
  `tasks_count`, которых API не возвращает, и выдуманная лента активности;
  вместо них показаны реальные метки времени. Добавлено удаление с индикатором.
- **`contacts/page.tsx`** работает на `useContacts`: серверные поиск (с
  дебаунсом 300 мс), фильтр по каналу и пагинация вместо фильтрации массива в
  памяти. Добавлены состояния загрузки (`SkeletonTable`), ошибки (с повтором),
  пустого результата (отдельный текст для «нет данных» и «ничего не найдено»),
  slide-over `ContactCard` по клику на строку, а также `<Guard>` на
  `contacts:read` и на кнопки записи.
- **`Sidebar`** вызывает `logout()` вместо простого перехода на `/login`:
  прежнее поведение оставляло refresh-токен активным и cookie на месте, то есть
  middleware пускал пользователя обратно.

### Fixed

- **`middleware.ts` не защищал ни одну страницу.** Паттерны
  `/^\/(dashboard)/` и `/^\/(admin)/` трактовали имена route groups как
  сегменты URL; группы из URL вырезаются, поэтому реальные пути
  (`/crm/contacts`, `/tenants`, `/finance`, `/marketplace`, `/settings/*`)
  не совпадали ни с одним паттерном и открывались без токена. Матчер переписан
  на фактические префиксы. Дополнительно устранено рассогласование транспорта:
  токен писался в `localStorage`, а middleware читал cookie, поэтому
  единственный реально защищённый путь `/dashboard` всегда отбрасывал на
  `/login`.
- **Гонка при одновременном обновлении токена.** `refreshInFlight ??= …`
  присваивал промис после первого `await`, поэтому параллельные `401` в одном
  тике успевали увидеть `null` и запускали по своему запросу refresh. Так как
  backend отзывает предъявленный токен и трактует повторное использование как
  утечку, второй запрос гасил бы всю семью токенов и разлогинивал
  пользователя. Промис теперь присваивается до любого `await`. Проверено на 5 и
  8 параллельных запросах, в том числе с искусственно замедленным refresh.
- Битые ссылки в админ-layout: `/admin/tenants` → `/tenants` (группа `(admin)`
  не входит в URL), вторая ссылка ведёт на `/settings/referral`.

### Известные ограничения

- **`installedModules` не приходит из API.** Ответ `/auth/*` содержит
  пользователя, права и арендатора, но не список модулей, а `GET /tenant`
  (M0.6.10) не реализован. До его появления предполагаются три засеянных
  модуля, иначе Repairs, Finance и AI Bots полностью исчезли бы из навигации.
  Права при этом полностью реальные.
- **Токен доступен JS.** Middleware работает на Edge, где нет `localStorage`,
  поэтому клиент сам пишет читаемую cookie. Это та же экспозиция к XSS, что и
  в прежней версии с `localStorage`, то есть не регресс, но и не целевое
  состояние: после M0.6.5 (httpOnly-cookie на стороне backend) запись cookie
  на клиенте нужно убрать, middleware при этом не изменится.
- **`switchTenant` теперь бросает `NOT_IMPLEMENTED`.** Для него нужен
  endpoint, выдающий токен другого арендатора; такого нет. Прежняя версия
  подменяла название арендатора локально, создавая впечатление работы.
- **Сквозной прогон на живой БД не выполнялся** — в окружении нет ни `psql`,
  ни запущенного docker-демона. Проверено против стаб-сервера и через
  `app.inject()` на реальном приложении: пути, конверт ошибок, CORS и
  согласованность Zod-схем клиента и сервера.
- Остальные 14 страниц по-прежнему на мок-данных (M7.3.2–M7.3.8).

### Проверка

- `tsc --noEmit` — 0 ошибок в обоих пакетах; `next build` — успешно, 19/19
  страниц; `npm run build` в backend — успешно.
- 0 вхождений `any`, `@ts-ignore`, `@ts-expect-error` во frontend.
- `apiClient`: 15 проверок (baseURL, Bearer, пропуск пустых query-параметров,
  `204`, нормализация `VALIDATION_ERROR`, refresh-and-retry) + 5 проверок
  конкурентного refresh + 6 проверок пути отказа (очистка сессии, редирект с
  сохранением цели).
- `middleware.ts`: 37 проверок — 13 защищённых путей блокируются без токена и
  пропускаются с ним, публичные не затронуты, пустая cookie считается
  отсутствующей.
- Схемы контакта: 10 payload-ов дают одинаковый вердикт на клиенте и сервере.
- Реальное приложение через `app.inject()`: 9 проверок — путь
  `/api/v1/crm/contacts` существует, конверт ошибок совпадает с ожиданиями
  `apiClient`, CORS разрешает `localhost:3000` с credentials.

---

## Спринт 11 — 2026-08-18 — Устранение P0-блокеров

Устранение P0-блокеров, выявленных аудитом соответствия кода и документации
(Code vs Docs Alignment Check, 2026-08-18).

### Fixed

- **Хук `authenticate` не выполнялся ни на одном маршруте.**
  `authenticatePlugin` не был обёрнут в `fastify-plugin`, поэтому `addHook`
  привязывался к собственному контексту инкапсуляции плагина, а не к контексту
  группы маршрутов. В результате `request.authUser`, `tenant_id`, `permissions`
  и `installed_modules` не заполнялись никогда, и **все** защищённые маршруты —
  включая `/api/v1/crm` и `/api/v1/repairs`, где плагин формально
  регистрировался — падали в `assertAuthenticated` с вводящим в заблуждение
  `401 "Authentication required"`.
  Первичная гипотеза аудита сводилась к отсутствию регистрации в четырёх
  группах; фактическая причина оказалась глубже и затрагивала все шесть.
  `backend/src/plugins/authenticate.ts`

- **`authenticatePlugin` подключён в оставшихся четырёх группах**:
  `financeRoutes`, `invoiceRoutes`, `marketplaceRoutes`, `adminTenantRoutes`.
  Регистрация идёт первой строкой, до создания хуков `requireModule` /
  `requirePermission` / `requireRole`, которые читают заполняемые ею поля.
  Порядок выполнения (instance-hook раньше route-level `onRequest`) проверен
  эмпирически.

- **`ZodError` возвращал `500` вместо `400`.** `errorHandler` обрабатывал
  только `AppError`; обработчики маршрутов вызывают `schema.parse(...)`
  напрямую, а `ZodError` не несёт `statusCode`/`code`, поэтому любая ошибка
  валидации уходила клиенту как `INTERNAL_SERVER_ERROR`. Добавлена ветка
  `ZodError` → `400 VALIDATION_ERROR` с `details`, где ключ — путь до поля
  (`line_items.0.quantity`), а значение — список сообщений.
  `backend/src/plugins/errorHandler.ts`

- **`transactions.category_id` был `NOT NULL`, но три `INSERT` писали в него
  `NULL`** — переводы между счетами (`finance.service.ts`), оплата счёта
  (`invoices.service.ts`) и создание транзакции с пустым `category_id`. Все три
  операции гарантированно падали на `not-null violation`. Колонка сделана
  nullable; для существующих БД добавлен `ALTER COLUMN ... DROP NOT NULL`.

- **Нумерация `ЗН-` и `СЧ-` использовала один счётчик.** `invoices.service.ts`
  и `repairs.service.ts` инкрементировали одну и ту же строку
  `repair_counters (tenant_id, year)`, из-за чего номера нарядов и счетов
  перемешивались. Добавлена колонка `counter_type` и расширен первичный ключ до
  `(tenant_id, counter_type, year)`; серии `repair` и `invoice` теперь
  независимы.

### Security

- **Удалены заглушки `temp-user-id` / `temp-tenant-id`.** `AuthService`
  переписан на реальные сущности `User` и `Tenant`:
  - `POST /auth/otp/send` — код генерируется через `crypto.randomInt`, хранится
    в `otp_codes` только как argon2-хеш с TTL, предыдущие невыданные коды
    гасятся. Ответ не различает известный и неизвестный номер, чтобы эндпоинт
    нельзя было использовать для перебора пользователей.
  - `POST /auth/otp/verify` — сверка с лимитом попыток (`OTP_MAX_ATTEMPTS`),
    проверкой срока и одноразовым гашением; выборка идёт под `FOR UPDATE`,
    поэтому счётчик попыток нельзя обойти параллельными запросами.
  - `POST /auth/login` — пароль сверяется argon2 по `users.password_hash`; при
    неизвестном e-mail выполняется фиктивная проверка, чтобы время ответа не
    раскрывало существование адреса.
  - `POST /auth/refresh` — полноценная ротация: предъявленный токен
    отзывается, выдаётся новая пара, повторное использование отозванного токена
    гасит все сессии пользователя как признак утечки.
  - `POST /auth/logout` — новый эндпоинт, идемпотентно отзывает refresh-токен.
  Refresh-токены хранятся как SHA-256-дайджесты, поэтому дамп БД нельзя
  переиграть.

- **Access-токены отделены от refresh-токенов** полем `typ`. `authenticate`
  отклоняет refresh-токен, предъявленный как bearer (`401 Invalid token type`).

- **Убран небезопасный фолбэк `JWT_SECRET ?? "change-me-in-production"`.**
  Секрет берётся из валидированного окружения; в `production` запрещены
  известные placeholder-значения и секреты короче 32 символов.

- Токены не выдаются арендаторам в статусе `suspended` или `past_due`
  (`403 TENANT_INACTIVE`).

### Added

- `backend/src/config/env.ts` — Zod-валидация переменных окружения (M6.2.6).
  Парсится один раз при старте, сообщает обо всех проблемах сразу.
  Покрывает `NODE_ENV`, `HOST`, `PORT`, `DATABASE_URL`, `JWT_SECRET`,
  `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL_DAYS`, `OTP_TTL_MINUTES`,
  `OTP_MAX_ATTEMPTS`, `CORS_ORIGIN`.
- `backend/.env.example` — шаблон окружения.
- Таблицы `otp_codes` и `refresh_tokens` с индексами. Сознательно вне
  RLS-петли: обе читаются до появления tenant-контекста (OTP — по номеру
  телефона анонимным вызовом, refresh — по хешу токена), политика
  `tenant_id = current_tenant_id()` сверялась бы с NULL GUC и блокировала вход.
- `POST /auth/logout`.
- `AuthService.revokeAllSessions()` — отзыв всех сессий пользователя.

### Changed

- Единый конверт ошибок: `{ status: "error", error: { code, message, details? } }`.
  Поле `status` добавлено как дискриминант; структура `error` не изменилась,
  поэтому существующие клиенты, читающие `error.code`, не ломаются.
- Клиентские ошибки плагинов (например `429` от rate-limit) сохраняют свой
  статус и код вместо маскировки под `500`.
- Ответы `/auth/*` обёрнуты в конверт `{ data }` — как у остальных маршрутов.
  `otp/verify`, `login` и `refresh` теперь возвращают `access_token`,
  `refresh_token`, `token_type`, `expires_in`, а также объекты `user` и
  `tenant`, чтобы frontend не собирал профиль отдельным запросом.
- `POST /auth/otp/verify` требует, чтобы код состоял только из цифр.
- Нормализация телефона: `+7 999 123 45 67` и `+79991234567` разрешаются в
  одного пользователя.
- `server.ts` использует `HOST`/`PORT` из валидированного окружения и падает с
  читаемым сообщением до открытия порта и пула соединений.

### Docs

- Создан этот файл. Ранее отсутствовал, хотя `.cursorrules` §15.3 требует
  фиксировать в нём каждую итерацию.
- `ROADMAP_TASKS.md` — пересчитаны счётчики (было 198/138/6/59, фактически на
  момент аудита 230/125/7/98), исправлены неверные отметки, добавлены задачи по
  выявленным дефектам.
- `01_02_DATABASE_SCHEMA.md` — 27 таблиц, `otp_codes`, `refresh_tokens`,
  nullable `category_id`, `counter_type`, оговорка про RLS без `FORCE`.
- `03_01_AUTH_API.md` — переписан под фактическое поведение.
- `01_01_SYSTEM_OVERVIEW.md`, `01_03_SECURITY_RBAC.md` — актуализированы
  разделы аутентификации, конверта ошибок и валидации окружения.

### Проверка

- `npm run typecheck` — 0 ошибок.
- `npm run build` — успешно, `dist/` собран.
- Рантайм через `app.inject()`: все шесть защищённых префиксов отдают
  `401 "Missing bearer token"` без токена (ранее — `"Authentication required"`,
  что и указывало на неработающий хук) и `401 "Invalid or expired token"` при
  некорректном токене; `/health` остаётся публичным; refresh-токен как bearer
  отклоняется.
- Валидация окружения проверена матрицей из 6 сценариев.
- `formatZodIssues` проверен на вложенных путях и ошибке уровня корня.

### Известные ограничения

- SQL-изменения проверены статически (баланс скобок, dollar-quoting, структура
  таблиц, идемпотентность). Прогон на живой PostgreSQL не выполнялся: в
  окружении нет ни `psql`, ни запущенного docker-демона. Требуется применить
  `schema.sql` на dev-БД и проверить блок расширения первичного ключа
  `repair_counters` на инсталляции с данными.
- Реальная отправка OTP (SMS/Telegram/WhatsApp/RuMAX) не подключена — код
  пишется в лог на уровне `debug`. Транспорт остаётся в M0.6.2.
- httpOnly-cookie для токенов не реализована (M0.6.5); эндпоинты возвращают
  токены в теле ответа.
- Frontend по-прежнему работает на мок-данных и не обращается к API — это
  отдельный блок задач (см. эпик M7 в `ROADMAP_TASKS.md`).

---

## Спринт 14 — 2026-08-18 — Завершение M7.2.6, M7.2.7, M7.3.9, M7.3.10

Завершение vier-блока задач по tenant-defaults, users catalog, мок-контексту и
UI-диалогам. Все проверки `tsc --noEmit` проходят с 0 ошибок в обоих пакетах.

### Added

- **`frontend/src/components/shared/ConfirmDialog.tsx`** — универсальный диалог
  подтверждения с вариантом `destructive` (rose-600), поддержкой `isPending`,
  закрытием по Escape и блокировкой скролла body. Использует тот же паттерн
  оверлея `fixed inset-0 bg-slate-950/80 backdrop-blur-sm`, что и остальные
  модальные окна проекта.
- **`backend/src/modules/tenant/tenant-defaults.ts`** — `ensureTenantDefaults()`
  и `tenantHasPipeline()`. Идемпотентно создаёт для нового арендатора:
  воронку "Основная" с 6 стадиями (Новый лид → Квалификация → Согласование →
  В работе → Успешно реализовано → Закрыто и не реализовано), кассовый счёт
  "Основная касса (Наличные)" и 8 статей доходов/расходов.
- **`backend/src/modules/tenant/tenant.routes.ts`** — `GET /tenant/users`
  (каталог пользователей арендатора для селекторов ответственных) и
  `POST /tenant/defaults` (явный вызов сидинга, `tenant:admin` only).
- **`frontend/src/lib/api/use-tenant-users.ts`** — `useTenantUsers()` (кеш 5 мин),
  `userInitials()`, `indexTenantUsers()`; уже используется на страницах Сделок
  и Задач для отображения имён ответственных.

### Changed

- **`lib/context/tenant.tsx`** удалены все мок-константы (`MOCK_PERMISSIONS`,
  `MOCK_MODULES`, `MOCK_TENANT`, `MOCK_USER`), `TenantContext`/`TenantProvider`/
  `useTenantContext` упразднены. Оставлены только чистые утилиты `hasPermission()`
  и `isModuleInstalled()`, принимающие параметры и не зависящие от React-контекста.
- **`Sidebar`** переведён с `useTenantContext()` на `useAuth()`: tenant name,
  plan, installed modules и имя пользователя теперь приходят из реального
  auth-токена. Добавлены null-safe фоллбеки на случай задержки восстановления
  сессии при старте приложения.
- **`Header`** аналогично переведён на `useAuth()` для фильтрации quick-actions
  по установленным модулям.
- **`app/(dashboard)/layout.tsx`** — удалена обёртка `<TenantProvider>`, layout
  теперь зависит только от `<AuthProvider>` из корневого layout.
- **`dashboard/page.tsx`** и **`repairs/[id]/page.tsx`** — `useTenantContext`
  заменён на `useAuth()` с null-safe фоллбеками.
- **`contacts/page.tsx`** — `window.confirm` заменён на `<ConfirmDialog>`:
  при нажатии "Delete" открывается модалка с заголовком, описанием и
  деструктивным вариантом; удаление выполняется только после подтверждения.
  Добавлены локальные состояния `deleteTarget` и `isDeleting`.

### Fixed

- **Дедупликация заявок с сайта и скрытие дубликатов сделок в воронке**:
  - `sites.service.ts`: при повторных отправках форм с сайта для одного и того же контакта (по номеру телефона/email) проверяется наличие активной открытой сделки в воронке; заявка прикрепляется к существующей сделке (обогащение описания, сообщение в чат сделки, таймлайн) вместо генерации дублирующей карточки в канбане.
  - `deals.service.ts`: методы `list`, `kanban` и `kanbanStage` фильтруют сделки с `status = 'duplicate'`.
  - Миграция `0128`: автоматическое объединение дублирующих сделок vertexsiam и Tilda test.
- **Дублирующийся мок-набор прав** в `lib/context/tenant.tsx`, который питал
  `Sidebar`/`Header` независимо от реальных прав из `/auth/*`, удалён.
  Теперь навигация и фильтры модулей отражают фактические права пользователя.

### Verification

- `tsc --noEmit` — 0 ошибок (frontend + backend).
- `npm run build` — успешно в обоих пакетах.
- `ensureTenantDefaults` вызывается автоматически в `GET /deals/pipelines` при
  первом обращении нового арендатора; `POST /tenant/defaults` доступен для
  явного вызова из админ-панели.
