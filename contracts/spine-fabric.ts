export type FabricMemoryLayer = 'User' | 'Work' | 'Organization'
export type FabricEvidencePlane = 'A_structured' | 'B_context' | 'C_memory'

export type FabricEvidence = 'synthetic_fixture' | 'persisted_declaration' | 'source_observed' | 'provider_readback'

export type FabricRecord = {
  id: string
  tenantId: string
  workspaceId: string
  schemaVersion: string
  entityType: string
  canonicalId: string
  accountId?: string
  source: {
    providerId: string
    connectionId: string
    externalRecordId: string
    evidence: FabricEvidence
    observedAt: string | null
  }
  version: number
  syncState: string
  classification: string
  payload: Record<string, unknown>
}

export type FabricRelationship = {
  fromCanonicalId: string
  toCanonicalId: string
  type: string
  evidence: FabricEvidence
}

export type FabricRevision = {
  revision: number
  eventType: string
  evidence: FabricEvidence
  providerDispatched: boolean
}

export type FabricArtifactKind = 'document' | 'file' | 'image' | 'media' | 'json'

export type FabricArtifactManifest = {
  artifactId: string
  canonicalId: string
  kind: FabricArtifactKind
  storageClass: 'object_storage' | 'jsonb' | 'sql'
  uri: string
  mimeType: string
  byteLength: number
  checksum: string
  checksumBasis: 'synthetic_manifest' | 'provider_declared' | 'independent_readback'
  version: number
  evidence: FabricEvidence
  availability: 'manifest_only' | 'observed' | 'unavailable'
  readback: 'not_observed' | 'observed' | 'mismatch' | 'failed'
}

export type FabricStoragePlane = {
  plane: 'sql' | 'jsonb' | 'object_storage' | 'graph' | 'revision_log' | 'projection_index'
  role: string
  state: 'synthetic_fixture' | 'manifest_only' | 'persistent_read' | 'persistent_empty'
  binaryContentInSql: false
}

export type SpineFabricProjection = {
  version: 'spine-fabric-context-plane.v1'
  scope: { tenantId: string; workspaceId: string }
  state: 'synthetic_context' | 'persistent_context'
  canonicalTruthState: 'not_promoted' | 'persisted_scope'
  revision: number
  canonicalRecordCount: number
  identityLinkCount: number
  duplicateRecordCount: number
  relationshipCount: number
  relationshipTypeCoverage: Record<string, number>
  relationships: FabricRelationship[]
  artifacts: {
    total: number
    byKind: Record<FabricArtifactKind, number>
    manifests: FabricArtifactManifest[]
  }
  storagePlanes: FabricStoragePlane[]
  memoryLayers: {
    layer: FabricMemoryLayer
    recordCount: number
    state: 'synthetic_fixture' | 'persistent_read' | 'empty_private_boundary'
    sharing: 'private_by_default' | 'role_governed' | 'explicit_organization_projection'
  }[]
  evidencePlanes: {
    plane: FabricEvidencePlane
    recordCount: number
    state: 'synthetic_fixture' | 'persistent_read' | 'missing'
    canonicalPromotion: 'not_permitted' | 'governed_write_required'
  }[]
  trust: {
    state: 'not_measured'
    liveEvidenceWeight: 0
    reason: string
  }
  identityResolution: {
    state: 'fixture_resolved' | 'persisted_links_read'
    strategy: 'deterministic_canonical_id_and_source_identity_links'
    autoMerge: false
  }
  adaptiveSchema: {
    state: 'versioned_base_with_proposal_only_extensions'
    canonicalWrite: 'not_permitted'
  }
  drift: {
    state: 'not_observed'
    liveBaseline: false
    automationAction: 'no_live_automation_running'
  }
  revisions: FabricRevision[]
  storageAdapters: string[]
  boundaries: {
    crossWorkspaceMemory: 'denied'
    aiToCanonicalWrite: 'denied'
    privateToSharedPromotion: 'explicit_review_required'
    twinToExecution: 'human_approval_and_independent_readback_required'
    binaryAccess: 'tenant_scoped_authorized_read_required'
    secretsInArtifacts: 'denied'
  }
}
