-- =============================================================================
-- 0152: Универсальный движок модуля «Маркетинг → Авто сообщение»
--   1. Расширение mailing_stage_rules: типы триггеров (stage_change / retention_inactive),
--      AI-генерация, внешняя ссылка, глубина контекста, язык, режимы каналов,
--      тихие часы, мягкое удаление (deleted_at).
--   2. Таблица auto_message_deliveries с уникальным ключом идемпотентности и RLS.
-- =============================================================================

-- 1. Расширение таблицы mailing_stage_rules (полная обратная совместимость)
ALTER TABLE mailing_stage_rules
  ADD COLUMN IF NOT EXISTS trigger_type TEXT NOT NULL DEFAULT 'stage_change',
  ADD COLUMN IF NOT EXISTS retention_days INT NULL,
  ADD COLUMN IF NOT EXISTS retention_stage_filter TEXT NOT NULL DEFAULT 'won',
  ADD COLUMN IF NOT EXISTS retention_cooldown_days INT NULL,
  ADD COLUMN IF NOT EXISTS generation_mode TEXT NOT NULL DEFAULT 'template',
  ADD COLUMN IF NOT EXISTS ai_prompt_format TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS external_link_url TEXT NULL,
  ADD COLUMN IF NOT EXISTS external_link_label TEXT NULL,
  ADD COLUMN IF NOT EXISTS context_depth TEXT NOT NULL DEFAULT 'last_deal_with_items',
  ADD COLUMN IF NOT EXISTS language_mode TEXT NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS channel_mode TEXT NOT NULL DEFAULT 'selected',
  ADD COLUMN IF NOT EXISTS target_channels TEXT[] NOT NULL DEFAULT ARRAY['telegram']::TEXT[],
  ADD COLUMN IF NOT EXISTS channel_account_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS quiet_hours_start SMALLINT NULL,
  ADD COLUMN IF NOT EXISTS quiet_hours_end SMALLINT NULL,
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'Europe/Moscow',
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;

-- Ограничения целостности (идемпотентно через pg_constraint)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mailing_stage_rules_trigger_type_check'
  ) THEN
    ALTER TABLE mailing_stage_rules
      ADD CONSTRAINT mailing_stage_rules_trigger_type_check
      CHECK (trigger_type IN ('stage_change', 'retention_inactive'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mailing_stage_rules_retention_days_check'
  ) THEN
    ALTER TABLE mailing_stage_rules
      ADD CONSTRAINT mailing_stage_rules_retention_days_check
      CHECK (retention_days IS NULL OR (retention_days >= 1 AND retention_days <= 3650));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mailing_stage_rules_retention_stage_filter_check'
  ) THEN
    ALTER TABLE mailing_stage_rules
      ADD CONSTRAINT mailing_stage_rules_retention_stage_filter_check
      CHECK (retention_stage_filter IN ('won', 'specific_stage', 'any_closed'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mailing_stage_rules_retention_cooldown_days_check'
  ) THEN
    ALTER TABLE mailing_stage_rules
      ADD CONSTRAINT mailing_stage_rules_retention_cooldown_days_check
      CHECK (retention_cooldown_days IS NULL OR (retention_cooldown_days >= 1 AND retention_cooldown_days <= 3650));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mailing_stage_rules_generation_mode_check'
  ) THEN
    ALTER TABLE mailing_stage_rules
      ADD CONSTRAINT mailing_stage_rules_generation_mode_check
      CHECK (generation_mode IN ('template', 'ai'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mailing_stage_rules_context_depth_check'
  ) THEN
    ALTER TABLE mailing_stage_rules
      ADD CONSTRAINT mailing_stage_rules_context_depth_check
      CHECK (context_depth IN ('last_deal', 'last_deal_with_items', 'all_contact_deals'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mailing_stage_rules_language_mode_check'
  ) THEN
    ALTER TABLE mailing_stage_rules
      ADD CONSTRAINT mailing_stage_rules_language_mode_check
      CHECK (language_mode IN ('auto', 'ru', 'en'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mailing_stage_rules_channel_mode_check'
  ) THEN
    ALTER TABLE mailing_stage_rules
      ADD CONSTRAINT mailing_stage_rules_channel_mode_check
      CHECK (channel_mode IN ('all_connected', 'selected', 'last_active'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mailing_stage_rules_quiet_hours_start_check'
  ) THEN
    ALTER TABLE mailing_stage_rules
      ADD CONSTRAINT mailing_stage_rules_quiet_hours_start_check
      CHECK (quiet_hours_start IS NULL OR (quiet_hours_start >= 0 AND quiet_hours_start <= 23));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'mailing_stage_rules_quiet_hours_end_check'
  ) THEN
    ALTER TABLE mailing_stage_rules
      ADD CONSTRAINT mailing_stage_rules_quiet_hours_end_check
      CHECK (quiet_hours_end IS NULL OR (quiet_hours_end >= 0 AND quiet_hours_end <= 23));
  END IF;
END;
$$;

-- Бэкфилл target_channels из legacy-колонки channel
UPDATE mailing_stage_rules
SET target_channels = ARRAY[channel]::TEXT[]
WHERE channel IS NOT NULL
  AND (target_channels IS NULL OR array_length(target_channels, 1) IS NULL);

CREATE INDEX IF NOT EXISTS idx_mailing_stage_rules_trigger_active
  ON mailing_stage_rules (tenant_id, trigger_type, is_active)
  WHERE deleted_at IS NULL;

-- 2. Таблица журнала доставок и идемпотентности автосообщений
CREATE TABLE IF NOT EXISTS auto_message_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  rule_id UUID NOT NULL REFERENCES mailing_stage_rules(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  trigger_type TEXT NOT NULL CHECK (trigger_type IN ('stage_change', 'retention_inactive')),
  idempotency_key TEXT NOT NULL,
  channel TEXT NOT NULL,
  channel_account_id UUID REFERENCES channel_accounts(id) ON DELETE SET NULL,
  recipient TEXT,
  deal_message_id UUID REFERENCES deal_messages(id) ON DELETE SET NULL,
  generated_text TEXT NOT NULL DEFAULT '',
  generation_source TEXT NOT NULL DEFAULT 'template'
    CHECK (generation_source IN ('template', 'ai', 'ai_fallback_template')),
  ai_model TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'processing', 'sent', 'skipped', 'failed', 'cancelled')),
  skip_reason TEXT,
  error_message TEXT,
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_auto_msg_deliveries_idem
  ON auto_message_deliveries (tenant_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_auto_msg_deliveries_rule_created
  ON auto_message_deliveries (tenant_id, rule_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_auto_msg_deliveries_contact_rule
  ON auto_message_deliveries (tenant_id, contact_id, rule_id, sent_at DESC)
  WHERE status = 'sent';

ALTER TABLE auto_message_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE auto_message_deliveries FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'auto_message_deliveries' AND policyname = 'tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON auto_message_deliveries
      USING (tenant_id = current_tenant_id() OR platform_scope())
      WITH CHECK (tenant_id = current_tenant_id());
  END IF;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON auto_message_deliveries TO app_user;
  END IF;
END;
$$;
