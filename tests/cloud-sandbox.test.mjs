import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname

test('cloud sandbox is hosted but isolated, dry-run and unreconciled', () => {
  const plan = JSON.parse(readFileSync(join(root, 'release/cloud-sandbox.json'), 'utf8'))
  assert.equal(plan.state, 'dry_run')
  assert.equal(plan.target, 'digitalocean-dev')
  assert.equal(plan.publicPreview, false)
  assert.equal(plan.runtime.public, false)
  assert.equal(plan.runtime.production, false)
  assert.equal(plan.deploymentComplete, false)
  assert.equal(plan.reconciled, false)
  assert.equal(plan.deployment.dryRunByDefault, true)
  assert.equal(plan.deployment.publishRequiresExplicitApproval, true)
})

test('cloud sandbox manifests contain no production credentials', () => {
  const env = readFileSync(join(root, 'infra/docker/.env.cloud-sandbox.example'), 'utf8')
  const digitalOcean = readFileSync(join(root, 'infra/digitalocean/sandbox.yaml'), 'utf8')
  for (const secret of ['ghp_', 'sk_live_', 'cfut_', 'eyJ']) {
    assert(!env.includes(secret))
    assert(!digitalOcean.includes(secret))
  }
})
