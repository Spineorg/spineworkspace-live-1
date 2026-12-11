-- Migration 0012: Marketplace registry publication lifecycle (kind + status)
-- Adds publishable marketplace item dimensions without rewriting 0011.

ALTER TABLE marketplace_items ADD COLUMN kind TEXT DEFAULT 'connector';
ALTER TABLE marketplace_items ADD COLUMN status TEXT DEFAULT 'draft';

CREATE INDEX IF NOT EXISTS idx_marketplace_items_kind ON marketplace_items(tenant_id, kind, status);
CREATE INDEX IF NOT EXISTS idx_marketplace_items_status ON marketplace_items(tenant_id, status);

-- Backfill existing rows to published connectors from the SpineWorkspace catalog
UPDATE marketplace_items
SET kind = CASE
      WHEN item_type = 'mcp_package' THEN 'mcp'
      WHEN item_type = 'plugin' THEN 'plugin'
      ELSE 'connector'
    END,
    status = CASE
      WHEN state = 'uninstalled' THEN 'archived'
      ELSE 'published'
    END
WHERE kind IS NULL OR status IS NULL;
