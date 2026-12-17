-- Deployment MCP records — platform-operator tenant scope.
CREATE TABLE IF NOT EXISTS deployments (
  id TEXT PRIMARY KEY,
  service TEXT NOT NULL,
  environment TEXT NOT NULL,
  version TEXT NOT NULL,
  git_commit TEXT,
  status TEXT NOT NULL,
  deployed_by TEXT NOT NULL,
  provider TEXT NOT NULL,
  rollback_available INTEGER NOT NULL DEFAULT 0,
  rollback_version TEXT,
  health TEXT,
  provider_deployment_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deployments_service_env
  ON deployments (service, environment, updated_at DESC);
