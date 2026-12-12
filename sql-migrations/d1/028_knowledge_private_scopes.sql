-- Private Knowledge records require a stored workspace and owner. Existing
-- rows deliberately remain unscoped: do not infer or backfill access grants.
-- Apply once through the D1 migration ledger before the scoped Knowledge code.
ALTER TABLE ai_conversations ADD COLUMN workspace_id TEXT;
ALTER TABLE ai_conversations ADD COLUMN metadata TEXT NOT NULL DEFAULT '{}';
ALTER TABLE ai_memories ADD COLUMN workspace_id TEXT;
ALTER TABLE ai_memories ADD COLUMN user_id TEXT;

CREATE INDEX IF NOT EXISTS idx_ai_conversations_private_scope
  ON ai_conversations(tenant_id, workspace_id, user_id, status);
CREATE INDEX IF NOT EXISTS idx_ai_memories_private_scope
  ON ai_memories(tenant_id, workspace_id, user_id, conversation_id);

-- The legacy PostgreSQL triage migration does not initialize a D1 store.
-- Existing D1 tables are not rewritten; their shape must pass release checks.
CREATE TABLE IF NOT EXISTS triage_results (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  content TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'medium',
  category TEXT NOT NULL DEFAULT 'general',
  confidence REAL,
  reasoning TEXT,
  sentiment TEXT NOT NULL DEFAULT 'neutral',
  metadata TEXT NOT NULL DEFAULT '{}',
  approval_status TEXT NOT NULL DEFAULT 'pending',
  approved_by TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_triage_source ON triage_results(platform, message_id);

-- The existing feedback route uses D1; PostgreSQL migration042 does not create
-- its table here. Preserve the same feedback contract without publishing data.
CREATE TABLE IF NOT EXISTS extraction_feedback (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  version_id TEXT REFERENCES file_versions(id) ON DELETE CASCADE,
  rating INTEGER CHECK (rating >= 1 AND rating <= 5),
  feedback_text TEXT,
  corrections TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_extraction_feedback_tenant ON extraction_feedback(tenant_id);
CREATE INDEX IF NOT EXISTS idx_extraction_feedback_file ON extraction_feedback(file_id);
