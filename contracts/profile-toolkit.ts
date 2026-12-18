import type { MemoryEvidence, OrganizationMemoryEvent, OrganizationScope } from './organization-memory'

export type ProfileToolkitKind = 'personal' | 'organization'

export type ProfileBook = {
  id: string
  kind: 'decision' | 'evidence' | 'commitment' | 'document'
  title: string
  body: string | null
  scope: OrganizationScope
  state: string
  revision: number
  planHash: string
  evidence: MemoryEvidence
  readback: string
  sourceRevision: string | null
  evidenceRefs: string[]
  host: string | null
  occurredAt: string
}

export type ProfileLifecycleHook = {
  id: string
  eventType: OrganizationMemoryEvent['eventType']
  trigger: 'profile.initialized' | 'approval.requested' | 'sync.activated' | 'reconciliation.observed'
  state: 'observed' | 'waiting_human' | 'ready_for_governed_plan'
  revision: number
  planHash: string
  execution: 'read_only' | 'approval_required' | 'governed_only'
}

export type ProfileSyncProjection = {
  id: string
  connectionId: string
  providerId: string
  direction: 'inbound'
  state: 'approval_required' | 'ready_for_governed_plan' | 'readback_required' | 'reconciled' | 'reconciled_sample'
  revision: number
  planHash: string
  evidence: MemoryEvidence
  readback: string
  outbound: 'not_dispatched'
}

export type ProfileToolkitProjection = {
  version: 'spine-profile-toolkit.v1'
  state: 'development_sample' | 'observed' | 'partial' | 'not_observed' | 'empty'
  scope: {
    kind: ProfileToolkitKind
    tenantId: string
    workspaceId: string
    subjectId: string
  }
  profile: {
    displayName: string
    role: string
    businessModel: string | null
    industry: string | null
  }
  revision: number
  books: ProfileBook[]
  hooks: ProfileLifecycleHook[]
  syncs: ProfileSyncProjection[]
  sourceSummary: {
    books: number
    pendingApprovals: number
    pendingReadback: number
    synchronized: number
  }
  boundaries: {
    canonicalWrite: 'not_permitted'
    privateSharedSeparation: true
    externalMutation: 'governed_only'
    projectionWindow: 'recent_revision_window'
  }
}

export type ProfileToolkitUnavailable = {
  version: 'spine-profile-toolkit.v1'
  /** `forbidden`: signed in without an active membership of the requested workspace. */
  state: 'authentication_required' | 'forbidden' | 'unavailable'
  reason: string
}

export type ProfileToolkitResult = ProfileToolkitProjection | ProfileToolkitUnavailable
