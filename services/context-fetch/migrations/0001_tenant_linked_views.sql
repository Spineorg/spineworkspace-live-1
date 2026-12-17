-- SpineWorkspace Tenant Linked Views — Cloudflare D1 / SQLite schema
-- Version: 2.0
-- JSONB contracts from the PostgreSQL reference are stored as JSON TEXT.
-- Every application query MUST bind tenant_id explicitly; D1 has no PostgreSQL RLS.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  tenant_slug TEXT NOT NULL UNIQUE,
  legal_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  region TEXT NOT NULL,
  data_residency TEXT NOT NULL,
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspaces (
  workspace_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  workspace_key TEXT NOT NULL,
  name TEXT NOT NULL,
  workspace_type TEXT NOT NULL DEFAULT 'primary',
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, workspace_key)
);

CREATE TABLE IF NOT EXISTS entity_spine (
  entity_spine_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  canonical_type TEXT NOT NULL,
  canonical_key TEXT NOT NULL,
  display_label TEXT NOT NULL,
  lifecycle_state TEXT,
  owner_user_id TEXT,
  primary_workspace_id TEXT REFERENCES workspaces(workspace_id) ON DELETE SET NULL,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes_json)),
  classifications_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(classifications_json)),
  source_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(source_summary_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE (tenant_id, canonical_type, canonical_key)
);

CREATE INDEX IF NOT EXISTS idx_entity_spine_tenant_type
  ON entity_spine (tenant_id, canonical_type, updated_at DESC);

CREATE TABLE IF NOT EXISTS external_identities (
  external_identity_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  object_type TEXT NOT NULL,
  external_id TEXT NOT NULL,
  projection_id TEXT,
  source_priority INTEGER NOT NULL DEFAULT 100,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  observed_at TEXT NOT NULL,
  UNIQUE (tenant_id, provider, object_type, external_id)
);

CREATE TABLE IF NOT EXISTS spine_relationships (
  relationship_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  source_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  relationship_type TEXT NOT NULL,
  target_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  directionality TEXT NOT NULL DEFAULT 'directed',
  strength REAL,
  relationship_data_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(relationship_data_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, source_spine_id, relationship_type, target_spine_id, valid_from)
);

CREATE INDEX IF NOT EXISTS idx_spine_rel_source
  ON spine_relationships (tenant_id, source_spine_id, relationship_type, valid_to);
CREATE INDEX IF NOT EXISTS idx_spine_rel_target
  ON spine_relationships (tenant_id, target_spine_id, relationship_type, valid_to);

-- Shared canonical business objects.
CREATE TABLE IF NOT EXISTS accounts (
  account_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  account_name TEXT NOT NULL,
  account_type TEXT,
  account_status TEXT NOT NULL DEFAULT 'active',
  owner_user_id TEXT,
  segment TEXT,
  industry TEXT,
  region TEXT,
  annual_recurring_revenue REAL,
  monthly_recurring_revenue REAL,
  renewal_date TEXT,
  health_score INTEGER,
  health_tier TEXT,
  product_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(product_ids_json)),
  tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json)),
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  source_system TEXT NOT NULL,
  source_external_id TEXT,
  sync_state TEXT NOT NULL DEFAULT 'current',
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE (tenant_id, source_system, source_external_id)
);

CREATE INDEX IF NOT EXISTS idx_accounts_tenant_status
  ON accounts (tenant_id, account_status, owner_user_id, renewal_date);

CREATE TABLE IF NOT EXISTS people (
  person_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  person_type TEXT NOT NULL,
  full_name TEXT NOT NULL,
  primary_email TEXT,
  primary_phone TEXT,
  title TEXT,
  company_name TEXT,
  account_id TEXT REFERENCES accounts(account_id) ON DELETE SET NULL,
  manager_person_id TEXT REFERENCES people(person_id) ON DELETE SET NULL,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes_json)),
  source_system TEXT NOT NULL,
  source_external_id TEXT,
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE (tenant_id, source_system, source_external_id)
);

