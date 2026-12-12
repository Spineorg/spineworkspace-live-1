-- Migration 0011: Marketplace registry (connectors, MCP packages, plugins)
-- Single table for all installable marketplace items scoped to a tenant/workspace.
-- Used by Platform Control Board, Network, and Marketplace surfaces.

DROP TABLE IF EXISTS marketplace_items;
CREATE TABLE marketplace_items (
  id TEXT PRIMARY KEY,                          -- Unique install record id
  tenant_id TEXT NOT NULL,                      -- Tenant scope
  workspace_id TEXT,                            -- Optional workspace scope
  item_type TEXT NOT NULL,                      -- 'connector' | 'mcp_package' | 'plugin'
  source_id TEXT NOT NULL,                      -- connectorId, mcpToolName, pluginId
  state TEXT NOT NULL DEFAULT 'available',      -- 'available' | 'installed' | 'active' | 'degraded' | 'uninstalled'
  origin TEXT NOT NULL DEFAULT 'iw_direct',     -- 'iw_direct' | 'host_delegated' | 'host_composed'
  metadata TEXT NOT NULL DEFAULT '{}',          -- JSON: name, description, category, mcpTools, capabilities, permissions, manifestUrl, etc.
  installed_at TEXT,                            -- ISO 8601 when state moved to installed/active
  uninstalled_at TEXT,                          -- ISO 8601 when state moved to uninstalled
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

  UNIQUE(tenant_id, workspace_id, item_type, source_id)
);

CREATE INDEX idx_marketplace_items_tenant ON marketplace_items(tenant_id);
CREATE INDEX idx_marketplace_items_tenant_workspace ON marketplace_items(tenant_id, workspace_id);
CREATE INDEX idx_marketplace_items_type ON marketplace_items(tenant_id, item_type);
CREATE INDEX idx_marketplace_items_state ON marketplace_items(tenant_id, state);
CREATE INDEX idx_marketplace_items_source ON marketplace_items(tenant_id, source_id);
