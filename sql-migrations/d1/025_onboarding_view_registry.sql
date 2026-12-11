-- Shared Gateway D1: Base Workbench views for a newly provisioned tenant.
-- Same view contract as context-fetch/0001, with the Gateway authority key
-- tenants.id. The full context-fetch baseline uses a different identity shape
-- and must not be replayed into this operational database.
-- Prerequisite: 016_gateway_auth_tables.sql. Does not repair an existing table
-- created with the incompatible context-fetch foreign key.

CREATE TABLE IF NOT EXISTS tenant_view_registry (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  view_id TEXT NOT NULL,
  view_version INTEGER NOT NULL DEFAULT 1,
  package_id TEXT NOT NULL,
  department_key TEXT NOT NULL,
  view_name TEXT NOT NULL,
  ui_pattern TEXT NOT NULL,
  root_entity_type TEXT,
  route_template TEXT NOT NULL,
  accepted_anchor_types_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(accepted_anchor_types_json)),
  data_contract_json TEXT NOT NULL CHECK (json_valid(data_contract_json)),
  projection_query_json TEXT NOT NULL CHECK (json_valid(projection_query_json)),
  fetch_plan_json TEXT NOT NULL CHECK (json_valid(fetch_plan_json)),
  field_projection_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(field_projection_json)),
  action_projection_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(action_projection_json)),
  memory_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(memory_policy_json)),
  evidence_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(evidence_policy_json)),
  cache_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(cache_policy_json)),
  freshness_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(freshness_policy_json)),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, view_id, view_version)
);

CREATE INDEX IF NOT EXISTS idx_view_registry_department
  ON tenant_view_registry (tenant_id, department_key, status, view_name);