CREATE TABLE IF NOT EXISTS products_services (
  product_service_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  object_kind TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  owner_user_id TEXT,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes_json)),
  source_system TEXT NOT NULL DEFAULT 'manual',
  source_external_id TEXT,
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE (tenant_id, source_system, source_external_id)
);

CREATE TABLE IF NOT EXISTS objectives (
  objective_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  workspace_id TEXT REFERENCES workspaces(workspace_id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  objective_type TEXT NOT NULL DEFAULT 'business',
  status TEXT NOT NULL DEFAULT 'draft',
  owner_user_id TEXT,
  start_date TEXT,
  due_date TEXT,
  progress_percent REAL,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  project_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  workspace_id TEXT REFERENCES workspaces(workspace_id) ON DELETE SET NULL,
  account_id TEXT REFERENCES accounts(account_id) ON DELETE SET NULL,
  objective_id TEXT REFERENCES objectives(objective_id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  project_type TEXT,
  status TEXT NOT NULL DEFAULT 'planned',
  owner_user_id TEXT,
  start_date TEXT,
  target_date TEXT,
  budget_amount REAL,
  currency TEXT,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_items (
  work_item_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  workspace_id TEXT REFERENCES workspaces(workspace_id) ON DELETE SET NULL,
  department_key TEXT NOT NULL,
  object_type TEXT NOT NULL,
  project_id TEXT REFERENCES projects(project_id) ON DELETE SET NULL,
  account_id TEXT REFERENCES accounts(account_id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  priority TEXT NOT NULL DEFAULT 'medium',
  owner_user_id TEXT,
  assignee_user_id TEXT,
  due_at TEXT,
  completed_at TEXT,
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  source_system TEXT NOT NULL DEFAULT 'manual',
  source_external_id TEXT,
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_work_items_queue
  ON work_items (tenant_id, department_key, status, priority, due_at);

CREATE TABLE IF NOT EXISTS documents (
  document_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  workspace_id TEXT REFERENCES workspaces(workspace_id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  document_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  owner_user_id TEXT,
  r2_object_key TEXT,
  external_url TEXT,
  content_metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(content_metadata_json)),
  extracted_metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(extracted_metadata_json)),
  source_system TEXT NOT NULL DEFAULT 'manual',
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
  conversation_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  account_id TEXT REFERENCES accounts(account_id) ON DELETE SET NULL,
  channel TEXT NOT NULL,
  subject TEXT,
  participant_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(participant_ids_json)),
  external_thread_id TEXT,
  started_at TEXT,
  last_message_at TEXT,
  sentiment_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(sentiment_json)),
  conversational_ref TEXT,
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decisions (
  decision_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  workspace_id TEXT REFERENCES workspaces(workspace_id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  decision_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed',
  decided_by TEXT,
  decided_at TEXT,
  rationale TEXT,
  options_considered_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(options_considered_json)),
  effects_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(effects_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS signals (
  signal_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  subject_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  signal_type TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  severity TEXT NOT NULL,
  confidence REAL,
  status TEXT NOT NULL DEFAULT 'open',
  dimensions_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(dimensions_json)),
  origin_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(origin_json)),
  approval_id TEXT,
  detected_at TEXT NOT NULL,
  expires_at TEXT,
  actioned_at TEXT
);

CREATE TABLE IF NOT EXISTS risks (
  risk_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  subject_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  risk_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  severity TEXT NOT NULL,
  likelihood REAL,
  impact REAL,
  owner_user_id TEXT,
  mitigation_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(mitigation_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kpi_definitions (
  kpi_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  kpi_key TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  formula_json TEXT NOT NULL CHECK (json_valid(formula_json)),
  unit TEXT NOT NULL,
  direction TEXT NOT NULL,
  default_window_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(default_window_json)),
  dimensions_schema_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(dimensions_schema_json)),
  target_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(target_policy_json)),
  source_contract_json TEXT NOT NULL CHECK (json_valid(source_contract_json)),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, kpi_key)
);

CREATE TABLE IF NOT EXISTS kpi_observations (
  observation_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  kpi_id TEXT NOT NULL REFERENCES kpi_definitions(kpi_id) ON DELETE CASCADE,
  subject_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  actual_value REAL NOT NULL,
  target_value REAL,
  baseline_value REAL,
  forecast_value REAL,
  variance_value REAL,
  trend TEXT,
  dimensions_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(dimensions_json)),
  quality_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(quality_json)),
  evidence_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(evidence_summary_json)),
  calculation_version TEXT NOT NULL,
  computed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kpi_obs_subject
  ON kpi_observations (tenant_id, subject_spine_id, period_end DESC);

