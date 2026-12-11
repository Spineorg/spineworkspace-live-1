-- Governance Hardening — Durable Orchestration Checkpoints
-- Home: D1 database `spineworkspace-governance-state`
-- Runtime state only; canonical truth remains in Neon spine_proposals/spine_approvals

CREATE TABLE IF NOT EXISTS orchestration_checkpoints (
  checkpoint_id        TEXT PRIMARY KEY,
  tenant_id            TEXT NOT NULL,
  workflow_id          TEXT NOT NULL,
  workflow_run_id      TEXT NOT NULL,
  proposal_id          TEXT REFERENCES spine_proposals(proposal_id),

  stage                TEXT NOT NULL,
  step_index           INTEGER NOT NULL,
  step_name            TEXT NOT NULL,

  state                TEXT NOT NULL DEFAULT 'pending',
  input_snapshot       JSONB NOT NULL DEFAULT '{}',
  output_snapshot      JSONB,
  error                JSONB,

  requires_approval    BOOLEAN NOT NULL DEFAULT false,
  approval_id          TEXT REFERENCES spine_approvals(approval_id),

  retry_count          INTEGER NOT NULL DEFAULT 0,
  max_retries          INTEGER NOT NULL DEFAULT 3,
  next_retry_at        TIMESTAMPTZ,

  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at         TEXT
);

CREATE INDEX IF NOT EXISTS idx_checkpoints_proposal ON orchestration_checkpoints(proposal_id);
CREATE INDEX IF NOT EXISTS idx_checkpoints_workflow ON orchestration_checkpoints(workflow_id, workflow_run_id, step_index);
CREATE INDEX IF NOT EXISTS idx_checkpoints_tenant ON orchestration_checkpoints(tenant_id, state, created_at);
