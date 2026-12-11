-- ============================================================================
-- SpineWorkspace Tenant Account, Spine Network and Promotion Flow Model
-- ============================================================================
-- Date: 2026-07-28
-- Depends on: 035_canonical_spine_schema_fortress.sql, 037, 038
--
-- Purpose:
--   1. Introduce the tenant's root account and Spine Network identities.
--   2. Preserve a complete A/B/C/D route for entities, events, candidates and
--      canonical-to-operational synchronization.
--   3. Extend every existing tenant-scoped table with account/network scope
--      without creating a department schema or a second source of truth.
--
-- Important:
--   - tenant_account_id is the tenant operating account. It is not the same as
--     spine_accounts.account_id, which identifies a business/customer account.
--   - spine_network_id identifies the tenant's Spine Network.
--   - spine_connection_id remains the lineage of one connector connection.
--   - New nullable columns allow conservative backfill of existing data. The
--     Gateway and Pipeline must require the complete envelope on new writes
--     before NOT NULL constraints are added in a follow-up migration.
-- ============================================================================

CREATE TABLE IF NOT EXISTS spine_tenant_accounts (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id                   TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  organization_id              TEXT,
  primary_workspace_id         TEXT,
  name                         TEXT NOT NULL,
  account_type                 TEXT NOT NULL DEFAULT 'tenant_operating_account',
  status                       TEXT NOT NULL DEFAULT 'active',
  source_class                 TEXT NOT NULL DEFAULT 'platform',
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, account_id)
);

CREATE TABLE IF NOT EXISTS spine_networks (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  spine_network_id             TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  tenant_account_id            TEXT NOT NULL,
  workspace_id                 TEXT,
  name                         TEXT NOT NULL,
  status                       TEXT NOT NULL DEFAULT 'active',
  schema_version               TEXT,
  policy_version               TEXT,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, tenant_account_id)
    REFERENCES spine_tenant_accounts(tenant_id, account_id),
  UNIQUE (spine_network_id, tenant_id, tenant_account_id)
);

CREATE TABLE IF NOT EXISTS spine_entity_scope_bindings (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  entity_scope_binding_id      TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  tenant_account_id            TEXT NOT NULL,
  spine_network_id             TEXT NOT NULL,
  workspace_id                 TEXT,
  entity_type                  TEXT NOT NULL,
  entity_id                    TEXT NOT NULL,
  canonical_id                 TEXT,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  source_flow                  TEXT NOT NULL CHECK (source_flow IN ('A', 'B', 'C', 'D')),
  status                       TEXT NOT NULL DEFAULT 'active',
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (spine_network_id, tenant_id, tenant_account_id)
    REFERENCES spine_networks(spine_network_id, tenant_id, tenant_account_id),
  UNIQUE (spine_network_id, entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS spine_promotion_queue (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  promotion_id                 TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  tenant_account_id            TEXT NOT NULL,
  spine_network_id             TEXT NOT NULL,
  workspace_id                 TEXT,
  source_flow                  TEXT NOT NULL CHECK (source_flow IN ('A', 'B', 'C', 'D')),
  origin_type                  TEXT NOT NULL,
  origin_id                    TEXT,
  target_entity_type           TEXT NOT NULL,
  target_entity_id             TEXT,
  operation                    TEXT NOT NULL CHECK (operation IN ('create', 'update', 'merge', 'link', 'supersede', 'retire')),
  candidate_ref                TEXT NOT NULL,
  candidate_hash               TEXT,
  evidence_bundle_id           TEXT,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  trace_id                     TEXT,
  correlation_id               TEXT,
  confidence                   NUMERIC(5,4),
  risk_level                   TEXT NOT NULL DEFAULT 'low',
  requires_approval            BOOLEAN NOT NULL DEFAULT false,
  decision_id                  TEXT,
  approval_id                  TEXT,
  state                        TEXT NOT NULL DEFAULT 'pending'
                               CHECK (state IN ('pending', 'triaged', 'awaiting_approval', 'approved', 'promoted', 'rejected', 'expired', 'failed')),
  submitted_by_type            TEXT NOT NULL,
  submitted_by_id              TEXT,
  submitted_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at                  TIMESTAMPTZ,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (spine_network_id, tenant_id, tenant_account_id)
    REFERENCES spine_networks(spine_network_id, tenant_id, tenant_account_id)
);

CREATE TABLE IF NOT EXISTS spine_canonical_change_outbox (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  outbox_event_id              TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  tenant_account_id            TEXT NOT NULL,
  spine_network_id             TEXT NOT NULL,
  workspace_id                 TEXT,
  source_flow                  TEXT NOT NULL CHECK (source_flow IN ('A', 'B', 'C', 'D')),
  entity_type                  TEXT NOT NULL,
  entity_id                    TEXT NOT NULL,
  canonical_version            BIGINT,
  change_type                  TEXT NOT NULL,
  projection_invalidation      JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload_ref                  TEXT,
  trace_id                     TEXT,
  correlation_id               TEXT,
  state                        TEXT NOT NULL DEFAULT 'pending'
                               CHECK (state IN ('pending', 'published', 'applied', 'failed', 'expired')),
  published_at                 TIMESTAMPTZ,
  applied_at                   TIMESTAMPTZ,
  failure_reason               TEXT,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (spine_network_id, tenant_id, tenant_account_id)
    REFERENCES spine_networks(spine_network_id, tenant_id, tenant_account_id)
);

CREATE TABLE IF NOT EXISTS spine_flow_events (
  id                           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  flow_event_id                TEXT NOT NULL UNIQUE,
  tenant_id                    TEXT NOT NULL,
  tenant_account_id            TEXT NOT NULL,
  spine_network_id             TEXT NOT NULL,
  workspace_id                 TEXT,
  source_flow                  TEXT NOT NULL CHECK (source_flow IN ('A', 'B', 'C', 'D')),
  phase                        TEXT NOT NULL CHECK (phase IN ('received', 'normalized', 'triaged', 'queued', 'approved', 'promoted', 'projected', 'reconciled', 'rejected', 'expired', 'failed')),
  event_type                   TEXT NOT NULL,
  subject_type                 TEXT,
  subject_id                   TEXT,
  connector_binding_id         TEXT,
  spine_connection_id          TEXT,
  actor_type                   TEXT NOT NULL,
  actor_id                     TEXT,
  trace_id                     TEXT,
  correlation_id               TEXT,
  occurred_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload_ref                  TEXT,
  metadata_jsonb               JSONB NOT NULL DEFAULT '{}'::jsonb,
  FOREIGN KEY (spine_network_id, tenant_id, tenant_account_id)
    REFERENCES spine_networks(spine_network_id, tenant_id, tenant_account_id)
);

-- The schema already contains tenant-scoped legacy and typed tables. Add the
-- account/network envelope to all such physical rows. Existing rows are
-- deliberately not assigned an invented scope; the backfill must resolve it
-- through the verified tenant/account/network binding path.
DO $$
DECLARE
  target_table TEXT;
BEGIN
  FOR target_table IN
    SELECT DISTINCT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema
     AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND t.table_type = 'BASE TABLE'
      AND c.column_name = 'tenant_id'
      AND c.table_name NOT IN ('spine_tenant_accounts', 'spine_networks')
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS tenant_account_id TEXT',
      target_table
    );
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS spine_network_id TEXT',
      target_table
    );
  END LOOP;