CREATE TABLE IF NOT EXISTS approvals (
  approval_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  requested_for_user_id TEXT,
  subject_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE SET NULL,
  proposal_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  requested_action_json TEXT NOT NULL CHECK (json_valid(requested_action_json)),
  evidence_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_refs_json)),
  policy_result_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(policy_result_json)),
  decision_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(decision_json)),
  requested_at TEXT NOT NULL,
  decided_at TEXT
);

-- Concrete departmental tables.
CREATE TABLE IF NOT EXISTS sales_opportunities (
  opportunity_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  account_id TEXT REFERENCES accounts(account_id) ON DELETE SET NULL,
  primary_contact_id TEXT REFERENCES people(person_id) ON DELETE SET NULL,
  objective_id TEXT REFERENCES objectives(objective_id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  stage TEXT NOT NULL,
  amount REAL,
  currency TEXT,
  probability REAL,
  close_date TEXT,
  owner_user_id TEXT,
  source_system TEXT NOT NULL,
  source_external_id TEXT,
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, source_system, source_external_id)
);

CREATE TABLE IF NOT EXISTS cs_account_profiles (
  cs_profile_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(account_id) ON DELETE CASCADE,
  csm_owner_id TEXT,
  health_score INTEGER,
  health_tier TEXT,
  adoption_score INTEGER,
  engagement_score INTEGER,
  support_score INTEGER,
  financial_score INTEGER,
  renewal_probability REAL,
  last_qbr_at TEXT,
  next_qbr_at TEXT,
  success_plan_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(success_plan_json)),
  score_breakdown_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(score_breakdown_json)),
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS support_tickets (
  ticket_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  account_id TEXT REFERENCES accounts(account_id) ON DELETE SET NULL,
  contact_id TEXT REFERENCES people(person_id) ON DELETE SET NULL,
  product_service_id TEXT REFERENCES products_services(product_service_id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(project_id) ON DELETE SET NULL,
  external_ticket_key TEXT,
  subject TEXT NOT NULL,
  status TEXT NOT NULL,
  priority TEXT,
  severity TEXT,
  sla_due_at TEXT,
  first_response_at TEXT,
  resolved_at TEXT,
  csat_score REAL,
  source_system TEXT NOT NULL,
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, source_system, external_ticket_key)
);

CREATE TABLE IF NOT EXISTS finance_invoices (
  invoice_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  account_id TEXT REFERENCES accounts(account_id) ON DELETE SET NULL,
  contract_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(project_id) ON DELETE SET NULL,
  invoice_number TEXT NOT NULL,
  status TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  issued_at TEXT,
  due_at TEXT,
  paid_at TEXT,
  balance_due REAL,
  line_items_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(line_items_json)),
  source_system TEXT NOT NULL,
  source_external_id TEXT,
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, source_system, source_external_id)
);

