-- 0146_warehouse_sales_realizations.sql
-- Накладные реализации товаров по сделкам CRM для вкладки «Продажи» на /warehouse.

CREATE TABLE IF NOT EXISTS warehouse_realizations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  realization_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'realized', 'cancelled')),
  realized_at TIMESTAMPTZ NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouse_realizations_tenant_deal_active
  ON warehouse_realizations (tenant_id, deal_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_warehouse_realizations_tenant_created
  ON warehouse_realizations (tenant_id, created_at DESC)
  WHERE deleted_at IS NULL;

ALTER TABLE warehouse_realizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE warehouse_realizations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON warehouse_realizations;
CREATE POLICY tenant_isolation ON warehouse_realizations
  USING (tenant_id = current_tenant_id() OR platform_scope())
  WITH CHECK (tenant_id = current_tenant_id());