END
$$;

CREATE INDEX IF NOT EXISTS idx_spine_tenant_accounts_tenant
  ON spine_tenant_accounts(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_networks_scope
  ON spine_networks(tenant_id, tenant_account_id, workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_spine_entity_scope_bindings_scope
  ON spine_entity_scope_bindings(tenant_id, tenant_account_id, spine_network_id, entity_type);
CREATE INDEX IF NOT EXISTS idx_spine_entity_scope_bindings_connector
  ON spine_entity_scope_bindings(connector_binding_id, spine_connection_id);
CREATE INDEX IF NOT EXISTS idx_spine_promotion_queue_pending
  ON spine_promotion_queue(tenant_id, tenant_account_id, spine_network_id, state, submitted_at);
CREATE INDEX IF NOT EXISTS idx_spine_promotion_queue_subject
  ON spine_promotion_queue(tenant_id, target_entity_type, target_entity_id, submitted_at);
CREATE INDEX IF NOT EXISTS idx_spine_outbox_pending
  ON spine_canonical_change_outbox(tenant_id, tenant_account_id, spine_network_id, state, created_at);
CREATE INDEX IF NOT EXISTS idx_spine_outbox_subject
  ON spine_canonical_change_outbox(tenant_id, entity_type, entity_id, created_at);
CREATE INDEX IF NOT EXISTS idx_spine_flow_events_scope_time
  ON spine_flow_events(tenant_id, tenant_account_id, spine_network_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_spine_flow_events_trace
  ON spine_flow_events(trace_id, correlation_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_spine_flow_events_subject
  ON spine_flow_events(tenant_id, subject_type, subject_id, occurred_at DESC);

COMMENT ON TABLE spine_tenant_accounts IS
  'Tenant root operating account. Distinct from a business/customer account stored in spine_accounts.';
COMMENT ON TABLE spine_networks IS
  'The tenant-specific SpineWorkspace Spine Network. A connector connection is a member/lineage of this network, not the network itself.';
COMMENT ON TABLE spine_entity_scope_bindings IS
  'Universal tenant/account/network scope map for canonical entity families. It enables cross-projection without departmental copies.';
COMMENT ON TABLE spine_promotion_queue IS
  'Only governed route from operational candidates to Fortress truth. It records policy, evidence, decision and approval lineage.';
COMMENT ON TABLE spine_canonical_change_outbox IS
  'Canonical-to-operational synchronization source. D1/KV projections are derived from this record and never become truth.';
COMMENT ON TABLE spine_flow_events IS
  'Append-only A/B/C/D system, connector, agent and human activity trace with full tenant/account/network scope.';
