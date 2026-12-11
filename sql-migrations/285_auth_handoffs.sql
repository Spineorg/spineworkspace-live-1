-- 285: cross-application handoff references (packages/session/src/handoff.ts).
-- One row per issued reference; redemption is a single DELETE ... RETURNING so it can only succeed once.
CREATE TABLE IF NOT EXISTS auth_handoffs (
  id                   TEXT PRIMARY KEY,
  actor_id             TEXT NOT NULL,
  tenant_id            TEXT NOT NULL,
  workspace_id         TEXT NOT NULL,
  audience             TEXT NOT NULL,
  issued_at            INTEGER NOT NULL,
  expires_at           INTEGER NOT NULL,
  credential_expires_at INTEGER NOT NULL,
  subject              TEXT NOT NULL DEFAULT 'human'
);

CREATE INDEX IF NOT EXISTS idx_auth_handoffs_expiry ON auth_handoffs (expires_at);
