import { createPool, type Pool, type RowDataPacket } from 'mysql2/promise'
import type { OnboardingPlan } from '../../contracts/platform'

export type OnboardingStore = {
  get: (planHash: string) => Promise<OnboardingPlan | null>
  put: (plan: OnboardingPlan) => Promise<void>
  kind: 'memory' | 'mysql'
}

class MemoryOnboardingStore implements OnboardingStore {
  readonly kind = 'memory' as const
  private readonly plans: Map<string, OnboardingPlan>
  constructor(plans = new Map<string, OnboardingPlan>()) { this.plans = plans }
  async get(planHash: string) { return this.plans.get(planHash) ?? null }
  async put(plan: OnboardingPlan) { this.plans.set(plan.planHash, plan) }
}

class MysqlOnboardingStore implements OnboardingStore {
  readonly kind = 'mysql' as const
  private readonly pool: Pool
  constructor(pool: Pool) { this.pool = pool }
  async get(planHash: string) {
    const [rows] = await this.pool.query<RowDataPacket[]>('SELECT plan, provisioned FROM onboarding_plans WHERE plan_hash = ? LIMIT 1', [planHash])
    if (!rows[0]) return null
    return { ...rows[0].plan, provisioned: Boolean(rows[0].provisioned) } as OnboardingPlan
  }
  async put(plan: OnboardingPlan) {
    await this.pool.query(
      `INSERT INTO onboarding_plans (plan_hash, tenant_id, workspace_id, requested_profile, runtime_profile_verified, state, plan, provisioned)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE plan = VALUES(plan), runtime_profile_verified = VALUES(runtime_profile_verified), state = VALUES(state), provisioned = VALUES(provisioned)`,
      [plan.planHash, plan.organization, plan.workspace, plan.requestedProfile, plan.runtimeProfileVerified, plan.state, JSON.stringify(plan), plan.provisioned],
    )
  }
}

export function createOnboardingStore(): OnboardingStore {
  if (process.env.ONBOARDING_PERSISTENCE === 'mysql' && process.env.DATABASE_URL) {
    return new MysqlOnboardingStore(createPool({ uri: process.env.DATABASE_URL, connectionLimit: 5, enableKeepAlive: true }))
  }
  if (process.env.NODE_ENV === 'production' || process.env.REPLIT_DEPLOYMENT === '1') {
    throw new Error('onboarding_persistent_store_required')
  }
  return new MemoryOnboardingStore()
}
