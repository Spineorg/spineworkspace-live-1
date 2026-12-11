import type { RuntimeProfile } from '@spineworkspace/runtime-profiles'

export type ComposioProvisioningInput = {
  profile: RuntimeProfile
  tenantId: string
  workspaceId: string
  providerId: string
  subjectType: 'user' | 'organization'
  subjectId: string
}

export function buildComposioProvisioningPlan(input: ComposioProvisioningInput) {
  return {
    version: 'composio-provisioning.v1',
    runtimeRole: 'integration-and-oauth-provider',
    profile: input.profile,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    providerId: input.providerId,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    state: 'declared',
    installed: false,
    bound: false,
    authorized: false,
    executable: false,
    planHash: null,
    note: 'Create the connection through the Platform connection registry and Composio-managed OAuth. A provisioning declaration is not installation, authorization, or execution.',
  }
}

export function composioObservation() {
  return {
    state: 'not_observed',
    observedAt: null,
    authCallback: 'not_configured',
    tenantBinding: 'not_verified',
    execution: 'not_permitted',
  }
}
