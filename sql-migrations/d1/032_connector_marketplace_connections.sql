-- =============================================================================
-- 032_connector_marketplace_connections.sql
--
-- Connector marketplace connection fabric (D1 / SQLite).
--
-- Home: the edge DB bound as DB by services/marketplace-installation, which is
-- the same canonical edge home as tenant_connections (see 017). The marketplace
-- installation state machine and the connection lifecycle therefore share one
-- writer and one database — no second connection estate.
--
-- Design rules encoded here:
--   * connected / executable / ingestible / persistent are INDEPENDENT facts.
--     They are derived (packages/connector-contracts) from the columns below,
--     never stored as a single status.
--   * Installation is not execution authority: a row here never by itself
--     makes a connection executable. connector_capability_routes must exist
--     and be enabled.
--   * Credentials and reusable handles are never stored (ADR-2026-09-15-01
--     invariant 7). A row is a governed reference: provider key, authorization
--     state, health, scope, evidence. custody is descriptive only.
--   * A connect request is recorded as 'pending'. Only the owning authority
--     (authority_confirmed_at) can make it connected, only the Capability
--     Fabric (capability_resolution_*) can enable a route, and only the Spine
--     writer's readback sets persistence_*. Listing is not access.
--   * Nothing here writes to the Spine; ingestion goes through the Loader.
--   * Every row is tenant-scoped. Reads always filter on tenant_id.
-- =============================================================================

CREATE TABLE IF NOT EXISTS connector_connections (
  connection_id           TEXT PRIMARY KEY,
  tenant_id               TEXT NOT NULL,
  workspace_id            TEXT NOT NULL,
  provider                TEXT NOT NULL,
  kind                    TEXT NOT NULL
                          CHECK (kind IN ('managed', 'own')),
  display_name            TEXT NOT NULL,
  transport               TEXT NOT NULL
                          CHECK (transport IN ('mcp', 'host_api', 'native_oauth', 'local', 'a2a')),
  owner_actor_id          TEXT NOT NULL,
  owner_kind              TEXT NOT NULL
                          CHECK (owner_kind IN ('user', 'service', 'tenant')),
  provenance_source       TEXT NOT NULL
                          CHECK (provenance_source IN ('marketplace', 'host-discovery', 'manual')),
  provenance_host_id      TEXT,
  provenance_installation_id TEXT,
  provenance_evidence_ref TEXT,
  provenance_discovered_at TEXT NOT NULL,
  authorization_status    TEXT NOT NULL DEFAULT 'pending'
                          CHECK (authorization_status IN ('pending', 'active', 'expired', 'revoked', 'degraded')),
  health                  TEXT NOT NULL DEFAULT 'unknown'
                          CHECK (health IN ('healthy', 'degraded', 'expired', 'suspended', 'configuration-required', 'unknown')),
  granted_scopes          TEXT NOT NULL DEFAULT '[]',
  requested_scopes        TEXT NOT NULL DEFAULT '[]',
  custody                 TEXT NOT NULL DEFAULT 'unspecified'
                          CHECK (custody IN ('host', 'integration-manager', 'customer-owned', 'unspecified')),
  authority_kind          TEXT
                          CHECK (authority_kind IS NULL OR authority_kind IN ('host', 'integration-manager', 'one-access')),
  authority_confirmed_at  TEXT,
  authority_evidence_ref  TEXT,
  capability_resolution_verified_at TEXT,
  capability_resolution_source TEXT,
  capability_version      TEXT NOT NULL DEFAULT '1',
  persistence_verified_at TEXT,
  persistence_record_count INTEGER,
  persistence_source      TEXT,
  revoked_at              TEXT,
  revoked_by              TEXT,
  revoke_reason           TEXT,
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL,
  UNIQUE (tenant_id, provider, display_name)
);

CREATE INDEX IF NOT EXISTS connector_connections_tenant_idx
  ON connector_connections (tenant_id, authorization_status);
CREATE INDEX IF NOT EXISTS connector_connections_tenant_provider_idx
  ON connector_connections (tenant_id, provider);

CREATE TABLE IF NOT EXISTS connector_grants (
  grant_id        TEXT PRIMARY KEY,
  connection_id   TEXT NOT NULL,
  tenant_id       TEXT NOT NULL,
  scopes          TEXT NOT NULL DEFAULT '[]',
  status          TEXT NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'pending-approval', 'denied', 'revoked', 'expired', 'restricted')),
  consent_payload TEXT NOT NULL DEFAULT '{}',
  granted_by      TEXT NOT NULL,
  granted_at      TEXT NOT NULL,
  expires_at      TEXT,
  revoked_at      TEXT,
  revoked_by      TEXT,
  revoke_reason   TEXT
);

CREATE INDEX IF NOT EXISTS connector_grants_connection_idx
  ON connector_grants (tenant_id, connection_id, status);

CREATE TABLE IF NOT EXISTS connector_consumers (
  consumer_id   TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL,
  tenant_id     TEXT NOT NULL,
  consumer_kind TEXT NOT NULL
                CHECK (consumer_kind IN ('host', 'agent', 'service', 'external-app')),
  consumer_ref  TEXT NOT NULL,
  label         TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active'
                CHECK (status IN ('active', 'revoked')),
  added_by      TEXT NOT NULL,
  added_at      TEXT NOT NULL,
  revoked_at    TEXT,
  UNIQUE (connection_id, consumer_kind, consumer_ref)
);

CREATE INDEX IF NOT EXISTS connector_consumers_connection_idx
  ON connector_consumers (tenant_id, connection_id, status);

CREATE TABLE IF NOT EXISTS connector_capability_routes (
  route_id          TEXT PRIMARY KEY,
  connection_id     TEXT NOT NULL,
  tenant_id         TEXT NOT NULL,
  capability_id     TEXT NOT NULL,
  operation         TEXT NOT NULL,
  risk_class        TEXT NOT NULL
                    CHECK (risk_class IN ('read', 'draft', 'internal_write', 'external_write')),
  requires_approval INTEGER NOT NULL DEFAULT 1,
  enabled           INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE (connection_id, capability_id, operation)
);

CREATE INDEX IF NOT EXISTS connector_capability_routes_connection_idx
  ON connector_capability_routes (tenant_id, connection_id, enabled);

CREATE TABLE IF NOT EXISTS connector_connection_events (
  event_id      TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL,
  tenant_id     TEXT NOT NULL,
  event_type    TEXT NOT NULL,
  actor_id      TEXT NOT NULL,
  trace_id      TEXT,
  payload       TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS connector_connection_events_connection_idx
  ON connector_connection_events (tenant_id, connection_id, created_at);

-- Projection invalidation outbox. The Projection Engine owns consumption;
-- the marketplace only records that an affected projection is now stale.
CREATE TABLE IF NOT EXISTS connector_projection_invalidations (
  invalidation_id TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  workspace_id    TEXT NOT NULL,
  connection_id   TEXT NOT NULL,
  reason          TEXT NOT NULL,
  scope           TEXT NOT NULL DEFAULT 'connection',
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'consumed')),
  created_at      TEXT NOT NULL,
  consumed_at     TEXT
);

CREATE INDEX IF NOT EXISTS connector_projection_invalidations_pending_idx
  ON connector_projection_invalidations (tenant_id, status, created_at);
