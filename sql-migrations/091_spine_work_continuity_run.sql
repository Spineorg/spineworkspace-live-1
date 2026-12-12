-- =============================================================================
-- 091_spine_work_continuity_run.sql
--
-- G-20: Work identity and ContinuityRun execution chain.
--
-- Canon 6.1 §8 makes Work the durable human-AI coordination object.
-- Canon 6.1 §19 requires ContinuityRun to keep one trace from intent
-- through context → capability → governance → execution → outcome →
-- verification → reconciliation → canonical-state refresh.
--
-- Tables:
--   spine.work_records        — first-class Work objects
--   spine.decision_records    — governed decisions
--   spine.commitment_records  — tracked commitments
--   spine.continuity_runs     — end-to-end execution traces
-- =============================================================================

SET search_path TO spine, public;

-- ─── 1. WORK RECORDS ───────────────────────────────────────────────────────
-- First-class Work objects — the durable human-AI coordination unit.

CREATE TABLE IF NOT EXISTS spine.work_records (
  -- Identity
  id                  TEXT PRIMARY KEY,
  work_id             TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  workspace_id        TEXT,

  -- Classification
  work_type           TEXT NOT NULL,           -- renewal_intervention, deal_review, etc.
  title               TEXT NOT NULL,
  objective           TEXT NOT NULL,

  -- Status and priority
  status              TEXT DEFAULT 'draft',    -- draft, ready, in_progress, waiting_approval, etc.
  priority            TEXT DEFAULT 'medium',   -- urgent, high, medium, low

  -- Ownership and participants
  owner_id            TEXT NOT NULL,           -- Accountable human
  initiator           TEXT NOT NULL,           -- Human or system that started this
  human_participants  JSONB DEFAULT '[]',
  ai_participants     JSONB DEFAULT '[]',
  assigned_agent_ids  JSONB DEFAULT '[]',

  -- Entity relationships
  related_entity_ids  JSONB DEFAULT '[]',
  related_kpi_ids     JSONB DEFAULT '[]',

  -- Context contract (governed operational context)
  context_contract    JSONB,
  authority_context   TEXT,

  -- Evidence and decisions
  evidence_refs       JSONB DEFAULT '[]',
  decision_refs       JSONB DEFAULT '[]',
  commitment_refs     JSONB DEFAULT '[]',

  -- Dependencies
  dependency_ids      JSONB DEFAULT '[]',
  blocker_ids         JSONB DEFAULT '[]',

  -- Handoff state
  handoff_state       TEXT DEFAULT 'human_holding',
  current_holder      TEXT NOT NULL,
  previous_holder     TEXT,
  continuity_thread_id TEXT,

  -- Proposals and execution
  proposal_refs       JSONB DEFAULT '[]',
  execution_plan_refs JSONB DEFAULT '[]',
  outcome_refs        JSONB DEFAULT '[]',

  -- Verification and reconciliation
  verification_state  TEXT DEFAULT 'unverified',
  reconciliation_state TEXT DEFAULT 'not_required',

  -- Next action
  next_action         TEXT,
  due_at              TIMESTAMPTZ,

  -- Temporal
  last_context_at     TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          TEXT,
  updated_by          TEXT,

  -- Trace
  trace_id            TEXT,
  correlation_id      TEXT,
  metadata            JSONB DEFAULT '{}'
);

-- Indexes
CREATE INDEX IF NOT EXISTS work_records_tenant_idx ON spine.work_records (tenant_id);
CREATE INDEX IF NOT EXISTS work_records_status_idx ON spine.work_records (tenant_id, status);
CREATE INDEX IF NOT EXISTS work_records_owner_idx ON spine.work_records (tenant_id, owner_id);
CREATE INDEX IF NOT EXISTS work_records_type_idx ON spine.work_records (tenant_id, work_type);
CREATE INDEX IF NOT EXISTS work_records_holder_idx ON spine.work_records (tenant_id, current_holder);

