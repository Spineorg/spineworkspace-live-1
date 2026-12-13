-- TEST LANE ONLY — second pass of the context-fetch read-path alignment for
-- test D1 a57dcbee-1fe6-4e10-bad7-f2a1283ca2a1. Same rules as 0001 (not in
-- migrations_dir; apply statement-by-statement; ignore "duplicate column name").
--
-- Found by the Seeded UAT local dry run (2026-10-06): after 0001, context:fetch
-- still failed with "no such column: formation_json". Test D1 carries older,
-- EMPTY (0 rows) shapes of entity360_projection_snapshots and
-- evidence_bound_ai_outputs, and has no view_context_snapshots (persist target).
-- Additive only: the legacy columns stay; canonical columns are added nullable
-- so the context-fetch SELECTs compile. Known gap: the entity360 snapshot INSERT
-- (entity360 scope + formed state) still hits the legacy NOT NULL
-- entity_spine_id / created_at columns — follow-up, not on the Work page path.

ALTER TABLE entity360_projection_snapshots ADD COLUMN projection_snapshot_id TEXT;
ALTER TABLE entity360_projection_snapshots ADD COLUMN anchor_spine_id TEXT;
ALTER TABLE entity360_projection_snapshots ADD COLUMN formation_json TEXT;
ALTER TABLE entity360_projection_snapshots ADD COLUMN freshness_json TEXT;
ALTER TABLE entity360_projection_snapshots ADD COLUMN formed_at TEXT;
ALTER TABLE entity360_projection_snapshots ADD COLUMN expires_at TEXT;

ALTER TABLE evidence_bound_ai_outputs ADD COLUMN entity_spine_id TEXT;
ALTER TABLE evidence_bound_ai_outputs ADD COLUMN content TEXT;
ALTER TABLE evidence_bound_ai_outputs ADD COLUMN evidence_ids_json TEXT;
ALTER TABLE evidence_bound_ai_outputs ADD COLUMN uncertainty_json TEXT;
ALTER TABLE evidence_bound_ai_outputs ADD COLUMN status TEXT DEFAULT 'active';
ALTER TABLE evidence_bound_ai_outputs ADD COLUMN expires_at TEXT;

CREATE TABLE IF NOT EXISTS view_context_snapshots (
  context_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  workspace_id TEXT,
  principal_id TEXT NOT NULL,
  source_view_id TEXT NOT NULL,
  target_view_id TEXT,
  selected_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE SET NULL,
  context_bundle_json TEXT NOT NULL CHECK (json_valid(context_bundle_json)),
  policy_snapshot_json TEXT NOT NULL CHECK (json_valid(policy_snapshot_json)),
  freshness_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(freshness_summary_json)),
  return_state_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(return_state_json)),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_context_snapshots_active
  ON view_context_snapshots (tenant_id, principal_id, expires_at DESC);
