-- =============================================================================
-- 114_spine_field_definitions_legacy_081.sql
--
-- Moves the 081 spine.field_definitions table aside so that the Adaptive Spine
-- Base Schema v1 can create spine.field_definitions in its own shape.
--
-- Why: 081 created spine.field_definitions (entity_type, field_key, semantics,
-- status, source). The Base Schema v1 defines a different table under the same
-- name. Against a database that already has 081:
--   - CREATE TABLE IF NOT EXISTS skips the new table, and its first index fails;
--   - renaming only the table keeps the constraint and index names
--     (field_definitions_pkey, field_definitions_tenant_id_entity_type_field_key_key),
--     which the new table's default names collide with.
--
-- What it does, once, and only to the exact 081 shape:
--   spine.field_definitions        -> spine.field_definitions_legacy_081
--   field_definitions_<suffix>     -> fd_legacy_081_<suffix>   (constraints, and the
--                                     indexes behind them; other indexes the same way)
-- Nothing is dropped and no row is touched.
--
-- It refuses, and changes nothing, when the 081 table holds rows or another
-- object depends on it: a view, a function (whether its body is text or a
-- SQL-standard BEGIN ATOMIC body bound in the catalog), a foreign key, or another
-- table's policy, trigger or constraint trigger (CREATE CONSTRAINT TRIGGER ... FROM
-- this table). Renaming would leave those attached to the legacy table; that
-- needs a reviewed data migration instead.
--
-- Re-runnable: after the move, or on a database that never had 081, it does
-- nothing. A spine.field_definitions in any other shape is left alone.
-- =============================================================================

DO $$
DECLARE
  legacy_columns CONSTANT text[] := ARRAY[
    'created_at', 'entity_type', 'field_key', 'id', 'semantics',
    'source', 'status', 'tenant_id', 'updated_at'
  ];
  found_columns  text[];
  row_count      bigint;
  dependents     text;
  item           record;
