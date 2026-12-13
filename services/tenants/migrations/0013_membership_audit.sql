-- Migration: 0013_membership_audit
-- Append-only audit for membership and host-consent decisions.
--
-- Both tables are evidence, not state: a row is written once and never
-- updated. Revocation is a new row with decision = 'revoked', so the history
-- of a decision survives the decision itself.

CREATE TABLE IF NOT EXISTS membership_audit (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  subject_id TEXT,
  decision TEXT NOT NULL,
  reason TEXT,
  policy_version TEXT NOT NULL,
  correlation_id TEXT,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_membership_audit_tenant
  ON membership_audit (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_membership_audit_principal
  ON membership_audit (principal_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_membership_audit_action
  ON membership_audit (action, created_at DESC);

-- One row per consent decision. The current decision for a
-- (tenant, principal, client) triple is the newest row; earlier rows are the
-- audit trail and are never rewritten.
CREATE TABLE IF NOT EXISTS host_consent_records (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  host TEXT,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  decision TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  redirect_uri TEXT,
  expires_at TEXT,
  correlation_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_host_consent_principal
  ON host_consent_records (tenant_id, principal_id, client_id, created_at DESC);
