-- =============================================================================
-- 082_spine_tenant_user_lifecycle.sql
--
-- SpineWorkspace — Complete Tenant-User Organizational Lifecycle Schema
--
-- Unifies the previously fragmented pieces (connector extensions, adaptive
-- workbenches, workbench tuner) into a single lifecycle model:
--
--   Tenant → Organization → Users → Roles → Business Domains
--     → App Categories → Entity Types → Canonical Tables → Events
--       → Projection Views
--
-- Three classification layers (from the App-Category Entity Domain Model):
--   Layer 1 — App Categories (entity sources): where entities come from
--   Layer 2 — Business Domains (classification): RBAC sensitivity key
--   Layer 3 — Lifecycle Stages (routing): how entities move through the org
--
-- Every frontend projection is a view on these tables, filtered by RBAC.
-- This migration extends the existing platform/spine schemas from 081.
-- =============================================================================

-- ─── Layer 2: Business Domains (Classification Registry) ────────────────────
-- Domains are NOT departments. A domain is a classification of entities.
-- Multiple departments can read from the same domain.

CREATE TABLE IF NOT EXISTS platform.business_domains (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL UNIQUE,
  sensitivity           TEXT NOT NULL
                        CHECK (sensitivity IN ('public', 'internal', 'restricted', 'confidential')),
  description           TEXT,
  sort_order            INTEGER NOT NULL DEFAULT 0,
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'disabled')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ─── Layer 1: App Categories (Entity Source Registry) ───────────────────────
-- An app category is the type of tool the entity originates from.
-- Every connector is classified into exactly one primary app category.

CREATE TABLE IF NOT EXISTS platform.app_categories (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL UNIQUE,
  business_domain_id    TEXT NOT NULL REFERENCES platform.business_domains(id),
  description           TEXT,
  primary_app_examples  TEXT[] NOT NULL DEFAULT '{}',
  sort_order            INTEGER NOT NULL DEFAULT 0,
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'disabled')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS app_categories_domain_idx
  ON platform.app_categories (business_domain_id);

-- ─── Domain Entity Types: what each app category produces ───────────────────
-- Maps app categories to the entity types they source and the canonical
-- tables those entities write into.

CREATE TABLE IF NOT EXISTS platform.domain_entity_types (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_category_id       TEXT NOT NULL REFERENCES platform.app_categories(id),
  business_domain_id    TEXT NOT NULL REFERENCES platform.business_domains(id),
  entity_type           TEXT NOT NULL,
  canonical_table       TEXT NOT NULL,
  description           TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (app_category_id, entity_type)
);

CREATE INDEX IF NOT EXISTS domain_entity_types_domain_idx
  ON platform.domain_entity_types (business_domain_id);
CREATE INDEX IF NOT EXISTS domain_entity_types_category_idx
  ON platform.domain_entity_types (app_category_id);

-- ─── Domain Event Types: lifecycle events each domain emits ─────────────────

CREATE TABLE IF NOT EXISTS platform.domain_event_types (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  app_category_id       TEXT NOT NULL REFERENCES platform.app_categories(id),
  business_domain_id    TEXT NOT NULL REFERENCES platform.business_domains(id),
  event_type            TEXT NOT NULL,
  entity_type           TEXT NOT NULL,
  description           TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (app_category_id, event_type)
);

CREATE INDEX IF NOT EXISTS domain_event_types_domain_idx
  ON platform.domain_event_types (business_domain_id);

-- ─── Layer 3: Lifecycle Stages ──────────────────────────────────────────────
-- The lifecycle stage is the routing key. Determines which pipeline
-- handlers process the entity and which workbench sections render it.

