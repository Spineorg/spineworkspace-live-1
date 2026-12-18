import { createPool, type Pool, type RowDataPacket } from 'mysql2/promise'
import type { OnboardingPlan } from '../../contracts/platform'
import { createPostgresOnboardingPlanStore, type OnboardingPlanStore } from '../../../../packages/database/src/onboarding-plans'
import { platformMembershipConfiguration } from './current-membership'

export type TenantWorkspaceScope = { tenantId: string; workspaceId: string }

export type OnboardingStore = {
  get: (planHash: string) => Promise<OnboardingPlan | null>
  put: (plan: OnboardingPlan) => Promise<void>
  resolveScope: (organization: string, workspace: string) => Promise<TenantWorkspaceScope>
  /**
   * Where a new plan's tenant and workspace come from. `token`: the verified
   * One Auth token, the only source with the Platform PostgreSQL database.
   * `names`: the organization and workspace names, kept for local development
   * and the legacy MySQL store.
   */
  scopeSource: 'token' | 'names'
  kind: 'memory' | 'mysql' | 'postgres'
}

class MemoryOnboardingStore implements OnboardingStore {
  readonly kind = 'memory' as const
  readonly scopeSource = 'names' as const
  private readonly plans: Map<string, OnboardingPlan>
  constructor(plans = new Map<string, OnboardingPlan>()) { this.plans = plans }
  async get(planHash: string) { return this.plans.get(planHash) ?? null }
  async put(plan: OnboardingPlan) { this.plans.set(plan.planHash, plan) }

  async resolveScope(organization: string, workspace: string): Promise<TenantWorkspaceScope> {
    const tenantKey = normalize(organization)
    const workspaceKey = normalize(workspace)
    if (tenantKey === 'tenant-development' && workspaceKey === 'workspace-development') return { tenantId: 'tenant-development', workspaceId: 'workspace-development' }
    if (tenantKey === 'tenant-customer-zero' && workspaceKey === 'workspace-customer-zero') return { tenantId: 'tenant-customer-zero', workspaceId: 'workspace-customer-zero' }
    if (['acme', 'example-technologies', 'example-technologies-private-limited'].includes(tenantKey) && ['revenue', 'workspace-development'].includes(workspaceKey)) {
      return { tenantId: 'tenant-development', workspaceId: 'workspace-development' }
    }
    if (tenantKey === 'spine-innovtech-private-limited' && workspaceKey === 'workspace-customer-zero') {
      return { tenantId: 'tenant-customer-zero', workspaceId: 'workspace-customer-zero' }
    }
    return {
      tenantId: `tenant-${slug(organization)}`,
      workspaceId: `workspace-${slug(workspace)}`,
    }
  }
}

class MysqlOnboardingStore implements OnboardingStore {
  readonly kind = 'mysql' as const
  readonly scopeSource = 'names' as const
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
      [plan.planHash, plan.tenantId, plan.workspaceId, plan.requestedProfile, plan.runtimeProfileVerified, plan.state, JSON.stringify(plan), plan.provisioned],
    )
  }

  async resolveScope(organization: string, workspace: string): Promise<TenantWorkspaceScope> {
    const [tenants] = await this.pool.query<RowDataPacket[]>(
      'SELECT id, slug, name FROM tenants WHERE slug = ? OR name = ? LIMIT 2',
      [slug(organization), organization.trim()],
    )
    if (tenants.length !== 1) throw new Error('scope_not_found')
    const tenantId = String(tenants[0].id)
    const [workspaces] = await this.pool.query<RowDataPacket[]>(
      'SELECT id, tenant_id, slug, name FROM workspaces WHERE tenant_id = ? AND (slug = ? OR name = ?) LIMIT 2',
      [tenantId, slug(workspace), workspace.trim()],
    )
    if (workspaces.length !== 1) throw new Error('scope_not_found')
    return { tenantId, workspaceId: String(workspaces[0].id) }
  }
}

/**
 * Frozen plans in the Platform PostgreSQL database (`onboarding_plans`), each
 * stored under the tenant and workspace of the verified One Auth token that
 * froze it. The Platform keeps no tenant or workspace tables, so this store
 * never resolves a scope from organization or workspace names.
 */
class PostgresOnboardingStore implements OnboardingStore {
  readonly kind = 'postgres' as const
  readonly scopeSource = 'token' as const
  private readonly plans: () => OnboardingPlanStore
  constructor(plans: () => OnboardingPlanStore) { this.plans = plans }

  async get(planHash: string) {
    const stored = await this.plans().getPlan(planHash)
    if (!stored) return null
    return { ...stored.plan, provisioned: stored.provisioned } as OnboardingPlan
  }

  async put(plan: OnboardingPlan) {
    await this.plans().putPlan(plan)
  }

  async resolveScope(): Promise<TenantWorkspaceScope> {
    throw new Error('onboarding_scope_not_issued')
  }
}

function normalize(value: string) {
  return value.trim().toLowerCase().replaceAll('_', '-').replaceAll(' ', '-')
}

function slug(value: string) {
  return normalize(value).replaceAll('--', '-')
}

type OnboardingStoreConnectors = {
  postgres?: (url: string, env: NodeJS.ProcessEnv) => OnboardingPlanStore
}

/**
 * The legacy MySQL store when ONBOARDING_PERSISTENCE=mysql. Otherwise the
 * Platform PostgreSQL database whenever it is configured, by the same check
 * that registers current membership at boot; its connection opens on first
 * use. Without either, production fails closed and development keeps plans in
 * memory.
 */
export function createOnboardingStore(env: NodeJS.ProcessEnv = process.env, connect: OnboardingStoreConnectors = {}): OnboardingStore {
  if (env.ONBOARDING_PERSISTENCE === 'mysql' && env.DATABASE_URL) {
    return new MysqlOnboardingStore(createPool({ uri: env.DATABASE_URL, connectionLimit: 5, enableKeepAlive: true }))
  }
  const platformDatabase = platformMembershipConfiguration(env)
  if (platformDatabase.configured) {
    const connectPlans = connect.postgres ?? createPostgresOnboardingPlanStore
    let plans: OnboardingPlanStore | undefined
    return new PostgresOnboardingStore(() => (plans ??= connectPlans(platformDatabase.url, env)))
  }
  if (env.NODE_ENV === 'production' || env.REPLIT_DEPLOYMENT === '1') {
    throw new Error('onboarding_persistent_store_required')
  }
  return new MemoryOnboardingStore()
}
