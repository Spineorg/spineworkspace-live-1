-- One durable issuance window per owned, versioned connection intent.
-- Stores no provider credentials or browser Connect-session tokens.
CREATE TABLE IF NOT EXISTS managed_connection_authorizations (
 intent_id TEXT NOT NULL,
 intent_version INTEGER NOT NULL,
 tenant_id TEXT NOT NULL,
 workspace_id TEXT NOT NULL,
 owner_actor_id TEXT NOT NULL,
 claim_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('issuing','issued')),
 expires_at TEXT NOT NULL,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(intent_id,intent_version)
);
CREATE INDEX IF NOT EXISTS managed_connection_authorizations_owner
 ON managed_connection_authorizations(tenant_id,workspace_id,owner_actor_id,expires_at);
