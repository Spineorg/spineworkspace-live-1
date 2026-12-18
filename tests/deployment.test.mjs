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

test('GCP is an explicitly gated target with no implicit apply', () => {
  assert.equal(config.targets.gcp.runtime, 'google-cloud-run')
  assert.equal(config.targets.gcp.apply, 'separate-explicit-approval')
  for (const profile of ['development', 'customer_zero', 'external']) {
    assert(config.profiles[profile].allowedTargets.includes('gcp'))
  }
  const hook = readFileSync(join(root, 'infra/hooks/gcp.sh'), 'utf8')
  assert(hook.includes('terraform -chdir=infra/gcp/terraform plan'))
  assert(hook.includes('export TF_VAR_project_id="$GOOGLE_CLOUD_PROJECT"'))
  assert(hook.includes('export TF_VAR_region="$GOOGLE_CLOUD_REGION"'))
  assert(hook.includes('export TF_VAR_bitbucket_workspace_uuid TF_VAR_bitbucket_repository_uuid TF_VAR_bitbucket_branch'))
  assert(hook.includes('GCP_DEPLOY_APPROVED'))
})

test('Composio is not registered as a compute runtime', () => {
  assert.equal(config.targets.composio.compute, false)
  assert.equal(config.targets.composio.runtime, 'integration-oauth')
})

test('each release includes the Service Management screen, API, package and endpoint contract', () => {
  const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'))
  for (const profile of ['development', 'customer_zero', 'external']) {
    const release = read('release/' + profile + '.json')
    const paths = release.packages.map(item => item.path)
    for (const path of ['apps/service-management', 'services/service-management-api', 'packages/service-management']) {
      assert(paths.includes(path), profile + ' is missing ' + path)
    }
    for (const key of ['serviceManagementEndpoints', 'serviceManagementWorker', 'serviceManagementMigration']) {
      assert.match(release.evidence[key], /^sha256:[a-f0-9]{64}$/)
    }
    assert.equal(release.publication.runtime.observed, false)
  }
})
