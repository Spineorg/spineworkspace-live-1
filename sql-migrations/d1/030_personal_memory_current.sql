-- Fresh-table contract for the existing personal-memory readers and writers.
-- This is not a migration of the incompatible 004_maximal_ssot table.
-- Existing tables require explicit drift review; never rebuild private memory.
-- Pipeline writes topic; other existing writers use title. Both are optional.
CREATE TABLE IF NOT EXISTS personal_memory (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  account_id TEXT,
  topic TEXT,
  title TEXT,
  category TEXT NOT NULL,
  content TEXT NOT NULL,
  metadata TEXT NOT NULL DEFAULT '{}',
  embedding TEXT,
  linked_entity_type TEXT,
  linked_entity_id TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  governance_state TEXT NOT NULL DEFAULT 'approved',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pm_tenant_user
  ON personal_memory(tenant_id, user_id, category);
CREATE INDEX IF NOT EXISTS idx_pm_tenant_user_updated
  ON personal_memory(tenant_id, user_id, updated_at DESC);
