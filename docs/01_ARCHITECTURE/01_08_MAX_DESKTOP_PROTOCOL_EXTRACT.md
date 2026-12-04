# 01.08. Выжимка протокола MAX из macOS-клиента `/Applications/Max.app` (OneMe Desktop v26.43.0) и сверка с `web.max.ru` / `GETVOXLY`

> Сформировано напрямую из бинарных файлов `/Applications/Max.app` (Qt6/C++), живого бандла `https://web.max.ru/` и продакшен-аудита `remtoua.getvoxly.ru` (`2026-12-04`).

## 1. Метаданные `/Applications/Max.app`

| Параметр | Значение |
|---|---|
| `CFBundleIdentifier` | `ru.oneme.desktop` |
| `CFBundleShortVersionString` | `26.43.0` (build `26.43.0.85135` в `libconfig.dylib`) |
| `LSMinimumSystemVersion` | `14.4` |
| URL-схема | `max://` |
| Стек / ключевые бинарники | Qt6 (`QtCore`, `QtNetwork`, `QtQuick`, `QtWebView`), `Sparkle.framework`, `libcore.dylib` (29.1 МБ), `libnetwork.dylib`, `libconfig.dylib`, `libstorage.dylib`, `libcalls.dylib`, `libweb_apps.dylib`, `max-service.app` |
| Локальный IPC | Pipe `oneme_local_pipe`, single-instance `oneme_instance`, папка `ONEME` |

## 2. Встроенный конфиг `MessengerConfig` (`libconfig.dylib`)

```json
{
  "is_local_chat_list_enabled": true,
  "is_local_contact_list_enabled": true,
  "is_local_config_enabled": true,
  "is_local_folders_enabled": true,
  "is_unreleased_languages_enabled": false,
  "is_polls_enabled": false,
  "chunk_size": 10485760,
  "client_friendly_name": "MAX",
  "rooms_friendly_name": "MAX-ROOMS",
  "company_friendly_name": "Communication Platform",
  "code_confirmation_chat_name": "Коды подтверждения",
  "internal_url_scheme": "max",
  "app_folder_name": "ONEME",
  "api_version_uint": 11,
  "base_url": "max.ru",
  "short_link_prefix_url": "max.ru",
  "update_url": "https://download2.max.ru",
  "update_path": "",
  "update_appcast_filename": "update.xml",
  "rooms_update_url": "",
  "rooms_update_path": "",
  "rooms_update_appcast_filename": "update_rooms.xml",
  "default_avatar_format": "png",
  "single_instance_id": "oneme_instance",
  "local_server_pipe_name": "oneme_local_pipe",
  "user_agent": "OneMe Desktop",
  "app_settings_version": 1,
  "need_mask_logs": false,
  "ssl_url2": "api2.oneme.ru",
  "ssl_port": 443,
  "use_encrypted_connection": true,
  "screen_type": "2.0x",
  "ping_interval": 30000,
  "logger_severity": 1,
  "chat_inactive_interval": 300000,
  "client_inactive_interval": 30000,
  "faq_url": "https://help.max.ru",
  "privacy_policy_url": "https://legal.max.ru/pp",
  "user_agreement_url": "https://legal.max.ru/ps",
  "how_to_register_url": "https://help.max.ru/help/about/kak-zaregistrirovatsya-v-max",
  "self_recovery_url": "https://go.max.ru/recovery",
  "personal_recommendations_rules_url": "https://legal.max.ru/recsysrules",
  "start_app_param": "startapp",
  "support_bot_url": "max://max.ru/support",
  "booking_bot_url": "https://max.ru/max_rooms_bot",
  "check_connection_timeout": 30,
  "default_miniapp_width": 388,
  "default_miniapp_height": 631,
  "min_miniapp_width": 388,
  "min_miniapp_height": 631,
  "update_fallback_url": "https://download.max.ru/?version={}#desktop",
  "update_fallback_url_self_service_win": "softwarecenter:SoftwareID=ScopeId_62870913-F37D-4CC9-9FE3-D11CFBE99683/Application_8d2f16c9-cee9-412e-b3d2-0079fdda2078",
  "update_fallback_url_self_service_mac": "jamfselfservice://content?entity=policy&id=899&action=view",
  "allow_message_text_with_files": false,
  "prevalidate_public_link_on_client": false,
  "send_error_logs_to_crash_server": false,
  "send_fatal_logs_to_crash_server": true,
  "bot_start_param": "start",
  "mouse_press_and_hold_interval_ms": 500,
  "check_packets_interval": 30000,
  "sn_stream_ttl_sec": 43200,
  "csn_stream_ttl_sec": 43200,
  "dc_stream_ttl_sec": 43200,
  "is_qrcode_login_first": true,
  "init_updater_interval": 600,
  "rooms_init_updater_interval": 120,
  "auto_update_enabled": false,
  "rooms_auto_update_enabled": true,
  "check_for_updates_interval": 86400,
  "web_app_user_gesture_timeout": 3000,
  "logs_sending_max_files_count_client": 3,
  "logs_sending_max_files_count_calls": 2,
  "locale_replaces_with_ru": ["az", "hy", "be", "kk", "ky", "mo", "tg", "uz", "tk"],
  "override_polls_version": 0,
  "name_max_length": 64,
  "api_fallback_url": "https://r-push.org/desktop/healthcheck.json"
}
```

