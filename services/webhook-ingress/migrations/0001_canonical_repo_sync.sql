-- Canonical one-way repository synchronization state in authorized D1 (spine-cache).
CREATE TABLE IF NOT EXISTS repo_sync_jobs (
  job_id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  delivery_id TEXT NOT NULL,
  source_repository TEXT NOT NULL,
  source_branch TEXT NOT NULL,
  source_commit TEXT NOT NULL,
  changed_paths_json TEXT NOT NULL,
  affected_packages_json TEXT NOT NULL,
  target_consumers_json TEXT NOT NULL,
  requires_compatibility_review INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('queued', 'dispatching', 'awaiting_runner', 'completed', 'failed', 'ignored')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_repo_sync_jobs_commit
  ON repo_sync_jobs (source_commit, status);

CREATE TABLE IF NOT EXISTS repo_sync_consumer_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  consumer_repo TEXT NOT NULL,
  source_commit TEXT NOT NULL,
  sync_branch TEXT,
  pr_number INTEGER,
  pr_url TEXT,
  target_commit_sha TEXT,
  validation_passed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('pending', 'pr_open', 'merged', 'blocked', 'failed', 'skipped')),
  details_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_repo_sync_consumer_runs_job
  ON repo_sync_consumer_runs (job_id, consumer_repo);
