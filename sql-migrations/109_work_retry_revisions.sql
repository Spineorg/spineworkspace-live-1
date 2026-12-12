-- D1 (Pipeline CACHE_DB): immutable Work intents ordered by this database's
-- durable sequence. Apply before the corresponding Pipeline writer release.
-- Never reset/copy this sequence independently of its canonical Neon records.
CREATE TABLE IF NOT EXISTS pipeline_work_write_revisions (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  intent_id TEXT NOT NULL UNIQUE
);
ALTER TABLE pipeline_work_retry_events ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pipeline_work_retry_events ADD COLUMN operation TEXT NOT NULL DEFAULT 'write';
CREATE UNIQUE INDEX IF NOT EXISTS idx_work_retry_revision
  ON pipeline_work_retry_events(revision) WHERE revision > 0;

-- The old type:record key retained the first payload, even after later writes.
-- Its actual ordering cannot be reconstructed. Preserve evidence for explicit
-- reconciliation; replaying it could overwrite more recent canonical data.
UPDATE pipeline_work_retry_events
SET status = 'requires_review', last_error = 'legacy_unfenced_intent'
WHERE status = 'pending' AND revision = 0;
