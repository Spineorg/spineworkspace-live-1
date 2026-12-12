#!/usr/bin/env bash
# Tests 114_spine_field_definitions_legacy_081.sql and 115_spine_tenant_context.sql
# against scratch databases on a local PostgreSQL (16 or later, with pgvector for 081).
#
# Usage: sql-migrations/tests/run-114-115.sh
# Uses the usual libpq environment (PGHOST, PGPORT, PGUSER); the role must be able
# to create databases and roles. Creates and drops databases named spine_t114_* and
# spine_t115. Never point it at a shared or production server.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
M081="$ROOT/sql-migrations/081_neon_workbench_spine_v1.sql"
M114="$ROOT/sql-migrations/114_spine_field_definitions_legacy_081.sql"
M115="$ROOT/sql-migrations/115_spine_tenant_context.sql"
TESTS="$ROOT/sql-migrations/tests"

failures=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; failures=$((failures + 1)); }
fresh() { dropdb --if-exists "$1" >/dev/null 2>&1 || true; createdb "$1"; }
sql() { psql -X -q -A -t -v ON_ERROR_STOP=1 -d "$1" "${@:2}"; }
# Run a file and search its whole output (grep -q on a pipe would cut psql off under pipefail).
prints() { local out; out="$(sql "$1" -f "$2" 2>&1)" || true; grep -q -- "$3" <<<"$out"; }

echo "== 114: move the 081 spine.field_definitions aside"

fresh spine_t114_empty
sql spine_t114_empty -f "$M081" >/dev/null
prints spine_t114_empty "$M114" 'moved the empty 081' && pass "moves the empty 081 table" || fail "moves the empty 081 table"
[[ "$(sql spine_t114_empty -c "SELECT string_agg(conname, ',' ORDER BY conname) FROM pg_constraint WHERE conrelid = 'spine.field_definitions_legacy_081'::regclass")" == \
   "fd_legacy_081_pkey,fd_legacy_081_status_check,fd_legacy_081_tenant_id_entity_type_field_key_key,fd_legacy_081_tenant_id_fkey" ]] \
  && pass "renames all four constraints" || fail "renames all four constraints"
[[ "$(sql spine_t114_empty -c "SELECT count(*) FROM pg_indexes WHERE schemaname = 'spine' AND indexname LIKE 'field\_definitions\_%'")" == "0" ]] \
  && pass "leaves no index under a field_definitions_ name" || fail "leaves no index under a field_definitions_ name"
prints spine_t114_empty "$M114" 'already exists; nothing to do' && pass "a second run does nothing" || fail "a second run does nothing"
sql spine_t114_empty -c "CREATE TABLE spine.field_definitions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id text, entity_type text NOT NULL, field_key text NOT NULL, UNIQUE NULLS NOT DISTINCT (tenant_id, entity_type, field_key))" >/dev/null 2>&1 \
  && pass "a new table can take the name and its default constraint names" || fail "a new table can take the name and its default constraint names"

fresh spine_t114_rows
sql spine_t114_rows -f "$M081" >/dev/null
sql spine_t114_rows -c "INSERT INTO spine.field_definitions (entity_type, field_key, semantics) VALUES ('account', 'industry', '{}')" >/dev/null
if sql spine_t114_rows -1 -f "$M114" >/dev/null 2>&1; then fail "refuses when the table holds rows"; else pass "refuses when the table holds rows"; fi
[[ "$(sql spine_t114_rows -c "SELECT to_regclass('spine.field_definitions_legacy_081') IS NULL AND (SELECT count(*) FROM spine.field_definitions) = 1")" == "t" ]] \
  && pass "changes nothing when it refuses" || fail "changes nothing when it refuses"

fresh spine_t114_view
sql spine_t114_view -f "$M081" >/dev/null
sql spine_t114_view -c "CREATE VIEW spine.fd_view AS SELECT field_key FROM spine.field_definitions" >/dev/null
if sql spine_t114_view -1 -f "$M114" >/dev/null 2>&1; then fail "refuses when a view depends on the table"; else pass "refuses when a view depends on the table"; fi

# Each dependent below is bound to the table; a rename would leave it on the legacy table.
refuses_with() {
  local label="$1" ddl="$2"
  fresh spine_t114_dep
  sql spine_t114_dep -f "$M081" >/dev/null
  sql spine_t114_dep -c "$ddl" >/dev/null
  if sql spine_t114_dep -1 -f "$M114" >/dev/null 2>&1; then fail "refuses when $label"; else pass "refuses when $label"; fi
  [[ "$(sql spine_t114_dep -c "SELECT to_regclass('spine.field_definitions_legacy_081') IS NULL")" == "t" ]] \
    && pass "changes nothing when $label" || fail "changes nothing when $label"
}
refuses_with "a SQL-standard function body reads the table" \
  "CREATE FUNCTION spine.fd_count() RETURNS bigint LANGUAGE sql BEGIN ATOMIC SELECT count(*) FROM spine.field_definitions; END"
refuses_with "a PL/pgSQL function reads the table" \
  "CREATE FUNCTION spine.fd_count() RETURNS bigint LANGUAGE plpgsql AS \$f\$ BEGIN RETURN (SELECT count(*) FROM spine.field_definitions); END \$f\$"
