import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

const root = new URL('..', import.meta.url).pathname

test('Cloudflare declarations remain non-deployable until real D1 and KV IDs are supplied', () => {
  const declared = spawnSync(process.execPath, ['tools/cloudflare-validate.mjs'], { cwd: root, encoding: 'utf8' })
  assert.equal(declared.status, 0, declared.stderr)
  assert.equal(JSON.parse(declared.stdout).state, 'declared')
  assert(JSON.parse(declared.stdout).missing.length > 0)

  const deployment = spawnSync(process.execPath, ['tools/cloudflare-validate.mjs'], { cwd: root, encoding: 'utf8', env: { ...process.env, RUN_CLOUDFLARE_DEPLOY: '1' } })
  assert.notEqual(deployment.status, 0)
  const result = JSON.parse(deployment.stderr)
  assert.equal(result.state, 'configuration_required')
  assert(result.missing.some(item => item.placeholder === 'unconfigured_resource_id'))
})
