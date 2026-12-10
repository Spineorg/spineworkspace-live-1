import test from 'node:test'
import assert from 'node:assert/strict'
import { buildComposioProvisioningPlan, composioObservation } from '../dist/index.js'

test('Composio is an integration provider, not a compute runtime', () => {
  const observation = composioObservation()
  assert.equal(observation.state, 'not_observed')
  assert.equal(observation.tenantBinding, 'not_verified')
  assert.equal(observation.execution, 'not_permitted')
})

test('Composio provisioning preserves profile and tenant scope without granting execution', () => {
  for (const profile of ['development', 'customer_zero', 'external']) {
    const plan = buildComposioProvisioningPlan({ profile, tenantId: `tenant-${profile}`, workspaceId: `workspace-${profile}`, providerId: 'salesforce', subjectType: 'organization', subjectId: `tenant-${profile}` })
    assert.equal(plan.profile, profile)
    assert.equal(plan.runtimeRole, 'integration-and-oauth-provider')
    assert.equal(plan.state, 'declared')
    assert.equal(plan.installed, false)
    assert.equal(plan.bound, false)
    assert.equal(plan.authorized, false)
    assert.equal(plan.executable, false)
  }
})
