-- Operational delivery receipts; canonical truth continues through Pipeline.
-- Apply through the D1 migrations lane after 0001_init_signals.sql.
-- Existing rows remain unbound; no guessed historical delivery payload is backfilled.
ALTER TABLE signals ADD COLUMN delivery_payload_json TEXT;

CREATE TABLE IF NOT EXISTS signal_deliveries (
  tenant_id TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  signal_id TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  claim_token TEXT,
  lease_expires_at INTEGER,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  delivered_at INTEGER,
  last_error TEXT,
  PRIMARY KEY (tenant_id, subscription_id, signal_id)
);
CREATE INDEX IF NOT EXISTS idx_signal_deliveries_pending
  ON signal_deliveries(tenant_id, delivered_at, lease_expires_at);
