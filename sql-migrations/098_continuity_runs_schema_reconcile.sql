-- ─── 098 · continuity_runs schema reconcile ────────────────────────────────
--
-- Reconciles the drift between migration 084 (which created
-- spine.continuity_runs first, with a UUID `id` PK and the memory-lifecycle
-- column set) and migration 091/097 (which the Pipeline's
-- ContinuityRunCanonicalWriter actually writes — TEXT run_id UNIQUE,
-- stage/status lifecycle, trace ids, governance/execution/outcome/
-- verification/reconciliation columns, stage_history).
--
-- Because 084 ran first, 091's CREATE TABLE IF NOT EXISTS silently no-ops,
-- so the writer's INSERT fails on missing columns and
-- POST /v1/spine/continuity-run/advance fails on `run_id`.
--
-- This migration is additive only: it keeps every 084 column (they are the
-- memory-lifecycle projection of the same run) and adds the 091 execution
-- trace columns the canonical writer requires. It relaxes the 084-era
-- constraints that conflict with the writer contract:
--   * `status` CHECK ('running'|'verifying'|'reconciling'|'complete'|'failed')
--     is widened to also admit the writer's lifecycle states
--     ('in_progress'|'completed'|'cancelled') — TEXT, superset CHECK.
--   * `initiating_principal` loses its NOT NULL because the canonical writer
--     records the actor in stage_history / metadata instead.
--
-- Safe on a populated table: all ADD COLUMNs are nullable or defaulted, the
-- CHECK is replaced (not dropped-and-forgotten), and no existing column is
-- altered or removed.

ALTER TABLE spine.continuity_runs
  ADD COLUMN IF NOT EXISTS run_id TEXT,
  ADD COLUMN IF NOT EXISTS current_stage TEXT NOT NULL DEFAULT 'intent',
  ADD COLUMN IF NOT EXISTS trace_id TEXT,
  ADD COLUMN IF NOT EXISTS correlation_id TEXT,
  ADD COLUMN IF NOT EXISTS causation_id TEXT,
  ADD COLUMN IF NOT EXISTS intent_source TEXT,
  ADD COLUMN IF NOT EXISTS intent_description TEXT,
  ADD COLUMN IF NOT EXISTS context_snapshot_id TEXT,
  ADD COLUMN IF NOT EXISTS context_assembled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS capability_version TEXT,
  ADD COLUMN IF NOT EXISTS approval_id TEXT,
  ADD COLUMN IF NOT EXISTS governance_decision TEXT,
  ADD COLUMN IF NOT EXISTS governance_decided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS execution_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS execution_completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS execution_route TEXT,
  ADD COLUMN IF NOT EXISTS outcome_event_id TEXT,
  ADD COLUMN IF NOT EXISTS outcome_observed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS outcome_summary TEXT,
  ADD COLUMN IF NOT EXISTS verification_id TEXT,
  ADD COLUMN IF NOT EXISTS verification_state TEXT DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expected_vs_actual JSONB,
  ADD COLUMN IF NOT EXISTS reconciliation_id TEXT,
  ADD COLUMN IF NOT EXISTS reconciliation_state TEXT DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS reconciled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS canonical_refresh_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS projection_invalidated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS stage_history JSONB DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;

-- run_id is the writer's idempotency key (ON CONFLICT (run_id)). A plain
-- UNIQUE constraint is required — a partial index cannot satisfy a bare
-- ON CONFLICT target. Postgres treats NULLs as distinct, so pre-existing
-- 084 rows without run_id are unaffected.
ALTER TABLE spine.continuity_runs
  ADD CONSTRAINT continuity_runs_run_id_key UNIQUE (run_id);

-- 084 marked initiating_principal NOT NULL; the canonical writer does not
-- carry it (actor lives in stage_history). Relax, keep the column.
ALTER TABLE spine.continuity_runs
  ALTER COLUMN initiating_principal DROP NOT NULL;

-- Widen the status CHECK to the union of both lifecycle vocabularies.
ALTER TABLE spine.continuity_runs
  DROP CONSTRAINT IF EXISTS continuity_runs_status_check;
ALTER TABLE spine.continuity_runs
  ADD CONSTRAINT continuity_runs_status_check
  CHECK (status IN (
    'running', 'verifying', 'reconciling', 'complete', 'failed',   -- 084
    'in_progress', 'completed', 'cancelled'                        -- 091 writer
  ));

-- Writer contract indexes (mirroring 091, IF NOT EXISTS = idempotent).
CREATE INDEX IF NOT EXISTS continuity_runs_tenant_idx
  ON spine.continuity_runs (tenant_id);
CREATE INDEX IF NOT EXISTS continuity_runs_work_idx
  ON spine.continuity_runs (work_id);
CREATE INDEX IF NOT EXISTS continuity_runs_status_idx
  ON spine.continuity_runs (tenant_id, status);
CREATE INDEX IF NOT EXISTS continuity_runs_stage_idx
  ON spine.continuity_runs (tenant_id, current_stage);
CREATE INDEX IF NOT EXISTS continuity_runs_trace_idx
  ON spine.continuity_runs (trace_id);
