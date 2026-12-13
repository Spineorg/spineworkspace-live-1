-- Additive MySQL Knowledge persistence. Runtime adapters never create schema.
-- Binary identifiers preserve signed tenant/workspace/source identity exactly.
CREATE TABLE IF NOT EXISTS knowledge_store_state (
  tenant_id VARBINARY(200) NOT NULL,
  workspace_id VARBINARY(200) NOT NULL,
  schema_version TINYINT UNSIGNED NOT NULL,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, workspace_id),
  CONSTRAINT knowledge_store_version_safe CHECK (schema_version = 1 AND revision <= 9007199254740991)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS knowledge_record_versions (
  tenant_id VARBINARY(200) NOT NULL,
  workspace_id VARBINARY(200) NOT NULL,
  source_id VARBINARY(200) NOT NULL,
  record_id VARBINARY(200) NOT NULL,
  revision BIGINT UNSIGNED NOT NULL,
  record_json JSON NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, source_id, record_id, revision),
  CONSTRAINT knowledge_record_revision_safe CHECK (revision >= 1 AND revision <= 9007199254740991)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS knowledge_event_receipts (
  tenant_id VARBINARY(200) NOT NULL,
  workspace_id VARBINARY(200) NOT NULL,
  source_id VARBINARY(200) NOT NULL,
  event_id VARBINARY(200) NOT NULL,
  receipt_json JSON NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, source_id, event_id)
) ENGINE=InnoDB;

-- The validated checkpoint JSON includes highWatermark, sourceFingerprint and
-- immutable sourceHistory: head SHA and first-parent commit lineage/manifest.
CREATE TABLE IF NOT EXISTS knowledge_source_checkpoints (
  tenant_id VARBINARY(200) NOT NULL,
  workspace_id VARBINARY(200) NOT NULL,
  source_id VARBINARY(200) NOT NULL,
  checkpoint_json JSON NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, source_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS knowledge_retry_jobs (
  tenant_id VARBINARY(200) NOT NULL,
  workspace_id VARBINARY(200) NOT NULL,
  source_id VARBINARY(200) NOT NULL,
  retry_id VARBINARY(200) NOT NULL,
  retry_json JSON NOT NULL,
  PRIMARY KEY (tenant_id, workspace_id, source_id, retry_id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS knowledge_delivery_jobs (
  id VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  tenant_id VARBINARY(200) NOT NULL,
  workspace_id VARBINARY(200) NOT NULL,
  source_id VARBINARY(200) NOT NULL,
  delivery_id VARBINARY(200) NOT NULL,
  payload JSON NOT NULL,
  status VARCHAR(20) NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5,
  next_attempt_at BIGINT NOT NULL,
  claim_token VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NULL,
  lease_expires_at BIGINT NULL,
  progress_position INT NOT NULL DEFAULT 0,
  last_error_code VARCHAR(64) NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE KEY knowledge_delivery_identity (tenant_id, workspace_id, source_id, delivery_id),
  KEY knowledge_delivery_due (status, next_attempt_at, lease_expires_at)
) ENGINE=InnoDB;
