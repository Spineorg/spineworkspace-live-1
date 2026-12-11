import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const config = JSON.parse(readFileSync(join(root, 'infra/deploy/profiles.json'), 'utf8'))
const hooks = JSON.parse(readFileSync(join(root, 'infra/hooks/hooks.json'), 'utf8')).hooks

test('all runtime profiles have complete deployment flows and valid targets', () => {
  for (const profile of ['development', 'customer_zero', 'external']) {
    const current = config.profiles[profile]
    assert(current)
    assert(current.allowedTargets.includes(current.defaultTarget))
    assert(current.readback)
    assert(current.environment)
    for (const stage of config.stages) assert(hooks[stage])
  }
})

test('every build hook exists and deployment remains unverified by default', () => {
  for (const stage of config.stages) assert(existsSync(join(root, hooks[stage])))
  for (const profile of ['development', 'customer_zero', 'external']) {
    const plan = JSON.parse(readFileSync(join(root, `release/deploy-${profile}.json`), 'utf8'))
    assert.equal(plan.deploymentComplete, false)
    assert.equal(plan.reconciled, false)
    assert.equal(plan.state, 'dry_run')
    assert.equal(plan.evidencePolicy.secretValuesNeverLogged, true)
  }
})

test('Composio is not registered as a compute runtime', () => {
  assert.equal(config.targets.composio.compute, false)
  assert.equal(config.targets.composio.runtime, 'integration-oauth')
})
