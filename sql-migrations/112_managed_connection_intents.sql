-- ============================================================================
-- 112_managed_connection_intents.sql
-- Neon: Owner-scoped user choices for managed connections
-- Matches D1 migration 031_managed_connection_intents.sql
-- ============================================================================

SET search_path TO spine, public;

CREATE TABLE IF NOT EXISTS spine.managed_connection_intents (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID NOT NULL REFERENCES platform.tenants(id),
  workspace_id           UUID NOT NULL REFERENCES platform.workspaces(id),
  owner_actor_id         UUID NOT NULL REFERENCES platform.users(id),
  provider_key           TEXT NOT NULL,
  configuration_version  TEXT NOT NULL,
  environment            TEXT NOT NULL CHECK (environment IN ('production', 'preview', 'development')),
  enabled                BOOLEAN NOT NULL DEFAULT true,
  version                INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, workspace_id, owner_actor_id, provider_key, environment),
  UNIQUE (id, tenant_id, workspace_id, owner_actor_id)
);

-- Index: tenant-scoped queries
CREATE INDEX IF NOT EXISTS idx_managed_connection_intents_owner
  ON spine.managed_connection_intents (tenant_id, workspace_id, owner_actor_id, environment);

-- The nonce itself is returned once and never persisted. An intent version
-- change invalidates every outstanding flow, including after re-enabling.
CREATE TABLE IF NOT EXISTS spine.managed_connection_flows (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  intent_id         UUID NOT NULL REFERENCES spine.managed_connection_intents(id),
  tenant_id         UUID NOT NULL REFERENCES platform.tenants(id),
  workspace_id      UUID NOT NULL REFERENCES platform.workspaces(id),
  owner_actor_id    UUID NOT NULL REFERENCES platform.users(id),
  intent_version    INTEGER NOT NULL CHECK (intent_version >= 1),
  nonce_hash        TEXT NOT NULL CHECK (length(nonce_hash) = 64),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at        TIMESTAMPTZ NOT NULL,
  consumed_at       TIMESTAMPTZ,
  FOREIGN KEY (intent_id, tenant_id, workspace_id, owner_actor_id)
    REFERENCES spine.managed_connection_intents (id, tenant_id, workspace_id, owner_actor_id)
);

CREATE INDEX IF NOT EXISTS idx_managed_connection_flows_owner
  ON spine.managed_connection_flows (tenant_id, workspace_id, owner_actor_id, intent_id);

CREATE INDEX IF NOT EXISTS idx_managed_connection_flows_expiry
  ON spine.managed_connection_flows (expires_at);

-- Enable RLS
ALTER TABLE spine.managed_connection_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE spine.managed_connection_flows ENABLE ROW LEVEL SECURITY;

-- Policy: tenant isolation
DROP POLICY IF EXISTS managed_connection_intents_tenant_isolation
  ON spine.managed_connection_intents;

CREATE POLICY managed_connection_intents_tenant_isolation
  ON spine.managed_connection_intents
  USING (tenant_id = current_setting('app.current_tenant_id')::uuid);

DROP POLICY IF EXISTS managed_connection_flows_tenant_isolation
  ON spine.managed_connection_flows;

CREATE POLICY managed_connection_flows_tenant_isolation
  ON spine.managed_connection_flows
  USING (tenant_id = current_setting('app.current_tenant_id')::uuid);

COMMENT ON TABLE spine.managed_connection_intents IS
  'Owner-scoped user choices for managed connections. These are not executable '
  'connections or evidence of provider consent. No provider credentials, connector '
  'UIDs or tokens belong here. Mirrors D1 managed_connection_intents.';

COMMENT ON TABLE spine.managed_connection_flows IS
  'OAuth flow tracking for managed connections. Each intent version change '
  'invalidates all outstanding flows. Mirrors D1 managed_connection_flows.';