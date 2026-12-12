-- Purpose-bound, minimum-necessary context exchange between humans, tools, and agents.
CREATE TABLE IF NOT EXISTS context_boundaries (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  subject_actor_id TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  target_actor_id TEXT NOT NULL,
  target_actor_type TEXT NOT NULL CHECK (target_actor_type IN ('human', 'tool', 'agent', 'application')),
  purpose TEXT NOT NULL,
  scope TEXT NOT NULL,
  permissions TEXT NOT NULL,
  policy_refs TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_context_boundaries_subject
  ON context_boundaries(tenant_id, subject_actor_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_context_boundaries_target
  ON context_boundaries(tenant_id, target_actor_type, target_actor_id, expires_at);

CREATE TABLE IF NOT EXISTS context_exchange_log (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  boundary_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('CONTEXT_SHARE', 'STATE_RELAY', 'AGENT_HANDOFF', 'ACTION_DELEGATION')),
  target_actor_id TEXT NOT NULL,
  target_actor_type TEXT NOT NULL CHECK (target_actor_type IN ('human', 'tool', 'agent', 'application')),
  payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('prepared', 'delivered', 'failed', 'expired')) DEFAULT 'prepared',
  created_at TEXT NOT NULL,
  expires_at TEXT,
  FOREIGN KEY(boundary_id) REFERENCES context_boundaries(id)
);

CREATE INDEX IF NOT EXISTS idx_context_exchange_target
  ON context_exchange_log(tenant_id, target_actor_type, target_actor_id, status, created_at);
