import postgres from 'postgres'

// Current workspace membership in the fortress PostgreSQL database
// (`workspace_memberships`, migrations/replit/0005_workspace_memberships.sql).
// The store is read-only: it answers who currently holds which membership. It
// never derives tenant, workspace or role from a credential or a request.

export const workspaceMembershipRoles = ['owner', 'admin', 'manager', 'approver', 'member'] as const
export type WorkspaceMembershipRole = typeof workspaceMembershipRoles[number]
export const workspaceMembershipStatuses = ['active', 'invited', 'suspended', 'revoked'] as const
export type WorkspaceMembershipStatus = typeof workspaceMembershipStatuses[number]

export type WorkspaceMembershipRecord = {
  membershipId: string
  tenantId: string
  workspaceId: string
  /** Verified identity subject (the Clerk user id behind One Auth). */
  principalId: string
  email: string
  /** Lower-case permission role. */
  role: WorkspaceMembershipRole
  /** The person's business role; a Workbench projection key, never a permission. */
  businessRole: string | null
  status: WorkspaceMembershipStatus
  policyVersion: string
}

export type WorkspaceMembershipScope = { tenantId: string; workspaceId: string; principalId: string }

type Row = Record<string, unknown>
/** Runs one parameterised statement written with PostgreSQL `$n` placeholders. */
export type MembershipQuery = (sql: string, params: readonly unknown[]) => Promise<Row[]>

export type WorkspaceMembershipStore = {
  kind: 'postgres' | 'sql'
  /** The exact membership of one principal in one tenant workspace, whatever its status. */
  getMembership(scope: WorkspaceMembershipScope): Promise<WorkspaceMembershipRecord | null>
  /** One membership by its id, only when it belongs to the given tenant workspace. */
  getMembershipById(scope: { tenantId: string; workspaceId: string }, membershipId: string): Promise<WorkspaceMembershipRecord | null>
  /** Active memberships the principal holds across tenants and workspaces, bounded. */
  listActiveMemberships(principalId: string): Promise<WorkspaceMembershipRecord[]>
  close(): Promise<void>
}

/** Upper bound for the membership switcher list; the current membership is read separately. */
export const activeMembershipListLimit = 200
const columns = 'id, tenant_id, workspace_id, principal_id, email, role, business_role, status, policy_version'
const roles = new Set<string>(workspaceMembershipRoles)
const statuses = new Set<string>(workspaceMembershipStatuses)

function membershipRecord(row: Row): WorkspaceMembershipRecord {
  for (const key of ['id', 'tenant_id', 'workspace_id', 'principal_id', 'email', 'role', 'status', 'policy_version']) {
    if (typeof row[key] !== 'string') throw new Error('workspace_membership_row_invalid')
  }
  const businessRole = row.business_role ?? null
  if (businessRole !== null && typeof businessRole !== 'string') throw new Error('workspace_membership_row_invalid')
  const role = row.role as string
  const status = row.status as string
  // The table constrains both columns; an unknown value is corruption, not a role to map.
  if (!roles.has(role) || !statuses.has(status)) throw new Error('workspace_membership_row_invalid')
  return {
    membershipId: row.id as string,
    tenantId: row.tenant_id as string,
    workspaceId: row.workspace_id as string,
    principalId: row.principal_id as string,
    email: row.email as string,
    role: role as WorkspaceMembershipRole,
    businessRole: typeof businessRole === 'string' && businessRole.trim() ? businessRole : null,
    status: status as WorkspaceMembershipStatus,
    policyVersion: row.policy_version as string,
  }
}

/** Store over any driver that runs PostgreSQL-placeholder SQL and returns rows. */
export function createSqlWorkspaceMembershipStore(query: MembershipQuery, close: () => Promise<void> = async () => {}): WorkspaceMembershipStore {
  return {
    kind: 'sql',
    async getMembership(scope) {
      const rows = await query(`SELECT ${columns} FROM workspace_memberships WHERE tenant_id = $1 AND workspace_id = $2 AND principal_id = $3 LIMIT 2`, [scope.tenantId, scope.workspaceId, scope.principalId])
      if (rows.length > 1) throw new Error('workspace_membership_ambiguous')
      if (!rows[0]) return null
      const found = membershipRecord(rows[0])
      if (found.tenantId !== scope.tenantId || found.workspaceId !== scope.workspaceId || found.principalId !== scope.principalId) throw new Error('workspace_membership_scope_mismatch')
      return found
    },
    async getMembershipById(scope, membershipId) {
      const rows = await query(`SELECT ${columns} FROM workspace_memberships WHERE id = $1 AND tenant_id = $2 AND workspace_id = $3 LIMIT 2`, [membershipId, scope.tenantId, scope.workspaceId])
      if (rows.length > 1) throw new Error('workspace_membership_ambiguous')
      if (!rows[0]) return null
      const found = membershipRecord(rows[0])
      if (found.membershipId !== membershipId || found.tenantId !== scope.tenantId || found.workspaceId !== scope.workspaceId) throw new Error('workspace_membership_scope_mismatch')
      return found
    },
    async listActiveMemberships(principalId) {
      const rows = await query(`SELECT ${columns} FROM workspace_memberships WHERE principal_id = $1 AND status = 'active' ORDER BY tenant_id, workspace_id, id LIMIT ${activeMembershipListLimit}`, [principalId])
      return rows.map(membershipRecord).filter(row => row.principalId === principalId && row.status === 'active')
    },
    close,
  }
}

/** PostgreSQL (Neon) store. The client connects lazily on the first query. */
export function createPostgresWorkspaceMembershipStore(url: string, env: NodeJS.ProcessEnv = process.env): WorkspaceMembershipStore {
  const client = postgres(url, { ssl: env.NODE_ENV === 'production' || env.REPLIT_DEPLOYMENT === '1' ? { rejectUnauthorized: true } : false })
  const store = createSqlWorkspaceMembershipStore(async (sql, params) => await client.unsafe(sql, params as never[]) as unknown as Row[], () => client.end())
  return { ...store, kind: 'postgres' }
}
