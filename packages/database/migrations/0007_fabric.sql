CREATE TABLE IF NOT EXISTS fabric_records (
  id VARCHAR(96) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  schema_version VARCHAR(32) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  canonical_id VARCHAR(96) NOT NULL,
  account_id VARCHAR(96),
  provider_id VARCHAR(80) NOT NULL,
  connection_id VARCHAR(96) NOT NULL,
  external_record_id VARCHAR(160) NOT NULL,
  evidence VARCHAR(32) NOT NULL,
  observed_at TIMESTAMP NULL,
  version INT NOT NULL DEFAULT 1,
  sync_state VARCHAR(32) NOT NULL,
  classification VARCHAR(32) NOT NULL,
  payload JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, workspace_id, id),
  UNIQUE KEY fabric_records_scope_canonical (tenant_id, workspace_id, canonical_id),
  UNIQUE KEY fabric_records_scope_external (tenant_id, workspace_id, provider_id, external_record_id),
  KEY fabric_records_scope_list (tenant_id, workspace_id, created_at),
  KEY fabric_records_scope_entity (tenant_id, workspace_id, entity_type)
);

CREATE TABLE IF NOT EXISTS fabric_artifacts (
  artifact_id VARCHAR(96) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  canonical_id VARCHAR(96) NOT NULL,
  kind VARCHAR(24) NOT NULL,
  storage_class VARCHAR(24) NOT NULL,
  uri TEXT NOT NULL,
  bucket_name VARCHAR(160),
  object_key VARCHAR(512),
  mime_type VARCHAR(120) NOT NULL,
  byte_length BIGINT NOT NULL DEFAULT 0,
  checksum VARCHAR(96) NOT NULL,
  checksum_basis VARCHAR(32) NOT NULL,
  version INT NOT NULL DEFAULT 1,
  evidence VARCHAR(32) NOT NULL,
  availability VARCHAR(32) NOT NULL,
  readback VARCHAR(32) NOT NULL DEFAULT 'not_observed',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, workspace_id, artifact_id),
  UNIQUE KEY fabric_artifacts_scope_artifact (tenant_id, workspace_id, artifact_id),
  KEY fabric_artifacts_scope_list (tenant_id, workspace_id, created_at),
  KEY fabric_artifacts_scope_canonical (tenant_id, workspace_id, canonical_id)
);

CREATE TABLE IF NOT EXISTS fabric_relationships (
  id VARCHAR(96) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  from_canonical_id VARCHAR(96) NOT NULL,
  to_canonical_id VARCHAR(96) NOT NULL,
  relationship_type VARCHAR(80) NOT NULL,
  evidence VARCHAR(32) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, workspace_id, id),
  UNIQUE KEY fabric_relationships_scope_relation (tenant_id, workspace_id, from_canonical_id, to_canonical_id, relationship_type),
  KEY fabric_relationships_scope_from (tenant_id, workspace_id, from_canonical_id),
  KEY fabric_relationships_scope_to (tenant_id, workspace_id, to_canonical_id)
);

CREATE TABLE IF NOT EXISTS fabric_revisions (
  id VARCHAR(96) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  revision INT NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  evidence VARCHAR(32) NOT NULL,
  provider_dispatched BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSON,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, workspace_id, id),
  UNIQUE KEY fabric_revisions_scope_revision (tenant_id, workspace_id, revision),
  KEY fabric_revisions_scope_list (tenant_id, workspace_id, created_at)
);

CREATE TABLE IF NOT EXISTS fabric_projection_indexes (
  id VARCHAR(96) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  projection_type VARCHAR(120) NOT NULL,
  projection_key VARCHAR(160) NOT NULL,
  revision INT NOT NULL,
  payload JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, workspace_id, id),
  UNIQUE KEY fabric_projection_scope (tenant_id, workspace_id, projection_type, projection_key),
  KEY fabric_projection_scope_list (tenant_id, workspace_id, updated_at)
);
