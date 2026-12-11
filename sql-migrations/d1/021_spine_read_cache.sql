-- Migration: 021_spine_read_cache.sql
-- Description: Spine-cache read anchor (G-20). One row per
--   (tenant_id, workspace_id, capability_id): the freshness/completeness
--   evidence a materialized read plane must stamp for a cached semantic read
--   to resolve through the canonical resolver's `spine-cache` rung.
--
--   The resolver's D1SpineCacheLookup reads this table ONLY — it never
--   fabricates freshness. materialized_at is compared against the per-call or
--   provider-policy staleness budget; complete gates partial coverage. A row
--   is written by the plane that materializes the read (pipeline/projection
--   materialization track); resolution and writing stay separate duties.
--
--   This table lives on the shared edge cache database
--   (spineworkspace-spine-cache) — the designated Spine Cache plane — not on
--   the canonical Neon spine, and carries no business records.

CREATE TABLE IF NOT EXISTS spine_read_cache (
  tenant_id       TEXT NOT NULL,
  workspace_id    TEXT NOT NULL,
  capability_id   TEXT NOT NULL,
  materialized_at TEXT NOT NULL,
  complete        INTEGER NOT NULL DEFAULT 0,
  producer        TEXT,
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, workspace_id, capability_id)
);

CREATE INDEX IF NOT EXISTS idx_spine_read_cache_tenant
  ON spine_read_cache (tenant_id, workspace_id, capability_id);
