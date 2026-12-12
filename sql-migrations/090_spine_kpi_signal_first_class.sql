-- =============================================================================
-- 090_spine_kpi_signal_first_class.sql
--
-- G-19: KPI and Signal as first-class canonical business objects.
--
-- Canon 6.1 §6 defines KPI as a governed object with metric identity, target,
-- actual, thresholds, ownership, period, trend and alert policy.
-- Canon 6.1 §9 defines Signal with source, severity, baseline, delta, impact,
-- evidence and recommended Work.
--
-- Together they form the traceable KPI → Signal → Work chain:
--   KPI threshold/trend evaluation → Signal creation → Work assignment
--
-- Tables:
--   spine.kpi_records        — governed KPI instances with thresholds
--   spine.signal_records     — derived operational signals
--   spine.kpi_signal_links   — traceable KPI → Signal → Work chain
-- =============================================================================

SET search_path TO spine, public;

-- ─── 1. KPI RECORDS ────────────────────────────────────────────────────────
-- First-class governed KPI objects with metric identity, target, actual,
-- thresholds, ownership, period, trend, formula, attribution and alert policy.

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

-- ─── 2. SIGNAL RECORDS ─────────────────────────────────────────────────────
-- Derived operational signals with source, severity, baseline, delta, impact,
-- evidence and recommended Work.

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

-- ─── 3. KPI → SIGNAL → WORK CHAIN ─────────────────────────────────────────
-- Traceable links between KPIs, Signals and Work.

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
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Foreign keys (deferred — tables created in same migration)
  -- CONSTRAINT fk_kpi_signal_kpi FOREIGN KEY (kpi_id) REFERENCES spine.kpi_records(kpi_id),
  -- CONSTRAINT fk_kpi_signal_signal FOREIGN KEY (signal_id) REFERENCES spine.signal_records(signal_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS kpi_signal_links_tenant_idx ON spine.kpi_signal_links (tenant_id);
CREATE INDEX IF NOT EXISTS kpi_signal_links_kpi_idx ON spine.kpi_signal_links (kpi_id);
CREATE INDEX IF NOT EXISTS kpi_signal_links_signal_idx ON spine.kpi_signal_links (signal_id);
CREATE INDEX IF NOT EXISTS kpi_signal_links_work_idx ON spine.kpi_signal_links (work_id);

-- ─── Comments ──────────────────────────────────────────────────────────────

COMMENT ON TABLE spine.kpi_records IS
  'First-class governed KPI objects (Canon 6.1 §6). Metric identity, target, '
  'actual, thresholds, ownership, period, trend, formula, attribution and alert policy.';

COMMENT ON TABLE spine.signal_records IS
  'First-class derived operational signals (Canon 6.1 §9). Source, severity, '
  'baseline, delta, impact, evidence and recommended Work.';

COMMENT ON TABLE spine.kpi_signal_links IS
  'Traceable KPI → Signal → Work chain. Links each KPI breach to the Signal '
  'it generated and the Work that resolves it.';
