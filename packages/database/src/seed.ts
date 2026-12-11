import { getDatabasePool, migrationSql } from './index'
import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'

export async function seedDatabase(profile: RuntimeProfile) {
  const pool = getDatabasePool(profile)
  const statements = []
  for (const filename of ['0002_seed.sql', '0003_living_memory.sql', '0004_governed_execution.sql', '0005_marketplace_onboarding.sql']) {
    statements.push(...(await migrationSql(filename)).split(/;\s*(?:\r?\n|$)/).map(item => item.trim()).filter(Boolean))
  }
  try {
    for (const statement of statements) await pool.query(statement)
    return { profile, seeded: true, statements: statements.length }
  } finally {
    await pool.end()
  }
}

if (process.env.RUN_DB_SEED === '1') {
  const profile = (process.env.RUNTIME_PROFILE || 'development') as RuntimeProfile
  seedDatabase(profile).then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error); process.exitCode = 1 })
}
