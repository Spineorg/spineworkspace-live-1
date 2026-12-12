-- Owner-scoped user choices. These are not executable connections or evidence
-- of provider consent. No provider credentials, connector UIDs or tokens belong here.
CREATE TABLE IF NOT EXISTS managed_connection_intents (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  owner_actor_id TEXT NOT NULL,
  provider_key TEXT NOT NULL,
  configuration_version TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('production', 'preview', 'development')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, workspace_id, owner_actor_id, provider_key, environment),
  UNIQUE (id, tenant_id, workspace_id, owner_actor_id)
);

CREATE INDEX IF NOT EXISTS idx_managed_connection_intents_owner
  ON managed_connection_intents (tenant_id, workspace_id, owner_actor_id, environment);

-- The nonce itself is returned once and never persisted. An intent version
-- change invalidates every outstanding flow, including after re-enabling.
CREATE TABLE IF NOT EXISTS managed_connection_flows (
  id TEXT PRIMARY KEY NOT NULL,
  intent_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  owner_actor_id TEXT NOT NULL,
  intent_version INTEGER NOT NULL CHECK (intent_version >= 1),
  nonce_hash TEXT NOT NULL CHECK (length(nonce_hash) = 64),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  FOREIGN KEY (intent_id, tenant_id, workspace_id, owner_actor_id)
    REFERENCES managed_connection_intents (id, tenant_id, workspace_id, owner_actor_id)
);

CREATE INDEX IF NOT EXISTS idx_managed_connection_flows_owner
  ON managed_connection_flows (tenant_id, workspace_id, owner_actor_id, intent_id);

CREATE INDEX IF NOT EXISTS idx_managed_connection_flows_expiry
  ON managed_connection_flows (expires_at);
