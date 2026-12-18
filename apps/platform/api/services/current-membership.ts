import type { MembershipSummary } from '../../../../packages/types/src/tenant-authority'
import { createPostgresWorkspaceMembershipStore, workspaceMembershipRoles, type WorkspaceMembershipRecord, type WorkspaceMembershipStore } from '../../../../packages/database/src/workspace-membership'
import { createPostgresWorkspaceOwnerBootstrap, type WorkspaceOwnerBootstrap } from '../../../../packages/database/src/workspace-provisioning'
import type { CurrentMembershipResolver, CurrentMembershipResult } from './current-authority'

const permissionRoles = new Set<string>(workspaceMembershipRoles)

/**
 * Current membership from the Platform database, re-read on every call.
 *
 * The verified One Auth identity selects the principal, tenant and workspace;
 * this resolver only answers whether that exact membership is active now and
 * with which permission role. It never reads tenant, workspace or role from
 * request headers or token claims, and it never caches a decision.
 */
export function createCurrentMembershipResolver(store: WorkspaceMembershipStore | (() => WorkspaceMembershipStore)): CurrentMembershipResolver {
  const open = typeof store === 'function' ? store : () => store
  return async ({ identity }): Promise<CurrentMembershipResult> => {
    let found: [WorkspaceMembershipRecord | null, WorkspaceMembershipRecord[]]
    try {
      const memberships = open()
      found = await Promise.all([
        memberships.getMembership({ tenantId: identity.tenantId, workspaceId: identity.workspaceId, principalId: identity.principalId }),
        memberships.listActiveMemberships(identity.principalId),
      ])
    } catch {
      return { ok: false, status: 503, code: 'current_membership_store_unavailable' }
    }
    const [current, active] = found
    if (!current) return { ok: false, status: 403, code: 'current_membership_not_found' }
    if (current.status !== 'active') return { ok: false, status: 403, code: 'current_membership_inactive' }
    if (!permissionRoles.has(current.role) || !current.policyVersion.trim()) return { ok: false, status: 403, code: 'current_membership_invalid' }
    const memberships: MembershipSummary[] = [current, ...active.filter(item => item.membershipId !== current.membershipId)]
      .filter(item => item.principalId === identity.principalId && item.status === 'active' && permissionRoles.has(item.role))
      .map(item => ({ tenantId: item.tenantId, membershipId: item.membershipId, role: item.role, status: item.status }))
    return {
      ok: true,
      workspaceId: current.workspaceId,
      businessRole: current.businessRole,
      actor: {
        ok: true,
        principalId: identity.principalId,
        tenantId: current.tenantId,
        membershipId: current.membershipId,
        role: current.role,
        email: current.email,
        policyVersion: current.policyVersion,
        credentialExpiresAt: identity.credentialExpiresAt,
        credentialKind: 'session',
        memberships,
      },
    }
  }
}

export type PlatformMembershipConfiguration =
  | { configured: true; url: string }
  | { configured: false; reason: 'platform_database_not_configured' | 'platform_database_url_invalid' | 'membership_store_requires_postgresql' }

/** The Platform database is the fortress PostgreSQL database; legacy MySQL has no membership table. */
export function platformMembershipConfiguration(env: NodeJS.ProcessEnv = process.env): PlatformMembershipConfiguration {
  const url = env.DATABASE_URL || env.DEV_DATABASE_URL || ''
  if (!url) return { configured: false, reason: 'platform_database_not_configured' }
  let protocol: string
  try { protocol = new URL(url).protocol } catch { return { configured: false, reason: 'platform_database_url_invalid' } }
  if (protocol !== 'postgres:' && protocol !== 'postgresql:') return { configured: false, reason: 'membership_store_requires_postgresql' }
  return { configured: true, url }
}

export type PlatformMembershipDatabase = {
  /** The read-only store current membership is resolved from. */
  memberships: () => WorkspaceMembershipStore
  /** The first-owner writer used only by onboarding provisioning. */
  owners: () => WorkspaceOwnerBootstrap
}
type PlatformMembershipConnectors = {
  memberships?: (url: string, env: NodeJS.ProcessEnv) => WorkspaceMembershipStore
  owners?: (url: string, env: NodeJS.ProcessEnv) => WorkspaceOwnerBootstrap
}

/**
 * The Platform PostgreSQL membership tables, or undefined when that database is
 * not configured. Each connection opens on first use, not at boot.
 */
export function openPlatformMembershipDatabase(env: NodeJS.ProcessEnv = process.env, connect: PlatformMembershipConnectors = {}): PlatformMembershipDatabase | undefined {
  const configuration = platformMembershipConfiguration(env)
  if (!configuration.configured) return undefined
  const connectMemberships = connect.memberships ?? createPostgresWorkspaceMembershipStore
  const connectOwners = connect.owners ?? createPostgresWorkspaceOwnerBootstrap
  let memberships: WorkspaceMembershipStore | undefined
  let owners: WorkspaceOwnerBootstrap | undefined
  return {
    memberships: () => (memberships ??= connectMemberships(configuration.url, env)),
    owners: () => (owners ??= connectOwners(configuration.url, env)),
  }
}

/**
 * Production current-membership adapter. Returns undefined when the Platform
 * database is not configured, so membership-gated routes stay fail closed (503).
 * The connection is opened on first use, not at boot.
 */
export function createPlatformMembershipResolver(env: NodeJS.ProcessEnv = process.env,
  connect: (url: string, env: NodeJS.ProcessEnv) => WorkspaceMembershipStore = createPostgresWorkspaceMembershipStore): CurrentMembershipResolver | undefined {
  const database = openPlatformMembershipDatabase(env, { memberships: connect })
  return database && createCurrentMembershipResolver(database.memberships)
}
