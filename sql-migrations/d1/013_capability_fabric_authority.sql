-- Capability Fabric authority records (D1: bounded operational state).
--
-- Storage authority: these are authority and idempotency records, not canonical
-- operational truth. Canonical truth is promoted into Neon through the Pipeline.
-- Nothing here may be read as a substitute for the canonical Spine.

CREATE TABLE IF NOT EXISTS execution_plans (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  workspace_id      TEXT NOT NULL,
  actor_id          TEXT NOT NULL,
  capability_id     TEXT NOT NULL,
  tool_capability_id TEXT NOT NULL,
  connection_id     TEXT NOT NULL,
  idempotency_key   TEXT NOT NULL,
  correlation_id    TEXT NOT NULL,
  risk_class        TEXT NOT NULL,
  reversibility     TEXT NOT NULL,
  plan_hash         TEXT NOT NULL,
  plan_json         TEXT NOT NULL,
  created_at        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_execution_plans_tenant ON execution_plans (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_execution_plans_correlation ON execution_plans (correlation_id);

CREATE TABLE IF NOT EXISTS governance_decisions (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  workspace_id      TEXT NOT NULL,
  actor_id          TEXT NOT NULL,
  execution_plan_id TEXT NOT NULL,
  plan_hash         TEXT NOT NULL,
  decision          TEXT NOT NULL CHECK (decision IN ('allowed', 'approval_required', 'blocked')),
  reason_codes      TEXT NOT NULL,
  policy_snapshot_id TEXT NOT NULL,
  decision_json     TEXT NOT NULL,
  issued_at         TEXT NOT NULL,
  expires_at        TEXT
);

CREATE INDEX IF NOT EXISTS idx_governance_decisions_plan
  ON governance_decisions (tenant_id, execution_plan_id);

-- Single-use approval tokens. A row here means the token has been spent.
CREATE TABLE IF NOT EXISTS approval_token_uses (
  jti           TEXT PRIMARY KEY,
  expires_at_ms INTEGER NOT NULL,
  used_at       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_approval_token_uses_expiry ON approval_token_uses (expires_at_ms);

-- Execution idempotency: one dispatch per (tenant, idempotency key).
CREATE TABLE IF NOT EXISTS execution_idempotency (
  tenant_id       TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  execution_id    TEXT NOT NULL,
  claimed_at      TEXT NOT NULL,
  PRIMARY KEY (tenant_id, idempotency_key)
);

-- Reconciliation records. The promotion envelope references these by id.
CREATE TABLE IF NOT EXISTS execution_reconciliations (
  id                 TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL,
  workspace_id       TEXT NOT NULL,
  execution_id       TEXT NOT NULL,
  execution_plan_id  TEXT NOT NULL,
  state              TEXT NOT NULL,
  result_json        TEXT NOT NULL,
  reconciled_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_execution_reconciliations_execution
  ON execution_reconciliations (tenant_id, execution_id);

-- Tenant-owned connections.
--
-- Connector End State: a connector definition is not a connection. One
-- definition supports many tenant-scoped connections. Credentials are NOT
-- stored here — this table holds only the non-secret binding state that
-- capability resolution and Governance need. Credential material stays in the
-- connector service's server-side vault.
CREATE TABLE IF NOT EXISTS tenant_connections (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  workspace_id    TEXT NOT NULL,
  connector_id    TEXT NOT NULL,
  connection_type TEXT NOT NULL,
  provider        TEXT NOT NULL,
  granted_scopes  TEXT NOT NULL DEFAULT '[]',
  status          TEXT NOT NULL DEFAULT 'unavailable'
                  CHECK (status IN ('healthy', 'degraded', 'expired', 'revoked', 'unavailable')),
  owner_actor_id  TEXT,
  last_checked_at TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tenant_connections_scope
  ON tenant_connections (tenant_id, workspace_id, connection_type);

-- Per-tenant policy snapshots that Governance decisions are evaluated against.
CREATE TABLE IF NOT EXISTS governance_policy_snapshots (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL,
  version       TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_governance_policy_snapshots_tenant
  ON governance_policy_snapshots (tenant_id, created_at);
