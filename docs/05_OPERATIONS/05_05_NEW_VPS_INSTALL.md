# Установка GETVOXLY на новый VPS из GitHub

> Автономное развёртывание полного стека (`PostgreSQL 16 + pgvector`, `Redis 7`, `backend`, `frontend`, `evolution-api`, `max-bridge`) без зависимости от `/opt/automation`.

---

## 1. Требования к серверу

- Ubuntu 22.04 / 24.04, минимум **4 GB RAM** (рекомендуется 8 GB) и **20 GB** свободного диска.
- Установлены `git`, `docker` (Engine + Compose v2), `openssl`, `curl`.

---

## 2. Быстрая установка с нуля

```bash
git clone https://github.com/toxasag/voxly.git /opt/getvoxly
cd /opt/getvoxly
sh scripts/bootstrap-vps.sh
```

Скрипт `scripts/bootstrap-vps.sh`:
1. Если файла `.env` нет — создаст его из `.env.example` (`chmod 600`) и автоматически сгенерирует криптостойкие значения (`POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `JWT_SECRET`, `CREDENTIALS_ENCRYPTION_KEY`, `VOXLY_SERVICE_TOKEN`, `EVOLUTION_API_KEY`, вебхук-секреты).
2. Поднимет `db` (`postgres-pgvector:16-0.8.0`) и `redis` (`redis:7-alpine`).
3. Создаст БД `evolution` для WhatsApp-контейнера.
4. Соберёт и запустит `backend` (автоматически применит все миграции из `backend/src/db/migrations/` и настроит RLS-роль `app_user`), `frontend`, `evolution-api` и `max-bridge`.
5. Проверит `http://127.0.0.1:4000/health` и `http://127.0.0.1:3000/login`.

---

## 3. Настройка домена, TLS и интеграций

1. Пропишите в `/opt/getvoxly/.env` ваши домены и токены интеграций:
   - `PUBLIC_API_URL=https://api.example.com`
   - `PUBLIC_APP_URL=https://example.com`
   - `NEXT_PUBLIC_API_URL=https://api.example.com`
   - `CORS_ORIGIN=https://example.com,https://api.example.com`
   - По необходимости: `TELEGRAM_AUTH_BOT_TOKEN`, `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `MAX_BOT_TOKEN`, `LLM_API_BASE_URL`, `LLM_API_KEY`, `SMTP_*`, `ROBOKASSA_*`.
2. Пересоберите `frontend` (так как `NEXT_PUBLIC_API_URL` вшивается при `next build`) и перезапустите `backend`:
   ```bash
   docker compose -f docker-compose.standalone.yml up -d --build frontend backend
   ```
3. Настройте reverse proxy (Nginx / Caddy / NPM) на локальные порты:
   - `example.com` → `127.0.0.1:3000`
   - `api.example.com` → `127.0.0.1:4000`

---

## 4. Перенос данных со старого прода (опционально)

- На новом VPS загрузите дамп БД (`pg_restore`) в `db`, а также содержимое томов `uploads-data`, `max-sessions-data`, `evolution-instances` и боевой `.env` (секреты в GitHub не хранятся).