## 3. Сравнение 3 реализаций протокола (`Max.app` vs `web.max.ru` vs `GETVOXLY`)

| Характеристика | `/Applications/Max.app` (Desktop) | `https://web.max.ru/` (Live Web) | `GETVOXLY` (`MaxTsAdapter`, `max-protocol.ts`) |
|---|---|---|---|
| Стек | C++ / Qt6 (`QtNetwork`) | SvelteKit (`_app/immutable/chunks/*`) | Node.js / Fastify 5 (`native-ts`) + `max-bridge` (PyMax `26.8.4`, 0 живых сессий) |
| Транспорт / Endpoint | Raw TCP + TLS (`ssl_network_manager.cpp`) → `api2.oneme.ru:443` | WebSocket `wss://api.oneme.ru/websocket` (`Origin: https://web.max.ru`) | WebSocket `wss://api.oneme.ru/websocket` (`Origin: https://web.max.ru`) |
| Версия протокола (`ver`) | `api_version_uint: 11` | `ver = 10` (10-байтовый BE header) | `MAX_PROTOCOL_VERSION = 10` (10-байтовый BE header) |
| Версия клиента (`appVersion`) | `26.43.0.85135` | `26.12.2` (build `23556`, `_app/version.json`: `32`) | `MAX_APP_VERSION = "26.11.10"` (устарела относительно `26.12.2`) |
| Фрейминг | Binary Packet + `Serialization::Msgpack` + LZ4 (Zstd не используется) | `ver(u8)=10`, `cmd(u8)`, `seq(i16)`, `opcode(i16)`, `lz4Factor(u8)`, `payloadLen(u24)` + MessagePack (ext 1 = BigInt) + LZ4 (порог 32 Б) | Идентично `web.max.ru` + поддержка Zstd flag `0xFF` |
| `userAgent` в `SessionInit` (opcode 6) | `deviceType`, `user_agent: "OneMe Desktop"`, `appVersion`, `osVersion`, `locale`, `deviceLocale`, `deviceName`, `screen`, `timezone` (без `pushDeviceType` / `headerUserAgent` / `mt_instanceid`) | `deviceType: "WEB"`, `pushDeviceType: "WEBPUSH"`, `locale`, `deviceLocale`, `osVersion`, `deviceName`, `headerUserAgent: navigator.userAgent`, `isPwa`, `appVersion`, `screen`, `timezone` | `deviceType: "WEB"`, `pushDeviceType: "WEBPUSH"`, `appVersion: "26.11.10"`, `osVersion: "Linux"`, `deviceName: "Chrome"`, `headerUserAgent` (Chrome/147), `isPwa: false`, `screen: "1080x1920 1.0x"` |
| Keepalive / Chunking | `ping_interval: 30000`, `check_packets_interval: 30000`, `chunk_size: 10485760` (10 МБ), TTL стримов `43200s` | Heartbeat + ACK на server `cmd=0` | `HEARTBEAT_INTERVAL_MS = 15000`, `READ_TIMEOUT_MS = 35000`, `RPC_TIMEOUT_MS = 20000` |

