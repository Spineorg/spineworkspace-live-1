-- =============================================================================
-- 081_operational_definitions.sql
-- Operational definitions, governance rules, and memory categories
-- Targets: Cloudflare D1
-- Extends: 080_canonical_spine_entities.sql
-- =============================================================================

-- ─── 1. OPERATIONAL DEFINITIONS ─────────────────────────────────────────────
-- Stores the operational definition for each canonical entity type.
-- The ontology concept is stable. The definition adapts.

CREATE TABLE IF NOT EXISTS spine_operational_definitions (
    id                  TEXT PRIMARY KEY,           -- UUID v4
    tenant_id           TEXT NOT NULL,              -- Tenant isolation (NULL = global/default)
    canonical_type      TEXT NOT NULL,              -- Root concept: 'Organization', 'Person', etc.
    context_key         TEXT NOT NULL,              -- Industry or department key: 'saas', 'healthcare', 'CUSTOMER_SUCCESS'
    context_type        TEXT NOT NULL,              -- 'industry' or 'department'

    name                TEXT NOT NULL,              -- Human-readable name
    description         TEXT NOT NULL,              -- Description

    -- Operational configuration
    fields_json         TEXT NOT NULL DEFAULT '[]', -- JSON array of fields
    relationships_json  TEXT NOT NULL DEFAULT '[]', -- JSON array of relationship patterns
    connector_mappings_json TEXT NOT NULL DEFAULT '[]', -- JSON array of connector mappings
    governance_rules_json  TEXT NOT NULL DEFAULT '[]', -- JSON array of governance rules
    memory_categories_json TEXT NOT NULL DEFAULT '[]', -- JSON array of memory categories
    projection_fields_json TEXT NOT NULL DEFAULT '[]', -- JSON array of projection fields

    -- Temporal
    valid_from          INTEGER NOT NULL,           -- Unix timestamp
    valid_until         INTEGER,                    -- NULL = current
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);

-- Index: tenant + canonical_type + context lookup
CREATE INDEX IF NOT EXISTS idx_spine_op_def_tenant_type_context
    ON spine_operational_definitions(tenant_id, canonical_type, context_key)
    WHERE valid_until IS NULL;

-- Index: global definitions (no tenant)
CREATE INDEX IF NOT EXISTS idx_spine_op_def_global
    ON spine_operational_definitions(canonical_type, context_key)
    WHERE tenant_id IS NULL AND valid_until IS NULL;

-- ─── 2. TENANT OPERATIONAL PROFILES ─────────────────────────────────────────
-- Each tenant's resolved operational profile.
-- This is what the adaptive resolver produces and the bridge persists.

CREATE TABLE IF NOT EXISTS spine_tenant_profiles (
    tenant_id           TEXT PRIMARY KEY,           -- Tenant isolation

    -- Resolved profile
    domains             TEXT NOT NULL DEFAULT '[]', -- JSON: active domains
    entity_types        TEXT NOT NULL DEFAULT '[]', -- JSON: canonical entity types
    signal_types        TEXT NOT NULL DEFAULT '[]', -- JSON: signal types
    memory_categories   TEXT NOT NULL DEFAULT '[]', -- JSON: memory category names
    connector_priorities TEXT NOT NULL DEFAULT '[]',-- JSON: connector priorities
    governance_defaults TEXT NOT NULL DEFAULT '{}', -- JSON: { autoPromote, requiresApproval }

    -- Identity
    identity_complete   INTEGER DEFAULT 0,          -- 0=false, 1=true
    role                TEXT,
    department          TEXT,
    industry            TEXT,

    -- Governance mode
    governance_mode     TEXT DEFAULT 'standard',    -- 'standard', 'strict', 'lenient'

    -- Temporal
    resolved_at         INTEGER NOT NULL,           -- When this profile was last resolved
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);

-- Index: industry for tenant lookup
CREATE INDEX IF NOT EXISTS idx_spine_tenant_profiles_industry
    ON spine_tenant_profiles(industry);

-- Index: department for tenant lookup
CREATE INDEX IF NOT EXISTS idx_spine_tenant_profiles_department
    ON spine_tenant_profiles(department);

