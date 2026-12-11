-- Canvas and Block Tables
-- Stores Coda/Notion-style composable canvases with linked entity data.

CREATE TABLE IF NOT EXISTS canvases (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  owner_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_canvases_tenant
  ON canvases(tenant_id);

CREATE INDEX IF NOT EXISTS idx_canvases_owner
  ON canvases(owner_id);

CREATE TABLE IF NOT EXISTS canvas_blocks (
  id TEXT PRIMARY KEY,
  canvas_id TEXT NOT NULL,
  type TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '{}', -- JSON: BlockContent
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (canvas_id) REFERENCES canvases(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_canvas_blocks_canvas
  ON canvas_blocks(canvas_id, position);
