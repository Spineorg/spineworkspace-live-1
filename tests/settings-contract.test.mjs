import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { composeEnvironment, composeVariables } from '../tools/bind-secrets.mjs'
import {
  CONTRACT_PATH,
  OBSERVED_PATH,
  bindSecretsModel,
  buildObservation,
  contractDrift,
  deriveContract,
  envTypeFields,
  formatContract,
  isSecretName,
  listInfisicalNames,
  normalizeWorkersSnapshot,
  observe,
  parseToml,
  parseYaml,
  presence,
  referencedNames,
} from '../tools/settings-contract.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const binderSource = readFileSync(join(root, 'tools/bind-secrets.mjs'), 'utf8')
// Fixture credentials are assembled at run time so no credential-shaped literal sits in this file.
const publishableKey = ['pk', 'test', 'fixture'].join('_')
const databaseUrl = (() => { const url = new URL('mysql://db.invalid:3306/fixture'); url.username = 'fixture-user'; url.password = 'fixture-pass'; return url.toString() })()

function fixture(files) {
  const base = mkdtempSync(join(tmpdir(), 'settings-contract-'))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(base, path)), { recursive: true })
    writeFileSync(join(base, path), typeof content === 'string' ? content : JSON.stringify(content, null, 2))
  }
  return base
}

const fixtureFiles = {
  'tools/bind-secrets.mjs': binderSource,
  'infra/docker/docker-compose.prod.yml': [
    'services:',
    '  database:',
    '    image: mysql:8.4',
    '    environment:',
    '      MYSQL_ROOT_PASSWORD: ${MYSQL_ROOT_PASSWORD:?required}',
    '      MYSQL_USER: ${MYSQL_USER:-spine}',
    '  platform:',
    '    build:',
    '      context: ../..',
    '      dockerfile: infra/docker/Dockerfile.node',
    '      args:',
    '        PACKAGE_DIR: apps/platform',
    '        VITE_CLERK_PUBLISHABLE_KEY: ${VITE_CLERK_PUBLISHABLE_KEY:-}',
    '    environment:',
    '      NODE_ENV: production',
    '      DATABASE_URL: ${DATABASE_URL:?required}',
    '      ONE_AUTH_JWKS_URL: ${ONE_AUTH_JWKS_URL:-}',
    '      SPINE_GATEWAY_URL: ${SPINE_GATEWAY_URL:?required}',
    '',
  ].join('\n'),
  'infra/docker/.env.production.example': 'DATABASE_URL=\nSPINE_GATEWAY_URL=\nSTRIPE_SECRET_KEY=\n',
  'infra/docker/Dockerfile.node': 'FROM node:22\nARG PACKAGE_DIR\nARG VITE_CLERK_PUBLISHABLE_KEY\nENV NODE_ENV=production\n',
  'apps/platform/package.json': { name: '@fixture/platform', private: true },
  'apps/platform/api/boot.ts': 'export const settings = [process.env.DATABASE_URL, process.env.STRIPE_SECRET_KEY, process.env.SPINE_GATEWAY_URL]\n',
  'apps/platform/src/main.tsx': 'export const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY\nexport const api = import.meta.env.VITE_PLATFORM_API_URL\n',
  'services/demo/package.json': { name: '@fixture/demo', private: true },
  'services/demo/wrangler.toml': [
    'name = "demo"',
    'main = "src/index.ts"',
    '',
    '[vars]',
    'ENVIRONMENT = "production"',
    '',
    '[[secrets_store_secrets]]',
    'binding = "SERVICE_SECRET"',
    'store_id = "store-fixture"',
    'secret_name = "DEMO_SERVICE_SECRET"',
    '',
    '[env.test]',
    'name = "demo-test"',
    'vars = { LOG_LEVEL = "debug" }',
    '',
  ].join('\n'),
  'services/demo/src/index.ts': [
    'export interface Env {',
    '  DB: D1Database',
    '  /** Deployment environment name. */',
    '  ENVIRONMENT: string',
    '  LOG_LEVEL?: string',
    '  SERVICE_SECRET: SecretsStoreSecret',
    '  /** Shared signing key for callers. */',
    '  SIGNING_SECRET: string',
    '  OPTIONAL_TOKEN?: string // optional upstream token',
    '}',
    'export default { fetch(_request: Request, env: Env) { return new Response(env.ENVIRONMENT) } }',
    '',
  ].join('\n'),
  'services/misplaced/package.json': { name: '@fixture/misplaced', private: true },
  'services/misplaced/wrangler.toml': '[observability.traces]\nenabled = true\nname = "misplaced"\nmain = "src/index.ts"\n\n[vars]\nSERVICE_NAME = "misplaced"\n',
  'services/misplaced/src/index.ts': 'export default { fetch() { return new Response("ok") } }\n',
  '.github/workflows/release.yml': [
    'name: Release',
    'on:',
    '  workflow_dispatch:',
    '    inputs:',
    '      target:',
    '        type: choice',
    '        options: [staging, production]',
    'jobs:',
    '  publish:',
    '    runs-on: ubuntu-latest',
    '    environment: ${{ inputs.target }}',
    '    steps:',
    '      - name: Publish',
    '        env:',
    '          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}',
    '          REGION: ${{ vars.DEPLOY_REGION }}',
    "          CHANNEL: ${{ vars.RELEASE_CHANNEL || 'latest' }}",
    '        run: node tools/publish.mjs',
    '',
  ].join('\n'),
  'tools/publish.mjs': 'export const token = process.env.NODE_AUTH_TOKEN\nexport const channel = process.env.PUBLISH_CHANNEL\n',
  'config/infrastructure/estate.json': { releaseAuthority: 'github:Example/fixture', applications: [{ path: 'apps/platform', surface: 'platform', build: 'worker-and-static', targets: ['docker'] }] },
  'config/environments/registry.json': { profiles: { development: { deploymentEnvironment: 'dev' }, external: { deploymentEnvironment: 'prod' } } },
}