refuses_with "another table's policy reads the table" \
  "CREATE TABLE spine.fd_reader (field_key text); ALTER TABLE spine.fd_reader ENABLE ROW LEVEL SECURITY; CREATE POLICY fd_reader_known ON spine.fd_reader USING (field_key IN (SELECT field_key FROM spine.field_definitions))"
refuses_with "another table's foreign key references the table" \
  "CREATE TABLE spine.fd_child (definition_id uuid REFERENCES spine.field_definitions(id))"
refuses_with "another table's constraint trigger names the table" \
  "CREATE TABLE spine.fd_watch (x int); CREATE FUNCTION spine.fd_noop() RETURNS trigger LANGUAGE plpgsql AS \$f\$ BEGIN RETURN NEW; END \$f\$; CREATE CONSTRAINT TRIGGER fd_watch_ct AFTER INSERT ON spine.fd_watch FROM spine.field_definitions FOR EACH ROW EXECUTE FUNCTION spine.fd_noop()"

fresh spine_t114_own
sql spine_t114_own -f "$M081" >/dev/null
sql spine_t114_own -c "CREATE INDEX field_definitions_entity_idx ON spine.field_definitions (entity_type); CREATE STATISTICS spine.field_definitions_stats ON entity_type, field_key FROM spine.field_definitions; CREATE FUNCTION spine.fd_touch() RETURNS trigger LANGUAGE plpgsql AS \$f\$ BEGIN NEW.updated_at := now(); RETURN NEW; END \$f\$; CREATE TRIGGER field_definitions_touch BEFORE UPDATE ON spine.field_definitions FOR EACH ROW EXECUTE FUNCTION spine.fd_touch()" >/dev/null
prints spine_t114_own "$M114" 'moved the empty 081' && pass "the table's own index, statistics and trigger do not block the move" || fail "the table's own index, statistics and trigger do not block the move"
[[ "$(sql spine_t114_own -c "SELECT (SELECT count(*) FROM pg_indexes WHERE tablename = 'field_definitions_legacy_081' AND indexname = 'fd_legacy_081_entity_idx') || ',' || (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'spine.field_definitions_legacy_081'::regclass AND tgname = 'field_definitions_touch')")" == "1,1" ]] \
  && pass "the table's own index is renamed and its trigger moves with it" || fail "the table's own index is renamed and its trigger moves with it"

fresh spine_t114_ownpolicy
sql spine_t114_ownpolicy -f "$M081" >/dev/null
sql spine_t114_ownpolicy -c "ALTER TABLE spine.field_definitions ENABLE ROW LEVEL SECURITY; CREATE POLICY fd_tenant ON spine.field_definitions USING (tenant_id = current_setting('app.tenant_id', true))" >/dev/null
prints spine_t114_ownpolicy "$M114" 'moved the empty 081' && pass "the table's own policy does not block the move" || fail "the table's own policy does not block the move"
[[ "$(sql spine_t114_ownpolicy -c "SELECT count(*) FROM pg_policies WHERE tablename = 'field_definitions_legacy_081'")" == "1" ]] \
  && pass "the table's own policy moves with it" || fail "the table's own policy moves with it"

fresh spine_t114_none
prints spine_t114_none "$M114" 'nothing to move' && pass "does nothing without 081" || fail "does nothing without 081"

fresh spine_t114_other
sql spine_t114_other -c "CREATE SCHEMA spine; CREATE TABLE spine.field_definitions (id uuid PRIMARY KEY, field_key text, data_type text)" >/dev/null
prints spine_t114_other "$M114" 'not the 081 shape' && pass "leaves a table of another shape alone" || fail "leaves a table of another shape alone"

echo "== 115: one tenant setting"

fresh spine_t115
sql spine_t115 -f "$TESTS/115_spine_tenant_context.fixture.sql" >/dev/null
sql spine_t115 -c "CREATE TABLE fx.policies_before AS SELECT schemaname, tablename, policyname, cmd, roles, permissive, qual, with_check FROM pg_policies" >/dev/null
prints spine_t115 "$M115" '115: 8 policies now read the tenant' && pass "rewrites the 8 tenant policies" || fail "rewrites the 8 tenant policies"
prints spine_t115 "$M115" '115: 0 policies now read the tenant' && pass "a second run rewrites nothing" || fail "a second run rewrites nothing"
if output="$(sql spine_t115 -f "$TESTS/115_spine_tenant_context.test.sql" 2>&1)"; then
  echo "$output" | grep -E '^(PASS|FAIL) ' ; pass "115 behaviour assertions"
else
  echo "$output" | grep -E '^(PASS|FAIL) |ERROR' ; fail "115 behaviour assertions"
fi

for db in spine_t114_empty spine_t114_rows spine_t114_view spine_t114_dep spine_t114_ownpolicy spine_t114_own spine_t114_none spine_t114_other spine_t115; do dropdb --if-exists "$db" >/dev/null 2>&1 || true; done

if (( failures > 0 )); then echo "$failures check(s) failed"; exit 1; fi
echo "all checks passed"
