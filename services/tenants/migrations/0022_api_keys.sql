-- Platform authorization state, owned by Tenants. No provider credentials or
-- business content. A random key's one-way hash is the only retained secret material.
CREATE TABLE IF NOT EXISTS platform_api_keys (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  created_by TEXT NOT NULL,
  membership_id TEXT NOT NULL REFERENCES tenant_users(id),
  issued_role TEXT NOT NULL CHECK(issued_role IN ('owner','admin')),
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  secret_hash TEXT NOT NULL UNIQUE,
  permissions_json TEXT NOT NULL,
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision IN (1,2)),
  UNIQUE(tenant_id,workspace_id,created_by,request_key)
);
CREATE INDEX IF NOT EXISTS platform_api_keys_scope ON platform_api_keys(tenant_id,workspace_id,created_at DESC);
CREATE TABLE IF NOT EXISTS platform_api_key_audit (
  id TEXT PRIMARY KEY,
  key_id TEXT NOT NULL REFERENCES platform_api_keys(id),
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('issued','revoked','workspace:read','activation:read')),
  request_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(key_id,action,request_key)
);
CREATE INDEX IF NOT EXISTS platform_api_key_audit_scope ON platform_api_key_audit(tenant_id,workspace_id,key_id,created_at DESC);
CREATE TRIGGER IF NOT EXISTS platform_api_key_audit_immutable_update BEFORE UPDATE ON platform_api_key_audit
BEGIN SELECT RAISE(ABORT,'immutable_api_key_audit'); END;
CREATE TRIGGER IF NOT EXISTS platform_api_key_audit_immutable_delete BEFORE DELETE ON platform_api_key_audit
BEGIN SELECT RAISE(ABORT,'immutable_api_key_audit'); END;
