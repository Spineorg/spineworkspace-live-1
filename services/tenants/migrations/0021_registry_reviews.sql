-- A companion to the operator audit ledger. This records inspections only;
-- configuration definitions and capability/runtime state retain their owners.
CREATE TABLE IF NOT EXISTS platform_registry_reviews (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  operator_tenant_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  snapshot_hash TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK(verdict IN ('reviewed','needs_attention')),
  reason TEXT NOT NULL,
  evidence TEXT NOT NULL CHECK(json_valid(evidence)),
  created_at TEXT NOT NULL,
  UNIQUE(actor_id,operator_tenant_id,workspace_id,request_key)
);
CREATE INDEX IF NOT EXISTS platform_registry_reviews_scope
  ON platform_registry_reviews(operator_tenant_id,workspace_id,created_at DESC,id DESC);
CREATE TRIGGER IF NOT EXISTS platform_registry_reviews_immutable_update BEFORE UPDATE ON platform_registry_reviews
BEGIN SELECT RAISE(ABORT,'immutable_registry_review'); END;
CREATE TRIGGER IF NOT EXISTS platform_registry_reviews_immutable_delete BEFORE DELETE ON platform_registry_reviews
BEGIN SELECT RAISE(ABORT,'immutable_registry_review'); END;
CREATE TRIGGER IF NOT EXISTS platform_registry_reviews_authority BEFORE INSERT ON platform_registry_reviews
BEGIN
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM platform_operators o
   JOIN tenant_users m ON m.tenant_id=o.tenant_id AND COALESCE(m.principal_id,m.id)=o.principal_id
   JOIN tenants t ON t.id=o.tenant_id
   JOIN workspaces w ON w.tenant_id=o.tenant_id AND w.id=NEW.workspace_id
   WHERE o.principal_id=NEW.actor_id AND o.tenant_id=NEW.operator_tenant_id
     AND o.status='active' AND o.role='operator'
     AND (o.expires_at IS NULL OR julianday(o.expires_at)>julianday('now'))
     AND lower(m.status)='active' AND lower(m.role) IN ('owner','admin') AND lower(t.status)='active'
 ) THEN RAISE(ABORT,'operator_revoked') END;
END;
