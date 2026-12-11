-- 096 — Tenant-first uniqueness on the KPI → Signal → Work chain
--
-- One canonical Signal (stable condition identity: tenant:entity:kpi:version)
-- has exactly one active chain link per tenant. Application code enforces
-- this via deterministic ids, but the database must guard it too —
-- idempotency at the persistence layer, not just in code.

CREATE UNIQUE INDEX IF NOT EXISTS uq_kpi_signal_links_tenant_signal
  ON spine.kpi_signal_links (tenant_id, signal_id);
