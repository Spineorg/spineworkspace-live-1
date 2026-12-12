-- Console policy changes and the effective snapshot publish atomically.
CREATE TABLE IF NOT EXISTS governance_policy_changes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  policy_id TEXT NOT NULL UNIQUE,
  previous_policy_id TEXT NOT NULL,
  previous_policy_hash TEXT NOT NULL,
  version TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  changed_by TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  request_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  UNIQUE(tenant_id, request_id),
  UNIQUE(tenant_id, revision)
);
CREATE INDEX IF NOT EXISTS governance_policy_changes_tenant
  ON governance_policy_changes(tenant_id, revision DESC);
CREATE TRIGGER IF NOT EXISTS governance_policy_changes_publish
  AFTER INSERT ON governance_policy_changes BEGIN
  INSERT INTO governance_policy_snapshots(id, tenant_id, version, snapshot_json, created_at)
  VALUES(NEW.policy_id, NEW.tenant_id, NEW.version, NEW.snapshot_json, NEW.changed_at);
END;
CREATE TRIGGER IF NOT EXISTS governance_policy_changes_no_update
  BEFORE UPDATE ON governance_policy_changes BEGIN
  SELECT RAISE(ABORT, 'policy_changes_are_immutable');
END;
CREATE TRIGGER IF NOT EXISTS governance_policy_changes_no_delete
  BEFORE DELETE ON governance_policy_changes BEGIN
  SELECT RAISE(ABORT, 'policy_changes_are_immutable');
END;