CREATE TABLE IF NOT EXISTS platform.lifecycle_stages (
  id                    TEXT PRIMARY KEY,
  business_domain_id    TEXT NOT NULL REFERENCES platform.business_domains(id),
  name                  TEXT NOT NULL,
  sort_order            INTEGER NOT NULL DEFAULT 0,
  terminal              BOOLEAN NOT NULL DEFAULT false,
  description           TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS lifecycle_stages_domain_idx
  ON platform.lifecycle_stages (business_domain_id);

-- ─── Organizational Roles (domain-aware, not generic) ───────────────────────
-- Roles from the PDF: CEO, CRO, CFO, CPO, CTO, COO, Sales Rep,
-- Sales Manager, RevOps, CS Manager, HR Manager, HR Director,
-- Product Manager, Engineering Manager, etc.

CREATE TABLE IF NOT EXISTS platform.org_roles (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL UNIQUE,
  category              TEXT NOT NULL
                        CHECK (category IN ('executive', 'management', 'operational', 'platform')),
  description           TEXT,
  is_system_role        BOOLEAN NOT NULL DEFAULT false,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ─── Domain Role Access Matrix (RBAC per business domain) ───────────────────
-- Maps which roles get full read, partial read, or write access
-- to each business domain, with optional field restrictions.

CREATE TABLE IF NOT EXISTS platform.domain_role_access (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_domain_id    TEXT NOT NULL REFERENCES platform.business_domains(id),
  org_role_id           TEXT NOT NULL REFERENCES platform.org_roles(id),
  access_level          TEXT NOT NULL
                        CHECK (access_level IN ('full_read', 'partial_read', 'write', 'no_access')),
  field_restrictions    JSONB NOT NULL DEFAULT '[]'::jsonb,
  conditions            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (business_domain_id, org_role_id)
);

CREATE INDEX IF NOT EXISTS domain_role_access_role_idx
  ON platform.domain_role_access (org_role_id);
CREATE INDEX IF NOT EXISTS domain_role_access_domain_idx
  ON platform.domain_role_access (business_domain_id);

-- ─── Tenant Users (full lifecycle) ──────────────────────────────────────────
-- Extends the basic tenant concept with organizational lifecycle states.
-- Every user has a lifecycle: invited → onboarding → active → suspended → offboarded

CREATE TABLE IF NOT EXISTS platform.tenant_users (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  external_user_id      TEXT,
  email                 TEXT NOT NULL,
  name                  TEXT,
  avatar_url            TEXT,
  org_role_id           TEXT REFERENCES platform.org_roles(id),
  department            TEXT,
  title                 TEXT,
  seniority             TEXT
                        CHECK (seniority IS NULL OR seniority IN ('ic', 'lead', 'manager', 'director', 'vp', 'c_level', 'founder')),
  lifecycle_state       TEXT NOT NULL DEFAULT 'invited'
                        CHECK (lifecycle_state IN ('invited', 'onboarding', 'active', 'suspended', 'offboarded')),
  timezone              TEXT,
  locale                TEXT DEFAULT 'en',
  last_active_at        TIMESTAMPTZ,
  onboarded_at          TIMESTAMPTZ,
  suspended_at          TIMESTAMPTZ,
  offboarded_at         TIMESTAMPTZ,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email)
);

CREATE INDEX IF NOT EXISTS tenant_users_tenant_state_idx
  ON platform.tenant_users (tenant_id, lifecycle_state);
CREATE INDEX IF NOT EXISTS tenant_users_external_idx
  ON platform.tenant_users (external_user_id) WHERE external_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tenant_users_role_idx
  ON platform.tenant_users (org_role_id) WHERE org_role_id IS NOT NULL;

-- ─── User Role Assignments (many-to-many, auditable) ────────────────────────
-- A user can hold multiple roles (e.g., CEO + Founder + Sales Manager).

CREATE TABLE IF NOT EXISTS platform.user_role_assignments (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  user_id               UUID NOT NULL REFERENCES platform.tenant_users(id) ON DELETE CASCADE,
  org_role_id           TEXT NOT NULL REFERENCES platform.org_roles(id),
  is_primary            BOOLEAN NOT NULL DEFAULT false,
  granted_by            TEXT,
  granted_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at            TIMESTAMPTZ,
  UNIQUE (tenant_id, user_id, org_role_id)
);

CREATE INDEX IF NOT EXISTS user_role_assignments_user_idx
  ON platform.user_role_assignments (user_id) WHERE revoked_at IS NULL;

-- ─── Tenant App Category Activations ────────────────────────────────────────
-- Which app categories a tenant has activated (via installed connectors).
-- This drives which entity types and business domains are available.

CREATE TABLE IF NOT EXISTS platform.tenant_app_categories (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  app_category_id       TEXT NOT NULL REFERENCES platform.app_categories(id),
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('pending', 'active', 'disabled')),
  activated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  connector_count       INTEGER NOT NULL DEFAULT 0,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (tenant_id, app_category_id)
);

