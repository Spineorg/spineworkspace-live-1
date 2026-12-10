CREATE TABLE IF NOT EXISTS organization_profiles (
  id VARCHAR(160) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  organization VARCHAR(160) NOT NULL,
  business_model VARCHAR(16) NOT NULL,
  industry VARCHAR(120) NOT NULL,
  role VARCHAR(96) NOT NULL,
  objectives JSONB NOT NULL,
  applications JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS organization_memory_events (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  revision INTEGER NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  provider_id VARCHAR(80) NOT NULL,
  connection_id VARCHAR(96) NOT NULL,
  evidence VARCHAR(32) NOT NULL,
  correlation_id VARCHAR(96) NOT NULL,
  plan_hash VARCHAR(96) NOT NULL,
  payload JSONB NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT organization_memory_scope_revision UNIQUE (tenant_id, workspace_id, revision),
  CONSTRAINT organization_memory_scope_provider UNIQUE (tenant_id, workspace_id, provider_id, revision)
);

INSERT INTO organization_profiles (id, tenant_id, workspace_id, organization, business_model, industry, role, objectives, applications) VALUES
  ('tenant-development:workspace-development', 'tenant-development', 'workspace-development', 'Example Technologies', 'hybrid', 'Technology & Software', 'CTO / Integration Architect', '[{"id":"grr","label":"Gross revenue retention","target":"95%"},{"id":"utilization","label":"Team utilization","target":"75%"},{"id":"milestones","label":"Delivery milestones","target":"95% on time"}]'::jsonb, '["Salesforce","Notion"]'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO organization_memory_events (id, tenant_id, workspace_id, revision, event_type, provider_id, connection_id, evidence, correlation_id, plan_hash, payload, occurred_at) VALUES
  ('evt-seed-organization', 'tenant-development', 'workspace-development', 1, 'organization.seeded', 'spine', 'organization-profile', 'development_sample', 'corr_seed_organization', 'sha256:development-organization-v1', '{"name":"Example Technologies","scope":"Organization","state":"seeded","readback":"not_observed","dispatched":false}'::jsonb, '2026-12-10T12:00:00Z'),
  ('evt-seed-salesforce', 'tenant-development', 'workspace-development', 2, 'connector.authorized', 'salesforce', 'conn_salesforce_revenue', 'development_sample', 'corr_seed_salesforce', 'sha256:development-salesforce-v1', '{"name":"Salesforce · Revenue","scope":"Organization","state":"authorized_sample","readback":"matched_sample","dispatched":false}'::jsonb, '2026-12-10T12:05:00Z'),
  ('evt-seed-notion', 'tenant-development', 'workspace-development', 3, 'connector.readback', 'notion', 'conn_notion_company_kb', 'development_sample', 'corr_seed_notion', 'sha256:development-notion-v1', '{"name":"Notion · Company KB","scope":"Organization","state":"readback_sample","readback":"matched_sample","dispatched":false}'::jsonb, '2026-12-10T12:10:00Z'),
  ('evt-seed-hubspot', 'tenant-development', 'workspace-development', 4, 'connector.proposed', 'hubspot', 'conn_hubspot_gtm', 'development_sample', 'corr_seed_hubspot', 'sha256:development-hubspot-v1', '{"name":"HubSpot · GTM","scope":"Workspace","state":"proposed","readback":"not_observed","dispatched":false}'::jsonb, '2026-12-10T12:15:00Z')
ON CONFLICT (id) DO NOTHING;
