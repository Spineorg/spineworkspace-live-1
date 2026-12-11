import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { discoverConnectorObjectModels, providerBindings } from '../packages/mapping-studio/dist/index.js'

const root = new URL('..', import.meta.url).pathname
const environment = JSON.parse(readFileSync(join(root, '.cursor/environment.json'), 'utf8'))
const dockerfile = readFileSync(join(root, '.cursor/Dockerfile'), 'utf8')
const compose = readFileSync(join(root, '.cursor/docker-compose.yml'), 'utf8')

test('Cursor environment follows the current schema and keeps snapshot control versioned', () => {
  assert.equal(environment.$schema, 'https://www.cursor.com/schemas/environment.schema.json')
  assert.equal(environment.user, 'node')
  assert.equal(environment.build.dockerfile, 'Dockerfile')
  assert.equal(environment.build.context, '..')
  assert.equal(environment.agentCanUpdateSnapshot, false)
  assert(environment.install.includes('pnpm@9.15.9 install --ignore-scripts'))
  assert(environment.start.includes('@spineworkspace/platform dev'))
  assert.deepEqual(environment.ports, [{ name: 'Platform Console', port: 3000 }])
})

test('Cursor image contains development preview defaults and no production credentials', () => {
  assert(dockerfile.includes('node:22-bookworm'))
  assert(dockerfile.includes('GOVERNED_EXECUTION_PREVIEW=1'))
  assert(dockerfile.includes('playwright@1.58.2 install --with-deps chromium'))
  assert(!dockerfile.includes('DATABASE_URL='))
  assert(!dockerfile.includes('GITHUB_TOKEN'))
  assert(!dockerfile.includes('RAZORPAY_KEY_SECRET'))
  assert(!dockerfile.includes('SPINE_CURSOR_'))
})

test('optional persistence services are isolated and require local development passwords', () => {
  const parsed = spawnSync('python3', ['-c', 'import yaml; yaml.safe_load(open(".cursor/docker-compose.yml", encoding="utf-8"))'], { cwd: root, encoding: 'utf8' })
  assert.equal(parsed.status, 0, parsed.stderr)
  assert.equal((compose.match(/profiles: \["persistent-preview"\]/g) || []).length, 3)
  assert(compose.includes('SPINE_CURSOR_POSTGRES_PASSWORD'))
  assert(compose.includes('SPINE_CURSOR_MYSQL_PASSWORD'))
  assert(compose.includes('SPINE_CURSOR_MINIO_PASSWORD'))
  assert(!compose.includes('DATABASE_URL='))
})

test('Cursor Origin and Cloud Agents remain unbound and unobserved', () => {
  const objects = discoverConnectorObjectModels().filter(object => ['cursor-origin', 'cursor-cloud-agents'].includes(object.providerId))
  assert(objects.length > 0)
  assert(objects.every(object => object.state === 'metadata_required' && object.providerSchemaReadback === 'not_observed'))
  assert(!providerBindings.some(binding => ['cursor-origin', 'cursor-cloud-agents'].includes(binding.providerId)))
})
