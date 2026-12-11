-- Migration 0004b: Create org_memory table (prerequisite for 0005_org_memory_continuity_columns.sql)
-- This table stores organizational memory (episodes, learnings, decisions) for the Continuity Engine.

DROP TABLE IF EXISTS org_memory;
CREATE TABLE org_memory (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  type TEXT NOT NULL, -- 'episode', 'learning', 'decision', 'doctrine'
  title TEXT NOT NULL,
  content TEXT NOT NULL, -- JSON string
  confidence REAL DEFAULT 0.6,
  embedding TEXT, -- Vector embedding as JSON string
  related_entity_ids TEXT DEFAULT '[]', -- JSON array of canonical_ids
  related_departments TEXT DEFAULT '[]', -- JSON array of department keys
  access_scope TEXT DEFAULT 'org', -- 'org', 'department', 'personal', 'public'
  lineage_ref TEXT, -- Reference to source conversation/document
  tier TEXT DEFAULT 'standard', -- 'standard', 'critical', 'archived'
  source_surface TEXT, -- 'my-desk', 'decide', 'build', 'grow', 'run', 'memory'
  tags TEXT DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  source_synced_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_org_memory_tenant ON org_memory(tenant_id);
CREATE INDEX IF NOT EXISTS idx_org_memory_type ON org_memory(tenant_id, type);
CREATE INDEX IF NOT EXISTS idx_org_memory_surface ON org_memory(tenant_id, source_surface);
CREATE INDEX IF NOT EXISTS idx_org_memory_tier ON org_memory(tenant_id, tier);
CREATE INDEX IF NOT EXISTS idx_org_memory_created ON org_memory(tenant_id, created_at DESC);