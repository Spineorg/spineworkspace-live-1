-- Workspace-owned provider installations brokered by Vercel Connect (app subject).
-- An owner/admin binds one provider installation to one workspace. Installation
-- references never come from a browser: they come from operator configuration or
-- from an installation flow the same workspace started. Vercel Connect keeps the
-- credential; no provider token, refresh token or secret is stored here.
CREATE TABLE IF NOT EXISTS organization_installations (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  provider_key TEXT NOT NULL CHECK (provider_key IN ('github')),
  connector_uid TEXT NOT NULL CHECK (length(connector_uid) BETWEEN 1 AND 200),
  installation_id TEXT NOT NULL CHECK (length(installation_id) BETWEEN 1 AND 64),
  source TEXT NOT NULL CHECK (source IN ('operator_installation', 'installation_flow')),
  bound_by_actor_id TEXT NOT NULL,
  updated_by_actor_id TEXT NOT NULL,
  account_login TEXT CHECK (account_login IS NULL OR length(account_login) BETWEEN 1 AND 100),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  sync_requested_at TEXT,
  lease_id TEXT,
  lease_until TEXT,
  last_run_status TEXT NOT NULL DEFAULT 'never_run'
    CHECK (last_run_status IN ('never_run', 'running', 'completed', 'yielded', 'failed')),
  last_run_error TEXT CHECK (last_run_error IS NULL OR length(last_run_error) <= 80),
  last_run_at TEXT,
  last_completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, workspace_id, provider_key),
  -- One installation feeds at most one workspace, across every tenant.
  UNIQUE (provider_key, connector_uid, installation_id)
);

CREATE INDEX IF NOT EXISTS idx_organization_installations_due
  ON organization_installations (enabled, lease_until, last_completed_at);

-- Resumable extraction position per installation and entity type. A completed
-- run removes its rows so the next run starts a fresh sweep; a failed or
-- yielded run keeps them so the next run resumes where it stopped.
CREATE TABLE IF NOT EXISTS organization_installation_cursors (
  installation_ref TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (length(entity_type) BETWEEN 1 AND 64),
  cursor TEXT CHECK (cursor IS NULL OR length(cursor) <= 512),
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (installation_ref, entity_type),
  FOREIGN KEY (installation_ref) REFERENCES organization_installations (id)
);
