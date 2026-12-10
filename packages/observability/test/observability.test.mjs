import test from 'node:test'
import assert from 'node:assert/strict'
import { health, observation, executionTrace } from '../dist/index.js'

test('declared or unavailable telemetry is never healthy', () => {
  assert.equal(health(observation('gateway', 'declared', 'corr_1')).state, 'not_observed')
  assert.equal(health(observation('gateway', 'unavailable', 'corr_2')).state, 'not_observed')
})

test('execution trace preserves approval and readback boundaries', () => {
  const trace = executionTrace('plan-123', 'corr_123', 'executing')
  assert.equal(trace.stage, 'executing')
  assert.equal(trace.steps.at(-1).state, 'not_observed')
  assert.equal(trace.steps[0].state, 'complete')
})
