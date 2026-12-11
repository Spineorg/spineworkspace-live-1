-- ============================================================================
-- 044_canonical_spine_neon_port.sql
-- Canonical Spine: Neon PostgreSQL port of the D1 schema (080)
-- ============================================================================
-- This migration creates the canonical Spine tables in Neon PostgreSQL,
-- matching the D1 schema at sql-migrations/080_canonical_spine_entities.sql.
--
-- CRITICAL: This is the canonical SSOT. D1 (spineworkspace-canonical-spine)
-- is the edge cache, NOT the canonical store. The Pipeline MUST write here.
--
-- Owner: Platform backend (Pipeline service)
-- Enforced by: Boundary rule R8 — Pipeline writes canonical entities to Neon, not D1.
-- ============================================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ─── 1. CANONICAL ENTITY TABLE ──────────────────────────────────────────────
-- Every real-world thing the platform operates on lives here.
-- One row per entity version. Append-only (never UPDATE, always INSERT new version).

CREATE TABLE IF NOT EXISTS spine_entities (
    -- Identity
    id              TEXT PRIMARY KEY,           -- UUID v4, assigned by pipeline
    canonical_id    TEXT NOT NULL,              -- Stable identity; survives merges
    entity_type     TEXT NOT NULL,              -- Root concept: 'Organization', 'Person', 'Project', etc.
    tenant_id       TEXT NOT NULL,              -- Tenant isolation (RLS enforced)
    version         INTEGER NOT NULL DEFAULT 1, -- Append-only version counter

    -- Core typed fields (common across all entities, indexed for queries)
    name            TEXT,                       -- Human-readable name
    status          TEXT DEFAULT 'active',      -- Lifecycle: draft, active, archived, deleted
    schema_version  TEXT DEFAULT '1',           -- Which ontology version this entity conforms to

    -- Domain-specific typed fields (nullable, populated when relevant)
    domain          TEXT,                       -- Business domain: SALES, CS, FINANCE, etc.
    industry        TEXT,                       -- Industry vertical: saas, fintech, healthcare, etc.
    role            TEXT,                       -- For Person entities: role/seniority
    department      TEXT,                       -- For Person/Team entities: department

    -- Business payload (provider-specific attributes, not queryable by field)
    payload         TEXT NOT NULL DEFAULT '{}', -- JSONB in Neon: provider-specific data

    -- Provenance
    source_connector TEXT,                      -- Which connector produced this entity
    source_record_id TEXT,                      -- Original ID in the source system
    evidence_refs   TEXT DEFAULT '[]',          -- JSON array of evidence IDs

    -- Temporal
    valid_from      INTEGER NOT NULL,           -- Unix timestamp: when this version became current
    valid_until     INTEGER,                    -- NULL = current version
    created_at      INTEGER NOT NULL,           -- Unix timestamp
    updated_at      INTEGER NOT NULL            -- Unix timestamp
);

-- Indexes: tenant + canonical_id for entity resolution
CREATE INDEX IF NOT EXISTS idx_spine_entities_tenant_canonical
    ON spine_entities(tenant_id, canonical_id);

-- Index: tenant + entity_type for domain queries
CREATE INDEX IF NOT EXISTS idx_spine_entities_tenant_type
    ON spine_entities(tenant_id, entity_type);

-- Index: tenant + entity_type + version for time-travel queries
CREATE INDEX IF NOT EXISTS idx_spine_entities_tenant_type_version
    ON spine_entities(tenant_id, entity_type, canonical_id, version);

-- Index: current versions only (valid_until IS NULL)
CREATE INDEX IF NOT EXISTS idx_spine_entities_current
    ON spine_entities(tenant_id, entity_type, canonical_id)
    WHERE valid_until IS NULL;

-- Index: status for lifecycle queries
CREATE INDEX IF NOT EXISTS idx_spine_entities_status
    ON spine_entities(tenant_id, status);

-- Index: domain for cross-entity domain queries
CREATE INDEX IF NOT EXISTS idx_spine_entities_domain
    ON spine_entities(tenant_id, domain)
    WHERE domain IS NOT NULL;

