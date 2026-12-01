-- =============================================================================
-- 0144: Таблица данных сканирования сайтов тенанта (tenant_website_scans)
-- =============================================================================

CREATE TABLE IF NOT EXISTS tenant_website_scans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  domain TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle'
    CHECK (status IN ('idle', 'scanning', 'ready', 'failed')),
  error_message TEXT NOT NULL DEFAULT '',
  total_discovered INT NOT NULL DEFAULT 0,
  pages_scanned INT NOT NULL DEFAULT 0,
  pages_with_content INT NOT NULL DEFAULT 0,
  pages_indexed INT NOT NULL DEFAULT 0,
  service_pages INT NOT NULL DEFAULT 0,
  pricing_pages INT NOT NULL DEFAULT 0,
  contact_pages INT NOT NULL DEFAULT 0,
  about_pages INT NOT NULL DEFAULT 0,
  avg_images_per_page NUMERIC(6,2) NOT NULL DEFAULT 0,
  pdf_pages INT NOT NULL DEFAULT 0,
  recent_pages JSONB NOT NULL DEFAULT '[]'::jsonb,
  scan_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_scanned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_tenant_website_scans_domain UNIQUE (tenant_id, domain)
);

CREATE INDEX IF NOT EXISTS idx_tenant_website_scans_tenant
  ON tenant_website_scans(tenant_id, created_at ASC);

ALTER TABLE tenant_website_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_website_scans FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'tenant_website_scans' AND policyname = 'tenant_website_scans_isolation'
  ) THEN
    CREATE POLICY tenant_website_scans_isolation ON tenant_website_scans
      FOR ALL
      USING (tenant_id = current_tenant_id() OR platform_scope())
      WITH CHECK (tenant_id = current_tenant_id() OR platform_scope());
  END IF;
END $$;

GRANT ALL ON tenant_website_scans TO app_user;

DROP TRIGGER IF EXISTS trg_tenant_website_scans_updated_at ON tenant_website_scans;
CREATE TRIGGER trg_tenant_website_scans_updated_at
  BEFORE UPDATE ON tenant_website_scans
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();
