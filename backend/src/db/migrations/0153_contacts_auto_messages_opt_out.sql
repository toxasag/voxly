-- =============================================================================
-- 0153: Флаг запрета автосообщений на контакте (opt-out / do-not-message)
-- =============================================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS auto_messages_opt_out BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_contacts_auto_messages_opt_out
  ON contacts (tenant_id, id)
  WHERE deleted_at IS NULL AND auto_messages_opt_out = true;
