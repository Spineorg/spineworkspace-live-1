-- Migration: 0008_agent_registry_tenant_columns.sql
-- Description: F-V12 — duplicate agent_registry schema (DUPLICATE classification,
--   RCC-REPO-01 AC3). pipeline/migrations/0003 created agent_registry without
--   tenant scoping; mcp-connector's registry + context-boundary require
--   (agent_id, tenant_id, capabilities, runtime, status). Additive columns
--   converge both writers onto one tenant-scoped table.
-- Created: 2026-09-13

ALTER TABLE agent_registry ADD COLUMN tenant_id TEXT;
ALTER TABLE agent_registry ADD COLUMN agent_name TEXT;
ALTER TABLE agent_registry ADD COLUMN endpoint TEXT;
ALTER TABLE agent_registry ADD COLUMN runtime TEXT DEFAULT 'cloudflare';
ALTER TABLE agent_registry ADD COLUMN metadata TEXT DEFAULT '{}';
ALTER TABLE agent_registry ADD COLUMN created_at TEXT DEFAULT (datetime('now'));
ALTER TABLE agent_registry ADD COLUMN updated_at TEXT DEFAULT (datetime('now'));

CREATE INDEX IF NOT EXISTS idx_agent_registry_tenant ON agent_registry(tenant_id, status);