CREATE INDEX IF NOT EXISTS tenant_app_categories_tenant_idx
  ON platform.tenant_app_categories (tenant_id, status);

-- ─── Tenant Business Domains (derived from activated app categories) ────────
-- Which business domains are active for a tenant. Auto-derived from
-- tenant_app_categories but can be manually adjusted.

CREATE TABLE IF NOT EXISTS platform.tenant_business_domains (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  business_domain_id    TEXT NOT NULL REFERENCES platform.business_domains(id),
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('pending', 'active', 'disabled')),
  activated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  entity_count          INTEGER NOT NULL DEFAULT 0,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (tenant_id, business_domain_id)
);

CREATE INDEX IF NOT EXISTS tenant_business_domains_tenant_idx
  ON platform.tenant_business_domains (tenant_id, status);

-- ─── Connector-to-Category Binding ──────────────────────────────────────────
-- Maps each installed connector to its primary app category.
-- Uses the existing platform.connector_connections table.

CREATE TABLE IF NOT EXISTS platform.connector_category_bindings (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  connection_id         UUID NOT NULL REFERENCES platform.connector_connections(id) ON DELETE CASCADE,
  app_category_id       TEXT NOT NULL REFERENCES platform.app_categories(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (connection_id)
);

-- ─── User Domain Access (computed RBAC projection) ──────────────────────────
-- Materialized view of what each user can access based on their roles.
-- Refreshed when roles or domain activations change.

CREATE TABLE IF NOT EXISTS platform.user_domain_access (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  user_id               UUID NOT NULL REFERENCES platform.tenant_users(id) ON DELETE CASCADE,
  business_domain_id    TEXT NOT NULL REFERENCES platform.business_domains(id),
  access_level          TEXT NOT NULL
                        CHECK (access_level IN ('full_read', 'partial_read', 'write', 'no_access')),
  field_restrictions    JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_role_id        TEXT NOT NULL REFERENCES platform.org_roles(id),
  computed_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, business_domain_id, source_role_id)
);

