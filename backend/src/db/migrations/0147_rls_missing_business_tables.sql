-- =============================================================================
-- 0145: Включение RLS + FORCE RLS на оставшихся тенантных таблицах
--   - pipelines, repair_counters, tenant_audit_log (tenant_id)
--   - stages (через pipelines.id)
--   - FORCE RLS на supplier_order_receipts / _items / _costs
-- =============================================================================

ALTER TABLE pipelines ENABLE ROW LEVEL SECURITY;
ALTER TABLE pipelines FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pipelines_tenant_isolation ON pipelines;
CREATE POLICY pipelines_tenant_isolation ON pipelines
  FOR ALL
  USING (tenant_id = current_tenant_id() OR platform_scope())
  WITH CHECK (tenant_id = current_tenant_id() OR platform_scope());

ALTER TABLE stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE stages FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stages_tenant_isolation ON stages;
CREATE POLICY stages_tenant_isolation ON stages
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM pipelines p
      WHERE p.id = stages.pipeline_id
        AND (p.tenant_id = current_tenant_id() OR platform_scope())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM pipelines p
      WHERE p.id = stages.pipeline_id
        AND (p.tenant_id = current_tenant_id() OR platform_scope())
    )
  );

ALTER TABLE repair_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE repair_counters FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS repair_counters_tenant_isolation ON repair_counters;
CREATE POLICY repair_counters_tenant_isolation ON repair_counters
  FOR ALL
  USING (tenant_id = current_tenant_id() OR platform_scope())
  WITH CHECK (tenant_id = current_tenant_id() OR platform_scope());

ALTER TABLE tenant_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_audit_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_audit_log_tenant_isolation ON tenant_audit_log;
CREATE POLICY tenant_audit_log_tenant_isolation ON tenant_audit_log
  FOR ALL
  USING (tenant_id = current_tenant_id() OR platform_scope())
  WITH CHECK (tenant_id = current_tenant_id() OR platform_scope());

ALTER TABLE supplier_order_receipts FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_order_receipt_items FORCE ROW LEVEL SECURITY;
ALTER TABLE supplier_order_receipt_costs FORCE ROW LEVEL SECURITY;
