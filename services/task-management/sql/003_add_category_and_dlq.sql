-- =============================================================================
-- Migration 003: Add task category and dead-letter reason
-- Task Management MCP — supports the 12 canonical task categories.
-- =============================================================================

ALTER TABLE scheduled_tasks ADD COLUMN category TEXT;
ALTER TABLE scheduled_tasks ADD COLUMN dead_letter_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_st_category ON scheduled_tasks(category);
CREATE INDEX IF NOT EXISTS idx_st_dlq_reason ON scheduled_tasks(dead_letter_reason);
