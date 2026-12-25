-- Миграция 0154: отслеживание резервной (fallback) веерной доставки автосообщений
-- Позволяет связывать повторные доставки в другие мессенджеры контакта с
-- упавшей первичной доставкой и защищать от рекурсивного fan-out.

ALTER TABLE auto_message_deliveries
  ADD COLUMN IF NOT EXISTS is_fallback BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fallback_from_delivery_id UUID
    REFERENCES auto_message_deliveries(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_auto_msg_deliveries_fallback
  ON auto_message_deliveries (tenant_id, fallback_from_delivery_id)
  WHERE fallback_from_delivery_id IS NOT NULL;
