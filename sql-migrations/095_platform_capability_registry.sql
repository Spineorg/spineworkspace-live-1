-- =============================================================================
-- 095_platform_capability_registry.sql
--
-- Durable Capability Fabric metadata authority (Neon/Postgres).
--
-- Canonical allocation:
--   platform.semantic_capabilities  provider-neutral intent definitions
--   platform.tool_capabilities      versioned executable provider bindings
--   spine.connection_binding        canonical federated binding lifecycle
--   platform.capability_routes      tenant/workspace route/policy metadata
--
-- Credentials/tokens are never stored in these tables.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS platform;
CREATE SCHEMA IF NOT EXISTS spine;

-- ─── SEMANTIC CAPABILITIES ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS platform.semantic_capabilities (
  id                    TEXT PRIMARY KEY,
  domain                TEXT NOT NULL,
  name                  TEXT NOT NULL,
  description           TEXT NOT NULL,
  input_schema          JSONB NOT NULL DEFAULT '{}'::jsonb,
  output_schema         JSONB,
  semantic_intent       TEXT,
  evidence_requirements TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  policy_refs           TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  version               TEXT NOT NULL DEFAULT '1',
  status                TEXT NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'disabled')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS semantic_capabilities_domain_idx
  ON platform.semantic_capabilities (domain, status);

-- ─── TOOL CAPABILITIES ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS platform.tool_capabilities (
  id                  TEXT PRIMARY KEY,
  capability_id       TEXT NOT NULL
                      REFERENCES platform.semantic_capabilities(id) ON DELETE RESTRICT,
  provider            TEXT NOT NULL,
  version             TEXT NOT NULL,
  connection_type     TEXT NOT NULL,
  operation           TEXT NOT NULL,
  input_schema        JSONB NOT NULL DEFAULT '{}'::jsonb,
  output_schema       JSONB,
  risk_class          TEXT NOT NULL
                      CHECK (risk_class IN ('read', 'low', 'medium', 'high', 'critical')),
  reversibility       TEXT NOT NULL
                      CHECK (reversibility IN ('reversible', 'compensatable', 'irreversible')),
  effect_signature    JSONB NOT NULL,
  scopes              TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  enabled             BOOLEAN NOT NULL DEFAULT FALSE,
  route               TEXT CHECK (route IS NULL OR route IN ('connector', 'mcp_pool', 'spine_plane')),
  transport           TEXT CHECK (
                        transport IS NULL OR transport IN ('mcp', 'host_api', 'native_oauth', 'local', 'a2a')
                      ),
  source_kind         TEXT NOT NULL
                      CHECK (source_kind IN ('host', 'spine-canonical', 'managed', 'iw-native', 'spine-cache')),
  registration_origin TEXT NOT NULL DEFAULT 'canonical_seed'
                      CHECK (registration_origin IN ('canonical_seed', 'discovered', 'manual')),
  review_status       TEXT NOT NULL DEFAULT 'approved'
                      CHECK (review_status IN ('pending', 'approved', 'rejected')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Discovery != execution. Newly discovered mutating capabilities stay off
  -- until review explicitly approves them. Read-only discoveries may be enabled.
  CONSTRAINT tool_capabilities_discovery_default_deny CHECK (
    NOT enabled
    OR registration_origin <> 'discovered'
    OR risk_class = 'read'
    OR review_status = 'approved'
  )
);

CREATE INDEX IF NOT EXISTS tool_capabilities_capability_idx
  ON platform.tool_capabilities (capability_id, enabled);
CREATE INDEX IF NOT EXISTS tool_capabilities_source_idx
  ON platform.tool_capabilities (source_kind, provider, connection_type, enabled);
CREATE UNIQUE INDEX IF NOT EXISTS tool_capabilities_provider_operation_version_idx
  ON platform.tool_capabilities (provider, connection_type, operation, version);

-- ─── CANONICAL CONNECTION BINDING ──────────────────────────────────────────
-- Physical Neon home for the canonical cnb_ ConnectionBinding entity named by
-- packages/spine-schema. Authorization and operational health remain separate
-- axes; provider credentials are not copied here.

CREATE TABLE IF NOT EXISTS spine.connection_binding (
  id                   TEXT PRIMARY KEY,
  tenant_id            TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  workspace_id         TEXT NOT NULL,
  host                 TEXT NOT NULL,
  provider             TEXT,
  transport            TEXT NOT NULL
                       CHECK (transport IN ('mcp', 'host_api', 'native_oauth', 'local', 'a2a')),
  authorization_status TEXT NOT NULL DEFAULT 'active'
                       CHECK (authorization_status IN ('active', 'expired', 'revoked', 'degraded')),
  granted_scopes       TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  discovered_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at           TIMESTAMPTZ,
  capability_version   TEXT NOT NULL,
  health               TEXT NOT NULL DEFAULT 'healthy'
                       CHECK (health IN ('healthy', 'degraded', 'unavailable')),
  policy_refs          TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS connection_binding_resolution_idx
  ON spine.connection_binding (tenant_id, workspace_id, authorization_status, health);
CREATE INDEX IF NOT EXISTS connection_binding_provider_idx
  ON spine.connection_binding (tenant_id, workspace_id, provider, transport);

-- ─── CAPABILITY ROUTES ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS platform.capability_routes (
  route_id              TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  workspace_id          TEXT NOT NULL,
  capability_id         TEXT NOT NULL
                        REFERENCES platform.semantic_capabilities(id) ON DELETE RESTRICT,
  connection_binding_id TEXT NOT NULL
                        REFERENCES spine.connection_binding(id) ON DELETE CASCADE,
  tool_or_action_name   TEXT NOT NULL,
  transport             TEXT NOT NULL
                        CHECK (transport IN ('mcp', 'host_api', 'native_oauth', 'local', 'a2a')),
  risk_class            TEXT NOT NULL
                        CHECK (risk_class IN ('read', 'draft', 'internal_write', 'external_write')),
  requires_approval     BOOLEAN NOT NULL DEFAULT TRUE,
  allowed_roles         TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  allowed_task_types    TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  estimated_cost        TEXT,
  latency_class         TEXT CHECK (latency_class IS NULL OR latency_class IN ('fast', 'standard', 'slow')),
  enabled               BOOLEAN NOT NULL DEFAULT TRUE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS capability_routes_resolution_idx
  ON platform.capability_routes (
    tenant_id,
    workspace_id,
    capability_id,
    connection_binding_id,
    enabled
  );
CREATE INDEX IF NOT EXISTS capability_routes_binding_idx
  ON platform.capability_routes (tenant_id, connection_binding_id, enabled);

COMMENT ON TABLE platform.semantic_capabilities IS
  'Provider-neutral Capability Fabric intent registry. Business/Workbench/Twin semantics resolve here before any provider is chosen.';

COMMENT ON TABLE platform.tool_capabilities IS
  'Versioned executable bindings of semantic capabilities. Contains metadata and policy-relevant execution facts only; never credentials.';

COMMENT ON COLUMN platform.tool_capabilities.source_kind IS
  'Resolver source custody: host, managed, or iw-native. Explicit metadata replaces provider/connector-name inference.';

COMMENT ON TABLE spine.connection_binding IS
  'Canonical federated ConnectionBinding lifecycle record (cnb_). Stores non-secret authorization/health/binding metadata; credentials remain with the host/provider custody plane.';

COMMENT ON TABLE platform.capability_routes IS
  'Tenant/workspace host-federation route descriptors bound by FK to the canonical Spine ConnectionBinding identity.';
