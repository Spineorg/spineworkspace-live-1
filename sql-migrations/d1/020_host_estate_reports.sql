-- Migration: 020_host_estate_reports.sql
-- Description: Host estate self-reporting (G-19). Each accepted host report
--   lands as a persisted receipt so coordinators and the UI read what hosts
--   have actually reported — never a locally-derived filesystem scan.
--
--   One row per (tenant_id, host, report_id): report_id is the idempotency
--   anchor — a replayed submission is answered from the persisted row, never
--   re-projected.
--
--   attestation records WHO signed the estate claim:
--     principal — the host's own minted credential (host_adapter claim ==
--                 report.host; G-16/G-19 verified binding)
--     operator  — a human principal importing a previously captured scan
--
--   Credentials are never stored: summary_json carries inventory counts only;
--   evidence_json carries provenance (payload hash, generator, projection
--   outcomes). Full estate detail remains in tenant_integrations /
--   tenant_fabric_objects projections written by the same request.

CREATE TABLE IF NOT EXISTS host_estate_reports (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL,
  host           TEXT NOT NULL,
  report_id      TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  reported_at    TEXT NOT NULL,
  received_at    TEXT NOT NULL,
  attestation    TEXT NOT NULL,
  reported_by    TEXT NOT NULL,
  summary_json   TEXT NOT NULL DEFAULT '{}',
  evidence_json  TEXT NOT NULL DEFAULT '{}',
  UNIQUE(tenant_id, host, report_id)
);

CREATE INDEX IF NOT EXISTS idx_host_estate_reports_host
  ON host_estate_reports (tenant_id, host, received_at);
