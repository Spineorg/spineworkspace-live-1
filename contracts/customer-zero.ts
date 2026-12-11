import type { OrganizationProfile, OrganizationObjective } from './organization-memory'
import type { WorkbenchProjection } from './role-domains'
import type { SpineFabricProjection } from './spine-fabric'

export type CustomerZeroEvidence = 'synthetic_fixture'
export type ProviderEvidence = 'not_observed'
export type AgenticOperationKind = 'workflow' | 'sync' | 'automation'
export type DomainAcceptanceState = 'verified_fixture' | 'not_observed'

export type CustomerZeroProfile = OrganizationProfile & {
  legalName: 'Spine InnovTech Private Limited'
  founder: 'Nirmal Prince — Founder & CEO'
  primaryAdministrator: 'Nirmal Prince'
  products: ['Spine Platform', 'Spine Workspace']
  environment: 'Development'
  dataCategory: CustomerZeroEvidence
  identity: 'Clerk / One Auth'
  tenantMcpPool: 'organization_owned_declaration'
  subscription: 'internal_customer_zero_entitlement'
  productionProviderReadback: ProviderEvidence
}

export type BaseSchemaEntity = {
  id: string
  name: string
  family: string
  owner: string
  classification: 'Internal' | 'Workspace confidential' | 'Restricted'
  requiredFields: string[]
  relationships: string[]
}

export type BaseSchemaFamily = {
  id: string
  name: string
  entities: BaseSchemaEntity[]
}

export type CustomerZeroConnector = {
  id: string
  name: string
  category: string
  domains: string[]
  entities: string[]
  capabilities: string[]
  state: 'fixture_registered' | 'alternate_not_active'
  authorization: 'not_requested'
  readback: ProviderEvidence
  providerContact: false
  recordCount: number
}

export type CanonicalProvenance = {
  providerId: string
  connectionId: string
  externalRecordId: string
  evidence: CustomerZeroEvidence
  observedAt: string
}

export type CanonicalRecord = {
  id: string
  tenantId: string
  workspaceId: string
  schemaVersion: '1.0.0'
  entityType: string
  canonicalId: string
  accountId?: string
  source: CanonicalProvenance
  version: number
  syncState: 'fixture_normalized'
  classification: BaseSchemaEntity['classification']
  payload: Record<string, unknown>
}

export type CustomerZeroDatasetSummary = {
  valid: boolean
  issues: string[]
  counts: Record<string, number>
  totalRecords: number
  acme: {
    accountId: string
    name: string
    records: CanonicalRecord[]
  }
}

export type AgenticOperation = {
  id: string
  kind: AgenticOperationKind
  name: string
  domains: string[]
  connectors: string[]
  entities: string[]
  agentId: string
  autonomy: 'read' | 'propose'
  trigger: string
  steps: string[]
  externalMutation: 'none' | 'governed_only'
}

export type DomainSkill = {
  id: string
  domainId: string
  name: string
  capabilities: string[]
  version: '1.0.0'
}

export type DomainHandover = {
  domainId: string
  label: string
  connectors: string[]
  entities: string[]
  workflows: string[]
  syncs: string[]
  automations: string[]
  skillId: string
  views: number
  checks: {
    schema: DomainAcceptanceState
    data: DomainAcceptanceState
    ui: DomainAcceptanceState
    twin: DomainAcceptanceState
    workflow: DomainAcceptanceState
    sync: DomainAcceptanceState
    proof: 'not_observed'
  }
}

export type AgenticRunStep = {
  name: string
  state: 'completed_fixture' | 'approval_required' | 'not_dispatched'
  detail: string
}

export type AgenticRun = {
  id: string
  tenantId: string
  workspaceId: string
  kind: AgenticOperationKind | 'objective'
  operationId: string
  agentId: string
  planHash: string
  state: 'fixture_completed' | 'awaiting_human_approval'
  evidence: CustomerZeroEvidence
  providerDispatched: false
  externalWrites: 0
  readback: 'fixture_only' | ProviderEvidence
  steps: AgenticRunStep[]
  createdAt: string
}

export type CustomerZeroActivationProjection = {
  version: 'spine-customer-zero.v1'
  profile: CustomerZeroProfile
  baseSchema: {
    version: '1.0.0'
    checksum: string
    families: BaseSchemaFamily[]
    entityCount: number
    coverage: {
      entitiesWithFixtures: number
      schemaOnlyEntities: string[]
    }
  }
  connectors: CustomerZeroConnector[]
  dataset: CustomerZeroDatasetSummary
  fabric: SpineFabricProjection
  operations: {
    workflows: AgenticOperation[]
    syncs: AgenticOperation[]
    automations: AgenticOperation[]
  }
  skills: DomainSkill[]
  domains: DomainHandover[]
  workbench: WorkbenchProjection & { kpis: OrganizationObjective[] }
  runs: AgenticRun[]
  handover: {
    authorizedDomains: number
    totalDomains: number
    demoChecksComplete: number
    totalAcceptanceChecks: number
    demoReady: boolean
    productionReady: false
    providerEvidence: ProviderEvidence
    liveOAuth: ProviderEvidence
    externalExecution: ProviderEvidence
    billingCollection: ProviderEvidence
    note: string
  }
}
