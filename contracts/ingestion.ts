import type { OrganizationMemoryProjection } from './organization-memory'

export type WorkbenchSource = {
  id: string
  providerId: string
  owner: 'organization' | 'user'
  evidence: 'development_sample' | 'registered'
  operation: 'connector.binding.suspend' | null
}
export type TwinAssignment = {
  objective: string
  bindingId: string
  operation: 'connector.binding.suspend'
}

export type HostRecordInput = {
  bindingId: string
  accountId?: string
}

export type NormalizedHostRecord = {
  id: string
  type: 'Account' | 'Knowledge' | 'Commitment'
  name: string
  owner: string
  industry: string
  region: string
  contextRevision: number
  classification: 'Workspace confidential'
  provenance: {
    providerId: string
    connectionId: string
    sourceRecordId: string
    observedAt: string
    evidence: 'development_sample' | 'observed'
  }
  attributes: Record<string, unknown>
}

export type IngestionResult = {
  state: 'ingested' | 'deduplicated'
  normalized: NormalizedHostRecord
  projection: OrganizationMemoryProjection
  journal: {
    duplicatePrevented: boolean
    outboundWriteTriggered: false
  }
}

export type TwinContextResult = {
  state: 'oriented'
  context: {
    organization: string
    role: string
    revision: number
    activeObjectives: { id: string; label: string; target: string }[]
    sources: { providerId: string; state: string; readback: string }[]
    evidence: 'development_sample' | 'observed' | 'partial' | 'not_observed'
  }
  recommendation: {
    title: string
    detail: string
    nextAction: 'review_pending_proposals' | 'ingest_provider_changes' | 'verify_readback'
  }
}


export type KimiHostObservationInput = {
  provider: 'github' | 'notion' | 'google-drive' | 'slack' | 'mailchimp'
  providerObjectId: string
  title: string
  body: string
  sourceRevision: string
  planHash: `sha256:${string}`
  readback: 'matched' | 'not_observed'
  evidenceRefs: string[]
}

export type KimiHostObservationResult = {
  state: 'pending_governed_review' | 'deduplicated'
  host: 'kimi'
  canonicalWrite: 'not_permitted'
  projection: OrganizationMemoryProjection
  journal: { duplicatePrevented: boolean; outboundWriteTriggered: false }
}
