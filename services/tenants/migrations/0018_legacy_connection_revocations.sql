-- Explicit local revocation of retained legacy records; no broker/provider calls.
CREATE TABLE legacy_connection_revocations (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, actor_id, request_key)
);
CREATE TRIGGER legacy_connection_revoke_authority BEFORE INSERT ON legacy_connection_revocations BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM tenant_users u JOIN tenants t ON t.id=u.tenant_id
    WHERE u.tenant_id=NEW.tenant_id AND COALESCE(u.principal_id,u.id)=NEW.actor_id
      AND lower(u.status)='active' AND t.status='active'
  ) THEN RAISE(ABORT,'legacy_connection_authority_changed') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM connectors WHERE tenant_id=NEW.tenant_id AND user_id=NEW.actor_id AND provider=NEW.provider
  ) THEN RAISE(ABORT,'legacy_connection_missing') END;
END;
CREATE TRIGGER legacy_connection_revoke_apply AFTER INSERT ON legacy_connection_revocations BEGIN
  UPDATE connectors SET status='paused', access_token=NULL, refresh_token=NULL, expires_at=NULL,
    sync_enabled=0, updated_at=NEW.recorded_at,
    metadata=json_set(json_remove(CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,
      '$.enc_client_secret'), '$.disconnected_at',NEW.recorded_at)
  WHERE tenant_id=NEW.tenant_id AND user_id=NEW.actor_id AND provider=NEW.provider;
END;
CREATE TRIGGER legacy_connection_revoke_immutable_update BEFORE UPDATE ON legacy_connection_revocations BEGIN
  SELECT RAISE(ABORT,'legacy_connection_revocation_immutable');
END;
CREATE TRIGGER legacy_connection_revoke_immutable_delete BEFORE DELETE ON legacy_connection_revocations BEGIN
  SELECT RAISE(ABORT,'legacy_connection_revocation_immutable');
END;
