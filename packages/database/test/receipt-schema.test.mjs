import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { tsImport } from 'tsx/esm/api'
import { getTableConfig as mysqlConfig } from 'drizzle-orm/mysql-core'
import { getTableConfig as postgresConfig } from 'drizzle-orm/pg-core'
const mysql = await tsImport('../src/schema.ts', import.meta.url)
const postgres = await tsImport('../src/replit-schema.ts', import.meta.url)
const { validateGovernedReceiptSchema } = await tsImport('../src/mysql-receipt-schema.ts', import.meta.url)
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const scope = ['tenant_id', 'workspace_id', 'plan_hash']

test('both dialects bind governed receipts to exact scoped plans and preserve legacy tables', () => {
  for (const [configOf, parent, child, legacy] of [[mysqlConfig, mysql.governedActionPlans, mysql.governedExecutionReceipts, mysql.executionReceipts], [postgresConfig, postgres.replitGovernedActionPlans, postgres.replitGovernedExecutionReceipts, postgres.replitExecutionReceipts]]) {
    const config = configOf(child)
    assert.equal(config.name, 'governed_execution_receipts')
    assert.equal(configOf(legacy).name, 'execution_receipts')
    assert.equal(configOf(legacy).columns.some(column => column.name === 'tenant_id'), false)
    assert(config.columns.find(column => column.name === 'evidence')?.notNull)
    const parentIndex = configOf(parent).indexes.find(index => index.config.name === 'governed_plan_scope_hash_unique')
    assert.equal(parentIndex.config.unique, true)
    assert.deepEqual(parentIndex.config.columns.map(column => column.name), scope)
    assert.deepEqual(config.indexes.map(index => index.config.columns.map(column => column.name)), [scope, ['tenant_id', 'workspace_id', 'idempotency_key']])
    assert(config.indexes.every(index => index.config.unique))
    const [fk] = config.foreignKeys
    assert.equal(fk.getName(), 'governed_receipt_plan_fk')
    assert.deepEqual(fk.reference().columns.map(column => column.name), scope)
    assert.deepEqual(fk.reference().foreignColumns.map(column => column.name), scope)
    assert.equal(fk.onDelete, 'restrict')
    assert.equal(fk.onUpdate, 'restrict')
  }
})

