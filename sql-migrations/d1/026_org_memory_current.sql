-- Fresh-table contract shared by host observation, promotion and continuity.
-- Additive bootstrap only: existing tables require a separate drift review.
-- Topic and title are alternative writer inputs; neither is required.
CREATE TABLE IF NOT EXISTS org_memory (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  topic TEXT,
  title TEXT,
  type TEXT,
  category TEXT NOT NULL DEFAULT 'general',
  content TEXT NOT NULL,
  source_session_id TEXT,
  source_decision_id TEXT,
  evidence_refs TEXT NOT NULL DEFAULT '[]',
  governance_state TEXT NOT NULL DEFAULT 'staging',
  confidence REAL DEFAULT 0.6,
  embedding TEXT,
  approved_by TEXT,
  approved_at TEXT,
  approved_content_hash TEXT,
  published_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  metadata TEXT NOT NULL DEFAULT '{}',
  related_entity_ids TEXT DEFAULT '[]',
  related_departments TEXT DEFAULT '[]',
  access_scope TEXT DEFAULT 'org',
  lineage_ref TEXT,
  tier TEXT DEFAULT 'standard',
  handoff_id TEXT,
  outcome_status TEXT,
  requested_by TEXT,
  requested_at TEXT,
  request_source TEXT,
  request_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_om_tenant_category ON org_memory(tenant_id, category, governance_state);
CREATE INDEX IF NOT EXISTS idx_om_tenant_state ON org_memory(tenant_id, governance_state, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_org_memory_approved_hash ON org_memory(tenant_id, approved_content_hash) WHERE approved_content_hash IS NOT NULL;
