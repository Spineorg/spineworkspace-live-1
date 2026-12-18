import type { OnboardingPlan } from '../../contracts/platform'
import type { OrganizationMemoryEvent, OrganizationProfile } from '../../../../contracts/organization-memory'
import { fallbackRole, resolveBusinessRole } from '../../../../contracts/role-domains'
import { createOrganizationMemoryStore, type OrganizationMemoryStore } from '../../../../packages/database/src/organization-memory'
import type { WorkspaceMembershipStore } from '../../../../packages/database/src/workspace-membership'
import { bootstrapOwnerMembershipId, type WorkspaceOwnerBootstrap } from '../../../../packages/database/src/workspace-provisioning'
import { handleOnboardingSchema, type OnboardingSchemaDeps } from '../../../../services/gateway/src/onboarding-schema'
import { createCurrentMembershipResolver } from './current-membership'
import type { VerifiedOneAuthIdentity } from './one-auth'

export type SchemaProvisioning =
  | { state: 'not_configured' }
  | { state: 'not_permitted' }
  | { state: 'bootstrapped'; schemaId: string; version: number; evidence: 'read_back' }
  | { state: 'unavailable'; reason: string; retryable: boolean }

export type OnboardingProvisioned = {
  state: 'provisioned'
  provisioned: true
  planHash: string
  /** False when an existing non-owner member repeats provisioning: the plan is not applied. */
  planApplied: boolean
  membership: { membershipId: string; role: string; businessRole: string | null; created: boolean; evidence: 'read_back' }
  profile: { evidence: 'read_back'; written: boolean } | { evidence: 'not_observed'; written: false }
  schema: SchemaProvisioning
}
export type OnboardingProvisioningRefusal = {
  state: 'forbidden' | 'conflict' | 'unavailable' | 'readback_failed' | 'invalid_scope'
  status: 400 | 403 | 409 | 503
  planHash: string
  provisioned: false
  reason: string
}
export type OnboardingProvisionResult = OnboardingProvisioned | OnboardingProvisioningRefusal
export type OnboardingProvisioningReadback = { state: 'verified' | 'not_provisioned' | 'unavailable' }

export type OnboardingProvisioner = {
  /** Callers verify the identity, runtime profile, plan scope and interactive session first. */
  provision(input: { request: Request; plan: OnboardingPlan; identity: VerifiedOneAuthIdentity; schema?: OnboardingSchemaDeps }): Promise<OnboardingProvisionResult>
  readback(plan: OnboardingPlan): Promise<OnboardingProvisioningReadback>
}
/** What the transport hands to the onboarding service: the adapter plus the configured schema dependency. */
export type OnboardingProvisioningContext = { provisioner: OnboardingProvisioner; schema?: OnboardingSchemaDeps }

const membershipRef = 'workspace-membership:'
const provisioningOrigin = (planHash: string) => `${planHash}:provisioned`
/** A tenant or workspace id the membership and onboarding plan tables can hold. */
export const scopeIdentifier = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 64 && value === value.trim()

/** The plan's role resolved to one of the 13 business roles: labels, ids and earlier role
 * names resolve to their label. A role the catalogue does not define is stored as no business
 * role, which projects the least-privileged Team Member view. */
function businessRoleFor(role: string) {
  const resolved = resolveBusinessRole(role)
  return resolved === fallbackRole ? null : resolved
}

/** The issuer's email claim, when present and well formed; never used for authorization. */
function verifiedEmail(identity: VerifiedOneAuthIdentity) {
  const email = identity.claims.email
  return typeof email === 'string' && email.length <= 320 && /^[^\s@]+@[^\s@]+$/.test(email) ? email : ''
}

function profileFromPlan(plan: OnboardingPlan): OrganizationProfile {
  return {
    tenantId: plan.tenantId, workspaceId: plan.workspaceId, organization: plan.organization, businessModel: plan.businessModel,
    industry: plan.industry, role: plan.role, objectives: plan.objectives, applications: plan.applications,
  }
}

