-- Workspace-scoped pipeline observations and revisioned intake controls.
-- Observations describe actual deliveries, not provider readback or canonical verification.
CREATE TABLE IF NOT EXISTS pipeline_console_runs (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, id TEXT NOT NULL,
  trace_id TEXT NOT NULL, source TEXT NOT NULL, source_type TEXT NOT NULL,
  runs_as TEXT, binding_id TEXT, first_observed_at TEXT NOT NULL,
  last_observed_at TEXT NOT NULL, latest_step_sequence INTEGER NOT NULL, latest_stage TEXT NOT NULL, latest_observation TEXT NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, id)
);
CREATE INDEX IF NOT EXISTS pipeline_console_runs_recent ON pipeline_console_runs(tenant_id, workspace_id, last_observed_at DESC);
CREATE TABLE IF NOT EXISTS pipeline_console_steps (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, id TEXT NOT NULL, run_id TEXT NOT NULL,
  stage TEXT NOT NULL, attempt INTEGER NOT NULL CHECK(attempt >= 0),
  observation TEXT NOT NULL, observed_at TEXT NOT NULL, duration_ms INTEGER,
  PRIMARY KEY (tenant_id, workspace_id, id)
);
CREATE INDEX IF NOT EXISTS pipeline_console_steps_run ON pipeline_console_steps(tenant_id, workspace_id, run_id, observed_at);
CREATE TABLE IF NOT EXISTS pipeline_workflow_controls (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision >= 0), enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  updated_at TEXT, updated_by TEXT, request_key TEXT,
  PRIMARY KEY (tenant_id, workspace_id)
);
CREATE TABLE IF NOT EXISTS pipeline_workflow_changes (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, request_key TEXT NOT NULL,
  expected_revision INTEGER NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  actor_id TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, request_key),
  UNIQUE (tenant_id, workspace_id, expected_revision)
);
-- Temporary private custody of admitted envelopes. Retained until resumed and
-- independently observed by the consumer; no TTL and no Console payload reads.
CREATE TABLE IF NOT EXISTS pipeline_paused_intake (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, event_id TEXT NOT NULL,
  envelope TEXT NOT NULL, envelope_hash TEXT NOT NULL, held_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('held', 'sending', 'queued')),
  lease_id TEXT, lease_until TEXT, delivery_attempts INTEGER NOT NULL DEFAULT 0,
  last_error_code TEXT,
  PRIMARY KEY (tenant_id, workspace_id, event_id)
);
CREATE TABLE IF NOT EXISTS pipeline_intake_receipts (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, event_id TEXT NOT NULL,
  envelope_hash TEXT NOT NULL, received_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, event_id)
);
