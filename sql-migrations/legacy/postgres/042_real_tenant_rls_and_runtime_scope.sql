-- ============================================================================
-- SpineWorkspace Spine — Real Tenant Isolation and Runtime Scope Hardening
-- ============================================================================
-- Date: 2026-07-28
-- Applies to: the tenant-level canonical Spine in Neon Postgres.
--
-- This migration deliberately does NOT create a schema per tenant or per
-- department. A tenant owns one canonical Spine; role, business domain and
-- lifecycle shape the projection, not the physical database layout.
--
-- Security boundary
-- -----------------
-- * Registry tables are platform-owned and tenant-readable.
-- * Tenant rows are selected only when app.current_tenant matches the row.
-- * The application must set app.current_tenant with SET LOCAL inside every
--   transaction after its Gateway has authenticated and resolved the tenant.
-- * Direct browser/database writes are removed from the `authenticated` role.
--   Canonical writes remain Gateway/Pipeline/Promotion responsibilities.
--
-- `neondb_owner` and other BYPASSRLS service identities intentionally retain
-- their service boundary. Do not FORCE ROW LEVEL SECURITY until every runtime
-- database call establishes the scoped transaction context; forcing it first
-- would turn an incomplete application migration into an availability outage.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Stable tenant context helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.spine_current_tenant_id()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_tenant', true), '');
$$;

CREATE OR REPLACE FUNCTION public.spine_current_role_key()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_role', true), '');
$$;

COMMENT ON FUNCTION public.spine_current_tenant_id() IS
  'Reads the tenant resolved by the trusted Gateway. Set with SET LOCAL app.current_tenant inside every scoped transaction.';

COMMENT ON FUNCTION public.spine_current_role_key() IS
  'Reads the role resolved by the trusted Gateway. It is used for platform-registry administration, not as a frontend-supplied authority value.';

-- ---------------------------------------------------------------------------
-- 2. Make derived runtime records explicitly tenant-scoped
-- ---------------------------------------------------------------------------
-- These rows previously inherited tenant scope solely through spine_entities.
-- Materialising tenant_id makes the security envelope explicit, indexable and
-- auditable. The backfill is deterministic and fails closed if a legacy row
-- cannot be tied to an entity in the canonical kernel.

ALTER TABLE public.spine_entity_lifecycle_bindings
  ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE public.spine_entity_sources
  ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE public.spine_entity_versions
  ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE public.spine_relationships
  ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE public.spine_events
  ADD COLUMN IF NOT EXISTS tenant_id TEXT;
ALTER TABLE public.spine_signals
  ADD COLUMN IF NOT EXISTS tenant_id TEXT;

UPDATE public.spine_entity_lifecycle_bindings child
SET tenant_id = parent.tenant_id
FROM public.spine_entities parent
WHERE child.tenant_id IS NULL
  AND parent.id = child.entity_id;

UPDATE public.spine_entity_sources child
SET tenant_id = parent.tenant_id
FROM public.spine_entities parent
WHERE child.tenant_id IS NULL
  AND parent.id = child.entity_id;

UPDATE public.spine_entity_versions child
SET tenant_id = parent.tenant_id
FROM public.spine_entities parent
WHERE child.tenant_id IS NULL
  AND parent.id = child.entity_id;

UPDATE public.spine_relationships relationship
SET tenant_id = source_entity.tenant_id
FROM public.spine_entities source_entity,
     public.spine_entities target_entity
WHERE relationship.tenant_id IS NULL
  AND source_entity.id = relationship.source_entity_id
  AND target_entity.id = relationship.target_entity_id
  AND source_entity.tenant_id = target_entity.tenant_id;

UPDATE public.spine_events event
SET tenant_id = subject.tenant_id
FROM public.spine_entities subject
WHERE event.tenant_id IS NULL
  AND subject.id = event.subject_entity_id;

UPDATE public.spine_signals signal
SET tenant_id = subject.tenant_id
FROM public.spine_entities subject
WHERE signal.tenant_id IS NULL
  AND subject.id = signal.subject_entity_id;

DO $$
DECLARE
  table_name TEXT;
  null_row_count BIGINT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'spine_entity_lifecycle_bindings',
    'spine_entity_sources',
    'spine_entity_versions',
    'spine_relationships',
    'spine_events',
    'spine_signals'
  ]
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE tenant_id IS NULL', table_name)
      INTO null_row_count;

    IF null_row_count > 0 THEN
      RAISE EXCEPTION
        'Cannot enforce tenant scope on public.%: % existing rows have no resolvable tenant',
        table_name,
        null_row_count;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN tenant_id SET NOT NULL', table_name);
  END LOOP;
END
$$;