const byId = (contract, id) => contract.targets.find(target => target.id === id)
const byName = (target, name) => target.variables.find(variable => variable.name === name)

test('derives the container, Worker, workflow, frontend and local targets from sources', t => {
  const base = fixture(fixtureFiles)
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const contract = deriveContract(base)
  assert.equal(contract.state, 'declared')
  assert.deepEqual(contract.targets.map(target => target.id), ['frontend:apps/platform', 'local-development', 'platform-container', 'worker:services/demo', 'worker:services/misplaced', 'workflow:release'])
  const misplaced = byId(contract, 'worker:services/misplaced')
  assert.deepEqual(misplaced.configIssues, [
    '"main" is declared inside [observability.traces], so wrangler does not see a top-level main',
    '"name" is declared inside [observability.traces], so wrangler does not see a top-level name',
  ], 'keys written after a table header belong to that table')
  assert.deepEqual(misplaced.deploymentEnvironments, [{ name: 'default', workerName: null }])
  assert.deepEqual(misplaced.variables.map(variable => variable.name), ['SERVICE_NAME'])

  const container = byId(contract, 'platform-container')
  assert.deepEqual(container.variables.filter(variable => variable.required).map(variable => variable.name), ['DATABASE_URL', 'MYSQL_ROOT_PASSWORD', 'SPINE_GATEWAY_URL'])
  assert.deepEqual(byName(container, 'DATABASE_URL').source, { store: 'infisical', project: '6b21acb7-79c9-48bf-82e7-bf1a4dc9c031', environment: 'prod', folder: '/', key: 'DATABASE_URL' })
  assert.deepEqual(byName(container, 'MYSQL_ROOT_PASSWORD').source.key, 'DATABASE_URL', 'the binder derives MySQL credentials from DATABASE_URL')
  assert.deepEqual(byName(container, 'ONE_AUTH_JWKS_URL').source.aliases, ['JWKS_URL', 'CLERK_JWKS_URL'], 'aliases keep the binder precedence')
  assert.equal(byName(container, 'NODE_ENV').source.store, 'literal-config')
  assert.deepEqual(byName(container, 'DATABASE_URL').readBy, ['apps/platform/api/boot.ts', 'infra/docker/docker-compose.prod.yml', 'tools/bind-secrets.mjs'])
  assert.equal(byName(container, 'DATABASE_URL').secret, true)
  assert.equal(byName(container, 'VITE_CLERK_PUBLISHABLE_KEY').secret, false)
  const unsupplied = container.informational.filter(entry => entry.name === 'STRIPE_SECRET_KEY').map(entry => entry.composeService)
  assert.deepEqual(unsupplied.sort(), [null, 'platform'].sort(), 'read by the Platform API but never passed, and declared but never interpolated')

  const worker = byId(contract, 'worker:services/demo')
  assert.deepEqual(worker.variables.map(variable => variable.name), ['ENVIRONMENT', 'LOG_LEVEL', 'OPTIONAL_TOKEN', 'SERVICE_SECRET', 'SIGNING_SECRET'], 'resource bindings such as DB are not settings')
  assert.deepEqual(byName(worker, 'ENVIRONMENT').source, { store: 'wrangler-vars', file: 'services/demo/wrangler.toml' })
  assert.deepEqual(byName(worker, 'ENVIRONMENT').environments, ['default'])
  assert.deepEqual(byName(worker, 'SERVICE_SECRET').source, { store: 'cloudflare-worker-secret', via: 'secrets-store', storeId: 'store-fixture', secretName: 'DEMO_SERVICE_SECRET' })
  assert.equal(byName(worker, 'SIGNING_SECRET').required, true)
  assert.equal(byName(worker, 'SIGNING_SECRET').purpose, 'Shared signing key for callers.')
  assert.equal(byName(worker, 'OPTIONAL_TOKEN').required, false)
  assert.deepEqual(worker.declaredGaps, [{ name: 'ENVIRONMENT', environments: ['test'], reason: "required by the Env type but absent from these environments' vars; wrangler does not inherit vars" }])
  assert.deepEqual(worker.deploymentEnvironments, [{ name: 'default', workerName: 'demo' }, { name: 'test', workerName: 'demo-test' }])

  const workflow = byId(contract, 'workflow:release')
  assert.deepEqual(workflow.deploymentEnvironments.map(environment => environment.name), ['production', 'staging'])
  assert.deepEqual(byName(workflow, 'NPM_TOKEN').source, { store: 'github-actions', kind: 'secret', scope: 'environment-or-repository', key: 'NPM_TOKEN' })
  assert.equal(byName(workflow, 'NPM_TOKEN').exposedAs, 'NODE_AUTH_TOKEN')
  assert.equal(byName(workflow, 'DEPLOY_REGION').secret, false)
  assert.equal(byName(workflow, 'DEPLOY_REGION').required, true)
  assert.equal(byName(workflow, 'RELEASE_CHANNEL').required, false, 'a reference with a fallback is optional')
  assert.deepEqual(workflow.informational.map(entry => entry.name), ['PUBLISH_CHANNEL'], 'NODE_AUTH_TOKEN is passed by the step, PUBLISH_CHANNEL is not')

  const frontend = byId(contract, 'frontend:apps/platform')
  assert.equal(byName(frontend, 'VITE_CLERK_PUBLISHABLE_KEY').source.via, 'infra/docker/docker-compose.prod.yml')
  assert.deepEqual(byName(frontend, 'VITE_PLATFORM_API_URL').source, { store: 'undeclared' })

  const local = byId(contract, 'local-development')
  assert.deepEqual(byName(local, 'APP_SECRET').source.aliases, ['BETTER_AUTH_SECRET'])
  assert.equal(byName(local, 'NODE_ENV').source.store, 'literal-config')
  assert.equal(byName(local, 'DEV_DATABASE_URL').source.key, 'DATABASE_URL')
})