-- ─── 2. DECISION RECORDS ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS spine.decision_records (
  id                  TEXT PRIMARY KEY,
  decision_id         TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,

  title               TEXT NOT NULL,
  question            TEXT NOT NULL,
  decision            TEXT NOT NULL,
  rationale           TEXT NOT NULL,
  alternatives        JSONB DEFAULT '[]',

  decided_by          TEXT NOT NULL,
  authority_basis     TEXT,
  decided_at          TIMESTAMPTZ NOT NULL,
  effective_at        TIMESTAMPTZ,

  affected_entity_ids JSONB DEFAULT '[]',
  evidence_refs       JSONB DEFAULT '[]',
  work_id             TEXT,

  supersedes_decision_id TEXT,
  status              TEXT DEFAULT 'active',  -- active, superseded, revoked

  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata            JSONB DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS decision_records_tenant_idx ON spine.decision_records (tenant_id);
CREATE INDEX IF NOT EXISTS decision_records_work_idx ON spine.decision_records (work_id);

-- ─── 3. COMMITMENT RECORDS ─────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS spine.commitment_records (
  id                  TEXT PRIMARY KEY,
  commitment_id       TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,

  statement           TEXT NOT NULL,
  committed_by        TEXT NOT NULL,
  committed_to        TEXT NOT NULL,
  due_at              TIMESTAMPTZ NOT NULL,
  status              TEXT DEFAULT 'pending', -- pending, fulfilled, breached, waived

  related_entity_ids  JSONB DEFAULT '[]',
  source_interaction_id TEXT,
  evidence_refs       JSONB DEFAULT '[]',
  owner_id            TEXT NOT NULL,

  fulfillment_at      TIMESTAMPTZ,
  verification_state  TEXT DEFAULT 'unverified',

  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata            JSONB DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS commitment_records_tenant_idx ON spine.commitment_records (tenant_id);
CREATE INDEX IF NOT EXISTS commitment_records_owner_idx ON spine.commitment_records (tenant_id, owner_id);
CREATE INDEX IF NOT EXISTS commitment_records_status_idx ON spine.commitment_records (tenant_id, status);

-- ─── 4. CONTINUITY RUNS ────────────────────────────────────────────────────
-- End-to-end execution traces joining intent → context → capability →
-- governance → execution → outcome → verification → reconciliation →
-- canonical-state refresh.

CREATE TABLE IF NOT EXISTS spine.continuity_runs (
  -- Identity
  id                  TEXT PRIMARY KEY,
  run_id              TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  work_id             TEXT NOT NULL,

  -- Stage and status
  current_stage       TEXT NOT NULL DEFAULT 'intent',
  status              TEXT DEFAULT 'in_progress', -- in_progress, completed, failed, cancelled

  -- Trace IDs
  trace_id            TEXT NOT NULL,
  correlation_id      TEXT NOT NULL,
  causation_id        TEXT,

  -- Intent
  intent_source       TEXT NOT NULL,
  intent_description  TEXT NOT NULL,

  -- Context assembly
  context_snapshot_id TEXT,
  context_assembled_at TIMESTAMPTZ,

  -- Capability selection
  capability_id       TEXT,
  capability_version  TEXT,

  -- Governance
  approval_id         TEXT,
  governance_decision TEXT,                    -- allow, deny, require_approval, delegate_bounded
  governance_decided_at TIMESTAMPTZ,

  -- Execution
  execution_id        TEXT,
  execution_started_at TIMESTAMPTZ,
  execution_completed_at TIMESTAMPTZ,
  execution_route     TEXT,                    -- hermes, direct, agent

  -- Outcome
  outcome_event_id    TEXT,
  outcome_observed_at TIMESTAMPTZ,
  outcome_summary     TEXT,

  -- Verification
  verification_id     TEXT,
  verification_state  TEXT DEFAULT 'unverified',
  verified_at         TIMESTAMPTZ,
  expected_vs_actual  JSONB,

  -- Reconciliation
  reconciliation_id   TEXT,
  reconciliation_state TEXT DEFAULT 'not_required',
  reconciled_at       TIMESTAMPTZ,

  -- Canonical refresh
  canonical_refresh_at TIMESTAMPTZ,
  projection_invalidated_at TIMESTAMPTZ,

  -- Stage history (append-only timeline)
  stage_history       JSONB DEFAULT '[]',

  -- Temporal
  started_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata            JSONB DEFAULT '{}',

  -- Foreign key
  CONSTRAINT fk_continuity_run_work FOREIGN KEY (work_id) REFERENCES spine.work_records(work_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS continuity_runs_tenant_idx ON spine.continuity_runs (tenant_id);
CREATE INDEX IF NOT EXISTS continuity_runs_work_idx ON spine.continuity_runs (work_id);
CREATE INDEX IF NOT EXISTS continuity_runs_status_idx ON spine.continuity_runs (tenant_id, status);
CREATE INDEX IF NOT EXISTS continuity_runs_stage_idx ON spine.continuity_runs (tenant_id, current_stage);
CREATE INDEX IF NOT EXISTS continuity_runs_trace_idx ON spine.continuity_runs (trace_id);

-- ─── Comments ──────────────────────────────────────────────────────────────

COMMENT ON TABLE spine.work_records IS
  'First-class Work objects (Canon 6.1 §8). The durable human-AI coordination '
  'unit with context contract, handoff state, authority, evidence and outcome.';

COMMENT ON TABLE spine.decision_records IS
  'Governed decisions (Canon 6.1 §10). Linked to Work, entities and evidence.';

COMMENT ON TABLE spine.commitment_records IS
  'Tracked commitments (Canon 6.1 §10). With fulfillment and verification state.';

COMMENT ON TABLE spine.continuity_runs IS
  'End-to-end execution traces (Canon 6.1 §19). Joins intent → context → '
  'capability → governance → execution → outcome → verification → reconciliation.';
