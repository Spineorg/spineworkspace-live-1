import { createPool, type Pool } from 'mysql2/promise'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'

export * from './schema'
export * from './replit-schema'
export * from './organization-memory'
export * from './governed-execution'
export * from './marketplace-registry'
export * from './billing'
export * from './fabric'
export * from './knowledge'
export * from './knowledge-delivery'
export * from './workspace-membership'
export * from './workspace-provisioning'
export * from './onboarding-plans'

export function databaseConfig(profile: RuntimeProfile) {
  const environment = profile === 'development' ? 'DEV' : 'PROD'
  return {
    profile,
    environment: environment.toLowerCase(),
    url: process.env[`${environment}_DATABASE_URL`] || process.env.DATABASE_URL || null,
    migrations: ['0001_initial.sql', '0002_seed.sql', '0003_living_memory.sql', '0004_governed_execution.sql', '0005_marketplace_onboarding.sql', '0006_billing.sql', '0007_fabric.sql', '0008_governed_execution_receipts.sql', '0009_knowledge.sql'],
    destructiveOperations: false,
  }
}

export function getDatabasePool(profile: RuntimeProfile): Pool {
  const config = databaseConfig(profile)
  if (!config.url) throw new Error(`${profile.toUpperCase()}_DATABASE_URL is not configured`)
  return createPool({ uri: config.url, connectionLimit: 5, enableKeepAlive: true })
}

export async function migrationSql(filename: string) {
  const candidates = [process.env.SPINE_MONOREPO_ROOT, process.cwd(), resolve(process.cwd(), '../..'), '/app'].filter(Boolean) as string[]
  const root = candidates.find(candidate => existsSync(resolve(candidate, 'packages/database/migrations', filename)))
  if (!root) throw new Error(`Migration asset not found: ${filename}`)
  return readFile(resolve(root, 'packages/database/migrations', filename), 'utf8')
}
