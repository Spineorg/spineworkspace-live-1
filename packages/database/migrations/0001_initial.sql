CREATE TABLE IF NOT EXISTS tenants (
  id VARCHAR(64) PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  profile VARCHAR(32) NOT NULL,
  environment VARCHAR(16) NOT NULL,
  region VARCHAR(32) NOT NULL DEFAULT 'us',
  residency VARCHAR(32) NOT NULL DEFAULT 'default',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS workspaces (
  id VARCHAR(64) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  slug VARCHAR(80) NOT NULL,
  name VARCHAR(120) NOT NULL,
  environment VARCHAR(16) NOT NULL,
  operating_profile VARCHAR(80),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY workspaces_tenant_slug_unique (tenant_id, slug),
  KEY workspaces_tenant_index (tenant_id),
  CONSTRAINT workspaces_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS principals (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  subject_type VARCHAR(16) NOT NULL,
  subject_id VARCHAR(96) NOT NULL,
  runtime_profile VARCHAR(32) NOT NULL,
  profile_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY principals_subject_unique (tenant_id, subject_type, subject_id),
  KEY principals_tenant_index (tenant_id),
  CONSTRAINT principals_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS connection_records (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  provider_id VARCHAR(80) NOT NULL,
  subject_type VARCHAR(16) NOT NULL,
  subject_id VARCHAR(96) NOT NULL,
  lifecycle_stage VARCHAR(24) NOT NULL DEFAULT 'available',
  oauth_custody VARCHAR(32),
  readback_state VARCHAR(32) NOT NULL DEFAULT 'not_observed',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY connection_tenant_workspace_index (tenant_id, workspace_id),
  CONSTRAINT connection_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  CONSTRAINT connection_workspace_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS runtime_bindings (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  principal_id VARCHAR(96) NOT NULL,
  listing_id VARCHAR(120) NOT NULL,
  state VARCHAR(32) NOT NULL DEFAULT 'evidence_required',
  bound BOOLEAN NOT NULL DEFAULT FALSE,
  plan_hash VARCHAR(96),
  evidence JSON,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY runtime_binding_scope_index (tenant_id, workspace_id, principal_id),
  CONSTRAINT runtime_binding_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  CONSTRAINT runtime_binding_workspace_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
  CONSTRAINT runtime_binding_principal_fk FOREIGN KEY (principal_id) REFERENCES principals(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS evidence_proofs (
  id VARCHAR(96) PRIMARY KEY,
  listing_id VARCHAR(120) NOT NULL,
  level INT NOT NULL DEFAULT 1,
  predicates JSON,
  source TEXT,
  observed_at TIMESTAMP NULL,
  expires_at TIMESTAMP NULL,
  contract_drift BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY evidence_listing_index (listing_id),
  KEY evidence_expiry_index (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS onboarding_plans (
  plan_hash VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  requested_profile VARCHAR(32) NOT NULL,
  runtime_profile_verified BOOLEAN NOT NULL DEFAULT FALSE,
  state VARCHAR(32) NOT NULL DEFAULT 'plan_frozen',
  plan JSON NOT NULL,
  provisioned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY onboarding_scope_index (tenant_id, workspace_id),
  CONSTRAINT onboarding_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  CONSTRAINT onboarding_workspace_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS execution_receipts (
  id VARCHAR(96) PRIMARY KEY,
  plan_hash VARCHAR(96) NOT NULL,
  provider VARCHAR(80) NOT NULL,
  idempotency_key VARCHAR(120) NOT NULL UNIQUE,
  stage VARCHAR(32) NOT NULL DEFAULT 'executing',
  provider_receipt JSON,
  independent_readback JSON,
  canonical_version VARCHAR(96),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY execution_plan_index (plan_hash),
  CONSTRAINT execution_plan_fk FOREIGN KEY (plan_hash) REFERENCES onboarding_plans(plan_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_events (
  id VARCHAR(96) PRIMARY KEY,
  correlation_id VARCHAR(96) NOT NULL,
  tenant_id VARCHAR(64),
  actor VARCHAR(96) NOT NULL,
  action VARCHAR(120) NOT NULL,
  resource VARCHAR(160) NOT NULL,
  outcome VARCHAR(120) NOT NULL,
  policy_version VARCHAR(64),
  retention_lock BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY audit_correlation_index (correlation_id),
  KEY audit_tenant_time_index (tenant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS model_routes (
  id VARCHAR(96) PRIMARY KEY,
  profile VARCHAR(32) NOT NULL,
  task_class VARCHAR(80) NOT NULL,
  primary_model VARCHAR(120) NOT NULL,
  fallback_model VARCHAR(120),
  state VARCHAR(32) NOT NULL DEFAULT 'declared',
  budget_micros BIGINT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY model_route_profile_index (profile, task_class)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_runs (
  id VARCHAR(96) PRIMARY KEY,
  work_id VARCHAR(96) NOT NULL,
  agent_id VARCHAR(96) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  model_route_id VARCHAR(96),
  context_revision INT UNSIGNED NOT NULL,
  autonomy VARCHAR(24) NOT NULL DEFAULT 'read',
  state VARCHAR(32) NOT NULL DEFAULT 'queued',
  trace JSON,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY agent_work_index (work_id),
  KEY agent_scope_index (tenant_id, workspace_id),
  CONSTRAINT agent_tenant_fk FOREIGN KEY (tenant_id) REFERENCES tenants(id),
  CONSTRAINT agent_workspace_fk FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
  CONSTRAINT agent_route_fk FOREIGN KEY (model_route_id) REFERENCES model_routes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
