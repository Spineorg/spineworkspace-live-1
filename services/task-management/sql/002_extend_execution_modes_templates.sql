-- =============================================================================
-- Migration 002: Extend for 4 execution modes + template tracking
--
-- Adds:
--   - trigger_type values 'continuous' and 'conditional'
--   - condition_json for conditional triggers
--   - poll_interval_seconds for continuous mode
--   - template_id to track which template a task was created from
--   - task_templates table for the built-in template registry
-- =============================================================================

-- ── Extend scheduled_tasks ──────────────────────────────────────────────────

-- SQLite doesn't support ALTER COLUMN to change constraints, but the column
-- already accepts any string. The trigger_type CHECK was never enforced at the
-- DB level (it's enforced in the TypeScript types + handlers). So this migration
-- only adds the new columns.

ALTER TABLE scheduled_tasks ADD COLUMN condition_json TEXT;
-- JSON expression evaluated by the capability; if result is truthy, task runs.
-- Example: {"metric": "customer.health.score", "operator": "lt", "threshold": 60}

ALTER TABLE scheduled_tasks ADD COLUMN poll_interval_seconds INTEGER;
-- For trigger_type = 'continuous': how often to poll (minimum 60 seconds).

ALTER TABLE scheduled_tasks ADD COLUMN template_id TEXT;
-- FK → task_templates.id. Tracks which built-in template this task was created from.

-- ── Task templates (built-in catalog) ───────────────────────────────────────

CREATE TABLE IF NOT EXISTS task_templates (
    id              TEXT PRIMARY KEY,                 -- Template identifier (e.g. "daily-workspace-brief")
    name            TEXT NOT NULL,                    -- Human-readable template name
    category        TEXT NOT NULL DEFAULT 'automation', -- 'automation' | 'watch' | 'memory' | 'ai' | 'integration' | 'infrastructure' | 'governance' | 'security' | 'workspace' | 'agent' | 'marketplace' | 'observability'
    description     TEXT,                             -- What this template does
    icon            TEXT,                             -- Emoji or icon key
    trigger_type    TEXT NOT NULL DEFAULT 'cron',     -- Default trigger type
    schedule        TEXT,                             -- Default schedule
    event_pattern   TEXT,                             -- Default event pattern (for event-based)
    condition_json  TEXT,                             -- Default condition (for conditional)
    capability      TEXT NOT NULL,                    -- MCP Pool capability to invoke
    input_json      TEXT NOT NULL DEFAULT '{}',       -- Default input params
    governance_policy TEXT NOT NULL DEFAULT 'auto-approve',
    retry_policy_json TEXT NOT NULL DEFAULT '{"maxRetries":3,"backoff":"exponential","initialDelayMs":5000}',
    timeout_seconds INTEGER NOT NULL DEFAULT 300,
    tags            TEXT,                             -- JSON array of search tags
    enabled         INTEGER NOT NULL DEFAULT 1,       -- 0 = hidden from catalog
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tt_category ON task_templates(category, enabled);
CREATE INDEX IF NOT EXISTS idx_tt_id ON task_templates(id);
