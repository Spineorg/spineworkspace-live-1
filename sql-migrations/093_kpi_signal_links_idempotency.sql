-- =============================================================================
-- 093_kpi_signal_links_idempotency.sql
--
-- G-19 fix: make spine.kpi_signal_links idempotent on the KPI → Signal pair.
--
-- Migration 090 created spine.kpi_signal_links with PRIMARY KEY (id) only.
-- KPISignalChainWriter.linkKpiToSignal inserts each link with a fresh random
-- `id` and `ON CONFLICT (id) DO NOTHING`, so the conflict target can never
-- fire. Under G-19 the accelerator re-evaluates the same KPI/period on every
-- run and auto-generates the SAME deterministic Signal id
-- (`sig-<kpi_id>-<period>`), so each run inserted a DUPLICATE link row for the
-- same (kpi_id, signal_id) pair.
--
-- The intended idempotency key is the (tenant_id, kpi_id, signal_id) triple:
-- one chain link per KPI → Signal relationship, upserted (not duplicated) on
-- re-evaluation. This migration:
--   1. Collapses any pre-existing duplicate link rows, keeping the earliest.
--   2. Adds a UNIQUE constraint on (tenant_id, kpi_id, signal_id) so the
--      writer's `ON CONFLICT (tenant_id, kpi_id, signal_id)` upsert is valid.
--
-- Additive and consistent with the writer change in kpi-signal-writer.ts.
-- =============================================================================

SET search_path TO spine, public;

-- ─── 1. Collapse existing duplicates (keep earliest created_at, then id) ────
DELETE FROM spine.kpi_signal_links a
USING spine.kpi_signal_links b
WHERE a.tenant_id = b.tenant_id
  AND a.kpi_id = b.kpi_id
  AND a.signal_id = b.signal_id
  AND (
    a.created_at > b.created_at
    OR (a.created_at = b.created_at AND a.id > b.id)
  );

-- ─── 2. Idempotency key: one link per (tenant, KPI, Signal) ─────────────────
CREATE UNIQUE INDEX IF NOT EXISTS kpi_signal_links_chain_uidx
  ON spine.kpi_signal_links (tenant_id, kpi_id, signal_id);

COMMENT ON INDEX spine.kpi_signal_links_chain_uidx IS
  'G-19 idempotency: one KPI → Signal chain link per (tenant, kpi_id, signal_id). '
  'Backs ON CONFLICT (tenant_id, kpi_id, signal_id) upserts in KPISignalChainWriter.';
