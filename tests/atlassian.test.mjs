import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { connectorObjectFor, discoverConnectorObjectModels, providerBindings, validateProviderBindingFields } from '../packages/mapping-studio/dist/index.js'

const root = new URL('..', import.meta.url).pathname
const pipeline = readFileSync(join(root, 'bitbucket-pipelines.yml'), 'utf8')

test('Bitbucket Pipelines verifies source and Docker evidence without publication', () => {
  const parsed = spawnSync('python3', ['-c', 'import yaml; yaml.safe_load(open("bitbucket-pipelines.yml", encoding="utf-8"))'], { cwd: root, encoding: 'utf8' })
  assert.equal(parsed.status, 0, parsed.stderr)
  assert(pipeline.includes('verified-private-mirror:'))
  assert(pipeline.includes('install --frozen-lockfile --ignore-scripts'))
  assert(pipeline.includes('audit --audit-level moderate'))
  assert(pipeline.includes('tests/docker-runtime-smoke.mjs'))
  assert(!pipeline.includes('deployment:'))
})

test('historical reverse GitHub merge and publication jobs are absent', () => {
  assert(!pipeline.includes('mirror-github:'))
  assert(!pipeline.includes('--allow-unrelated-histories'))
  assert(!pipeline.includes('GITHUB_TOKEN'))
  assert(!pipeline.includes('git push'))
  const staged = JSON.parse(readFileSync(join(root, 'tools/mirror/mapping.example.json'), 'utf8'))
  assert.equal(staged.enabled, false)
  assert.equal(staged.destination, null)
})

test('Atlassian object metadata remains declared and binding-validated', () => {
  assert(connectorObjectFor('jira', 'task').fields.some(field => field.id === 'key'))
  assert(connectorObjectFor('bitbucket-pipelines', 'build').fields.some(field => field.id === 'state.result.name'))
  assert(connectorObjectFor('confluence', 'page').fields.every(field => !field.id.includes('body')))
  for (const binding of providerBindings) assert.deepEqual(validateProviderBindingFields(binding.providerId, binding.resourceType), [])
})

test('Rovo objects remain unbound and provider readback remains unobserved', () => {
  const objects = discoverConnectorObjectModels().filter(object => object.providerId === 'rovo')
  assert(objects.length > 0)
  assert(objects.every(object => object.state === 'metadata_required' && object.providerSchemaReadback === 'not_observed' && object.fields.length === 0))
  assert(!providerBindings.some(binding => binding.providerId === 'rovo'))
})


test('Docker Build Cloud callback is allowlisted for the exact Atlassian site without claiming OAuth completion', () => {
  const registry = JSON.parse(readFileSync(join(root, 'infra/atlassian/integrations.json'), 'utf8'))
  const integration = registry.integrations.find(item => item.id === 'docker-build-cloud')
  assert.equal(registry.site, 'https://spineworkspace.atlassian.net')
  assert.equal(integration.callbackUrl, 'https://gateway.docker.com/callback')
  assert.equal(integration.allowlisted, true)
  assert.equal(integration.state, 'allowed_for_admin_configuration')
  assert.equal(integration.connection.state, 'not_connected')
  assert.equal(integration.connection.oauthCompleted, false)
  assert.equal(integration.connection.readback, 'not_observed')
})
