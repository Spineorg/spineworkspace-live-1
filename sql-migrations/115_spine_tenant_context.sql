-- =============================================================================
-- 115_spine_tenant_context.sql
--
-- One tenant setting for every row-security policy: app.tenant_id, read through
-- spine.current_tenant_id().
--
-- Why: policies in this database read three different settings for the same
-- tenant (app.current_tenant, app.current_tenant_id and app.tenant_id), and no
-- service sets any of them. The Adaptive Spine Base Schema v1 reads app.tenant_id.
-- A caller that sets one name is invisible to policies that read another.
--
-- What it does:
--   1. spine.current_tenant_id() returns app.tenant_id, or NULL when it is unset
--      or empty. A policy comparing a tenant column with NULL matches no row, so
--      an unset tenant sees nothing instead of raising an error.
--   2. Every policy whose USING or WITH CHECK expression reads app.current_tenant,
--      app.current_tenant_id or app.tenant_id is rewritten to call the function.
--      Each policy keeps its own cast (for example ::uuid), command, roles and
--      the rest of its expression; only the setting it reads changes.
--
-- Out of scope, reported by a notice instead of changed:
--   - app.current_org_id (the superseded Clerk-era organisation scope);
--   - function bodies that read any of these settings.
--
-- Effect today: none at runtime. The Workers connect as the table owner, which
-- row security does not apply to, and no service sets a tenant setting yet.
-- Enforcing these policies (a non-owner runtime role, FORCE ROW LEVEL SECURITY,
-- and services that set app.tenant_id per transaction) is a separate, approved step.
--
-- Re-runnable: a second run finds no policy to rewrite.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS spine;

CREATE OR REPLACE FUNCTION spine.current_tenant_id()
RETURNS text
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')
$$;

COMMENT ON FUNCTION spine.current_tenant_id() IS
  'The tenant of the current transaction: app.tenant_id, or NULL when unset. Every row-security policy reads the tenant through this function.';

DO $$
DECLARE
  -- pg_policies shows each call as current_setting('<name>'::text[, true]).
  legacy_read CONSTANT text :=
    $re$current_setting\('app\.(current_tenant_id|current_tenant|tenant_id)'::text(, (true|false))?\)$re$;
  policy      record;
  new_using   text;
  new_check   text;
  rewritten   integer := 0;
  leftover    text;
BEGIN
  FOR policy IN
    SELECT schemaname, tablename, policyname, qual, with_check
      FROM pg_policies
     WHERE coalesce(qual, '') ~ legacy_read
        OR coalesce(with_check, '') ~ legacy_read
     ORDER BY schemaname, tablename, policyname
  LOOP
    new_using := regexp_replace(policy.qual, legacy_read, 'spine.current_tenant_id()', 'g');
    new_check := regexp_replace(policy.with_check, legacy_read, 'spine.current_tenant_id()', 'g');

    EXECUTE format('ALTER POLICY %I ON %I.%I', policy.policyname, policy.schemaname, policy.tablename)
         || CASE WHEN new_using IS NOT NULL THEN ' USING (' || new_using || ')' ELSE '' END
         || CASE WHEN new_check IS NOT NULL THEN ' WITH CHECK (' || new_check || ')' ELSE '' END;

    rewritten := rewritten + 1;
  END LOOP;

  RAISE NOTICE '115: % policies now read the tenant through spine.current_tenant_id()', rewritten;

  SELECT string_agg(format('%I.%I %I', schemaname, tablename, policyname), ', ')
    INTO leftover
    FROM pg_policies
   WHERE coalesce(qual, '') || coalesce(with_check, '') ~ $re$current_setting\('app\.$re$;
  IF leftover IS NOT NULL THEN
    RAISE NOTICE '115: policies still reading another app.* setting (left unchanged): %', leftover;
  END IF;

  SELECT string_agg(p.oid::regprocedure::text, ', ')
    INTO leftover
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
     AND p.oid <> 'spine.current_tenant_id()'::regprocedure
     AND p.prosrc ~ $re$'app\.(current_tenant_id|current_tenant|tenant_id)'$re$;
  IF leftover IS NOT NULL THEN
    RAISE NOTICE '115: functions that read a tenant setting directly (left unchanged): %', leftover;
  END IF;
END $$;
