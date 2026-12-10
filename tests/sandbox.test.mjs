import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname

test('sandbox environment is local-only, dry-run and unreconciled', () => {
  const plan = JSON.parse(readFileSync(join(root, 'release/sandbox.json'), 'utf8'))
  assert.equal(plan.state, 'dry_run')
  assert.equal(plan.deploymentComplete, false)
  assert.equal(plan.reconciled, false)
  assert.equal(plan.runtime.public, false)
  assert.equal(plan.runtime.deployment, 'local-only')
  assert.equal(plan.evidence.oneAuth, 'not_configured')
  assert.equal(plan.evidence.independentReadback, 'not_observed')
})

test('sandbox example contains no production credentials', () => {
  const source = readFileSync(join(root, 'infra/docker/.env.sandbox.example'), 'utf8')
  assert(!source.includes('ghp_'))
  assert(!source.includes('sk_live_'))
  assert(!source.includes('cfut_'))
  assert(!source.includes('eyJ'))
  assert(existsSync(join(root, 'infra/docker/.env.sandbox.example')))
})
