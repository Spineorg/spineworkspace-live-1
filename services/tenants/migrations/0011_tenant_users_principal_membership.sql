-- Migration: 0011_tenant_users_principal_membership
-- tenant_users is a many-to-many membership association.
-- `id` is the membership row id. `principal_id` is the verified person.
-- Applies to the 0001 + 0004 tenants-service shape.

CREATE TABLE tenant_users_mn (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  principal_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  status TEXT NOT NULL DEFAULT 'active',
  department TEXT,
  awareness_profile_id TEXT,
  plan TEXT DEFAULT 'free',
  last_seen_at TEXT,
  metadata TEXT DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(tenant_id, principal_id),
  UNIQUE(tenant_id, email)
);

INSERT INTO tenant_users_mn (
  id, tenant_id, principal_id, email, name, avatar_url, role, status,
  department, awareness_profile_id, plan, last_seen_at, metadata, created_at, updated_at
)
SELECT
  id,
  tenant_id,
  id,
  email,
  name,
  avatar_url,
  role,
  status,
  department,
  awareness_profile_id,
  plan,
  last_seen_at,
  metadata,
  created_at,
  updated_at
FROM tenant_users;

DROP TABLE tenant_users;
ALTER TABLE tenant_users_mn RENAME TO tenant_users;

CREATE INDEX IF NOT EXISTS idx_tenant_users_tenant ON tenant_users(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_users_email ON tenant_users(email);
CREATE INDEX IF NOT EXISTS idx_tenant_users_principal ON tenant_users(principal_id);
