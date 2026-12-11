-- Migration: 016_gateway_auth_tables.sql
-- Description: D1-compatible tenant auth tables the Gateway's login path reads
--   (tenants with plan/status/settings/metadata + tenant_users). Postgres
--   equivalents live in sql-migrations/flow-a/042 (DO blocks / gen_random_uuid
--   are not D1-executable); this is the D1 realization.
-- Created: 2026-09-13

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT UNIQUE,
  plan TEXT DEFAULT 'free',
  status TEXT DEFAULT 'active',
  settings TEXT DEFAULT '{}',
  metadata TEXT DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tenant_users (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT,
  role TEXT DEFAULT 'member',
  status TEXT DEFAULT 'active',
  department TEXT,
  awareness_profile_id TEXT,
  plan TEXT DEFAULT 'free',
  metadata TEXT DEFAULT '{}',
  last_seen_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE(tenant_id, email)
);

CREATE INDEX IF NOT EXISTS idx_tenant_users_email ON tenant_users(email);
CREATE INDEX IF NOT EXISTS idx_tenant_users_tenant ON tenant_users(tenant_id);
