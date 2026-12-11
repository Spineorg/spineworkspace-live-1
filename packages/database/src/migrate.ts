import { getDatabasePool, migrationSql } from './index'
import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'

export async function migrateDatabase(profile: RuntimeProfile) {
  const pool = getDatabasePool(profile)
  const statements = (await migrationSql('0001_initial.sql')).split(/;\s*(?:\r?\n|$)/).map(item => item.trim()).filter(Boolean)
  const connection = await pool.getConnection()
  try {
    await connection.beginTransaction()
    for (const statement of statements) await connection.query(statement)
    for (const filename of ['0002_seed.sql', '0003_living_memory.sql', '0004_governed_execution.sql', '0005_marketplace_onboarding.sql', '0006_billing.sql', '0007_fabric.sql']) {
      const sql = await migrationSql(filename)
      const seedStatements = sql.split(/;\s*(?:\r?\n|$)/).map(item => item.trim()).filter(Boolean)
      for (const statement of seedStatements) await connection.query(statement)
    }
    await connection.commit()
    return { profile, migrated: true, statements: statements.length }
  } catch (error) {
    await connection.rollback()
    throw error
  } finally {
    connection.release()
    await pool.end()
  }
}

if (process.env.RUN_DB_MIGRATE === '1') {
  const profile = (process.env.RUNTIME_PROFILE || 'development') as RuntimeProfile
  migrateDatabase(profile).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error); process.exitCode = 1 })
}
