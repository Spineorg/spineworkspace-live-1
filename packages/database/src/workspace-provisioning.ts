import { createHash } from 'node:crypto'
import postgres from 'postgres'
import type { MembershipQuery } from './workspace-membership'

// First-owner bootstrap for a tenant workspace in `workspace_memberships`.
// This is the only membership writer: it never updates, reactivates or removes
// a membership, and it inserts nothing once a workspace has any membership.

/** Policy snapshot recorded on memberships created by workspace provisioning. */
export const workspaceMembershipPolicyVersion = 'workspace-membership-policy.v1'

/**
 * Deterministic id of a workspace's bootstrap owner membership. Under
 * PostgreSQL READ COMMITTED two concurrent first sign-ins can both pass the
 * "no membership yet" check; both then insert this same primary key, the
 * second waits for the first and its insert is skipped, so exactly one
 * principal becomes the bootstrap owner.
 */
export function bootstrapOwnerMembershipId(tenantId: string, workspaceId: string) {
  return `mbr-${createHash('sha256').update(JSON.stringify(['workspace-owner-bootstrap.v1', tenantId, workspaceId])).digest('hex').slice(0, 48)}`
}

export type OwnerBootstrapInput = {
  tenantId: string
  workspaceId: string
  /** Verified identity subject of an interactive session. */
  principalId: string
  email: string
  /** Business role for Workbench projection only, or null. */
  businessRole: string | null
}

export type WorkspaceOwnerBootstrap = {
  /** Inserts an active owner membership only when the workspace has no membership rows at all. */
  bootstrapOwner(input: OwnerBootstrapInput): Promise<{ created: boolean; membershipId: string }>
  close(): Promise<void>
}

/**
 * One statement, so the existence check and the insert cannot be separated by
 * another writer's commit. Each parameter is used once: PostgreSQL deduces a
 * parameter's type from its context and rejects one deduced as both text (the
 * select list) and character varying (the comparison).
 */
export function createSqlWorkspaceOwnerBootstrap(query: MembershipQuery, close: () => Promise<void> = async () => {}): WorkspaceOwnerBootstrap {
  return {
    async bootstrapOwner(input) {
      const membershipId = bootstrapOwnerMembershipId(input.tenantId, input.workspaceId)
      const rows = await query(`INSERT INTO workspace_memberships (id, tenant_id, workspace_id, principal_id, email, role, business_role, status, policy_version)
        SELECT $1, $2, $3, $4, $5, 'owner', $6, 'active', $7
        WHERE NOT EXISTS (SELECT 1 FROM workspace_memberships WHERE tenant_id = $8 AND workspace_id = $9)
        ON CONFLICT DO NOTHING
        RETURNING id`, [membershipId, input.tenantId, input.workspaceId, input.principalId, input.email, input.businessRole, workspaceMembershipPolicyVersion, input.tenantId, input.workspaceId])
      return { created: rows.length === 1 && rows[0]?.id === membershipId, membershipId }
    },
    close,
  }
}

/** PostgreSQL (Neon) writer. The client connects lazily on the first statement. */
export function createPostgresWorkspaceOwnerBootstrap(url: string, env: NodeJS.ProcessEnv = process.env): WorkspaceOwnerBootstrap {
  const client = postgres(url, { ssl: env.NODE_ENV === 'production' || env.REPLIT_DEPLOYMENT === '1' ? { rejectUnauthorized: true } : false })
  return createSqlWorkspaceOwnerBootstrap(async (sql, params) => await client.unsafe(sql, params as never[]) as unknown as Record<string, unknown>[], () => client.end())
}
