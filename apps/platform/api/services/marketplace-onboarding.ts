import { createHash } from 'node:crypto'
import { createMarketplaceRegistryStore } from '../../../../packages/database/src/marketplace-registry'
import { createGovernedExecutionStore } from '../../../../packages/database/src/governed-execution'
import { approveGovernedAction, prepareGovernedAction } from './governed-execution'
import type { MarketplaceListing } from '../../../../contracts/governed-execution'

function bindingIdFor(providerId: string, tenantId: string) {
  return providerId === 'salesforce' ? 'conn_salesforce_revenue' : `conn_${providerId}_${tenantId}`
}

export async function listPublishedListings() {
  return createMarketplaceRegistryStore().listListings()
}

export async function prepareMarketplacePublication(input: { tenantId: string; workspaceId: string; listing: MarketplaceListing; actor: string }, request?: Request) {
  const manifest = input.listing.manifest
  const calculatedChecksum = `sha256:${createHash('sha256').update(JSON.stringify(manifest)).digest('hex')}`
  if (input.listing.checksum !== calculatedChecksum) throw new Error('checksum_mismatch')
  return prepareGovernedAction({
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    bindingId: bindingIdFor(input.listing.providerId, input.tenantId),
    operation: 'marketplace.connection.publish',
    payload: { ...input.listing, manifest },
    expectedState: { state: 'published', checksum: calculatedChecksum },
    createdBy: input.actor,
    intent: `Publish ${input.listing.providerId}@${input.listing.version}`,
  }, request)
}

export async function approveMarketplacePublication(scope: { tenantId: string; workspaceId: string }, planHash: string, auditReason: string, actor: string, request?: Request) {
  return approveGovernedAction(scope, planHash, auditReason, actor, request)
}

export async function prepareMarketplaceActivation(input: { tenantId: string; workspaceId: string; listingId: string; actor: string }, request?: Request) {
  const registry = createMarketplaceRegistryStore()
  const listing = await registry.getListing(input.listingId)
  if (!listing) throw new Error('listing_not_published')
  const binding = await createGovernedExecutionStore().getBinding(input.tenantId, input.workspaceId, bindingIdFor(listing.providerId, input.tenantId))
  if (!binding) throw new Error('binding_not_found')
  const installation = await registry.getInstallation(input.tenantId, input.workspaceId, input.listingId)
  if (installation?.state === 'active') return { state: 'active', installation }
  return prepareGovernedAction({
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    bindingId: binding.id,
    operation: 'connector.binding.activate',
    payload: { listingId: listing.id, intent: `Activate ${listing.providerId} for workspace ${input.workspaceId}` },
    expectedState: { state: 'enabled' },
    createdBy: input.actor,
    intent: `Activate ${listing.providerId} for workspace ${input.workspaceId}`,
  }, request)
}

export async function approveMarketplaceActivation(scope: { tenantId: string; workspaceId: string }, planHash: string, auditReason: string, actor: string, request?: Request) {
  return approveGovernedAction(scope, planHash, auditReason, actor, request)
}

export async function getWorkspaceAccess(tenantId: string, workspaceId: string, listingId: string) {
  const installation = await createMarketplaceRegistryStore().getInstallation(tenantId, workspaceId, listingId)
  return installation?.state === 'active'
    ? { state: 'active' as const, destination: 'workspace-handoff', installation }
    : { state: 'activation_required' as const, destination: 'mcp-marketplace', installation: installation ?? null }
}
