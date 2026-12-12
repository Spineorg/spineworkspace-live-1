-- Private per-user company intake ledger. Not shared workspace activation configuration.
CREATE TABLE IF NOT EXISTS personal_hubspot_activations (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, workspace_id TEXT NOT NULL, actor_id TEXT NOT NULL,
 grant_id TEXT NOT NULL, intent_id TEXT NOT NULL, intent_version INTEGER NOT NULL,
 portal_id TEXT NOT NULL, company_id TEXT NOT NULL, work_id TEXT NOT NULL,
 trace_id TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL CHECK(state IN ('pending','preparing','queued','delivery_unconfirmed')),
 claim_id TEXT, lease_until TEXT, envelope_json TEXT, envelope_hash TEXT, intake_event_id TEXT,
 last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(tenant_id,workspace_id,actor_id,grant_id,work_id)
);
CREATE INDEX IF NOT EXISTS idx_personal_hubspot_activation_owner ON personal_hubspot_activations(tenant_id,workspace_id,actor_id,updated_at);
