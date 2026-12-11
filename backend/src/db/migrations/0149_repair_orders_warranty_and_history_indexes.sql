-- 0149_repair_orders_warranty_and_history_indexes.sql
-- Гарантийный срок и флаг гарантийного ремонта на уровне наряда,
-- а также индексы для быстрой группировки и фильтрации истории оборудования.

ALTER TABLE repair_orders
  ADD COLUMN IF NOT EXISTS warranty_days INT NOT NULL DEFAULT 30
    CHECK (warranty_days >= 0 AND warranty_days <= 3650),
  ADD COLUMN IF NOT EXISTS is_warranty_repair BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_repair_orders_tenant_serial_norm
  ON repair_orders (tenant_id, lower(btrim(equipment_serial)), received_at DESC)
  WHERE deleted_at IS NULL AND btrim(equipment_serial) <> '';

CREATE INDEX IF NOT EXISTS idx_repair_orders_tenant_customer_model
  ON repair_orders (
    tenant_id,
    customer_id,
    lower(btrim(equipment_brand)),
    lower(btrim(equipment_model)),
    received_at DESC
  )
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_repair_orders_tenant_warranty
  ON repair_orders (tenant_id, is_warranty_repair)
  WHERE deleted_at IS NULL AND is_warranty_repair = true;
