-- 0009_tenant_integrations.sql — Nango connection mapping
-- Maps tenant + provider → Nango connection ID so the gateway can resolve
-- which Nango connection to use for a given tenant's integration.

CREATE TABLE IF NOT EXISTS tenant_integrations (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  provider_config_key   TEXT NOT NULL,        -- Nango integration ID (e.g. 'hubspot', 'salesforce')
  nango_connection_id   TEXT NOT NULL,         -- Nango's connection identifier
  status                TEXT NOT NULL DEFAULT 'active',  -- active | revoked | expired
  created_by            TEXT,                  -- user_id who connected
  workspace_id          TEXT,                  -- optional workspace scoping
  metadata              TEXT DEFAULT '{}',     -- JSON: scopes, workspace name, etc.
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ti_tenant_provider
  ON tenant_integrations (tenant_id, provider_config_key);

CREATE INDEX IF NOT EXISTS idx_ti_tenant ON tenant_integrations (tenant_id);
CREATE INDEX IF NOT EXISTS idx_ti_nango ON tenant_integrations (nango_connection_id);
