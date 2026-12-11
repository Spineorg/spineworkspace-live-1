-- 284: durable dead-letter intake for the pipeline queues.
-- Written by services/pipeline/src/ops-dlq.ts. Keyed by (queue, message_id) so redelivery is idempotent.
-- The payload is deliberately not stored: only a SHA-256 digest, the error and the correlation id.
CREATE TABLE IF NOT EXISTS ops_dead_letters (
  queue          TEXT NOT NULL,
  message_id     TEXT NOT NULL,
  attempts       INTEGER NOT NULL,
  payload_sha256 TEXT NOT NULL,
  error          TEXT NOT NULL,
  correlation_id TEXT,
  received_at    TEXT NOT NULL,
  replayed_at    TEXT,
  replay_count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (queue, message_id)
);

CREATE INDEX IF NOT EXISTS idx_ops_dead_letters_received ON ops_dead_letters (received_at DESC);