BEGIN
  IF to_regclass('spine.field_definitions_legacy_081') IS NOT NULL THEN
    RAISE NOTICE '114: spine.field_definitions_legacy_081 already exists; nothing to do';
    RETURN;
  END IF;

  IF to_regclass('spine.field_definitions') IS NULL THEN
    RAISE NOTICE '114: no spine.field_definitions; nothing to move';
    RETURN;
  END IF;

  SELECT array_agg(column_name::text ORDER BY column_name::text)
    INTO found_columns
    FROM information_schema.columns
   WHERE table_schema = 'spine' AND table_name = 'field_definitions';

  IF found_columns IS DISTINCT FROM legacy_columns THEN
    RAISE NOTICE '114: spine.field_definitions is not the 081 shape (%); left as it is', found_columns;
    RETURN;
  END IF;

  EXECUTE 'SELECT count(*) FROM spine.field_definitions' INTO row_count;
  IF row_count > 0 THEN
    RAISE EXCEPTION '114: spine.field_definitions (081) holds % row(s); migrate them deliberately before Base Schema v1', row_count;
  END IF;

  -- Anything outside the table that the catalog binds to it: views, SQL-standard
  -- function bodies (BEGIN ATOMIC), foreign keys and other tables' policies or
  -- triggers. A rename leaves every one of them on the legacy table. The table's
  -- own constraints, indexes, policies, triggers and defaults move with it and
  -- are not counted. An unrecognised kind of dependent also blocks the move.
  SELECT string_agg(DISTINCT dependent, ', ')
    INTO dependents
    FROM (
      SELECT CASE d.classid
               WHEN 'pg_rewrite'::regclass THEN
                 (SELECT 'view ' || r.ev_class::regclass::text FROM pg_rewrite r
                   WHERE r.oid = d.objid AND r.ev_class <> d.refobjid)
               WHEN 'pg_proc'::regclass THEN
                 'function ' || d.objid::regprocedure::text
               WHEN 'pg_constraint'::regclass THEN
                 (SELECT 'constraint ' || c.conname || ' on ' || c.conrelid::regclass::text FROM pg_constraint c
                   WHERE c.oid = d.objid AND c.conrelid <> d.refobjid)
               WHEN 'pg_policy'::regclass THEN
                 (SELECT 'policy ' || p.polname || ' on ' || p.polrelid::regclass::text FROM pg_policy p
                   WHERE p.oid = d.objid AND p.polrelid <> d.refobjid)
               WHEN 'pg_trigger'::regclass THEN
                 (SELECT 'trigger ' || t.tgname || ' on ' || t.tgrelid::regclass::text FROM pg_trigger t
                   WHERE t.oid = d.objid AND t.tgrelid <> d.refobjid)
               WHEN 'pg_attrdef'::regclass THEN
                 (SELECT 'column default on ' || a.adrelid::regclass::text FROM pg_attrdef a
                   WHERE a.oid = d.objid AND a.adrelid <> d.refobjid)
               WHEN 'pg_class'::regclass THEN
                 -- The table's own indexes and owned sequences move with it.
                 CASE WHEN d.objid <> d.refobjid
                       AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = d.objid AND i.indrelid = d.refobjid)
                       AND NOT (d.deptype = 'a' AND (SELECT c.relkind FROM pg_class c WHERE c.oid = d.objid) = 'S')
                      THEN 'relation ' || d.objid::regclass::text END
               WHEN 'pg_statistic_ext'::regclass THEN
                 (SELECT 'statistics ' || s.stxname || ' on ' || s.stxrelid::regclass::text FROM pg_statistic_ext s
                   WHERE s.oid = d.objid AND s.stxrelid <> d.refobjid)
               ELSE pg_describe_object(d.classid, d.objid, d.objsubid)
             END AS dependent
        FROM pg_depend d
       WHERE d.refclassid = 'pg_class'::regclass
         AND d.refobjid = 'spine.field_definitions'::regclass
         -- Normal and automatic links. Another table's constraint trigger
         -- (CREATE CONSTRAINT TRIGGER ... FROM this table) is recorded as automatic.
         -- Internal links ('i') are parts of the table itself, such as its row type.
         AND d.deptype IN ('n', 'a')
      UNION ALL
      -- PL/pgSQL and string-bodied SQL functions record no dependency; search their text.
      SELECT 'function ' || p.oid::regprocedure::text
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
         AND p.prosrc ~* '\mspine\.field_definitions\M'
    ) d;

  IF dependents IS NOT NULL THEN
    RAISE EXCEPTION '114: spine.field_definitions (081) has dependents (%); move them deliberately before Base Schema v1', dependents;
  END IF;

  ALTER TABLE spine.field_definitions RENAME TO field_definitions_legacy_081;

  -- Constraints first: renaming a primary-key or unique constraint renames its index.
  FOR item IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'spine.field_definitions_legacy_081'::regclass
       AND conname LIKE 'field\_definitions\_%'
  LOOP
    EXECUTE format(
      'ALTER TABLE spine.field_definitions_legacy_081 RENAME CONSTRAINT %I TO %I',
      item.conname, 'fd_legacy_081_' || substr(item.conname, length('field_definitions_') + 1)
    );
  END LOOP;

  FOR item IN
    SELECT indexname
      FROM pg_indexes
     WHERE schemaname = 'spine'
       AND tablename = 'field_definitions_legacy_081'
       AND indexname LIKE 'field\_definitions\_%'
  LOOP
    EXECUTE format(
      'ALTER INDEX spine.%I RENAME TO %I',
      item.indexname, 'fd_legacy_081_' || substr(item.indexname, length('field_definitions_') + 1)
    );
  END LOOP;

  COMMENT ON TABLE spine.field_definitions_legacy_081 IS
    'The 081 field_definitions table, moved aside empty by 114 for Adaptive Spine Base Schema v1. Read by no live code.';

  RAISE NOTICE '114: moved the empty 081 spine.field_definitions to spine.field_definitions_legacy_081';
END $$;
