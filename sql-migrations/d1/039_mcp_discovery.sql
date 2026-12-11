-- Workspace-scoped reviewed inventory; never an execution grant.
CREATE TABLE IF NOT EXISTS tenant_mcp_servers (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, server_url TEXT NOT NULL,
 status TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(tenant_id, server_url)
);
CREATE TABLE IF NOT EXISTS workspace_mcp_inventory (
 tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, server_id TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1,
 state TEXT NOT NULL CHECK(state IN ('queued','discovering','discovered','active','paused','revoked','failed')),
 requested_by TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0,
 claim_id TEXT, lease_until TEXT, next_attempt_at TEXT NOT NULL,
 snapshot_hash TEXT, tools_json TEXT, protocol_version TEXT, discovered_url TEXT,
 reviewed_hash TEXT, reviewed_by TEXT, reviewed_at TEXT,
 last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 PRIMARY KEY(tenant_id,workspace_id,server_id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_mcp_discovery_queue ON workspace_mcp_inventory(state,next_attempt_at,lease_until);
