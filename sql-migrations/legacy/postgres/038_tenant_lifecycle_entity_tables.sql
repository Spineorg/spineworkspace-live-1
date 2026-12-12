-- ============================================================================
-- SpineWorkspace Tenant Lifecycle Entity Tables
-- ============================================================================
-- Date: 2026-07-28
-- Purpose:
--   Extend the typed Spine model with tenant-level business entity families
--   required by the current Workbench view inventory.
--
-- Rules:
--   - Shared public schema; tenant isolation remains row-scoped via tenant_id.
--   - No department-based physical schema partitioning.
--   - Department / industry / role stay projection inputs, not storage roots.
--   - connector_binding_id and spine_connection_id preserve connector/network
--     lineage for externally sourced rows.
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_accounts (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  lifecycle_stage              TEXT,
  name                         TEXT NOT NULL,
  account_type                 TEXT,
  domain                       TEXT,
  industry                     TEXT,
  region                       TEXT,
  segment                      TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  arr                          NUMERIC(18,2),
  mrr                          NUMERIC(18,2),
  health_score                 NUMERIC(8,4),
  renewal_date                 TIMESTAMPTZ,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_leads (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  lead_id                      TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'new',
  lifecycle_stage              TEXT,
  name                         TEXT NOT NULL,
  email                        TEXT,
  company_name                 TEXT,
  source                       TEXT,
  stage                        TEXT,
  score                        NUMERIC(8,4),
  estimated_value              NUMERIC(18,2),
  currency                     TEXT,
  assigned_user_id             TEXT,
  assigned_person_id           TEXT,
  last_activity_at             TIMESTAMPTZ,
  converted_account_id         TEXT,
  converted_opportunity_id     TEXT,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_opportunities (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  opportunity_id               TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'open',
  lifecycle_stage              TEXT,
  name                         TEXT NOT NULL,
  account_id                   TEXT,
  primary_contact_person_id    TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  stage                        TEXT,
  probability                  NUMERIC(5,2),
  amount                       NUMERIC(18,2),
  currency                     TEXT,
  target_close_date            TIMESTAMPTZ,
  closed_at                    TIMESTAMPTZ,
  loss_reason                  TEXT,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_campaigns (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  campaign_id                  TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'draft',
  lifecycle_stage              TEXT,
  name                         TEXT NOT NULL,
  channel                      TEXT,
  objective                    TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  budget_amount                NUMERIC(18,2),
  spent_amount                 NUMERIC(18,2),
  revenue_amount               NUMERIC(18,2),
  roi                          NUMERIC(10,4),
  start_date                   TIMESTAMPTZ,
  end_date                     TIMESTAMPTZ,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_workflows (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  workflow_id                  TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'draft',
  lifecycle_stage              TEXT,
  name                         TEXT NOT NULL,
  workflow_type                TEXT,
  trigger_name                 TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  success_rate                 NUMERIC(8,4),
  error_count                  INTEGER,
  last_run_at                  TIMESTAMPTZ,
  next_run_at                  TIMESTAMPTZ,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_tickets (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  ticket_id                    TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'open',
  lifecycle_stage              TEXT,
  title                        TEXT NOT NULL,
  description                  TEXT,
  account_id                   TEXT,
  requester_person_id          TEXT,
  assignee_user_id             TEXT,
  assignee_person_id           TEXT,
  severity                     TEXT,
  priority                     TEXT,
  sla_due_at                   TIMESTAMPTZ,
  opened_at                    TIMESTAMPTZ,
  resolved_at                  TIMESTAMPTZ,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_incidents (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  incident_id                  TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'open',
  lifecycle_stage              TEXT,
  title                        TEXT NOT NULL,
  incident_type                TEXT,
  severity                     TEXT,
  affected_asset_id            TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  started_at                   TIMESTAMPTZ,
  detected_at                  TIMESTAMPTZ,
  resolved_at                  TIMESTAMPTZ,
  root_cause_summary           TEXT,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_subscriptions (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  subscription_id              TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  lifecycle_stage              TEXT,
  account_id                   TEXT,
  product_id                   TEXT,
  plan_name                    TEXT,
  billing_period               TEXT,
  quantity                     INTEGER,
  mrr                          NUMERIC(18,2),
  arr                          NUMERIC(18,2),
  currency                     TEXT,
  start_date                   TIMESTAMPTZ,
  renewal_date                 TIMESTAMPTZ,
  cancelled_at                 TIMESTAMPTZ,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_invoices (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  invoice_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'draft',
  lifecycle_stage              TEXT,
  account_id                   TEXT,
  subscription_id              TEXT,
  invoice_number               TEXT,
  currency                     TEXT,
  subtotal_amount              NUMERIC(18,2),
  tax_amount                   NUMERIC(18,2),
  total_amount                 NUMERIC(18,2),
  due_date                     TIMESTAMPTZ,
  paid_at                      TIMESTAMPTZ,
  recognized_revenue           NUMERIC(18,2),
  deferred_revenue             NUMERIC(18,2),
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_renewals (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  renewal_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'planned',
  lifecycle_stage              TEXT,
  account_id                   TEXT,
  subscription_id              TEXT,
  csm_user_id                  TEXT,
  csm_person_id                TEXT,
  stage                        TEXT,
  risk_level                   TEXT,
  renewal_date                 TIMESTAMPTZ,
  days_to_renewal              INTEGER,
  current_arr                  NUMERIC(18,2),
  forecast_arr                 NUMERIC(18,2),
  expansion_candidate          BOOLEAN DEFAULT false,
  contraction_risk             BOOLEAN DEFAULT false,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_vendors (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  vendor_id                    TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  lifecycle_stage              TEXT,
  name                         TEXT NOT NULL,
  category                     TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  contract_id                  TEXT,
  renewal_date                 TIMESTAMPTZ,
  spend_amount                 NUMERIC(18,2),
  currency                     TEXT,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_contracts (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  contract_id                  TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'draft',
  lifecycle_stage              TEXT,
  account_id                   TEXT,
  vendor_id                    TEXT,
  contract_type                TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  contract_value               NUMERIC(18,2),
  currency                     TEXT,
  start_date                   TIMESTAMPTZ,
  end_date                     TIMESTAMPTZ,
  renewal_date                 TIMESTAMPTZ,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_orders (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id                     TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'draft',
  lifecycle_stage              TEXT,
  vendor_id                    TEXT,
  account_id                   TEXT,
  order_type                   TEXT,
  order_number                 TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  total_amount                 NUMERIC(18,2),
  currency                     TEXT,
  ordered_at                   TIMESTAMPTZ,
  expected_at                  TIMESTAMPTZ,
  fulfilled_at                 TIMESTAMPTZ,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_products (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  product_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  lifecycle_stage              TEXT,
  name                         TEXT NOT NULL,
  product_type                 TEXT,
  tier_name                    TEXT,
  category                     TEXT,
  pricing_model                TEXT,
  price_min                    NUMERIC(18,2),
  price_max                    NUMERIC(18,2),
  currency                     TEXT,
  is_featured                  BOOLEAN DEFAULT false,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_features (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  feature_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'backlog',
  lifecycle_stage              TEXT,
  product_id                   TEXT,
  sprint_id                    TEXT,
  release_id                   TEXT,
  title                        TEXT NOT NULL,
  description                  TEXT,
  feature_type                 TEXT,
  priority                     TEXT,
  roadmap_phase                TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  planned_start_date           TIMESTAMPTZ,
  planned_end_date             TIMESTAMPTZ,
  shipped_at                   TIMESTAMPTZ,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_releases (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  release_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'planned',
  lifecycle_stage              TEXT,
  product_id                   TEXT,
  name                         TEXT NOT NULL,
  release_type                 TEXT,
  environment                  TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  release_date                 TIMESTAMPTZ,
  change_summary               TEXT,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_sprints (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  sprint_id                    TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'planned',
  lifecycle_stage              TEXT,
  product_id                   TEXT,
  name                         TEXT NOT NULL,
  goal                         TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  start_date                   TIMESTAMPTZ,
  end_date                     TIMESTAMPTZ,
  capacity_points              INTEGER,
  completed_points             INTEGER,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_budgets (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id                    TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'active',
  lifecycle_stage              TEXT,
  name                         TEXT NOT NULL,
  budget_type                  TEXT,
  owner_user_id                TEXT,
  owner_person_id              TEXT,
  period_start                 TIMESTAMPTZ,
  period_end                   TIMESTAMPTZ,
  currency                     TEXT,
  budgeted_amount              NUMERIC(18,2),
  committed_amount             NUMERIC(18,2),
  actual_amount                NUMERIC(18,2),
  variance_amount              NUMERIC(18,2),
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

CREATE TABLE IF NOT EXISTS spine_expenses (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  expense_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  workspace_id                 TEXT,
  canonical_id                 TEXT NOT NULL,
  version                      BIGINT NOT NULL DEFAULT 1,
  status                       TEXT NOT NULL DEFAULT 'submitted',
  lifecycle_stage              TEXT,
  vendor_id                    TEXT,
  account_id                   TEXT,
  category                     TEXT,
  description                  TEXT,
  submitted_by_user_id         TEXT,
  approved_by_user_id          TEXT,
  currency                     TEXT,
  amount                       NUMERIC(18,2),
  incurred_at                  TIMESTAMPTZ,
  reimbursement_status         TEXT,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_class                 TEXT,
  confidence                   NUMERIC(5,4) DEFAULT 1.0,
  provenance_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, canonical_id, version)
);

-- ============================================================================
-- Shape reconciliation for environments where some lifecycle tables already
-- exist as generic JSONB entity buckets.
-- ============================================================================

ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS campaign_id TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS canonical_id TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS version BIGINT DEFAULT 1;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'draft';
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS lifecycle_stage TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS channel TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS objective TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS owner_person_id TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS budget_amount NUMERIC(18,2);
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS spent_amount NUMERIC(18,2);
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS revenue_amount NUMERIC(18,2);
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS roi NUMERIC(10,4);
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS start_date TIMESTAMPTZ;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS end_date TIMESTAMPTZ;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS source_class TEXT;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE spine_campaigns ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS contract_id TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS canonical_id TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS version BIGINT DEFAULT 1;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'draft';
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS lifecycle_stage TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS account_id TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS vendor_id TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS contract_type TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS owner_person_id TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS contract_value NUMERIC(18,2);
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS start_date TIMESTAMPTZ;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS end_date TIMESTAMPTZ;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS renewal_date TIMESTAMPTZ;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS source_class TEXT;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE spine_contracts ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS expense_id TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS canonical_id TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS version BIGINT DEFAULT 1;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'submitted';
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS lifecycle_stage TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS vendor_id TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS account_id TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS submitted_by_user_id TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS approved_by_user_id TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS amount NUMERIC(18,2);
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS incurred_at TIMESTAMPTZ;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS reimbursement_status TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS source_class TEXT;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE spine_expenses ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS incident_id TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS canonical_id TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS version BIGINT DEFAULT 1;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'open';
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS lifecycle_stage TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS incident_type TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS severity TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS affected_asset_id TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS owner_person_id TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS detected_at TIMESTAMPTZ;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS root_cause_summary TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS source_class TEXT;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE spine_incidents ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS invoice_id TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS canonical_id TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS version BIGINT DEFAULT 1;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'draft';
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS lifecycle_stage TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS account_id TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS subscription_id TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS invoice_number TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS subtotal_amount NUMERIC(18,2);
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(18,2);
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS total_amount NUMERIC(18,2);
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS due_date TIMESTAMPTZ;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS recognized_revenue NUMERIC(18,2);
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS deferred_revenue NUMERIC(18,2);
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS source_class TEXT;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE spine_invoices ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS opportunity_id TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS canonical_id TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS version BIGINT DEFAULT 1;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'open';
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS lifecycle_stage TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS account_id TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS primary_contact_person_id TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS owner_person_id TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS stage TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS probability NUMERIC(5,2);
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS amount NUMERIC(18,2);
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS target_close_date TIMESTAMPTZ;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS loss_reason TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS source_class TEXT;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE spine_opportunities ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS renewal_id TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS canonical_id TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS version BIGINT DEFAULT 1;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'planned';
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS lifecycle_stage TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS account_id TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS subscription_id TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS csm_user_id TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS csm_person_id TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS stage TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS risk_level TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS renewal_date TIMESTAMPTZ;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS days_to_renewal INTEGER;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS current_arr NUMERIC(18,2);
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS forecast_arr NUMERIC(18,2);
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS expansion_candidate BOOLEAN DEFAULT false;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS contraction_risk BOOLEAN DEFAULT false;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS source_class TEXT;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE spine_renewals ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS vendor_id TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS canonical_id TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS version BIGINT DEFAULT 1;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active';
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS lifecycle_stage TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS owner_person_id TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS contract_id TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS renewal_date TIMESTAMPTZ;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS spend_amount NUMERIC(18,2);
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS currency TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS connector_binding_id TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS spine_connection_id TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS source_class TEXT;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS confidence NUMERIC(5,4) DEFAULT 1.0;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS provenance_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE spine_vendors ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_spine_accounts_tenant_canonical ON spine_accounts(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_accounts_tenant_status ON spine_accounts(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_accounts_tenant_renewal ON spine_accounts(tenant_id, renewal_date);

CREATE INDEX IF NOT EXISTS idx_spine_leads_tenant_canonical ON spine_leads(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_leads_tenant_status ON spine_leads(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_leads_tenant_stage ON spine_leads(tenant_id, stage);

CREATE INDEX IF NOT EXISTS idx_spine_opportunities_tenant_canonical ON spine_opportunities(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_opportunities_tenant_status ON spine_opportunities(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_opportunities_tenant_stage ON spine_opportunities(tenant_id, stage);
CREATE INDEX IF NOT EXISTS idx_spine_opportunities_tenant_close_date ON spine_opportunities(tenant_id, target_close_date);

CREATE INDEX IF NOT EXISTS idx_spine_campaigns_tenant_canonical ON spine_campaigns(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_campaigns_tenant_status ON spine_campaigns(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_workflows_tenant_canonical ON spine_workflows(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_workflows_tenant_status ON spine_workflows(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_tickets_tenant_canonical ON spine_tickets(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_tickets_tenant_status ON spine_tickets(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_tickets_tenant_sla_due ON spine_tickets(tenant_id, sla_due_at);

CREATE INDEX IF NOT EXISTS idx_spine_incidents_tenant_canonical ON spine_incidents(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_incidents_tenant_status ON spine_incidents(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_incidents_tenant_detected ON spine_incidents(tenant_id, detected_at);

CREATE INDEX IF NOT EXISTS idx_spine_subscriptions_tenant_canonical ON spine_subscriptions(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_subscriptions_tenant_status ON spine_subscriptions(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_subscriptions_tenant_renewal ON spine_subscriptions(tenant_id, renewal_date);

CREATE INDEX IF NOT EXISTS idx_spine_invoices_tenant_canonical ON spine_invoices(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_invoices_tenant_status ON spine_invoices(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_invoices_tenant_due_date ON spine_invoices(tenant_id, due_date);

CREATE INDEX IF NOT EXISTS idx_spine_renewals_tenant_canonical ON spine_renewals(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_renewals_tenant_status ON spine_renewals(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_renewals_tenant_renewal_date ON spine_renewals(tenant_id, renewal_date);

CREATE INDEX IF NOT EXISTS idx_spine_vendors_tenant_canonical ON spine_vendors(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_vendors_tenant_status ON spine_vendors(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_contracts_tenant_canonical ON spine_contracts(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_contracts_tenant_status ON spine_contracts(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_contracts_tenant_renewal ON spine_contracts(tenant_id, renewal_date);

CREATE INDEX IF NOT EXISTS idx_spine_orders_tenant_canonical ON spine_orders(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_orders_tenant_status ON spine_orders(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_products_tenant_canonical ON spine_products(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_products_tenant_status ON spine_products(tenant_id, status);

CREATE INDEX IF NOT EXISTS idx_spine_features_tenant_canonical ON spine_features(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_features_tenant_status ON spine_features(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_features_tenant_release ON spine_features(tenant_id, release_id);

CREATE INDEX IF NOT EXISTS idx_spine_releases_tenant_canonical ON spine_releases(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_releases_tenant_status ON spine_releases(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_releases_tenant_date ON spine_releases(tenant_id, release_date);

CREATE INDEX IF NOT EXISTS idx_spine_sprints_tenant_canonical ON spine_sprints(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_sprints_tenant_status ON spine_sprints(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_sprints_tenant_dates ON spine_sprints(tenant_id, start_date, end_date);

CREATE INDEX IF NOT EXISTS idx_spine_budgets_tenant_canonical ON spine_budgets(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_budgets_tenant_status ON spine_budgets(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_budgets_tenant_period ON spine_budgets(tenant_id, period_start, period_end);

CREATE INDEX IF NOT EXISTS idx_spine_expenses_tenant_canonical ON spine_expenses(tenant_id, canonical_id);
CREATE INDEX IF NOT EXISTS idx_spine_expenses_tenant_status ON spine_expenses(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_expenses_tenant_incurred ON spine_expenses(tenant_id, incurred_at);
