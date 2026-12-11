-- =============================================================================
-- 097_customer_zero_account_loop_minimal.sql
--
-- Minimal canonical schema for the Customer Zero Account-loop certification.
--
-- Scope decision (2026-09-15): apply ONLY the tables the deployed Account-loop
-- path requires — KPI → Signal → Work → verification — plus the spine.account
-- anchor and its declared dependencies. NOT the full 055 12×11 expansion.
--
-- Every statement below is extracted VERBATIM from canonical migration files:
--   - Global enums            <- 055_adaptive_spine_12x11_full.sql §0
--   - tenant_spine_config     <- 051_tenant_spine_config.sql (spine.account FK dep)
--   - spine.account           <- 055_adaptive_spine_12x11_full.sql §2
--   - KPI/Signal/chain tables <- 090_spine_kpi_signal_first_class.sql
--   - Work/Decision/Commitment/ContinuityRun <- 091_spine_work_continuity_run.sql
--   - Chain uniqueness guard  <- 096_kpi_signal_links_tenant_signal_unique.sql
--
-- Target: Neon project jolly-hall-21143893 (Data-Spine), database "Spine".
-- Ledger: platform.schema_migrations.
-- =============================================================================

-- ─── 0. GLOBAL ENUMS (from 055 §0) ───────────────────────────────────────────
-- Deviation from canonical form: 055 wraps these in DO $$ ... $$ guards.
-- The Neon branch-first migration runner cannot parse dollar-quoted bodies,
-- so the enums are created unconditionally. They do not exist on the target
-- (verified 2026-09-15); this migration is applied exactly once via
-- prepare → verify → complete. Re-running it will fail on the type names —
-- that is intentional, the ledger row in platform.schema_migrations marks it.

CREATE TYPE status_enum AS ENUM (
  'DRAFT','PENDING','ACTIVE','PAUSED','ENDED',
  'OPEN','IN_PROGRESS','RESOLVED','CLOSED',
  'ON_TRACK','AT_RISK','ACHIEVED','OFF_TRACK',
  'APPROVED','DENIED','REVIEWED',
  'HIGH','MEDIUM','LOW',
  'CRITICAL','WARNING','INFO'
);

CREATE TYPE severity_enum AS ENUM ('INFO','LOW','MEDIUM','HIGH','CRITICAL');

CREATE TYPE channel_enum AS ENUM ('EMAIL','WHATSAPP','SMS','SOCIAL','PUSH','ADS');

-- ─── 1. TENANT_SPINE_CONFIG (verbatim from 051; required by spine.account FK) ──

