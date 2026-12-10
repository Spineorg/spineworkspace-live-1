import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'))

test('three independent applications and six microservices exist', () => {
  for (const app of ['marketing', 'platform', 'workbench']) assert(existsSync(join(root, `apps/${app}/package.json`)))
  for (const service of ['gateway', 'one-auth', 'marketplace', 'mcp-pool', 'spine-fabric', 'execution']) assert(existsSync(join(root, `services/${service}/src/index.ts`)))
  assert.equal(read('apps/marketing/package.json').name, '@spineworkspace/marketing')
  assert.equal(read('apps/platform/package.json').name, '@spineworkspace/platform')
  assert.equal(read('apps/workbench/package.json').name, '@spineworkspace/workbench')
})

test('role mappings preserve authorized domain projections', () => {
  const contract = readFileSync(join(root, 'contracts/role-domains.ts'), 'utf8')
  for (const role of ['Founder / Executive', 'CTO / Integration Architect', 'Platform Administrator', 'Customer Success Manager', 'Developer', 'Team Member']) assert(contract.includes(`'${role}'`))
  for (const domain of ['account-success', 'cs', 'support', 'sales', 'engineering', 'product', 'operations', 'business-intelligence', 'ops', 'knowledge-management', 'book-of-records']) assert(contract.includes(`'${domain}'`))
  assert(contract.includes("['account-success', 'cs', 'support', 'sales']"))
})

test('services report declaration rather than observed health', () => {
  for (const service of ['gateway', 'one-auth', 'marketplace', 'mcp-pool', 'spine-fabric', 'execution']) {
    const metadata = read(`services/${service}/service.json`)
    assert.equal(metadata.observation, 'not_observed')
    assert.equal(metadata.health, '/health')
    assert.equal(metadata.readiness, '/health/ready')
  }
})

test('compiled bindings remain revision-pinned and non-authorizing', () => {
  const index = read('apps/platform/contracts/marketplace-bindings/index.json')
  assert.equal(index.source.revision, 'f280b53e8f77b9182da70d585d5a7b2fe9825506')
  assert.deepEqual(index.profiles.map(item => item.profile), ['development', 'customer_zero', 'external'])
  assert(index.profiles.every(item => item.installableByCurrentEvidence === 0))
})
