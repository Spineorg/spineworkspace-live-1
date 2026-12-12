CREATE TABLE IF NOT EXISTS marketplace_listings (
  id VARCHAR(160) PRIMARY KEY,
  provider_id VARCHAR(80) NOT NULL,
  version VARCHAR(32) NOT NULL,
  manifest JSONB NOT NULL,
  checksum VARCHAR(96) NOT NULL,
  state VARCHAR(32) NOT NULL,
  evidence VARCHAR(32) NOT NULL,
  published_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_installations (
  id VARCHAR(160) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  listing_id VARCHAR(160) NOT NULL,
  binding_id VARCHAR(96) NOT NULL,
  state VARCHAR(32) NOT NULL,
  plan_hash VARCHAR(96),
  activated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT tenant_listing_unique UNIQUE (tenant_id, workspace_id, listing_id)
);

INSERT INTO marketplace_listings (id, provider_id, version, manifest, checksum, state, evidence, published_at) VALUES
  ('salesforce', 'salesforce', '1.0.0', '{"transport":"mcp","capabilities":["prepare_action","approve_action","get_entity_detail"],"readback":"independent"}'::jsonb, 'sha256:marketplace-salesforce-v1', 'published', 'development_sample', '2026-12-10T00:00:00Z')
ON CONFLICT (id) DO NOTHING;

INSERT INTO tenant_installations (id, tenant_id, workspace_id, listing_id, binding_id, state, plan_hash, activated_at) VALUES
  ('tenant-development:workspace-development:salesforce', 'tenant-development', 'workspace-development', 'salesforce', 'conn_salesforce_revenue', 'activation_required', NULL, NULL)
ON CONFLICT (id) DO NOTHING;
