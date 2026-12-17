-- =============================================================================
-- Migration 001: Create scheduled_tasks table
-- Task Management MCP — Canonical task registry for Hermes scheduled tasks.
--
-- Supports two execution models:
--   trigger_type = 'cron' / 'interval' — time-based (Scheduler DO alarm)
--   trigger_type = 'event'             — event-based (Signal Engine subscription)
-- =============================================================================

CREATE TABLE IF NOT EXISTS scheduled_tasks (
    -- ── Core identity ──────────────────────────────────────────────────────
    id              TEXT PRIMARY KEY,                 -- UUID (assigned by application)
    name            TEXT NOT NULL,                    -- Human-readable task name
    tenant_id       TEXT NOT NULL,                    -- Tenant scoping
    workspace_id    TEXT,                             -- Optional workspace scoping
    owner_id        TEXT NOT NULL,                    -- Creator / responsible user

    -- ── Trigger definition ─────────────────────────────────────────────────
    trigger_type    TEXT NOT NULL DEFAULT 'cron',     -- 'cron' | 'interval' | 'event'
    schedule        TEXT,                             -- Cron expression ("0 */6 * * *") or interval ("every 5m")
    event_pattern   TEXT,                             -- Event type filter (e.g. "provider.salesforce.opportunity.updated")
    event_filter    TEXT,                             -- JSON filter expression for event data

    -- ── Execution definition ───────────────────────────────────────────────
    capability      TEXT NOT NULL,                    -- Fully-qualified MCP Pool capability (e.g. "customer.health.compute")
    input_json      TEXT NOT NULL DEFAULT '{}',       -- Static input params passed to the capability
    governance_policy TEXT NOT NULL DEFAULT 'auto-approve', -- 'auto-approve' | 'tier-1' | 'hitl-required' | <policy-doc-key>

    -- ── Execution control ──────────────────────────────────────────────────
    retry_policy_json TEXT NOT NULL DEFAULT '{"maxRetries":3,"backoff":"exponential","initialDelayMs":5000}',
    timeout_seconds INTEGER NOT NULL DEFAULT 300,

    -- ── Lifecycle ──────────────────────────────────────────────────────────
    enabled         INTEGER NOT NULL DEFAULT 1,       -- 0 = paused/disabled
    status          TEXT NOT NULL DEFAULT 'idle',      -- 'idle' | 'running' | 'failed' | 'paused'

    -- ── Runtime tracking ───────────────────────────────────────────────────
    last_run_at     TEXT,                             -- ISO 8601 of last execution start
    next_run_at     TEXT,                             -- ISO 8601 of next scheduled run
    last_run_status TEXT,                             -- 'success' | 'failed' | 'timeout'
    total_runs      INTEGER NOT NULL DEFAULT 0,
    total_errors    INTEGER NOT NULL DEFAULT 0,
    last_error      TEXT,                             -- Last error message

    -- ── Audit ──────────────────────────────────────────────────────────────
    created_at      TEXT NOT NULL,                    -- ISO 8601
    updated_at      TEXT NOT NULL                     -- ISO 8601
);

-- ── Indexes ─────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_st_tenant_enabled
    ON scheduled_tasks(tenant_id, enabled);

CREATE INDEX IF NOT EXISTS idx_st_next_run
    ON scheduled_tasks(next_run_at)
    WHERE enabled = 1;

CREATE INDEX IF NOT EXISTS idx_st_capability
    ON scheduled_tasks(capability);

CREATE INDEX IF NOT EXISTS idx_st_trigger_type
    ON scheduled_tasks(trigger_type);

CREATE INDEX IF NOT EXISTS idx_st_owner
    ON scheduled_tasks(owner_id);

-- =============================================================================
-- Task execution log — append-only history of every task run
-- =============================================================================

CREATE TABLE IF NOT EXISTS task_execution_log (
    id              TEXT PRIMARY KEY,                 -- UUID
    task_id         TEXT NOT NULL,                    -- FK → scheduled_tasks.id
    tenant_id       TEXT NOT NULL,
    status          TEXT NOT NULL,                    -- 'pending' | 'running' | 'completed' | 'failed' | 'timeout'
    trigger         TEXT NOT NULL DEFAULT 'scheduled',-- 'scheduled' | 'manual' | 'event'
    input_snapshot  TEXT,                             -- Input params at time of execution
    result_snapshot TEXT,                             -- Output from the capability invocation
    started_at      TEXT NOT NULL,                    -- ISO 8601
    completed_at    TEXT,                             -- ISO 8601
    duration_ms     INTEGER,
    error_message   TEXT,
    retry_attempt   INTEGER NOT NULL DEFAULT 0,
    correlation_id  TEXT,                             -- Trace correlation ID
    created_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tel_task_id
    ON task_execution_log(task_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tel_tenant
    ON task_execution_log(tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tel_status
    ON task_execution_log(status);