test('drift is reported by name when code and contract disagree', t => {
  const base = fixture(fixtureFiles)
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const derived = deriveContract(base)
  const committed = JSON.parse(formatContract(derived))
  assert.deepEqual(contractDrift(derived, committed), [])

  const container = byId(committed, 'platform-container')
  container.variables = container.variables.filter(variable => variable.name !== 'SPINE_GATEWAY_URL')
  container.variables.push({ name: 'STALE_SETTING', required: false, secret: false, purpose: 'unknown', readBy: [], source: { store: 'infisical' } })
  byName(byId(committed, 'worker:services/demo'), 'SIGNING_SECRET').required = false
  committed.targets = committed.targets.filter(target => target.id !== 'workflow:release')
  const drift = contractDrift(derived, committed)
  assert.deepEqual(drift, [
    { target: 'platform-container', name: 'SPINE_GATEWAY_URL', kind: 'referenced in code, missing from contract' },
    { target: 'platform-container', name: 'STALE_SETTING', kind: 'in contract, no longer referenced' },
    { target: 'worker:services/demo', name: 'SIGNING_SECRET', kind: 'required changed' },
    { target: 'workflow:release', name: null, kind: 'target missing from contract' },
  ])
  for (const entry of drift) assert.deepEqual(Object.keys(entry), ['target', 'name', 'kind'], 'drift carries names only')
})