const canonical = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`
}

async function bootstrapSchema(schema: OnboardingSchemaDeps | undefined, scope: { tenantId: string }, actorId: string): Promise<SchemaProvisioning> {
  if (!schema?.schemaAi || !schema.internalToken || !schema.resolveWorkspaceId) return { state: 'not_configured' }
  // The same handler and readback validation as POST /api/v1/onboarding/schema.
  const response = await handleOnboardingSchema(new Request('https://platform.internal/api/v1/onboarding/schema', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'bootstrap' }),
  }), { tenantId: scope.tenantId, actorId }, schema)
  const body: unknown = await response.json().catch(() => null)
  const fields = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const record = fields.record && typeof fields.record === 'object' ? fields.record as Record<string, unknown> : null
  if (response.ok && record && typeof record.schemaId === 'string' && typeof record.version === 'number') {
    return { state: 'bootstrapped', schemaId: record.schemaId, version: record.version, evidence: 'read_back' }
  }
  return { state: 'unavailable', reason: typeof fields.error === 'string' ? fields.error : 'schema_service_unavailable', retryable: fields.retryable === true }
}

/**
 * Provisions the first owner of a tenant workspace from a frozen onboarding
 * plan, then reads every write back. The owner membership is inserted only
 * when the workspace has no membership at all; later people must be invited.
 */
export function createOnboardingProvisioner(deps: {
  memberships: () => WorkspaceMembershipStore
  owners: () => WorkspaceOwnerBootstrap
  organizationMemory?: () => OrganizationMemoryStore
}): OnboardingProvisioner {
  const organizationMemory = deps.organizationMemory ?? createOrganizationMemoryStore
  const resolveMembership = createCurrentMembershipResolver(deps.memberships)

  return {
    async provision({ request, plan, identity, schema }) {
      const refuse = (state: OnboardingProvisioningRefusal['state'], status: OnboardingProvisioningRefusal['status'], reason: string): OnboardingProvisioningRefusal =>
        ({ state, status, planHash: plan.planHash, provisioned: false, reason })
      const scope = { tenantId: plan.tenantId, workspaceId: plan.workspaceId }
      if (!scopeIdentifier(scope.tenantId) || !scopeIdentifier(scope.workspaceId)) return refuse('invalid_scope', 400, 'onboarding_scope_invalid')
      const businessRole = businessRoleFor(plan.role)

      let created: boolean
      try {
        created = (await deps.owners().bootstrapOwner({ ...scope, principalId: identity.principalId, email: verifiedEmail(identity), businessRole })).created
      } catch {
        return refuse('unavailable', 503, 'onboarding_provisioning_store_unavailable')
      }

      // Read back through the same store and resolver that authorize every later request.
      const current = await resolveMembership({ request, identity })
      if (!current.ok) {
        if (current.status === 503) return refuse('unavailable', 503, current.code)
        if (current.code === 'current_membership_not_found') return created ? refuse('readback_failed', 503, 'membership_readback_missing') : refuse('forbidden', 403, 'workspace_already_provisioned')
        return refuse('forbidden', 403, current.code)
      }
      const membership = { membershipId: current.actor.membershipId, role: current.actor.role, businessRole: current.businessRole ?? null }
      if (created && (membership.membershipId !== bootstrapOwnerMembershipId(scope.tenantId, scope.workspaceId) || membership.role !== 'owner' || membership.businessRole !== businessRole)) {
        return refuse('readback_failed', 503, 'membership_readback_mismatch')
      }
      // Only an owner applies the plan to the organization profile, schema and memory.
      const applies = membership.role === 'owner'

      const memory = organizationMemory()
      const planned = profileFromPlan(plan)
      if (applies) {
        try {
          await memory.putProfile(planned)
        } catch (error) {
          const reason = error instanceof Error ? error.message : ''
          return reason === 'organization_profile_scope_conflict' ? refuse('conflict', 409, reason) : refuse('unavailable', 503, 'organization_profile_store_unavailable')
        }
      }
      let stored: OrganizationProfile | null = null
      try {
        stored = await memory.getProfile(scope.tenantId, scope.workspaceId)
      } catch (error) {
        if (!(error instanceof Error && error.message === 'organization_profile_not_found')) return refuse('unavailable', 503, 'organization_profile_store_unavailable')
      }
      // The stored row carries its own tenant and workspace, so this also proves the scope.
      if (applies && (!stored || canonical(stored) !== canonical(planned))) return refuse('readback_failed', 503, 'organization_profile_readback_mismatch')

      const schemaResult: SchemaProvisioning = applies ? await bootstrapSchema(schema, scope, identity.principalId) : { state: 'not_permitted' }

      if (applies) {
        try {
          // One traceable record per applied plan; repeating the same plan is a no-op.
          await memory.appendEventOnce(scope.tenantId, scope.workspaceId, provisioningOrigin(plan.planHash), {
            eventType: 'organization.seeded', providerId: 'spine', connectionId: 'organization-profile', evidence: 'observed',
            correlationId: `corr_onboarding_${plan.planHash.slice(7, 31)}`, planHash: plan.planHash,
            payload: { name: plan.organization, scope: 'Organization', state: 'provisioned', readback: 'matched', dispatched: false, sourceRevision: plan.planHash, evidenceRefs: [`${membershipRef}${membership.membershipId}`] },
          })
        } catch (error) {
          if (!(error instanceof Error && error.message === 'organization_memory_origin_conflict')) return refuse('unavailable', 503, 'organization_memory_unavailable')
        }
      }

      return {
        state: 'provisioned', provisioned: true, planHash: plan.planHash, planApplied: applies,
        membership: { ...membership, created, evidence: 'read_back' },
        profile: stored ? { evidence: 'read_back', written: applies } : { evidence: 'not_observed', written: false },
        schema: schemaResult,
      }
    },

    async readback(plan) {
      const scope = { tenantId: plan.tenantId, workspaceId: plan.workspaceId }
      try {
        const memory = organizationMemory()
        let events: OrganizationMemoryEvent[]
        try {
          events = await memory.listEvents(scope.tenantId, scope.workspaceId)
        } catch (error) {
          if (error instanceof Error && error.message === 'organization_profile_not_found') return { state: 'not_provisioned' }
          throw error
        }
        const record = events.find(event => event.originEventId === provisioningOrigin(plan.planHash))
        const membershipId = record?.payload.evidenceRefs?.find(ref => ref.startsWith(membershipRef))?.slice(membershipRef.length)
        if (!membershipId) return { state: 'not_provisioned' }
        const [membership, profile] = await Promise.all([
          deps.memberships().getMembershipById(scope, membershipId),
          memory.getProfile(scope.tenantId, scope.workspaceId).catch(() => null),
        ])
        return membership?.status === 'active' && membership.role === 'owner' && profile ? { state: 'verified' } : { state: 'not_provisioned' }
      } catch {
        return { state: 'unavailable' }
      }
    },
  }
}