CREATE TABLE IF NOT EXISTS marketing_campaigns (
  campaign_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  objective_id TEXT REFERENCES objectives(objective_id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  campaign_type TEXT,
  start_at TEXT,
  end_at TEXT,
  budget_amount REAL,
  currency TEXT,
  audience_definition_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(audience_definition_json)),
  channel_mix_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(channel_mix_json)),
  attribution_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attribution_summary_json)),
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS operations_processes (
  process_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  objective_id TEXT REFERENCES objectives(objective_id) ON DELETE SET NULL,
  owner_team_id TEXT,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  process_type TEXT,
  sla_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(sla_policy_json)),
  system_spine_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(system_spine_ids_json)),
  inputs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(inputs_json)),
  outputs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(outputs_json)),
  controls_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(controls_json)),
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_delivery_profiles (
  delivery_profile_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  project_id TEXT NOT NULL UNIQUE REFERENCES projects(project_id) ON DELETE CASCADE,
  delivery_method TEXT,
  committed_scope_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(committed_scope_json)),
  milestones_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(milestones_json)),
  dependencies_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(dependencies_json)),
  team_person_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(team_person_ids_json)),
  risk_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(risk_summary_json)),
  progress_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(progress_summary_json)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS technology_services (
  technology_service_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  product_service_id TEXT REFERENCES products_services(product_service_id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  service_type TEXT,
  status TEXT NOT NULL,
  owner_user_id TEXT,
  repository_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(repository_refs_json)),
  environment_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(environment_refs_json)),
  reliability_targets_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(reliability_targets_json)),
  architecture_context_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(architecture_context_json)),
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hr_employee_profiles (
  employee_profile_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  person_id TEXT NOT NULL UNIQUE REFERENCES people(person_id) ON DELETE CASCADE,
  employee_number TEXT,
  department_key TEXT,
  team_id TEXT,
  manager_person_id TEXT REFERENCES people(person_id) ON DELETE SET NULL,
  employment_status TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  capacity_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(capacity_json)),
  goals_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(goals_summary_json)),
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS legal_contracts (
  contract_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  account_id TEXT REFERENCES accounts(account_id) ON DELETE SET NULL,
  opportunity_id TEXT REFERENCES sales_opportunities(opportunity_id) ON DELETE SET NULL,
  contract_number TEXT,
  contract_type TEXT NOT NULL,
  status TEXT NOT NULL,
  effective_at TEXT,
  expires_at TEXT,
  renewal_notice_at TEXT,
  total_value REAL,
  currency TEXT,
  clauses_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(clauses_json)),
  obligations_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(obligations_json)),
  risk_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(risk_summary_json)),
  document_id TEXT REFERENCES documents(document_id) ON DELETE SET NULL,
  custom_fields_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(custom_fields_json)),
  provenance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(provenance_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS executive_objective_states (
  executive_state_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  objective_id TEXT NOT NULL UNIQUE REFERENCES objectives(objective_id) ON DELETE CASCADE,
  health TEXT,
  confidence REAL,
  kpi_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(kpi_summary_json)),
  initiative_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(initiative_summary_json)),
  risk_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(risk_summary_json)),
  decision_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(decision_summary_json)),
  last_reviewed_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS personal_items (
  personal_item_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL UNIQUE REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL,
  item_type TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  visibility TEXT NOT NULL DEFAULT 'private',
  linked_spine_ids_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(linked_spine_ids_json)),
  content_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(content_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- View registry and context path contracts.
CREATE TABLE IF NOT EXISTS tenant_view_registry (
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  view_id TEXT NOT NULL,
  view_version INTEGER NOT NULL DEFAULT 1,
  package_id TEXT NOT NULL,
  department_key TEXT NOT NULL,
  view_name TEXT NOT NULL,
  ui_pattern TEXT NOT NULL,
  root_entity_type TEXT,
  route_template TEXT NOT NULL,
  accepted_anchor_types_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(accepted_anchor_types_json)),
  data_contract_json TEXT NOT NULL CHECK (json_valid(data_contract_json)),
  projection_query_json TEXT NOT NULL CHECK (json_valid(projection_query_json)),
  fetch_plan_json TEXT NOT NULL CHECK (json_valid(fetch_plan_json)),
  field_projection_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(field_projection_json)),
  action_projection_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(action_projection_json)),
  memory_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(memory_policy_json)),
  evidence_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(evidence_policy_json)),
  cache_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(cache_policy_json)),
  freshness_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(freshness_policy_json)),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, view_id, view_version)
);

