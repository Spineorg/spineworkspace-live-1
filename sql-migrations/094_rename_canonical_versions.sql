-- Migration: 094_rename_canonical_versions.sql
-- Description: Rename the normalizer's dedup version counter. The table tracks
--   dedup-key versions for concurrent-update handling during normalization —
--   it is normalizer bookkeeping, not canonical business truth. Its old name
--   (`canonical_versions`) implied Spine authority it does not have
--   (conformance finding F-001 / GATE-01). Canonical version history, where a
--   tenant requires it, is owned by services/spine canonical-store.
-- Created: 2026-09-13

ALTER TABLE canonical_versions RENAME TO normalizer_dedup_versions;
