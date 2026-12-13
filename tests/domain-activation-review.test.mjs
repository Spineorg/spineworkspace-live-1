import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { artifact, root, loadCanonicalInputs, buildCrosswalk, reviewDefinition, serialize, summary } from '../tools/verify-domain-activation.mjs'

const inputs = await loadCanonicalInputs()
const crosswalk = buildCrosswalk(inputs)

test('review snapshot is deterministic and still derived from canonical owners', () => {
  assert.equal(serialize(buildCrosswalk(inputs)), serialize(crosswalk))
  assert.equal(readFileSync(join(root, artifact), 'utf8'), serialize(crosswalk))
  assert.deepEqual(crosswalk.counts, { packages: 21, domainApps: 13, domainOwnedPackages: 18, sharedPackages: 3,
    roleDomainViews: 18, platformRoles: 6, schemaDomainKeys: 13, projectionKeys: 27,
    enumeratedProjectionObjects: 18, legacyWorkbenchIds: 9, spreadsheetWorkbenchIds: 12, runtimeAgents: 12, publicMcpTools: 29 })
  assert.equal(crosswalk.existingPartitionChecks, 'packages/workbench-config/src/domain-apps.test.ts')
})

test('projection aliases and the existing narrower enumeration remain distinct', () => {
  const byKey = new Map(crosswalk.projections.registrations.map(item => [item.key, item]))
  assert.equal(byKey.get('cs').objectId, 'account-success')
  assert.deepEqual(byKey.get('cs').sharesObjectWithKeys, ['account-success'])
  assert.equal(byKey.get('engineering').objectId, 'productengineering')
  assert.deepEqual(crosswalk.projections.keysExcludedFromEnumeration, ['book-of-records', 'business-intelligence',
    'businessops', 'campaigns', 'cs', 'engineering', 'founderops', 'knowledge-management', 'product'])
  assert.equal(crosswalk.packages.find(item => item.id === 'cs').projections.packageReferenceResolverResult, null)
  assert(crosswalk.solutionEntries.find(item => item.publicSolutionSlug === 'account-success').approvedHostnameAliases.includes('cs'))
})

test('existing People and Support approval weakening is exposed, not waived as a passing activation gate', () => {
  assert.deepEqual(summary(crosswalk).approvalWeakening.map(item => [item.package, item.subject, item.workflowPolicy, item.capabilityPolicy]), [
    ['support', 'sla-escalation', 'allowed', 'approval_required'],
    ['people', 'people.onboarding', 'allowed', 'approval_required'],
  ])
  for (const id of ['people', 'support']) assert.equal(crosswalk.packages.find(item => item.id === id).activationPermitted, false)
})

test('approval checker rejects weakening of denied policies and unknown policies while accepting equal strength', () => {
  const definition = structuredClone(inputs.definitions.people)
  definition.workflows[0].governancePolicy = 'approval_required'
  assert(!reviewDefinition(definition).some(item => item.code === 'approval_weakening'))
  definition.capabilities[0].governancePolicy = 'denied'
  assert(reviewDefinition(definition).some(item => item.code === 'approval_weakening'))
  definition.capabilities[0].governancePolicy = 'not-a-policy'
  assert(reviewDefinition(definition).some(item => item.code === 'unknown_approval_policy'))
})

test('broken local entity, default view and capability references cannot silently become bindings', () => {
  const definition = structuredClone(inputs.definitions.people)
  definition.roles[0].defaultViews.push('missing-view')
  definition.views[0].entity = 'missing-entity'
  definition.views[0].requiredCapabilities = ['missing-view-capability']
  definition.workflows[0].capabilityRef = 'missing-workflow-capability'
  definition.workflows[0].executableBindingRef = 'unregistered-executable'
  const findings = reviewDefinition(definition)
  for (const code of ['unknown_default_view', 'unknown_local_view_entity', 'unknown_local_view_capability', 'unknown_workflow_capability', 'executable_binding_unverified']) {
    assert(findings.some(item => item.code === code), code)
  }
  assert.equal(findings.find(item => item.code === 'executable_binding_unverified').reference, 'unregistered-executable')
})

test('unresolved role exposure and cross-namespace IDs remain inactive and unknown', () => {
  for (const id of ['people', 'legal', 'platform-administration']) {
    const item = crosswalk.packages.find(item => item.id === id)
    assert.equal(item.roleExposure.status, 'unresolved_inactive')
    assert.equal(item.roleExposure.domainViewId, null)
    assert.equal(item.activationPermitted, false)
  }
  const admin = crosswalk.domainApps.find(item => item.id === 'platform-administration')
  assert.deepEqual(admin.entries, [])
  assert.deepEqual(admin.projectionKeys, [])
  assert.equal(admin.primaryEntry, null)
  assert(crosswalk.legacyWorkbenchIds.includes('customer_success'))
  assert.equal(crosswalk.packages.find(item => item.id === 'cs').otherWorkbenchIds.legacy, null)
  assert(crosswalk.packages.every(item => item.agents.mappingStatus === 'unresolved_between_declarative_and_runtime_registries'))
  assert(crosswalk.packages.flatMap(item => item.views).every(view => view.renderer.runtimeExportVerified === false))
  assert(crosswalk.packages.flatMap(item => item.workflows).every(workflow => workflow.activationPermitted === false))
})

test('review check succeeds with explicit blocked findings; activation request exits blocked', () => {
  const check = spawnSync(process.execPath, ['tools/verify-domain-activation.mjs', '--check'], { cwd: root, encoding: 'utf8' })
  assert.equal(check.status, 0, check.stderr)
  assert.equal(JSON.parse(check.stdout).activation, 'blocked')
  const gate = spawnSync(process.execPath, ['tools/verify-domain-activation.mjs', '--require-activation-ready'], { cwd: root, encoding: 'utf8' })
  assert.equal(gate.status, 2, gate.stderr)
  assert.equal(JSON.parse(gate.stdout).activation, 'blocked')
})
