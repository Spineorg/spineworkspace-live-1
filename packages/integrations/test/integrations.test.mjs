import test from 'node:test'
import assert from 'node:assert/strict'
import { connectorRegistry, connectionObservation, nextLifecycleStage, createCustomerZeroFixtureAdapter, customerZeroFixtureAccount360, listCustomerZeroFixtureProviders } from '../dist/index.js'

test('registry exposes connector routes without granting runtime access', () => {
  assert(connectorRegistry.length >= 6)
  for (const provider of connectorRegistry) {
    const observation = connectionObservation(provider.id)
    assert.equal(observation.state, 'not_observed')
    assert.equal(observation.authorization, 'not_granted')
    assert.equal(observation.execution, 'not_permitted')
  }
})

test('installation, binding, health, authorization and execution remain separate gates', () => {
  assert.equal(nextLifecycleStage('available', {}).next, 'available')
  assert.equal(nextLifecycleStage('available', { installed: true }).next, 'installed')
  assert.equal(nextLifecycleStage('installed', { bound: true }).next, 'bound')
  assert.equal(nextLifecycleStage('enabled', { healthyObserved: true }).next, 'healthy')
  assert.equal(nextLifecycleStage('healthy', { authorized: true }).next, 'authorized')
  assert.equal(nextLifecycleStage('authorized', { readbackVerified: true }).next, 'executable')
  assert.equal(nextLifecycleStage('executable', {}).next, null)
})


test('Customer Zero fixture adapters read coherent provider records and compare readback', async () => {
  assert(listCustomerZeroFixtureProviders().includes('hubspot'))
  const adapter = createCustomerZeroFixtureAdapter('hubspot')
  const acme = await adapter.read({ accountId: 'acc-acme', entityTypes: ['account', 'opportunity'] })
  assert(acme.some(record => record.entityType === 'account' && record.canonicalId === 'acc-acme'))
  assert(acme.some(record => record.entityType === 'opportunity'))
  assert(acme.every(record => record.source.evidence === 'synthetic_fixture'))
  const readback = await adapter.readback(acme[0].source.externalRecordId)
  assert.equal(readback.state, 'matched_fixture')
  assert.equal(readback.matched, true)
  const missing = await adapter.readback('not-a-record')
  assert.equal(missing.matched, false)
  await assert.rejects(createCustomerZeroFixtureAdapter('posthog').read({ entityTypes: ['account'] }), /entity_not_declared:posthog:account/)
  await assert.rejects(adapter.read({ tenantId: 'tenant-other' }), /fixture_scope_mismatch:tenant-other/)
})

test('fixture adapters cannot dispatch provider mutations or activate alternates', async () => {
  const adapter = createCustomerZeroFixtureAdapter('linear')
  const proposal = await adapter.prepareMutation('issue.create', { title: 'Synthetic only' })
  assert.equal(proposal.state, 'approval_required')
  assert.equal(proposal.dispatched, false)
  assert.equal(proposal.readback, 'not_observed')
  assert.throws(() => createCustomerZeroFixtureAdapter('stripe'), /fixture_connector_not_active/)
  const providers = new Set(customerZeroFixtureAccount360().map(record => record.source.providerId))
  for (const provider of ['hubspot', 'linear', 'gmail', 'google-calendar', 'notion', 'razorpay', 'zendesk', 'github']) assert(providers.has(provider))
})
