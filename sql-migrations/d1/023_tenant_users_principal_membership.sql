-- Migration: 023_tenant_users_principal_membership.sql
-- Description: tenant_users is a many-to-many membership association.
--   `id` is the membership row id. `principal_id` is the verified person.
--   UNIQUE(tenant_id, principal_id) + UNIQUE(tenant_id, email).
--   Existing rows keep their id; principal_id is backfilled from id.
-- Created: 2026-10-08
-- Applies to the 016 gateway-auth shape of tenant_users.

CREATE TABLE tenant_users_mn (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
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
  UNIQUE(tenant_id, principal_id),
  UNIQUE(tenant_id, email)
);

INSERT INTO tenant_users_mn (
  id, tenant_id, principal_id, email, name, role, status,
  department, awareness_profile_id, plan, metadata, last_seen_at, created_at, updated_at
)
SELECT
  id,
  tenant_id,
  id,
  email,
  name,
  role,
  status,
  department,
  awareness_profile_id,
  plan,
  metadata,
  last_seen_at,
  created_at,
  updated_at
FROM tenant_users;

DROP TABLE tenant_users;
ALTER TABLE tenant_users_mn RENAME TO tenant_users;

CREATE INDEX IF NOT EXISTS idx_tenant_users_email ON tenant_users(email);
CREATE INDEX IF NOT EXISTS idx_tenant_users_tenant ON tenant_users(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_users_principal ON tenant_users(principal_id);
