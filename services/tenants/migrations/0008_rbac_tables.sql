-- 0008_rbac_tables.sql — D1 RBAC tables (roles, assignments, audit)
-- Pure Cloudflare (DECISION 22): replaces legacy Supabase hub.roles / hub.user_roles.

CREATE TABLE IF NOT EXISTS roles (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT,                          -- NULL = system role (shared across tenants)
  name            TEXT NOT NULL,
  description     TEXT,
  permissions     TEXT NOT NULL DEFAULT '[]',     -- JSON array of permission strings
  is_system_role  INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_roles_name_tenant
  ON roles (name, COALESCE(tenant_id, '__system__'));

CREATE INDEX IF NOT EXISTS idx_roles_tenant ON roles (tenant_id);

-- User ↔ Role assignments (many-to-many)
CREATE TABLE IF NOT EXISTS user_role_assignments (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  tenant_id   TEXT NOT NULL,
  role_id     TEXT NOT NULL,
  assigned_by TEXT,
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_ura_user_tenant ON user_role_assignments (user_id, tenant_id);
CREATE INDEX IF NOT EXISTS idx_ura_role ON user_role_assignments (role_id);

-- Audit log for auth / RBAC / integration events
CREATE TABLE IF NOT EXISTS audit_logs (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  user_id     TEXT,
  action      TEXT NOT NULL,               -- e.g. 'role.assign', 'integration.connect', 'auth.login'
  resource    TEXT,                         -- e.g. 'role:admin', 'integration:hubspot'
  detail      TEXT DEFAULT '{}',           -- JSON context
  ip_address  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_tenant_time ON audit_logs (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs (action);

-- Seed system roles
INSERT OR IGNORE INTO roles (id, tenant_id, name, description, permissions, is_system_role)
VALUES
  ('sys-role-admin', NULL, 'Admin',
   'Full system access with all permissions including user management, billing, and system configuration',
   '["*:*"]', 1),

  ('sys-role-manager', NULL, 'Manager',
   'Can manage teams, connectors, and workflows. Can approve actions and create policies',
   '["user:read","user:create","user:update","role:read","role:create","role:update","account:read","account:create","account:update","connector:read","connector:create","connector:update","action:read","action:execute","action:approve","workflow:read","workflow:create","workflow:update","policy:read","policy:create","policy:update","governance:read","governance:approve","knowledge:read","knowledge:create","knowledge:update","execution:read","billing:read","audit:read","view:read","hub:read","module:read"]',
   1),

  ('sys-role-member', NULL, 'Member',
   'Can create and execute workflows, manage own accounts, and contribute knowledge',
   '["user:read","role:read","account:read","account:update","connector:read","action:read","action:execute","workflow:read","workflow:create","knowledge:read","knowledge:create","execution:read","governance:read","policy:read","view:read","hub:read","module:read"]',
   1),

  ('sys-role-viewer', NULL, 'Viewer',
   'Read-only access to all resources without modification privileges',
   '["user:read","role:read","account:read","connector:read","action:read","workflow:read","policy:read","governance:read","knowledge:read","execution:read","view:read","hub:read","module:read"]',
   1);
