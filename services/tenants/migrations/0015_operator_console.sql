-- Explicit operator grants are provisioned through reviewed administration.
-- No customer membership, tenant slug, email domain or UI role enrolls an operator.
ALTER TABLE tenants ADD COLUMN operator_revision INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS platform_operators (
  principal_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('observer','operator')),
  status TEXT NOT NULL CHECK(status IN ('active','revoked')),
  granted_at TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  expires_at TEXT,
  PRIMARY KEY(principal_id,tenant_id)
);
CREATE TABLE IF NOT EXISTS platform_incidents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  title TEXT NOT NULL,
  severity TEXT NOT NULL CHECK(severity IN ('low','medium','high','critical')),
  state TEXT NOT NULL CHECK(state IN ('open','acknowledged','resolved')),
  revision INTEGER NOT NULL CHECK(revision>0),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  updated_by TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS platform_control_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL, operator_tenant_id TEXT NOT NULL,
  request_key TEXT NOT NULL, request_hash TEXT NOT NULL,
  operation TEXT NOT NULL CHECK(operation IN ('rename_tenant','create_incident','transition_incident','review_release')),
  target_id TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
  reason TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(actor_id,operator_tenant_id,request_key)
);
CREATE INDEX IF NOT EXISTS idx_platform_control_events_target ON platform_control_events(target_id,created_at DESC,id DESC);
CREATE TRIGGER IF NOT EXISTS platform_control_events_immutable_update BEFORE UPDATE ON platform_control_events
BEGIN SELECT RAISE(ABORT,'immutable_control_event'); END;
CREATE TRIGGER IF NOT EXISTS platform_control_events_immutable_delete BEFORE DELETE ON platform_control_events
BEGIN SELECT RAISE(ABORT,'immutable_control_event'); END;
-- One event insert and its state change commit together. Guard authority again
-- inside the write so revocation between the request read and commit wins.
CREATE TRIGGER IF NOT EXISTS platform_control_authority BEFORE INSERT ON platform_control_events
BEGIN
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM platform_operators o JOIN tenant_users m ON m.tenant_id=o.tenant_id AND COALESCE(m.principal_id,m.id)=o.principal_id
   JOIN tenants t ON t.id=o.tenant_id
   WHERE o.principal_id=NEW.actor_id AND o.tenant_id=NEW.operator_tenant_id AND o.status='active' AND o.role='operator'
     AND (o.expires_at IS NULL OR julianday(o.expires_at)>julianday('now'))
     AND lower(m.status)='active' AND lower(m.role) IN ('owner','admin') AND lower(t.status)='active'
 ) THEN RAISE(ABORT,'operator_revoked') END;
END;
CREATE TRIGGER IF NOT EXISTS platform_control_rename AFTER INSERT ON platform_control_events WHEN NEW.operation='rename_tenant'
BEGIN
 UPDATE tenants SET name=json_extract(NEW.payload,'$.name'),updated_at=NEW.created_at,operator_revision=operator_revision+1
 WHERE id=NEW.target_id AND name=json_extract(NEW.payload,'$.previousName') AND updated_at=json_extract(NEW.payload,'$.previousUpdatedAt')
   AND operator_revision=json_extract(NEW.payload,'$.previousRevision');
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'control_revision_conflict') END;
END;
CREATE TRIGGER IF NOT EXISTS platform_control_incident_create AFTER INSERT ON platform_control_events WHEN NEW.operation='create_incident'
BEGIN
 INSERT INTO platform_incidents(id,tenant_id,title,severity,state,revision,created_by,created_at,updated_by,updated_at)
 SELECT NEW.target_id,json_extract(NEW.payload,'$.tenantId'),json_extract(NEW.payload,'$.title'),json_extract(NEW.payload,'$.severity'),'open',1,NEW.actor_id,NEW.created_at,NEW.actor_id,NEW.created_at
 WHERE EXISTS(SELECT 1 FROM tenants WHERE id=json_extract(NEW.payload,'$.tenantId'));
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'control_target_missing') END;
END;
CREATE TRIGGER IF NOT EXISTS platform_control_incident_transition AFTER INSERT ON platform_control_events WHEN NEW.operation='transition_incident'
BEGIN
 UPDATE platform_incidents SET state=json_extract(NEW.payload,'$.state'),revision=revision+1,updated_by=NEW.actor_id,updated_at=NEW.created_at
 WHERE id=NEW.target_id AND revision=json_extract(NEW.payload,'$.expectedRevision')
   AND ((state='open' AND json_extract(NEW.payload,'$.state')='acknowledged')
     OR (state='acknowledged' AND json_extract(NEW.payload,'$.state') IN ('open','resolved'))
     OR (state='resolved' AND json_extract(NEW.payload,'$.state')='open'));
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'control_revision_conflict') END;
END;
-- Release reviews never dispatch or change deployment state. The application
-- inserts only while the exact observed deployment revision still matches.
