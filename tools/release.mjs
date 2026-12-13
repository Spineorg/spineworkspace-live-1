import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { runtimeManifest } from '../packages/runtime-profiles/dist/index.js'

const root = new URL('..', import.meta.url).pathname
const check = process.argv.includes('--check')
const profiles = ['development', 'customer_zero', 'external']
const packages = [
  'apps/marketing', 'apps/platform', 'apps/workbench', 'apps/service-management',
  'packages/runtime-profiles', 'packages/database', 'packages/models.dev', 'packages/agents', 'packages/integrations', 'packages/mapping-studio', 'packages/spine-fabric', 'packages/observability',
  'services/gateway', 'services/one-auth', 'services/marketplace', 'services/mcp-pool', 'services/spine-fabric', 'services/execution', 'services/mcp-connector', 'services/payment-gateway', 'services/service-management-api', 'packages/service-management',
]
const digest = value => `sha256:${createHash('sha256').update(value).digest('hex')}`
const fileDigest = path => digest(readFileSync(join(root, path), 'utf8'))
const compiledIndex = JSON.parse(readFileSync(join(root, 'apps/platform/contracts/marketplace-bindings/index.json'), 'utf8'))
const manifestFor = profile => {
  const compiled = compiledIndex.profiles.find(item => item.profile === profile)
  return {
    version: 'spine-release.v1',
    runtime: runtimeManifest(profile),
    state: 'ready_for_review',
    packages: packages.map(path => ({ path, manifest: `${path}/package.json`, checksum: fileDigest(`${path}/package.json`) })),
    evidence: {
      compiledBinding: compiled.checksum,
      serviceManagementEndpoints: fileDigest('contracts/service-management-endpoints.json'),
      serviceManagementWorker: fileDigest('services/service-management-api/wrangler.jsonc'),
      serviceManagementMigration: fileDigest('packages/service-management/migrations/0001_control_plane.sql'),
      databaseMigration: fileDigest('packages/database/migrations/0001_initial.sql'),
      databaseSeed: fileDigest('packages/database/migrations/0002_seed.sql'),
      knowledgeMySQLMigration: fileDigest('packages/database/migrations/0009_knowledge.sql'),
      governedReceiptsMySQLMigration: fileDigest('packages/database/migrations/0008_governed_execution_receipts.sql'),
      governedReceiptsPostgresMigration: fileDigest('packages/database/migrations/replit/0004_governed_execution_receipts.sql'),
      modelRoutes: fileDigest('packages/models.dev/src/catalog.ts'),
      agentRegistry: fileDigest('packages/agents/src/registry.ts'),
      roleDomains: fileDigest('contracts/role-domains.ts'),
      customerZeroSchema: fileDigest('contracts/customer-zero-blueprint.ts'),
      spineFabricRuntime: fileDigest('packages/spine-fabric/src/index.ts'),
      spineFabricPersistence: fileDigest('packages/database/src/fabric.ts'),
      spineFabricMySQLMigration: fileDigest('packages/database/migrations/0007_fabric.sql'),
      spineFabricPostgresMigration: fileDigest('packages/database/migrations/replit/0002_fabric_spine_plane.sql'),
      spineFabricObjectReadback: fileDigest('packages/spine-fabric/src/storage.ts'),
      spineFabricAuth: fileDigest('packages/spine-fabric/src/auth.ts'),
      mappingStudioContracts: fileDigest('contracts/mapping-studio.ts'),
      mappingStudioCategories: fileDigest('packages/mapping-studio/src/category-registry.ts'),
      mappingStudioRuntime: fileDigest('packages/mapping-studio/src/runtime.ts'),
      mappingStudioDiscovery: fileDigest('packages/mapping-studio/src/discovery.ts'),
      atlassianBindings: fileDigest('packages/mapping-studio/src/atlassian-bindings.ts'),
      bitbucketPipelines: fileDigest('bitbucket-pipelines.yml'),
      cursorCloudEnvironment: fileDigest('.cursor/environment.json'),
      cursorCloudDockerfile: fileDigest('.cursor/Dockerfile'),
      kimiCodeEnvironment: fileDigest('.kimi-code/config.toml'),
      kimiCodeGuide: fileDigest('docs/KIMI_CODE_CLOUD.md'),
      cursorCloudBuild: fileDigest('.cursor/cloud-build.sh'),
      atlassianIntegrations: fileDigest('infra/atlassian/integrations.json'),
      googleCloudRuntime: fileDigest('infra/gcp/terraform/main.tf'),
      googleCloudVariables: fileDigest('infra/gcp/terraform/variables.tf'),
      googleCloudValidator: fileDigest('tools/gcp-validate.mjs'),
      digitalOceanRuntime: fileDigest('infra/digitalocean/app.yaml'),
      dockerProductionRuntime: fileDigest('infra/docker/docker-compose.prod.yml'),
      composioRuntime: fileDigest('infra/composio/runtime.json'),
      cloudflareRuntime: fileDigest('infra/cloudflare/wrangler.toml'),
      awsRuntime: fileDigest('infra/aws/main.tf'),
      selfHostedRuntime: fileDigest('infra/selfhosted/docker-compose.yml'),
      secretsResolver: fileDigest('packages/secrets/src/index.ts'),
      secretsBinding: fileDigest('tools/bind-secrets.mjs'),
    },
    publication: {
      npm: { state: 'credentials_required', published: false },
      containers: { state: 'credentials_required', published: false },
      runtime: { state: 'configuration_required', provisioned: false, observed: false },
    },
  }
}
const index = { version: 'spine-release-index.v1', profiles: profiles.map(profile => ({ profile, document: `release/${profile}.json`, checksum: digest(JSON.stringify(manifestFor(profile))) })) }
for (const profile of profiles) {
  const path = join(root, `release/${profile}.json`)
  const content = JSON.stringify(manifestFor(profile), null, 2) + '\n'
  if (check && (!existsSync(path) || readFileSync(path, 'utf8') !== content)) throw new Error(`Release manifest drift: ${profile}`)
  if (!check) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content) }
}
const indexPath = join(root, 'release/index.json')
const indexContent = JSON.stringify(index, null, 2) + '\n'
if (check && (!existsSync(indexPath) || readFileSync(indexPath, 'utf8') !== indexContent)) throw new Error('Release index drift')
if (!check) writeFileSync(indexPath, indexContent)
console.log(JSON.stringify({ checked: check, profiles: index.profiles }, null, 2))
