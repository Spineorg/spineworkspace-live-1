-- Migration 045: Tenant MCP pool isolation, workspace activations, tool policies, and invocation audit
-- Owned by the Gateway/Tenants authority plane on spineworkspace-spine-cache (Rule R14 keeps services/mcp-pool storage-free).

CREATE TABLE IF NOT EXISTS tenant_mcp_pools (
  tenant_id TEXT PRIMARY KEY NOT NULL,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'suspended')),
  rate_limit_rpm INTEGER NOT NULL DEFAULT 120 CHECK (rate_limit_rpm > 0 AND rate_limit_rpm <= 10000),
  daily_quota INTEGER NOT NULL DEFAULT 10000 CHECK (daily_quota > 0),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  reason TEXT
);

CREATE TABLE IF NOT EXISTS tenant_mcp_pool_activations (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  capability TEXT NOT NULL DEFAULT '*',
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'paused', 'revoked')),
  allowed_roles_json TEXT NOT NULL DEFAULT '["owner","admin","member","integrator"]',
  approval_reference TEXT,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, workspace_id, service_id, capability)
);

CREATE INDEX IF NOT EXISTS idx_tenant_mcp_pool_activations_scope
  ON tenant_mcp_pool_activations (tenant_id, workspace_id, state, service_id);

CREATE TABLE IF NOT EXISTS tenant_mcp_tool_policies (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  risk TEXT NOT NULL CHECK (risk IN ('read', 'write', 'destructive')),
  approval TEXT NOT NULL CHECK (approval IN ('none', 'required')),
  roles_json TEXT NOT NULL,
  hosts_json TEXT,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'blocked')),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, instance_id, tool)
);

CREATE INDEX IF NOT EXISTS idx_tenant_mcp_tool_policies_scope
  ON tenant_mcp_tool_policies (tenant_id, instance_id, state);

CREATE TABLE IF NOT EXISTS mcp_invocation_audit (
  id TEXT PRIMARY KEY NOT NULL,
  correlation_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  host_id TEXT NOT NULL,
  surface TEXT NOT NULL,
  service_id TEXT,
  capability TEXT NOT NULL,
  tool_name TEXT,
  decision TEXT NOT NULL CHECK (decision IN ('allowed', 'approval_required', 'denied', 'error')),
  outcome TEXT NOT NULL CHECK (outcome IN ('executed', 'pending_approval', 'denied', 'failed')),
  denial_reason TEXT,
  approval_reference TEXT,
  args_sha256 TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mcp_invocation_audit_tenant
  ON mcp_invocation_audit (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mcp_invocation_audit_workspace
  ON mcp_invocation_audit (tenant_id, workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mcp_invocation_audit_correlation
  ON mcp_invocation_audit (correlation_id);