-- ─── 2. RELATIONSHIP GRAPH ──────────────────────────────────────────────────
-- Typed, directed edges between entities.
-- This is the connective tissue that makes the Spine operational.

CREATE TABLE IF NOT EXISTS spine_relationships (
    id              TEXT PRIMARY KEY,           -- UUID v4
    tenant_id       TEXT NOT NULL,              -- Tenant isolation

    -- Edge endpoints
    from_canonical_id TEXT NOT NULL,            -- Source entity canonical_id
    from_type       TEXT NOT NULL,              -- Source entity type
    to_canonical_id TEXT NOT NULL,              -- Target entity canonical_id
    to_type         TEXT NOT NULL,              -- Target entity type

    -- Edge metadata
    relation_type   TEXT NOT NULL,              -- 'owns', 'belongs_to', 'depends_on', etc.
    metadata        TEXT NOT NULL DEFAULT '{}', -- JSON: { weight, confidence, start_date, end_date }

    -- Temporal
    valid_from      INTEGER NOT NULL,           -- Unix timestamp
    valid_until     INTEGER,                    -- NULL = current relationship
    created_at      INTEGER NOT NULL            -- Unix timestamp
);

-- Index: from entity (outgoing edges)
CREATE INDEX IF NOT EXISTS idx_spine_rel_from
    ON spine_relationships(tenant_id, from_type, from_canonical_id)
    WHERE valid_until IS NULL;

-- Index: to entity (incoming edges)
CREATE INDEX IF NOT EXISTS idx_spine_rel_to
    ON spine_relationships(tenant_id, to_type, to_canonical_id)
    WHERE valid_until IS NULL;

-- Index: relation_type for graph traversal
CREATE INDEX IF NOT EXISTS idx_spine_rel_type
    ON spine_relationships(tenant_id, relation_type)
    WHERE valid_until IS NULL;

-- Index: full edge lookup (from → to)
CREATE INDEX IF NOT EXISTS idx_spine_rel_edge
    ON spine_relationships(tenant_id, from_canonical_id, to_canonical_id)
    WHERE valid_until IS NULL;

-- ─── 3. APPEND-ONLY TIMELINE ────────────────────────────────────────────────
-- Every mutation to the Spine is recorded here.
-- Never UPDATE, never DELETE. Append-only history.

CREATE TABLE IF NOT EXISTS spine_timeline (
    id              TEXT PRIMARY KEY,           -- UUID v4
    tenant_id       TEXT NOT NULL,              -- Tenant isolation

    -- What changed
    entity_canonical_id TEXT NOT NULL,          -- Which entity
    entity_type     TEXT NOT NULL,              -- Entity type
    entity_version  INTEGER NOT NULL,           -- Which version this event relates to

    -- What happened
    event_type      TEXT NOT NULL,              -- 'created', 'updated', 'relationship_added', etc.
    operation       TEXT NOT NULL,              -- 'insert', 'append', 'delete'

    -- Actor
    actor_type      TEXT NOT NULL,              -- 'pipeline', 'user', 'twin', 'system', 'connector'
    actor_id        TEXT,                       -- Who/what performed the action
    actor_connector TEXT,                       -- Which connector (if actor_type = 'connector')

    -- Evidence
    evidence_refs   TEXT DEFAULT '[]',          -- JSON array of evidence IDs
    correlation_id  TEXT,                       -- Links related events

    -- Payload
    payload         TEXT NOT NULL DEFAULT '{}', -- JSON: { before, after, delta, rationale }

    -- Temporal
    timestamp       INTEGER NOT NULL            -- Unix timestamp
);

-- Index: entity history
CREATE INDEX IF NOT EXISTS idx_spine_timeline_entity
    ON spine_timeline(tenant_id, entity_canonical_id, timestamp);

-- Index: actor history
CREATE INDEX IF NOT EXISTS idx_spine_timeline_actor
    ON spine_timeline(tenant_id, actor_type, actor_id, timestamp);