CREATE INDEX IF NOT EXISTS idx_view_registry_department
  ON tenant_view_registry (tenant_id, department_key, status, view_name);

CREATE TABLE IF NOT EXISTS tenant_view_links (
  link_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  source_view_id TEXT NOT NULL,
  target_view_id TEXT NOT NULL,
  link_key TEXT NOT NULL,
  label TEXT NOT NULL,
  rank INTEGER NOT NULL DEFAULT 100,
  open_mode TEXT NOT NULL DEFAULT 'contextual',
  anchor_rules_json TEXT NOT NULL CHECK (json_valid(anchor_rules_json)),
  relationship_path_json TEXT NOT NULL CHECK (json_valid(relationship_path_json)),
  filter_map_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(filter_map_json)),
  sort_map_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(sort_map_json)),
  time_window_map_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(time_window_map_json)),
  target_fetch_overrides_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(target_fetch_overrides_json)),
  return_state_schema_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(return_state_schema_json)),
  visibility_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(visibility_policy_json)),
  capability_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(capability_policy_json)),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, link_key)
);

CREATE INDEX IF NOT EXISTS idx_view_links_source
  ON tenant_view_links (tenant_id, source_view_id, rank, status);

CREATE TABLE IF NOT EXISTS view_context_snapshots (
  context_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  workspace_id TEXT REFERENCES workspaces(workspace_id) ON DELETE SET NULL,
  principal_id TEXT NOT NULL,
  source_view_id TEXT NOT NULL,
  target_view_id TEXT,
  selected_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE SET NULL,
  context_bundle_json TEXT NOT NULL CHECK (json_valid(context_bundle_json)),
  policy_snapshot_json TEXT NOT NULL CHECK (json_valid(policy_snapshot_json)),
  freshness_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(freshness_summary_json)),
  return_state_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(return_state_json)),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_context_snapshots_active
  ON view_context_snapshots (tenant_id, principal_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS context_fetch_runs (
  fetch_run_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  principal_id TEXT NOT NULL,
  context_id TEXT REFERENCES view_context_snapshots(context_id) ON DELETE SET NULL,
  source_view_id TEXT NOT NULL,
  target_view_id TEXT,
  request_payload_json TEXT NOT NULL CHECK (json_valid(request_payload_json)),
  resolved_plan_json TEXT NOT NULL CHECK (json_valid(resolved_plan_json)),
  sql_trace_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sql_trace_json)),
  cache_trace_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(cache_trace_json)),
  memory_trace_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(memory_trace_json)),
  vector_trace_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(vector_trace_json)),
  evidence_trace_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_trace_json)),
  result_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(result_summary_json)),
  status TEXT NOT NULL,
  error_json TEXT CHECK (error_json IS NULL OR json_valid(error_json)),
  started_at TEXT NOT NULL,
  completed_at TEXT
);

