import test from 'node:test'
import assert from 'node:assert/strict'
import { connectorObjectFor, discoverConnectorObjectModels, getMappingStudioCatalog, providerBindings, validateProviderBindingFields } from '../dist/index.js'

test('Atlassian resources expose declared Jira, Bitbucket, Pipeline and Confluence metadata', () => {
  const jira = connectorObjectFor('jira', 'task')
  assert(jira.fields.some(field => field.id === 'key' && field.bindingTarget === 'source_record_id'))
  assert(jira.fields.some(field => field.id === 'status.name' && field.bindingTarget === 'lifecycle_stage'))
  const pipeline = connectorObjectFor('bitbucket-pipelines', 'build')
  assert(pipeline.fields.some(field => field.id === 'state.result.name' && field.bindingTarget === 'result'))
  const confluence = connectorObjectFor('confluence', 'page')
  assert(confluence.fields.some(field => field.id === 'version.number' && field.bindingTarget === 'version'))
  assert(!confluence.fields.some(field => field.id.includes('body')))
  for (const binding of providerBindings) assert.deepEqual(validateProviderBindingFields(binding.providerId, binding.resourceType), [])
})

test('Rovo and Coding Agent remain unbound until entitlement and capabilities are verified', () => {
  const objects = discoverConnectorObjectModels().filter(object => object.providerId === 'rovo')
  assert(objects.length > 0)
  assert(objects.every(object => object.state === 'metadata_required' && object.fields.length === 0 && object.capabilities.length === 0))
  assert(!providerBindings.some(binding => binding.providerId === 'rovo'))
})

test('category contracts retain multi-provider resource definitions', () => {
  const catalog = getMappingStudioCatalog()
  assert(catalog.categories.find(category => category.id === 'project-management').providers.includes('jira'))
  assert(catalog.categories.find(category => category.id === 'engineering').providers.includes('bitbucket'))
  assert(catalog.categories.find(category => category.id === 'ci-cd').providers.includes('bitbucket-pipelines'))
  assert(catalog.categories.find(category => category.id === 'knowledge').providers.includes('confluence'))
  assert(catalog.categories.find(category => category.id === 'ai-hosts').providers.includes('rovo'))
})