test('additive migrations preserve onboarding FK and order parent key before child FK', () => {
  assert.match(read('../migrations/0001_initial.sql'), /execution_plan_fk FOREIGN KEY \(plan_hash\) REFERENCES onboarding_plans\(plan_hash\)/)
  const migration = read('../migrations/0008_governed_execution_receipts.sql')
  assert.doesNotMatch(migration, /\b(?:DROP|DELETE|TRUNCATE|INSERT|RENAME)\b(?! RESTRICT)/i)
  assert.match(migration, /MIN\(NON_UNIQUE\).*MAX\(NON_UNIQUE\)/)
  assert.match(migration, /SUM\(SUB_PART IS NOT NULL\) = 0/)
  assert.match(migration, /GROUP_CONCAT\(COLUMN_NAME ORDER BY SEQ_IN_INDEX/)
  assert.match(migration, /TIMESTAMP\(3\)/)
  assert.doesNotMatch(migration, /COLLATE\s+utf8mb4_unicode_ci/i)
  const pg = read('../migrations/replit/0004_governed_execution_receipts.sql')
  assert(pg.indexOf('CREATE UNIQUE INDEX "governed_plan_scope_hash_unique"') < pg.indexOf('ADD CONSTRAINT "governed_receipt_plan_fk"'))
  assert.match(pg, /timestamp \(3\) with time zone/)
})

test('Postgres journal and snapshots form a linear chain including the new receipt migration', () => {
  const journal = JSON.parse(read('../migrations/replit/meta/_journal.json'))
  let previous = '00000000-0000-0000-0000-000000000000'
  for (const entry of journal.entries) {
    const snapshot = JSON.parse(read(`../migrations/replit/meta/${String(entry.idx).padStart(4, '0')}_snapshot.json`))
    assert.equal(snapshot.prevId, previous)
    assert(read(`../migrations/replit/${entry.tag}.sql`).trim())
    previous = snapshot.id
  }
  assert.deepEqual(journal.entries.map(entry => entry.idx), journal.entries.map((_, index) => index))
  assert.equal(journal.entries.find(entry => entry.idx === 4)?.tag, '0004_governed_execution_receipts')
  const snapshot = JSON.parse(read('../migrations/replit/meta/0004_snapshot.json'))
  assert(snapshot.tables['public.execution_receipts'])
  assert(snapshot.tables['public.governed_execution_receipts'].foreignKeys.governed_receipt_plan_fk)
})

function inventory() {
  const config = mysqlConfig(mysql.governedExecutionReceipts)
  const columns = config.columns.map(column => {
    const length = /varchar\((\d+)\)/.exec(column.getSQLType())?.[1]
    return { table_name: config.name, column_name: column.name, data_type: length ? 'varchar' : column.name.endsWith('_at') ? 'timestamp' : 'json',
      character_maximum_length: length ? Number(length) : null, is_nullable: column.notNull ? 'NO' : 'YES',
      column_default: column.name === 'stage' ? 'executing' : column.name === 'evidence' ? 'development_sample' : null,
      datetime_precision: column.name.endsWith('_at') ? 3 : null, character_set_name: length ? 'utf8mb4' : null, collation_name: length ? 'utf8mb4_0900_ai_ci' : null }
  })
  columns.push(...columns.filter(column => scope.includes(column.column_name)).map(column => ({ ...column, table_name: 'governed_action_plans' })))
  const indexes = [
    ['governed_action_plans', 'governed_plan_scope_hash_unique', scope], ['governed_execution_receipts', 'PRIMARY', ['id']],
    ['governed_execution_receipts', 'governed_receipt_scope_plan_unique', scope],
    ['governed_execution_receipts', 'governed_receipt_scope_idempotency_unique', ['tenant_id', 'workspace_id', 'idempotency_key']],
  ].flatMap(([table, index, columns]) => columns.map((column, position) => ({ table_name: table, index_name: index, non_unique: 0, seq_in_index: position + 1, column_name: column, sub_part: null })))
  const foreignKeys = scope.map((column, position) => ({ constraint_name: 'governed_receipt_plan_fk', table_name: 'governed_execution_receipts', column_name: column,
    ordinal_position: position + 1, referenced_table_name: 'governed_action_plans', referenced_column_name: column, delete_rule: 'RESTRICT', update_rule: 'RESTRICT' }))
  return { columns, indexes, foreignKeys, tables: ['governed_action_plans', 'governed_execution_receipts'].map(table => ({ table_name: table, engine: 'InnoDB' })) }
}

test('MySQL replay rejects preexisting schema drift rather than accepting CREATE IF NOT EXISTS alone', () => {
  assert.deepEqual(validateGovernedReceiptSchema(inventory()), { table: 'governed_execution_receipts', scopeForeignKey: true, nativeEvidence: true, timestampPrecision: 3 })
  for (const mutate of [
    state => { state.foreignKeys = [] },
    state => { state.foreignKeys[0].referenced_table_name = 'onboarding_plans' },
    state => { state.foreignKeys[0].delete_rule = 'CASCADE' },
    state => { state.indexes.find(index => index.index_name === 'governed_receipt_scope_plan_unique').non_unique = 1 },
    state => { state.indexes.find(index => index.index_name === 'governed_plan_scope_hash_unique').sub_part = 12 },
    state => { state.indexes.find(index => index.index_name === 'governed_receipt_scope_idempotency_unique').column_name = 'id' },
    state => { state.columns.find(column => column.column_name === 'created_at').datetime_precision = 0 },
    state => { state.columns.find(column => column.column_name === 'evidence').column_default = 'observed' },
    state => { state.columns.find(column => column.table_name === 'governed_action_plans' && column.column_name === 'plan_hash').collation_name = 'utf8mb4_unicode_ci' },
    state => { state.tables[0].engine = 'MyISAM' },
  ]) {
    const state = inventory()
    mutate(state)
    assert.throws(() => validateGovernedReceiptSchema(state), /governed_receipt_schema_drift/)
  }
})

test('MySQL runner serializes replay and validates the same-schema FK without claiming DDL rollback', () => {
  const runner = read('../src/migrate.ts')
  for (const snippet of ['GET_LOCK', 'RELEASE_LOCK', 'database_migration_lock_unavailable', 'atomicSchemaRollback: false', 'inspectGovernedReceiptSchema(connection)', '0008_governed_execution_receipts.sql']) assert(runner.includes(snippet))
  assert.doesNotMatch(runner, /beginTransaction|rollback\(\)/)
  assert(read('../src/index.ts').includes('0008_governed_execution_receipts.sql'))
  assert(!read('../src/seed.ts').includes('0008_governed_execution_receipts.sql'))
  assert(read('../src/mysql-receipt-schema.ts').includes('k.REFERENCED_TABLE_SCHEMA = DATABASE()'))
})
