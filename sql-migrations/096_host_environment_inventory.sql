-- =============================================================================
-- 096_host_environment_inventory.sql
--
-- Host Connected Environment discovery plane (Neon/Postgres).
--
-- Canonical allocation:
--   platform.host_environment_inventory  versioned host estate discovery record
--   spine.connection_binding             eligibility binding (095, extended here
--                                        with asset_ref back to the inventory row)
--
-- Discovery records that an asset EXISTS and what capability envelope it
-- advertises. A separate spine.connection_binding row establishes that the
-- asset is reachable, authorized, healthy, and eligible for governed routes.
-- Inventory rows never contain credentials, tokens, or per-tool schemas.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS platform;

-- ─── HOST ENVIRONMENT INVENTORY ─────────────────────────────────────────────
-- One row per (tenant, workspace, host, asset_kind, asset_id). The row carries
-- the current observed state; inventory_epoch + observed_at version the view.
-- Asset kinds follow the Host Connected Environment taxonomy:
--   agents, models, skills, workflows, automations, schedules, tasks,
--   mcp_servers (with their tools/resources summarized as capability_classes),
--   plugins, native tools, connected apps, browser/computer use, sandboxes,
--   memory/context surfaces, files/resources, and other host-native surfaces.

CREATE TABLE IF NOT EXISTS platform.host_environment_inventory (
  id                  TEXT PRIMARY KEY,           -- hei_<tenant>_<host>_<kind>_<asset>
  tenant_id           TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  workspace_id        TEXT NOT NULL,
  host                TEXT NOT NULL,              -- devin | chatgpt | claude | cursor | ...
  asset_kind          TEXT NOT NULL
                      CHECK (asset_kind IN (
                        'agent', 'model', 'skill', 'workflow', 'automation',
                        'schedule', 'task', 'mcp_server', 'plugin',
                        'native_tool', 'connected_app', 'runtime', 'sandbox',
                        'browser', 'memory', 'resource'
                      )),
  asset_id            TEXT NOT NULL,              -- server name / profile id / primitive family
  provider            TEXT,                       -- normalized provider when identifiable
  transport           TEXT
                      CHECK (transport IS NULL OR transport IN
                        ('mcp', 'host_api', 'native_oauth', 'local', 'a2a')),
  capability_classes  TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
                      -- broad capability envelope (e.g. repo.read, issue.manage),
                      -- never an enumerated tool list
  lifecycle_state     TEXT NOT NULL DEFAULT 'discovered'
                      CHECK (lifecycle_state IN ('discovered', 'attached', 'retired')),
                      -- discovered = present in host manifest;
                      -- attached   = responded to live enumeration or a call;
                      -- retired    = absent from the latest observation epoch
  authorization_state TEXT NOT NULL DEFAULT 'unknown'
                      CHECK (authorization_state IN
                        ('unknown', 'authenticated', 'unauthorized', 'expired', 'revoked')),
  health_state        TEXT NOT NULL DEFAULT 'unknown'
                      CHECK (health_state IN
                        ('unknown', 'healthy', 'degraded', 'unavailable')),
  observed_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  inventory_epoch     INTEGER NOT NULL DEFAULT 1, -- observation pass version
  evidence            JSONB NOT NULL DEFAULT '{}'::jsonb,
                      -- probe receipts only: {probe, result, tools_count, listed_at};
                      -- never credentials or tool schemas
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT host_environment_inventory_unique
    UNIQUE (tenant_id, workspace_id, host, asset_kind, asset_id)
);

CREATE INDEX IF NOT EXISTS host_inventory_resolution_idx
  ON platform.host_environment_inventory
    (tenant_id, workspace_id, host, lifecycle_state, authorization_state, health_state);
CREATE INDEX IF NOT EXISTS host_inventory_kind_idx
  ON platform.host_environment_inventory (tenant_id, host, asset_kind);

-- ─── CONNECTION BINDING → INVENTORY LINK ────────────────────────────────────
-- Soft reference: a binding may cite the inventory asset it establishes
-- eligibility for. Nullable because IW-managed connectors and spine-native
-- bindings are not host-environment assets.

ALTER TABLE spine.connection_binding
  ADD COLUMN IF NOT EXISTS asset_ref TEXT;

COMMENT ON TABLE platform.host_environment_inventory IS
  'Versioned Host Connected Environment record: every asset the host exposes (MCP servers, agents, models, skills, workflows, automations, schedules, tasks, plugins, native tools, connected apps, runtimes, memory, resources) at capability-class granularity. Discovery != eligibility: bindings in spine.connection_binding establish route authority.';

COMMENT ON COLUMN platform.host_environment_inventory.capability_classes IS
  'Broad capability envelope advertised by the asset (semantic classes), not an enumerated tool inventory.';

COMMENT ON COLUMN spine.connection_binding.asset_ref IS
  'Optional reference to platform.host_environment_inventory.id for host-sourced bindings.';