test('the committed contract matches the repository', () => {
  const committed = JSON.parse(readFileSync(join(root, CONTRACT_PATH), 'utf8'))
  const derived = deriveContract(root, { previous: committed })
  assert.deepEqual(contractDrift(derived, committed), [], 'run node tools/settings-contract.mjs --write and review the change')
  assert.equal(readFileSync(join(root, CONTRACT_PATH), 'utf8'), formatContract(derived), 'contract formatting or derived fields are stale')
})

test('aliases parsed from the binder match what the binder actually binds', () => {
  const binder = bindSecretsModel(binderSource)
  const prod = binder.resolution('prod')
  assert.deepEqual(prod.ONE_AUTH_JWKS_URL.aliases, ['JWKS_URL', 'CLERK_JWKS_URL'])
  assert.deepEqual(prod.ONE_AUTH_ISSUER.aliases, ['CLERK_ISSUER', 'OAUTH_ISSUER'])
  assert.deepEqual(prod.ONE_AUTH_AUDIENCE.aliases, ['OAUTH_RESOURCE'])
  assert.deepEqual(prod.VITE_CLERK_PUBLISHABLE_KEY.aliases, ['CLERK_PUBLISHABLE_KEY'])
  for (const name of ['MYSQL_DATABASE', 'MYSQL_PASSWORD', 'MYSQL_ROOT_PASSWORD', 'MYSQL_USER']) assert.equal(prod[name].derivedFrom, 'DATABASE_URL')
  assert.deepEqual(binder.resolution('dev').APP_SECRET.aliases, ['BETTER_AUTH_SECRET'])
  assert.deepEqual(binder.resolution('dev').GITHUB_TOKEN.aliases, ['GH_TOKEN'])

  // Behaviour: supplying only an alias must yield the target setting through the real binder.
  const compose = composeVariables(readFileSync(join(root, 'infra/docker/docker-compose.prod.yml'), 'utf8'))
  const required = [...compose.required].filter(name => !prod[name]?.derivedFrom).map(name => ({ secretKey: name, secretValue: name === 'DATABASE_URL' ? databaseUrl : `https://${name.toLowerCase().replace(/_/g, '-')}.invalid` }))
  for (const [target, rule] of Object.entries(prod)) {
    for (const alias of rule.aliases) {
      if (!compose.referenced.has(target)) continue
      const value = target === 'VITE_CLERK_PUBLISHABLE_KEY' ? publishableKey : `alias-${alias.toLowerCase()}`
      const { settings } = composeEnvironment([...required, { secretKey: alias, secretValue: value }], 'prod', compose)
      assert.equal(settings[target], value, `${alias} binds ${target}`)
    }
  }
  const { settings } = composeEnvironment(required, 'prod', compose)
  assert.equal(settings.MYSQL_ROOT_PASSWORD, 'fixture-pass', 'MySQL credentials are derived from DATABASE_URL')

  const variable = { name: 'ONE_AUTH_JWKS_URL', source: { store: 'infisical', key: 'ONE_AUTH_JWKS_URL', aliases: ['JWKS_URL', 'CLERK_JWKS_URL'] } }
  assert.deepEqual(presence(variable, new Set(['ONE_AUTH_JWKS_URL', 'JWKS_URL'])), { state: 'present' })
  assert.deepEqual(presence(variable, new Set(['CLERK_JWKS_URL', 'JWKS_URL'])), { state: 'present_via_alias', via: 'JWKS_URL' }, 'the first alias in binder order wins')
  assert.deepEqual(presence(variable, new Set(['CLERK_JWKS_URL'])), { state: 'present_via_alias', via: 'CLERK_JWKS_URL' })
  assert.deepEqual(presence(variable, new Set()), { state: 'missing' })
  assert.deepEqual(presence({ name: 'MYSQL_PASSWORD', source: { store: 'infisical', key: 'DATABASE_URL' } }, new Set(['DATABASE_URL'])), { state: 'present_via_alias', via: 'DATABASE_URL' })
})