-- Index: event type for filtering
CREATE INDEX IF NOT EXISTS idx_spine_timeline_event_type
    ON spine_timeline(tenant_id, event_type, timestamp);

-- Index: correlation for related events
CREATE INDEX IF NOT EXISTS idx_spine_timeline_correlation
    ON spine_timeline(tenant_id, correlation_id)
    WHERE correlation_id IS NOT NULL;

-- ─── 4. ENTITY RESOLUTION TABLE ─────────────────────────────────────────────
-- Maps external provider IDs to canonical IDs.
-- One real-world thing can have multiple external IDs.

CREATE TABLE IF NOT EXISTS spine_entity_resolution (
    id              TEXT PRIMARY KEY,           -- UUID v4
    tenant_id       TEXT NOT NULL,              -- Tenant isolation

    -- Canonical identity
    canonical_id    TEXT NOT NULL,              -- Stable canonical ID
    entity_type     TEXT NOT NULL,              -- Entity type

    -- External identity
    provider        TEXT NOT NULL,              -- 'salesforce', 'hubspot', 'github', etc.
    external_id     TEXT NOT NULL,              -- Provider-specific ID
    external_type   TEXT,                       -- Provider-specific type

    -- Resolution metadata
    confidence      REAL DEFAULT 1.0,           -- 0.0-1.0
    resolution_method TEXT DEFAULT 'exact',     -- 'exact', 'fuzzy', 'manual', 'ai_inferred'

    -- Temporal
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
);

-- Index: canonical lookup
CREATE INDEX IF NOT EXISTS idx_spine_resolution_canonical
    ON spine_entity_resolution(tenant_id, canonical_id);

-- Index: external lookup (provider + external_id)
CREATE INDEX IF NOT EXISTS idx_spine_resolution_external
    ON spine_entity_resolution(tenant_id, provider, external_id);

-- Index: entity type for bulk resolution
CREATE INDEX IF NOT EXISTS idx_spine_resolution_type
    ON spine_entity_resolution(tenant_id, entity_type);

-- ─── 5. TENANT SPINE CONFIG ─────────────────────────────────────────────────
-- Per-tenant configuration: which domains, industry, schema version.

CREATE TABLE IF NOT EXISTS spine_tenant_config (
    tenant_id       TEXT PRIMARY KEY,           -- Tenant isolation

    -- Identity
    industry        TEXT,                       -- Industry vertical
    org_type        TEXT,                       -- Organization type

    -- Domains active for this tenant
    domains         TEXT NOT NULL DEFAULT '[]', -- JSON array: ["SALES", "CS", "FINANCE"]

    -- Schema version
    schema_version  TEXT NOT NULL DEFAULT '1',  -- Current ontology version
    depth_matrix    TEXT NOT NULL DEFAULT '{}', -- JSON: connector → fields → features

    -- Connected connectors
    connected_connectors TEXT NOT NULL DEFAULT '[]', -- JSON array of connector IDs

    -- Adaptive resolver cache
    entity_types    TEXT NOT NULL DEFAULT '[]', -- JSON: resolved entity types
    signal_types    TEXT NOT NULL DEFAULT '[]', -- JSON: resolved signal types
    memory_categories TEXT NOT NULL DEFAULT '[]', -- JSON: resolved memory categories
    connector_priorities TEXT NOT NULL DEFAULT '[]', -- JSON: resolved connector priorities

    -- Temporal
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
);

-- Index: domains for tenant lookup
CREATE INDEX IF NOT EXISTS idx_spine_tenant_domains
    ON spine_tenant_config(domains);

-- ─── 6. VIEWS ───────────────────────────────────────────────────────────────

-- Current entities view (only latest version of each entity)
CREATE OR REPLACE VIEW spine_current_entities AS
SELECT *
FROM spine_entities
WHERE valid_until IS NULL;

-- Current relationships view
CREATE OR REPLACE VIEW spine_current_relationships AS
SELECT *
FROM spine_relationships
WHERE valid_until IS NULL;

