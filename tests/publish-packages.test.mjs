import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { verifyPublishablePackages } from '../tools/verify-packages.mjs'

const root = new URL('..', import.meta.url).pathname

test('publishable package boundary excludes all apps and services and validates public npm packages', () => {
  const result = verifyPublishablePackages(root)
  assert.equal(result.ok, true, `Package publish verification failed:\n${result.errors.join('\n')}`)

  const names = result.publicPackages.map(pkg => pkg.name).sort()
  assert.deepEqual(names, [
    '@spineworkspace/connector-contracts',
    '@spineworkspace/contracts',
    '@spineworkspace/gateway-sdk',
    '@spineworkspace/projection-contracts',
    '@spineworkspace/sdk',
    'iw-spine-network',
  ])
})

test('publish-packages GitHub workflow honors public publishConfig, verifies packages, and fails closed without NPM_TOKEN', () => {
  const workflow = readFileSync(join(root, '.github/workflows/publish-packages.yml'), 'utf8')
  assert.doesNotMatch(workflow, /--access\s+restricted/, 'publish-packages.yml must not force --access restricted over public packages')
  assert.match(workflow, /default:\s*true/, 'dry_run input must default to true')
  assert.match(workflow, /--filter\s+iw-spine-network\s+build/, 'workflow must build iw-spine-network alongside @spineworkspace/*')
  assert.match(workflow, /node tools\/verify-packages\.mjs/, 'workflow must run tools/verify-packages.mjs before publishing')
  assert.match(workflow, /node --test tests\/publish-packages\.test\.mjs/, 'workflow must run publish-packages contract tests')
  assert.match(workflow, /NPM_TOKEN secret is required when dry_run=false/, 'workflow must fail closed when NPM_TOKEN is missing on live publish')
})
