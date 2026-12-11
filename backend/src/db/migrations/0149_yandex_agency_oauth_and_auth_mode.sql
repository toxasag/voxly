-- ---------------------------------------------------------------------------
-- 0149_yandex_agency_oauth_and_auth_mode.sql
--
-- 1. Таблица platform_oauth_connections для хранения платформенных агентских
--    OAuth-подключений (например, единый агентский аккаунт Яндекс.Метрики).
-- 2. Поле analytics_integrations.auth_mode ('platform_agency' | 'custom_token')
--    для разделения агентских и индивидуальных счётчиков с обратной совместимостью.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS platform_oauth_connections (
  provider TEXT PRIMARY KEY CHECK (provider IN ('yandex', 'google')),
  account_login TEXT,
  account_name TEXT,
  access_token_enc TEXT NOT NULL,
  refresh_token_enc TEXT,
  scope TEXT,
  expires_at TIMESTAMPTZ,
  connected_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_platform_oauth_connections_updated_at ON platform_oauth_connections;
CREATE TRIGGER trg_platform_oauth_connections_updated_at
  BEFORE UPDATE ON platform_oauth_connections
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

ALTER TABLE analytics_integrations
  ADD COLUMN IF NOT EXISTS auth_mode TEXT NOT NULL DEFAULT 'custom_token'
  CHECK (auth_mode IN ('platform_agency', 'custom_token'));
