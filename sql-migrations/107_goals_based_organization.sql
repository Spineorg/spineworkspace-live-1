-- =============================================================================
-- 107_goals_based_organization.sql
-- Goals-Based Architecture v2 — organization profiles, goals, measurements (ADR-2026-10-24-01)
-- =============================================================================

SET search_path TO spine, platform, public;

CREATE TABLE IF NOT EXISTS spine.organization_operating_profiles (
  profile_id          TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  version             INTEGER NOT NULL DEFAULT 1,
  primary_category    TEXT NOT NULL CHECK (primary_category IN ('product', 'services')),
  active_categories   JSONB NOT NULL DEFAULT '[]',
  industry            TEXT,
  offering_label      TEXT,
  commercial_model    TEXT,
  delivery_model      TEXT,
  template_version    TEXT,
  effective_from      TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_to        TIMESTAMPTZ,
  owner_id            TEXT NOT NULL,
  approved_by         TEXT,
  approved_at         TIMESTAMPTZ,
  change_reason       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, version)
);

CREATE INDEX IF NOT EXISTS org_operating_profiles_tenant_idx
  ON spine.organization_operating_profiles (tenant_id, effective_from DESC);

CREATE TABLE IF NOT EXISTS spine.organization_objectives (
  objective_id        TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  profile_version     INTEGER NOT NULL,
  title               TEXT NOT NULL,
  description         TEXT,
  owner_id            TEXT NOT NULL,
  scope               TEXT NOT NULL DEFAULT 'organization',
  scope_ref           TEXT,
  time_horizon        TEXT,
  parent_objective_id TEXT,
  lifecycle_state     TEXT NOT NULL DEFAULT 'draft',
  version             INTEGER NOT NULL DEFAULT 1,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS org_objectives_tenant_idx ON spine.organization_objectives (tenant_id);

CREATE TABLE IF NOT EXISTS spine.organization_goals (
  goal_id             TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  objective_id        TEXT NOT NULL REFERENCES spine.organization_objectives(objective_id) ON DELETE CASCADE,
  profile_version     INTEGER NOT NULL,
  title               TEXT NOT NULL,
  description         TEXT,
  owner_id            TEXT NOT NULL,
  account_id          TEXT,
  entity_refs         JSONB DEFAULT '{}',
  period_start        TIMESTAMPTZ,
  period_end          TIMESTAMPTZ,
  success_criteria    TEXT,
  lifecycle_state     TEXT NOT NULL DEFAULT 'draft',
  version             INTEGER NOT NULL DEFAULT 1,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS org_goals_tenant_account_idx
  ON spine.organization_goals (tenant_id, account_id);

CREATE TABLE IF NOT EXISTS spine.metric_definitions (
  metric_id           TEXT NOT NULL,
  definition_version  INTEGER NOT NULL DEFAULT 1,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  metric_key          TEXT NOT NULL,
  name                TEXT NOT NULL,
  applicable_operating_profiles JSONB NOT NULL DEFAULT '[]',
  entity_type         TEXT,
  formula_or_aggregation TEXT NOT NULL,
  output_unit         TEXT NOT NULL,
  direction           TEXT NOT NULL,
  owner_id            TEXT,
  effective_from      TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_to        TIMESTAMPTZ,
  metadata            JSONB DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (metric_id, definition_version)
);

CREATE TABLE IF NOT EXISTS spine.metric_source_bindings (
  binding_id          TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  metric_id           TEXT NOT NULL,
  definition_version  INTEGER NOT NULL,
  binding_version     INTEGER NOT NULL DEFAULT 1,
  canonical_field_paths JSONB NOT NULL DEFAULT '[]',
  source_system       TEXT,
  source_authority_rule TEXT,
  filters             JSONB DEFAULT '{}',
  refresh_expectation TEXT,
  lifecycle_state     TEXT NOT NULL DEFAULT 'proposed',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine.goal_metric_targets (
  target_id           TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  goal_id             TEXT NOT NULL REFERENCES spine.organization_goals(goal_id) ON DELETE CASCADE,
  goal_version        INTEGER NOT NULL,
  metric_id           TEXT NOT NULL,
  definition_version  INTEGER NOT NULL,
  baseline_value      DOUBLE PRECISION,
  target_value        DOUBLE PRECISION,
  range_min           DOUBLE PRECISION,
  range_max           DOUBLE PRECISION,
  direction           TEXT NOT NULL,
  evaluation_window   TEXT,
  due_date            TIMESTAMPTZ,
  required            BOOLEAN NOT NULL DEFAULT true,
  contribution_weight DOUBLE PRECISION,
  owner_id            TEXT NOT NULL,
  approver_id         TEXT,
  effective_version   INTEGER NOT NULL DEFAULT 1,
  change_reason       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine.metric_observations (
  observation_id      TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  metric_id           TEXT NOT NULL,
  definition_version  INTEGER NOT NULL,
  binding_version     INTEGER NOT NULL,
  goal_id             TEXT,
  account_id          TEXT,
  scope_refs          JSONB DEFAULT '{}',
  period_start        TIMESTAMPTZ,
  period_end          TIMESTAMPTZ,
  value               DOUBLE PRECISION,
  numerator           DOUBLE PRECISION,
  denominator         DOUBLE PRECISION,
  unit                TEXT NOT NULL,
  quality_status      TEXT NOT NULL DEFAULT 'unavailable',
  kpi_record_id       TEXT,
  source_versions     JSONB DEFAULT '{}',
  evidence_refs       JSONB DEFAULT '[]',
  calculated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  supersedes_observation_id TEXT,
  trace_id            TEXT
);

CREATE INDEX IF NOT EXISTS metric_observations_goal_idx
  ON spine.metric_observations (tenant_id, goal_id, calculated_at DESC);

CREATE TABLE IF NOT EXISTS spine.goal_evaluations (
  evaluation_id       TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  goal_id             TEXT NOT NULL,
  goal_version        INTEGER NOT NULL,
  target_id           TEXT NOT NULL,
  target_version      INTEGER NOT NULL,
  observation_id      TEXT,
  result              TEXT NOT NULL,
  progress            DOUBLE PRECISION,
  explanation         TEXT,
  missing_requirements JSONB DEFAULT '[]',
  evaluated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  evaluation_rule_version TEXT NOT NULL DEFAULT 'goal-progress.v1',
  supersedes_evaluation_id TEXT,
  trace_id            TEXT
);

CREATE TABLE IF NOT EXISTS spine.goal_contribution_links (
  link_id             TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  from_goal_id        TEXT NOT NULL,
  to_ref_type         TEXT NOT NULL,
  to_ref_id           TEXT NOT NULL,
  link_type           TEXT NOT NULL,
  owner_id            TEXT,
  rollup_rule         TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine.outcome_evidence (
  evidence_id         TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  category            TEXT NOT NULL,
  scope_ref           TEXT,
  work_id             TEXT,
  goal_id             TEXT,
  source_system       TEXT,
  source_record_id    TEXT,
  provenance          JSONB DEFAULT '{}',
  recorded_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine.goal_remeasurement_outbox (
  event_id            TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  goal_id             TEXT,
  metric_id           TEXT,
  account_id          TEXT,
  window_start        TIMESTAMPTZ,
  window_end          TIMESTAMPTZ,
  reason              TEXT NOT NULL,
  payload             JSONB DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at        TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS goal_remeasurement_outbox_pending_idx
  ON spine.goal_remeasurement_outbox (tenant_id, created_at)
  WHERE processed_at IS NULL;
