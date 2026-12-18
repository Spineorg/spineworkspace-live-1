import type { WorkbenchProjection } from './role-domains'

export type OrganizationBusinessModel = 'product' | 'service' | 'hybrid'
export type OrganizationObjective = { id: string; label: string; target: string }
export type OrganizationScope = 'Organization' | 'Workspace' | 'User'

export type OrganizationProfile = {
  tenantId: string
  workspaceId: string
  organization: string
  businessModel: OrganizationBusinessModel
  industry: string
  role: string
  objectives: OrganizationObjective[]
  applications: string[]
}

export type MemoryEvidence = 'development_sample' | 'observed' | 'not_observed'
export type MemoryEventType = 'organization.seeded' | 'connector.proposed' | 'connector.authorized' | 'connector.readback'

export type OrganizationMemoryEvent = {
  id: string
  revision: number
  eventType: MemoryEventType
  providerId: string
  connectionId: string
  evidence: MemoryEvidence
  correlationId: string
  /** Historical event identifier/digest; never infer approval from this field. */
  planHash: string
  /** Explicit governed plan provenance; absent on unapproved or legacy events. */
  approvedPlanHash?: string
  /** Store-generated digest binding the event, scope and explicit provenance. */
  eventHash?: string
  /** Server-owned append-once origin, when the event was written with one. */
  originEventId?: string
  occurredAt: string
  payload: {
    name: string
    scope: OrganizationScope
    state: string
    readback: string
    dispatched: boolean
    body?: string
    sourceRevision?: string
    evidenceRefs?: string[]
    host?: string
    /** Owning principal of a User-scoped event. Required for personal visibility;
     * never present on Organization or Workspace events. */
    ownerPrincipalId?: string
  }
}

export type OrganizationMemoryEventInput = Omit<OrganizationMemoryEvent, 'id' | 'revision' | 'occurredAt' | 'eventHash' | 'originEventId'> & {
  occurredAt?: string
}

export type OrganizationConnectorProjection = {
  connectionId: string
  providerId: string
  name: string
  scope: OrganizationScope
  state: string
  evidence: MemoryEvidence
  readback: string
  dispatched: boolean
  revision: number
  addedAt: string
  approvedPlanHash?: string
  eventHash?: string
  originEventId?: string
}

export type OrganizationMemoryProjection = {
  version: 'spine-living-memory.v1'
  living: true
  profile: OrganizationProfile
  revision: number
  updatedAt: string
  evidence: 'development_sample' | 'observed' | 'partial' | 'not_observed'
  connectors: OrganizationConnectorProjection[]
  sourceSummary: {
    total: number
    proposed: number
    readbackMatched: number
    pendingReadback: number
  }
  workbench: WorkbenchProjection & { kpis: OrganizationObjective[] }
  recentEvents: OrganizationMemoryEvent[]
}

export type AddOrganizationConnectorInput = {
  providerId: 'salesforce' | 'hubspot' | 'slack' | 'notion' | 'google-drive' | 'zendesk'
  name: string
  scope: OrganizationScope
}
