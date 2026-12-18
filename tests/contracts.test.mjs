import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tsImport } from 'tsx/esm/api'

const root = new URL('..', import.meta.url).pathname
const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'))

test('the OpenCode host uses the canonical OAuth MCP endpoint without legacy credentials', () => {
  const adapter = read('config/hosts/host-adapters.json').adapters.find(item => item.id === 'opencode')
  const connector = read(adapter.host_connector.registry)
  const client = read('config/capabilities/agent-clients.json').clients.find(item => item.id === 'opencode')
  const server = read(client.file).mcp.servers[connector.client.server]
  const canonical = read('config/capabilities/mcp-global.json').servers.find(item => item.id === 'iw-spine')
  assert.equal(client.file, connector.client.config)
  assert.equal(client.hostConnector, adapter.host_connector.registry)
  assert.deepEqual(server, { type: 'remote', url: canonical.endpoint })
  assert.equal(connector.publicMcpContract.endpoint, server.url)
  const plugin = read(connector.client.plugin)
  assert.equal(connector.client.server, plugin.mcpServerKey)
  assert.equal(server.url, plugin.endpoint)
  assert.equal(connector.authorization.identityProvider, 'clerk')
  assert.equal(adapter.auth, 'one-auth-oauth:clerk')
  assert.deepEqual(adapter.requiredSecretRefs, [])
  assert.equal(connector.continuity.canonicalWrite, 'not_permitted')
})

test('application surfaces and registered runtime services exist', () => {
  for (const app of ['marketing', 'platform', 'docs']) assert(existsSync(join(root, `apps/${app}/package.json`)))
  for (const service of ['gateway', 'one-auth', 'marketplace', 'mcp-pool', 'spine-fabric', 'execution', 'mcp-connector', 'payment-gateway']) assert(existsSync(join(root, `services/${service}/src/index.ts`)))
  assert(existsSync(join(root, 'services/spine-guide/app/fast_api_app.py')))
  assert.equal(read('apps/marketing/package.json').name, '@spineworkspace/marketing')
  assert.equal(read('apps/platform/package.json').name, '@spineworkspace/platform')
  assert.equal(read('packages/workbench-ui/package.json').name, '@spineworkspace/workbench-ui')
})

const roleContract = () => tsImport(pathToFileURL(join(root, 'contracts/role-domains.ts')).href, import.meta.url)
const businessRoleGrants = [
  ['Founder Ops', 'founder-ops', 'executive', null],
  ['Sales manager', 'sales-manager', 'sales', ['sales', 'revops', 'account-success', 'business-intelligence']],
  ['Revenue operations lead', 'revenue-operations-lead', 'revenue-operations', ['revops', 'sales', 'finance', 'campaigns', 'business-intelligence']],
  ['Customer success manager', 'customer-success-manager', 'customer-success', ['account-success', 'cs', 'support', 'technical-account-success']],
  ['Support lead', 'support-lead', 'customer-support', ['support', 'cs', 'knowledge-management']],
  ['Marketing manager', 'marketing-manager', 'marketing', ['marketing', 'campaigns', 'brandstore', 'business-intelligence']],
  ['Finance controller', 'finance-controller', 'finance', ['finance', 'revops', 'book-of-records', 'business-intelligence']],
  ['Operations lead', 'operations-lead', 'operations', ['operations', 'ops', 'knowledge-management', 'business-intelligence']],
  ['Product manager', 'product-manager', 'product', ['product', 'engineering', 'cs', 'business-intelligence']],
  ['Engineering lead', 'engineering-lead', 'engineering', ['engineering', 'product', 'operations', 'technical-account-success']],
  ['Recruiter', 'recruiter', 'people', ['ops', 'knowledge-management']],
  ['Legal reviewer', 'legal-reviewer', 'legal', ['book-of-records', 'knowledge-management']],
  ['Tenant administrator', 'tenant-administrator', 'platform-administration', ['ops', 'knowledge-management', 'book-of-records', 'business-intelligence']],
]
const businessRoleLabels = businessRoleGrants.map(([label]) => label)
const legacyRoleNames = {
  'Founder / Executive': 'Founder Ops',
  'CTO / Integration Architect': 'Engineering lead',
  'Platform Administrator': 'Tenant administrator',
  'Customer Success Manager': 'Customer success manager',
  Developer: 'Engineering lead',
}

