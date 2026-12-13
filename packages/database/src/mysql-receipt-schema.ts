import type { PoolConnection, RowDataPacket } from 'mysql2/promise'

type SchemaRow = Record<string, unknown>
export type GovernedReceiptSchemaInventory = {
  columns: SchemaRow[]
  indexes: SchemaRow[]
  foreignKeys: SchemaRow[]
  tables: SchemaRow[]
}
const receiptTable = 'governed_execution_receipts'
const planTable = 'governed_action_plans'
const scopeColumns = ['tenant_id', 'workspace_id', 'plan_hash']

function requireShape(condition: boolean, detail: string): asserts condition {
  if (!condition) throw new Error(`governed_receipt_schema_drift:${detail}`)
}

/** Validate the actual additive schema after CREATE IF NOT EXISTS, including replay. */
export function validateGovernedReceiptSchema(inventory: GovernedReceiptSchemaInventory) {
  for (const table of [receiptTable, planTable]) {
    requireShape(inventory.tables.some(row => row.table_name === table && String(row.engine).toLowerCase() === 'innodb'), `${table}:engine`)
  }
  const columns = inventory.columns.filter(row => row.table_name === receiptTable)
  const expected: Record<string, [string, number | null, boolean]> = {
    id: ['varchar', 96, false], tenant_id: ['varchar', 64, false], workspace_id: ['varchar', 64, false],
    plan_hash: ['varchar', 96, false], provider: ['varchar', 80, false], idempotency_key: ['varchar', 120, false],
    stage: ['varchar', 32, false], evidence: ['varchar', 32, false], provider_receipt: ['json', null, true],
    independent_readback: ['json', null, true], canonical_version: ['varchar', 96, true],
    created_at: ['timestamp', null, false], updated_at: ['timestamp', null, false],
  }
  requireShape(columns.length === Object.keys(expected).length, 'columns')
  for (const [name, [type, length, nullable]] of Object.entries(expected)) {
    const row = columns.find(column => column.column_name === name)
    requireShape(Boolean(row && row.data_type === type && row.is_nullable === (nullable ? 'YES' : 'NO') &&
      (length === null || Number(row.character_maximum_length) === length)), `column:${name}`)
    if (type === 'timestamp') requireShape(Number(row!.datetime_precision) === 3, `precision:${name}`)
  }
  requireShape(columns.find(row => row.column_name === 'evidence')?.column_default === 'development_sample', 'evidence_default')
  requireShape(columns.find(row => row.column_name === 'stage')?.column_default === 'executing', 'stage_default')
  for (const column of scopeColumns) {
    const parent = inventory.columns.find(row => row.table_name === planTable && row.column_name === column)
    const child = columns.find(row => row.column_name === column)
    requireShape(Boolean(parent && child && parent.character_set_name === child.character_set_name && parent.collation_name === child.collation_name), `collation:${column}`)
  }
  const indexes: [string, string, string[]][] = [
    [planTable, 'governed_plan_scope_hash_unique', scopeColumns],
    [receiptTable, 'PRIMARY', ['id']],
    [receiptTable, 'governed_receipt_scope_plan_unique', scopeColumns],
    [receiptTable, 'governed_receipt_scope_idempotency_unique', ['tenant_id', 'workspace_id', 'idempotency_key']],
  ]
  for (const [table, name, expectedColumns] of indexes) {
    const rows = inventory.indexes.filter(row => row.table_name === table && row.index_name === name).sort((a, b) => Number(a.seq_in_index) - Number(b.seq_in_index))
    requireShape(rows.length === expectedColumns.length && rows.every((row, index) => row.column_name === expectedColumns[index] &&
      Number(row.seq_in_index) === index + 1 && Number(row.non_unique) === 0 && row.sub_part === null), `index:${name}`)
  }
  const references = inventory.foreignKeys.filter(row => row.constraint_name === 'governed_receipt_plan_fk').sort((a, b) => Number(a.ordinal_position) - Number(b.ordinal_position))
  requireShape(references.length === 3 && references.every((row, index) => row.table_name === receiptTable && row.column_name === scopeColumns[index] &&
    Number(row.ordinal_position) === index + 1 && row.referenced_table_name === planTable && row.referenced_column_name === scopeColumns[index] &&
    row.delete_rule === 'RESTRICT' && row.update_rule === 'RESTRICT'), 'plan_foreign_key')
  return { table: receiptTable, scopeForeignKey: true, nativeEvidence: true, timestampPrecision: 3 }
}

export async function inspectGovernedReceiptSchema(connection: Pick<PoolConnection, 'query'>) {
  const [columns] = await connection.query<RowDataPacket[]>(`SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name,
    DATA_TYPE AS data_type, CHARACTER_MAXIMUM_LENGTH AS character_maximum_length, IS_NULLABLE AS is_nullable,
    COLUMN_DEFAULT AS column_default, DATETIME_PRECISION AS datetime_precision, CHARACTER_SET_NAME AS character_set_name,
    COLLATION_NAME AS collation_name FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('governed_execution_receipts', 'governed_action_plans')`)
  const [indexes] = await connection.query<RowDataPacket[]>(`SELECT TABLE_NAME AS table_name, INDEX_NAME AS index_name,
    NON_UNIQUE AS non_unique, SEQ_IN_INDEX AS seq_in_index, COLUMN_NAME AS column_name, SUB_PART AS sub_part
    FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('governed_execution_receipts', 'governed_action_plans')`)
  const [foreignKeys] = await connection.query<RowDataPacket[]>(`SELECT k.CONSTRAINT_NAME AS constraint_name, k.TABLE_NAME AS table_name,
    k.COLUMN_NAME AS column_name, k.ORDINAL_POSITION AS ordinal_position, k.REFERENCED_TABLE_NAME AS referenced_table_name,
    k.REFERENCED_COLUMN_NAME AS referenced_column_name, r.DELETE_RULE AS delete_rule, r.UPDATE_RULE AS update_rule
    FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r
    ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
    WHERE k.CONSTRAINT_SCHEMA = DATABASE() AND k.TABLE_NAME = 'governed_execution_receipts'
    AND k.REFERENCED_TABLE_SCHEMA = DATABASE()`)
  const [tables] = await connection.query<RowDataPacket[]>(`SELECT TABLE_NAME AS table_name, ENGINE AS engine
    FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('governed_execution_receipts', 'governed_action_plans')`)
  return validateGovernedReceiptSchema({ columns, indexes, foreignKeys, tables })
}
