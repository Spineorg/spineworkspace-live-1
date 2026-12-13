import { randomUUID } from 'node:crypto'
import type { EffectiveActor } from '../../../../packages/types/src/tenant-authority'
import type { ApprovalTokenClaims } from '../../../../packages/capability/src/approval'
import type { GovernedActionPlan, TenantConnectorBinding } from '../../../../contracts/governed-execution'
import type { ExecutionAuthorityOptions } from '../services/execution-authority'

export type SyntheticScope = { tenantId: string; workspaceId: string }

/** Synthetic authority records for isolated tests; never a live membership source. */
export function syntheticEffectiveActor(input: SyntheticScope & {
  principalId: string
  credentialExpiresAt: number
  role?: string
}): EffectiveActor {
  const membershipId = `fixture-membership:${input.tenantId}:${input.principalId}`
  const role = input.role ?? 'owner'
  return {
    ok: true,
    principalId: input.principalId,
    tenantId: input.tenantId,
    membershipId,
    role,
    email: 'synthetic-reviewer@example.invalid',
    policyVersion: 'synthetic-current-authority-v1',
    credentialExpiresAt: input.credentialExpiresAt,
    credentialKind: 'session',
    memberships: [{ tenantId: input.tenantId, membershipId, role, status: 'active' }],
  }
}

/**
 * Test-only approval response bound to the exact frozen plan. This does not
 * prove interactive consent, signed approval, durable replay protection,
 * a real provider grant, or any live authorization.
 */
export function syntheticApprovalClaims(input: {
  principalId: string
  plan: GovernedActionPlan
  binding: TenantConnectorBinding
}): ApprovalTokenClaims {
  const { plan, binding } = input
  return {
    v: 1,
    jti: `synthetic-approval:${randomUUID()}`,
    governanceDecisionId: `synthetic-decision:${plan.planHash}`,
    executionPlanId: plan.planHash,
    planHash: plan.planHash,
    tenantId: plan.tenantId,
    workspaceId: plan.workspaceId,
    actorId: plan.createdBy,
    approvedBy: input.principalId,
    capabilityId: plan.capabilityId,
    toolCapabilityId: plan.operation,
    connectionId: binding.id,
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  }
}

/** Explicit fixtures only: even a valid signed JWT needs a listed membership. */
export function syntheticExecutionAuthority(
  scopes: readonly SyntheticScope[],
  options: { principalId: string; role?: string } = { principalId: 'fixture-reviewer' },
): ExecutionAuthorityOptions {
  return {
    membership: async ({ identity }) => {
      if (identity.principalId !== options.principalId || !scopes.some(scope =>
        scope.tenantId === identity.tenantId && scope.workspaceId === identity.workspaceId)) {
        return { ok: false, status: 403, code: 'synthetic_membership_not_granted' }
      }
      return { ok: true, workspaceId: identity.workspaceId, actor: syntheticEffectiveActor({
        principalId: identity.principalId,
        tenantId: identity.tenantId,
        workspaceId: identity.workspaceId,
        credentialExpiresAt: identity.credentialExpiresAt,
        role: options.role,
      }) }
    },
    approveFrozenPlan: async ({ authority, plan, binding }) => syntheticApprovalClaims({
      principalId: authority.identity.principalId, plan, binding,
    }),
  }
}
