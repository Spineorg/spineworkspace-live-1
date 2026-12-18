import type { EffectiveActor } from '../../../../packages/types/src/tenant-authority'
import type { ActorContext } from '../../../../packages/capability/src/contracts'
import { capabilityPermissionsForRole } from '../../../../packages/capability/src/role-permissions'
import { resolveOneAuthPrincipal, type VerifiedOneAuthIdentity } from './one-auth'

export type CurrentMembershipResult =
  /** `businessRole` is the member's business role for Workbench projection; it never grants a permission. */
  | { ok: true; actor: EffectiveActor; workspaceId: string; businessRole?: string | null }
  | { ok: false; status: 401 | 403 | 503; code: string; message?: string }
/** Existing One Access owner: re-read active membership, exact workspace and
 * credential kind every call. JWT profile/role claims are not current authority. */
export type CurrentMembershipResolver = (input: { request: Request; identity: VerifiedOneAuthIdentity }) => Promise<CurrentMembershipResult>
export type ResolvedCurrentAuthority = { ok: true; identity: VerifiedOneAuthIdentity; actor: EffectiveActor; context: ActorContext; businessRole: string | null }
export type CurrentAuthorityResult = ResolvedCurrentAuthority | { ok: false; status: 401 | 403 | 503; code: string }
const roles = new Set(['owner', 'admin', 'role:founder', 'role:bizops', 'manager', 'approver', 'member'])

export async function resolveCurrentAuthority(request: Request, membership?: CurrentMembershipResolver, permission?: string, requireHumanSession = false): Promise<CurrentAuthorityResult> {
  const auth = await resolveOneAuthPrincipal(request)
  if (!auth.principal || !auth.identity) return { ok: false, status: auth.reason === 'one_auth_not_configured' ? 503 : 401, code: auth.reason ?? 'one_auth_required' }
  if (!membership) return { ok: false, status: 503, code: 'current_membership_authority_unconfigured' }
  let resolved: CurrentMembershipResult
  try { resolved = await membership({ request, identity: auth.identity }) }
  catch { return { ok: false, status: 503, code: 'current_membership_authority_unavailable' } }
  if (!resolved || typeof resolved !== 'object') return { ok: false, status: 503, code: 'current_membership_authority_unavailable' }
  if (!resolved.ok) return { ok: false, status: resolved.status, code: resolved.code }
  const actor = resolved.actor
  const identity = auth.identity
  for (const [header, expected] of [['x-user-id', identity.principalId], ['x-tenant-id', identity.tenantId], ['x-workspace-id', identity.workspaceId]]) {
    const supplied = request.headers.get(header)
    if (supplied && supplied !== expected) return { ok: false, status: 403, code: 'current_membership_authority_mismatch' }
  }
  const role = typeof actor?.role === 'string' ? actor.role.toLowerCase().trim() : ''
  if (actor?.ok !== true || actor.principalId !== identity.principalId || actor.tenantId !== identity.tenantId || resolved.workspaceId !== identity.workspaceId ||
      !actor.membershipId || !actor.policyVersion || !Number.isFinite(actor.credentialExpiresAt) || actor.credentialExpiresAt <= Date.now() / 1000 || actor.credentialExpiresAt > identity.credentialExpiresAt ||
      !['session', 'gateway_assertion'].includes(actor.credentialKind) || !Array.isArray(actor.memberships) ||
      !actor.memberships.some(item => item && typeof item === 'object' && item.tenantId === actor.tenantId && item.membershipId === actor.membershipId && item.status === 'active' && typeof item.role === 'string' && item.role.toLowerCase().trim() === role)) {
    return { ok: false, status: 403, code: 'current_membership_authority_mismatch' }
  }
  if (requireHumanSession && actor.credentialKind !== 'session') return { ok: false, status: 403, code: 'interactive_human_required' }
  const permissions = roles.has(role) ? capabilityPermissionsForRole(role) : []
  if (permission && !permissions.includes(permission)) return { ok: false, status: 403, code: 'current_role_not_permitted' }
  const context: ActorContext = { actorId: actor.principalId, actorType: actor.credentialKind === 'session' ? 'human' : 'service', tenantId: actor.tenantId, workspaceId: resolved.workspaceId, roles: [role], permissions }
  const businessRole = typeof resolved.businessRole === 'string' && resolved.businessRole.trim() ? resolved.businessRole : null
  return { ok: true, identity, actor, context, businessRole }
}