-- ─── 3. GOVERNANCE RULES ────────────────────────────────────────────────────
-- Fine-grained governance rules per tenant.
-- These override the operational definition defaults.

CREATE TABLE IF NOT EXISTS spine_governance_rules (
    id                  TEXT PRIMARY KEY,           -- UUID v4
    tenant_id           TEXT NOT NULL,              -- Tenant isolation

    -- What this rule applies to
    entity_type         TEXT NOT NULL,              -- 'Organization', 'Person', etc.
    trigger             TEXT NOT NULL,              -- 'create', 'update', 'delete', 'promote', 'execute'

    -- Governance level
    level               TEXT NOT NULL,              -- 'none', 'audit', 'approval', 'strict_approval'

    -- Requirements
    evidence_required   TEXT NOT NULL DEFAULT '[]', -- JSON array of evidence types
    approvers           TEXT NOT NULL DEFAULT '[]', -- JSON array of approver roles
    audit_fields        TEXT NOT NULL DEFAULT '[]', -- JSON array of fields to audit

    -- Temporal
    valid_from          INTEGER NOT NULL,
    valid_until         INTEGER,                    -- NULL = current
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);

-- Index: tenant + entity + trigger lookup
CREATE INDEX IF NOT EXISTS idx_spine_gov_tenant_entity_trigger
    ON spine_governance_rules(tenant_id, entity_type, trigger)
    WHERE valid_until IS NULL;

-- ─── 4. MEMORY CATEGORY CONFIG ──────────────────────────────────────────────
-- Memory configuration per tenant per category.
-- Governs TTL, auto-promotion, and access scope.

CREATE TABLE IF NOT EXISTS spine_memory_categories (
    id                  TEXT PRIMARY KEY,           -- UUID v4
    tenant_id           TEXT NOT NULL,              -- Tenant isolation

    -- Category definition
    category_name       TEXT NOT NULL,              -- e.g., 'account_context', 'risk', 'deal_context'
    category_type       TEXT NOT NULL,              -- 'entity', 'domain', 'global'
    entity_type         TEXT,                       -- Which entity type this category applies to

    -- Memory lifecycle
    ttl_seconds         INTEGER,                    -- null = persistent
    auto_promote        INTEGER DEFAULT 0,          -- 0=false, 1=true
    promotion_governance TEXT DEFAULT 'none',       -- 'none', 'approval', 'strict_approval'

    -- Access
    access_scope        TEXT DEFAULT 'org',         -- 'personal', 'team', 'org', 'public'
    indexed             INTEGER DEFAULT 1,          -- 0=false, 1=true

    -- Temporal
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);

-- Index: tenant + category lookup
CREATE INDEX IF NOT EXISTS idx_spine_mem_cat_tenant_category
    ON spine_memory_categories(tenant_id, category_name);

-- Index: entity type for category lookup
CREATE INDEX IF NOT EXISTS idx_spine_mem_cat_entity
    ON spine_memory_categories(entity_type)
    WHERE entity_type IS NOT NULL;

-- ─── 5. PROJECTION CONFIGS ──────────────────────────────────────────────────
-- Projection configuration per tenant per role.
-- Defines what each role sees in the workbench.

CREATE TABLE IF NOT EXISTS spine_projection_configs (
    id                  TEXT PRIMARY KEY,           -- UUID v4
    tenant_id           TEXT NOT NULL,              -- Tenant isolation

    -- Projection identity
    projection_name     TEXT NOT NULL,              -- e.g., 'executive', 'csm', 'support'
    role_filter         TEXT NOT NULL,              -- Role pattern this projection serves
    department_filter   TEXT,                       -- Optional department filter

    -- Projection definition
    entity_types        TEXT NOT NULL DEFAULT '[]', -- JSON: entity types to include
    relationship_types  TEXT NOT NULL DEFAULT '[]', -- JSON: relationship types to traverse
    fields              TEXT NOT NULL DEFAULT '[]', -- JSON: field configurations
    filters_json        TEXT NOT NULL DEFAULT '{}', -- JSON: default filters
    sort_json           TEXT NOT NULL DEFAULT '{}', -- JSON: default sort order

    -- UI hints
    view_mode           TEXT DEFAULT 'list',        -- 'list', 'kanban', 'timeline', 'dashboard'
    dashboard_layout    TEXT DEFAULT '{}',          -- JSON: dashboard configuration

    -- Temporal
    valid_from          INTEGER NOT NULL,
    valid_until         INTEGER,                    -- NULL = current
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);

