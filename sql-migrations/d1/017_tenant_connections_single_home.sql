-- Migration: 017_tenant_connections_single_home.sql
-- Description: F-V18 — tenant_connections had TWO homes: govern's authority DB
--   (spine-test, via 013) and the shared edge DB (spine-cache, where connector
--   writes and loader reads bind EDGE_DB). Split-brain across the mesh.
--
--   Canonical single home: spineworkspace-spine-cache (EDGE_DB) — the database
--   the WRITER (services/connector) and the other READER (services/loader)
--   already bind. Govern now resolves connections from the same home via its
--   CONNECTIONS_DB binding; governance authority records (execution_plans,
--   decisions, policy snapshots) remain in govern's own DB.
--
--   This file applies the 013 tenant_connections DDL to the edge DB for fresh
--   environments (idempotent). 013 remains the authority for govern's OWN
--   tables (execution_plans, governance_decision_records, etc.) in its DB.

CREATE TABLE IF NOT EXISTS tenant_connections (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  workspace_id    TEXT NOT NULL,
  connector_id    TEXT NOT NULL,
  connection_type TEXT NOT NULL,
  provider        TEXT NOT NULL,
  granted_scopes  TEXT NOT NULL DEFAULT '[]',
  status          TEXT NOT NULL DEFAULT 'unavailable'
                  CHECK (status IN ('healthy', 'degraded', 'expired', 'revoked', 'unavailable')),
  owner_actor_id  TEXT,
  last_checked_at TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tenant_connections_tenant
  ON tenant_connections(tenant_id, status);
