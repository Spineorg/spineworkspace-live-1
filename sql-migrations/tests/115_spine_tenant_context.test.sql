-- Assertions for 115_spine_tenant_context.sql. Expects the fixture, a snapshot
-- of pg_policies taken before 115 (fx.policies_before), and one run of 115.
-- Prints one line per assertion and fails the run if any assertion fails.

\set ON_ERROR_STOP 1

CREATE TABLE IF NOT EXISTS fx.results (label text PRIMARY KEY, ok boolean NOT NULL);
CREATE OR REPLACE FUNCTION fx.check(label text, ok boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = fx, pg_catalog AS $$
  INSERT INTO fx.results VALUES (label, coalesce(ok, false))
  ON CONFLICT (label) DO UPDATE SET ok = excluded.ok
$$;
GRANT EXECUTE ON FUNCTION fx.check(text, boolean) TO fx_runtime;

-- Policy definitions ---------------------------------------------------------

SELECT fx.check('every tenant policy reads spine.current_tenant_id()',
  bool_and(coalesce(qual, '') || coalesce(with_check, '') LIKE '%spine.current_tenant_id()%'))
FROM pg_policies WHERE schemaname = 'fx' AND policyname <> 'porg_policy';

SELECT fx.check('no policy reads app.current_tenant, app.current_tenant_id or app.tenant_id directly',
  NOT bool_or(coalesce(qual, '') || coalesce(with_check, '') ~ $re$current_setting\('app\.(current_tenant_id|current_tenant|tenant_id)'$re$))
FROM pg_policies;

SELECT fx.check('the uuid cast is kept',
  qual LIKE '%(spine.current_tenant_id())::uuid%')
FROM pg_policies WHERE policyname = 'p040_policy';

SELECT fx.check('the Clerk-era app.current_org_id policy is unchanged',
  p.qual = b.qual)
FROM pg_policies p JOIN fx.policies_before b USING (schemaname, tablename, policyname)
WHERE p.policyname = 'porg_policy';

SELECT fx.check('command, roles and permissiveness are unchanged for every policy',
  bool_and(p.cmd = b.cmd AND p.roles = b.roles AND p.permissive = b.permissive))
FROM pg_policies p JOIN fx.policies_before b USING (schemaname, tablename, policyname);

SELECT fx.check('the INSERT policy keeps only WITH CHECK',
  qual IS NULL AND with_check LIKE '%spine.current_tenant_id()%')
FROM pg_policies WHERE policyname = 'p112i_policy';

SELECT fx.check('the UPDATE policy keeps its owner clause in both expressions',
  qual LIKE '%auth.uid()%' AND with_check LIKE '%auth.uid()%')
FROM pg_policies WHERE policyname = 'p025_policy';

-- Behaviour, as a non-owner role ---------------------------------------------

BEGIN;
SET LOCAL ROLE fx_runtime;
SET LOCAL app.tenant_id = '11111111-1111-1111-1111-111111111111';
SELECT fx.check('tenant A sees only its row (FOR ALL)', (SELECT array_agg(note) FROM fx.p040) = ARRAY['tenant A']);
SELECT fx.check('tenant A sees its row and shared rows (nullable tenant)',
  (SELECT array_agg(note ORDER BY note) FROM fx.p060) = ARRAY['shared', 'tenant A']);
SELECT fx.check('tenant A sees only its row (app.current_tenant_id form)', (SELECT array_agg(note) FROM fx.p112s) = ARRAY['tenant A']);
SELECT fx.check('tenant A sees only its row (guarded app.tenant_id form)', (SELECT array_agg(note) FROM fx.p029) = ARRAY['tenant A']);
SELECT fx.check('tenant A sees only its row (NULLIF app.tenant_id form)', (SELECT array_agg(note) FROM fx.p031) = ARRAY['tenant A']);
INSERT INTO fx.p112i (tenant_id, note) VALUES ('11111111-1111-1111-1111-111111111111', 'inserted by A');
SELECT fx.check('tenant A may insert its own row', true);
COMMIT;

BEGIN;
SET LOCAL ROLE fx_runtime;
SET LOCAL app.tenant_id = '11111111-1111-1111-1111-111111111111';
SAVEPOINT cross_tenant;
DO $$
BEGIN
  INSERT INTO fx.p112i (tenant_id, note) VALUES ('22222222-2222-2222-2222-222222222222', 'A writing as B');
  PERFORM fx.check('tenant A may not insert a row for tenant B', false);
EXCEPTION WHEN insufficient_privilege THEN
  PERFORM fx.check('tenant A may not insert a row for tenant B', true);
END $$;
COMMIT;

BEGIN;
SET LOCAL ROLE fx_runtime;
SET LOCAL app.tenant_id = 'iw-tenant-b';
SELECT fx.check('text tenant ids work (081 generation)', (SELECT array_agg(note) FROM fx.ptext) = ARRAY['tenant B']);
COMMIT;

BEGIN;
SET LOCAL ROLE fx_runtime;
SET LOCAL app.tenant_id = '';
SELECT fx.check('an empty tenant sees no rows, without an error',
  (SELECT count(*) FROM fx.p040) = 0 AND (SELECT count(*) FROM fx.p112s) = 0 AND (SELECT count(*) FROM fx.ptext) = 0);
SELECT fx.check('an empty tenant still sees shared rows where the policy allows them',
  (SELECT array_agg(note) FROM fx.p060) = ARRAY['shared']);
COMMIT;

BEGIN;
SET LOCAL ROLE fx_runtime;
SET LOCAL app.tenant_id = '';
SET LOCAL app.current_tenant = '11111111-1111-1111-1111-111111111111';
SET LOCAL app.current_tenant_id = '11111111-1111-1111-1111-111111111111';
SELECT fx.check('a legacy setting alone no longer grants access',
  (SELECT count(*) FROM fx.p040) = 0 AND (SELECT count(*) FROM fx.p112s) = 0);
COMMIT;

-- Report ---------------------------------------------------------------------

SELECT CASE WHEN ok THEN 'PASS  ' ELSE 'FAIL  ' END || label FROM fx.results ORDER BY label;
SELECT format('%s/%s assertions passed', count(*) FILTER (WHERE ok), count(*)) FROM fx.results;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM fx.results WHERE NOT ok) THEN RAISE EXCEPTION '115 assertions failed'; END IF;
END $$;