-- Index: tenant + projection lookup
CREATE INDEX IF NOT EXISTS idx_spine_proj_tenant_name
    ON spine_projection_configs(tenant_id, projection_name)
    WHERE valid_until IS NULL;

-- ─── 6. CONNECTOR CAPABILITIES ──────────────────────────────────────────────
-- Maps connector capabilities to entity types and operations.
-- Drives capability-based access control and feature enablement.

CREATE TABLE IF NOT EXISTS spine_connector_capabilities (
    id                  TEXT PRIMARY KEY,           -- UUID v4
    tenant_id           TEXT NOT NULL,              -- Tenant isolation
    connector_id        TEXT NOT NULL,              -- Reference to connector

    -- Capability definition
    capability_name     TEXT NOT NULL,              -- e.g., 'read_accounts', 'write_contacts'
    supported_entities  TEXT NOT NULL DEFAULT '[]', -- JSON: entity types this capability supports
    supported_operations TEXT NOT NULL DEFAULT '[]',-- JSON: operations (create, read, update, delete)
    supported_fields    TEXT NOT NULL DEFAULT '[]', -- JSON: fields this capability can access

    -- Governance
    requires_approval   INTEGER DEFAULT 0,          -- 0=false, 1=true
    approval_roles      TEXT NOT NULL DEFAULT '[]', -- JSON: who can approve

    -- Temporal
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
);

-- Index: tenant + connector lookup
CREATE INDEX IF NOT EXISTS idx_spine_conn_cap_tenant_connector
    ON spine_connector_capabilities(tenant_id, connector_id);

-- Index: capability lookup
CREATE INDEX IF NOT EXISTS idx_spine_conn_cap_capability
    ON spine_connector_capabilities(capability_name);

-- ─── 7. SEED: DEFAULT OPERATIONAL DEFINITIONS ───────────────────────────────
-- Seed global operational definitions for common contexts.

INSERT OR IGNORE INTO spine_operational_definitions (
    id, tenant_id, canonical_type, context_key, context_type,
    name, description, fields_json, relationships_json, connector_mappings_json,
    governance_rules_json, memory_categories_json, projection_fields_json,
    valid_from, created_at, updated_at
) VALUES
(
    'opdef_saas_org_001',
    NULL,
    'Organization',
    'saas',
    'industry',
    'SaaS Company',
    'Subscription-based software company',
    '[]',
    '[]',
    '[]',
    '[]',
    '[]',
    '[]',
    strftime('%s', 'now'),
    strftime('%s', 'now'),
    strftime('%s', 'now')
),
(
    'opdef_healthcare_org_001',
    NULL,
    'Organization',
    'healthcare',
    'industry',
    'Healthcare Organization',
    'Hospital, clinic, or healthcare provider',
    '[]',
    '[]',
    '[]',
    '[]',
    '[]',
    '[]',
    strftime('%s', 'now'),
    strftime('%s', 'now'),
    strftime('%s', 'now')
),
(
    'opdef_cs_person_001',
    NULL,
    'Person',
    'CUSTOMER_SUCCESS',
    'department',
    'Customer Contact',
    'External contact at a customer organization',
    '[]',
    '[]',
    '[]',
    '[]',
    '[]',
    '[]',
    strftime('%s', 'now'),
    strftime('%s', 'now'),
    strftime('%s', 'now')
),
(
    'opdef_eng_person_001',
    NULL,
    'Person',
    'PRODUCT_ENGINEERING',
    'department',
    'Team Member',
    'Engineering or product team member',
    '[]',
    '[]',
    '[]',
    '[]',
    '[]',
    '[]',
    strftime('%s', 'now'),
    strftime('%s', 'now'),
    strftime('%s', 'now')
);
