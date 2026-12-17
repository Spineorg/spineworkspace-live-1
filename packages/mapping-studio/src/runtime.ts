import { createHash } from 'node:crypto'
import { mappingStudioCatalog } from './catalog'
import { mandatoryPolicies, providerBindings } from './category-registry'
import type { FieldMapping, KpiEvaluationResult, MappingDefinition, MappingExecutionPlan, MappingPlanInput, MappingResult, PreviewResult, SourceMetadata, TransformType } from '../../../contracts/mapping-studio'

export function getMappingStudioCatalog() {
  return structuredClone(mappingStudioCatalog)
}

function bindingFor(providerId: string, resourceType: string) {
  const binding = providerBindings.find(item => item.providerId === providerId && item.resourceType === resourceType)
  if (!binding) throw new Error('provider_binding_not_found')
  return binding
}

export function sourceMetadataForBinding(providerId = 'salesforce', resourceType = 'account'): SourceMetadata {
  const binding = bindingFor(providerId, resourceType)
  return {
    source: providerId === 'salesforce' ? 'Salesforce' : providerId === 'hubspot' ? 'HubSpot' : providerId === 'zoho' ? 'Zoho CRM' : providerId,
    entity: resourceType === 'account' ? 'Account' : 'Opportunity',
    category: binding.category,
    resourceType,
    providerId,
    bindingVersion: binding.version,
    fields: binding.fields.map(field => ({ name: field.sourceField, type: field.type, sample: field.sample, description: field.description })),
  }
}

const transforms: Record<string, TransformType> = {
  account_id: 'identity',
  canonical_id: 'identity',
  name: 'trim',
  industry: 'lowercase',
  annual_revenue: 'to_decimal',
  monetary_value: 'to_decimal',
  health_score: 'coalesce',
  updated_at: 'to_timestamp',
  expected_close_date: 'to_timestamp',
}

export function suggestCategoryMappings(providerId = 'salesforce', resourceType = 'account'): MappingDefinition {
  const binding = bindingFor(providerId, resourceType)
  return {
    entityId: resourceType,
    category: binding.category,
    resourceType,
    providerId,
    bindingVersion: binding.version,
    mappings: binding.fields.map(field => {
      const reviewRequired = field.canonicalProperty === 'health_score'
      return {
        sourceField: field.sourceField,
        targetField: field.canonicalProperty,
        transform: transforms[field.canonicalProperty] ?? 'identity',
        reviewRequired,
        reason: reviewRequired
          ? `Review required: ${sourceMetadataForBinding(providerId, resourceType).source} ${field.sourceField} alone is insufficient to calculate account health.`
          : `Category contract match · ${binding.category}/${resourceType} · reusable across compatible providers`,
      }
    }),
  }
}

export function suggestMappings(entityId = 'account'): MappingDefinition {
  return suggestCategoryMappings('salesforce', entityId)
}

function convert(value: unknown, transform: TransformType = 'identity'): unknown {
  if (value === undefined || value === null) return null
  if (transform === 'identity') return value
  if (transform === 'trim') return String(value).trim()
  if (transform === 'lowercase') return String(value).trim().toLowerCase()
  if (transform === 'to_decimal') {
    const parsed = Number(String(value).replace(/,/g, ''))
    return Number.isFinite(parsed) ? parsed : null
  }
  if (transform === 'to_timestamp') {
    const parsed = new Date(String(value))
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
  }
  if (transform === 'coalesce') return String(value).trim() || null
  return null
}

function applyMapping(mapping: FieldMapping, sourceSamples: Map<string, unknown>): MappingResult {
  const value = sourceSamples.get(mapping.sourceField)
  if (mapping.reviewRequired) {
    return { ...mapping, status: 'review_required', value: null, reason: mapping.reason ?? 'Human review is required before this mapping can be used.' }
  }
  if (!sourceSamples.has(mapping.sourceField)) {
    return { ...mapping, status: 'rejected', value: null, reason: 'Source field is not present in the authorized provider binding preview.' }
  }
  const converted = convert(value, mapping.transform)
  if (converted === null && value !== null && value !== undefined) {
    return { ...mapping, status: 'rejected', value: null, reason: `Unable to apply ${mapping.transform ?? 'identity'} conversion.` }
  }
  return { ...mapping, status: 'accepted', value: converted }
}

