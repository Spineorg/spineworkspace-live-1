import postgres from 'postgres'
import type { MembershipQuery } from './workspace-membership'

// Frozen onboarding plans in the fortress PostgreSQL database
// (`onboarding_plans`, migrations/replit/0006_onboarding_plans.sql). A plan is
// stored under the tenant and workspace of the verified One Auth token that
// froze it. The Platform keeps no tenant or workspace tables, so nothing here
// derives a scope from an organization or workspace name, and a stored plan
// never moves to another scope.

/** The frozen plan document. Its plan hash, tenant and workspace are also the row's columns. */
export type FrozenOnboardingPlan = { planHash: string; tenantId: string; workspaceId: string; state: string } & Record<string, unknown>

export type StoredOnboardingPlan = {
  plan: FrozenOnboardingPlan
  /** The row's provisioned flag. No writer sets it yet; provisioning is verified from a fresh readback. */
  provisioned: boolean
}

export type OnboardingPlanStore = {
  kind: 'postgres' | 'sql'
  getPlan(planHash: string): Promise<StoredOnboardingPlan | null>
  /**
   * Stores a frozen plan under its own tenant and workspace. Freezing the same
   * plan again in the same scope refreshes the document; a plan hash already
   * held by another scope fails with onboarding_plan_scope_conflict and that
   * row is left unchanged.
   */
  putPlan(plan: FrozenOnboardingPlan): Promise<void>
  close(): Promise<void>
}

type Row = Record<string, unknown>

const bounded = (value: unknown, maximum: number) => typeof value === 'string' && value.length > 0 && value.length <= maximum && value === value.trim()

function planRecord(row: Row): StoredOnboardingPlan {
  for (const key of ['plan_hash', 'tenant_id', 'workspace_id', 'state']) {
    if (typeof row[key] !== 'string') throw new Error('onboarding_plan_row_invalid')
  }
  // PostgreSQL returns a boolean and parsed jsonb; the SQLite fixture returns 0 or 1 and text.
  const provisioned = row.provisioned === true || row.provisioned === 1 ? true : row.provisioned === false || row.provisioned === 0 ? false : null
  if (provisioned === null) throw new Error('onboarding_plan_row_invalid')
  let plan: unknown
  try {
    plan = typeof row.plan === 'string' ? JSON.parse(row.plan) : row.plan
  } catch {
    throw new Error('onboarding_plan_row_invalid')
  }
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('onboarding_plan_row_invalid')
  const document = plan as Record<string, unknown>
  // The document must name its own row, so a scope is never read from one and stored under another.
  if (document.planHash !== row.plan_hash || document.tenantId !== row.tenant_id || document.workspaceId !== row.workspace_id || document.state !== row.state) {
    throw new Error('onboarding_plan_row_invalid')
  }
  return { plan: document as FrozenOnboardingPlan, provisioned }
}

/**
 * Store over any driver that runs PostgreSQL-placeholder SQL and returns rows.
 * The upsert names each parameter once and refreshes from EXCLUDED, so
 * PostgreSQL deduces one type per parameter. The document is bound as text and
 * cast to jsonb by the server: the postgres driver JSON-encodes any value bound
 * to a jsonb parameter, which would store an encoded string as a jsonb string.
 */
export function createSqlOnboardingPlanStore(query: MembershipQuery, close: () => Promise<void> = async () => {}): OnboardingPlanStore {
  return {
    kind: 'sql',
    async getPlan(planHash) {
      const rows = await query('SELECT plan_hash, tenant_id, workspace_id, state, plan, provisioned FROM onboarding_plans WHERE plan_hash = $1 LIMIT 1', [planHash])
      if (!rows[0]) return null
      const found = planRecord(rows[0])
      if (found.plan.planHash !== planHash) throw new Error('onboarding_plan_row_invalid')
      return found
    },
    async putPlan(plan) {
      // The column bounds, checked first so an out-of-bounds value fails with this code instead of a driver error.
      if (!bounded(plan.planHash, 96) || !bounded(plan.tenantId, 64) || !bounded(plan.workspaceId, 64) || !bounded(plan.state, 32)) throw new Error('onboarding_plan_invalid')
      const rows = await query(`INSERT INTO onboarding_plans (plan_hash, tenant_id, workspace_id, state, plan)
        VALUES ($1, $2, $3, $4, $5::text::jsonb)
        ON CONFLICT (plan_hash) DO UPDATE SET plan = EXCLUDED.plan, state = EXCLUDED.state, updated_at = CURRENT_TIMESTAMP
        WHERE onboarding_plans.tenant_id = EXCLUDED.tenant_id AND onboarding_plans.workspace_id = EXCLUDED.workspace_id
        RETURNING plan_hash`, [plan.planHash, plan.tenantId, plan.workspaceId, plan.state, JSON.stringify(plan)])
      if (rows.length !== 1 || rows[0]?.plan_hash !== plan.planHash) throw new Error('onboarding_plan_scope_conflict')
    },
    close,
  }
}

/** PostgreSQL (Neon) store. The client connects lazily on the first statement. */
export function createPostgresOnboardingPlanStore(url: string, env: NodeJS.ProcessEnv = process.env): OnboardingPlanStore {
  const client = postgres(url, { ssl: env.NODE_ENV === 'production' || env.REPLIT_DEPLOYMENT === '1' ? { rejectUnauthorized: true } : false })
  const store = createSqlOnboardingPlanStore(async (sql, params) => await client.unsafe(sql, params as never[]) as unknown as Row[], () => client.end())
  return { ...store, kind: 'postgres' }
}
