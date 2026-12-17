-- Projection state — the durable record of what each projection was composed
-- from, and every invalidation that has superseded it since.
--
-- Owned by services/projection. Written only by the projection worker; read by
-- the freshness and queued-execution-eligibility routes.
--
-- `composed_at` is the as-of stamp a stale projection reports. `invalidations_json`
-- retains the bounded window of events after `composed_at` so freshness can name
-- the cause and instant of supersession rather than only a boolean.

CREATE TABLE IF NOT EXISTS projection_state (
  projection_id       TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL,
  workspace_id        TEXT,
  entity_ids_json     TEXT NOT NULL DEFAULT '[]',
  entity_types_json   TEXT NOT NULL DEFAULT '[]',
  ttl_ms              INTEGER,
  composed_at         TEXT,
  refreshed_at        TEXT,
  lineage_json        TEXT,
  invalidations_json  TEXT NOT NULL DEFAULT '[]',
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_projection_state_tenant
  ON projection_state (tenant_id);

CREATE INDEX IF NOT EXISTS idx_projection_state_tenant_composed
  ON projection_state (tenant_id, composed_at);