CREATE INDEX IF NOT EXISTS user_domain_access_user_idx
  ON platform.user_domain_access (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS user_domain_access_domain_idx
  ON platform.user_domain_access (business_domain_id);

-- ─── Entity Lifecycle Events (state machine audit trail) ────────────────────
-- Records every lifecycle transition for entities in the Spine.

CREATE TABLE IF NOT EXISTS spine.entity_lifecycle_events (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL,
  entity_canonical_id   TEXT NOT NULL,
  entity_type           TEXT NOT NULL,
  business_domain_id    TEXT NOT NULL,
  from_stage            TEXT,
  to_stage              TEXT NOT NULL,
  event_type            TEXT NOT NULL,
  actor_type            TEXT NOT NULL DEFAULT 'system',
  actor_id              TEXT,
  evidence_refs         JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS entity_lifecycle_events_entity_idx
  ON spine.entity_lifecycle_events (tenant_id, entity_canonical_id);
CREATE INDEX IF NOT EXISTS entity_lifecycle_events_domain_idx
  ON spine.entity_lifecycle_events (tenant_id, business_domain_id, created_at DESC);

-- ─── Entity Domain Classification ──────────────────────────────────────────
-- Maps each spine entity to its business domain and current lifecycle stage.
-- This is the routing table that connects spine.entities → business domains.

CREATE TABLE IF NOT EXISTS spine.entity_domain_classification (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             TEXT NOT NULL,
  entity_canonical_id   TEXT NOT NULL,
  entity_type           TEXT NOT NULL,
  business_domain_id    TEXT NOT NULL,
  app_category_id       TEXT,
  lifecycle_stage_id    TEXT,
  source_connector_id   UUID,
  classified_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, entity_canonical_id)
);

CREATE INDEX IF NOT EXISTS entity_domain_class_tenant_domain_idx
  ON spine.entity_domain_classification (tenant_id, business_domain_id);
CREATE INDEX IF NOT EXISTS entity_domain_class_category_idx
  ON spine.entity_domain_classification (app_category_id) WHERE app_category_id IS NOT NULL;

-- ─── Domain Workbench Bindings ──────────────────────────────────────────────
-- Maps business domains to workbench definitions, completing the chain
-- from domain classification to frontend projection.

CREATE TABLE IF NOT EXISTS product.domain_workbench_bindings (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_domain_id    TEXT NOT NULL,
  workbench_key         TEXT NOT NULL,
  entity_types          TEXT[] NOT NULL DEFAULT '{}',
  capability_keys       TEXT[] NOT NULL DEFAULT '{}',
  widget_ids            TEXT[] NOT NULL DEFAULT '{}',
  sort_order            INTEGER NOT NULL DEFAULT 0,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (business_domain_id, workbench_key)
);

-- ═══════════════════════════════════════════════════════════════════════════════
-- PROJECTION VIEWS — RBAC-filtered read surfaces for the frontend
-- ═══════════════════════════════════════════════════════════════════════════════

-- User's accessible entities: filters spine.entities by domain RBAC
CREATE OR REPLACE VIEW spine.user_accessible_entities AS
SELECT
  e.canonical_id,
  e.entity_type,
  e.tenant_id,
  e.name,
  e.status,
  e.domain,
  e.data,
  e.metadata,
  e.provenance,
  e.valid_from,
  edc.business_domain_id,
  edc.lifecycle_stage_id,
  edc.app_category_id,
  bd.name AS domain_name,
  bd.sensitivity AS domain_sensitivity,
  uda.user_id,
  uda.access_level,
  uda.field_restrictions
FROM spine.current_entities e
JOIN spine.entity_domain_classification edc
  ON edc.tenant_id = e.tenant_id
  AND edc.entity_canonical_id = e.canonical_id
JOIN platform.business_domains bd
  ON bd.id = edc.business_domain_id
JOIN platform.user_domain_access uda
  ON uda.tenant_id = e.tenant_id
  AND uda.business_domain_id = edc.business_domain_id
WHERE uda.access_level != 'no_access';

-- Tenant lifecycle overview: summary of org lifecycle state
CREATE OR REPLACE VIEW product.tenant_lifecycle_overview AS
SELECT
  t.id AS tenant_id,
  t.name AS tenant_name,
  t.status AS tenant_status,
  tc.role,
  tc.department,
  tc.industry,
  tc.organization_type,
  tc.onboarding_state,
  tc.schema_version,
  (SELECT count(*) FROM platform.tenant_users tu
   WHERE tu.tenant_id = t.id AND tu.lifecycle_state = 'active') AS active_users,
  (SELECT count(*) FROM platform.tenant_users tu
   WHERE tu.tenant_id = t.id AND tu.lifecycle_state = 'invited') AS invited_users,
  (SELECT count(*) FROM platform.tenant_app_categories tac
   WHERE tac.tenant_id = t.id AND tac.status = 'active') AS active_categories,
  (SELECT count(*) FROM platform.tenant_business_domains tbd
   WHERE tbd.tenant_id = t.id AND tbd.status = 'active') AS active_domains,
  (SELECT count(*) FROM platform.connector_connections cc
   WHERE cc.tenant_id = t.id AND cc.status IN ('connected', 'syncing', 'healthy')) AS active_connections,
  (SELECT count(*) FROM spine.current_entities ce
   WHERE ce.tenant_id = t.id) AS total_entities
FROM platform.tenants t
LEFT JOIN platform.tenant_config tc ON tc.tenant_id = t.id;

-- User lifecycle summary: what each user can see and do
CREATE OR REPLACE VIEW product.user_lifecycle_summary AS
SELECT
  tu.id AS user_id,
  tu.tenant_id,
  tu.email,
  tu.name,
  tu.lifecycle_state,
  tu.department,
  tu.title,
  tu.seniority,
  tu.org_role_id AS primary_role_id,
  r.name AS primary_role_name,
  r.category AS role_category,
  tu.last_active_at,
  tu.onboarded_at,
  (SELECT array_agg(DISTINCT uda.business_domain_id)
   FROM platform.user_domain_access uda
   WHERE uda.user_id = tu.id AND uda.access_level != 'no_access') AS accessible_domains,
  (SELECT array_agg(DISTINCT uda.business_domain_id)
   FROM platform.user_domain_access uda
   WHERE uda.user_id = tu.id AND uda.access_level = 'write') AS writable_domains,
  (SELECT count(DISTINCT ura.org_role_id)
   FROM platform.user_role_assignments ura
   WHERE ura.user_id = tu.id AND ura.revoked_at IS NULL) AS role_count
FROM platform.tenant_users tu
LEFT JOIN platform.org_roles r ON r.id = tu.org_role_id;

-- Domain entity summary: per-domain entity counts and status
CREATE OR REPLACE VIEW product.domain_entity_summary AS
SELECT
  edc.tenant_id,
  edc.business_domain_id,
  bd.name AS domain_name,
  bd.sensitivity,
  edc.entity_type,
  count(*) AS entity_count,
  count(*) FILTER (WHERE e.status = 'active') AS active_count,
  max(e.valid_from) AS latest_entity_at
FROM spine.entity_domain_classification edc
JOIN spine.current_entities e
  ON e.tenant_id = edc.tenant_id
  AND e.canonical_id = edc.entity_canonical_id
JOIN platform.business_domains bd
  ON bd.id = edc.business_domain_id
GROUP BY edc.tenant_id, edc.business_domain_id, bd.name, bd.sensitivity, edc.entity_type;

-- App category activation summary
CREATE OR REPLACE VIEW product.app_category_summary AS
SELECT
  tac.tenant_id,
  ac.id AS app_category_id,
  ac.name AS category_name,
  bd.id AS business_domain_id,
  bd.name AS domain_name,
  tac.status,
  tac.connector_count,
  tac.activated_at,
  (SELECT count(*) FROM platform.domain_entity_types det
   WHERE det.app_category_id = ac.id) AS entity_type_count
FROM platform.tenant_app_categories tac
JOIN platform.app_categories ac ON ac.id = tac.app_category_id
JOIN platform.business_domains bd ON bd.id = ac.business_domain_id;

-- ─── Helper function: recompute user domain access ─────────────────────────
-- Called when roles or domain activations change.

CREATE OR REPLACE FUNCTION platform.recompute_user_domain_access(
  p_tenant_id TEXT,
  p_user_id UUID
) RETURNS void AS $$
BEGIN
  DELETE FROM platform.user_domain_access
  WHERE tenant_id = p_tenant_id AND user_id = p_user_id;

  INSERT INTO platform.user_domain_access
    (tenant_id, user_id, business_domain_id, access_level, field_restrictions, source_role_id)
  SELECT DISTINCT ON (tbd.business_domain_id, ura.org_role_id)
    p_tenant_id,
    p_user_id,
    tbd.business_domain_id,
    dra.access_level,
    dra.field_restrictions,
    ura.org_role_id
  FROM platform.user_role_assignments ura
  JOIN platform.domain_role_access dra ON dra.org_role_id = ura.org_role_id
  JOIN platform.tenant_business_domains tbd
    ON tbd.tenant_id = p_tenant_id
    AND tbd.business_domain_id = dra.business_domain_id
    AND tbd.status = 'active'
  WHERE ura.tenant_id = p_tenant_id
    AND ura.user_id = p_user_id
    AND ura.revoked_at IS NULL
    AND dra.access_level != 'no_access';
END;
$$ LANGUAGE plpgsql;

-- ─── Helper function: activate app category for tenant ─────────────────────
-- When a connector is installed, this activates the app category and
-- its associated business domain for the tenant.

CREATE OR REPLACE FUNCTION platform.activate_app_category(
  p_tenant_id TEXT,
  p_app_category_id TEXT
) RETURNS void AS $$
DECLARE
  v_domain_id TEXT;
BEGIN
  SELECT business_domain_id INTO v_domain_id
  FROM platform.app_categories
  WHERE id = p_app_category_id;

  INSERT INTO platform.tenant_app_categories (tenant_id, app_category_id, status, connector_count)
  VALUES (p_tenant_id, p_app_category_id, 'active', 1)
  ON CONFLICT (tenant_id, app_category_id)
  DO UPDATE SET connector_count = platform.tenant_app_categories.connector_count + 1,
                status = 'active',
                activated_at = now();

  INSERT INTO platform.tenant_business_domains (tenant_id, business_domain_id, status)
  VALUES (p_tenant_id, v_domain_id, 'active')
  ON CONFLICT (tenant_id, business_domain_id) DO NOTHING;
END;
$$ LANGUAGE plpgsql;
