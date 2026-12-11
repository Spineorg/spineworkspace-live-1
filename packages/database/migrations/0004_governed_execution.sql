CREATE TABLE IF NOT EXISTS tenant_connector_bindings (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  provider_id VARCHAR(80) NOT NULL,
  subject_type VARCHAR(16) NOT NULL,
  subject_id VARCHAR(96) NOT NULL,
  transport VARCHAR(32) NOT NULL,
  capability_id VARCHAR(120) NOT NULL,
  lifecycle_stage VARCHAR(32) NOT NULL,
  oauth_custody VARCHAR(48) NOT NULL,
  credential_ref VARCHAR(240) NOT NULL,
  readback_state VARCHAR(32) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS governed_action_plans (
  plan_hash VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  binding_id VARCHAR(96) NOT NULL,
  capability_id VARCHAR(120) NOT NULL,
  operation VARCHAR(120) NOT NULL,
  payload JSON NOT NULL,
  expected_state JSON NOT NULL,
  state VARCHAR(32) NOT NULL,
  correlation_id VARCHAR(96) NOT NULL,
  created_by VARCHAR(96) NOT NULL,
  approved_by VARCHAR(96),
  audit_reason TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sync_journal_events (
  id VARCHAR(96) PRIMARY KEY,
  origin_event_id VARCHAR(160) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  provider_id VARCHAR(80) NOT NULL,
  connection_id VARCHAR(96) NOT NULL,
  direction VARCHAR(16) NOT NULL,
  state VARCHAR(32) NOT NULL,
  plan_hash VARCHAR(96),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY sync_journal_origin_unique (tenant_id, workspace_id, provider_id, connection_id, origin_event_id)
);

INSERT IGNORE INTO tenant_connector_bindings (id, tenant_id, workspace_id, provider_id, subject_type, subject_id, transport, capability_id, lifecycle_stage, oauth_custody, credential_ref, readback_state) VALUES
  ('conn_salesforce_revenue', 'tenant-development', 'workspace-development', 'salesforce', 'organization', 'tenant-development', 'mcp', 'connector.binding.suspend', 'authorized_sample', 'spine-broker', 'vault://development/salesforce', 'matched_sample');