test('values returned by Infisical or gh never reach the observation', async t => {
  const base = fixture(fixtureFiles)
  t.after(() => rmSync(base, { recursive: true, force: true }))
  writeFileSync(join(base, CONTRACT_PATH), formatContract(deriveContract(base)))
  const canaries = Array.from({ length: 6 }, (_, index) => `canary-value-${index}-${Math.random().toString(36).slice(2)}`)
  const token = `token-${Math.random().toString(36).slice(2)}`
  const requests = []
  const fetchImpl = async url => {
    const href = String(url)
    requests.push(href)
    if (href.includes('/api/v1/projects/')) return Response.json({ project: { environments: [{ slug: 'dev', name: canaries[5] }, { slug: 'prod' }] } })
    if (href.includes('/api/v4/secrets')) {
      return Response.json({
        secrets: [
          { secretKey: 'DATABASE_URL', secretValue: canaries[0], secretPath: '/', secretComment: canaries[1], version: 3 },
          { secretKey: 'JWKS_URL', secretValue: canaries[2], secretPath: '/nested' },
          { secretKey: 'UNREFERENCED_VAULT_ONLY_NAME', secretValue: canaries[3], secretPath: '/' },
        ],
        imports: [{ secretPath: '/', environment: 'prod', secrets: [{ secretKey: 'IMPORTED_NAME', secretValue: canaries[4] }] }],
      })
    }
    return new Response('{}', { status: 404 })
  }
  const run = args => {
    if (args.includes('--jq') && args.at(-1) === '.visibility') return 'public\n'
    if (args[0] === 'api' && args[1].endsWith('/environments')) return 'production\n'
    if (args[0] === 'secret' && !args.includes('--env')) return `NPM_TOKEN\n${canaries[0]} = leaked?\n`
    return ''
  }
  const observation = await observe(base, { env: { INFISICAL_TOKEN: token, INFISICAL_PROJECT_ID: 'project-fixture' }, fetchImpl, run, now: () => '2026-12-18T00:00:00.000Z' })
  const written = readFileSync(join(base, OBSERVED_PATH), 'utf8')
  for (const canary of [...canaries, token]) assert.equal(written.includes(canary), false, 'no value, comment or token is written')
  assert.equal(written.includes('UNREFERENCED_VAULT_ONLY_NAME'), false, 'names the repository does not reference stay in the vault')
  for (const href of requests.filter(item => item.includes('/api/v4/secrets'))) assert.equal(new URL(href).searchParams.get('viewSecretValue'), 'false')
  const container = observation.targets.find(target => target.id === 'platform-container')
  const jwks = container.variables.find(variable => variable.name === 'ONE_AUTH_JWKS_URL')
  assert.equal(jwks.status, 'present_via_alias')
  assert.deepEqual(jwks.infisicalVia, { dev: 'JWKS_URL', prod: 'JWKS_URL' })
  assert.deepEqual(container.requiredMissing, ['SPINE_GATEWAY_URL'])
  const workflow = observation.targets.find(target => target.id === 'workflow:release')
  assert.deepEqual(workflow.requiredMissing, ['DEPLOY_REGION'], 'NPM_TOKEN is present as a repository secret; DEPLOY_REGION is not set anywhere')
  assert.deepEqual(workflow.githubEnvironments, { present: ['production'], missing: ['staging'] })
  assert.equal(observation.state, 'observed')
  assert.equal(observation.observedAt, '2026-12-18T00:00:00.000Z')

  const listed = await listInfisicalNames({ token, projectId: 'project-fixture', environment: 'prod', fetchImpl })
  assert.deepEqual(Object.keys(listed.secrets[0]).sort(), ['folder', 'name'])
  assert.equal(JSON.stringify(listed).includes(canaries[0]), false)
})

