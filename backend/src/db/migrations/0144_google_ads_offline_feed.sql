-- Migration 0144: Track exported offline conversions for Google Ads HTTPS CSV feed

CREATE TABLE IF NOT EXISTS google_ads_feed_exports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  event_name VARCHAR(80) NOT NULL,
  conversion_name VARCHAR(120) NOT NULL,
  exported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_google_ads_feed_exports_deal_event UNIQUE (tenant_id, deal_id, event_name)
);

CREATE INDEX IF NOT EXISTS idx_google_ads_feed_exports_tenant
  ON google_ads_feed_exports (tenant_id, exported_at DESC);

ALTER TABLE google_ads_feed_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE google_ads_feed_exports FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS google_ads_feed_exports_tenant_isolation ON google_ads_feed_exports;
CREATE POLICY google_ads_feed_exports_tenant_isolation ON google_ads_feed_exports
  USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