-- The tenant root is the shared FK target for every explicit runtime envelope.
DO $$
DECLARE
  table_name TEXT;
  constraint_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'spine_entity_lifecycle_bindings',
    'spine_entity_sources',
    'spine_entity_versions',
    'spine_relationships',
    'spine_events',
    'spine_signals'
  ]
  LOOP
    constraint_name := table_name || '_tenant_id_fkey';
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conname = constraint_name
        AND conrelid = format('public.%I', table_name)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (tenant_id) REFERENCES public.spine_tenants(id)',
        table_name,
        constraint_name
      );
    END IF;
  END LOOP;
END
$$;

CREATE INDEX IF NOT EXISTS idx_spine_entity_lifecycle_bindings_tenant_entity
  ON public.spine_entity_lifecycle_bindings (tenant_id, entity_id);
CREATE INDEX IF NOT EXISTS idx_spine_entity_sources_tenant_entity
  ON public.spine_entity_sources (tenant_id, entity_id);
CREATE INDEX IF NOT EXISTS idx_spine_entity_versions_tenant_entity
  ON public.spine_entity_versions (tenant_id, entity_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_spine_relationships_tenant_source_target
  ON public.spine_relationships (tenant_id, source_entity_id, target_entity_id);
CREATE INDEX IF NOT EXISTS idx_spine_events_tenant_recorded
  ON public.spine_events (tenant_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_spine_signals_tenant_subject
  ON public.spine_signals (tenant_id, subject_entity_id, created_at DESC);

-- An event idempotency key is tenant-local, not globally local to a connector
-- process. Producers must namespace a key by its command or external event.
CREATE UNIQUE INDEX IF NOT EXISTS uq_spine_events_tenant_idempotency_key
  ON public.spine_events (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Uniform RLS for tenant-owned Spine tables
-- ---------------------------------------------------------------------------
-- Tables carrying a platform_write_policy are registries/definitions. They
-- retain their distinct tenant-read/platform-write policies. All other Spine
-- tables carrying tenant_id are tenant-owned runtime/canonical records.

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT DISTINCT column_def.table_name
    FROM information_schema.columns column_def
    JOIN information_schema.tables table_def
      ON table_def.table_schema = column_def.table_schema
     AND table_def.table_name = column_def.table_name
    WHERE column_def.table_schema = 'public'
      AND table_def.table_type = 'BASE TABLE'
      AND column_def.column_name = 'tenant_id'
      AND column_def.table_name LIKE 'spine\_%' ESCAPE E'\\'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_policies policy_def
        WHERE policy_def.schemaname = 'public'
          AND policy_def.tablename = column_def.table_name
          AND policy_def.policyname = 'platform_write_policy'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON public.%I', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON public.%I FOR ALL TO authenticated '
      || 'USING (tenant_id::text = public.spine_current_tenant_id()) '
      || 'WITH CHECK (tenant_id::text = public.spine_current_tenant_id())',
      table_name
    );
  END LOOP;
END
$$;

-- Child records require both a matching tenant envelope and a same-tenant
-- canonical parent. This blocks a cross-tenant entity link even if a caller
-- attempts to write the current tenant_id manually.
DROP POLICY IF EXISTS tenant_isolation_policy ON public.spine_entity_lifecycle_bindings;
CREATE POLICY tenant_isolation_policy
  ON public.spine_entity_lifecycle_bindings
  FOR ALL TO authenticated
  USING (tenant_id = public.spine_current_tenant_id())
  WITH CHECK (
    tenant_id = public.spine_current_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.spine_entities entity
      WHERE entity.id = spine_entity_lifecycle_bindings.entity_id
        AND entity.tenant_id = spine_entity_lifecycle_bindings.tenant_id
    )
  );

DROP POLICY IF EXISTS tenant_isolation_policy ON public.spine_entity_sources;
CREATE POLICY tenant_isolation_policy
  ON public.spine_entity_sources
  FOR ALL TO authenticated
  USING (tenant_id = public.spine_current_tenant_id())
  WITH CHECK (
    tenant_id = public.spine_current_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.spine_entities entity
      WHERE entity.id = spine_entity_sources.entity_id
        AND entity.tenant_id = spine_entity_sources.tenant_id
    )
  );

DROP POLICY IF EXISTS tenant_isolation_policy ON public.spine_entity_versions;
CREATE POLICY tenant_isolation_policy
  ON public.spine_entity_versions
  FOR ALL TO authenticated
  USING (tenant_id = public.spine_current_tenant_id())
  WITH CHECK (
    tenant_id = public.spine_current_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.spine_entities entity
      WHERE entity.id = spine_entity_versions.entity_id
        AND entity.tenant_id = spine_entity_versions.tenant_id
    )
  );

DROP POLICY IF EXISTS tenant_isolation_policy ON public.spine_relationships;
CREATE POLICY tenant_isolation_policy
  ON public.spine_relationships
  FOR ALL TO authenticated
  USING (tenant_id = public.spine_current_tenant_id())
  WITH CHECK (
    tenant_id = public.spine_current_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.spine_entities source_entity
      WHERE source_entity.id = spine_relationships.source_entity_id
        AND source_entity.tenant_id = spine_relationships.tenant_id
    )
    AND EXISTS (
      SELECT 1
      FROM public.spine_entities target_entity
      WHERE target_entity.id = spine_relationships.target_entity_id
        AND target_entity.tenant_id = spine_relationships.tenant_id
    )
  );