-- Entity with relationships view (for workbench consumption)
CREATE OR REPLACE VIEW spine_entity_graph AS
SELECT
    e.canonical_id,
    e.entity_type,
    e.name,
    e.status,
    e.domain,
    e.industry,
    e.payload,
    r.relation_type,
    r.to_canonical_id,
    r.to_type,
    r.metadata AS relationship_metadata
FROM spine_current_entities e
LEFT JOIN spine_current_relationships r
    ON e.canonical_id = r.from_canonical_id
    AND e.tenant_id = r.tenant_id;

-- ─── 7. ROOT CONCEPT TYPES ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS spine_root_concepts (
    name            TEXT PRIMARY KEY,
    prefix          TEXT NOT NULL,
    description     TEXT NOT NULL,
    category        TEXT NOT NULL,
    created_at      INTEGER NOT NULL
);

INSERT INTO spine_root_concepts (name, prefix, description, category, created_at) VALUES
-- 16 Root Concepts
('Organization', 'org_', 'Legal entity owning the tenant', 'business', 0),
('Workspace', 'wsp_', 'Bounded context inside Organization', 'business', 0),
('Person', 'usr_', 'First-class human', 'business', 0),
('Team', 'team_', 'Durable grouping of Persons', 'business', 0),
('Process', 'proc_', 'Repeatable set of capabilities', 'business', 0),
('Project', 'prj_', 'Temporary initiative with timeline', 'business', 0),
('Objective', 'obj_', 'Measurable goal', 'business', 0),
('Outcome', 'out_', 'Evidence-verified result', 'business', 0),
('Asset', 'ast_', 'Durable resource', 'business', 0),
('Knowledge', 'knw_', 'Curated institutional memory', 'business', 0),
('Decision', 'dec_', 'Governance-approved choice', 'business', 0),
('Policy', 'pol_', 'Declarative rule', 'business', 0),
('Capability', 'cap_', 'Declarable action on the fabric', 'business', 0),
('Signal', 'sig_', 'Derived delta with score', 'business', 0),
('Memory', 'mem_', 'Captured observation with lifecycle', 'business', 0),
('Conversation', 'conv_', 'Twin ↔ User dialog', 'business', 0),
-- 7 Operational Primitives
('Tenant', 'tnt_', 'Top-level isolation boundary', 'operational', 0),
('Entity', 'ent_', 'Base type for all concrete entities', 'operational', 0),
('Relationship', 'rel_', 'Directed, typed edge between entities', 'operational', 0),
('Timeline', 'tl_', 'Event-sourced append-only history', 'operational', 0),
('Activity', 'act_', 'Unit of work within a Timeline', 'operational', 0),
('Evidence', 'evd_', 'Citation for any claim', 'operational', 0),
('Provenance', 'prov_', 'Metadata on every row', 'operational', 0)
ON CONFLICT (name) DO NOTHING;

-- ─── 8. ROW-LEVEL SECURITY ──────────────────────────────────────────────────
-- Enforce tenant isolation at the database level.

ALTER TABLE spine_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE spine_relationships ENABLE ROW LEVEL SECURITY;
ALTER TABLE spine_timeline ENABLE ROW LEVEL SECURITY;
ALTER TABLE spine_entity_resolution ENABLE ROW LEVEL SECURITY;
ALTER TABLE spine_tenant_config ENABLE ROW LEVEL SECURITY;

-- Policies: tenant_id must match the current session's tenant
CREATE POLICY spine_entities_tenant_isolation ON spine_entities
    USING (tenant_id = current_setting('app.current_tenant_id'));

CREATE POLICY spine_relationships_tenant_isolation ON spine_relationships
    USING (tenant_id = current_setting('app.current_tenant_id'));

CREATE POLICY spine_timeline_tenant_isolation ON spine_timeline
    USING (tenant_id = current_setting('app.current_tenant_id'));

CREATE POLICY spine_entity_resolution_tenant_isolation ON spine_entity_resolution
    USING (tenant_id = current_setting('app.current_tenant_id'));

CREATE POLICY spine_tenant_config_tenant_isolation ON spine_tenant_config
    USING (tenant_id = current_setting('app.current_tenant_id'));