## 4. Статус интеграции MAX на `remtoua.getvoxly.ru` (аудит `2026-12-04`)

- Веб-маршрут `https://remtoua.getvoxly.ru/integrations/max` без сессии штатно редиректит на `/login?redirect=%2Fintegrations%2Fmax` (`HTTP 200`, ошибок консоли/сети нет; в форме входа доступен OTP через Telegram и MAX).
- В БД (`channel_accounts`, тенант `remtoua` / `b9ea05c5-a1af-4ecd-86a6-ad75db68fe58`) подключены **2 активных MAX-аккаунта** на `native-ts` (`status = connected`, `history_sync_status = completed`, `last_error = NULL`):
  1. `79776282049 (Ремонт) Дэн` (`external_id = 254468389`)
  2. `79918829870 (Ремонт Инструмент)` (`external_id = 345711686`)
- Всего сообщений по MAX у `remtoua`: **166 inbound** и **175 outbound**; за последние 7 дней: inbound (`8 read`, `3 neutral`, `2 received`), outbound (`8 read`, `7 sent`, `5 failed`).
- Причины 5 `failed` за 7 дней: 2× `Контакт не найден в MAX по номеру телефона`, 2× `Начать диалог не получится. Возможности профиля ограничены`, 1× `MAX WebSocket connection closed` (кратковременный обрыв во время перезапуска `getvoxly-backend-1`; после этого входящие и исходящие сообщения снова доставляются и переходят в `read`).
- Контейнер `getvoxly-max-bridge-1` (PyMax) запущен с `sessions: 0, liveBotIds: []`, но в его логах есть `POST /crm/private-dialogs -> 401 Unauthorized` (не настроен/не совпадает `VOXLY_SERVICE_TOKEN` в `getvoxly-backend-1` — нужно либо синхронизировать токен, либо убрать лишние fallback-вызовы на `max-bridge`).

## 5. Полный каталог Request/Response OpCodes из `Max.app` (`138` шт.)

