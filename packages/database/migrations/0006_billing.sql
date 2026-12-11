CREATE TABLE IF NOT EXISTS billing_customers (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  external_customer_id VARCHAR(160) NOT NULL,
  email VARCHAR(160),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY billing_customer_scope_external (tenant_id, workspace_id, provider, external_customer_id),
  UNIQUE KEY billing_customer_provider_external (provider, external_customer_id)
);

CREATE TABLE IF NOT EXISTS billing_subscriptions (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  external_subscription_id VARCHAR(160) NOT NULL,
  external_customer_id VARCHAR(160) NOT NULL,
  status VARCHAR(32) NOT NULL,
  plan_key VARCHAR(96),
  price_id VARCHAR(160),
  current_period_start TIMESTAMP NULL,
  current_period_end TIMESTAMP NULL,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  last_event_created BIGINT NOT NULL DEFAULT 0,
  last_event_id VARCHAR(160),
  reconciliation_state VARCHAR(32) NOT NULL DEFAULT 'pending',
  reconciled_at TIMESTAMP NULL,
  readback_hash VARCHAR(80),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY billing_subscription_provider_external (provider, external_subscription_id)
);

CREATE TABLE IF NOT EXISTS billing_invoices (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  external_invoice_id VARCHAR(160) NOT NULL,
  external_customer_id VARCHAR(160) NOT NULL,
  external_subscription_id VARCHAR(160),
  status VARCHAR(32) NOT NULL,
  collection_state VARCHAR(32) NOT NULL,
  amount_due INT NOT NULL,
  amount_paid INT NOT NULL,
  amount_remaining INT NOT NULL,
  currency VARCHAR(3) NOT NULL,
  hosted_invoice_url TEXT,
  invoice_pdf TEXT,
  period_start TIMESTAMP NULL,
  period_end TIMESTAMP NULL,
  last_event_created BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY billing_invoice_provider_external (provider, external_invoice_id)
);

CREATE TABLE IF NOT EXISTS billing_entitlements (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  state VARCHAR(32) NOT NULL,
  reason VARCHAR(96) NOT NULL,
  plan_key VARCHAR(96),
  external_subscription_id VARCHAR(160),
  source_event_id VARCHAR(160),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY billing_entitlement_scope (tenant_id, workspace_id)
);

CREATE TABLE IF NOT EXISTS billing_provider_events (
  id VARCHAR(192) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  external_event_id VARCHAR(160) NOT NULL,
  event_type VARCHAR(96) NOT NULL,
  event_created BIGINT NOT NULL,
  payload_sha256 VARCHAR(80) NOT NULL,
  processing_state VARCHAR(32) NOT NULL,
  evidence JSON NOT NULL,
  received_at TIMESTAMP NOT NULL,
  processed_at TIMESTAMP NULL,
  UNIQUE KEY billing_event_provider_external (provider, external_event_id)
);

CREATE TABLE IF NOT EXISTS billing_audit_events (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  action VARCHAR(96) NOT NULL,
  actor VARCHAR(96) NOT NULL,
  correlation_id VARCHAR(96) NOT NULL,
  state VARCHAR(32) NOT NULL,
  evidence JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
