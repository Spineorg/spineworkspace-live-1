-- Migration: 015_rename_canonical_versions.sql
-- Description: D1 counterpart of 094 — the dedup version counter is normalizer
--   bookkeeping, not canonical truth (F-001 / GATE-01). Renamed so the name can
--   never imply Spine authority.
-- Created: 2026-09-13

ALTER TABLE canonical_versions RENAME TO normalizer_dedup_versions;
