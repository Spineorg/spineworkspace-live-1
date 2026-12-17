-- Workspace metadata lifecycle. Runtime connection/policy activation remains in its owners.
CREATE TABLE IF NOT EXISTS workspace_configuration_runtime_revisions (
  tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0),
  PRIMARY KEY (tenant_id,workspace_id)
);
-- Every writer, including retained legacy metadata controls, advances the same
-- monotonic revision. A→B→A cannot validate an old preview even at one timestamp.
CREATE TRIGGER IF NOT EXISTS workspace_configuration_runtime_changed AFTER UPDATE OF name,settings ON workspaces
WHEN NEW.name IS NOT OLD.name OR NEW.settings IS NOT OLD.settings BEGIN
  INSERT INTO workspace_configuration_runtime_revisions(tenant_id,workspace_id,revision) VALUES(NEW.tenant_id,NEW.id,1)
  ON CONFLICT(tenant_id,workspace_id) DO UPDATE SET revision=revision+1;
END;
CREATE TABLE IF NOT EXISTS workspace_configuration_versions (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  status TEXT NOT NULL CHECK (status IN ('draft','validated','active','observed','superseded','rejected')),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)), payload_hash TEXT NOT NULL,
  validation_json TEXT, observation_json TEXT,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, validated_at TEXT, activated_at TEXT, superseded_at TEXT,
  rollback_of TEXT, last_action TEXT NOT NULL, last_actor TEXT NOT NULL, last_role TEXT NOT NULL,
  last_trace TEXT NOT NULL, last_at TEXT NOT NULL,
  UNIQUE (tenant_id, workspace_id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_configuration_active
  ON workspace_configuration_versions (tenant_id, workspace_id) WHERE status IN ('active','observed');
CREATE TABLE IF NOT EXISTS workspace_configuration_audit (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
  actor_id TEXT NOT NULL, actor_role TEXT NOT NULL, action TEXT NOT NULL,
  target_id TEXT NOT NULL, outcome TEXT NOT NULL, detail_json TEXT NOT NULL, trace_id TEXT NOT NULL, occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS workspace_configuration_audit_scope
  ON workspace_configuration_audit (tenant_id, workspace_id, occurred_at DESC);
CREATE TRIGGER IF NOT EXISTS workspace_configuration_draft_audit AFTER INSERT ON workspace_configuration_versions BEGIN
  INSERT INTO workspace_configuration_audit VALUES ('ca_' || lower(hex(randomblob(16))), NEW.tenant_id, NEW.workspace_id,
    NEW.last_actor, NEW.last_role, NEW.last_action, NEW.id, 'succeeded',
    json_object('version',NEW.version,'status',NEW.status,'payloadHash',NEW.payload_hash,'rollbackOf',NEW.rollback_of), NEW.last_trace, NEW.last_at);
END;
CREATE TRIGGER IF NOT EXISTS workspace_configuration_change_audit AFTER UPDATE ON workspace_configuration_versions BEGIN
  INSERT INTO workspace_configuration_audit VALUES ('ca_' || lower(hex(randomblob(16))), NEW.tenant_id, NEW.workspace_id,
    NEW.last_actor, NEW.last_role, NEW.last_action, NEW.id,
    CASE WHEN NEW.status = 'rejected' OR json_extract(NEW.observation_json,'$.state') IN ('partial','failed','unverified') THEN 'blocked' ELSE 'succeeded' END,
    json_object('version',NEW.version,'status',NEW.status,'payloadHash',NEW.payload_hash,'rollbackOf',NEW.rollback_of), NEW.last_trace, NEW.last_at);
END;
-- A single conditional insert owns apply arbitration. Its trigger commits the
-- workspace, receipt, supersession and audit together, or SQLite rolls all back.
CREATE TABLE IF NOT EXISTS workspace_configuration_applies (
  version_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
  actor_id TEXT NOT NULL, actor_role TEXT NOT NULL, trace_id TEXT NOT NULL, applied_at TEXT NOT NULL,
  expected_active_id TEXT, expected_name TEXT NOT NULL, expected_settings TEXT, next_settings TEXT NOT NULL,
  expected_revision INTEGER NOT NULL CHECK(expected_revision >= 0)
);
CREATE TRIGGER IF NOT EXISTS workspace_configuration_apply BEFORE INSERT ON workspace_configuration_applies BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM workspace_configuration_versions v JOIN workspaces w ON w.id=v.workspace_id AND w.tenant_id=v.tenant_id
    WHERE v.id=NEW.version_id AND v.tenant_id=NEW.tenant_id AND v.workspace_id=NEW.workspace_id AND v.status='validated'
      AND w.name=NEW.expected_name AND w.settings IS NEW.expected_settings
      AND COALESCE((SELECT revision FROM workspace_configuration_runtime_revisions WHERE tenant_id=NEW.tenant_id AND workspace_id=NEW.workspace_id),0)=NEW.expected_revision
      AND EXISTS (SELECT 1 FROM tenants WHERE id=NEW.tenant_id AND lower(status)='active')
      AND (SELECT id FROM workspace_configuration_versions WHERE tenant_id=NEW.tenant_id AND workspace_id=NEW.workspace_id AND status IN ('active','observed')) IS NEW.expected_active_id
      AND EXISTS (SELECT 1 FROM tenant_users WHERE tenant_id=NEW.tenant_id AND COALESCE(principal_id,id)=NEW.actor_id
        AND lower(status)='active' AND lower(role) IN ('owner','admin'))
  ) THEN RAISE(ABORT, 'configuration_apply_conflict') END;
  UPDATE workspaces SET name=(SELECT json_extract(payload_json,'$.workspace.name') FROM workspace_configuration_versions WHERE id=NEW.version_id),
    settings=NEW.next_settings, updated_at=NEW.applied_at WHERE tenant_id=NEW.tenant_id AND id=NEW.workspace_id;
  UPDATE workspace_configuration_versions SET status='superseded', superseded_at=NEW.applied_at,
    last_action='configuration.supersede', last_actor=NEW.actor_id, last_role=NEW.actor_role, last_trace=NEW.trace_id, last_at=NEW.applied_at
    WHERE tenant_id=NEW.tenant_id AND workspace_id=NEW.workspace_id AND status IN ('active','observed');
  UPDATE workspace_configuration_versions SET status='active', activated_at=NEW.applied_at, observation_json=NULL,
    last_action='configuration.apply', last_actor=NEW.actor_id, last_role=NEW.actor_role, last_trace=NEW.trace_id, last_at=NEW.applied_at
    WHERE id=NEW.version_id AND tenant_id=NEW.tenant_id AND workspace_id=NEW.workspace_id;
END;
CREATE TRIGGER IF NOT EXISTS workspace_configuration_audit_no_update BEFORE UPDATE ON workspace_configuration_audit BEGIN
  SELECT RAISE(ABORT, 'configuration_audit_immutable');
END;
CREATE TRIGGER IF NOT EXISTS workspace_configuration_audit_no_delete BEFORE DELETE ON workspace_configuration_audit BEGIN
  SELECT RAISE(ABORT, 'configuration_audit_immutable');
END;
