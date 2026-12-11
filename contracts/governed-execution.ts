import type { OrganizationMemoryProjection } from './organization-memory'

export type CapabilityTransport = 'mcp' | 'registered_connector' | 'managed_integration' | 'direct_adapter'
export type GovernedOperation = 'connector.binding.suspend' | 'connector.binding.activate' | 'account.health.update' | 'marketplace.connection.publish' | 'cloudflare.worker.subdomain.set' | 'cloudflare.pages.deployment.retry' | 'cloudflare.pages.deployment.rollback'

export type MarketplaceListing = {
  id: string
  providerId: string
  version: string
  manifest: Record<string, unknown>
  checksum: string
  state: 'published'
  evidence: 'development_sample' | 'observed'
  publishedAt: string
}

export type TenantInstallation = {
  id: string
  tenantId: string
  workspaceId: string
  listingId: string
  bindingId: string
  state: 'activation_required' | 'active'
  planHash: string | null
  activatedAt: string | null
}
export type ExecutionStage = 'proposal' | 'approved' | 'rejected' | 'executing' | 'verifying_readback' | 'reconciled' | 'readback_failed' | 'execution_failed'

export type TenantConnectorBinding = {
  id: string
  tenantId: string
  workspaceId: string
  providerId: string
  subjectType: 'user' | 'organization'
  subjectId: string
  transport: CapabilityTransport
  capabilityId: GovernedOperation
  lifecycleStage: string
  oauthCustody: string
  credentialRef: string
  readbackState: string
}

export type GovernedActionPlan = {
  planHash: string
  tenantId: string
  workspaceId: string
  bindingId: string
  capabilityId: GovernedOperation
  operation: GovernedOperation
  payload: Record<string, unknown>
  expectedState: Record<string, unknown>
  state: ExecutionStage
  correlationId: string
  createdBy: string
  approvedBy: string | null
  auditReason: string | null
  createdAt: string
  updatedAt: string
}

export type GovernedExecutionReceipt = {
  id: string
  planHash: string
  provider: string
  idempotencyKey: string
  stage: ExecutionStage
  evidence: 'development_sample' | 'observed'
  providerReceipt: unknown
  independentReadback: unknown
  canonicalVersion: string | null
  createdAt: string
  updatedAt: string
}

export type SyncJournalEvent = {
  id: string
  originEventId: string
  tenantId: string
  workspaceId: string
  providerId: string
  connectionId: string
  direction: 'inbound' | 'outbound'
  state: string
  planHash: string | null
  createdAt: string
}

export type GovernedExecutionResult = {
  state: ExecutionStage
  planHash: string
  receipt: GovernedExecutionReceipt
  projection?: OrganizationMemoryProjection
  audit: {
    planHash: string
    correlationId: string
    approver: string
    readback: 'matched' | 'matched_sample' | 'mismatch' | 'not_observed'
  }
}