| OpCode | Level | C++ Packet (Parameters / Response) | В `GETVOXLY` (`max-protocol.ts`) |
|---:|:---:|---|---|
| `5` | `L2` | `Log::Parameters, EmptyResponse` | — |
| `6` | `L0` | `SessionInit::Payload, SessionInit::Response` | `SESSION_INIT` |
| `8` | `L0` | `Auth::Login2::Parameters, Auth::Login2::Response` | `LOGIN2` |
| `16` | `L2` | `Profile::Parameters, Profile::Response` | `PROFILE` |
| `17` | `L0` | `Auth::OneMe::AuthRequest::Parameters, Auth::OneMe::AuthRequest::Response` | `AUTH_REQUEST` |
| `18` | `L0` | `Auth::OneMe::Auth::Parameters, Auth::OneMe::Auth::Response` | `AUTH` |
| `19` | `L0` | `Auth::Login::Parameters, Auth::Login::Response` | `LOGIN` |
| `20` | `L2` | `EmptyParameters, EmptyResponse` | `LOGOUT` |
| `22` | `L2` | `Config::Parameters, Config::Response` | `CONFIG` |
| `23` | `L0` | `Auth::OneMe::AuthConfirm::Parameters, Auth::OneMe::AuthConfirm::Response` | `AUTH_CONFIRM` |
| `25` | `L2` | `EmptyParameters, Avatar::PresetAvatar::Response` | — |
| `26` | `L2` | `Assets::GetAsset::Common::Parameters, Assets::GetAsset::StickerSet::Response` | — |
| `27` | `L2` | `Assets::Update::Parameters, Assets::Update::Response` | — |
| `28` | `L2` | `Assets::GetByIds::Common::Parameters, Assets::GetByIds::Sticker::Response` | — |
| `29` | `L2` | `Assets::Add::Parameters, Assets::Add::Response` | — |
| `30` | `L2` | `Assets::Sync::Parameters, Assets::Sync::Response` | — |
| `32` | `L2` | `Contact::ContactInfo::Parameters, Contact::ContactInfo::Response` | `CONTACT_INFO` |
| `34` | `L2` | `Contact::ContactUpdate::Parameters, Contact::ContactUpdate::Response` | `CONTACT_UPDATE` |
| `35` | `L2` | `Contact::Presence::Parameters, Contact::Presence::Response` | — |
| `36` | `L2` | `Contact::ContactList::Parameters, Contact::ContactList::Response` | `CONTACT_LIST` |
| `39` | `L2` | `Contact::ContactPhotos::Parameters, Contact::ContactPhotos::Response` | — |
| `41` | `L2` | `Contact::ContactCreate::Parameters, Contact::ContactCreate::Response` | — |
| `43` | `L2` | `Contact::RemoveContactPhoto::Parameters, Contact::RemoveContactPhoto::Response` | — |
| `46` | `L2` | `Contact::ContactByPhone::Parameters, Contact::ContactByPhone::Response` | `CONTACT_INFO_BY_PHONE` |
| `48` | `L2` | `Chat::ChatInfo::Parameters, Chat::ChatInfo::Response` | `CHAT_INFO` |
| `49` | `L2` | `Chat::ChatHistory::Parameters, Chat::ChatHistory::Response` | `CHAT_HISTORY` |
| `50` | `L2` | `Chat::ChatMark::Parameters, Chat::ChatMark::Response` | `CHAT_MARK` |
| `51` | `L2` | `Chat::ChatMedia::Parameters, Chat::ChatMedia::Response` | — |
| `52` | `L2` | `Chat::ChatDelete::Parameters, EmptyResponse` | — |
| `53` | `L2` | `Chat::ChatList::Parameters, Chat::ChatList::Response` | `CHATS_LIST` |
| `54` | `L2` | `Chat::ChatClear::Parameters, EmptyResponse` | — |
| `55` | `L2` | `Chat::ChatUpdate::Parameters, Chat::ChatUpdate::Response` | — |
| `56` | `L2` | `Chat::CheckLink::Parameters, Chat::CheckLink::Response` | — |
| `57` | `L2` | `Chat::Join::Parameters, Chat::Join::Response` | — |
| `58` | `L2` | `Chat::ChatLeave::Parameters, Chat::ChatLeave::Response` | — |
| `59` | `L2` | `Chat::ChatMembers::Parameters, Chat::ChatMembers::Response` | — |
| `60` | `L2` | `Search::Public::Parameters, Search::Public::Response` | — |
| `61` | `L2` | `Chat::PersonalConfig::Parameters, Chat::PersonalConfig::Response` | — |
| `62` | `L2` | `LiveStream::LiveStreamInfo::Parameters, LiveStream::LiveStreamInfo::Response` | — |
| `64` | `L2` | `Messaging::Send::Parameters, Messaging::Send::Response` | `MSG_SEND` |
| `65` | `L2` | `Typing::Send::Parameters, EmptyResponse` | — |
| `66` | `L2` | `Messaging::Delete::Parameters, Messaging::Delete::Response` | `MSG_DELETE` |
| `67` | `L2` | `Messaging::Edit::Parameters, Messaging::Edit::Response` | `MSG_EDIT` |
| `68` | `L2` | `Search::Chat::Parameters, Search::Chat::Response` | — |
| `69` | `L2` | `Calls::VideoChatEdit::Parameters, EmptyResponse` | — |
| `71` | `L2` | `Messaging::MsgGet::Parameters, Messaging::MsgGet::Response` | `MSG_GET` |
| `72` | `L2` | `Search::Message::Touch::Parameters, EmptyResponse` | — |
| `73` | `L2` | `Search::Message::Parameters, Search::Message::Response` | — |
| `74` | `L2` | `Chat::MsgGetStat::Parameters, Chat::MsgGetStat::Response` | — |
| `75` | `L2` | `Chat::ChatSubscribe::Parameters, EmptyResponse` | — |
| `76` | `L2` | `Calls::VideoChatStart::Parameters, Calls::VideoChatStart::Response` | — |
| `77` | `L2` | `Chat::ChatMembersUpdate::Parameters, Chat::ChatMembersUpdate::Response` | — |
| `78` | `L2` | `Calls::VideoChatStartActive::Parameters, Calls::VideoChatStartActive::Response` | — |
| `79` | `L2` | `Calls::VideoChatHistory::Parameters, Calls::VideoChatHistory::Response` | — |
| `80` | `L2` | `Attachments::PhotoUpload::Parameters, Attachments::PhotoUpload::Response` | `PHOTO_UPLOAD` |
| `82` | `L2` | `Attachments::VideoUpload::Parameters, Attachments::VideoUpload::Response` | `VIDEO_UPLOAD` |
| `83` | `L2` | `Attachments::VideoPlay::Parameters, Attachments::VideoPlay::Response` | `VIDEO_PLAY` |
| `84` | `L2` | `Calls::VideoChatCreateJoinLink::Parameters, Calls::VideoChatCreateJoinLink::Response` | — |
| `86` | `L2` | `Chat::ChatPinSetVisibility::Parameters, Chat::ChatPinSetVisibility::Response` | — |
| `87` | `L2` | `Attachments::FileUpload::Parameters, Attachments::FileUpload::Response` | `FILE_UPLOAD` |
| `88` | `L2` | `Attachments::FileDownload::Parameters, Attachments::FileDownload::Response` | `FILE_DOWNLOAD` |
| `89` | `L2` | `LinkInfo::Parameters, LinkInfo::Response` | — |
| `91` | `L2` | `Comments::GetCommentsUpdates::Parameters, Comments::GetCommentsUpdates::Response` | — |
| `94` | `L2` | `Messaging::DeleteUserMessages::Parameters, EmptyResponse` | — |
| `96` | `L2` | `EmptyParameters, SessionsInfo::Response` | `SESSIONS_INFO` |
| `97` | `L2` | `EmptyParameters, SessionsClose::Response` | `SESSIONS_CLOSE` |
| `101` | `L0` | `Auth::OneMe::LoginRestorePassword::Parameters, Auth::OneMe::LoginRestorePassword::Response` | — |
| `104` | `L1` | `Auth::OneMe::Details2FA::Parameters, Auth::OneMe::Details2FA::Response` | `AUTH_DETAILS_2FA` |
| `105` | `L2` | `ExternalCallback::Parameters, ExternalCallback::Response` | — |
| `106` | `L2` | `WebApp::WebAppRequestPhoneHash::Parameters, WebApp::WebAppRequestPhoneHash::Response` | — |
| `107` | `L0` | `Auth::OneMe::ValidatePassword::Parameters, EmptyResponse` | — |
| `108` | `L0` | `Auth::OneMe::ValidateHint::Parameters, EmptyResponse` | — |
| `109` | `L0` | `Auth::OneMe::VerifyEmail::Parameters, Auth::OneMe::VerifyEmail::Response` | — |
| `110` | `L0` | `Auth::OneMe::CheckEmail::Parameters, Auth::OneMe::CheckEmail::Response` | — |
| `111` | `L0` | `Auth::OneMe::Set2FA::Parameters, EmptyResponse` | — |
| `112` | `L0` | `Auth::OneMe::CreateTrack::Parameters, Auth::OneMe::CreateTrack::Response` | `AUTH_CREATE_TRACK` |
| `113` | `L1` | `Auth::OneMe::CheckPassword::Parameters, Auth::OneMe::CheckPassword::Response` | `AUTH_CHECK_PASSWORD` |
| `115` | `L0` | `Auth::OneMe::LoginCheckPassword::Parameters, Auth::OneMe::LoginCheckPassword::Response` | `AUTH_LOGIN_CHECK_PASSWORD` |
| `116` | `L0` | `Auth::OneMe::LoginProfileDelete::Parameters, Auth::OneMe::LoginProfileDelete::Response` | — |
| `118` | `L2` | `Messaging::SendCallback::Parameters, Messaging::SendCallback::Response` | — |
| `119` | `L2` | `Bot::Suspend::Parameters, EmptyResponse` | — |
| `144` | `L2` | `Bot::ChatCommands::Parameters, Bot::ChatCommands::Response` | — |
| `145` | `L2` | `Bot::BotInfo::Parameters, Bot::BotInfo::Response` | — |
| `158` | `L2` | `Calls::CallsToken::Parameters, Calls::CallsToken::Response` | — |
| `160` | `L2` | `WebApp::WebAppInitData::Parameters, WebApp::WebAppInitData::Response` | — |
| `161` | `L2` | `Complain::Parameters, EmptyResponse` | — |
| `162` | `L2` | `ComplainReasonsGet::Parameters, ComplainReasonsGet::Response` | — |
| `163` | `L2` | `Calls::History::Get::Parameters, Calls::History::Get::Response` | — |
| `164` | `L2` | `Calls::History::Clear::Parameters, EmptyResponse` | — |
| `166` | `L2` | `Calls::VideoChatJoin::Parameters, Calls::VideoChatJoin::Response` | — |
| `178` | `L2` | `Reactions::MsgReact::Parameters, Reactions::MsgReact::Response` | `MSG_REACT` |
| `179` | `L2` | `Reactions::CancelReaction::Parameters, Reactions::CancelReaction::Response` | `MSG_CANCEL_REACTION` |
| `180` | `L2` | `Reactions::GetReactions::Parameters, Reactions::GetReactions::Response` | `MSG_GET_REACTIONS` |
| `181` | `L2` | `Reactions::GetDetailedReactions::Parameters, Reactions::GetDetailedReactions::Response` | `MSG_GET_DETAILED_REACTIONS` |
| `198` | `L2` | `Chat::CommonChatList::Parameters, Chat::CommonChatList::Response` | — |
| `199` | `L2` | `ProfileDelete::Parameters, ProfileDelete::Response` | — |
| `200` | `L2` | `EmptyParameters, GetDeleteTamUserTime::Response` | — |
| `202` | `L2` | `TranscribeMedia::Parameters, TranscribeMedia::Response` | `TRANSCRIBE_MEDIA` |
| `203` | `L2` | `Attachments::PhotoUrlRefresh::Parameters, Attachments::PhotoUrlRefresh::Response` | `PHOTO_URL_REFRESH` |
| `204` | `L2` | `Chat::GetExternalChatRestrictions::Parameters, Chat::GetExternalChatRestrictions::Response` | — |
| `208` | `L2` | `Stories::StoriesList::Parameters, Stories::StoriesList::Response` | — |
| `209` | `L2` | `Stories::StoriesListByOwnerId::Parameters, Stories::StoriesListByOwnerId::Response` | — |
| `210` | `L2` | `Stories::StoriesGetByOwnerId::Parameters, Stories::StoriesGetByOwnerId::Response` | — |
| `211` | `L2` | `Stories::StoriesGetStats::Parameters, Stories::StoriesGetStats::Response` | — |
| `212` | `L2` | `Stories::StoriesGetDetailedStats::Parameters, Stories::StoriesGetDetailedStats::Response` | — |
| `213` | `L2` | `Stories::StoriesReact::Parameters, Stories::StoriesReact::Response` | — |
| `214` | `L2` | `Stories::StoriesMark::Parameters, Stories::StoriesMark::Response` | — |
| `217` | `L2` | `Stories::StoriesEdit::Parameters, Stories::StoriesEdit::Response` | — |
| `218` | `L2` | `Stories::StoriesDelete::Parameters, Stories::StoriesDelete::Response` | — |
| `219` | `L2` | `Stories::StoriesHistoryGetByOwnerId::Parameters, Stories::StoriesHistoryGetByOwnerId::Response` | — |
| `220` | `L2` | `Stories::StoriesGetByStoryId::Parameters, Stories::StoriesGetByStoryId::Response` | — |
| `221` | `L2` | `Chat::ChatLinksList::Parameters, Chat::ChatLinksList::Response` | — |
| `222` | `L2` | `Chat::ChatLinkCreate::Parameters, Chat::ChatLinkCreate::Response` | — |
| `223` | `L2` | `Chat::ChatLinkDelete::Parameters, Chat::ChatLinkDelete::Response` | — |
| `240` | `L2` | `PinnedMessages::GetStates::Parameters, PinnedMessages::GetStates::Response` | — |
| `241` | `L2` | `PinnedMessages::Get::Parameters, PinnedMessages::Get::Response` | — |
| `242` | `L2` | `PinnedMessages::Update::Parameters, PinnedMessages::Update::Response` | — |
| `256` | `L2` | `OrgInfo::Parameters, OrgInfo::Response` | — |
| `257` | `L2` | `Reactions::SetChatReactions::Parameters, Reactions::SetChatReactions::Response` | — |
| `258` | `L2` | `Reactions::GetChatReactions::Parameters, Reactions::GetChatReactions::Response` | — |
| `259` | `L2` | `Assets::Remove::Parameters, Assets::Remove::Response` | — |
| `261` | `L2` | `Assets::ListModify::Parameters, Assets::ListModify::Response` | — |
| `272` | `L2` | `Folders::Get::Parameters, Folders::Get::Response` | — |
| `274` | `L2` | `Folders::Update::Parameters, Folders::Update::Response` | — |
| `275` | `L2` | `Folders::Reorder::Parameters, Folders::Reorder::Response` | — |
| `276` | `L2` | `Folders::Delete::Parameters, Folders::Delete::Response` | — |
| `288` | `L0` | `EmptyParameters, Auth::OneMe::CreateQr::Response` | `GET_QR` |
| `289` | `L0` | `Auth::OneMe::AuthCheck::Parameters, Auth::OneMe::AuthCheck::Response` | `GET_QR_STATUS` |
| `291` | `L0` | `Auth::OneMe::AuthByTrack::Parameters, Auth::OneMe::AuthByTrack::Response` | `LOGIN_BY_QR` |
| `294` | `L0` | `Auth::OneMe::CheckCall::Parameters, Auth::OneMe::CheckCall::Response` | `AUTH_PHONE_CALL_STATUS` |
| `300` | `L2` | `Suggest::ChatSuggest::Parameters, Suggest::ChatSuggest::Response` | — |
| `301` | `L2` | `Attachments::AudioPlay::Parameters, Attachments::AudioPlay::Response` | `AUDIO_PLAY` |
| `302` | `L2` | `Banners::BannersGet::Parameters, Banners::BannersGet::Payload` | — |
| `304` | `L2` | `Polls::SendVote::Parameters, Polls::SendVote::Response` | — |
| `305` | `L2` | `Polls::VotersListByAnswer::Parameters, Polls::VotersListByAnswer::Response` | — |
| `306` | `L2` | `Polls::GetPollUpdates::Parameters, Polls::GetPollUpdates::Response` | — |
| `307` | `L2` | `EmptyParameters, EmptyResponse` | — |
| `308` | `L2` | `EntityOrgInfo::Parameters, EntityOrgInfo::Response` | — |

