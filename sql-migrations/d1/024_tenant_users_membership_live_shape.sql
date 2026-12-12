-- Migration: 024_tenant_users_membership_live_shape.sql
-- Description: rebuild tenant_users from the LIVE TEST shape verified by
--   PRAGMA table_info + sqlite_master on 2026-10-08 (spineworkspace-spine-test):
--   id TEXT PRIMARY KEY / tenant_id / email TEXT NOT NULL UNIQUE (global) /
--   name TEXT NOT NULL / role / status / metadata / created_at / updated_at /
--   last_seen_at. No principal_id, avatar_url, department, awareness_profile_id
--   or plan columns exist, so neither 023 (expects department/
--   awareness_profile_id/plan) nor tenants 0011 (expects avatar_url) applies.
--   This rebuild is the single many-to-many membership migration for the live
--   shape: `id` stays the membership row id, `principal_id` is the person and
--   is backfilled from id (same convention as 023/0011).
-- Created: 2026-10-08
-- Applies to: spineworkspace-spine-test (and prod spine-cache after TEST
--   certification, pending the same PRAGMA verification there).

CREATE TABLE tenant_users_mn (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    principal_id TEXT NOT NULL,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    status TEXT NOT NULL DEFAULT 'active',
    metadata TEXT NOT NULL DEFAULT '{}',
    last_seen_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(tenant_id, principal_id),
    UNIQUE(tenant_id, email)
);

INSERT INTO tenant_users_mn (
  id, tenant_id, principal_id, email, name, role, status, metadata, last_seen_at, created_at, updated_at
)
SELECT
  id, tenant_id, id, email, name, role, status, metadata, last_seen_at, created_at, updated_at
FROM tenant_users;

DROP TABLE tenant_users;
ALTER TABLE tenant_users_mn RENAME TO tenant_users;

CREATE INDEX IF NOT EXISTS idx_tenant_users_tenant ON tenant_users(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_users_email ON tenant_users(email);
CREATE INDEX IF NOT EXISTS idx_tenant_users_principal ON tenant_users(principal_id);