-- ---------------------------------------------------------------------------
-- 0151_attribution_cascade_and_prechat_fields.sql
--
-- Расширение таблицы analytics_sessions для каскадной сквозной атрибуции
-- (Zero-Width Unicode токены, телефон из пред-чата, схожесть текста и имени,
-- временное окно) и антиспам-сигналов браузера.
-- ---------------------------------------------------------------------------

ALTER TABLE analytics_sessions
  ADD COLUMN IF NOT EXISTS prechat_phone VARCHAR(32),
  ADD COLUMN IF NOT EXISTS zw_token VARCHAR(32),
  ADD COLUMN IF NOT EXISTS match_method VARCHAR(40),
  ADD COLUMN IF NOT EXISTS match_confidence NUMERIC(4, 3),
  ADD COLUMN IF NOT EXISTS matched_deal_id UUID REFERENCES deals(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_pasted BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS has_url BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS typing_ms INTEGER,
  ADD COLUMN IF NOT EXISTS clicked_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_analytics_sessions_zw_token
  ON analytics_sessions (tenant_id, zw_token)
  WHERE zw_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_analytics_sessions_cascade_window
  ON analytics_sessions (tenant_id, messenger_type, status, clicked_at DESC);

CREATE INDEX IF NOT EXISTS idx_analytics_sessions_prechat_phone
  ON analytics_sessions (tenant_id, prechat_phone)
  WHERE prechat_phone IS NOT NULL;
