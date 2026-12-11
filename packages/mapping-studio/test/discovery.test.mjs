import test from 'node:test'
import assert from 'node:assert/strict'
import { connectorObjectFor, discoverCanonicalObjectModels, discoverConnectorObjectModels, discoveryCoverage, getMappingStudioCatalog, providerBindings, validateProviderBindingFields } from '../dist/index.js'

test('Universal Base Schema directly supplies existing object and field IDs', () => {
  const objects = discoverCanonicalObjectModels()
  assert(objects.length > 50)
  assert(objects.every(object => object.fields.length > 0 && object.evidence === 'universal_base_schema'))
  const account = objects.find(object => object.name === 'Account')
  assert(account.fields.some(field => field.id === 'name'))
  assert(account.fields.some(field => field.id === 'source.externalRecordId'))
  assert(account.fields.every(field => field.required && field.type))
})

test('provider bindings supply field IDs and targets without duplicating connector models', () => {
  const account = connectorObjectFor('hubspot', 'account')
  assert.equal(account.state, 'declared_binding')
  assert(account.fields.some(field => field.id === 'hs_object_id' && field.bindingTarget === 'account_id'))
  assert(account.fields.some(field => field.id === 'hs_lastmodifieddate' && field.bindingTarget === 'updated_at'))
  const objects = discoverConnectorObjectModels()
  assert.equal(objects.filter(object => object.id === 'hubspot:account').length, 1)
  assert(objects.some(object => object.providerId === 'hubspot' && object.state === 'metadata_required' && object.fields.length === 0))
  for (const binding of providerBindings) assert.deepEqual(validateProviderBindingFields(binding.providerId, binding.resourceType), [])
})

test('discovery coverage reports declared metadata separately from provider readback', () => {
  const coverage = discoveryCoverage()
  assert(coverage.canonicalObjects > 50)
  assert(coverage.canonicalFields > coverage.canonicalObjects)
  assert(coverage.connectorFields >= 39)
  const catalog = getMappingStudioCatalog()
  assert.deepEqual(catalog.discoveryCoverage, coverage)
  assert(catalog.connectorObjects.every(object => object.providerSchemaReadback === 'not_observed'))
  assert.equal(connectorObjectFor('unknown', 'account'), null)
})
