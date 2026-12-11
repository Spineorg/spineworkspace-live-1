-- Work Canonical Retry Outbox — durable intent for spine.work_records /
-- decision_records / commitment_records / continuity_runs writes.
--
-- A canonical write that fails after the request returns used to lose the
-- record silently: the caller got { success: false } and nothing captured
-- the intent, so a worker restart meant the write never happened. This
-- table persists the retry intent in the same process step (D1), so any
-- later drain — the scheduled handler or the next write request — can
-- replay it against Neon.
--
-- Lifecycle:
--   pending    — intent recorded; canonical write not yet confirmed.
--                Drained (replayed) by the scheduled handler / next request.
--   succeeded  — canonical write confirmed by readback.
--   exhausted  — replay attempts exceeded the cap: audited loss, never
--                silently dropped.
--
-- id is deterministic (record_type:record_id) so replayed intents dedupe
-- via ON CONFLICT — the same record can never queue two live intents.

CREATE TABLE IF NOT EXISTS pipeline_work_retry_events (
  id TEXT PRIMARY KEY,                  -- '{record_type}:{record_id}'
  tenant_id TEXT NOT NULL,
  record_type TEXT NOT NULL,            -- work | decision | commitment | continuity_run
  record_id TEXT NOT NULL,
  payload TEXT NOT NULL,                -- JSON canonical record
  status TEXT NOT NULL DEFAULT 'pending', -- pending | succeeded | exhausted
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT,
  succeeded_at TEXT,
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_work_retry_status
  ON pipeline_work_retry_events(status, created_at);

CREATE INDEX IF NOT EXISTS idx_work_retry_tenant
  ON pipeline_work_retry_events(tenant_id, status);