test('role mappings preserve authorized domain projections', async () => {
  const { businessRoles, domainViews, fallbackRole, getWorkbenchProjection, legacyRoleAliases, resolveBusinessRole, roleDefaults, roleDomains } = await roleContract()
  const allDomains = Object.keys(domainViews)
  assert.equal(allDomains.length, 18)
  assert.deepEqual(businessRoles.map(role => [role.label, role.id, role.domainPack]), businessRoleGrants.map(([label, id, pack]) => [label, id, pack]))
  const marketplacePacks = read('apps/platform/contracts/marketplace-companion-collections.json').collections.domain.map(item => item.id.replace(/^domain-/, ''))
  assert.deepEqual(businessRoles.map(role => role.domainPack), marketplacePacks, 'one business role per published Marketplace domain pack')
  for (const [label, , , domains] of businessRoleGrants) {
    const role = businessRoles.find(item => item.label === label)
    assert.deepEqual(role.domains, domains ?? allDomains, `${label} grants`)
    assert.equal(new Set(role.domains).size, role.domains.length, `${label} grants are unique`)
    for (const domain of role.domains) assert(Object.hasOwn(domainViews, domain), `${label} grants unknown Workbench domain ${domain}`)
    assert.equal(roleDomains[label], role.domains)
    assert.equal(roleDefaults[label], role.defaults)
    assert.deepEqual(getWorkbenchProjection(label).domains, role.domains)
    assert.equal(resolveBusinessRole(label), label)
    assert.equal(resolveBusinessRole(role.id), label)
  }
  assert.deepEqual(roleDomains['Founder Ops'], allDomains)
  assert.equal(fallbackRole, 'Team Member')
  assert.deepEqual(roleDomains['Team Member'], ['ops', 'cs'])
  assert.deepEqual(Object.keys(roleDomains), [...businessRoleLabels, 'Team Member'], 'enumeration lists only business roles and the fallback')
  assert.deepEqual(Object.keys(roleDefaults), [...businessRoleLabels, 'Team Member'])
  assert.deepEqual({ ...legacyRoleAliases }, legacyRoleNames)
  for (const [legacy, label] of Object.entries(legacyRoleNames)) {
    assert.equal(resolveBusinessRole(legacy), label)
    assert.equal(roleDomains[legacy], roleDomains[label], `${legacy} keeps resolving through roleDomains`)
    assert.equal(roleDefaults[legacy], roleDefaults[label])
    assert.deepEqual(getWorkbenchProjection(legacy).domains, roleDomains[label])
  }
  for (const value of ['Team Member', 'Unknown role', 'founder ops', 'FOUNDER-OPS', '', 'constructor', '__proto__', 'toString', undefined, null, 42, {}, ['Founder Ops']]) {
    assert.equal(resolveBusinessRole(value), 'Team Member', `${String(value)} falls back to the least-privileged role`)
  }
  assert.deepEqual(getWorkbenchProjection('Unknown role').domains, ['ops', 'cs'])
  assert.deepEqual(getWorkbenchProjection('constructor').domains, ['ops', 'cs'])
})

