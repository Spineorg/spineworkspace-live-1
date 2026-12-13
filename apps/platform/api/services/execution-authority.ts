import type { ApprovalTokenClaims } from '../../../../packages/capability/src/approval'
import type { GovernedActionPlan, TenantConnectorBinding } from '../../../../contracts/governed-execution'
import { isGovernedExecutionPreview } from '../lib/governed-preview'
import { resolveCurrentAuthority, type CurrentMembershipResolver, type ResolvedCurrentAuthority } from './current-authority'

export type ExecutionAuthorityOptions = {
  membership?: CurrentMembershipResolver
  /** Existing Governance owner verifies/records an interactive human decision,
   * canonical plan/policy/token integrity and replay. Request claims alone never grant. */
  approveFrozenPlan?: (input: { request: Request; authority: ResolvedCurrentAuthority; plan: GovernedActionPlan; binding: TenantConnectorBinding; auditReason: string }) => Promise<ApprovalTokenClaims>
}
export class ExecutionAuthorityError extends Error {
  readonly status: 401 | 403 | 409 | 503
  constructor(code: string, status: 401 | 403 | 409 | 503) { super(code); this.status = status }
}
export async function requireExecutionAuthority(request: Request | undefined, options: ExecutionAuthorityOptions | undefined,
  scope: { tenantId: string; workspaceId: string }, actorId: string, permission: string, human = false): Promise<ResolvedCurrentAuthority | null> {
  if (isGovernedExecutionPreview() && !options) return null
  if (!request) throw new ExecutionAuthorityError('execution_authority_unconfigured', 503)
  const result = await resolveCurrentAuthority(request, options?.membership, permission, human)
  if (!result.ok) throw new ExecutionAuthorityError(result.code, result.status)
  if (result.context.tenantId !== scope.tenantId || result.context.workspaceId !== scope.workspaceId || result.context.actorId !== actorId) throw new ExecutionAuthorityError('execution_actor_scope_mismatch', 403)
  return result
}
export function assertOrganizationExecutionBinding(binding: TenantConnectorBinding, scope: { tenantId: string; workspaceId: string }, synthetic = false) {
  if (synthetic) return
  if (binding.tenantId !== scope.tenantId || binding.workspaceId !== scope.workspaceId || binding.subjectType !== 'organization' || binding.subjectId !== scope.tenantId) throw new ExecutionAuthorityError('organization_owned_binding_required', 403)
}

export function assertApprovalClaims(claims: ApprovalTokenClaims, authority: ResolvedCurrentAuthority, plan: GovernedActionPlan, binding: TenantConnectorBinding) {
  const required = ['jti', 'governanceDecisionId', 'executionPlanId', 'planHash', 'tenantId', 'workspaceId', 'actorId', 'approvedBy', 'capabilityId', 'toolCapabilityId', 'connectionId', 'issuedAt', 'expiresAt'] as const
  if (!claims || claims.v !== 1 || required.some(key => typeof claims[key] !== 'string' || !claims[key].trim()) ||
      claims.planHash !== plan.planHash || claims.tenantId !== plan.tenantId || claims.workspaceId !== plan.workspaceId || claims.actorId !== plan.createdBy ||
      claims.approvedBy !== authority.identity.principalId || claims.connectionId !== binding.id || claims.capabilityId !== plan.capabilityId || claims.toolCapabilityId !== plan.operation) throw new ExecutionAuthorityError('frozen_plan_approval_mismatch', 403)
  const issued = Date.parse(claims.issuedAt)
  const expiry = Date.parse(claims.expiresAt)
  if (!Number.isFinite(issued) || !Number.isFinite(expiry) || issued > Date.now() || expiry <= Date.now() || expiry <= issued || expiry > authority.actor.credentialExpiresAt * 1000) throw new ExecutionAuthorityError('human_approval_expired', 403)
}
export async function requireFrozenApproval(request: Request | undefined, options: ExecutionAuthorityOptions | undefined,
  authority: ResolvedCurrentAuthority | null, plan: GovernedActionPlan, binding: TenantConnectorBinding, auditReason: string, reviewedPlanHash?: string) {
  if (!authority && isGovernedExecutionPreview() && !options) return null
  if (!authority || !request || !options?.approveFrozenPlan) throw new ExecutionAuthorityError('execution_approval_authority_unconfigured', 503)
  if (reviewedPlanHash !== plan.planHash) throw new ExecutionAuthorityError('reviewed_plan_hash_mismatch', 409)
  let claims: ApprovalTokenClaims
  try { claims = await options.approveFrozenPlan({ request, authority, plan: structuredClone(plan), binding: { ...binding }, auditReason }) }
  catch (error) { if (error instanceof ExecutionAuthorityError) throw error; throw new ExecutionAuthorityError('execution_approval_authority_unavailable', 503) }
  assertApprovalClaims(claims, authority, plan, binding)
  return claims
}
export function assertAuthorityUnchanged(previous: ResolvedCurrentAuthority, current: ResolvedCurrentAuthority) {
  if (previous.actor.policyVersion !== current.actor.policyVersion || previous.actor.membershipId !== current.actor.membershipId ||
      previous.context.roles.join() !== current.context.roles.join() || previous.context.actorId !== current.context.actorId) throw new ExecutionAuthorityError('execution_authority_changed', 403)
}
