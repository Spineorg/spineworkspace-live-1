-- Migration 0010: Canonical Spine D1 (16 root concepts + relationship graph + timeline)
-- This is the canonical operational Spine database using D1 at the edge.
-- Neon PostgreSQL is the fortress/canonical source; D1 provides operational edge cache with sync.

-- 16 ROOT CANONICAL ENTITY TYPES (from the Spine specification)
-- Core entities: account, contact, deal, task, ticket, event, engagement_log, insight
-- Extended: subscription, organization, department, integration, workflow, rbac_policy, user_activity, notification

DROP TABLE IF EXISTS canonical_entities;
CREATE TABLE canonical_entities (
  canonical_id TEXT PRIMARY KEY, -- UUID v4
  tenant_id TEXT NOT NULL,
  entity_type TEXT NOT NULL, -- One of the 16 root types
  name TEXT NOT NULL,
  status TEXT DEFAULT 'active',
  domain TEXT, -- SALES, MARKETING, FINANCE, etc.
  industry TEXT, -- SAAS_TECH, HEALTHCARE, etc.
  data TEXT NOT NULL, -- JSON string of full entity payload
  metadata TEXT, -- JSON string for system metadata
  provenance TEXT, -- JSON string: source, verified, hops
  valid_from DATETIME DEFAULT CURRENT_TIMESTAMP,
  valid_to DATETIME, -- For temporal/SCD2 support
  version INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_canonical_entities_tenant ON canonical_entities(tenant_id, entity_type);
CREATE INDEX idx_canonical_entities_type ON canonical_entities(tenant_id, entity_type, status);
CREATE INDEX idx_canonical_entities_source ON canonical_entities(tenant_id, json_extract(data, '$.source_system'), json_extract(data, '$.external_id'));
CREATE INDEX idx_canonical_entities_valid ON canonical_entities(tenant_id, valid_from, valid_to);

-- RELATIONSHIP GRAPH (edges between canonical entities)
DROP TABLE IF EXISTS canonical_relationships;
CREATE TABLE canonical_relationships (
  id TEXT PRIMARY KEY, -- UUID v4
  tenant_id TEXT NOT NULL,
  source_canonical_id TEXT NOT NULL,
  target_canonical_id TEXT NOT NULL,
  relationship_type TEXT NOT NULL, -- 'references', 'contains', 'owns', 'relates_to', 'depends_on'
  properties TEXT, -- JSON string for relationship metadata
  confidence REAL DEFAULT 1.0,
  provenance TEXT, -- JSON string
  valid_from DATETIME DEFAULT CURRENT_TIMESTAMP,
  valid_to DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_canonical_relationships_tenant ON canonical_relationships(tenant_id);
CREATE INDEX idx_canonical_relationships_source ON canonical_relationships(source_canonical_id);
CREATE INDEX idx_canonical_relationships_target ON canonical_relationships(target_canonical_id);
CREATE INDEX idx_canonical_relationships_type ON canonical_relationships(relationship_type);

-- TIMELINE / EVENT LOG (immutable event log for audit and replay)
DROP TABLE IF EXISTS canonical_timeline;
CREATE TABLE canonical_timeline (
  id TEXT PRIMARY KEY, -- UUID v4
  tenant_id TEXT NOT NULL,
  canonical_id TEXT NOT NULL, -- Reference to canonical_entities
  event_type TEXT NOT NULL, -- 'created', 'updated', 'deleted', 'relationship_added', 'relationship_removed', 'merged', 'split'
  actor TEXT, -- user_id or 'system'
  payload TEXT NOT NULL, -- JSON string of event data
  previous_version INTEGER,
  new_version INTEGER,
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_canonical_timeline_tenant ON canonical_timeline(tenant_id, timestamp DESC);
CREATE INDEX idx_canonical_timeline_canonical ON canonical_timeline(canonical_id, timestamp DESC);
CREATE INDEX idx_canonical_timeline_event ON canonical_timeline(event_type);

-- VERSION MANAGEMENT (for optimistic concurrency control)
DROP TABLE IF EXISTS canonical_versions;
CREATE TABLE canonical_versions (
  dedup_key TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- TENANT SPINE CONFIGURATION (mirrored from Neon for edge access)
DROP TABLE IF EXISTS tenant_spine_config;
CREATE TABLE tenant_spine_config (
  tenant_id TEXT PRIMARY KEY,
  domains TEXT NOT NULL, -- JSON array of domain keys
  industry TEXT, -- Industry vertical
  connected_connectors TEXT, -- JSON array of connected connector IDs
  depth_matrix_snapshot TEXT, -- JSON snapshot of depth matrix
  active_ctx TEXT DEFAULT 'CTX_BIZOPS',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- SCHEMA REGISTRY (dynamic fields discovered from connectors)
DROP TABLE IF EXISTS spine_schema_registry;
CREATE TABLE spine_schema_registry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  field_path TEXT NOT NULL,
  field_key TEXT, -- Normalized field key
  data_type TEXT, -- 'string', 'number', 'boolean', 'date', 'json', 'reference'
  occurrence_count INTEGER DEFAULT 1,
  first_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(tenant_id, entity_type, field_path)
);

CREATE INDEX idx_spine_schema_registry_tenant ON spine_schema_registry(tenant_id, entity_type);

-- EXPECTED FIELDS (baseline schema per entity type)
DROP TABLE IF EXISTS spine_expected_fields;
CREATE TABLE spine_expected_fields (
  entity_type TEXT PRIMARY KEY,
  expected_fields TEXT NOT NULL, -- JSON array of field names
  required_fields TEXT, -- JSON array of required field names
  description TEXT,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- PIPELINE QUARANTINE (records that failed normalization stages)
DROP TABLE IF EXISTS pipeline_quarantine;
CREATE TABLE pipeline_quarantine (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  entity_type TEXT,
  source_id TEXT,
  stage TEXT NOT NULL, -- 'S3_filter', 'S5_extract', 'S6_validate', 'S7_sanity', 'S8_sectorize'
  reason_code TEXT NOT NULL,
  reason_detail TEXT,
  payload TEXT NOT NULL, -- JSON string
  metadata TEXT, -- JSON string
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_pipeline_quarantine_tenant ON pipeline_quarantine(tenant_id, created_at DESC);
CREATE INDEX idx_pipeline_quarantine_stage ON pipeline_quarantine(stage);