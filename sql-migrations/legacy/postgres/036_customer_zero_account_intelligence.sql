-- ============================================================================
-- Customer Zero — Account Intelligence Domain Schema
-- ============================================================================
-- Generated: 2026-07-27
-- Source: Coda Account Intelligence doc + Spine Schema PDF (6-layer architecture)
-- Layer: Domain-specific tables on top of Base Spine (migration 035)
-- Owner: Platform backend (all canonical tables)
-- Tenant-scoped: every table carries tenant_id for multi-tenant isolation
-- AI governance: every AI-proposed write carries confidence, origin, approval_id
-- ============================================================================

-- ============================================================================
-- §1  accounts (maps to Account_Master)
--     Core account record. Every other domain table references account_id.
--     49 fields — proper types, not all TEXT.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_accounts (
  id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id                  TEXT NOT NULL UNIQUE,
  tenant_id                   TEXT NOT NULL,
  entity_spine_id             UUID REFERENCES spine_entities(entity_id),
  account_name                TEXT NOT NULL,
  account_type                TEXT NOT NULL DEFAULT 'enterprise',     -- enterprise | mid_market | smb | startup | partner
  account_status              TEXT NOT NULL DEFAULT 'active',         -- active | at_risk | churned | onboarding | paused | expansion
  arr                         NUMERIC(14,2),                          -- Annual Recurring Revenue USD
  mrr                         NUMERIC(14,2),                          -- Monthly Recurring Revenue (derived: arr / 12)
  acv                         NUMERIC(14,2),                          -- Annual Contract Value
  health_score                INTEGER,                                -- 0-100 composite
  health_tier                 TEXT,                                   -- green | yellow | amber | red
  health_score_trend_30d      NUMERIC(5,2),                           -- 30-day delta
  renewal_date                TIMESTAMPTZ,
  days_to_renewal             INTEGER,                                -- computed: renewal_date - NOW()
  renewal_risk_level          TEXT,                                   -- high | medium | low
  renewal_probability         NUMERIC(3,2),                           -- 0.00-1.00
  csm_owner_id                TEXT,                                   -- FK to spine_users.user_id
  account_executive_id        TEXT,                                   -- FK to spine_users.user_id
  solutions_architect_id      TEXT,                                   -- FK to spine_users.user_id
  executive_sponsor_customer  TEXT,
  executive_sponsor_iw        TEXT,                                   -- FK to spine_users.user_id
  industry                    TEXT,
  industry_sub_sector         TEXT,
  segment                     TEXT,                                   -- tenant-defined segmentation
  region                      TEXT,
  country                     TEXT,
  sp_rating                   TEXT,                                   -- S&P credit rating
  customer_annual_revenue     NUMERIC(14,2),
  employee_count              INTEGER,
  primary_contact_name        TEXT,
  primary_contact_email       TEXT,
  primary_contact_role        TEXT,
  csm_narrative               TEXT,                                   -- free-form CSM notes, supports markdown
  engagement_cadence_days     INTEGER DEFAULT 30,
  last_engagement_date        TIMESTAMPTZ,
  next_engagement_due         TIMESTAMPTZ,                            -- computed
  last_qbr_at                 TIMESTAMPTZ,
  next_qbr_at                 TIMESTAMPTZ,
  onboarding_completed_at     TIMESTAMPTZ,
  product_ids                 JSONB DEFAULT '[]'::jsonb,
  tags                        JSONB DEFAULT '[]'::jsonb,
  contract_start_date         TIMESTAMPTZ,
  contract_end_date           TIMESTAMPTZ,
  source_system               TEXT NOT NULL DEFAULT 'manual',         -- salesforce | hubspot | manual | import
  source_external_id          TEXT,                                   -- CRM record ID for sync dedup
  modified_by                 TEXT,
  metadata                    JSONB DEFAULT '{}'::jsonb,
  status                      TEXT NOT NULL DEFAULT 'active',
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §2  account_contacts (maps to People_Team)
--     Contacts and stakeholders per account.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_account_contacts (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  contact_id                TEXT NOT NULL UNIQUE,
  account_id                TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                 TEXT NOT NULL,
  full_name                 TEXT NOT NULL,
  email                     TEXT,
  phone                     TEXT,
  role                      TEXT,                                     -- Champion | Economic Buyer | End User | Detractor
  department                TEXT,
  persona                   TEXT,                                     -- champion | blocker | neutral | sponsor | evaluator
  is_primary                BOOLEAN NOT NULL DEFAULT false,
  region                    TEXT,
  slack_user_id             TEXT,
  active_status             BOOLEAN NOT NULL DEFAULT true,
  account_count             INTEGER,
  total_arr_managed         NUMERIC(14,2),
  avg_health_score          NUMERIC(5,2),
  at_risk_account_count     INTEGER DEFAULT 0,
  last_contacted_at         TIMESTAMPTZ,
  contact_source            TEXT NOT NULL DEFAULT 'manual',           -- salesforce | hubspot | manual | import
  source_external_id        TEXT,
  metadata                  JSONB DEFAULT '{}'::jsonb,
  status                    TEXT NOT NULL DEFAULT 'active',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §3  account_business_context (maps to Business_Context)
--     Digital maturity, cloud strategy, IT complexity. One row per account.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_business_context (
  id                                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  context_id                        TEXT NOT NULL UNIQUE,
  account_id                        TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                         TEXT NOT NULL,
  business_model                    TEXT,
  market_position                   TEXT,                             -- leader | challenger | niche | follower
  operating_environment             TEXT,                             -- cloud_native | hybrid | on_premise | multi_cloud
  key_business_challenges           TEXT,
  strategic_priorities_current_year TEXT,
  digital_maturity                  TEXT,                             -- initial | developing | defined | managed | optimizing
  it_complexity_score               INTEGER,                          -- 1-10
  legacy_system_count               INTEGER,
  cloud_strategy                    TEXT,                             -- cloud_first | cloud_friendly | cloud_cautious | on_prem_committed
  data_classification               TEXT,                             -- public | internal | confidential | restricted
  updated_by                        TEXT,
  metadata                          JSONB DEFAULT '{}'::jsonb,
  created_at                        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(account_id, tenant_id)
);

-- ============================================================================
-- §4  account_strategic_objectives (maps to Strategic_Objectives)
--     Goals with business value, owner, linked capabilities.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_strategic_objectives (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  objective_id            TEXT NOT NULL UNIQUE,
  account_id              TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id               TEXT NOT NULL,
  strategic_pillar        TEXT,                                     -- growth | efficiency | risk | innovation | experience
  objective_name          TEXT NOT NULL,
  description             TEXT,
  business_driver         TEXT,
  quantified_goal         TEXT,
  target_date             TIMESTAMPTZ,
  business_owner          TEXT,
  business_value_usd      NUMERIC(14,2),
  iw_relevance            TEXT,
  status                  TEXT NOT NULL DEFAULT 'planning',         -- planning | in_progress | on_hold | completed | cancelled
  progress_percent        INTEGER DEFAULT 0,
  health_indicator        TEXT,                                     -- on_track | at_risk | delayed | achieved
  linked_capability_ids   JSONB DEFAULT '[]'::jsonb,
  linked_stream_ids       JSONB DEFAULT '[]'::jsonb,
  linked_initiative_ids   JSONB DEFAULT '[]'::jsonb,
  notes                   TEXT,
  last_review_date        TIMESTAMPTZ,
  metadata                JSONB DEFAULT '{}'::jsonb,
  status_detail           TEXT NOT NULL DEFAULT 'active',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §5  account_capabilities (maps to MuleSoft_Capabilities)
--     Capability maturity gaps and investment needed.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_capabilities (
  id                              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  capability_id                   TEXT NOT NULL UNIQUE,
  account_id                      TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                       TEXT NOT NULL,
  capability_domain               TEXT,
  capability_name                 TEXT NOT NULL,
  description                     TEXT,
  current_maturity                TEXT,
  current_maturity_numeric        INTEGER,                          -- 1-5
  target_maturity                 TEXT,
  target_maturity_numeric         INTEGER,                          -- 1-5
  maturity_gap                    INTEGER,                          -- computed: target - current
  gap_status                      TEXT,                             -- open | in_progress | closed
  linked_strategic_objective_ids  JSONB DEFAULT '[]'::jsonb,
  supporting_value_stream_ids     JSONB DEFAULT '[]'::jsonb,
  investment_required_usd         NUMERIC(14,2),
  priority                        TEXT DEFAULT 'medium',            -- critical | high | medium | low
  implementation_status           TEXT,                             -- not_started | in_progress | completed
  business_impact_statement       TEXT,
  technical_owner_customer        TEXT,
  last_assessment_date            TIMESTAMPTZ,
  metadata                        JSONB DEFAULT '{}'::jsonb,
  status                          TEXT NOT NULL DEFAULT 'active',
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §6  account_value_streams (maps to Value_Streams)
--     Process-level ROI, cycle time, cost savings.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_value_streams (
  id                                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  stream_id                             TEXT NOT NULL UNIQUE,
  account_id                            TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                             TEXT NOT NULL,
  value_stream_name                     TEXT NOT NULL,
  business_process                      TEXT,
  process_owner                         TEXT,
  linked_strategic_objective_ids        JSONB DEFAULT '[]'::jsonb,
  enabled_capability_ids                JSONB DEFAULT '[]'::jsonb,
  integration_endpoints                 JSONB DEFAULT '[]'::jsonb,
  apis_consumed                          INTEGER,
  annual_transaction_volume             BIGINT,
  cycle_time_baseline_hours             NUMERIC(10,2),
  cycle_time_current_hours              NUMERIC(10,2),
  cycle_time_target_hours               NUMERIC(10,2),
  cycle_time_reduction_percent          NUMERIC(5,2),
  total_business_value_usd              NUMERIC(14,2),
  cost_per_transaction_before_usd       NUMERIC(10,4),
  cost_per_transaction_after_usd        NUMERIC(10,4),
  revenue_impact_usd                    NUMERIC(14,2),
  customer_satisfaction_score           NUMERIC(3,1),
  operational_risk_level                TEXT,
  metadata                              JSONB DEFAULT '{}'::jsonb,
  status                                TEXT NOT NULL DEFAULT 'active',
  created_at                            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §7  account_api_portfolio (maps to API_Portfolio)
--     API health, SLA compliance, revenue attribution.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_api_portfolio (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  api_id                    TEXT NOT NULL UNIQUE,
  account_id                TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                 TEXT NOT NULL,
  api_name                  TEXT NOT NULL,
  api_type                  TEXT,                                   -- rest | soap | graphql | event | websocket
  api_version               TEXT,
  business_capability       TEXT,
  linked_stream_ids         JSONB DEFAULT '[]'::jsonb,
  linked_objective_ids      JSONB DEFAULT '[]'::jsonb,
  environment               TEXT,                                   -- production | sandbox | staging
  monthly_transactions      BIGINT,
  avg_response_time_ms      INTEGER,
  sla_target_ms             INTEGER,
  sla_compliance_percent    NUMERIC(5,2),
  error_rate_percent        NUMERIC(5,2),
  uptime_percent            NUMERIC(5,2),
  consuming_applications    JSONB DEFAULT '[]'::jsonb,
  business_criticality      TEXT,                                   -- critical | high | medium | low
  health_status             TEXT,                                   -- healthy | degraded | critical | unknown
  documentation_quality     TEXT,
  business_value_score      NUMERIC(3,1),
  revenue_attribution_usd   NUMERIC(14,2),
  owner_team                TEXT,
  last_sync_from_source     TIMESTAMPTZ,
  metadata                  JSONB DEFAULT '{}'::jsonb,
  status                    TEXT NOT NULL DEFAULT 'active',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §8  account_health_logs (maps to Platform_Health_Metrics)
--     Append-only health score log. Current score = latest row.
--     Full log enables trend charts and Twin reasoning over trajectory.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_health_logs (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  log_id                    TEXT NOT NULL UNIQUE,
  account_id                TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                 TEXT NOT NULL,
  health_score              INTEGER NOT NULL,                       -- 0-100 composite at this point
  health_tier               TEXT NOT NULL,                          -- green | yellow | amber | red
  usage_score               INTEGER,                                -- 0-100, weighted 35%
  engagement_score          INTEGER,                                -- 0-100, weighted 25%
  support_score             INTEGER,                                -- 0-100, weighted 20%
  financial_score           INTEGER,                                -- 0-100, weighted 20%
  score_breakdown           JSONB DEFAULT '{}'::jsonb,              -- {dimension, weight, raw_value, contribution}
  metric_category           TEXT,                                   -- usage | engagement | support | financial | platform
  metric_name               TEXT,
  metric_type               TEXT,                                   -- lagging | leading | composite
  target_value              NUMERIC,
  threshold_warning         NUMERIC,
  threshold_critical        NUMERIC,
  unit                      TEXT,                                   -- %, ms, count, USD, score
  trend_is_good             BOOLEAN,
  measurement_frequency     TEXT,                                   -- real_time | daily | weekly | monthly
  linked_capability         TEXT,
  business_impact_statement TEXT,
  data_source               TEXT NOT NULL DEFAULT 'manual',        -- intelligence_package | manual_override | import
  computed_by               TEXT NOT NULL DEFAULT 'manual',        -- intelligence_package | manual_override | import
  approved_by               TEXT,                                   -- user who approved if manual override
  scored_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §9  account_initiatives (maps to Initiatives)
--     Projects with ROI, blockers, milestones.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_initiatives (
  id                            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  initiative_id                 TEXT NOT NULL UNIQUE,
  account_id                    TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                     TEXT NOT NULL,
  initiative_name               TEXT NOT NULL,
  initiative_type               TEXT NOT NULL,                       -- implementation | expansion | renewal | migration | optimization
  linked_objective_ids          JSONB DEFAULT '[]'::jsonb,
  linked_capability_ids         JSONB DEFAULT '[]'::jsonb,
  business_driver               TEXT,
  proposed_by                   TEXT,                               -- csm | customer | twin | playbook
  priority                      TEXT NOT NULL DEFAULT 'medium',     -- critical | high | medium | low
  phase                         TEXT NOT NULL DEFAULT 'discovery',  -- discovery | planning | execution | validation | closed
  status                        TEXT NOT NULL DEFAULT 'not_started',-- not_started | in_progress | on_hold | completed | cancelled
  start_date                    TIMESTAMPTZ,
  target_completion_date        TIMESTAMPTZ,
  actual_completion_date        TIMESTAMPTZ,
  days_overdue                  INTEGER,                            -- computed
  investment_amount_usd         NUMERIC(14,2),
  iw_services_usd               NUMERIC(14,2),
  expected_annual_benefit_usd   NUMERIC(14,2),
  expected_payback_months       INTEGER,
  realized_annual_benefit_usd   NUMERIC(14,2),
  three_year_roi_percent        NUMERIC(7,2),
  success_criteria              TEXT,
  owner_iw_id                   TEXT,
  owner_customer                TEXT,
  blockers                      TEXT,
  next_milestone                TEXT,
  metadata                      JSONB DEFAULT '{}'::jsonb,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §10  account_risks (maps to Technical_Debt & Risk_Register)
--      Risk score and business impact.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_risks (
  id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  risk_id                     TEXT NOT NULL UNIQUE,
  account_id                  TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                   TEXT NOT NULL,
  risk_category               TEXT NOT NULL,                       -- technical_debt | security | compliance | adoption | relationship | financial
  risk_title                  TEXT NOT NULL,
  description                 TEXT,
  affected_capability         TEXT,
  affected_apis               JSONB DEFAULT '[]'::jsonb,
  linked_objective_at_risk    TEXT,                                 -- FK to objective_id
  impact                      TEXT,
  impact_score                INTEGER NOT NULL,                    -- 1-5
  probability                 TEXT,
  probability_score           INTEGER NOT NULL,                    -- 1-5
  risk_score                  INTEGER NOT NULL,                    -- computed: impact * probability (1-25)
  risk_level                  TEXT NOT NULL,                       -- critical | high | medium | low
  mitigation_strategy         TEXT,
  mitigation_initiative_id    TEXT,                                 -- FK to initiative_id
  mitigation_owner_id         TEXT,
  target_resolution_date      TIMESTAMPTZ,
  status                      TEXT NOT NULL DEFAULT 'identified',  -- identified | active | mitigating | resolved | accepted
  date_identified             TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata                    JSONB DEFAULT '{}'::jsonb,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §11  account_stakeholder_outcomes (maps to Stakeholder_Outcomes)
--      Outcome-to-objective-to-API linkage.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_stakeholder_outcomes (
  id                            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  outcome_id                    TEXT NOT NULL UNIQUE,
  account_id                    TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                     TEXT NOT NULL,
  stakeholder_type              TEXT NOT NULL,                      -- executive | champion | end_user | economic_buyer | it_owner
  stakeholder_name              TEXT NOT NULL,
  outcome_statement             TEXT NOT NULL,
  linked_objective_id           TEXT,
  linked_stream_id              TEXT,
  success_metric_name           TEXT,
  baseline_value                NUMERIC,
  current_value                 NUMERIC,
  target_value                  NUMERIC,
  unit                          TEXT,
  target_achievement_percent    NUMERIC(5,2),                       -- computed
  measurement_method            TEXT,
  status                        TEXT NOT NULL DEFAULT 'not_started',-- not_started | in_progress | achieved | at_risk | missed
  metadata                      JSONB DEFAULT '{}'::jsonb,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §12  account_engagements (maps to Engagement_Log)
--      Meeting cadence, sentiment, relationship depth.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_engagements (
  id                            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  engagement_id                 TEXT NOT NULL UNIQUE,
  account_id                    TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                     TEXT NOT NULL,
  engagement_date               TIMESTAMPTZ NOT NULL,
  engagement_type               TEXT NOT NULL,                      -- email | call | meeting | qbr | whatsapp | support | product_event
  attendees_iw                  JSONB DEFAULT '[]'::jsonb,          -- array of user IDs
  attendees_customer            JSONB DEFAULT '[]'::jsonb,          -- array of contact IDs
  customer_seniority            TEXT,                               -- executive | director | manager | ic
  topics_discussed              TEXT,
  action_items                  JSONB DEFAULT '[]'::jsonb,          -- extracted action items, each proposes a task
  sentiment                     TEXT,                               -- positive | neutral | negative | mixed
  relationship_depth_score      INTEGER,                            -- 0-10
  next_steps                    TEXT,
  next_engagement_date          TIMESTAMPTZ,
  conversational_store_ref      TEXT,                               -- reference to source document
  r2_recording_ref              TEXT,                               -- R2 object key for recording/transcript
  metadata                      JSONB DEFAULT '{}'::jsonb,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §13  account_success_plans (maps to Success_Plan_Tracker)
--      QBR readiness, renewal risk, expansion opportunity.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_success_plans (
  id                              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  success_plan_id                 TEXT NOT NULL UNIQUE,
  account_id                      TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id                       TEXT NOT NULL,
  plan_period                     TEXT NOT NULL,                    -- Q1-2025 | H1-2025 | FY-2025
  plan_status                     TEXT NOT NULL DEFAULT 'draft',    -- draft | active | completed | archived
  executive_summary               TEXT,
  strategic_objectives_addressed  JSONB DEFAULT '[]'::jsonb,
  key_initiatives                 JSONB DEFAULT '[]'::jsonb,
  top_3_risks                     JSONB DEFAULT '[]'::jsonb,
  overall_health_score            INTEGER,
  renewal_risk_level              TEXT,
  expansion_opportunity_usd       NUMERIC(14,2),
  executive_sponsor_customer      TEXT,
  executive_sponsor_iw            TEXT,
  next_qbr_date                   TIMESTAMPTZ,
  creation_date                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata                        JSONB DEFAULT '{}'::jsonb,
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §14  account_tasks (maps to Task_Manager)
--      Action items linked to accounts, engagements, and initiatives.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_tasks (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  task_id               TEXT NOT NULL UNIQUE,
  account_id            TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id             TEXT NOT NULL,
  assigned_to           TEXT,                                     -- FK to spine_users.user_id
  title                 TEXT NOT NULL,
  description           TEXT,
  task_type             TEXT NOT NULL DEFAULT 'manual',           -- follow_up | qbr_prep | risk_mitigation | expansion | onboarding | renewal | manual
  status                TEXT NOT NULL DEFAULT 'open',             -- open | in_progress | blocked | done | cancelled
  priority              TEXT NOT NULL DEFAULT 'medium',           -- critical | high | medium | low
  due_at                TIMESTAMPTZ,
  completed_at          TIMESTAMPTZ,
  source                TEXT NOT NULL DEFAULT 'manual',           -- twin_proposal | playbook | manual | automation
  playbook_id           TEXT,                                     -- FK to account_playbooks
  linked_risk_id        TEXT,                                     -- FK to account_risks
  linked_initiative_id  TEXT,                                     -- FK to account_initiatives
  approval_id           TEXT,                                     -- governance approval if HITL required
  external_task_id      TEXT,                                     -- ID in source system for write-back
  metadata              JSONB DEFAULT '{}'::jsonb,
  status_detail         TEXT NOT NULL DEFAULT 'active',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §15  account_signals (maps to Generated_Insights)
--      Live signal feed for Twin Panel. Append-only.
--      Risk = ember, Opportunity = gold, Action = forest green.
--      Confidence always shown — rented cognition never masquerades as certain truth.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_signals (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  signal_id               TEXT NOT NULL UNIQUE,
  account_id              TEXT NOT NULL REFERENCES customer_zero_accounts(account_id) ON DELETE CASCADE,
  tenant_id               TEXT NOT NULL,
  csm_id                  TEXT,                                     -- FK to spine_users.user_id
  signal_type             TEXT NOT NULL,                            -- risk | opportunity | action | anomaly | milestone
  signal_category         TEXT NOT NULL,                            -- usage_drop | champion_left | nps_low | expansion_ready | renewal_risk | support_spike | qbr_overdue
  title                   TEXT NOT NULL,
  body                    TEXT,
  recommended_action      TEXT,
  severity                TEXT NOT NULL DEFAULT 'medium',          -- critical | high | medium | low | info
  confidence              NUMERIC(3,2),                            -- 0.00-1.00 — ALWAYS shown in Twin Panel
  source_platform         TEXT NOT NULL DEFAULT 'intelligence_package', -- intelligence_package | twin | manual | automation
  origin                  TEXT NOT NULL,                            -- provenance label: model name, connector, or user. Never overwritten
  linked_metric_id        TEXT,
  linked_risk_id          TEXT,
  linked_initiative_id    TEXT,
  linked_objective_id     TEXT,
  is_actioned             BOOLEAN NOT NULL DEFAULT false,
  actioned_at             TIMESTAMPTZ,
  expires_at              TIMESTAMPTZ,                             -- optional TTL
  approval_id             TEXT,                                     -- governance record if HITL required
  metadata                JSONB DEFAULT '{}'::jsonb,
  date_generated          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §16  account_playbooks (NEW — not in existing Coda tables)
--      Tenant-defined playbooks that auto-trigger on signals.
--      Twin must get HITL approval before instantiating tasks if requires_approval = true.
-- ============================================================================

CREATE TABLE IF NOT EXISTS customer_zero_playbooks (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  playbook_id           TEXT NOT NULL UNIQUE,
  tenant_id             TEXT NOT NULL,
  name                  TEXT NOT NULL,                             -- At-Risk Recovery | Expansion Trigger | Onboarding 30-60-90
  trigger_type          TEXT NOT NULL,                             -- health_drop | renewal_approaching | usage_decline | expansion_signal | manual
  trigger_condition     JSONB NOT NULL DEFAULT '{}'::jsonb,        -- {field, operator, value, threshold}
  steps                 JSONB NOT NULL DEFAULT '[]'::jsonb,        -- [{step_number, action_type, title, assignee_role, due_offset_days}]
  is_active             BOOLEAN NOT NULL DEFAULT false,
  requires_approval     BOOLEAN NOT NULL DEFAULT true,
  created_by            TEXT NOT NULL,
  metadata              JSONB DEFAULT '{}'::jsonb,
  status                TEXT NOT NULL DEFAULT 'active',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- Indexes — tenant-scoped queries (most common access pattern)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_cz_accounts_tenant ON customer_zero_accounts(tenant_id);
CREATE INDEX IF NOT EXISTS idx_cz_accounts_status ON customer_zero_accounts(account_status);
CREATE INDEX IF NOT EXISTS idx_cz_accounts_health ON customer_zero_accounts(health_tier);
CREATE INDEX IF NOT EXISTS idx_cz_accounts_renewal ON customer_zero_accounts(renewal_date) WHERE renewal_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cz_accounts_csm ON customer_zero_accounts(csm_owner_id);

CREATE INDEX IF NOT EXISTS idx_cz_contacts_account ON customer_zero_account_contacts(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_contacts_tenant ON customer_zero_account_contacts(tenant_id);

CREATE INDEX IF NOT EXISTS idx_cz_objectives_account ON customer_zero_strategic_objectives(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_capabilities_account ON customer_zero_capabilities(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_value_streams_account ON customer_zero_value_streams(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_api_portfolio_account ON customer_zero_api_portfolio(account_id);

CREATE INDEX IF NOT EXISTS idx_cz_health_logs_account ON customer_zero_health_logs(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_health_logs_scored ON customer_zero_health_logs(scored_at);

CREATE INDEX IF NOT EXISTS idx_cz_initiatives_account ON customer_zero_initiatives(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_initiatives_status ON customer_zero_initiatives(status);
CREATE INDEX IF NOT EXISTS idx_cz_risks_account ON customer_zero_risks(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_risks_level ON customer_zero_risks(risk_level);
CREATE INDEX IF NOT EXISTS idx_cz_stakeholder_account ON customer_zero_stakeholder_outcomes(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_engagements_account ON customer_zero_engagements(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_engagements_date ON customer_zero_engagements(engagement_date);

CREATE INDEX IF NOT EXISTS idx_cz_success_plans_account ON customer_zero_success_plans(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_tasks_account ON customer_zero_tasks(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_tasks_assigned ON customer_zero_tasks(assigned_to);
CREATE INDEX IF NOT EXISTS idx_cz_tasks_status ON customer_zero_tasks(status);
CREATE INDEX IF NOT EXISTS idx_cz_tasks_due ON customer_zero_tasks(due_at) WHERE due_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cz_signals_account ON customer_zero_signals(account_id);
CREATE INDEX IF NOT EXISTS idx_cz_signals_type ON customer_zero_signals(signal_type);
CREATE INDEX IF NOT EXISTS idx_cz_signals_severity ON customer_zero_signals(severity);
CREATE INDEX IF NOT EXISTS idx_cz_signals_actioned ON customer_zero_signals(is_actioned);
CREATE INDEX IF NOT EXISTS idx_cz_signals_generated ON customer_zero_signals(date_generated);

CREATE INDEX IF NOT EXISTS idx_cz_playbooks_tenant ON customer_zero_playbooks(tenant_id);
CREATE INDEX IF NOT EXISTS idx_cz_playbooks_active ON customer_zero_playbooks(is_active) WHERE is_active = true;

-- ============================================================================
-- Seed: Customer Zero (SpineWorkspace as its own first customer)
-- ============================================================================

INSERT INTO customer_zero_accounts (account_id, tenant_id, account_name, account_type, account_status, source_system, industry, region, country)
VALUES ('iw-customer-zero', 'iw-tenant-001', 'SpineWorkspace (Customer Zero)', 'enterprise', 'active', 'manual', 'Technology', 'Global', 'India')
ON CONFLICT (account_id) DO NOTHING;

-- ============================================================================
-- Views for workbench zones (operational projections)
-- ============================================================================

-- Zone 3: CSM Command Center — account rows with health + top signals
CREATE OR REPLACE VIEW v_cz_csm_command_center AS
SELECT
  a.account_id,
  a.account_name,
  a.account_status,
  a.health_score,
  a.health_tier,
  a.arr,
  a.acv,
  a.renewal_date,
  a.days_to_renewal,
  a.renewal_risk_level,
  a.csm_owner_id,
  a.last_engagement_date,
  a.next_engagement_due,
  a.industry,
  a.region,
  (SELECT COUNT(*) FROM customer_zero_tasks t WHERE t.account_id = a.account_id AND t.status IN ('open', 'in_progress')) AS open_tasks,
  (SELECT COUNT(*) FROM customer_zero_signals s WHERE s.account_id = a.account_id AND s.is_actioned = false) AS pending_signals
FROM customer_zero_accounts a
WHERE a.status = 'active';

-- Zone 5: Signal feed for Twin Panel
CREATE OR REPLACE VIEW v_cz_twin_signals AS
SELECT
  s.signal_id,
  s.account_id,
  a.account_name,
  s.signal_type,
  s.signal_category,
  s.title,
  s.body,
  s.recommended_action,
  s.severity,
  s.confidence,
  s.source_platform,
  s.origin,
  s.is_actioned,
  s.date_generated
FROM customer_zero_signals s
JOIN customer_zero_accounts a ON s.account_id = a.account_id
WHERE s.is_actioned = false
ORDER BY
  CASE s.severity
    WHEN 'critical' THEN 1
    WHEN 'high' THEN 2
    WHEN 'medium' THEN 3
    WHEN 'low' THEN 4
    WHEN 'info' THEN 5
  END,
  s.date_generated DESC;

-- Zone 2: Pulse Bar metrics
CREATE OR REPLACE VIEW v_cz_pulse_bar AS
SELECT
  a.csm_owner_id,
  AVG(a.health_score) AS portfolio_avg_health,
  SUM(a.arr) AS total_arr,
  COUNT(*) FILTER (WHERE a.health_tier IN ('red', 'amber')) AS at_risk_count,
  COUNT(*) FILTER (WHERE a.renewal_date BETWEEN NOW() AND NOW() + INTERVAL '30 days') AS renewals_this_month,
  (SELECT COUNT(*) FROM customer_zero_tasks t WHERE t.assigned_to = a.csm_owner_id AND t.status IN ('open', 'in_progress')) AS open_tasks
FROM customer_zero_accounts a
WHERE a.status = 'active'
GROUP BY a.csm_owner_id;
