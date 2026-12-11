-- ============================================================================
-- Configuration Manager — Tenant Blueprint and User Hydration Profiles
-- ============================================================================
-- A tenant receives one canonical Spine. This migration creates configuration
-- metadata, never a tenant/department/role-specific physical schema.
--
-- Resolution dimensions:
--   tenant / industry -> base Spine Blueprint
--   user role / department -> Hydration Profile
--   user consent -> actual connector bindings and hydration execution
--
-- The Twin runtime contract is deliberately absent from the profile selectors:
-- it is invariant. Only the Twin context packet changes by tenant/user.
-- ============================================================================

BEGIN;

-- Platform-owned base configuration. It describes eligible semantic modules,
-- lifecycle seeds and policy defaults for an industry/operating model.
CREATE TABLE IF NOT EXISTS public.spine_blueprint_definitions (
  id                              TEXT PRIMARY KEY,
  key                             TEXT NOT NULL UNIQUE,
  name                            TEXT NOT NULL,
  industry_key                    TEXT,
  operating_model_key             TEXT,
  schema_version                  TEXT NOT NULL,
  ontology_modules_jsonb          JSONB NOT NULL DEFAULT '[]'::jsonb,
  lifecycle_seed_jsonb            JSONB NOT NULL DEFAULT '[]'::jsonb,
  policy_baseline_jsonb           JSONB NOT NULL DEFAULT '{}'::jsonb,
  twin_contract_key               TEXT NOT NULL DEFAULT 'contextual_twin_v1',
  status                          TEXT NOT NULL DEFAULT 'active',
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status IN ('draft', 'active', 'deprecated', 'retired')),
  CHECK (twin_contract_key = 'contextual_twin_v1')
);

-- Role/industry/department selectors compile recommendations; they do not
-- bind a provider or bypass consent. A NULL selector means "any".
CREATE TABLE IF NOT EXISTS public.spine_hydration_profiles (
  id                              TEXT PRIMARY KEY,
  key                             TEXT NOT NULL UNIQUE,
  blueprint_id                    TEXT REFERENCES public.spine_blueprint_definitions(id),
  industry_key                    TEXT,
  role_key                        TEXT,
  department_key                  TEXT,
  specificity_rank                INTEGER NOT NULL DEFAULT 0,
  connector_recommendations_jsonb JSONB NOT NULL DEFAULT '[]'::jsonb,
  kpi_keys_jsonb                  JSONB NOT NULL DEFAULT '[]'::jsonb,
  field_policy_jsonb              JSONB NOT NULL DEFAULT '{}'::jsonb,
  projection_policy_jsonb         JSONB NOT NULL DEFAULT '{}'::jsonb,
  hydration_priority_jsonb        JSONB NOT NULL DEFAULT '{}'::jsonb,
  capability_policy_jsonb         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status                          TEXT NOT NULL DEFAULT 'active',
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status IN ('draft', 'active', 'deprecated', 'retired')),
  CHECK (specificity_rank >= 0)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'spine_blueprint_definitions_twin_contract_check'
      AND conrelid = 'public.spine_blueprint_definitions'::regclass
  ) THEN
    ALTER TABLE public.spine_blueprint_definitions
      ADD CONSTRAINT spine_blueprint_definitions_twin_contract_check
      CHECK (twin_contract_key = 'contextual_twin_v1');
  END IF;
END
$$;

-- The resolved base blueprint for one tenant's account/network. This is a
-- Configuration Manager result and a prerequisite for Activation Hub.
CREATE TABLE IF NOT EXISTS public.spine_tenant_blueprint_bindings (
  id                              TEXT PRIMARY KEY,
  tenant_id                       TEXT NOT NULL REFERENCES public.spine_tenants(id),
  tenant_account_id               TEXT,
  spine_network_id                TEXT,
  blueprint_id                    TEXT NOT NULL REFERENCES public.spine_blueprint_definitions(id),
  industry_key                    TEXT,
  operating_model_key             TEXT,
  state                           TEXT NOT NULL DEFAULT 'resolved',
  resolved_config_jsonb           JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_config_versions_jsonb    JSONB NOT NULL DEFAULT '[]'::jsonb,
  resolved_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at                    TIMESTAMPTZ,
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, tenant_account_id, spine_network_id),
  CHECK (state IN ('draft', 'resolved', 'activation_pending', 'active', 'superseded', 'failed'))
);

