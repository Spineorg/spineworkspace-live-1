import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'

function replitMigrationsRoot() {
  const candidates = [process.env.SPINE_MONOREPO_ROOT, process.cwd(), resolve(process.cwd(), '../..'), '/app'].filter(Boolean) as string[]
  const root = candidates.find(candidate => existsSync(resolve(candidate, 'packages/database/migrations/replit/meta/_journal.json')))
  if (!root) throw new Error('Replit migration journal not found. Run the Replit schema generation step first.')
  return resolve(root, 'packages/database/migrations/replit')
}

export async function migrateReplitDatabase() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is required for Replit migrations')
  const client = postgres(url, { ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false })
  try {
    await migrate(drizzle(client), { migrationsFolder: replitMigrationsRoot() })
    return { migrated: true, engine: 'postgresql', environment: process.env.REPLIT_DEPLOYMENT === '1' ? 'production' : 'development' }
  } finally {
    await client.end()
  }
}

if (process.env.RUN_DB_MIGRATE === '1') {
  migrateReplitDatabase().then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error); process.exitCode = 1 })
}