test('declared Worker secrets are compared with the live Worker snapshot when it exists', t => {
  const base = fixture(fixtureFiles)
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const contract = deriveContract(base)
  const workers = normalizeWorkersSnapshot({ workers: [{ name: 'demo', bindings: [{ type: 'secret_text', name: 'SIGNING_SECRET' }, { type: 'secrets_store_secret', name: 'SERVICE_SECRET' }, { type: 'plain_text', name: 'ENVIRONMENT' }] }] })
  assert.deepEqual([...workers.get('demo').secrets].sort(), ['SERVICE_SECRET', 'SIGNING_SECRET'])
  assert.deepEqual([...workers.get('demo').vars], ['ENVIRONMENT'])
  const observation = buildObservation(contract, { infisical: {}, github: null, workers, observedAt: '2026-12-18T00:00:00.000Z' })
  const worker = observation.targets.find(target => target.id === 'worker:services/demo')
  const signing = worker.variables.find(variable => variable.name === 'SIGNING_SECRET')
  assert.deepEqual(signing.liveWorker, { default: 'present', test: 'worker_not_in_snapshot' })
  const optional = worker.variables.find(variable => variable.name === 'OPTIONAL_TOKEN')
  assert.equal(optional.liveWorker.default, 'missing')
  const without = buildObservation(contract, { infisical: {}, github: null, workers: null, observedAt: '2026-12-18T00:00:00.000Z' })
  assert.deepEqual(without.targets.find(target => target.id === 'worker:services/demo').requiredNotChecked, ['SERVICE_SECRET', 'SIGNING_SECRET'])
  assert.equal(normalizeWorkersSnapshot([{ scriptName: 'other', secrets: ['A_SECRET'] }]).get('other').secrets.has('A_SECRET'), true)
})

test('parsers read every wrangler config and workflow in the repository', () => {
  const contract = JSON.parse(readFileSync(join(root, CONTRACT_PATH), 'utf8'))
  for (const target of contract.targets.filter(item => item.kind === 'worker')) {
    const config = target.paths.find(path => /wrangler[^/]*\.toml$/.test(path))
    if (config) assert.doesNotThrow(() => parseToml(readFileSync(join(root, config), 'utf8')), config)
  }
  const workflow = parseYaml(readFileSync(join(root, '.github/workflows/publish-packages.yml'), 'utf8'))
  assert.ok(workflow.jobs.publish)
  const { fields, dynamic } = envTypeFields('export type Env = {\n  /** Origins. */\n  UI_ORIGINS: string;\n  HYPERDRIVE?: { connectionString: string };\n  TOKEN?: SecretStoreBinding | string;\n  [key: `PROBE_${string}_URL`]: string | undefined;\n};\n')
  assert.deepEqual(fields.map(field => [field.name, field.kind, field.optional]), [['UI_ORIGINS', 'string', false], ['HYPERDRIVE', 'binding', true], ['TOKEN', 'secret-store', true]])
  assert.deepEqual(dynamic, ['PROBE_*_URL'])
  assert.equal(isSecretName('RUN_SECRET_BIND'), false)
  assert.equal(isSecretName('SPINE_FABRIC_OBJECT_ACCESS_KEY_ID'), false)
  assert.equal(isSecretName('DESCOPE_HOST_KEY_DEVIN'), true)
  assert.ok(referencedNames(contract).has('JWKS_URL'), 'alias keys are referenced names')
})
