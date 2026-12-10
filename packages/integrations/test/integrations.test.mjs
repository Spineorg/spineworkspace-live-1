import test from 'node:test'
import assert from 'node:assert/strict'
import { connectorRegistry, connectionObservation, nextLifecycleStage } from '../dist/index.js'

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
