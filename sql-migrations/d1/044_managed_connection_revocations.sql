-- One row per revocation of a platform-managed connection intent (Composio plane).
-- A 'pending' row is the revocation claim. It is inserted in the same D1 batch that
-- disables the intent and moves its version, so Spine execution is closed before any
-- broker call, and it is released only by the single write that records the outcome.
-- An intent with a 'pending' row, or an 'incomplete' row for its current version, cannot
-- be re-authorized or re-enabled. Execution never reopens automatically.
-- Stores no credentials, provider tokens, broker account ids or revoke job ids: the
-- report holds counts and token type names only.
CREATE TABLE IF NOT EXISTS managed_connection_revocations (
  id TEXT PRIMARY KEY NOT NULL,
  intent_id TEXT NOT NULL,
  intent_version INTEGER NOT NULL CHECK (intent_version >= 1),
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  owner_actor_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'incomplete', 'revoked')),
  report TEXT NOT NULL,
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  completed_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (intent_id, intent_version),
  FOREIGN KEY (intent_id, tenant_id, workspace_id, owner_actor_id)
    REFERENCES managed_connection_intents (id, tenant_id, workspace_id, owner_actor_id)
);

CREATE INDEX IF NOT EXISTS idx_managed_connection_revocations_owner
  ON managed_connection_revocations (tenant_id, workspace_id, owner_actor_id, intent_id);

CREATE INDEX IF NOT EXISTS idx_managed_connection_revocations_state
  ON managed_connection_revocations (intent_id, state, expires_at);
