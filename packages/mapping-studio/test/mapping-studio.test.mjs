import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateKpi, getMappingStudioCatalog, previewMapping, suggestMappings } from '../dist/index.js'

test('catalog exposes protected canonical entities, relationships and all 13 KPI domains', () => {
  const catalog = getMappingStudioCatalog()
  assert.equal(catalog.entities.length, 12)
  assert.equal(catalog.kpis.length, 39)
  assert.equal(new Set(catalog.kpis.map(kpi => kpi.domain)).size, 13)
  assert(catalog.entities.every(entity => entity.fields.every(field => field.protected)))
  assert.equal(catalog.sourceMetadata[0].fields.length, 6)
  assert.equal(catalog.evidence, 'synthetic_preview_not_canonical')
})

test('deterministic mapper returns five accepted mappings and one review-required health suggestion', () => {
  const suggestion = suggestMappings()
  assert.equal(suggestion.mappings.length, 6)
  assert.equal(suggestion.mappings.filter(mapping => !mapping.reviewRequired).length, 5)
  const rating = suggestion.mappings.find(mapping => mapping.sourceField === 'Rating')
  assert.equal(rating.reviewRequired, true)
  assert.match(rating.reason, /insufficient/)
})

test('mapping preview applies typed transformations without inventing account health', () => {
  const preview = previewMapping([suggestMappings()])
  assert.equal(preview.mappingResults.filter(result => result.status === 'accepted').length, 5)
  assert.equal(preview.mappingResults.find(result => result.sourceField === 'Rating').status, 'review_required')
  assert.equal(preview.canonicalOutput.name, 'Acme Systems')
  assert.equal(preview.canonicalOutput.annual_revenue, 1250000.5)
  assert.equal(preview.canonicalOutput.health_score, null)
  assert(preview.issues.some(issue => issue.includes('health_score')))
})

test('NRR computes 107 percent and separately evaluates the goal threshold', () => {
  const result = evaluateKpi('nrr', { opening: 100000, expansion: 15000, contraction: 3000, churn: 5000 })
  assert.deepEqual(result, { value: 107, state: 'computed', targetState: 'watch', evidence: 'category_billing_revenue_movement_synthetic_preview' })
})

test('missing values and zero denominators never become artificial zeroes', () => {
  const incomplete = evaluateKpi('nrr', { opening: 100000, expansion: null, contraction: 3000, churn: 5000 })
  assert.equal(incomplete.state, 'incomplete')
  assert.equal(incomplete.value, null)
  assert.deepEqual(incomplete.missing, ['expansion'])
  const unavailable = evaluateKpi('nrr', { opening: 0, expansion: 0, contraction: 0, churn: 0 })
  assert.equal(unavailable.state, 'unavailable')
  assert.equal(unavailable.value, null)
})

test('unmapped KPI templates and aggregate outbound mappings stay unavailable and non-reversible', () => {
  const result = evaluateKpi('grr', { opening: 100000, contraction: 3000, churn: 5000 })
  assert.equal(result.state, 'unavailable')
  assert.equal(result.value, null)
  const catalog = getMappingStudioCatalog()
  assert(catalog.loopPolicies.some(policy => policy.direction === 'outbound' && policy.policy === 'not_reversible'))
  assert(catalog.loopPolicies.some(policy => policy.direction === 'outbound' && policy.controls.includes('Human approval')))
})


test('category registry is multi-category, resource-driven and compatible with agent reads', async () => {
  const { suggestCategoryMappings } = await import('../dist/index.js')
  const catalog = getMappingStudioCatalog()
  assert.equal(catalog.categories.length, 18)
  assert(catalog.categories.find(category => category.id === 'crm').providers.includes('hubspot'))
  assert(catalog.categories.filter(category => category.providers.includes('hubspot')).length >= 3)
  assert.equal(catalog.agentContract.compatibility, 'shared_versioned_json')
  assert(catalog.agentContract.mcpTools.includes('get_business_context'))
  assert(catalog.mandatoryPolicies.includes('tenantScoped'))
  assert(catalog.mandatoryPolicies.includes('approvalRequired'))
  const salesforce = suggestCategoryMappings('salesforce', 'account')
  const hubspot = suggestCategoryMappings('hubspot', 'account')
  assert.deepEqual(salesforce.mappings.map(mapping => mapping.targetField), hubspot.mappings.map(mapping => mapping.targetField))
  assert.notDeepEqual(salesforce.mappings.map(mapping => mapping.sourceField), hubspot.mappings.map(mapping => mapping.sourceField))
})

test('category KPI uses CRM Opportunity semantics and an explicit zero denominator state', () => {
  const result = evaluateKpi('win-rate', { won: 40, lost: 10 })
  assert.equal(result.value, 80)
  assert.equal(result.state, 'computed')
  const zero = evaluateKpi('win-rate', { won: 0, lost: 0 })
  assert.equal(zero.state, 'unavailable')
  assert.equal(zero.value, null)
})

test('effective mapping plans are deterministic, tenant-scoped and mandatory-policy preserving', async () => {
  const { compileMappingPlan } = await import('../dist/index.js')
  const input = { tenantId: 'tenant-a', workspaceId: 'workspace-a', providerId: 'hubspot', category: 'crm', resourceType: 'opportunity' }
  const first = compileMappingPlan(input)
  const second = compileMappingPlan(input)
  assert.equal(first.planHash, second.planHash)
  assert.match(first.planHash, /^sha256:[a-f0-9]{64}$/)
  assert(first.mandatoryPolicies.includes('approvalRequired'))
  assert(first.mandatoryPolicies.includes('readbackRequired'))
  assert.notEqual(first.planHash, compileMappingPlan({ ...input, tenantId: 'tenant-b' }).planHash)
  assert.equal(first.state, 'preview_only')
  assert.equal(first.canonicalWrite, 'not_performed')
})

test('multiple CRM providers cannot merge records or double count KPI inputs without identity policy', async () => {
  const { suggestCategoryMappings } = await import('../dist/index.js')
  const preview = previewMapping([
    suggestCategoryMappings('salesforce', 'account'),
    suggestCategoryMappings('hubspot', 'account'),
  ])
  assert.equal(preview.state, 'review_required')
  assert(preview.issues.some(issue => issue.includes('identity resolution')))
  assert.equal(preview.canonicalOutput.account_id, undefined)
})
