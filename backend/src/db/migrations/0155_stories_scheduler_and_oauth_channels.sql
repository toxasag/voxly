-- =============================================================================
-- 0155: Stories Engine v2 — расписания, автоудаление, оформление, OAuth VK/IG
-- =============================================================================

-- 1. Добавляем канал 'vk' в CHECK-ограничение channel_accounts и каталог маркетплейса
ALTER TABLE channel_accounts
  DROP CONSTRAINT IF EXISTS channel_accounts_channel_check;

ALTER TABLE channel_accounts
  ADD CONSTRAINT channel_accounts_channel_check
  CHECK (channel IN (
    'telegram', 'whatsapp', 'max', 'avito', 'instagram', 'vk',
    'webchat', 'telegram_bot', 'max_bot'
  ));

INSERT INTO marketplace_modules (
  slug, name, description, price_monthly, billing_kind, base_price,
  unit_price, included_units, unit_label, is_multi, is_available,
  category, icon, trial_days, features, sort_order
)
VALUES (
  'vk', 'ВКонтакте (VK)',
  'Публикация историй ВКонтакте (профиль и сообщества) через VK OAuth.',
  500, 'per_unit', 0, 500, 0, 'аккаунт', true, true, 'integration', 'Share2', 14,
  ARRAY['Мульти-аккаунт', 'Сторис профиля и групп', 'Ссылки и стикеры', 'Автоудаление'], 92
)
ON CONFLICT (slug) DO NOTHING;

-- 2. Таблица пакетных расписаний сторис (1–10 сторис/день на неделю, месяц и далее)
CREATE TABLE IF NOT EXISTS story_schedule_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  posts_per_day INT NOT NULL CHECK (posts_per_day BETWEEN 1 AND 10),
  slot_times TEXT[] NOT NULL DEFAULT '{}',
  channel_account_ids UUID[] NOT NULL DEFAULT '{}',
  rotation_mode TEXT NOT NULL DEFAULT 'all_accounts'
    CHECK (rotation_mode IN ('all_accounts', 'round_robin', 'sequential')),
  ttl_seconds INT NOT NULL DEFAULT 86400,
  auto_delete_after_minutes INT,
  daily_limit_override INT,
  min_interval_minutes INT,
  jitter_minutes INT NOT NULL DEFAULT 2,
  timezone TEXT NOT NULL DEFAULT 'Europe/Moscow',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'completed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_story_schedule_batches_tenant
  ON story_schedule_batches (tenant_id, created_at DESC);

ALTER TABLE story_schedule_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE story_schedule_batches FORCE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'story_schedule_batches' AND policyname = 'tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON story_schedule_batches
      FOR ALL
      USING (tenant_id = current_tenant_id() OR platform_scope())
      WITH CHECK (tenant_id = current_tenant_id());
  END IF;
END $$;

-- 3. Расширение таблицы story_posts для оформления, автоудаления, пакетов и идемпотентности
ALTER TABLE story_posts
  ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES story_schedule_batches(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS slot_index INT,
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Europe/Moscow',
  ADD COLUMN IF NOT EXISTS external_story_id TEXT,
  ADD COLUMN IF NOT EXISTS external_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS styling JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS ttl_seconds INT NOT NULL DEFAULT 86400,
  ADD COLUMN IF NOT EXISTS auto_delete_after_minutes INT,
  ADD COLUMN IF NOT EXISTS delete_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS burned_media_url TEXT,
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

ALTER TABLE story_posts
  DROP CONSTRAINT IF EXISTS story_posts_status_check;

ALTER TABLE story_posts
  ADD CONSTRAINT story_posts_status_check
  CHECK (status IN (
    'draft', 'scheduled', 'publishing', 'published',
    'deleting', 'deleted', 'failed', 'cancelled'
  ));

CREATE INDEX IF NOT EXISTS idx_story_posts_scheduled_due
  ON story_posts (tenant_id, scheduled_at)
  WHERE status = 'scheduled';

CREATE INDEX IF NOT EXISTS idx_story_posts_delete_due
  ON story_posts (tenant_id, delete_at)
  WHERE status = 'published' AND delete_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_story_posts_batch
  ON story_posts (tenant_id, batch_id)
  WHERE batch_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_story_posts_idem
  ON story_posts (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON story_schedule_batches TO app_user;
  END IF;
END $$;
