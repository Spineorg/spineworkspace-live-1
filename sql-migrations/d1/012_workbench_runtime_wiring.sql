-- Workbench runtime wiring prerequisites
--
-- This migration keeps the Configuration → Wiring → Activation → Routing
-- boundary in the same shared D1 database used by Gateway and the Continuity
-- Bridge. These are operational references and ephemeral work context; they
-- are not a browser-side provider registry.

-- Tenant configuration is the current persisted authority that can restrict
-- the explicit Workbench runtime bootstrap profile.
CREATE TABLE IF NOT EXISTS tenant_spine_config (
  tenant_id TEXT PRIMARY KEY,
  domains TEXT DEFAULT '[]',
  active_ctx TEXT,
  org_type TEXT,
  industry TEXT,
  company_size TEXT,
  user_type TEXT,
  schema_version TEXT DEFAULT 'v1',
  allowed_entity_types TEXT DEFAULT '[]',
  connector_configs TEXT DEFAULT '{}',
  connected_connectors TEXT DEFAULT '[]',
  subscription_tier TEXT DEFAULT 'free',
  depth_matrix_snapshot TEXT,
  signal_types TEXT DEFAULT '[]',
  memory_categories TEXT DEFAULT '[]',
  connector_priorities TEXT DEFAULT '[]',
  governance_defaults TEXT DEFAULT '{}',
  twin_context TEXT DEFAULT '{}',
  department TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The provider registry records a tenant's authenticated connections. It does
-- not grant a route by itself; Activation materializes only bindings that are
-- both declared in tenant configuration and active here.
CREATE TABLE IF NOT EXISTS tenant_integrations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider_config_key TEXT NOT NULL,
  nango_connection_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT,
  workspace_id TEXT,
  metadata TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ti_tenant_provider
  ON tenant_integrations (tenant_id, provider_config_key);
CREATE INDEX IF NOT EXISTS idx_ti_tenant
  ON tenant_integrations (tenant_id);
CREATE INDEX IF NOT EXISTS idx_ti_nango
  ON tenant_integrations (nango_connection_id);

-- The canonical Spine projection needed to verify that a focused Salesforce
-- account maps to a tenant-owned external record before an update is offered.
CREATE TABLE IF NOT EXISTS spine_entities (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  name TEXT NOT NULL,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  health_score INTEGER,
  health_trend TEXT,
  arr INTEGER,
  tier TEXT,
  status TEXT DEFAULT 'active',
  data TEXT DEFAULT '{}',
  metadata TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(tenant_id, source, source_id)
);

CREATE INDEX IF NOT EXISTS idx_spine_tenant
  ON spine_entities(tenant_id);
CREATE INDEX IF NOT EXISTS idx_spine_tenant_type
  ON spine_entities(tenant_id, entity_type);
CREATE INDEX IF NOT EXISTS idx_spine_entity_type
  ON spine_entities(entity_type);

-- Latest bounded Workbench focus per authenticated human. This is ephemeral
-- work context, not memory and not canonical truth.
CREATE TABLE IF NOT EXISTS active_work_context (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  context_id TEXT NOT NULL,
  role TEXT NOT NULL,
  department TEXT,
  route TEXT NOT NULL,
  view_id TEXT NOT NULL,
  context_type TEXT,
  entity_type TEXT,
  entity_id TEXT,
  work_id TEXT,
  event_type TEXT NOT NULL,
  event_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  correlation_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_active_work_context_expiry
  ON active_work_context(expires_at);
CREATE INDEX IF NOT EXISTS idx_active_work_context_entity
  ON active_work_context(tenant_id, entity_type, entity_id);
