import test from 'node:test'
import assert from 'node:assert/strict'
import { selectModelRoute, providerCatalog, generateModelResponse, evaluateModelRoute } from '../dist/index.js'

test('all runtime profiles expose declared routes but no unconfigured inference', async () => {
  for (const profile of ['development', 'customer_zero', 'external']) {
    const route = selectModelRoute(profile)
    assert.equal(route.state, 'not_configured')
    assert.equal(route.selectedModel, null)
    assert.equal(route.reason, 'no_runnable_admitted_provider')
    const response = await generateModelResponse({ profile, prompt: 'Test route', workId: 'WRK-TEST', contextRevision: 14 })
    assert.equal(response.state, 'unavailable')
    assert.equal(response.simulated, false)
  }
})

test('provider catalog distinguishes admitted providers from runnable providers', () => {
  const catalog = providerCatalog()
  assert(catalog.length >= 4)
  assert(catalog.every(provider => provider.admitted === true && provider.credentialConfigured === false && provider.observed === false))
})

test('read-only evaluation is explicitly simulated', () => {
  const result = evaluateModelRoute('development', 'Summarize renewal risk')
  assert.equal(result.state, 'simulated_evaluation')
  assert.equal(result.grounding, 0.984)
  assert.equal(result.latencyMs, null)
  assert.equal(result.costMicros, null)
  assert.equal(result.simulated, true)
})


test('primary Anthropic route uses the admitted model id and requires an endpoint', () => {
  const previousKey = process.env.ANTHROPIC_API_KEY
  const previousEndpoint = process.env.ANTHROPIC_BASE_URL
  process.env.ANTHROPIC_API_KEY = 'test-key'
  delete process.env.ANTHROPIC_BASE_URL
  assert.equal(selectModelRoute('development').state, 'not_configured')
  process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9999'
  const route = selectModelRoute('development')
  assert.equal(route.state, 'declared_route')
  assert.equal(route.selectedModel, 'claude-3.7-sonnet')
  if (previousKey === undefined) delete process.env.ANTHROPIC_API_KEY
  else process.env.ANTHROPIC_API_KEY = previousKey
  if (previousEndpoint === undefined) delete process.env.ANTHROPIC_BASE_URL
  else process.env.ANTHROPIC_BASE_URL = previousEndpoint
})
