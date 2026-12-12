-- ============================================================================
-- SpineWorkspace Canonical Spine Schema — Neon Fortress
-- ============================================================================
-- Generated: 2026-07-27
-- Source: 04_FRONTEND_BACKEND_MEMORY_SCHEMA_MAP-2.md
-- Owner: Platform backend (all canonical tables)
-- Frontend owns ONLY workbench projection/presentation tables (§7)
-- Schema scoped per tenant via tenant_id on all tenant-owned tables.
-- ============================================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- §3  Identity, Tenancy and Authorization
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_organizations (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id   TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  slug              TEXT NOT NULL UNIQUE,
  plan_id           TEXT,
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata          JSONB DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS spine_workspaces (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  workspace_id      TEXT NOT NULL UNIQUE,
  organization_id   TEXT NOT NULL REFERENCES spine_organizations(organization_id),
  name              TEXT NOT NULL,
  workspace_type    TEXT NOT NULL DEFAULT 'general',
  config_version    BIGINT NOT NULL DEFAULT 1,
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata          JSONB DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS spine_users (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id           TEXT NOT NULL UNIQUE,
  identity_subject  TEXT NOT NULL,
  display_name      TEXT,
  email_hash        TEXT,
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata          JSONB DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS spine_memberships (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  membership_id     TEXT NOT NULL UNIQUE,
  user_id           TEXT NOT NULL REFERENCES spine_users(user_id),
  organization_id   TEXT NOT NULL REFERENCES spine_organizations(organization_id),
  workspace_id      TEXT REFERENCES spine_workspaces(workspace_id),
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_roles (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  role_id           TEXT NOT NULL UNIQUE,
  key               TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  scope             TEXT NOT NULL DEFAULT 'organization',
  system_role       BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata          JSONB DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS spine_permissions (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  permission_id         TEXT NOT NULL UNIQUE,
  resource              TEXT NOT NULL,
  action                TEXT NOT NULL,
  conditions_jsonb      JSONB DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_role_bindings (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  binding_id        TEXT NOT NULL UNIQUE,
  principal_type    TEXT NOT NULL,
  principal_id      TEXT NOT NULL,
  role_id           TEXT NOT NULL REFERENCES spine_roles(role_id),
  scope_id          TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_consent_grants (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  grant_id          TEXT NOT NULL UNIQUE,
  actor_id          TEXT NOT NULL,
  connection_id     TEXT,
  scopes_jsonb      JSONB NOT NULL DEFAULT '[]'::jsonb,
  expires_at        TIMESTAMPTZ,
  revoked_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_api_key_refs (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  key_ref_id        TEXT NOT NULL UNIQUE,
  principal_id      TEXT NOT NULL,
  vault_ref         TEXT NOT NULL,
  scope_jsonb       JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_used_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §4  Configuration, Activation and Entitlement
-- ============================================================================

CREATE TABLE IF NOT EXISTS platform_config_layers (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  layer_id          TEXT NOT NULL UNIQUE,
  scope_type        TEXT NOT NULL,
  scope_id          TEXT NOT NULL,
  config_key        TEXT NOT NULL,
  config_jsonb      JSONB NOT NULL DEFAULT '{}'::jsonb,
  version           BIGINT NOT NULL DEFAULT 1,
  effective_from    TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_compiled_configs (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  compiled_config_id        TEXT NOT NULL UNIQUE,
  workspace_id              TEXT,
  user_id                   TEXT,
  source_versions_jsonb     JSONB NOT NULL DEFAULT '[]'::jsonb,
  config_jsonb              JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at                TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_feature_flags (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  flag_id           TEXT NOT NULL UNIQUE,
  key               TEXT NOT NULL UNIQUE,
  scope             TEXT NOT NULL DEFAULT 'global',
  rules_jsonb       JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled           BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_entitlements (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  entitlement_id    TEXT NOT NULL UNIQUE,
  subject_id        TEXT NOT NULL,
  feature_key       TEXT NOT NULL,
  limit_value       BIGINT,
  usage_period      TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_activation_runs (
  id                            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  activation_run_id             TEXT NOT NULL UNIQUE,
  tenant_id                     TEXT NOT NULL,
  actor_id                      TEXT NOT NULL,
  state                         TEXT NOT NULL DEFAULT 'pending',
  requested_domains_jsonb       JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at                    TIMESTAMPTZ,
  completed_at                  TIMESTAMPTZ,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_activation_steps (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  step_id               TEXT NOT NULL UNIQUE,
  activation_run_id     TEXT NOT NULL REFERENCES platform_activation_runs(activation_run_id),
  step_type             TEXT NOT NULL,
  state                 TEXT NOT NULL DEFAULT 'pending',
  input_ref             TEXT,
  output_ref            TEXT,
  error_code            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at          TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS platform_hydration_plans (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  plan_id                   TEXT NOT NULL UNIQUE,
  activation_run_id         TEXT NOT NULL REFERENCES platform_activation_runs(activation_run_id),
  priority_jsonb            JSONB NOT NULL DEFAULT '{}'::jsonb,
  coverage_target_jsonb     JSONB NOT NULL DEFAULT '{}'::jsonb,
  state                     TEXT NOT NULL DEFAULT 'pending',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §5  Integration, Connector and Discovery
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_connector_catalog (
  id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  connector_id                TEXT NOT NULL UNIQUE,
  key                         TEXT NOT NULL UNIQUE,
  category                    TEXT NOT NULL,
  auth_type                   TEXT NOT NULL,
  supported_entities_jsonb    JSONB NOT NULL DEFAULT '[]'::jsonb,
  event_types_jsonb           JSONB NOT NULL DEFAULT '[]'::jsonb,
  status                      TEXT NOT NULL DEFAULT 'active',
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_connector_versions (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  connector_version_id    TEXT NOT NULL UNIQUE,
  connector_id            TEXT NOT NULL REFERENCES spine_connector_catalog(connector_id),
  semantic_version        TEXT NOT NULL,
  manifest_hash           TEXT NOT NULL,
  compatibility_jsonb     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_connector_installations (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  installation_id       TEXT NOT NULL UNIQUE,
  connector_id          TEXT NOT NULL REFERENCES spine_connector_catalog(connector_id),
  workspace_id          TEXT NOT NULL,
  tenant_id             TEXT NOT NULL,
  state                 TEXT NOT NULL DEFAULT 'installed',
  config_jsonb          JSONB NOT NULL DEFAULT '{}'::jsonb,
  installed_by          TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS integration_connections (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  connection_id             TEXT NOT NULL UNIQUE,
  tenant_id                 TEXT NOT NULL,
  connector_id              TEXT NOT NULL REFERENCES spine_connector_catalog(connector_id),
  workspace_id              TEXT NOT NULL,
  external_account_ref      TEXT,
  credential_vault_ref      TEXT NOT NULL,
  scope_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  health_state              TEXT NOT NULL DEFAULT 'unknown',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS integration_connection_health (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  health_event_id   TEXT NOT NULL UNIQUE,
  connection_id     TEXT NOT NULL REFERENCES integration_connections(connection_id),
  state             TEXT NOT NULL,
  latency_ms        INTEGER,
  error_code        TEXT,
  observed_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS integration_provider_schemas (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider_schema_id      TEXT NOT NULL UNIQUE,
  connection_id           TEXT NOT NULL REFERENCES integration_connections(connection_id),
  object_type             TEXT NOT NULL,
  schema_version          TEXT NOT NULL,
  schema_jsonb            JSONB NOT NULL,
  discovered_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS integration_schema_mappings (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  mapping_id                TEXT NOT NULL UNIQUE,
  connector_version_id      TEXT REFERENCES spine_connector_versions(connector_version_id),
  provider_object           TEXT NOT NULL,
  spine_entity_type         TEXT NOT NULL,
  field_map_jsonb           JSONB NOT NULL DEFAULT '{}'::jsonb,
  transform_version         TEXT NOT NULL DEFAULT '1.0.0',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS integration_sync_cursors (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  cursor_id         TEXT NOT NULL UNIQUE,
  connection_id     TEXT NOT NULL REFERENCES integration_connections(connection_id),
  object_type       TEXT NOT NULL,
  cursor_value      TEXT,
  watermark_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  state             TEXT NOT NULL DEFAULT 'active',
  UNIQUE(connection_id, object_type)
);

CREATE TABLE IF NOT EXISTS integration_webhook_endpoints (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  webhook_id              TEXT NOT NULL UNIQUE,
  connection_id           TEXT NOT NULL REFERENCES integration_connections(connection_id),
  provider_webhook_ref    TEXT,
  event_types_jsonb       JSONB NOT NULL DEFAULT '[]'::jsonb,
  signing_secret_ref      TEXT,
  state                   TEXT NOT NULL DEFAULT 'active',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS discovery_runs (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  discovery_run_id  TEXT NOT NULL UNIQUE,
  source_type       TEXT NOT NULL,
  source_id         TEXT,
  state             TEXT NOT NULL DEFAULT 'pending',
  started_at        TIMESTAMPTZ,
  completed_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS discovery_assets (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  asset_id                TEXT NOT NULL UNIQUE,
  discovery_run_id        TEXT NOT NULL REFERENCES discovery_runs(discovery_run_id),
  asset_type              TEXT NOT NULL,
  external_key            TEXT NOT NULL,
  schema_hash             TEXT,
  payload_jsonb           JSONB NOT NULL DEFAULT '{}'::jsonb,
  verification_state      TEXT NOT NULL DEFAULT 'pending',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS discovery_capability_candidates (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  candidate_id              TEXT NOT NULL UNIQUE,
  asset_id                  TEXT NOT NULL REFERENCES discovery_assets(asset_id),
  intent_key                TEXT NOT NULL,
  input_schema_jsonb        JSONB NOT NULL DEFAULT '{}'::jsonb,
  output_schema_jsonb       JSONB NOT NULL DEFAULT '{}'::jsonb,
  confidence                NUMERIC(5,4) DEFAULT 0.5,
  review_state              TEXT NOT NULL DEFAULT 'pending',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS discovery_domain_manifests (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  manifest_id               TEXT NOT NULL UNIQUE,
  package_key               TEXT NOT NULL,
  version                   TEXT NOT NULL,
  base_spine_requirement    TEXT,
  manifest_jsonb            JSONB NOT NULL DEFAULT '{}'::jsonb,
  validation_state          TEXT NOT NULL DEFAULT 'pending',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §6.1  Canonical Entities and Versions (Base Spine)
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_entities (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  entity_id             TEXT NOT NULL UNIQUE,
  entity_type           TEXT NOT NULL,
  canonical_key         TEXT NOT NULL,
  name                  TEXT NOT NULL,
  tenant_id             TEXT NOT NULL,
  workspace_id          TEXT,
  lifecycle_state       TEXT NOT NULL DEFAULT 'draft',
  owner_id              TEXT,
  schema_module_id      TEXT,
  data_jsonb            JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_class          TEXT,
  confidence            NUMERIC(5,4) DEFAULT 1.0,
  version               BIGINT NOT NULL DEFAULT 1,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by            TEXT,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by            TEXT,
  status                TEXT NOT NULL DEFAULT 'active',
  trace_id              TEXT,
  correlation_id        TEXT,
  metadata              JSONB DEFAULT '{}'::jsonb,
  UNIQUE(tenant_id, workspace_id, entity_type, canonical_key)
);

CREATE TABLE IF NOT EXISTS spine_entity_versions (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  entity_version_id     TEXT NOT NULL UNIQUE,
  entity_id             TEXT NOT NULL REFERENCES spine_entities(entity_id),
  version               BIGINT NOT NULL,
  payload_jsonb         JSONB NOT NULL DEFAULT '{}'::jsonb,
  change_type           TEXT NOT NULL,
  event_id              TEXT,
  changed_by            TEXT,
  change_reason         TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(entity_id, version)
);

CREATE TABLE IF NOT EXISTS spine_external_identities (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  external_identity_id    TEXT NOT NULL UNIQUE,
  entity_id               TEXT NOT NULL REFERENCES spine_entities(entity_id),
  connection_id           TEXT NOT NULL,
  provider_object_type    TEXT NOT NULL,
  external_id             TEXT NOT NULL,
  sync_state              TEXT NOT NULL DEFAULT 'active',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(connection_id, provider_object_type, external_id)
);

CREATE TABLE IF NOT EXISTS spine_relationships (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  relationship_id     TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL,
  from_entity_id      TEXT NOT NULL REFERENCES spine_entities(entity_id),
  relationship_type   TEXT NOT NULL,
  to_entity_id        TEXT NOT NULL REFERENCES spine_entities(entity_id),
  attributes_jsonb    JSONB NOT NULL DEFAULT '{}'::jsonb,
  valid_from          TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_to            TIMESTAMPTZ,
  confidence          NUMERIC(5,4) DEFAULT 1.0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_relationship_versions (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  relationship_version_id   TEXT NOT NULL UNIQUE,
  relationship_id           TEXT NOT NULL REFERENCES spine_relationships(relationship_id),
  version                   BIGINT NOT NULL,
  payload_jsonb             JSONB NOT NULL DEFAULT '{}'::jsonb,
  event_id                  TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(relationship_id, version)
);

CREATE TABLE IF NOT EXISTS spine_provenance (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provenance_id     TEXT NOT NULL UNIQUE,
  subject_type      TEXT NOT NULL,
  subject_id        TEXT NOT NULL,
  source_type       TEXT NOT NULL,
  source_id         TEXT,
  source_field      TEXT,
  observed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  transform_version TEXT,
  evidence_hash     TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_evidence_links (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  evidence_link_id  TEXT NOT NULL UNIQUE,
  subject_type      TEXT NOT NULL,
  subject_id        TEXT NOT NULL,
  evidence_type     TEXT NOT NULL,
  evidence_id       TEXT NOT NULL,
  relation          TEXT NOT NULL DEFAULT 'supports',
  weight            NUMERIC(5,4) DEFAULT 1.0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §6.2  Schema and Lifecycle Registry
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_schema_modules (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  schema_module_id      TEXT NOT NULL UNIQUE,
  key                   TEXT NOT NULL UNIQUE,
  category              TEXT NOT NULL DEFAULT 'base',
  base_required         BOOLEAN NOT NULL DEFAULT false,
  expansion_mode        TEXT NOT NULL DEFAULT 'additive',
  owner_package         TEXT,
  status                TEXT NOT NULL DEFAULT 'active',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_schema_versions (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  schema_version_id       TEXT NOT NULL UNIQUE,
  schema_module_id        TEXT NOT NULL REFERENCES spine_schema_modules(schema_module_id),
  semantic_version        TEXT NOT NULL,
  schema_jsonb            JSONB NOT NULL,
  migration_ref           TEXT,
  compatibility_jsonb     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_field_definitions (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  field_definition_id   TEXT NOT NULL UNIQUE,
  schema_version_id     TEXT NOT NULL REFERENCES spine_schema_versions(schema_version_id),
  entity_type           TEXT NOT NULL,
  field_key             TEXT NOT NULL,
  data_type             TEXT NOT NULL,
  required              BOOLEAN NOT NULL DEFAULT false,
  sensitivity           TEXT NOT NULL DEFAULT 'internal',
  validation_jsonb      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_relationship_definitions (
  id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  relationship_definition_id  TEXT NOT NULL UNIQUE,
  schema_version_id           TEXT NOT NULL REFERENCES spine_schema_versions(schema_version_id),
  from_type                   TEXT NOT NULL,
  relationship_type           TEXT NOT NULL,
  to_type                     TEXT NOT NULL,
  cardinality                 TEXT NOT NULL DEFAULT 'many_to_many',
  validation_jsonb            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_lifecycle_definitions (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  lifecycle_definition_id  TEXT NOT NULL UNIQUE,
  entity_type             TEXT NOT NULL,
  key                     TEXT NOT NULL,
  version                 BIGINT NOT NULL DEFAULT 1,
  initial_state           TEXT NOT NULL,
  terminal_states_jsonb   JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_lifecycle_transitions (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  transition_id             TEXT NOT NULL UNIQUE,
  lifecycle_definition_id   TEXT NOT NULL REFERENCES spine_lifecycle_definitions(lifecycle_definition_id),
  from_state                TEXT NOT NULL,
  to_state                  TEXT NOT NULL,
  guard_policy_id           TEXT,
  required_capability       TEXT,
  requires_approval         BOOLEAN NOT NULL DEFAULT false,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_schema_version_events (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  schema_event_id     TEXT NOT NULL UNIQUE,
  schema_module_id    TEXT NOT NULL REFERENCES spine_schema_modules(schema_module_id),
  from_version        TEXT,
  to_version          TEXT NOT NULL,
  change_class        TEXT NOT NULL,
  actor_id            TEXT,
  approved_by         TEXT,
  migration_ref       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §6.3  Work and Operational Continuity
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_work_items (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  work_item_id        TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL,
  workspace_id        TEXT,
  work_type           TEXT NOT NULL DEFAULT 'task',
  title               TEXT NOT NULL,
  description         TEXT,
  priority            INTEGER NOT NULL DEFAULT 3,
  state               TEXT NOT NULL DEFAULT 'open',
  assignee_id         TEXT,
  due_at              TIMESTAMPTZ,
  entity_id           TEXT REFERENCES spine_entities(entity_id),
  source_type         TEXT,
  source_id           TEXT,
  sync_state          TEXT NOT NULL DEFAULT 'local',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          TEXT,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by          TEXT,
  status              TEXT NOT NULL DEFAULT 'active',
  metadata            JSONB DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS spine_work_dependencies (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  dependency_id           TEXT NOT NULL UNIQUE,
  work_item_id            TEXT NOT NULL REFERENCES spine_work_items(work_item_id),
  depends_on_work_item_id TEXT NOT NULL REFERENCES spine_work_items(work_item_id),
  dependency_type         TEXT NOT NULL DEFAULT 'blocks',
  state                   TEXT NOT NULL DEFAULT 'active',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_decisions (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  decision_id         TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL,
  entity_id           TEXT REFERENCES spine_entities(entity_id),
  decision_type       TEXT NOT NULL DEFAULT 'proposal',
  question            TEXT NOT NULL,
  proposal_jsonb      JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence_bundle_id  TEXT,
  confidence          NUMERIC(5,4) DEFAULT 0.5,
  state               TEXT NOT NULL DEFAULT 'pending',
  expires_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          TEXT,
  decided_by          TEXT,
  decided_at          TIMESTAMPTZ,
  metadata            JSONB DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS spine_approvals (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  approval_id           TEXT NOT NULL UNIQUE,
  tenant_id             TEXT NOT NULL,
  decision_id           TEXT NOT NULL REFERENCES spine_decisions(decision_id),
  requested_by          TEXT NOT NULL,
  approver_scope_jsonb  JSONB NOT NULL DEFAULT '{}'::jsonb,
  risk_level            TEXT NOT NULL DEFAULT 'low',
  requested_diff_jsonb  JSONB NOT NULL DEFAULT '{}'::jsonb,
  state                 TEXT NOT NULL DEFAULT 'pending',
  decided_by            TEXT,
  decided_at            TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_notifications (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  notification_id     TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL,
  recipient_id        TEXT NOT NULL,
  category            TEXT NOT NULL,
  title               TEXT NOT NULL,
  body                TEXT,
  entity_id           TEXT REFERENCES spine_entities(entity_id),
  read_at             TIMESTAMPTZ,
  action_schema_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_favorites (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  favorite_id       TEXT NOT NULL UNIQUE,
  tenant_id         TEXT NOT NULL,
  user_id           TEXT NOT NULL,
  subject_type      TEXT NOT NULL,
  subject_id        TEXT NOT NULL,
  rank              INTEGER NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_timeline_events (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  timeline_event_id     TEXT NOT NULL UNIQUE,
  tenant_id             TEXT NOT NULL,
  entity_id             TEXT REFERENCES spine_entities(entity_id),
  event_id              TEXT,
  category              TEXT NOT NULL,
  summary               TEXT NOT NULL,
  actor_id              TEXT,
  occurred_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  visibility_scope      TEXT NOT NULL DEFAULT 'tenant',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_calendar_events (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  calendar_event_id       TEXT NOT NULL UNIQUE,
  tenant_id               TEXT NOT NULL,
  external_identity_id    TEXT,
  title                   TEXT NOT NULL,
  starts_at               TIMESTAMPTZ NOT NULL,
  ends_at                 TIMESTAMPTZ NOT NULL,
  participants_jsonb      JSONB NOT NULL DEFAULT '[]'::jsonb,
  entity_links_jsonb      JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_meetings (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  meeting_id              TEXT NOT NULL UNIQUE,
  tenant_id               TEXT NOT NULL,
  calendar_event_id       TEXT REFERENCES spine_calendar_events(calendar_event_id),
  state                   TEXT NOT NULL DEFAULT 'scheduled',
  agenda_jsonb            JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes_document_id       TEXT,
  transcript_blob_id      TEXT,
  action_items_extracted  BOOLEAN NOT NULL DEFAULT false,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_calls (
  id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  call_id                     TEXT NOT NULL UNIQUE,
  tenant_id                   TEXT NOT NULL,
  external_identity_id        TEXT,
  participants_jsonb          JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at                  TIMESTAMPTZ NOT NULL,
  duration_seconds            INTEGER,
  recording_blob_id           TEXT,
  transcript_document_id      TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_messages (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  message_id              TEXT NOT NULL UNIQUE,
  tenant_id               TEXT NOT NULL,
  thread_id               TEXT,
  channel_type            TEXT NOT NULL,
  sender_entity_id        TEXT,
  recipient_refs_jsonb    JSONB NOT NULL DEFAULT '[]'::jsonb,
  body_ref                TEXT,
  sent_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  external_identity_id    TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_threads (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  thread_id                 TEXT NOT NULL UNIQUE,
  tenant_id                 TEXT NOT NULL,
  thread_type               TEXT NOT NULL DEFAULT 'direct',
  subject                   TEXT,
  participant_refs_jsonb    JSONB NOT NULL DEFAULT '[]'::jsonb,
  related_entities_jsonb    JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_activity_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §7  Projection, Workbench and Auto-Tuning
-- (Platform-owned definitions; frontend owns presentation tables)
-- ============================================================================

CREATE TABLE IF NOT EXISTS projection_definitions (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  projection_id     TEXT NOT NULL UNIQUE,
  key               TEXT NOT NULL UNIQUE,
  surface_type      TEXT NOT NULL,
  owner_domain      TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projection_versions (
  id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  projection_version_id       TEXT NOT NULL UNIQUE,
  projection_id               TEXT NOT NULL REFERENCES projection_definitions(projection_id),
  semantic_version            TEXT NOT NULL,
  contract_jsonb              JSONB NOT NULL DEFAULT '{}'::jsonb,
  schema_dependencies_jsonb   JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projection_bindings (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  binding_id              TEXT NOT NULL UNIQUE,
  projection_version_id   TEXT NOT NULL REFERENCES projection_versions(projection_version_id),
  role_key                TEXT NOT NULL,
  department_key          TEXT,
  industry_key            TEXT,
  context_rule_jsonb      JSONB NOT NULL DEFAULT '{}'::jsonb,
  priority                INTEGER NOT NULL DEFAULT 0,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projection_field_rules (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  field_rule_id           TEXT NOT NULL UNIQUE,
  projection_version_id   TEXT NOT NULL REFERENCES projection_versions(projection_version_id),
  entity_type             TEXT NOT NULL,
  source_path             TEXT NOT NULL,
  output_key              TEXT NOT NULL,
  visibility_rule_jsonb   JSONB NOT NULL DEFAULT '{}'::jsonb,
  format_rule_jsonb       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projection_view_rules (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  view_rule_id            TEXT NOT NULL UNIQUE,
  projection_version_id   TEXT NOT NULL REFERENCES projection_versions(projection_version_id),
  view_key                TEXT NOT NULL,
  view_type               TEXT NOT NULL,
  grouping_jsonb          JSONB NOT NULL DEFAULT '{}'::jsonb,
  sort_jsonb              JSONB NOT NULL DEFAULT '[]'::jsonb,
  filter_jsonb            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projection_capability_bindings (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  binding_id                TEXT NOT NULL UNIQUE,
  projection_version_id     TEXT NOT NULL REFERENCES projection_versions(projection_version_id),
  capability_key            TEXT NOT NULL,
  placement                 TEXT NOT NULL DEFAULT 'toolbar',
  visibility_policy_id      TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projection_snapshots (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  snapshot_id               TEXT NOT NULL UNIQUE,
  projection_version_id     TEXT NOT NULL REFERENCES projection_versions(projection_version_id),
  tenant_id                 TEXT NOT NULL,
  user_id                   TEXT NOT NULL,
  context_hash              TEXT NOT NULL,
  payload_ref               TEXT NOT NULL,
  freshness_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  coverage_jsonb            JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at                TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workbench_tuning_profiles (
  id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tuning_profile_id           TEXT NOT NULL UNIQUE,
  tenant_id                   TEXT NOT NULL,
  user_id                     TEXT NOT NULL,
  workspace_id                TEXT NOT NULL,
  base_projection_version     TEXT NOT NULL,
  settings_jsonb              JSONB NOT NULL DEFAULT '{}'::jsonb,
  version                     BIGINT NOT NULL DEFAULT 1,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workbench_tuning_events (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tuning_event_id       TEXT NOT NULL UNIQUE,
  tuning_profile_id     TEXT NOT NULL REFERENCES workbench_tuning_profiles(tuning_profile_id),
  change_type           TEXT NOT NULL,
  before_jsonb          JSONB NOT NULL DEFAULT '{}'::jsonb,
  after_jsonb           JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason_jsonb          JSONB NOT NULL DEFAULT '{}'::jsonb,
  decision_state        TEXT NOT NULL DEFAULT 'applied',
  rollback_of           TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §8  Capability, Governance and Execution
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_capabilities (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  capability_id           TEXT NOT NULL UNIQUE,
  tenant_id               TEXT NOT NULL DEFAULT 'global',
  key                     TEXT NOT NULL,
  name                    TEXT NOT NULL,
  intent_class            TEXT NOT NULL,
  risk_class              TEXT NOT NULL DEFAULT 'low',
  input_schema_jsonb      JSONB NOT NULL DEFAULT '{}'::jsonb,
  output_schema_jsonb     JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_mode        TEXT NOT NULL DEFAULT 'none',
  status                  TEXT NOT NULL DEFAULT 'active',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS capability_versions (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  capability_version_id     TEXT NOT NULL UNIQUE,
  capability_id             TEXT NOT NULL REFERENCES spine_capabilities(capability_id),
  semantic_version          TEXT NOT NULL,
  contract_hash             TEXT NOT NULL,
  compatibility_jsonb       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS capability_provider_bindings (
  id                          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  provider_binding_id         TEXT NOT NULL UNIQUE,
  capability_version_id       TEXT NOT NULL REFERENCES capability_versions(capability_version_id),
  provider_type               TEXT NOT NULL,
  provider_ref                TEXT NOT NULL,
  adapter_key                 TEXT NOT NULL,
  execution_mode              TEXT NOT NULL DEFAULT 'sync',
  sync_mode                   TEXT NOT NULL DEFAULT 'full',
  priority                    INTEGER NOT NULL DEFAULT 0,
  health_state                TEXT NOT NULL DEFAULT 'unknown',
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS capability_policy_bindings (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  policy_binding_id       TEXT NOT NULL UNIQUE,
  capability_version_id   TEXT NOT NULL REFERENCES capability_versions(capability_version_id),
  policy_id               TEXT NOT NULL,
  scope_rule_jsonb        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS capability_runs (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  capability_run_id         TEXT NOT NULL UNIQUE,
  tenant_id                 TEXT NOT NULL,
  capability_version_id     TEXT NOT NULL REFERENCES capability_versions(capability_version_id),
  actor_id                  TEXT NOT NULL,
  approval_token_id         TEXT,
  input_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  state                     TEXT NOT NULL DEFAULT 'pending',
  idempotency_key           TEXT,
  started_at                TIMESTAMPTZ,
  completed_at              TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS capability_run_steps (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  step_id               TEXT NOT NULL UNIQUE,
  capability_run_id     TEXT NOT NULL REFERENCES capability_runs(capability_run_id),
  sequence              INTEGER NOT NULL,
  adapter_key           TEXT NOT NULL,
  state                 TEXT NOT NULL DEFAULT 'pending',
  attempt               INTEGER NOT NULL DEFAULT 0,
  input_ref             TEXT,
  output_ref            TEXT,
  error_code            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at          TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS capability_outcomes (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  outcome_id              TEXT NOT NULL UNIQUE,
  capability_run_id       TEXT NOT NULL REFERENCES capability_runs(capability_run_id),
  result_class            TEXT NOT NULL,
  result_jsonb            JSONB NOT NULL DEFAULT '{}'::jsonb,
  provider_receipt_ref    TEXT,
  verification_state      TEXT NOT NULL DEFAULT 'pending',
  observed_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS governance_policies (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  policy_id         TEXT NOT NULL UNIQUE,
  tenant_id         TEXT NOT NULL DEFAULT 'global',
  key               TEXT NOT NULL,
  scope             TEXT NOT NULL DEFAULT 'global',
  policy_jsonb      JSONB NOT NULL DEFAULT '{}'::jsonb,
  version           BIGINT NOT NULL DEFAULT 1,
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS governance_decisions (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  governance_decision_id   TEXT NOT NULL UNIQUE,
  tenant_id               TEXT NOT NULL DEFAULT 'global',
  subject_type            TEXT NOT NULL,
  subject_id              TEXT NOT NULL,
  policy_version          TEXT NOT NULL,
  decision                TEXT NOT NULL,
  reason_jsonb            JSONB NOT NULL DEFAULT '{}'::jsonb,
  evaluated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS governance_tokens (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  token_id              TEXT NOT NULL UNIQUE,
  tenant_id             TEXT NOT NULL DEFAULT 'global',
  governance_decision_id TEXT REFERENCES governance_decisions(governance_decision_id),
  capability_run_id     TEXT REFERENCES capability_runs(capability_run_id),
  scope_jsonb           JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at            TIMESTAMPTZ NOT NULL,
  consumed_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_audit_log (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  audit_id            TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL DEFAULT 'global',
  actor_type          TEXT NOT NULL,
  actor_id            TEXT NOT NULL,
  action              TEXT NOT NULL,
  subject_type        TEXT NOT NULL,
  subject_id          TEXT NOT NULL,
  decision_id         TEXT,
  capability_run_id   TEXT,
  event_hash          TEXT NOT NULL,
  occurred_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata            JSONB DEFAULT '{}'::jsonb
);

-- ============================================================================
-- §9  Event, Continuity, Sync and Reliability
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_event_types (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_type_id     TEXT NOT NULL UNIQUE,
  key               TEXT NOT NULL UNIQUE,
  version           TEXT NOT NULL DEFAULT '1.0.0',
  schema_jsonb      JSONB NOT NULL DEFAULT '{}'::jsonb,
  retention_class   TEXT NOT NULL DEFAULT 'standard',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_events (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id            TEXT NOT NULL UNIQUE,
  event_type          TEXT NOT NULL,
  event_version       TEXT NOT NULL DEFAULT '1.0.0',
  source_jsonb        JSONB NOT NULL DEFAULT '{}'::jsonb,
  subject_jsonb       JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload_jsonb       JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  causation_id        TEXT,
  correlation_id      TEXT,
  idempotency_key     TEXT UNIQUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_event_topics (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  topic_id          TEXT NOT NULL UNIQUE,
  key               TEXT NOT NULL UNIQUE,
  partition_rule    TEXT NOT NULL DEFAULT 'default',
  ordering_rule     TEXT NOT NULL DEFAULT 'per_partition',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_event_subscriptions (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  subscription_id   TEXT NOT NULL UNIQUE,
  topic_id          TEXT NOT NULL REFERENCES spine_event_topics(topic_id),
  consumer_key      TEXT NOT NULL,
  filter_jsonb      JSONB NOT NULL DEFAULT '{}'::jsonb,
  delivery_mode     TEXT NOT NULL DEFAULT 'push',
  state             TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_event_deliveries (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  delivery_id       TEXT NOT NULL UNIQUE,
  subscription_id   TEXT NOT NULL REFERENCES spine_event_subscriptions(subscription_id),
  event_id          TEXT NOT NULL REFERENCES spine_events(event_id),
  attempt           INTEGER NOT NULL DEFAULT 0,
  state             TEXT NOT NULL DEFAULT 'pending',
  next_attempt_at   TIMESTAMPTZ,
  error_code        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_event_consumer_offsets (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  offset_id         TEXT NOT NULL UNIQUE,
  subscription_id   TEXT NOT NULL REFERENCES spine_event_subscriptions(subscription_id),
  partition_key     TEXT NOT NULL,
  last_sequence     BIGINT NOT NULL DEFAULT 0,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_event_dead_letters (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  dead_letter_id    TEXT NOT NULL UNIQUE,
  delivery_id       TEXT NOT NULL REFERENCES spine_event_deliveries(delivery_id),
  reason            TEXT NOT NULL,
  payload_ref       TEXT NOT NULL,
  reprocess_state   TEXT NOT NULL DEFAULT 'pending',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS continuity_runs (
  id                            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  continuity_run_id             TEXT NOT NULL UNIQUE,
  tenant_id                     TEXT NOT NULL,
  intent_type                   TEXT NOT NULL,
  actor_id                      TEXT NOT NULL,
  entity_id                     TEXT REFERENCES spine_entities(entity_id),
  state                         TEXT NOT NULL DEFAULT 'active',
  closure_condition_jsonb       JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at                     TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS continuity_schedules (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  schedule_id         TEXT NOT NULL UNIQUE,
  continuity_run_id   TEXT NOT NULL REFERENCES continuity_runs(continuity_run_id),
  schedule_rule       TEXT NOT NULL,
  timezone            TEXT NOT NULL DEFAULT 'UTC',
  next_run_at         TIMESTAMPTZ NOT NULL,
  state               TEXT NOT NULL DEFAULT 'active',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS continuity_watchers (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  watcher_id          TEXT NOT NULL UNIQUE,
  continuity_run_id   TEXT NOT NULL REFERENCES continuity_runs(continuity_run_id),
  condition_jsonb     JSONB NOT NULL DEFAULT '{}'::jsonb,
  check_interval      TEXT NOT NULL DEFAULT '5m',
  last_evaluated_at   TIMESTAMPTZ,
  state               TEXT NOT NULL DEFAULT 'active',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS continuity_retries (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  retry_id          TEXT NOT NULL UNIQUE,
  subject_type      TEXT NOT NULL,
  subject_id        TEXT NOT NULL,
  attempt           INTEGER NOT NULL DEFAULT 0,
  policy_key        TEXT NOT NULL DEFAULT 'exponential_backoff',
  next_attempt_at   TIMESTAMPTZ NOT NULL,
  state             TEXT NOT NULL DEFAULT 'pending',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  sync_run_id       TEXT NOT NULL UNIQUE,
  tenant_id         TEXT NOT NULL,
  connection_id     TEXT NOT NULL REFERENCES integration_connections(connection_id),
  object_type       TEXT NOT NULL,
  mode              TEXT NOT NULL DEFAULT 'delta',
  state             TEXT NOT NULL DEFAULT 'pending',
  cursor_start      TEXT,
  cursor_end        TEXT,
  started_at        TIMESTAMPTZ,
  completed_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sync_mutations (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  mutation_id       TEXT NOT NULL UNIQUE,
  sync_run_id       TEXT REFERENCES sync_runs(sync_run_id),
  tenant_id         TEXT NOT NULL,
  entity_id         TEXT REFERENCES spine_entities(entity_id),
  direction         TEXT NOT NULL DEFAULT 'inbound',
  operation         TEXT NOT NULL,
  payload_ref       TEXT NOT NULL,
  idempotency_key   TEXT UNIQUE,
  state             TEXT NOT NULL DEFAULT 'pending',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at      TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS sync_conflicts (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  conflict_id       TEXT NOT NULL UNIQUE,
  tenant_id         TEXT NOT NULL,
  entity_id         TEXT NOT NULL REFERENCES spine_entities(entity_id),
  provider_value_jsonb  JSONB NOT NULL,
  spine_value_jsonb     JSONB NOT NULL,
  policy          TEXT NOT NULL DEFAULT 'manual',
  state           TEXT NOT NULL DEFAULT 'open',
  resolved_by     TEXT,
  resolved_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sync_verifications (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  verification_id       TEXT NOT NULL UNIQUE,
  capability_run_id     TEXT REFERENCES capability_runs(capability_run_id),
  tenant_id             TEXT NOT NULL,
  entity_id             TEXT NOT NULL REFERENCES spine_entities(entity_id),
  expected_jsonb        JSONB NOT NULL,
  observed_jsonb        JSONB NOT NULL,
  result                TEXT NOT NULL,
  verified_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §10  Memory
-- ============================================================================

CREATE TABLE IF NOT EXISTS memory_items (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  memory_item_id      TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL,
  memory_type         TEXT NOT NULL,
  scope_type          TEXT NOT NULL DEFAULT 'tenant',
  scope_id            TEXT NOT NULL,
  subject_type        TEXT,
  subject_id          TEXT,
  content_ref         TEXT NOT NULL,
  summary             TEXT,
  sensitivity         TEXT NOT NULL DEFAULT 'internal',
  status              TEXT NOT NULL DEFAULT 'active',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by          TEXT,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memory_versions (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  memory_version_id   TEXT NOT NULL UNIQUE,
  memory_item_id      TEXT NOT NULL REFERENCES memory_items(memory_item_id),
  version             BIGINT NOT NULL,
  content_ref         TEXT NOT NULL,
  source_jsonb        JSONB NOT NULL DEFAULT '{}'::jsonb,
  confidence          NUMERIC(5,4) DEFAULT 0.5,
  created_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(memory_item_id, version)
);

CREATE TABLE IF NOT EXISTS memory_relationships (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  memory_relationship_id  TEXT NOT NULL UNIQUE,
  memory_item_id          TEXT NOT NULL REFERENCES memory_items(memory_item_id),
  related_type            TEXT NOT NULL,
  related_id              TEXT NOT NULL,
  relation                TEXT NOT NULL DEFAULT 'related_to',
  weight                  NUMERIC(5,4) DEFAULT 1.0,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS memory_promotion_queue (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  promotion_id          TEXT NOT NULL UNIQUE,
  tenant_id             TEXT NOT NULL,
  source_type           TEXT NOT NULL,
  source_id             TEXT NOT NULL,
  target_scope          TEXT NOT NULL,
  proposal_jsonb        JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence_bundle_id    TEXT,
  state                 TEXT NOT NULL DEFAULT 'pending',
  approved_by           TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at            TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS memory_retention_policies (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  retention_policy_id     TEXT NOT NULL UNIQUE,
  tenant_id               TEXT NOT NULL DEFAULT 'global',
  scope                   TEXT NOT NULL DEFAULT 'global',
  memory_type             TEXT,
  retention_days          INTEGER NOT NULL DEFAULT 365,
  legal_hold_rule_jsonb   JSONB NOT NULL DEFAULT '{}'::jsonb,
  deletion_mode           TEXT NOT NULL DEFAULT 'soft',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS twin_profiles (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  twin_profile_id       TEXT NOT NULL UNIQUE,
  tenant_id             TEXT NOT NULL,
  user_id               TEXT NOT NULL,
  workspace_id          TEXT NOT NULL,
  profile_jsonb         JSONB NOT NULL DEFAULT '{}'::jsonb,
  model_policy_id       TEXT,
  version               BIGINT NOT NULL DEFAULT 1,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS twin_memory_items (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  twin_memory_id      TEXT NOT NULL UNIQUE,
  tenant_id           TEXT NOT NULL,
  twin_profile_id     TEXT NOT NULL REFERENCES twin_profiles(twin_profile_id),
  memory_key          TEXT NOT NULL,
  value_ref           TEXT NOT NULL,
  confidence          NUMERIC(5,4) DEFAULT 0.5,
  source              TEXT NOT NULL DEFAULT 'observed',
  confirmed_by_user   BOOLEAN NOT NULL DEFAULT false,
  expires_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS twin_sessions (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id                TEXT NOT NULL UNIQUE,
  tenant_id                 TEXT NOT NULL,
  twin_profile_id           TEXT NOT NULL REFERENCES twin_profiles(twin_profile_id),
  active_context_jsonb      JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at                  TIMESTAMPTZ,
  retention_policy_id       TEXT
);

CREATE TABLE IF NOT EXISTS twin_session_events (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_event_id      TEXT NOT NULL UNIQUE,
  session_id            TEXT NOT NULL REFERENCES twin_sessions(session_id),
  event_type            TEXT NOT NULL,
  content_ref           TEXT,
  model_ref             TEXT,
  tool_ref              TEXT,
  occurred_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS org_memory_items (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  org_memory_id         TEXT NOT NULL UNIQUE,
  tenant_id             TEXT NOT NULL,
  workspace_id          TEXT,
  memory_class          TEXT NOT NULL,
  title                 TEXT NOT NULL,
  content_ref           TEXT NOT NULL,
  source_promotion_id   TEXT REFERENCES memory_promotion_queue(promotion_id),
  effective_from        TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_by         TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  document_id       TEXT NOT NULL UNIQUE,
  tenant_id         TEXT NOT NULL,
  title             TEXT NOT NULL,
  source_type       TEXT NOT NULL,
  source_ref        TEXT,
  blob_id           TEXT,
  classification    TEXT NOT NULL DEFAULT 'internal',
  version           BIGINT NOT NULL DEFAULT 1,
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  chunk_id          TEXT NOT NULL UNIQUE,
  tenant_id         TEXT NOT NULL,
  document_id       TEXT NOT NULL REFERENCES knowledge_documents(document_id),
  ordinal           INTEGER NOT NULL,
  content_ref       TEXT NOT NULL,
  token_count       INTEGER NOT NULL DEFAULT 0,
  citation_anchor   TEXT,
  hash              TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge_index_refs (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  index_ref_id        TEXT NOT NULL UNIQUE,
  chunk_id            TEXT NOT NULL REFERENCES knowledge_chunks(chunk_id),
  index_type          TEXT NOT NULL,
  provider_ref        TEXT NOT NULL,
  embedding_model     TEXT,
  embedding_version   TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spine_blobs (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  blob_id               TEXT NOT NULL UNIQUE,
  tenant_id             TEXT NOT NULL DEFAULT 'global',
  object_key            TEXT NOT NULL,
  content_type          TEXT NOT NULL,
  size_bytes            BIGINT NOT NULL DEFAULT 0,
  hash                  TEXT NOT NULL,
  classification        TEXT NOT NULL DEFAULT 'internal',
  retention_policy_id   TEXT,
  scan_state            TEXT NOT NULL DEFAULT 'pending',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projection_cache_entries (
  id                        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  cache_key                 TEXT NOT NULL UNIQUE,
  tenant_id                 TEXT NOT NULL,
  projection_version_id     TEXT NOT NULL REFERENCES projection_versions(projection_version_id),
  context_hash              TEXT NOT NULL,
  payload_ref               TEXT NOT NULL,
  freshness_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at                TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- §11  Marketplace and MCP
-- ============================================================================

CREATE TABLE IF NOT EXISTS marketplace_packages (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  package_id        TEXT NOT NULL UNIQUE,
  tenant_id         TEXT NOT NULL DEFAULT 'global',
  package_type      TEXT NOT NULL,
  key               TEXT NOT NULL,
  publisher_id      TEXT NOT NULL,
  visibility        TEXT NOT NULL DEFAULT 'public',
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS marketplace_package_versions (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  package_version_id      TEXT NOT NULL UNIQUE,
  package_id              TEXT NOT NULL REFERENCES marketplace_packages(package_id),
  semantic_version        TEXT NOT NULL,
  manifest_jsonb          JSONB NOT NULL DEFAULT '{}'::jsonb,
  artifact_hash           TEXT NOT NULL,
  certification_state     TEXT NOT NULL DEFAULT 'pending',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS marketplace_installations (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  installation_id         TEXT NOT NULL UNIQUE,
  package_version_id      TEXT NOT NULL REFERENCES marketplace_package_versions(package_version_id),
  tenant_id               TEXT NOT NULL,
  workspace_id            TEXT NOT NULL,
  state                   TEXT NOT NULL DEFAULT 'installed',
  config_jsonb            JSONB NOT NULL DEFAULT '{}'::jsonb,
  installed_by            TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_servers (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  mcp_server_id           TEXT NOT NULL UNIQUE,
  tenant_id               TEXT NOT NULL DEFAULT 'global',
  package_version_id      TEXT REFERENCES marketplace_package_versions(package_version_id),
  transport               TEXT NOT NULL DEFAULT 'http',
  endpoint_template       TEXT NOT NULL,
  auth_type               TEXT NOT NULL DEFAULT 'oauth2',
  status                  TEXT NOT NULL DEFAULT 'active',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_tools (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  mcp_tool_id             TEXT NOT NULL UNIQUE,
  mcp_server_id           TEXT NOT NULL REFERENCES mcp_servers(mcp_server_id),
  tool_key                TEXT NOT NULL,
  input_schema_jsonb      JSONB NOT NULL DEFAULT '{}'::jsonb,
  output_schema_jsonb     JSONB NOT NULL DEFAULT '{}'::jsonb,
  risk_class              TEXT NOT NULL DEFAULT 'low',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_resources (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  mcp_resource_id         TEXT NOT NULL UNIQUE,
  mcp_server_id           TEXT NOT NULL REFERENCES mcp_servers(mcp_server_id),
  resource_uri_template   TEXT NOT NULL,
  mime_type               TEXT NOT NULL DEFAULT 'application/json',
  scope_rule_jsonb        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_prompts (
  id                      UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  mcp_prompt_id           TEXT NOT NULL UNIQUE,
  mcp_server_id           TEXT NOT NULL REFERENCES mcp_servers(mcp_server_id),
  prompt_key              TEXT NOT NULL,
  argument_schema_jsonb   JSONB NOT NULL DEFAULT '{}'::jsonb,
  version                 TEXT NOT NULL DEFAULT '1.0.0',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_install_bindings (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  binding_id          TEXT NOT NULL UNIQUE,
  mcp_server_id       TEXT NOT NULL REFERENCES mcp_servers(mcp_server_id),
  tenant_id           TEXT NOT NULL,
  workspace_id        TEXT NOT NULL,
  connection_id       TEXT REFERENCES integration_connections(connection_id),
  allowed_tools_jsonb JSONB NOT NULL DEFAULT '[]'::jsonb,
  policy_id           TEXT,
  state               TEXT NOT NULL DEFAULT 'active',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_health_events (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  health_event_id   TEXT NOT NULL UNIQUE,
  binding_id        TEXT NOT NULL REFERENCES mcp_install_bindings(binding_id),
  tenant_id         TEXT NOT NULL,
  state             TEXT NOT NULL,
  latency_ms        INTEGER,
  cost_signal       NUMERIC(10,6),
  observed_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- Indexes for performance
-- ============================================================================

-- Tenant-scoped queries (most common)
CREATE INDEX IF NOT EXISTS idx_spine_entities_tenant ON spine_entities(tenant_id);
CREATE INDEX IF NOT EXISTS idx_spine_entities_tenant_type ON spine_entities(tenant_id, entity_type);
CREATE INDEX IF NOT EXISTS idx_spine_work_items_tenant ON spine_work_items(tenant_id);
CREATE INDEX IF NOT EXISTS idx_spine_work_items_tenant_state ON spine_work_items(tenant_id, state);
CREATE INDEX IF NOT EXISTS idx_spine_decisions_tenant ON spine_decisions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_spine_approvals_tenant ON spine_approvals(tenant_id);
CREATE INDEX IF NOT EXISTS idx_spine_notifications_recipient ON spine_notifications(tenant_id, recipient_id);
CREATE INDEX IF NOT EXISTS idx_memory_items_tenant ON memory_items(tenant_id);
CREATE INDEX IF NOT EXISTS idx_memory_items_tenant_type ON memory_items(tenant_id, memory_type);
CREATE INDEX IF NOT EXISTS idx_twin_profiles_tenant_user ON twin_profiles(tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_twin_sessions_profile ON twin_sessions(twin_profile_id);

-- Relationship graph traversal
CREATE INDEX IF NOT EXISTS idx_spine_relationships_from ON spine_relationships(from_entity_id);
CREATE INDEX IF NOT EXISTS idx_spine_relationships_to ON spine_relationships(to_entity_id);
CREATE INDEX IF NOT EXISTS idx_spine_relationships_type ON spine_relationships(relationship_type);

-- External identity lookup
CREATE INDEX IF NOT EXISTS idx_spine_external_identities_entity ON spine_external_identities(entity_id);
CREATE INDEX IF NOT EXISTS idx_spine_external_identities_connection ON spine_external_identities(connection_id, provider_object_type);

-- Events and audit
CREATE INDEX IF NOT EXISTS idx_spine_events_type ON spine_events(event_type);
CREATE INDEX IF NOT EXISTS idx_spine_events_occurred ON spine_events(occurred_at);
CREATE INDEX IF NOT EXISTS idx_spine_events_correlation ON spine_events(correlation_id);
CREATE INDEX IF NOT EXISTS idx_spine_events_idempotency ON spine_events(idempotency_key);
CREATE INDEX IF NOT EXISTS idx_spine_audit_log_tenant ON spine_audit_log(tenant_id);
CREATE INDEX IF NOT EXISTS idx_spine_audit_log_subject ON spine_audit_log(subject_type, subject_id);
CREATE INDEX IF NOT EXISTS idx_spine_audit_log_occurred ON spine_audit_log(occurred_at);

-- Event delivery pipeline
CREATE INDEX IF NOT EXISTS idx_spine_event_deliveries_state ON spine_event_deliveries(state, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_spine_event_deliveries_subscription ON spine_event_deliveries(subscription_id);

-- Sync pipeline
CREATE INDEX IF NOT EXISTS idx_sync_runs_connection ON sync_runs(connection_id);
CREATE INDEX IF NOT EXISTS idx_sync_mutations_state ON sync_mutations(state);
CREATE INDEX IF NOT EXISTS idx_sync_mutations_entity ON sync_mutations(entity_id);

-- Capabilities and governance
CREATE INDEX IF NOT EXISTS idx_capability_runs_tenant ON capability_runs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_capability_runs_state ON capability_runs(state);
CREATE INDEX IF NOT EXISTS idx_governance_policies_tenant ON governance_policies(tenant_id);

-- Memory and knowledge
CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_document ON knowledge_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_index_refs_chunk ON knowledge_index_refs(chunk_id);
CREATE INDEX IF NOT EXISTS idx_memory_promotion_state ON memory_promotion_queue(state);

-- Integration
CREATE INDEX IF NOT EXISTS idx_integration_connections_tenant ON integration_connections(tenant_id);
CREATE INDEX IF NOT EXISTS idx_integration_sync_cursors_connection ON integration_sync_cursors(connection_id);

-- Continuity
CREATE INDEX IF NOT EXISTS idx_continuity_runs_tenant ON continuity_runs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_continuity_runs_state ON continuity_runs(state);
CREATE INDEX IF NOT EXISTS idx_continuity_schedules_next ON continuity_schedules(next_run_at, state);

-- ============================================================================
-- Seed base schema modules
-- ============================================================================

INSERT INTO spine_schema_modules (schema_module_id, key, category, base_required, expansion_mode, owner_package, status) VALUES
  ('sm-identity', 'identity', 'base', true, 'closed', '@spineworkspace/spine-schema', 'active'),
  ('sm-entities', 'entities', 'base', true, 'closed', '@spineworkspace/spine-schema', 'active'),
  ('sm-relationships', 'relationships', 'base', true, 'closed', '@spineworkspace/spine-schema', 'active'),
  ('sm-work', 'work', 'base', true, 'closed', '@spineworkspace/spine-schema', 'active'),
  ('sm-governance', 'governance', 'base', true, 'closed', '@spineworkspace/spine-schema', 'active'),
  ('sm-memory', 'memory', 'base', true, 'closed', '@spineworkspace/spine-schema', 'active'),
  ('sm-events', 'events', 'base', true, 'closed', '@spineworkspace/spine-schema', 'active'),
  ('sm-integration', 'integration', 'base', true, 'closed', '@spineworkspace/spine-schema', 'active'),
  ('sm-projection', 'projection', 'base', true, 'additive', '@spineworkspace/spine-schema', 'active'),
  ('sm-marketplace', 'marketplace', 'base', true, 'additive', '@spineworkspace/spine-schema', 'active'),
  ('sm-continuity', 'continuity', 'base', true, 'additive', '@spineworkspace/spine-schema', 'active'),
  ('sm-knowledge', 'knowledge', 'base', true, 'additive', '@spineworkspace/spine-schema', 'active')
ON CONFLICT (key) DO NOTHING;

-- Seed base lifecycle definitions
INSERT INTO spine_lifecycle_definitions (lifecycle_definition_id, entity_type, key, initial_state, terminal_states_jsonb) VALUES
  ('lc-entity', 'spine_entities', 'entity_lifecycle', 'draft', '["active", "archived", "suppressed"]'),
  ('lc-work-item', 'spine_work_items', 'work_item_lifecycle', 'open', '["in_progress", "blocked", "completed", "cancelled"]'),
  ('lc-decision', 'spine_decisions', 'decision_lifecycle', 'pending', '["approved", "rejected", "expired", "withdrawn"]'),
  ('lc-approval', 'spine_approvals', 'approval_lifecycle', 'pending', '["approved", "rejected", "expired"]'),
  ('lc-connection', 'integration_connections', 'connection_lifecycle', 'pending', '["active", "error", "revoked", "expired"]'),
  ('lc-sync', 'sync_runs', 'sync_lifecycle', 'pending', '["running", "completed", "failed", "cancelled"]'),
  ('lc-capability-run', 'capability_runs', 'capability_run_lifecycle', 'pending', '["running", "completed", "failed", "cancelled"]'),
  ('lc-continuity', 'continuity_runs', 'continuity_lifecycle', 'active', '["paused", "completed", "failed", "cancelled"]')
ON CONFLICT (lifecycle_definition_id) DO NOTHING;

-- Seed base lifecycle transitions
INSERT INTO spine_lifecycle_transitions (transition_id, lifecycle_definition_id, from_state, to_state, requires_approval) VALUES
  ('lt-entity-draft-active', 'lc-entity', 'draft', 'active', false),
  ('lt-entity-active-archived', 'lc-entity', 'active', 'archived', true),
  ('lt-entity-active-suppressed', 'lc-entity', 'active', 'suppressed', true),
  ('lt-work-open-progress', 'lc-work-item', 'open', 'in_progress', false),
  ('lt-work-progress-completed', 'lc-work-item', 'in_progress', 'completed', false),
  ('lt-work-progress-blocked', 'lc-work-item', 'in_progress', 'blocked', false),
  ('lt-work-blocked-progress', 'lc-work-item', 'blocked', 'in_progress', false),
  ('lt-work-any-cancelled', 'lc-work-item', 'open', 'cancelled', true),
  ('lt-decision-pending-approved', 'lc-decision', 'pending', 'approved', true),
  ('lt-decision-pending-rejected', 'lc-decision', 'pending', 'rejected', true),
  ('lt-approval-pending-approved', 'lc-approval', 'pending', 'approved', true),
  ('lt-approval-pending-rejected', 'lc-approval', 'pending', 'rejected', true)
ON CONFLICT (transition_id) DO NOTHING;

-- Seed governance policies
INSERT INTO governance_policies (policy_id, tenant_id, key, scope, policy_jsonb, version, status) VALUES
  ('gp-default-approval', 'global', 'default_approval', 'global', '{"type": "approval", "description": "Default approval policy for spine mutations", "auto_approve_below": "low", "require_approval_above": "medium"}', 1, 'active'),
  ('gp-memory-promotion', 'global', 'memory_promotion', 'global', '{"type": "approval", "description": "All memory promotions require human approval", "auto_approve": false}', 1, 'active'),
  ('gp-connector-install', 'global', 'connector_installation', 'global', '{"type": "approval", "description": "Connector installations require admin approval", "required_role": "admin"}', 1, 'active')
ON CONFLICT (policy_id) DO NOTHING;

-- ============================================================================
-- Views for operational convenience
-- ============================================================================

-- Active entities by tenant and type
CREATE OR REPLACE VIEW v_spine_active_entities AS
SELECT entity_id, entity_type, canonical_key, name, tenant_id, workspace_id, lifecycle_state, version, created_at, updated_at
FROM spine_entities
WHERE status = 'active';

-- Pending approvals
CREATE OR REPLACE VIEW v_spine_pending_approvals AS
SELECT a.approval_id, a.tenant_id, a.decision_id, a.requested_by, a.risk_level, a.state, a.created_at,
       d.question, d.decision_type, d.confidence
FROM spine_approvals a
JOIN spine_decisions d ON a.decision_id = d.decision_id
WHERE a.state = 'pending';

-- Active sync state
CREATE OR REPLACE VIEW v_active_sync_state AS
SELECT sr.sync_run_id, sr.tenant_id, sr.connection_id, sr.object_type, sr.mode, sr.state,
       ic.connector_id, ic.health_state as connection_health
FROM sync_runs sr
JOIN integration_connections ic ON sr.connection_id = ic.connection_id
WHERE sr.state IN ('pending', 'running');

-- Memory summary by tenant
CREATE OR REPLACE VIEW v_memory_summary AS
SELECT tenant_id, memory_type, COUNT(*) as total,
       COUNT(*) FILTER (WHERE status = 'active') as active,
       COUNT(*) FILTER (WHERE created_at > now() - INTERVAL '7 days') as last_7_days
FROM memory_items
GROUP BY tenant_id, memory_type;