test('role defaults reuse the onboarding operating profile and focus options', async () => {
  const { roleDefaults } = await roleContract()
  const page = readFileSync(join(root, 'apps/platform/src/flow/OnboardingPage.tsx'), 'utf8')
  const profiles = [...page.match(/<Field label="Operating profile">(.*?)<\/select>/s)[1].matchAll(/<option>([^<]+)<\/option>/g)].map(match => match[1])
  const focuses = [...page.match(/const focusOptions = \[(.*?)\] as const/s)[1].matchAll(/\['([^']+)',/g)].map(match => match[1])
  assert.deepEqual(profiles, ['Business Operations', 'Platform Engineering', 'Customer Success', 'Revenue Operations', 'Custom'])
  assert.deepEqual(focuses, ['Executive & Strategy', 'Platform Control Plane', 'Integrations & MCP', 'Agentic AI', 'Governance'])
  for (const [role, defaults] of Object.entries(roleDefaults)) {
    assert(profiles.includes(defaults.operatingProfile), `${role} operating profile ${defaults.operatingProfile}`)
    assert(focuses.includes(defaults.focus), `${role} focus ${defaults.focus}`)
  }
})

test('role pickers offer exactly the business roles from the contract', async () => {
  const { roles } = await tsImport(pathToFileURL(join(root, 'apps/platform/src/workbench/data.ts')).href, import.meta.url)
  assert.deepEqual(roles, businessRoleLabels)
  const pickers = ['apps/workbench/src/data.ts', 'packages/workbench-ui/src/data.ts', 'apps/platform/src/workbench/data.ts'].map(path => readFileSync(join(root, path), 'utf8'))
  for (const source of pickers) {
    assert(source.includes('export const roles = businessRoles.map(role => role.label)'))
    assert(!source.includes('Object.keys(roleDomains)'))
  }
  const onboarding = readFileSync(join(root, 'apps/platform/src/flow/OnboardingPage.tsx'), 'utf8')
  assert(onboarding.includes('businessRoles.map(item => <option key={item.id}>{item.label}</option>)'))
  for (const legacy of [...Object.keys(legacyRoleNames), 'Team Member']) assert(!onboarding.includes(`<option>${legacy}</option>`), `${legacy} is not offered during onboarding`)
})

test('Customer Zero and multimodal Fabric contracts are present and provider scoped', () => {
  for (const path of ['contracts/customer-zero.ts', 'contracts/customer-zero-blueprint.ts', 'contracts/customer-zero-fixtures.ts', 'contracts/spine-fabric.ts', 'packages/spine-fabric/src/index.ts', 'packages/integrations/src/customer-zero.ts', 'apps/platform/api/routes/customer-zero.ts', 'apps/platform/api/services/customer-zero.ts', 'packages/workbench-ui/src/CustomerZeroWorkspace.tsx']) assert(existsSync(join(root, path)), `${path} is missing`)
  const fabric = readFileSync(join(root, 'packages/spine-fabric/src/index.ts'), 'utf8')
  for (const plane of ['sql', 'jsonb', 'object_storage', 'graph', 'revision_log', 'projection_index']) assert(fabric.includes(`plane: '${plane}'`))
  const service = readFileSync(join(root, 'services/spine-fabric/src/index.ts'), 'utf8')
  assert(service.includes('buildSpineFabricProjection'))
  assert(service.includes("env.CUSTOMER_ZERO_PREVIEW === '1'") || service.includes("process.env.CUSTOMER_ZERO_PREVIEW !== '1'"))
  const metadata = read('services/spine-fabric/service.json')
  assert(service.includes(`contract: '${metadata.contract}'`))
  assert(/version:\s*['"]\d{4}-\d{2}-\d{2}\.v\d+['"]/.test(service), 'service code must declare a version')
  assert.equal(metadata.contract, 'spine-fabric-multimodal-context.v1')
  const connectors = readFileSync(join(root, 'packages/integrations/src/index.ts'), 'utf8')
  for (const provider of ['hubspot', 'linear', 'github', 'zendesk', 'razorpay', 'zoho-books', 'posthog', 'canva']) assert(connectors.includes(`id: '${provider}'`))
})

test('services report declaration rather than observed health', () => {
  for (const service of ['gateway', 'one-auth', 'marketplace', 'mcp-pool', 'spine-fabric', 'execution', 'mcp-connector', 'payment-gateway']) {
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

test('spine-fabric deployment wiring includes database, auth, and object storage config across targets', () => {
  const targets = [
    'infra/docker/docker-compose.prod.yml',
    'infra/digitalocean/app.yaml',
    'infra/digitalocean/sandbox.yaml',
    'infra/aws/main.tf',
  ]
  for (const path of targets) {
    const manifest = readFileSync(join(root, path), 'utf8')
    assert(manifest.includes('spine-fabric'), `${path} is missing spine-fabric`)
  }
  const compose = readFileSync(join(root, 'infra/docker/docker-compose.prod.yml'), 'utf8')
  assert(compose.includes('SPINE_FABRIC_DATABASE_URL:'))
  assert(compose.includes('DATABASE_URL:'))
  assert(compose.includes('ONE_AUTH_JWKS_URL:'))
  assert(compose.includes('ONE_AUTH_ISSUER:'))
  assert(compose.includes('ONE_AUTH_AUDIENCE:'))
  assert(compose.includes('SPINE_FABRIC_OBJECT_PROVIDER:'))
  assert(compose.includes('SPINE_FABRIC_OBJECT_BUCKET:'))
  assert(compose.includes('SPINE_FABRIC_OBJECT_REGION:'))
  assert(compose.includes('SPINE_FABRIC_OBJECT_ENDPOINT:'))
  assert(compose.includes('SPINE_FABRIC_OBJECT_ACCESS_KEY_ID:'))
  assert(compose.includes('SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY:'))
  assert(compose.includes('SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE:'))

  const doProd = readFileSync(join(root, 'infra/digitalocean/app.yaml'), 'utf8')
  assert(doProd.includes('SPINE_FABRIC_OBJECT_PROVIDER'))
  assert(doProd.includes('SPINE_FABRIC_OBJECT_BUCKET'))
  assert(doProd.includes('SPINE_FABRIC_OBJECT_REGION'))
  assert(doProd.includes('SPINE_FABRIC_OBJECT_ENDPOINT'))
  assert(doProd.includes('SPINE_FABRIC_OBJECT_ACCESS_KEY_ID'))
  assert(doProd.includes('SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY'))
  assert(doProd.includes('SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE'))

  const aws = readFileSync(join(root, 'infra/aws/main.tf'), 'utf8')
  assert(aws.includes('aws_s3_bucket.spine_fabric'))
  assert(aws.includes('aws_s3_bucket_versioning'))
  assert(aws.includes('aws_s3_bucket_server_side_encryption_configuration'))
  assert(aws.includes('aws_s3_bucket_public_access_block'))
  assert(aws.includes('spine_fabric_s3'))
  assert(aws.includes('SPINE_FABRIC_OBJECT_BUCKET'))
  assert(aws.includes('SPINE_FABRIC_OBJECT_REGION'))
  assert(aws.includes('SPINE_FABRIC_OBJECT_PROVIDER'))
  assert(aws.includes('SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE'))
  assert(!aws.includes('SPINE_FABRIC_OBJECT_ACCESS_KEY_ID'), 'AWS must not require static object storage credentials')
  assert(!aws.includes('SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY'), 'AWS must not require static object storage credentials')
  assert(!aws.includes('SPINE_FABRIC_OBJECT_ENDPOINT'), 'AWS S3 must use default endpoint')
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
  assert.equal(count, 77)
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


test('payment gateway is bound across runtimes without merchant secrets or sample prices', () => {
  const targets = [
    'infra/docker/docker-compose.prod.yml',
    'infra/digitalocean/app.yaml',
    'infra/digitalocean/sandbox.yaml',
    'infra/aws/main.tf',
    'infra/cloudflare/wrangler.toml',
  ]
  for (const path of targets) {
    const manifest = readFileSync(join(root, path), 'utf8')
    assert(manifest.includes('payment-gateway'), `${path} is missing payment-gateway`)
  }
  const compose = readFileSync(join(root, 'infra/docker/docker-compose.prod.yml'), 'utf8')
  assert(compose.includes('PORT: 4108'))
  assert(compose.includes('PLATFORM_BILLING_URL: ${PLATFORM_BILLING_URL:?required}'))
  assert(compose.includes('PORT: 4107'))
  const aws = readFileSync(join(root, 'infra/aws/variables.tf'), 'utf8')
  assert(aws.includes('variable "platform_billing_url"'))
  for (const path of ['apps/platform/.env.example', 'infra/docker/.env.production.example', 'infra/docker/.env.cloud-sandbox.example']) {
    const env = readFileSync(join(root, path), 'utf8')
    assert(env.includes('BILLING_PROVIDER=razorpay'))
    assert(env.includes('RAZORPAY_KEY_ID=\n'))
    assert(env.includes('RAZORPAY_KEY_SECRET=\n'))
    assert(env.includes('RAZORPAY_WEBHOOK_SECRET=\n'))
    assert(env.includes('BILLING_PLAN_PRICE_MAP={}'))
  }
  const migrationRunner = readFileSync(join(root, 'packages/database/src/migrate.ts'), 'utf8')
  assert(migrationRunner.includes("'0006_billing.sql'"), 'MySQL migration runner is missing billing tables')
  for (const path of ['packages/database/migrations/0006_billing.sql', 'packages/database/migrations/0006_billing_pg.sql']) assert(existsSync(join(root, path)), `${path} is missing`)
})


test('category-driven Mapping Studio stays headless and agent compatible', () => {
  const registry = readFileSync(join(root, 'packages/mapping-studio/src/category-registry.ts'), 'utf8')
  const runtime = readFileSync(join(root, 'packages/mapping-studio/src/runtime.ts'), 'utf8')
  const service = readFileSync(join(root, 'apps/platform/api/services/mapping-studio.ts'), 'utf8')
  const page = readFileSync(join(root, 'apps/platform/src/flow/MappingStudioPage.tsx'), 'utf8')
  const boot = readFileSync(join(root, 'apps/platform/api/boot.ts'), 'utf8')
  const manifest = readFileSync(join(root, 'apps/platform/package.json'), 'utf8')
  const publicTools = JSON.parse(readFileSync(join(root, 'services/mcp-connector/contracts/public-tools.json'), 'utf8'))
  const discovery = readFileSync(join(root, 'packages/mapping-studio/src/discovery.ts'), 'utf8')
  assert(registry.includes("category('ai-hosts'"))
  assert(registry.includes("id: 'crm'"))
  assert(registry.includes('providerBindings'))
  assert(runtime.includes('compileMappingPlan'))
  assert(runtime.includes('providerIds.size > 1'))
  assert(service.includes('providerSuggestions'))
  assert(service.includes('effectiveContract'))
  assert(page.includes('CategoryContracts'))
  assert(page.includes('Provider binding'))
  assert(page.includes('ConnectorDiscovery'))
  assert(discovery.includes('universalBaseSchema'))
  assert(discovery.includes('validateProviderBindingFields'))
  assert(discovery.includes("providerSchemaReadback: 'not_observed'"))
  assert(boot.includes('"/api/v1/mapping-studio"'))
  assert(manifest.includes('platformCreateRequire'), 'Platform production bundle must avoid duplicate createRequire declarations')
  assert.equal(publicTools.length, 29, 'Mapping Studio must not break the ratified public MCP contract')
})

test('preview starts from the bundled production entry', () => {
  const pkg = read('package.json')
  assert.equal(pkg.scripts.dev, 'NODE_ENV=production node dist/boot.js')
  assert.equal(pkg.scripts.start, 'NODE_ENV=production node dist/boot.js')
  assert.equal(pkg.scripts['dev:all'], 'npx --yes pnpm@9.15.9 -r --parallel dev')
})