-- Durable memory index. Session/user/work hot state still lives in Durable Objects.
CREATE TABLE IF NOT EXISTS memory_entries (
  memory_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  workspace_id TEXT REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  user_id TEXT,
  subject_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  memory_scope TEXT NOT NULL,
  memory_kind TEXT NOT NULL,
  memory_key TEXT NOT NULL,
  content_json TEXT NOT NULL CHECK (json_valid(content_json)),
  summary TEXT,
  source_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(source_refs_json)),
  provenance_json TEXT NOT NULL CHECK (json_valid(provenance_json)),
  confidence REAL,
  write_authority TEXT NOT NULL,
  approval_id TEXT REFERENCES approvals(approval_id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active',
  vector_collection TEXT,
  vector_id TEXT,
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memory_fetch
  ON memory_entries (tenant_id, memory_scope, user_id, workspace_id, subject_spine_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS memory_promotion_requests (
  promotion_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  proposed_by TEXT NOT NULL,
  requested_scope TEXT NOT NULL,
  subject_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE SET NULL,
  candidate_content_json TEXT NOT NULL CHECK (json_valid(candidate_content_json)),
  source_refs_json TEXT NOT NULL CHECK (json_valid(source_refs_json)),
  confidence REAL,
  policy_evaluation_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(policy_evaluation_json)),
  status TEXT NOT NULL DEFAULT 'pending',
  approval_id TEXT REFERENCES approvals(approval_id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS continuity_ledger (
  continuity_event_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  subject_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  source_event_ref TEXT,
  execution_ref TEXT,
  before_state_json TEXT CHECK (before_state_json IS NULL OR json_valid(before_state_json)),
  after_state_json TEXT CHECK (after_state_json IS NULL OR json_valid(after_state_json)),
  reconciliation_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(reconciliation_json)),
  evidence_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(evidence_refs_json)),
  occurred_at TEXT NOT NULL
);

-- Evidence registry and intelligence retrieval log.
CREATE TABLE IF NOT EXISTS source_links (
  source_link_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  parent_source_link_id TEXT REFERENCES source_links(source_link_id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_layer TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  source_chunk_ref TEXT,
  source_page_ref TEXT,
  source_timestamp_ref TEXT,
  link_reason TEXT NOT NULL,
  relevance_confidence REAL,
  linked_by TEXT NOT NULL,
  linked_by_user_id TEXT,
  approved_by_user_id TEXT,
  approval_id TEXT REFERENCES approvals(approval_id) ON DELETE SET NULL,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  display_label TEXT NOT NULL,
  thumbnail_url TEXT,
  preview_text TEXT,
  source_metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(source_metadata_json)),
  created_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_source_links_entity
  ON source_links (tenant_id, entity_spine_id, is_primary DESC, relevance_confidence DESC);

CREATE TABLE IF NOT EXISTS intelligence_evidence (
  intelligence_evidence_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  intelligence_type TEXT NOT NULL,
  intelligence_ref TEXT NOT NULL,
  retrieval_run_id TEXT NOT NULL,
  retrieval_query TEXT,
  rank_position INTEGER NOT NULL,
  vector_chunk_id TEXT,
  vector_collection TEXT,
  chunk_preview TEXT,
  source_link_id TEXT NOT NULL REFERENCES source_links(source_link_id) ON DELETE CASCADE,
  similarity_score REAL,
  bm25_score REAL,
  rrf_score REAL,
  was_used_in_output INTEGER NOT NULL DEFAULT 0 CHECK (was_used_in_output IN (0,1)),
  model_id TEXT,
  prompt_version TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, intelligence_type, intelligence_ref, retrieval_run_id, rank_position)
);

-- Explicit unresolved state for honest Live Entity disclosure. These rows are
-- evidence of missing resolution; they are never promoted into relationships.
CREATE TABLE IF NOT EXISTS entity_context_unresolved_links (
  unresolved_link_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  anchor_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  source_ref TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_entity_context_unresolved
  ON entity_context_unresolved_links (tenant_id, anchor_spine_id, status, created_at);

CREATE TABLE IF NOT EXISTS entity_context_uncertainties (
  uncertainty_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  anchor_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  summary TEXT NOT NULL,
  source_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(source_refs_json)),
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_entity_context_uncertainty
  ON entity_context_uncertainties (tenant_id, anchor_spine_id, status, created_at);

-- AI output may enter an Active Context Bundle only through an evidence-bound
-- record. The service omits output when any referenced evidence is unavailable.
CREATE TABLE IF NOT EXISTS evidence_bound_ai_outputs (
  output_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  entity_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  evidence_ids_json TEXT NOT NULL CHECK (json_valid(evidence_ids_json)),
  uncertainty_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(uncertainty_json)),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_evidence_bound_ai_output
  ON evidence_bound_ai_outputs (tenant_id, entity_spine_id, status, created_at DESC);

-- Degraded responses may read the last formed projection from this bounded
-- history only when policy permits. Non-formed reads never fabricate a row.
CREATE TABLE IF NOT EXISTS entity360_projection_snapshots (
  projection_snapshot_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  anchor_spine_id TEXT NOT NULL REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE,
  projection_json TEXT NOT NULL CHECK (json_valid(projection_json)),
  formation_json TEXT NOT NULL CHECK (json_valid(formation_json)),
  freshness_json TEXT NOT NULL CHECK (json_valid(freshness_json)),
  formed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entity360_last_formed
  ON entity360_projection_snapshots (tenant_id, anchor_spine_id, formed_at DESC);

-- Short-lived, one-use Gateway assertions are consumed transactionally in D1
-- so replay protection spans Worker isolates.
CREATE TABLE IF NOT EXISTS context_gateway_assertion_nonces (
  nonce TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  principal_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_context_gateway_assertion_expiry
  ON context_gateway_assertion_nonces (expires_at);

CREATE TABLE IF NOT EXISTS governed_write_intents (
  write_intent_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  target_table TEXT NOT NULL,
  target_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE SET NULL,
  operation TEXT NOT NULL,
  patch_json TEXT NOT NULL CHECK (json_valid(patch_json)),
  origin_json TEXT NOT NULL CHECK (json_valid(origin_json)),
  required_source_links_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(required_source_links_json)),
  approval_id TEXT REFERENCES approvals(approval_id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  executed_at TEXT
);

-- Core SQL context query used by the Worker. Bind all parameters.
-- :tenant_id, :selected_spine_id
--
-- SELECT json_object(
--   'selected', json_object(
--     'entity_spine_id', es.entity_spine_id,
--     'canonical_type', es.canonical_type,
--     'display_label', es.display_label,
--     'attributes', json(es.attributes_json),
--     'source_summary', json(es.source_summary_json),
--     'updated_at', es.updated_at
--   ),
--   'relationships', COALESCE((
--     SELECT json_group_array(json_object(
--       'relationship_id', r.relationship_id,
--       'type', r.relationship_type,
--       'source_spine_id', r.source_spine_id,
--       'target_spine_id', r.target_spine_id,
--       'data', json(r.relationship_data_json),
--       'provenance', json(r.provenance_json)
--     ))
--     FROM spine_relationships r
--     WHERE r.tenant_id = :tenant_id
--       AND r.valid_to IS NULL
--       AND (r.source_spine_id = :selected_spine_id OR r.target_spine_id = :selected_spine_id)
--   ), json('[]')),
--   'evidence', COALESCE((
--     SELECT json_group_array(json_object(
--       'source_link_id', sl.source_link_id,
--       'source_type', sl.source_type,
--       'source_layer', sl.source_layer,
--       'source_ref', sl.source_ref,
--       'chunk_ref', sl.source_chunk_ref,
--       'page_ref', sl.source_page_ref,
--       'timestamp_ref', sl.source_timestamp_ref,
--       'display_label', sl.display_label,
--       'preview_text', sl.preview_text,
--       'is_primary', sl.is_primary
--     ))
--     FROM source_links sl
--     WHERE sl.tenant_id = :tenant_id AND sl.entity_spine_id = :selected_spine_id
--   ), json('[]'))
-- ) AS sql_context
-- FROM entity_spine es
-- WHERE es.tenant_id = :tenant_id
--   AND es.entity_spine_id = :selected_spine_id
--   AND es.deleted_at IS NULL;