CREATE TABLE IF NOT EXISTS tenant_spine_config (
    tenant_id TEXT NOT NULL PRIMARY KEY,
    -- Domains/category this tenant cares about (e.g. ["SALES", "CSM", "FINANCE"])
    domains TEXT[] NOT NULL DEFAULT '{}',
    -- View context / initial domain from onboarding (e.g. CTX_SALES, CTX_CS)
    active_ctx TEXT,
    org_type TEXT,
    -- Schema version for this tenant (e.g. "1", "adaptive-v1")
    schema_version TEXT NOT NULL DEFAULT '1',
    -- Snapshot of Depth Matrix state for this tenant (connectors → fields → features).
    -- Updated when tenant connects more tools; used for "what is unlocked?"
    depth_matrix_snapshot JSONB DEFAULT '{}',
    -- Optional: which connectors are connected (Loader uses this + Depth Matrix)
    connected_connectors TEXT[] DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_spine_config_domains
    ON tenant_spine_config USING GIN (domains);
CREATE INDEX IF NOT EXISTS idx_tenant_spine_config_updated
    ON tenant_spine_config (updated_at DESC);

COMMENT ON TABLE tenant_spine_config IS
    'Per-tenant Spine schema + Depth Matrix. Decided at onboarding; all stages look up by tenant_id to drive behavior.';

-- ─── 2. SPINE.ACCOUNT (verbatim from 055 §2) ──────────────────────────────────

CREATE TABLE IF NOT EXISTS spine.account (
    account_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           TEXT NOT NULL REFERENCES tenant_spine_config(tenant_id) ON DELETE CASCADE,
    account_name        TEXT NOT NULL,
    industry_vertical   TEXT,
    industry_subsector  TEXT,
    geography           TEXT,
    country             TEXT,
    status              status_enum DEFAULT 'ACTIVE',
    created_at          TIMESTAMPTZ DEFAULT now(),
    updated_at          TIMESTAMPTZ DEFAULT now(),
    goal_refs           UUID[] DEFAULT '{}'
);
COMMENT ON TABLE spine.account IS 'Root business entity. All other domain tables hang off it.';

-- ─── 3. KPI RECORDS (verbatim from 090) ──────────────────────────────────────

CREATE TABLE IF NOT EXISTS spine.kpi_records (
  -- Identity
  id                  TEXT PRIMARY KEY,
  kpi_id              TEXT NOT NULL,           -- Canonical KPI instance ID
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  workspace_id        TEXT,

  -- Classification
  domain              TEXT NOT NULL,           -- KPIDomain: Executive, Sales, RevOps, etc.
  metric_name         TEXT NOT NULL,           -- Human-readable: "Net Revenue Retention"
  metric_key          TEXT NOT NULL,           -- Canonical key: "nrr", "arr", "win_rate"
  description         TEXT,

  -- Entity binding (optional)
  entity_type         TEXT,                    -- "Account", "Opportunity", etc.
  entity_id           TEXT,                    -- Specific entity instance
  dimension_set       JSONB,                   -- Multi-dimensional slice

  -- Metric value
  value               DOUBLE PRECISION NOT NULL,
  normalized_value    DOUBLE PRECISION,        -- 0-100 or 0-1 standard scale
  unit                TEXT NOT NULL,           -- "%", "USD", "days", "count", "score"
  currency            TEXT,                    -- ISO 4217

  -- Targets and thresholds
  target_value        DOUBLE PRECISION,
  target_type         TEXT DEFAULT 'exact',    -- min, max, exact, range
  range_min           DOUBLE PRECISION,
  range_max           DOUBLE PRECISION,
  warning_threshold   DOUBLE PRECISION,
  critical_threshold  DOUBLE PRECISION,

  -- Trend and status
  previous_value      DOUBLE PRECISION,
  trend               TEXT DEFAULT 'flat',     -- up, down, flat, improving, degrading
  direction           TEXT DEFAULT 'target_range', -- higher_is_better, lower_is_better, target_range
  status              TEXT DEFAULT 'unknown',  -- on_track, at_risk, breached, achieved, unknown
  confidence          DOUBLE PRECISION DEFAULT 1.0,

  -- Period and refresh
  period              TEXT NOT NULL,           -- realtime, hourly, daily, weekly, monthly, quarterly, annual
  period_start        TIMESTAMPTZ,
  period_end          TIMESTAMPTZ,
  last_calculated_at  TIMESTAMPTZ,
  next_calculation_at TIMESTAMPTZ,
  freshness_at        TIMESTAMPTZ,

  -- Formula and attribution
  formula             TEXT,                    -- e.g. "renewed_arr / start_arr * 100"
  source_fields       JSONB,                   -- Source fields used in calculation
  attribution         JSONB,                   -- Attribution chain

  -- Ownership
  owner_id            TEXT,
  team_id             TEXT,

  -- Alert policy
  alert_policy        JSONB,                   -- KPIAlertPolicy

  -- Provenance
  source_system       TEXT,
  source_record_id    TEXT,
  evidence_refs       JSONB DEFAULT '[]',

  -- Governance
  visibility_scope    TEXT DEFAULT 'tenant',
  classification      TEXT DEFAULT 'internal',

  -- Lifecycle
  status_lifecycle    TEXT DEFAULT 'active',   -- draft, active, archived, deleted
  version             INTEGER NOT NULL DEFAULT 1,

  -- Temporal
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
CREATE INDEX IF NOT EXISTS kpi_records_tenant_idx ON spine.kpi_records (tenant_id);
CREATE INDEX IF NOT EXISTS kpi_records_domain_idx ON spine.kpi_records (tenant_id, domain);
CREATE INDEX IF NOT EXISTS kpi_records_metric_idx ON spine.kpi_records (tenant_id, metric_key);
CREATE INDEX IF NOT EXISTS kpi_records_entity_idx ON spine.kpi_records (tenant_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS kpi_records_status_idx ON spine.kpi_records (tenant_id, status);

-- ─── 4. SIGNAL RECORDS (verbatim from 090) ───────────────────────────────────

CREATE TABLE IF NOT EXISTS spine.signal_records (
  -- Identity
  id                  TEXT PRIMARY KEY,
  signal_id           TEXT NOT NULL,           -- Canonical Signal instance ID
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  workspace_id        TEXT,

  -- Classification
  signal_type         TEXT NOT NULL,           -- OperationalSignalType
  domain              TEXT NOT NULL,           -- Business domain

  -- Entity binding
  entity_type         TEXT,                    -- "Account", "Opportunity", "Ticket"
  entity_id           TEXT,

  -- Severity and priority
  severity            TEXT NOT NULL,           -- critical, high, medium, low, info
  priority            TEXT DEFAULT 'medium',   -- urgent, high, medium, low

  -- Direction and status
  direction           TEXT,                    -- spiked, dropped, deviated, stalled, breached
  status              TEXT DEFAULT 'active',   -- active, acknowledged, investigating, work_created, resolved, dismissed

  -- Baseline and delta
  baseline_value      DOUBLE PRECISION,
  current_value       DOUBLE PRECISION,
  delta               DOUBLE PRECISION,
  delta_percent       DOUBLE PRECISION,

  -- Impact assessment
  impact              JSONB,                   -- { revenue_at_risk, accounts_affected, etc. }
  affected_entities   JSONB DEFAULT '[]',      -- List of affected entity IDs

  -- Evidence
  evidence            JSONB DEFAULT '[]',      -- Evidence references
  source_kpi_id       TEXT,                    -- KPI that generated this signal

  -- Recommended Work
  recommended_work    JSONB,                   -- { work_type, description, priority, capabilities }
  created_work_id     TEXT,                    -- Work ID if work was created

  -- Ownership
  owner_id            TEXT,
  assigned_to         TEXT,

  -- Resolution
  resolution          TEXT,                    -- How the signal was resolved
  resolved_at         TIMESTAMPTZ,
  resolved_by         TEXT,

  -- Provenance
  source_system       TEXT,
  source_service      TEXT,
  source_record_id    TEXT,
  correlation_id      TEXT,

  -- Governance
  visibility_scope    TEXT DEFAULT 'tenant',
  classification      TEXT DEFAULT 'internal',

  -- Lifecycle
  status_lifecycle    TEXT DEFAULT 'active',
  version             INTEGER NOT NULL DEFAULT 1,

  -- Temporal
  first_seen_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledged_at     TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          TEXT,
  updated_by          TEXT,

  -- Trace
  trace_id            TEXT,
  metadata            JSONB DEFAULT '{}'
);

-- Indexes
CREATE INDEX IF NOT EXISTS signal_records_tenant_idx ON spine.signal_records (tenant_id);
CREATE INDEX IF NOT EXISTS signal_records_type_idx ON spine.signal_records (tenant_id, signal_type);
CREATE INDEX IF NOT EXISTS signal_records_domain_idx ON spine.signal_records (tenant_id, domain);
CREATE INDEX IF NOT EXISTS signal_records_entity_idx ON spine.signal_records (tenant_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS signal_records_status_idx ON spine.signal_records (tenant_id, status);
CREATE INDEX IF NOT EXISTS signal_records_severity_idx ON spine.signal_records (tenant_id, severity);
CREATE INDEX IF NOT EXISTS signal_records_kpi_idx ON spine.signal_records (source_kpi_id);

-- ─── 5. KPI → SIGNAL → WORK CHAIN (verbatim from 090) ────────────────────────

CREATE TABLE IF NOT EXISTS spine.kpi_signal_links (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,

  -- KPI source
  kpi_id              TEXT NOT NULL,
  kpi_metric_key      TEXT NOT NULL,

  -- Signal generated
  signal_id           TEXT NOT NULL,
  signal_type         TEXT NOT NULL,

  -- Work created (nullable — signal may not yet have work)
  work_id             TEXT,
  work_type           TEXT,

  -- Chain state
  chain_state         TEXT DEFAULT 'signal_created', -- signal_created, work_created, work_completed, verified
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()

  -- Foreign keys (deferred — tables created in same migration)
  -- CONSTRAINT fk_kpi_signal_kpi FOREIGN KEY (kpi_id) REFERENCES spine.kpi_records(kpi_id),
  -- CONSTRAINT fk_kpi_signal_signal FOREIGN KEY (signal_id) REFERENCES spine.signal_records(signal_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS kpi_signal_links_tenant_idx ON spine.kpi_signal_links (tenant_id);
CREATE INDEX IF NOT EXISTS kpi_signal_links_kpi_idx ON spine.kpi_signal_links (kpi_id);
CREATE INDEX IF NOT EXISTS kpi_signal_links_signal_idx ON spine.kpi_signal_links (signal_id);
CREATE INDEX IF NOT EXISTS kpi_signal_links_work_idx ON spine.kpi_signal_links (work_id);

COMMENT ON TABLE spine.kpi_records IS
  'First-class governed KPI objects (Canon 6.1 §6). Metric identity, target, '
  'actual, thresholds, ownership, period, trend, formula, attribution and alert policy.';

COMMENT ON TABLE spine.signal_records IS
  'First-class derived operational signals (Canon 6.1 §9). Source, severity, '
  'baseline, delta, impact, evidence and recommended Work.';

COMMENT ON TABLE spine.kpi_signal_links IS
  'Traceable KPI → Signal → Work chain. Links each KPI breach to the Signal '
  'it generated and the Work that resolves it.';

-- ─── 6. WORK RECORDS (verbatim from 091) ─────────────────────────────────────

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

-- ─── 7. DECISION RECORDS (verbatim from 091) ─────────────────────────────────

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

-- ─── 8. COMMITMENT RECORDS (verbatim from 091) ───────────────────────────────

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

-- ─── 9. CONTINUITY RUNS (verbatim from 091) ──────────────────────────────────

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

-- ─── 10. CHAIN UNIQUENESS GUARD (verbatim from 096) ──────────────────────────
-- One canonical Signal (stable condition identity: tenant:entity:kpi:version)
-- has exactly one active chain link per tenant. Idempotency at the persistence
-- layer, not just in code.

CREATE UNIQUE INDEX IF NOT EXISTS uq_kpi_signal_links_tenant_signal
  ON spine.kpi_signal_links (tenant_id, signal_id);

-- ─── 11. MIGRATION LEDGER ────────────────────────────────────────────────────

INSERT INTO platform.schema_migrations (id, applied_at)
VALUES ('097_customer_zero_account_loop_minimal', now())
ON CONFLICT DO NOTHING;
