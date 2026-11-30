#!/bin/sh
# Первичная установка и запуск GETVOXLY на новом VPS из GitHub-репозитория.
# Использование: sh scripts/bootstrap-vps.sh
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
COMPOSE_FILE="$ROOT/docker-compose.standalone.yml"
ENV_FILE="$ROOT/.env"

command -v docker >/dev/null 2>&1 || { echo "Ошибка: docker не установлен." >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Ошибка: docker compose v2 не установлен." >&2; exit 1; }
command -v openssl >/dev/null 2>&1 || { echo "Ошибка: openssl не установлен." >&2; exit 1; }

if [ ! -f "$ENV_FILE" ]; then
  echo "Создаю $ENV_FILE из .env.example с автогенерацией секретов..."
  cp "$ROOT/.env.example" "$ENV_FILE"
  chmod 600 "$ENV_FILE"

  set_kv() {
    key="$1"
    val="$2"
    if grep -q "^${key}=" "$ENV_FILE"; then
      sed -i "s|^${key}=.*|${key}=${val}|" "$ENV_FILE"
    else
      printf '%s=%s\n' "$key" "$val" >> "$ENV_FILE"
    fi
  }

  set_kv "POSTGRES_PASSWORD" "$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 28)"
  set_kv "APP_DB_PASSWORD" "$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 28)"
  set_kv "JWT_SECRET" "$(openssl rand -hex 32)"
  set_kv "CREDENTIALS_ENCRYPTION_KEY" "$(openssl rand -hex 32)"
  set_kv "VOXLY_SERVICE_TOKEN" "$(openssl rand -hex 32)"
  set_kv "EVOLUTION_API_KEY" "$(openssl rand -hex 24)"
  set_kv "EVOLUTION_WEBHOOK_SECRET" "$(openssl rand -hex 32)"
  set_kv "TELEGRAM_WEBHOOK_SECRET" "$(openssl rand -hex 24)"
  set_kv "MAX_WEBHOOK_SECRET" "$(openssl rand -hex 24)"
  set_kv "REDIS_URL" "redis://redis:6379/1"

  echo "Файл .env создан. Для домена и интеграций (Telegram/MAX/LLM/SMTP) заполните URL и токены в $ENV_FILE."
fi

echo "Поднимаю PostgreSQL (pgvector) и Redis..."
docker compose -f "$COMPOSE_FILE" up -d db redis

echo "Ожидаю готовности PostgreSQL..."
i=0
until docker compose -f "$COMPOSE_FILE" exec -T db pg_isready -U getvoxly -d getvoxly >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -lt 30 ] || { echo "PostgreSQL не поднялся за 60с" >&2; exit 1; }
  sleep 2
done

echo "Проверяю наличие БД evolution для WhatsApp..."
docker compose -f "$COMPOSE_FILE" exec -T db psql -U getvoxly -d postgres -tc "SELECT 1 FROM pg_database WHERE datname='evolution'" | grep -q 1 \
  || docker compose -f "$COMPOSE_FILE" exec -T db psql -U getvoxly -d postgres -c "CREATE DATABASE evolution;"

echo "Собираю и запускаю весь стек GETVOXLY..."
docker compose -f "$COMPOSE_FILE" up -d --build

echo "Ожидаю готовности backend (миграции + старт API)..."
j=0
until curl -fsS http://127.0.0.1:4000/health >/dev/null 2>&1; do
  j=$((j + 1))
  [ "$j" -lt 45 ] || { echo "Backend не ответил на /health" >&2; docker compose -f "$COMPOSE_FILE" logs --tail=50 backend; exit 1; }
  sleep 2
done

echo "Готово! Проверка локальных портов:"
curl -fsS http://127.0.0.1:4000/health | head -c 300
echo ""
curl -fsS -o /dev/null -w "frontend /login HTTP %{http_code}\n" http://127.0.0.1:3000/login