## 6. Полный каталог Server Push Event OpCodes из `Max.app` (`24` шт.)

| OpCode | C++ Event Payload | В `GETVOXLY` (`max-protocol.ts`) |
|---:|---|---|
| `20` | `NoParameters, LogoutData::Response` | `LOGOUT` |
| `120` | `NoParameters, NotificationCallAcceptedData::Response` | — |
| `121` | `NoParameters, NotificationCallFinishData::Response` | — |
| `128` | `NotificationMessageData::Parameters, NotificationMessageData::Payload` | `NOTIF_MESSAGE` |
| `129` | `NoParameters, TypingData::Payload` | `NOTIF_TYPING` |
| `130` | `NoParameters, NotificationMarkData::Response` | `NOTIF_MARK` |
| `131` | `NoParameters, NotificationContactData::Response` | — |
| `132` | `NoParameters, PresenceNotificationMessageData::Payload` | — |
| `134` | `NoParameters, ConfigChangeData::Payload` | — |
| `135` | `NoParameters, NotificationChatData::Response` | `NOTIF_CHAT` |
| `136` | `NoParameters, NotificationAttachData::Response` | `NOTIF_ATTACH` |
| `137` | `NoParameters, Api::OneMe::Types::IncomingCall` | `NOTIF_CALL_START` |
| `140` | `NoParameters, MessagesDeleteRangeData::Response` | `NOTIF_MSG_DELETE_RANGE` |
| `142` | `NoParameters, MessagesDeleteData::Response` | `NOTIF_MSG_DELETE` |
| `150` | `NoParameters, Api::OneMe::Types::Assets::UpdateContent` | — |
| `154` | `NoParameters, NotificationMessageDelayedData::Payload` | — |
| `155` | `NoParameters, ReactionsChangedData::Response` | `NOTIF_REACTIONS_CHANGED` |
| `156` | `NoParameters, YouReactedData::Response` | `NOTIF_YOU_REACTED` |
| `159` | `NoParameters, NotificationProfiletData::Response` | — |
| `165` | `NoParameters, NotificationCallsHistoryData::Payload` | — |
| `216` | `NoParameters, NotificationStoriesUpdateData::Payload` | — |
| `243` | `NoParameters, NotificationChatMessagePinnedData::Payload` | — |
| `277` | `NoParameters, NotificationFoldersData::Response` | — |
| `293` | `NoParameters, NotificationTranscriptionData::Payload` | `NOTIF_TRANSCRIPTION` |