DROP POLICY IF EXISTS tenant_isolation_policy ON public.spine_events;
CREATE POLICY tenant_isolation_policy
  ON public.spine_events
  FOR ALL TO authenticated
  USING (tenant_id = public.spine_current_tenant_id())
  WITH CHECK (
    tenant_id = public.spine_current_tenant_id()
    AND (
      subject_entity_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.spine_entities subject_entity
        WHERE subject_entity.id = spine_events.subject_entity_id
          AND subject_entity.tenant_id = spine_events.tenant_id
      )
    )
    AND (
      source_entity_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.spine_entities source_entity
        WHERE source_entity.id = spine_events.source_entity_id
          AND source_entity.tenant_id = spine_events.tenant_id
      )
    )
  );

DROP POLICY IF EXISTS tenant_isolation_policy ON public.spine_signals;
CREATE POLICY tenant_isolation_policy
  ON public.spine_signals
  FOR ALL TO authenticated
  USING (tenant_id = public.spine_current_tenant_id())
  WITH CHECK (
    tenant_id = public.spine_current_tenant_id()
    AND (
      subject_entity_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.spine_entities subject_entity
        WHERE subject_entity.id = spine_signals.subject_entity_id
          AND subject_entity.tenant_id = spine_signals.tenant_id
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 4. Shared registry and tenant-root policies
-- ---------------------------------------------------------------------------
-- Canvas templates are platform definitions. Tenant-specific canvas instances,
-- zones and preferences already carry tenant_id and use the policy above.
ALTER TABLE public.spine_canvas_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_read_policy ON public.spine_canvas_templates;
DROP POLICY IF EXISTS platform_write_policy ON public.spine_canvas_templates;
CREATE POLICY tenant_read_policy
  ON public.spine_canvas_templates
  FOR SELECT TO authenticated
  USING (true);
CREATE POLICY platform_write_policy
  ON public.spine_canvas_templates
  FOR ALL TO authenticated
  USING (public.spine_current_role_key() = 'platform_operator')
  WITH CHECK (public.spine_current_role_key() = 'platform_operator');

-- A tenant may discover only its own tenant root. Provisioning remains a
-- platform operation; tenant creation is never a browser-side action.
ALTER TABLE public.spine_tenants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_self_read_policy ON public.spine_tenants;
DROP POLICY IF EXISTS platform_write_policy ON public.spine_tenants;
CREATE POLICY tenant_self_read_policy
  ON public.spine_tenants
  FOR SELECT TO authenticated
  USING (id = public.spine_current_tenant_id());
CREATE POLICY platform_write_policy
  ON public.spine_tenants
  FOR ALL TO authenticated
  USING (public.spine_current_role_key() = 'platform_operator')
  WITH CHECK (public.spine_current_role_key() = 'platform_operator');

-- ---------------------------------------------------------------------------
-- 5. Database write boundary and append-only event history
-- ---------------------------------------------------------------------------
-- The Workbench is API-only. Removing these grants prevents a browser-facing
-- PostgREST/authenticated session from directly mutating canonical rows.
DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOR table_name IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relname LIKE 'spine\_%' ESCAPE E'\\'
  LOOP
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE public.%I FROM authenticated', table_name);
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.spine_reject_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION
    'spine_events is append-only; write a compensating event rather than %',
    TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS spine_events_append_only ON public.spine_events;
CREATE TRIGGER spine_events_append_only
  BEFORE UPDATE OR DELETE ON public.spine_events
  FOR EACH ROW
  EXECUTE FUNCTION public.spine_reject_event_mutation();

-- ---------------------------------------------------------------------------
-- 6. Migration-time completeness assertion
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  unprotected_count BIGINT;
BEGIN
  SELECT count(*)
  INTO unprotected_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND c.relname LIKE 'spine\_%' ESCAPE E'\\'
    AND NOT c.relrowsecurity;

  IF unprotected_count > 0 THEN
    RAISE EXCEPTION
      'RLS hardening incomplete: % Spine tables still have RLS disabled',
      unprotected_count;
  END IF;
END
$$;

COMMIT;

-- Verification (run in a non-owner/authenticated session):
-- BEGIN;
-- SET LOCAL ROLE authenticated;
-- SET LOCAL app.current_tenant TO '<registered tenant id>';
-- SELECT count(*) FROM public.spine_entities;
-- COMMIT;
--
-- BEGIN;
-- SET LOCAL ROLE authenticated;
-- SET LOCAL app.current_tenant TO 'unregistered_tenant';
-- SELECT count(*) FROM public.spine_entities; -- must be 0
-- COMMIT;
