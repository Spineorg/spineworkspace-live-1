-- Migration 0012: Marketplace item publication layer.
-- Adds publication kind and status so items can be published as connector / MCP / plugin / pack
-- independently of their install state.

ALTER TABLE marketplace_items ADD COLUMN kind TEXT NOT NULL DEFAULT 'connector';
ALTER TABLE marketplace_items ADD COLUMN status TEXT NOT NULL DEFAULT 'draft';
ALTER TABLE marketplace_items ADD COLUMN published_at TEXT;
ALTER TABLE marketplace_items ADD COLUMN archived_at TEXT;

CREATE INDEX idx_marketplace_items_kind ON marketplace_items(tenant_id, kind);
CREATE INDEX idx_marketplace_items_status ON marketplace_items(tenant_id, status);
CREATE INDEX idx_marketplace_items_kind_status ON marketplace_items(tenant_id, kind, status);
