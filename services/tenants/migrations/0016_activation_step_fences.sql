-- A close batch must prove it still owns the exact live step attempt.
-- CHECK failure aborts the entire D1 batch before configuration/coverage/evidence writes.
CREATE TABLE IF NOT EXISTS platform_activation_step_commits (
 run_id TEXT NOT NULL,
 tenant_id TEXT NOT NULL,
 workspace_id TEXT NOT NULL,
 step_id TEXT NOT NULL,
 attempt INTEGER NOT NULL,
 proof INTEGER NOT NULL CHECK(proof=1),
 committed_at TEXT NOT NULL,
 PRIMARY KEY(run_id,step_id,attempt)
);
CREATE INDEX IF NOT EXISTS platform_activation_step_commits_scope
 ON platform_activation_step_commits(tenant_id,workspace_id,run_id);
