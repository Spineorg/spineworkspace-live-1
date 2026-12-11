-- Fixture for 115_spine_tenant_context.sql: one table per policy form that the
-- repository's migrations use, read by a non-owner role so row security applies.
-- Run by sql-migrations/tests/run-114-115.sh against a scratch database.

CREATE SCHEMA fx;
CREATE SCHEMA IF NOT EXISTS auth;
-- Stand-in for the Supabase-era auth.uid() that some policies call.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('fx.user_id', true), '')::uuid
$$;

DO $$
DECLARE
  form record;
BEGIN
  FOR form IN SELECT * FROM (VALUES
    -- 040-043, 060, 061: FOR ALL, app.current_tenant, ::UUID
    ('p040', 'uuid', 'FOR ALL USING (tenant_id = current_setting(''app.current_tenant'')::UUID)'),
    -- 060, 061: nullable tenant
    ('p060', 'uuid', 'FOR ALL USING (tenant_id IS NULL OR tenant_id = current_setting(''app.current_tenant'')::UUID)'),
    -- 112, 113: app.current_tenant_id, SELECT and INSERT
    ('p112s', 'uuid', 'FOR SELECT USING (tenant_id = current_setting(''app.current_tenant_id'')::uuid)'),
    ('p112i', 'uuid', 'FOR INSERT WITH CHECK (tenant_id = current_setting(''app.current_tenant_id'')::UUID)'),
    -- 025: tenant or owner, with a WITH CHECK on UPDATE
    ('p025', 'uuid', 'FOR UPDATE USING (tenant_id = current_setting(''app.current_tenant_id'')::UUID OR auth.uid() = user_id) WITH CHECK (tenant_id = current_setting(''app.current_tenant_id'')::UUID AND auth.uid() = user_id)'),
    -- flow-a/029_rls_tenant: already app.tenant_id, guarded
    ('p029', 'uuid', 'FOR SELECT USING (current_setting(''app.tenant_id'', true) IS NOT NULL AND current_setting(''app.tenant_id'', true) != '''' AND tenant_id = current_setting(''app.tenant_id'', true)::uuid)'),
    -- 031: already app.tenant_id, NULLIF
    ('p031', 'uuid', 'FOR SELECT USING (tenant_id IS NULL OR tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)'),
    -- text tenant ids (081 generation), missing_ok form
    ('ptext', 'text', 'FOR SELECT USING (tenant_id = current_setting(''app.current_tenant'', true))'),
    -- flow-a/030: Clerk-era organisation scope; 115 must leave it alone
    ('porg', 'uuid', 'FOR SELECT USING (org_id = current_setting(''app.current_org_id'', true)::UUID)')
  ) AS f(name, tenant_type, policy)
  LOOP
    EXECUTE format('CREATE TABLE fx.%I (id serial PRIMARY KEY, tenant_id %s, org_id uuid, user_id uuid, note text)',
                   form.name, form.tenant_type);
    EXECUTE format('ALTER TABLE fx.%I ENABLE ROW LEVEL SECURITY', form.name);
    EXECUTE format('CREATE POLICY %I ON fx.%I %s', form.name || '_policy', form.name, form.policy);
  END LOOP;
END $$;

-- Two tenants' rows in every uuid table, and in the text table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['p040','p060','p112s','p112i','p025','p029','p031'] LOOP
    EXECUTE format($q$INSERT INTO fx.%I (tenant_id, org_id, note) VALUES
      ('11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'tenant A'),
      ('22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222', 'tenant B')$q$, t);
  END LOOP;
  INSERT INTO fx.p060 (tenant_id, note) VALUES (NULL, 'shared');
  INSERT INTO fx.ptext (tenant_id, note) VALUES ('iw-tenant-a', 'tenant A'), ('iw-tenant-b', 'tenant B');
  INSERT INTO fx.porg (org_id, note) VALUES ('11111111-1111-1111-1111-111111111111', 'org A');
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fx_runtime') THEN
    CREATE ROLE fx_runtime NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA fx, auth TO fx_runtime;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA fx TO fx_runtime;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA fx TO fx_runtime;
