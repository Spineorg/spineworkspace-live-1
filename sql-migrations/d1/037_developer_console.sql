-- Additive developer activity and private delivery owner. No runtime is provisioned here.
CREATE TABLE IF NOT EXISTS developer_checks (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, actor_id TEXT NOT NULL,
 request_key TEXT NOT NULL, operation_id TEXT NOT NULL, method TEXT NOT NULL CHECK(method='GET'), path TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('running','completed','unavailable')), status_code INTEGER,
 duration_ms INTEGER, created_at TEXT NOT NULL, completed_at TEXT,
 UNIQUE(tenant_id,workspace_id,actor_id,request_key)
);
CREATE INDEX IF NOT EXISTS developer_checks_scope ON developer_checks(tenant_id,workspace_id,created_at DESC);
CREATE TABLE IF NOT EXISTS developer_webhooks (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL,
 event_type TEXT NOT NULL CHECK(event_type='developer.check.completed'), secret_ciphertext TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('active','paused','revoked')), revision INTEGER NOT NULL DEFAULT 1,
 created_by TEXT NOT NULL, updated_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 request_key TEXT NOT NULL, request_hash TEXT NOT NULL, UNIQUE(tenant_id,workspace_id,created_by,request_key)
);
CREATE INDEX IF NOT EXISTS developer_webhooks_scope ON developer_webhooks(tenant_id,workspace_id,state);
CREATE TABLE IF NOT EXISTS developer_delivery_outbox (
 id TEXT PRIMARY KEY, event_id TEXT NOT NULL, endpoint_id TEXT NOT NULL REFERENCES developer_webhooks(id),
 tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, payload_json TEXT NOT NULL, payload_sha256 TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('queued','sending','retry','held','cancelled','delivered','failed')),
 attempts INTEGER NOT NULL DEFAULT 0, claim_id TEXT, lease_until TEXT, next_attempt_at TEXT NOT NULL,
 created_at TEXT NOT NULL, delivered_at TEXT, receipt_json TEXT, last_error TEXT,
 UNIQUE(event_id,endpoint_id)
);
CREATE INDEX IF NOT EXISTS developer_outbox_scope ON developer_delivery_outbox(tenant_id,workspace_id,created_at DESC);
CREATE INDEX IF NOT EXISTS developer_outbox_pending ON developer_delivery_outbox(state,next_attempt_at);
CREATE INDEX IF NOT EXISTS developer_outbox_leases ON developer_delivery_outbox(state,lease_until);
CREATE TABLE IF NOT EXISTS developer_delivery_attempts (
 id TEXT PRIMARY KEY, delivery_id TEXT NOT NULL REFERENCES developer_delivery_outbox(id), attempt INTEGER NOT NULL,
 started_at TEXT NOT NULL, finished_at TEXT, status_code INTEGER,
 outcome TEXT NOT NULL CHECK(outcome IN ('sending','acknowledged','unverified','unavailable','cancelled','held')),
 UNIQUE(delivery_id,attempt)
);
