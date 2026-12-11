export type TransformType = 'identity' | 'trim' | 'lowercase' | 'to_decimal' | 'to_timestamp' | 'coalesce'
export type BusinessModel = 'product' | 'service' | 'hybrid'

export type TraitFamily = 'data_access' | 'business_context' | 'governance' | 'intelligence'
export type TraitDefinition = {
  id: string
  family: TraitFamily
  responsibility: string
  mandatory?: boolean
}

export type ResourceOperation = {
  name: 'list' | 'read' | 'create' | 'update' | 'search' | 'associate' | 'change_stage' | 'qualify' | 'convert' | 'complete' | 'submit' | 'renew' | 'calculate' | 'aggregate'
  optional?: boolean
  traits: string[]
}

export type ResourceTypeDefinition = {
  category: string
  name: string
  version: string
  canonicalEntity: string
  dataType: string
  traits: string[]
  operations: ResourceOperation[]
  relationships?: string[]
  supportedMetrics?: string[]
}

export type CategoryContract = {
  id: string
  label: string
  providers: string[]
  resourceTypes: ResourceTypeDefinition[]
}

export type ProviderFieldBinding = {
  canonicalProperty: string
  sourceField: string
  type: string
  sample?: unknown
  description?: string
}

export type ProviderBinding = {
  providerId: string
  category: string
  resourceType: string
  version: string
  fields: ProviderFieldBinding[]
}

export type MappingLayer = {
  level: 'L0' | 'L1' | 'L2' | 'L3' | 'L4'
  owner: string
  contract: string
}

export type FieldMapping = {
  sourceField: string
  targetField: string
  transform?: TransformType
  reviewRequired?: boolean
  reason?: string
}

export type MappingDefinition = {
  entityId: string
  mappings: FieldMapping[]
  category?: string
  resourceType?: string
  providerId?: string
  bindingVersion?: string
}

export type MappingStatus = 'accepted' | 'review_required' | 'rejected' | 'pending'
export type MappingResult = FieldMapping & { status: MappingStatus; value: unknown }

export type EntityField = {
  name: string
  type: string
  required?: boolean
  protected?: boolean
  classifications?: string[]
  description?: string
}

export type EntityDefinition = {
  id: string
  name: string
  description?: string
  fields: EntityField[]
  identityKeys: string[]
}

export type RelationshipDefinition = {
  id: string
  name: string
  from: string
  to: string
  type: '1:1' | '1:N' | 'N:N'
  identityKeys?: string[]
}

export type KpiDependency = { name: string; required: boolean }
export type KpiResourceDependency = {
  category: string
  resourceType: string
  requiredFields: string[]
}

export type KpiTemplate = {
  id: string
  domain: string
  label: string
  target?: number
  threshold?: number
  direction: 'above' | 'below'
  dependencies: KpiDependency[]
  resourceDependencies?: KpiResourceDependency[]
  formula: string
  formulaVersion?: string
  grain: string
  window?: string
  cohort?: string
  context?: string
  unit: 'percent' | 'currency' | 'number' | 'days'
  businessModels: BusinessModel[]
  owners?: string[]
  consumers?: string[]
  available: boolean
}

export type SourceField = { name: string; type: string; sample?: unknown; description?: string }
export type SourceMetadata = {
  source: string
  entity: string
  fields: SourceField[]
  category?: string
  resourceType?: string
  providerId?: string
  bindingVersion?: string
}

export type LoopPolicyDefinition = {
  direction: 'inbound' | 'outbound'
  kind: string
  policy: 'independent' | 'not_reversible' | 'requires_authority'
  details?: string
  controls?: string[]
}

export type DiscoveredObjectField = {
  id: string
  type: string
  required: boolean
  bindingTarget?: string
  sample?: unknown
  description?: string
}

export type CanonicalObjectModel = {
  id: string
  name: string
  family: string
  owner: string
  classification: string
  schemaVersion: string
  fields: DiscoveredObjectField[]
  relationships: string[]
  evidence: 'universal_base_schema'
}

export type ConnectorObjectModel = {
  id: string
  providerId: string
  category?: string
  resourceType: string
  version: string
  fields: DiscoveredObjectField[]
  capabilities: string[]
  state: 'declared_binding' | 'metadata_required'
  evidence: 'repository_declared_metadata'
  providerSchemaReadback: 'not_observed'
}

export type DiscoveryCoverage = {
  providers: number
  connectorObjects: number
  connectorFields: number
  canonicalObjects: number
  canonicalFields: number
}

export type MappingStudioCatalog = {
  version: string
  state: string
  evidence: string
  entities: EntityDefinition[]
  relationships: RelationshipDefinition[]
  kpis: KpiTemplate[]
  sourceMetadata: SourceMetadata[]
  loopPolicies: LoopPolicyDefinition[]
  objectModels: CanonicalObjectModel[]
  connectorObjects: ConnectorObjectModel[]
  discoveryCoverage: DiscoveryCoverage
  categories: CategoryContract[]
  traits: TraitDefinition[]
  providerBindings: ProviderBinding[]
  mappingLayers: MappingLayer[]
  mandatoryPolicies: string[]
  agentContract: {
    compatibility: 'shared_versioned_json'
    mcpTools: string[]
    readOnly: boolean
    canonicalWrite: 'not_performed'
    planHashRequired: true
  }
}

export type KpiEvaluationResult = {
  value: number | null
  state: 'computed' | 'incomplete' | 'unavailable'
  targetState?: 'on_track' | 'watch' | 'at_risk'
  missing?: string[]
  evidence?: string
  reason?: string
}

export type PreviewResult = {
  mappingResults: MappingResult[]
  canonicalOutput: Record<string, unknown>
  kpiResult: KpiEvaluationResult
  issues: string[]
  state: string
  evidence: string
}

export type MappingPlanInput = {
  tenantId: string
  workspaceId: string
  providerId?: string
  category?: string
  resourceType?: string
  overrides?: Record<string, unknown>
}

export type MappingExecutionPlan = MappingPlanInput & {
  kind: 'category_mapping_preview_plan'
  category: string
  resourceType: string
  providerId: string
  categoryVersion: string
  bindingVersion: string
  canonicalVersion: string
  mandatoryPolicies: string[]
  agentCompatibility: 'shared_versioned_json'
  state: 'preview_only'
  canonicalWrite: 'not_performed'
  planHash: string
}
