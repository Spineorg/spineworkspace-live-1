import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveRuntimeProfile, runtimeManifest, validateRuntimePrincipal } from '../dist/index.js'

test('development, customer zero and external have independent runtime contracts', () => {
  assert.equal(resolveRuntimeProfile('development').environment, 'dev')
  assert.equal(resolveRuntimeProfile('customer_zero').environment, 'prod')
  assert.equal(resolveRuntimeProfile('external').environment, 'prod')
  assert.equal(resolveRuntimeProfile('development').requiredEvidenceLevel, 3)
  assert.equal(resolveRuntimeProfile('customer_zero').requiredEvidenceLevel, 4)
  assert.equal(resolveRuntimeProfile('external').requiredEvidenceLevel, 5)
  assert.deepEqual(resolveRuntimeProfile('external').requiredPredicates, ['tenant-isolation', 'readback-verified'])
})

test('profile selection never authenticates or authorizes a principal', () => {
  assert.equal(validateRuntimePrincipal('development', { authenticated: false, profileVerified: false }).reason, 'one_auth_required')
  assert.equal(validateRuntimePrincipal('external', { authenticated: true, profileVerified: false }).reason, 'profile_membership_unverified')
  assert.equal(validateRuntimePrincipal('customer_zero', { authenticated: true, profileVerified: true }).reason, 'runtime_scope_required')
})

test('production profiles reject preview principals and manifests remain unobserved', () => {
  for (const profile of ['customer_zero', 'external']) {
    const result = validateRuntimePrincipal(profile, { authenticated: true, profileVerified: true, tenantId: 'preview-tenant', workspaceId: 'preview', subjectType: 'organization', subjectId: 'preview-tenant' })
    assert.equal(result.allowed, false)
    assert.equal(result.reason, 'preview_principal_forbidden')
    assert.equal(runtimeManifest(profile).evidence.state, 'not_observed')
  }
})
