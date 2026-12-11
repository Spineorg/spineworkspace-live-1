import test from 'node:test'
import assert from 'node:assert/strict'
import { discoverConnectorObjectModels, getMappingStudioCatalog, providerBindings } from '../dist/index.js'

test('Cursor Origin and Cloud Agents have category contracts without assumed account bindings', () => {
  const catalog = getMappingStudioCatalog()
  assert(catalog.categories.find(category => category.id === 'engineering').providers.includes('cursor-origin'))
  assert(catalog.categories.find(category => category.id === 'ai-hosts').providers.includes('cursor-cloud-agents'))
  assert(!providerBindings.some(binding => ['cursor-origin', 'cursor-cloud-agents'].includes(binding.providerId)))
  const objects = discoverConnectorObjectModels().filter(object => ['cursor-origin', 'cursor-cloud-agents'].includes(object.providerId))
  assert(objects.length > 0)
  assert(objects.every(object => object.state === 'metadata_required' && object.providerSchemaReadback === 'not_observed'))
})

test('Cursor agent sessions and outcomes remain metadata-required', () => {
  const session = discoverConnectorObjectModels().find(object => object.id === 'cursor-cloud-agents:agent_session')
  assert(session)
  assert.equal(session.version, 'entitlement-unverified')
  assert.equal(session.fields.length, 0)
  assert.equal(session.capabilities.length, 0)
})