-- The resolved profile for a user. It stores the compiled, traceable result;
-- connector_recommendations are suggestions only. A connector becomes usable
-- only after its standard installation, consent and connection records exist.
CREATE TABLE IF NOT EXISTS public.spine_user_hydration_bindings (
  id                              TEXT PRIMARY KEY,
  tenant_id                       TEXT NOT NULL REFERENCES public.spine_tenants(id),
  user_id                         TEXT NOT NULL REFERENCES public.spine_users(id),
  tenant_blueprint_binding_id     TEXT NOT NULL REFERENCES public.spine_tenant_blueprint_bindings(id),
  hydration_profile_id            TEXT NOT NULL REFERENCES public.spine_hydration_profiles(id),
  activation_run_id               TEXT,
  role_key                        TEXT,
  department_key                  TEXT,
  industry_key                    TEXT,
  resolved_connector_recommendations_jsonb JSONB NOT NULL DEFAULT '[]'::jsonb,
  resolved_kpi_keys_jsonb         JSONB NOT NULL DEFAULT '[]'::jsonb,
  resolved_field_policy_jsonb     JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolved_projection_policy_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolved_hydration_priority_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb,
  state                           TEXT NOT NULL DEFAULT 'pending',
  config_version                  TEXT NOT NULL,
  resolved_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at                    TIMESTAMPTZ,
  superseded_at                   TIMESTAMPTZ,
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, config_version),
  CHECK (state IN ('pending', 'awaiting_consent', 'hydrating', 'active', 'superseded', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_spine_hydration_profiles_selector
  ON public.spine_hydration_profiles (
    blueprint_id,
    industry_key,
    role_key,
    department_key,
    specificity_rank DESC
  );
CREATE INDEX IF NOT EXISTS idx_spine_tenant_blueprint_bindings_scope
  ON public.spine_tenant_blueprint_bindings (tenant_id, state, resolved_at DESC);
CREATE INDEX IF NOT EXISTS idx_spine_user_hydration_bindings_user
  ON public.spine_user_hydration_bindings (tenant_id, user_id, state, resolved_at DESC);

-- Shared definitions: tenant-readable; platform-only writes.
ALTER TABLE public.spine_blueprint_definitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.spine_hydration_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_read_policy ON public.spine_blueprint_definitions;
DROP POLICY IF EXISTS platform_write_policy ON public.spine_blueprint_definitions;
CREATE POLICY tenant_read_policy
  ON public.spine_blueprint_definitions
  FOR SELECT TO authenticated
  USING (true);
CREATE POLICY platform_write_policy
  ON public.spine_blueprint_definitions
  FOR ALL TO authenticated
  USING (public.spine_current_role_key() = 'platform_operator')
  WITH CHECK (public.spine_current_role_key() = 'platform_operator');

DROP POLICY IF EXISTS tenant_read_policy ON public.spine_hydration_profiles;
DROP POLICY IF EXISTS platform_write_policy ON public.spine_hydration_profiles;
CREATE POLICY tenant_read_policy
  ON public.spine_hydration_profiles
  FOR SELECT TO authenticated
  USING (true);
CREATE POLICY platform_write_policy
  ON public.spine_hydration_profiles
  FOR ALL TO authenticated
  USING (public.spine_current_role_key() = 'platform_operator')
  WITH CHECK (public.spine_current_role_key() = 'platform_operator');

-- Tenant-specific resolved bindings. They use the same RLS envelope as the
-- canonical Spine and remain API-only for browser-facing database roles.
ALTER TABLE public.spine_tenant_blueprint_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.spine_user_hydration_bindings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_policy ON public.spine_tenant_blueprint_bindings;
CREATE POLICY tenant_isolation_policy
  ON public.spine_tenant_blueprint_bindings
  FOR ALL TO authenticated
  USING (tenant_id = public.spine_current_tenant_id())
  WITH CHECK (tenant_id = public.spine_current_tenant_id());

DROP POLICY IF EXISTS tenant_isolation_policy ON public.spine_user_hydration_bindings;
CREATE POLICY tenant_isolation_policy
  ON public.spine_user_hydration_bindings
  FOR ALL TO authenticated
  USING (tenant_id = public.spine_current_tenant_id())
  WITH CHECK (
    tenant_id = public.spine_current_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.spine_tenant_blueprint_bindings binding
      WHERE binding.id = spine_user_hydration_bindings.tenant_blueprint_binding_id
        AND binding.tenant_id = spine_user_hydration_bindings.tenant_id
    )
    AND EXISTS (
      SELECT 1
      FROM public.spine_users user_record
      WHERE user_record.id = spine_user_hydration_bindings.user_id
        AND user_record.tenant_id = spine_user_hydration_bindings.tenant_id
    )
  );

REVOKE INSERT, UPDATE, DELETE ON TABLE public.spine_blueprint_definitions FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.spine_hydration_profiles FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.spine_tenant_blueprint_bindings FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.spine_user_hydration_bindings FROM authenticated;

COMMENT ON TABLE public.spine_blueprint_definitions IS
  'Configuration Manager base Blueprint registry. It selects ontology/lifecycle/policy defaults by tenant industry and operating model.';
COMMENT ON TABLE public.spine_hydration_profiles IS
  'Configuration Manager selector registry. It varies connector recommendations, KPI keys, field policy, projection policy and hydration order by industry, role and department; it never changes the Twin contract.';
COMMENT ON TABLE public.spine_tenant_blueprint_bindings IS
  'Resolved tenant Blueprint binding. It creates configuration for one tenant Spine, not a tenant-specific database schema.';
COMMENT ON TABLE public.spine_user_hydration_bindings IS
  'Resolved user configuration and Activation input. It is a projection/hydration contract, not a user-owned truth table.';

COMMIT;
