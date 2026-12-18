import { randomUUID } from 'node:crypto'
import { createOrganizationMemoryStore } from '../../../../packages/database/src/organization-memory'
import { getWorkbenchProjection, resolveBusinessRole } from '../../../../contracts/role-domains'
import type { AddOrganizationConnectorInput, OrganizationMemoryEvent, OrganizationMemoryProjection } from '../../../../contracts/organization-memory'

function buildProjection(profile: Awaited<ReturnType<ReturnType<typeof createOrganizationMemoryStore>['getProfile']>>, events: OrganizationMemoryEvent[]): OrganizationMemoryProjection {
  const latest = events.at(-1)
  const latestByConnection = new Map<string, OrganizationMemoryEvent>()
  for (const event of events) {
    if (event.eventType !== 'organization.seeded') latestByConnection.set(event.connectionId, event)
  }
  const connectors = [...latestByConnection.values()].map(event => ({
    connectionId: event.connectionId,
    providerId: event.providerId,
    name: event.payload.name,
    scope: event.payload.scope,
    state: event.payload.state,
    evidence: event.evidence,
    readback: event.payload.readback,
    dispatched: event.payload.dispatched,
    revision: event.revision,
    addedAt: event.occurredAt,
    ...(event.approvedPlanHash ? { approvedPlanHash: event.approvedPlanHash } : {}),
    ...(event.eventHash ? { eventHash: event.eventHash } : {}),
    ...(event.originEventId ? { originEventId: event.originEventId } : {}),
  }))
  const proposed = connectors.filter(connector => connector.state === 'proposed')
  const readbackMatched = connectors.filter(connector => connector.readback === 'matched_sample' || connector.readback === 'matched')
  const crm = connectors.filter(connector => ['salesforce', 'hubspot'].includes(connector.providerId))
  const base = getWorkbenchProjection(profile.role)
  const recentEvents = [...events].reverse().slice(0, 8)

  const views = base.views.map(view => {
    if (view.title === 'Integration health') {
      return { ...view, metric: `${connectors.length} living connectors`, sample: connectors.map(connector => [connector.name, `${connector.scope} · ${connector.state}`, `r${connector.revision} · ${connector.readback}`] as [string, string, string]) }
    }
    if (view.title === 'Source coverage') {
      return { ...view, metric: `${events.length} memory events`, sample: recentEvents.map(event => [event.eventType, event.payload.name, `r${event.revision} · ${event.evidence}`] as [string, string, string]) }
    }
    if (view.title === 'Daily control') {
      return { ...view, metric: `${proposed.length} connector proposals`, sample: proposed.length ? proposed.map(connector => [connector.name, 'Approval required · not dispatched', `r${connector.revision} · ${connector.readback}`] as [string, string, string]) : [['No pending connector proposals', 'Current scope', 'Nothing awaiting approval'] as [string, string, string]] }
    }
    if (view.title === 'Account 360') {
      return { ...view, metric: `${crm.length} CRM sources`, sample: crm.map(connector => [connector.name, `${connector.scope} · ${connector.state}`, `r${connector.revision} · ${connector.evidence}`] as [string, string, string]) }
    }
    if (view.title === 'Engineering overview') {
      return { ...view, metric: `${readbackMatched.length}/${connectors.length} sample readbacks matched`, sample: connectors.map(connector => [connector.name, connector.state, `r${connector.revision} · ${connector.readback}`] as [string, string, string]) }
    }
    return view
  })

  if (base.domains.includes('business-intelligence') && !views.some(view => view.title === 'Source coverage')) {
    views.push({
      domainId: 'business-intelligence',
      domainLabel: 'Business Intelligence',
      title: 'Source coverage',
      description: 'Organization and connector evidence with revision history.',
      metric: `${events.length} memory events`,
      sample: recentEvents.map(event => [event.eventType, event.payload.name, `r${event.revision} · ${event.evidence}`] as [string, string, string]),
      nextModule: 'evidence',
    })
  }

  return {
    version: 'spine-living-memory.v1',
    living: true,
    // Stored labels may predate the 13 business roles; clients always receive the resolved label.
    profile: { ...profile, role: resolveBusinessRole(profile.role) },
    revision: latest?.revision ?? 0,
    updatedAt: latest?.occurredAt ?? new Date(0).toISOString(),
    evidence: 'development_sample',
    connectors,
    sourceSummary: {
      total: connectors.length,
      proposed: proposed.length,
      readbackMatched: readbackMatched.length,
      pendingReadback: connectors.filter(connector => connector.readback === 'not_observed').length,
    },
    workbench: { ...base, views, kpis: profile.objectives },
    recentEvents,
  }
}

/** The principal a member-facing projection is built for. */
export type MemoryViewer = { principalId: string }

/** User-scoped memory is visible only to its owner; an event without an owner is visible to nobody. */
export function visibleToViewer(viewer: MemoryViewer) {
  return (event: OrganizationMemoryEvent) => event.payload.scope !== 'User' || event.payload.ownerPrincipalId === viewer.principalId
}

/**
 * Member-facing routes pass the requesting principal so other members' User
 * memory is excluded. Without a viewer the projection is the unfiltered
 * workspace view used internally by server-side services.
 */
export async function getOrganizationMemoryProjection(tenantId: string, workspaceId: string, viewer?: MemoryViewer) {
  const store = createOrganizationMemoryStore()
  const [profile, events] = await Promise.all([store.getProfile(tenantId, workspaceId), store.listEvents(tenantId, workspaceId)])
  return buildProjection(profile, viewer ? events.filter(visibleToViewer(viewer)) : events)
}

export async function addOrganizationConnector(tenantId: string, workspaceId: string, input: AddOrganizationConnectorInput, viewer?: MemoryViewer) {
  const store = createOrganizationMemoryStore()
  await store.getProfile(tenantId, workspaceId)
  const name = input.name.trim()
  if (name.length < 3 || name.length > 120) throw new Error('connection_name_length_invalid')
  // Personal memory always records the principal that owns it.
  if (input.scope === 'User' && !viewer?.principalId) throw new Error('user_memory_owner_required')
  const connectionId = `conn_${input.providerId}_${randomUUID().slice(0, 8)}`
  const event = await store.appendEvent(tenantId, workspaceId, {
    eventType: 'connector.proposed',
    providerId: input.providerId,
    connectionId,
    evidence: 'development_sample',
    correlationId: `corr_${randomUUID()}`,
    planHash: 'sha256:pending-store-assignment',
    payload: { name, scope: input.scope, state: 'proposed', readback: 'not_observed', dispatched: false, ...(input.scope === 'User' && viewer ? { ownerPrincipalId: viewer.principalId } : {}) },
  })
  const [profile, events] = await Promise.all([store.getProfile(tenantId, workspaceId), store.listEvents(tenantId, workspaceId)])
  return {
    event,
    projection: buildProjection(profile, viewer ? events.filter(visibleToViewer(viewer)) : events),
    approval: { required: true, state: 'pending', planHash: event.planHash },
    execution: { state: 'not_permitted', dispatched: false },
    readback: 'not_observed',
  }
}