export function evaluateKpi(kpiId: string, values: Record<string, number | null>): KpiEvaluationResult {
  const kpi = mappingStudioCatalog.kpis.find(item => item.id === kpiId)
  if (!kpi || !kpi.available) {
    return { value: null, state: 'unavailable', reason: 'KPI formula and canonical resource dependencies require mapping before evaluation.', evidence: 'formula_mapping_required' }
  }
  const missing = kpi.dependencies.filter(dependency => dependency.required && (values[dependency.name] === null || values[dependency.name] === undefined || !Number.isFinite(values[dependency.name]))).map(dependency => dependency.name)
  if (missing.length) {
    return { value: null, state: 'incomplete', missing, reason: `Missing canonical values: ${missing.join(', ')}`, evidence: 'incomplete_input_not_zeroed' }
  }
  if (kpi.id === 'win-rate') {
    const won = values.won!
    const lost = values.lost!
    const denominator = won + lost
    if (denominator === 0) return { value: null, state: 'unavailable', reason: 'Won + lost opportunities must be nonzero.', evidence: 'invalid_denominator' }
    const value = Number((won / denominator * 100).toFixed(2))
    const targetState = value >= (kpi.target ?? 30) ? 'on_track' : value >= (kpi.threshold ?? 25) ? 'watch' : 'at_risk'
    return { value, state: 'computed', targetState, evidence: 'category_crm_opportunity_synthetic_preview' }
  }
  if (kpi.id === 'nrr') {
    const opening = values.opening!
    const expansion = values.expansion!
    const contraction = values.contraction!
    const churn = values.churn!
    if (opening === 0) return { value: null, state: 'unavailable', reason: 'Opening recurring revenue must be nonzero.', evidence: 'invalid_denominator' }
    const value = Number(((opening + expansion - contraction - churn) / opening * 100).toFixed(1))
    const targetState = value >= (kpi.target ?? 110) ? 'on_track' : value >= (kpi.threshold ?? 105) ? 'watch' : 'at_risk'
    return { value, state: 'computed', targetState, evidence: 'category_billing_revenue_movement_synthetic_preview' }
  }
  return { value: null, state: 'unavailable', reason: 'KPI evaluator is not configured for this template.', evidence: 'formula_mapping_required' }
}

export function previewMapping(definitions: MappingDefinition[], kpiId: string | null = 'nrr', kpiValues: Record<string, number | null> = {}): PreviewResult {
  const providerIds = new Set(definitions.map(definition => definition.providerId ?? 'salesforce'))
  const mappingResults = definitions.flatMap(definition => {
    const metadata = sourceMetadataForBinding(definition.providerId ?? 'salesforce', definition.resourceType ?? definition.entityId)
    const samples = new Map(metadata.fields.map(field => [field.name, field.sample]))
    return definition.mappings.map(mapping => applyMapping(mapping, samples))
  })
  const issues = mappingResults.filter(result => result.status !== 'accepted').map(result => result.reason ?? `${result.sourceField} requires review`)
  if (providerIds.size > 1) issues.push('Multiple providers require canonical identity resolution and an authoritative-source policy before records can be merged or KPIs aggregated.')
  const canonicalOutput = providerIds.size > 1 ? {} : Object.fromEntries(mappingResults.filter(result => result.status === 'accepted').map(result => [result.targetField, result.value]))
  if (providerIds.size === 1 && canonicalOutput.health_score === undefined) issues.push('health_score is incomplete: additional canonical evidence and an approved scoring formula are required.')
  const kpiResult: KpiEvaluationResult = kpiId === null
    ? { value: null, state: 'unavailable', evidence: 'kpi_preview_not_requested' }
    : evaluateKpi(kpiId, kpiValues)
  return {
    mappingResults,
    canonicalOutput: { ...canonicalOutput, health_score: canonicalOutput.health_score ?? null },
    kpiResult,
    issues,
    state: issues.length ? 'review_required' : 'preview_computed',
    evidence: 'synthetic_preview_not_canonical',
  }
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => [key, stable(item)]))
  return value
}

export function compileMappingPlan(input: MappingPlanInput): MappingExecutionPlan {
  const category = input.category ?? 'crm'
  const resourceType = input.resourceType ?? 'account'
  const providerId = input.providerId ?? 'salesforce'
  const binding = bindingFor(providerId, resourceType)
  const categoryResource = mappingStudioCatalog.categories.find(item => item.id === category)?.resourceTypes.find(item => item.name === resourceType)
  if (!categoryResource) throw new Error('category_resource_not_found')
  const plan = {
    kind: 'category_mapping_preview_plan' as const,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    providerId,
    category,
    resourceType,
    categoryVersion: categoryResource.version,
    bindingVersion: binding.version,
    canonicalVersion: '1.0.0',
    mandatoryPolicies: [...mandatoryPolicies],
    overrides: input.overrides ?? {},
    agentCompatibility: 'shared_versioned_json' as const,
    state: 'preview_only' as const,
    canonicalWrite: 'not_performed' as const,
  }
  const planHash = `sha256:${createHash('sha256').update(JSON.stringify(stable(plan))).digest('hex')}`
  return { ...plan, planHash }
}
