-- 0144_invoice_item_allocations.sql
-- Связь строк счетов (invoice_items) с конкретными работами и запчастями наряд-заказов
-- для инкрементального выставления счетов (доплата только за добавленные/изменённые позиции)
-- и корректного статуса оплаты 'partial' (Частично оплачено).

CREATE TABLE IF NOT EXISTS invoice_item_allocations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  invoice_item_id UUID REFERENCES invoice_items(id) ON DELETE CASCADE,
  repair_order_id UUID NOT NULL REFERENCES repair_orders(id) ON DELETE CASCADE,
  item_kind TEXT NOT NULL CHECK (item_kind IN ('work', 'part')),
  repair_work_id UUID REFERENCES repair_works(id) ON DELETE SET NULL,
  repair_part_id UUID REFERENCES repair_parts(id) ON DELETE SET NULL,
  billed_quantity NUMERIC(12, 3) NOT NULL DEFAULT 1,
  billed_unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  billed_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_invoice_item_allocations_tenant_invoice
  ON invoice_item_allocations (tenant_id, invoice_id);

CREATE INDEX IF NOT EXISTS idx_invoice_item_allocations_tenant_repair
  ON invoice_item_allocations (tenant_id, repair_order_id);

CREATE INDEX IF NOT EXISTS idx_invoice_item_allocations_work
  ON invoice_item_allocations (tenant_id, repair_work_id)
  WHERE repair_work_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_invoice_item_allocations_part
  ON invoice_item_allocations (tenant_id, repair_part_id)
  WHERE repair_part_id IS NOT NULL;

ALTER TABLE invoice_item_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_item_allocations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON invoice_item_allocations;
CREATE POLICY tenant_isolation ON invoice_item_allocations
  USING (tenant_id = current_tenant_id() OR platform_scope())
  WITH CHECK (tenant_id = current_tenant_id());
