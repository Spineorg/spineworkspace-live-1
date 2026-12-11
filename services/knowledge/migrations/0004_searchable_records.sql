-- Searchable Records Table
-- Every entity that enters the Spine gets a searchable record written alongside it.
-- This is what AI Search queries against.

CREATE TABLE IF NOT EXISTS searchable_records (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,

  -- Text content for search
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',

  -- Metadata for filtering + context
  metadata TEXT NOT NULL DEFAULT '{}', -- JSON: RecordMetadata

  -- Vector embedding (1536-dim, text-embedding-3-small)
  embedding TEXT, -- JSON array of floats
  embedding_model TEXT,
  embedded_at TEXT,

  -- Audit
  indexed_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  source_system TEXT,

  UNIQUE(tenant_id, entity_type, entity_id)
);

-- FTS5 index for keyword search
CREATE VIRTUAL TABLE IF NOT EXISTS searchable_records_fts USING fts5(
  title,
  summary,
  body,
  content='searchable_records',
  content_rowid='rowid'
);

-- Triggers to keep FTS in sync
CREATE TRIGGER IF NOT EXISTS searchable_records_ai AFTER INSERT ON searchable_records BEGIN
  INSERT INTO searchable_records_fts(rowid, title, summary, body)
  VALUES (new.rowid, new.title, new.summary, new.body);
END;

CREATE TRIGGER IF NOT EXISTS searchable_records_ad AFTER DELETE ON searchable_records BEGIN
  INSERT INTO searchable_records_fts(searchable_records_fts, rowid, title, summary, body)
  VALUES ('delete', old.rowid, old.title, old.summary, old.body);
END;

CREATE TRIGGER IF NOT EXISTS searchable_records_au AFTER UPDATE ON searchable_records BEGIN
  INSERT INTO searchable_records_fts(searchable_records_fts, rowid, title, summary, body)
  VALUES ('delete', old.rowid, old.title, old.summary, old.body);
  INSERT INTO searchable_records_fts(rowid, title, summary, body)
  VALUES (new.rowid, new.title, new.summary, new.body);
END;

-- Indexes for fast lookups
CREATE INDEX IF NOT EXISTS idx_searchable_tenant_type
  ON searchable_records(tenant_id, entity_type);

CREATE INDEX IF NOT EXISTS idx_searchable_tenant_entity
  ON searchable_records(tenant_id, entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_searchable_indexed
  ON searchable_records(indexed_at);