## 7. Статус доработок в `GETVOXLY`

1. **Выполнено — `MAX_APP_VERSION` обновлён до `26.12.2`** в `backend/src/modules/messaging/adapters/max/max-protocol.ts` (вместо `26.11.10`), `seq` ограничен `Int16` (`32767`), удалён несуществующий `CONTACT_ADD = 33` (заменён на `CONTACT_UPDATE = 34`).
2. **Выполнено — разделение Desktop и Web**: для `MaxTsAdapter` эталоном handshake/userAgent остаётся `web.max.ru`, а `Max.app` используется как карта OpCodes; учтено ограничение `allow_message_text_with_files = false` (раздельная отправка текста и `FILE`).
3. **Выполнено — добраны недостающие OpCodes и обработчики**:
   - `301` (`AUDIO_PLAY`) — скачивание голосовых/аудио-вложений.
   - `203` (`PHOTO_URL_REFRESH`) — обновление протухших URL фото.
   - `20` (`LOGOUT` server push) — сброс отозванной сессии на сервере.
   - `140` / `142` (`NOTIF_MSG_DELETE_RANGE` / `NOTIF_MSG_DELETE`) — отметка удалений в `deal_messages.metadata`.
   - `202` / `293` (`TRANSCRIBE_MEDIA` / `NOTIF_TRANSCRIPTION`) — нативная транскрибация голосовых MAX.
   - `178–181` / `155–156` — реакции на сообщения.
   - `104` (`AUTH_DETAILS_2FA`) — дозапрос подсказки 2FA-пароля.
4. **Выполнено — устранены лишние вызовы `max-bridge` `401 Unauthorized`**: `CrmPipelineService`, `app.ts` и `max-integration.routes.ts` маршрутизируют `native-ts` аккаунты в `MaxTsAdapter` / `messagingRegistry`.
