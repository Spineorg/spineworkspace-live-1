import { getDatabasePool, migrationSql } from './index'
import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'
import type { RowDataPacket } from 'mysql2/promise'
import { inspectGovernedReceiptSchema } from './mysql-receipt-schema'

export async function migrateDatabase(profile: RuntimeProfile) {
  const pool = getDatabasePool(profile)
  const statements = (await migrationSql('0001_initial.sql')).split(/;\s*(?:\r?\n|$)/).map(item => item.trim()).filter(Boolean)
  const connection = await pool.getConnection()
  let locked = false
  let applied = 0
  try {
    // MySQL DDL auto-commits: these replayable migrations cannot promise atomic
    // schema rollback. Serialize inspection/ALTER across concurrent invocations.
    const [rows] = await connection.query<RowDataPacket[]>("SELECT GET_LOCK(CONCAT('spine_schema:', LEFT(SHA2(DATABASE(), 256), 48)), 30) AS acquired")
    if (Number(rows[0]?.acquired) !== 1) throw new Error('database_migration_lock_unavailable')
    locked = true
    for (const statement of statements) { await connection.query(statement); applied++ }
    for (const filename of ['0002_seed.sql', '0003_living_memory.sql', '0004_governed_execution.sql', '0005_marketplace_onboarding.sql', '0006_billing.sql', '0007_fabric.sql', '0008_governed_execution_receipts.sql', '0009_knowledge.sql']) {
      const sql = await migrationSql(filename)
      const seedStatements = sql.split(/;\s*(?:\r?\n|$)/).map(item => item.trim()).filter(Boolean)
      for (const statement of seedStatements) { await connection.query(statement); applied++ }
    }
    const governedReceiptSchema = await inspectGovernedReceiptSchema(connection)
    return { profile, migrated: true, statements: applied, atomicSchemaRollback: false, governedReceiptSchema }
  } finally {
    try {
      if (locked) await connection.query("SELECT RELEASE_LOCK(CONCAT('spine_schema:', LEFT(SHA2(DATABASE(), 256), 48)))")
    } finally {
      connection.release()
      await pool.end()
    }
  }
}

if (process.env.RUN_DB_MIGRATE === '1') {
  const profile = (process.env.RUNTIME_PROFILE || 'development') as RuntimeProfile
  migrateDatabase(profile).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error); process.exitCode = 1 })
}
