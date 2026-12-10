import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'))

test('three independent applications and seven microservices exist', () => {
  for (const app of ['marketing', 'platform', 'workbench']) assert(existsSync(join(root, `apps/${app}/package.json`)))
  for (const service of ['gateway', 'one-auth', 'marketplace', 'mcp-pool', 'spine-fabric', 'execution', 'mcp-connector']) assert(existsSync(join(root, `services/${service}/src/index.ts`)))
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
  for (const service of ['gateway', 'one-auth', 'marketplace', 'mcp-pool', 'spine-fabric', 'execution', 'mcp-connector']) {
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


test('MCP connector deployment requires authenticated HTTPS production wiring', () => {
  const digitalOcean = readFileSync(join(root, 'infra/digitalocean/app.yaml'), 'utf8')
  assert(digitalOcean.includes('name: mcp-connector'))
  assert(digitalOcean.includes('value: https://gateway.spineworkspace.com'))
  assert(!digitalOcean.includes('value: http://gateway:4101'))
  const compose = readFileSync(join(root, 'infra/docker/docker-compose.prod.yml'), 'utf8')
  assert(compose.includes('SPINE_GATEWAY_URL: ${SPINE_GATEWAY_URL:?required}'))
  const aws = readFileSync(join(root, 'infra/aws/main.tf'), 'utf8')
  for (const setting of ['MCP_REQUIRE_OAUTH', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE', 'SPINE_GATEWAY_URL']) assert(aws.includes(setting))
  const metadata = read('services/mcp-connector/service.json')
  assert.equal(metadata.publicToolCount, 29)
  assert.equal(metadata.internalToolsExposed, false)
})


test('all four Develop and Consume modules are registered with real screens', () => {
  const registry = readFileSync(join(root, 'apps/platform/src/flow/data.ts'), 'utf8')
  const pages = {
    'sdk-manager': 'SdkManagerPage.tsx',
    'schema-registry': 'SchemaRegistryPage.tsx',
    entity360: 'Entity360Page.tsx',
    documentation: 'DocumentationPage.tsx',
  }
  for (const [id, page] of Object.entries(pages)) {
    assert(registry.includes(`module('${id}'`), `${id} is missing from moduleRegistry`)
    assert(existsSync(join(root, `apps/platform/src/flow/${page}`)), `${page} is missing`)
  }
  const count = (registry.match(/module\('/g) || []).length
  assert.equal(count, 63)
  assert(registry.includes("if (flow === 'develop') return ['sdk-manager', 'schema-registry', 'entity360', 'documentation']"))
})


test('governed tool calling is wired across deployment targets', () => {
  const digitalOcean = readFileSync(join(root, 'infra/digitalocean/app.yaml'), 'utf8')
  const sandbox = readFileSync(join(root, 'infra/digitalocean/sandbox.yaml'), 'utf8')
  const compose = readFileSync(join(root, 'infra/docker/docker-compose.prod.yml'), 'utf8')
  const aws = readFileSync(join(root, 'infra/aws/main.tf'), 'utf8')
  const variables = readFileSync(join(root, 'infra/aws/variables.tf'), 'utf8')
  for (const setting of ['SPINE_GATEWAY_URL', 'GOVERNED_EXECUTION_PERSISTENCE', 'PLATFORM_EXECUTION_URL']) {
    assert(digitalOcean.includes(setting), `DigitalOcean is missing ${setting}`)
    assert(sandbox.includes(setting), `Sandbox is missing ${setting}`)
    assert(compose.includes(setting), `Docker Compose is missing ${setting}`)
    assert(aws.includes(setting), `AWS is missing ${setting}`)
  }
  assert(variables.includes('variable "platform_execution_url"'))
})
