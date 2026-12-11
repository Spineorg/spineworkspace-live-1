-- Existing operational entity anchor used by Gateway's manual Work owner and
-- Context Fetch. Canonical business truth remains in Neon; this is its D1
-- projection, not a second Work model or evidence of canonical persistence.
--
-- Applies to the shared Gateway/Tenants database with tenants(id) and
-- workspaces(id). Do not bootstrap the incompatible parent tables from Context
-- Fetch's standalone 0001_tenant_linked_views migration on this database.
-- Existing projections and Work records are preserved; no data is seeded.

CREATE TABLE IF NOT EXISTS entity_spine (
  entity_spine_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  canonical_type TEXT NOT NULL,
  canonical_key TEXT NOT NULL,
  display_label TEXT NOT NULL,
  lifecycle_state TEXT,
  owner_user_id TEXT,
  primary_workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes_json)),
  classifications_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(classifications_json)),
  source_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(source_summary_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE (tenant_id, canonical_type, canonical_key)
);

CREATE INDEX IF NOT EXISTS idx_entity_spine_tenant_type
  ON entity_spine (tenant_id, canonical_type, updated_at DESC);
