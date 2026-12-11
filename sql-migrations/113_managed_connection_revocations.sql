-- ============================================================================
-- 113_managed_connection_revocations.sql
-- Neon: Tracks revoked managed connections for audit and compliance
-- Matches D1 migration 044_managed_connection_revocations.sql
-- ============================================================================

SET search_path TO spine, public;

CREATE TABLE IF NOT EXISTS spine.managed_connection_revocations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES platform.tenants(id),
  workspace_id    UUID NOT NULL REFERENCES platform.workspaces(id),
  owner_actor_id  UUID NOT NULL REFERENCES platform.users(id),
  provider_key    TEXT NOT NULL,
  environment     TEXT NOT NULL CHECK (environment IN ('production', 'preview', 'development')),
  intent_id       UUID NOT NULL REFERENCES spine.managed_connection_intents(id),
  intent_version  INTEGER NOT NULL CHECK (intent_version >= 1),
  reason          TEXT,                          -- 'user_disconnect', 'security', 'compliance', 'provider_change', 'admin_action'
  revoked_by      UUID NOT NULL REFERENCES platform.users(id),
  revoked_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata        JSONB NOT NULL DEFAULT '{}'    -- { nango_connection_id, source_system, evidence_refs }
);

-- Index: tenant-scoped queries
CREATE INDEX IF NOT EXISTS idx_managed_connection_revocations_tenant
  ON spine.managed_connection_revocations (tenant_id, revoked_at DESC);

-- Index: by intent for revocation lookup
CREATE INDEX IF NOT EXISTS idx_managed_connection_revocations_intent
  ON spine.managed_connection_revocations (intent_id, tenant_id);

-- Index: by provider for compliance queries
CREATE INDEX IF NOT EXISTS idx_managed_connection_revocations_provider
  ON spine.managed_connection_revocations (tenant_id, provider_key, revoked_at DESC);

-- Index: by revoked_by for audit trails
CREATE INDEX IF NOT EXISTS idx_managed_connection_revocations_actor
  ON spine.managed_connection_revocations (tenant_id, revoked_by, revoked_at DESC);

-- Enable RLS
ALTER TABLE spine.managed_connection_revocations ENABLE ROW LEVEL SECURITY;

-- Policy: tenant isolation
DROP POLICY IF EXISTS managed_connection_revocations_tenant_isolation
  ON spine.managed_connection_revocations;

CREATE POLICY managed_connection_revocations_tenant_isolation
  ON spine.managed_connection_revocations
  USING (tenant_id = current_setting('app.current_tenant_id')::uuid);

COMMENT ON TABLE spine.managed_connection_revocations IS
  'Audit log of managed connection revocations. Created when a connection is revoked '
  'via user disconnect, security action, compliance requirement, or admin action. '
  'Mirrors D1 managed_connection_revocations for cross-environment consistency.';