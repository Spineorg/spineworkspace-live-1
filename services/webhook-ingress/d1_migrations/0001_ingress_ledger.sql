-- Webhook ingress: delivery ledger, quarantine and checkpoints (Cloudflare D1)
--
-- Same spine-cache D1 the gateway and connector-sync already use, so ingress
-- state lives beside the rest of the Cloudflare product plane (DECISION 22).
--
-- The delivery ledger is the idempotency anchor: `delivery_key` is the primary
-- key, so a duplicate delivery cannot create a second row and therefore cannot
-- create a second record downstream.

CREATE TABLE IF NOT EXISTS ingress_deliveries (
  delivery_key TEXT PRIMARY KEY,
  tenant_id TEXT,
  provider TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  delivery_id TEXT,
  payload_digest TEXT NOT NULL,
  trace_id TEXT NOT NULL,
  received_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'claimed',
  attempt INTEGER NOT NULL DEFAULT 0,
  outcome TEXT,
  outcome_detail TEXT,
  -- Digest of the handoff produced at first ingest. A checkpoint replay must
  -- reproduce this exact digest, which is how "same normalized result" is proven.
  handoff_digest TEXT,
  -- The envelope is retained so a replay can re-drive it verbatim.
  envelope TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ingress_deliveries_tenant_provider
  ON ingress_deliveries(tenant_id, provider, received_at);

CREATE INDEX IF NOT EXISTS idx_ingress_deliveries_status
  ON ingress_deliveries(status);

CREATE INDEX IF NOT EXISTS idx_ingress_deliveries_received_at
  ON ingress_deliveries(received_at);

-- Payloads we refuse to process are retained verbatim with provenance.
-- Nothing is dropped silently.
CREATE TABLE IF NOT EXISTS ingress_quarantine (
  id TEXT PRIMARY KEY,
  delivery_key TEXT,
  tenant_id TEXT,
  provider TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  reason_detail TEXT,
  raw_body TEXT,
  headers TEXT,
  provenance TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  resolution TEXT
);

CREATE INDEX IF NOT EXISTS idx_ingress_quarantine_tenant
  ON ingress_quarantine(tenant_id, created_at);

CREATE INDEX IF NOT EXISTS idx_ingress_quarantine_reason
  ON ingress_quarantine(reason_code);

CREATE INDEX IF NOT EXISTS idx_ingress_quarantine_created_at
  ON ingress_quarantine(created_at);

-- Replay anchors. One row per consumption window per source.
CREATE TABLE IF NOT EXISTS ingress_checkpoints (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  cursor TEXT,
  high_watermark TEXT,
  records_ingested INTEGER NOT NULL DEFAULT 0,
  records_quarantined INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'in_progress',
  job_id TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ingress_checkpoints_source
  ON ingress_checkpoints(tenant_id, provider, source_kind, created_at);
