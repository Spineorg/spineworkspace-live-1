-- Forward migration for databases that recorded 0001 before the bounded
-- Active Context operational tables were introduced. Definitions remain in
-- 0001 for fresh installs; IF NOT EXISTS keeps both paths idempotent.

CREATE TABLE IF NOT EXISTS entity_context_unresolved_links (
  unresolved_link_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  anchor_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  source_ref TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_entity_context_unresolved
  ON entity_context_unresolved_links (tenant_id, anchor_spine_id, status, created_at);

CREATE TABLE IF NOT EXISTS entity_context_uncertainties (
  uncertainty_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  anchor_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  summary TEXT NOT NULL,
  source_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(source_refs_json)),
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_entity_context_uncertainty
  ON entity_context_uncertainties (tenant_id, anchor_spine_id, status, created_at);

CREATE TABLE IF NOT EXISTS evidence_bound_ai_outputs (
  output_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  evidence_ids_json TEXT NOT NULL CHECK (json_valid(evidence_ids_json)),
  uncertainty_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(uncertainty_json)),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_evidence_bound_ai_output
  ON evidence_bound_ai_outputs (tenant_id, entity_spine_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS entity360_projection_snapshots (
  projection_snapshot_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  anchor_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  projection_json TEXT NOT NULL CHECK (json_valid(projection_json)),
  formation_json TEXT NOT NULL CHECK (json_valid(formation_json)),
  freshness_json TEXT NOT NULL CHECK (json_valid(freshness_json)),
  formed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entity360_last_formed
  ON entity360_projection_snapshots (tenant_id, anchor_spine_id, formed_at DESC);

CREATE TABLE IF NOT EXISTS context_gateway_assertion_nonces (
  nonce TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  principal_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_context_gateway_assertion_expiry
  ON context_gateway_assertion_nonces (expires_at);
