import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseToml, TomlError } from '../tools/worker-deploy/toml.mjs'
import {
  configHazards, declaredBindingNames, declaredCrons, declaredMigrations, declaredRoutes, findMisplacedKeys,
  loadWranglerConfig, parseJsonc, parseWranglerConfig, pendingMigrations, selectBlock, workerBlocks,
} from '../tools/worker-deploy/wrangler-config.mjs'
import { inspectSource, normalizeRepository, parsePorcelain } from '../tools/worker-deploy/source.mjs'
import { createCloudflareClient, sameTraffic } from '../tools/worker-deploy/cloudflare.mjs'
import { redact, resolveWrangler, secretValues } from '../tools/worker-deploy/process.mjs'
import { loadSettings, validateSettings } from '../tools/worker-deploy/settings.mjs'
import { EXIT, fitBytes, run, versionMessage } from '../tools/worker-deploy/deploy.mjs'

const repoRoot = new URL('..', import.meta.url).pathname.replace(/\/$/, '')
const SHA = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0'
const OLD = '11111111-1111-4111-8111-111111111111'
const OLDER = '22222222-2222-4222-8222-222222222222'
const NEW = '33333333-3333-4333-8333-333333333333'
const TOKEN = 'cf-token-value-never-printed-0123456789'
const ACCOUNT = '0123456789abcdef0123456789abcdef'

const toml = text => parseWranglerConfig(text, 'services/demo/wrangler.toml')

// ---------------------------------------------------------------------------------------------
// TOML and JSONC

test('TOML parser reads the constructs Wrangler configs use', () => {
  const { value } = parseToml([
    'name = "demo" # comment',
    'compatibility_flags = ["nodejs_compat",',
    '  "other", # trailing comment',
    ']',
    'routes = [{ pattern = "a.example.com", custom_domain = true }]',
    '"quoted.key" = 1',
    'limits.cpu_ms = 50_000',
    'flag = true',
    'ratio = 0.5',
    'text = "tab\\tunicode\\u00e9"',
    "path = 'C:\\raw'",
    'block = """',
    'first',
    '  second \\',
    '    joined"""',
    '[vars]',
    'NAME = "x"',
    '[[d1_databases]]',
    'binding = "DB"',
    '[[d1_databases]]',
    'binding = "DB2"',
    '[env.prod]',
    'name = "demo-live"',
    '[[env.prod.d1_databases]]',
    'binding = "DB"',
  ].join('\n'))
  assert.equal(value.name, 'demo')
  assert.deepEqual(value.compatibility_flags, ['nodejs_compat', 'other'])
  assert.deepEqual(value.routes, [{ pattern: 'a.example.com', custom_domain: true }])
  assert.equal(value['quoted.key'], 1)
  assert.equal(value.limits.cpu_ms, 50000)
  assert.equal(value.flag, true)
  assert.equal(value.ratio, 0.5)
  assert.equal(value.text, 'tab\tunicodeé')
  assert.equal(value.path, 'C:\\raw')
  assert.equal(value.block, 'first\n  second joined')
  assert.deepEqual(value.d1_databases.map(entry => entry.binding), ['DB', 'DB2'])
  assert.equal(value.env.prod.name, 'demo-live')
  assert.deepEqual(value.env.prod.d1_databases, [{ binding: 'DB' }])
})

test('TOML parser rejects redefinitions the way Wrangler does', () => {
  for (const source of [
    '[a]\nx = 1\n[a]\ny = 2',
    'a = 1\na = 2',
    'a = { b = 1 }\na.c = 2',
    '[a.b]\nc = 1\n[a]\nb.d = 2',
    'a = [1]\n[[a]]\nb = 1',
    'a = "unterminated',
    'a = 1 b = 2',
  ]) {
    assert.throws(() => parseToml(source), TomlError, source)
  }
})

test('TOML parser records the table each statement-level key belongs to', () => {
  const { assignments } = parseToml('name = "top"\n[observability.traces]\nenabled = true\nname = "lost"\n[[d1_databases]]\nname = "binding-name"')
  assert.deepEqual(assignments.map(entry => [entry.line, entry.table.join('.'), entry.tableKind, entry.key.join('.')]), [
    [1, '', 'root', 'name'],
    [3, 'observability.traces', 'table', 'enabled'],
    [4, 'observability.traces', 'table', 'name'],
    [6, 'd1_databases', 'array', 'name'],
  ])
})

test('JSONC configs may carry comments and trailing commas', () => {
  const value = parseJsonc('{\n  // comment\n  "name": "demo", /* block */\n  "url": "https://x//y",\n  "list": [1, 2,],\n}\n')
  assert.deepEqual(value, { name: 'demo', url: 'https://x//y', list: [1, 2] })
})

test('every Wrangler config in the repository parses', () => {
  const files = execFileSync('git', ['-C', repoRoot, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(file => /(^|\/)wrangler\.(toml|jsonc?)$/.test(file))
  assert(files.length >= 40, `expected the repository's Wrangler configs, found ${files.length}`)
  for (const file of files) {
    const config = loadWranglerConfig(join(repoRoot, file), file)
    assert.equal(typeof config.raw, 'object', file)
    assert.ok(workerBlocks(config.raw).length >= 1, file)
  }
})

// ---------------------------------------------------------------------------------------------
// Worker resolution and configuration hazards

test('Worker names resolve like Wrangler 4: env.name, otherwise <top-level>-<env>', () => {
  const config = toml('name = "svc-dev"\nmain = "src/index.ts"\n[env.prod]\nname = "svc"\n[env.staging]\nmain = "x.ts"')
  assert.deepEqual(workerBlocks(config.raw), [{ env: null, name: 'svc-dev' }, { env: 'prod', name: 'svc' }, { env: 'staging', name: 'svc-dev-staging' }])
  assert.equal(selectBlock(config, { env: 'prod' }).workerName, 'svc')
  assert.equal(selectBlock(config, { topLevel: true }).workerName, 'svc-dev')
})

test('env selection must be explicit, and unknown envs are refused', () => {
  const withEnvs = toml('name = "svc-dev"\n[env.prod]\nname = "svc"')
  assert.match(selectBlock(withEnvs, {}).errors.join(), /declares env blocks \(prod\).*--top-level/)
  assert.match(selectBlock(withEnvs, { env: 'production' }).errors.join(), /no \[env\.production\] block\. Available: prod/)
  assert.match(selectBlock(withEnvs, { env: 'prod', topLevel: true }).errors.join(), /either --env/)
  const withoutEnvs = toml('name = "svc"')
  assert.deepEqual(selectBlock(withoutEnvs, {}).errors, [])
  // Wrangler would only warn here and deploy a new Worker named "svc-prod".
  assert.match(selectBlock(withoutEnvs, { env: 'prod' }).errors.join(), /unintended Worker named "svc-prod"/)
})

test('a name or main below a table header is reported with its line', () => {
  // The shape of services/capability/wrangler.toml on main.
  const config = toml('[observability]\nenabled = true\n[observability.traces]\nenabled = true\nname = "spineworkspace-capability-worker"\nmain = "src/index.ts"\ncompatibility_date = "2024-09-23"\n[vars]\nname = "a var called name is fine"\n[[durable_objects.bindings]]\nname = "DO"\nclass_name = "Thing"\n[env.test]\nname = "capability-test"')
  assert.deepEqual(findMisplacedKeys(config), [
    { line: 5, key: 'name', table: '[observability.traces]' },
    { line: 6, key: 'main', table: '[observability.traces]' },
    { line: 7, key: 'compatibility_date', table: '[observability.traces]' },
  ])
  assert.equal(workerBlocks(config.raw)[0].name, null)
  const hazards = configHazards(config)
  assert.equal(hazards.filter(hazard => hazard.id === 'misplaced-key').length, 3)
  assert.match(hazards[0].message, /wrangler\.toml:5: "name" sits after the table header \[observability\.traces\]/)
})

test('a top-level name equal to a production Worker name is refused while env blocks exist', () => {
  const productionReuse = toml('name = "svc"\n[env.test]\nname = "svc-test"\n[env.prod]\nname = "svc"')
  const ids = configHazards(productionReuse, { productionEnvironments: ['prod', 'production'] }).map(hazard => hazard.id)
  assert.deepEqual(ids, ['top-level-name-reused'])
  // A top level that repeats the dev Worker only reaches dev; it is not refused.
  const devReuse = toml('name = "svc-dev"\n[env.dev]\nname = "svc-dev"\n[env.prod]\nname = "svc"')
  assert.deepEqual(configHazards(devReuse, { productionEnvironments: ['prod', 'production'] }), [])
  // Without env blocks the top level simply is the Worker.
  assert.deepEqual(configHazards(toml('name = "svc"')), [])
})

test('two env blocks resolving to the same Worker are refused', () => {
  const config = toml('name = "loader-dev"\n[env.prod]\nname = "loader"\n[env.production]\nname = "loader"')
  assert.deepEqual(configHazards(config).map(hazard => hazard.id), ['duplicate-worker-name'])
  assert.deepEqual(configHazards(toml('name = "x"\nlegacy_env = false\n[env.prod]\nname = "y"')).map(hazard => hazard.id), ['service-environments'])
})

test('routes, crons and migrations inherit; bindings and vars do not', () => {
  const config = toml([
    'name = "svc-dev"',
    'routes = [{ pattern = "svc.example.com", custom_domain = true }, "example.com/api/*"]',
    '[triggers]',
    'crons = ["*/5 * * * *"]',
    '[[migrations]]',
    'tag = "v1"',
    'new_classes = ["Room"]',
    '[vars]',
    'TOP = "1"',
    '[env.prod]',
    'name = "svc"',
    '[env.prod.vars]',
    'LEVEL = "prod"',
    '[[env.prod.kv_namespaces]]',
    'binding = "CACHE"',
    'id = "kv"',
    '[env.prod.durable_objects]',
    'bindings = [{ name = "ROOM", class_name = "Room" }]',
    '[[env.prod.queues.producers]]',
    'binding = "EVENTS"',
    'queue = "events"',
    '[env.prod.ai]',
    'binding = "AI"',
    '[[env.prod.services]]',
    'binding = "PIPELINE"',
    'service = "pipeline"',
    '[env.other]',
    'routes = []',
  ].join('\n'))
  const prod = selectBlock(config, { env: 'prod' })
  assert.deepEqual(declaredRoutes(config.raw, prod), [
    { pattern: 'svc.example.com', customDomain: true, zoneId: null, zoneName: null },
    { pattern: 'example.com/api/*', customDomain: false, zoneId: null, zoneName: null },
  ])
  assert.deepEqual(declaredRoutes(config.raw, selectBlock(config, { env: 'other' })), [])
  assert.deepEqual(declaredCrons(config.raw, prod), ['*/5 * * * *'])
  assert.deepEqual(declaredMigrations(config.raw, prod).map(step => step.tag), ['v1'])
  assert.deepEqual([...declaredBindingNames(config.raw, prod)].sort(), ['AI', 'CACHE', 'EVENTS', 'LEVEL', 'PIPELINE', 'ROOM'])
  assert.deepEqual([...declaredBindingNames(config.raw, selectBlock(config, { topLevel: true }))], ['TOP'])
})

test('Durable Object migrations are compared with the live tag the way wrangler does', () => {
  const steps = [{ tag: 'v1', new_classes: ['A'] }, { tag: 'v2', deleted_classes: ['A'] }]
  assert.equal(pendingMigrations([], 'v1').state, 'none')
  assert.equal(pendingMigrations(steps, 'v2').state, 'in-sync')
  assert.deepEqual(pendingMigrations(steps, 'v1'), { state: 'pending', steps: [steps[1]] })
  assert.equal(pendingMigrations(steps, 'v9').state, 'live-tag-not-in-config')
  assert.equal(pendingMigrations(steps, null).state, 'all')
})

// ---------------------------------------------------------------------------------------------
// Source repository checks

test('remote URLs normalise across SSH, HTTPS and shorthand forms', () => {
  const expected = 'github.com/spineorg/spineworkspace-live-1'
  for (const url of [
    'git@github.com:Spineorg/spineworkspace-live-1.git',
    'git@github.com:Spineorg/spineworkspace-live-1',
    'ssh://git@github.com/Spineorg/spineworkspace-live-1.git',
    'ssh://git@github.com:22/Spineorg/spineworkspace-live-1.git',
    'https://github.com/Spineorg/spineworkspace-live-1',
    'https://github.com/spineorg/SpineWorkspace-Live-1.git/',
    'https://x-access-token:secret-value@github.com/Spineorg/spineworkspace-live-1.git',
    'git+https://github.com/Spineorg/spineworkspace-live-1.git',
    'github:Spineorg/spineworkspace-live-1',
  ]) {
    assert.equal(normalizeRepository(url)?.key, expected, url)
  }
  const withToken = normalizeRepository('https://x-access-token:secret-value@github.com/Spineorg/spineworkspace-live-1.git')
  assert(!JSON.stringify(withToken).includes('secret-value'))
  assert.equal(normalizeRepository('git@bitbucket.org:iworg/spineworkspace-live-1.git').key, 'bitbucket.org/iworg/spineworkspace-live-1')
  assert.notEqual(normalizeRepository('git@github.com:Spineorg/spineworkspace-live.git').key, expected)
  for (const bad of ['', 'not a url', 'https://github.com/only-owner', 'file:///tmp/repo']) assert.equal(normalizeRepository(bad), null, bad)
})

test('porcelain status parsing keeps rename sources out of the path list', () => {
  assert.deepEqual(parsePorcelain(' M a.txt\0R  new.txt\0old.txt\0?? release/workers/x/r.json\0'), [
    { status: ' M', path: 'a.txt' },
    { status: 'R ', path: 'new.txt' },
    { status: '??', path: 'release/workers/x/r.json' },
  ])
})

const settingsFixture = () => JSON.parse(readFileSync(join(repoRoot, 'infra/deploy/workers.json'), 'utf8'))
const authority = normalizeRepository('github:Spineorg/spineworkspace-live-1')

function gitState(overrides = {}) {
  return {
    remoteUrl: 'git@github.com:Spineorg/spineworkspace-live-1.git',
    status: '',
    branch: 'main',
    head: SHA,
    remoteTip: SHA,
    contained: true,
    behind: 0,
    subject: 'feat(knowledge): redeploy',
    fetchFails: false,
    ...overrides,
  }
}

function gitResponder(state) {
  const ok = stdout => ({ code: 0, stdout: `${stdout}\n`, stderr: '' })
  return args => {
    const [sub, ...rest] = args.slice(2) // drop "-C <root>"
    switch (sub) {
      case 'remote': return state.remoteUrl ? ok(state.remoteUrl) : { code: 2, stdout: '', stderr: 'error: No such remote' }
      case 'status': return { code: 0, stdout: state.status, stderr: '' }
      case 'symbolic-ref': return state.branch ? ok(state.branch) : { code: 1, stdout: '', stderr: '' }
      case 'rev-parse':
        if (rest[1].startsWith('HEAD')) return ok(state.head)
        return state.remoteTip ? ok(state.remoteTip) : { code: 128, stdout: '', stderr: 'unknown revision' }
      case 'log': return ok(state.subject)
      case 'fetch': return state.fetchFails ? { code: 128, stdout: '', stderr: 'fatal: unable to access' } : ok('')
      case 'merge-base': return { code: state.contained ? 0 : 1, stdout: '', stderr: '' }
      case 'rev-list': return ok(String(state.behind))
      default: throw new Error(`unexpected git ${args.join(' ')}`)
    }
  }
}

const sourceFor = (state, extra = {}) => inspectSource({
  runner: async (command, args) => gitResponder(state)(args),
  root: '/repo',
  settings: settingsFixture(),
  authority,
  ...extra,
})
const failed = result => result.checks.filter(entry => !entry.ok).map(entry => entry.id)

test('a clean, pushed commit from the release authority passes every source check', async () => {
  const result = await sourceFor(gitState())
  assert.deepEqual(failed(result), [])
  assert.equal(result.source.commit, SHA)
  assert.equal(result.source.shortCommit, SHA.slice(0, 12))
  assert.equal(result.source.branch, 'main')
  assert.equal(result.source.behindRemoteTip, 0)
})

test('a dirty tree is refused, but the tool’s own release records are not dirt', async () => {
  assert.deepEqual(failed(await sourceFor(gitState({ status: ' M services/knowledge/src/index.ts\0' }))), ['clean-tree'])
  assert.deepEqual(failed(await sourceFor(gitState({ status: '?? scratch.txt\0' }))), ['clean-tree'])
  assert.deepEqual(failed(await sourceFor(gitState({ status: '?? release/workers/spineworkspace-knowledge/20261218T120000Z-deploy-a1b2c3d4e5f6.json\0' }))), [])
})

test('origin must be the release-authority repository read from configuration', async () => {
  const result = await sourceFor(gitState({ remoteUrl: 'git@github.com:SpineInnovTech/spineworkspace-live.git' }))
  assert.deepEqual(failed(result), ['release-authority'])
  assert.match(result.checks.find(entry => entry.id === 'release-authority').message, /config\/infrastructure\/estate\.json → releaseAuthority/)
  assert.deepEqual(failed(await sourceFor(gitState({ remoteUrl: 'https://github.com/Spineorg/spineworkspace-live-1' }))), [])
  assert.deepEqual(failed(await sourceFor(gitState({ remoteUrl: null }))), ['release-authority'])
})

test('HEAD must be on the remote branch it claims, and that branch must be a release branch', async () => {
  assert.deepEqual(failed(await sourceFor(gitState({ contained: false }))), ['head-on-remote'])
  assert.deepEqual(failed(await sourceFor(gitState({ remoteTip: null }))), ['head-on-remote'])
  assert.deepEqual(failed(await sourceFor(gitState({ fetchFails: true }))), ['head-on-remote'])
  assert.deepEqual(failed(await sourceFor(gitState({ branch: 'feat/x' }))), ['branch'])
  assert.deepEqual(failed(await sourceFor(gitState(), { branch: 'release' })), ['branch'])
  const behind = await sourceFor(gitState({ remoteTip: 'f'.repeat(40), behind: 3 }))
  assert.deepEqual(failed(behind), [])
  assert.match(behind.warnings.join(), /3 commit\(s\) behind origin\/main/)
})

test('a detached HEAD needs the branch named by --branch or by GitHub Actions', async () => {
  assert.deepEqual(failed(await sourceFor(gitState({ branch: null }))), ['branch'])
  assert.deepEqual(failed(await sourceFor(gitState({ branch: null }), { branch: 'main' })), [])
  const ci = await sourceFor(gitState({ branch: null }), { env: { GITHUB_ACTIONS: 'true', GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'main', GITHUB_REPOSITORY: 'Spineorg/spineworkspace-live-1', GITHUB_SHA: SHA } })
  assert.deepEqual(failed(ci), [])
  const wrongRepo = await sourceFor(gitState(), { env: { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'SpineInnovTech/spineworkspace-live', GITHUB_SHA: 'b'.repeat(40) } })
  assert.deepEqual(failed(wrongRepo), ['ci-repository', 'ci-commit'])
})

// ---------------------------------------------------------------------------------------------
// Settings, clients and helpers

test('settings come from infra/deploy/workers.json and the release authority from estate.json', () => {
  const { settings, authority: loaded } = loadSettings(repoRoot)
  assert.equal(settings.releaseAuthority.file, 'config/infrastructure/estate.json')
  const estate = JSON.parse(readFileSync(join(repoRoot, 'config/infrastructure/estate.json'), 'utf8'))
  assert.equal(loaded.key, normalizeRepository(estate.releaseAuthority).key)
  assert.deepEqual(validateSettings(settings), [])
  assert(validateSettings({ ...settings, remote: '' }).length > 0)
  assert(validateSettings({ ...settings, recordDirectory: '../outside' }).length > 0)
  assert(validateSettings({ ...settings, workers: { 'spineworkspace-x': { healthProbe: { url: 'http://insecure.example.com/health' } } } }).length > 0)
  // The tool itself carries no repository identity.
  for (const file of ['deploy.mjs', 'source.mjs', 'settings.mjs', 'wrangler-config.mjs', 'cloudflare.mjs', 'process.mjs']) {
    assert.doesNotMatch(readFileSync(join(repoRoot, 'tools/worker-deploy', file), 'utf8'), /Spineorg|SpineInnovTech|spineworkspace-live/i, file)
  }
})

test('the Cloudflare client reads with a bearer token, follows pages and never echoes the token', async () => {
  const requests = []
  const responses = {
    '/accounts/acct/workers/scripts/svc/deployments': { status: 200, body: { success: true, result: { deployments: [{ id: 'd1', versions: [{ version_id: OLD, percentage: 100 }] }] } } },
    '/accounts/acct/workers/scripts/missing/deployments': { status: 404, body: { success: false, errors: [{ code: 10007, message: 'This Worker does not exist on your account.' }] } },
    '/accounts/acct/workers/domains?service=svc': { status: 200, body: { success: true, result: [{ hostname: 'a.example.com', service: 'svc' }], result_info: { page: 1, per_page: 1, count: 1, total_count: 2 } } },
    '/accounts/acct/workers/domains?service=svc&page=2': { status: 200, body: { success: true, result: [{ hostname: 'b.example.com', service: 'svc' }], result_info: { page: 2, per_page: 1, count: 1, total_count: 2 } } },
    '/zones/z1/workers/routes': { status: 403, body: { success: false, errors: [{ code: 10000, message: 'Authentication error' }] } },
  }
  const fetch = async (url, init) => {
    const key = `${url.pathname.replace('/client/v4', '')}${url.search}`
    requests.push({ key, authorization: init.headers.authorization })
    const response = responses[key]
    if (!response) throw new Error(`unexpected ${key}`)
    return { ok: response.status < 400, status: response.status, json: async () => response.body }
  }
  const client = createCloudflareClient({ accountId: 'acct', token: TOKEN, fetch })
  assert.deepEqual((await client.getDeployments('svc'))[0].versions, [{ version_id: OLD, percentage: 100 }])
  assert.equal(await client.getDeployments('missing'), null)
  assert.deepEqual((await client.listWorkerDomains({ service: 'svc' })).map(entry => entry.hostname), ['a.example.com', 'b.example.com'])
  await assert.rejects(client.listZoneRoutes('z1'), error => error.status === 403 && !error.message.includes(TOKEN) && /10000 Authentication error/.test(error.message))
  assert(requests.every(entry => entry.authorization === `Bearer ${TOKEN}`))
})

test('helpers: traffic comparison, message limits, redaction and wrangler resolution', () => {
  assert(sameTraffic([{ versionId: OLD, percentage: 60 }, { versionId: OLDER, percentage: 40 }], [{ versionId: OLDER, percentage: 40 }, { versionId: OLD, percentage: 60 }]))
  assert(!sameTraffic([{ versionId: OLD, percentage: 100 }], [{ versionId: NEW, percentage: 100 }]))
  const long = fitBytes('é'.repeat(800))
  assert(Buffer.byteLength(long) <= 1000 && long.endsWith('…'))
  const message = versionMessage({ repository: 'Spineorg/spineworkspace-live-1', branch: 'main', commit: SHA }, 'x'.repeat(2000))
  assert(message.startsWith(`Spineorg/spineworkspace-live-1@main ${SHA}: xxx`) && Buffer.byteLength(message) <= 1000)
  const values = secretValues({ CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: 'acct-id-not-secret', SHORT_TOKEN: 'abc' })
  assert.deepEqual(values, [TOKEN])
  assert.equal(redact(`token ${TOKEN} url https://user:pw@github.com/o/r`, values), 'token [REDACTED] url https://[REDACTED]@github.com/o/r')
  const root = '/repo'
  const nearest = resolveWrangler({ root, configDir: '/repo/services/knowledge', version: '4.76.0', exists: path => path === '/repo/services/knowledge/node_modules/.bin/wrangler' })
  assert.equal(nearest.source, 'services/knowledge/node_modules/.bin/wrangler')
  const fallback = resolveWrangler({ root, configDir: '/repo/services/knowledge', version: '4.76.0', exists: () => false })
  assert.deepEqual([fallback.command, ...fallback.args], ['npx', '--yes', 'wrangler@4.76.0'])
})

// ---------------------------------------------------------------------------------------------
// End-to-end deploy and rollback with fakes

const DEMO_CONFIG = `name = "spineworkspace-demo-dev"
main = "src/index.ts"
compatibility_date = "2024-09-23"

[vars]
ENVIRONMENT = "development"

[env.prod]
name = "spineworkspace-demo"
routes = [{ pattern = "demo.example.com", custom_domain = true }]

[env.prod.vars]
ENVIRONMENT = "production"

[[env.prod.kv_namespaces]]
binding = "CACHE"
id = "kv-id"
`

function makeRepo({ healthProbe = true, config = DEMO_CONFIG } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'deploy-worker-test-'))
  const settings = settingsFixture()
  settings.workers = healthProbe ? { 'spineworkspace-demo': { healthProbe: { url: 'https://demo.example.com/health', attempts: 2 } } } : {}
  const files = {
    'infra/deploy/workers.json': `${JSON.stringify(settings, null, 2)}\n`,
    'config/infrastructure/estate.json': JSON.stringify({ releaseAuthority: 'github:Spineorg/spineworkspace-live-1' }),
    [settings.cloudflareAccountSnapshot]: JSON.stringify({ accountId: ACCOUNT }),
    'package.json': JSON.stringify({ packageManager: 'pnpm@9.15.9' }),
    'services/demo/wrangler.toml': config,
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

function makeWorld(overrides = {}) {
  const world = {
    git: gitState(overrides.git),
    active: [{ versionId: OLD, percentage: 100 }],
    history: [[{ versionId: OLDER, percentage: 100 }]],
    exists: true,
    domains: [{ hostname: 'demo.example.com', service: 'spineworkspace-demo' }],
    liveBindings: [{ name: 'ENVIRONMENT', type: 'plain_text' }, { name: 'CACHE', type: 'kv_namespace' }, { name: 'API_KEY', type: 'secret_text' }],
    migrationTag: null,
    schedules: [],
    dryRunName: 'spineworkspace-demo',
    uploadFails: false,
    deployMovesTraffic: true,
    rollbackMovesTraffic: true,
    health: [200],
    echoToken: false,
    calls: [],
    events: [],
    ...overrides,
  }
  world.git = gitState(overrides.git)
  return world
}

function fakeRunner(world, root) {
  const respond = fakeResponder(world, root)
  // Like the real runner, stream output to onOutput (used by --verbose).
  return async (command, args, options = {}) => {
    const result = await respond(command, args, options)
    options.onOutput?.(`${result.stdout}${result.stderr}`)
    return result
  }
}

function fakeResponder(world, root) {
  return async (command, args, options = {}) => {
    world.calls.push({ command, args, env: options.env })
    if (command === 'git') {
      if (args[2] === 'ls-files') return { code: 0, stdout: 'services/demo/wrangler.toml\0', stderr: '' }
      return gitResponder(world.git)(args)
    }
    assert.equal(command, 'npx', 'wrangler resolves to the pinned npx fallback in the fixture repository')
    assert.deepEqual(args.slice(0, 2), ['--yes', 'wrangler@4.76.0'])
    assert.equal(options.env.CLOUDFLARE_ENV, undefined)
    const wranglerArgs = args.slice(2)
    const output = entries => writeFileSync(options.env.WRANGLER_OUTPUT_FILE_PATH, entries.map(entry => JSON.stringify(entry)).join('\n'))
    const session = { type: 'wrangler-session', version: 1, wrangler_version: '4.76.0' }
    const echo = world.echoToken ? `debug token=${TOKEN}\n` : ''
    if (wranglerArgs[0] === 'deploy') {
      assert(wranglerArgs.includes('--dry-run') && wranglerArgs.includes('--outdir'))
      world.events.push('dry-run')
      output([session, { type: 'deploy', worker_name: world.dryRunName, version_id: null }])
      return { code: 0, stdout: `${echo}--dry-run: exiting now.\n`, stderr: '' }
    }
    if (wranglerArgs[0] === 'versions' && wranglerArgs[1] === 'upload') {
      world.events.push('upload')
      world.recordAtUpload = readdirSync(join(root, 'release/workers/spineworkspace-demo')).map(file => JSON.parse(readFileSync(join(root, 'release/workers/spineworkspace-demo', file), 'utf8')))
      if (world.uploadFails) return { code: 1, stdout: '', stderr: 'upload error' }
      output([session, { type: 'version-upload', worker_name: 'spineworkspace-demo', version_id: NEW, preview_url: null }])
      return { code: 0, stdout: echo, stderr: '' }
    }
    if (wranglerArgs[0] === 'versions' && wranglerArgs[1] === 'deploy') {
      const specs = wranglerArgs.slice(2, wranglerArgs.indexOf('--name'))
      const rollback = specs.some(spec => !spec.startsWith(NEW))
      world.events.push(rollback ? `rollback ${specs.join(' ')}` : `deploy ${specs.join(' ')}`)
      assert(wranglerArgs.includes('--yes'))
      const moves = rollback ? world.rollbackMovesTraffic : world.deployMovesTraffic
      if (moves) {
        world.history.unshift(world.active)
        world.active = specs.map(spec => { const [versionId, pct] = spec.split('@'); return { versionId, percentage: parseFloat(pct) } })
      }
      output([session, { type: 'version-deploy', worker_name: 'spineworkspace-demo' }])
      return { code: moves ? 0 : 1, stdout: '', stderr: moves ? '' : 'deploy error' }
    }
    throw new Error(`unexpected wrangler ${wranglerArgs.join(' ')}`)
  }
}

function fakeCloudflare(world) {
  const deployment = (versions, index) => ({ id: `deployment-${index}`, source: 'wrangler', created_on: '2026-12-01T00:00:00Z', versions: versions.map(entry => ({ version_id: entry.versionId, percentage: entry.percentage })) })
  return {
    async getDeployments() { return world.exists ? [world.active, ...world.history].map(deployment) : null },
    async getVersion(name, versionId) {
      if (![OLD, OLDER, NEW].includes(versionId)) return null
      return { id: versionId, resources: { bindings: world.liveBindings } }
    },
    async getScript(name) { return { id: name, migration_tag: world.migrationTag } },
    async getSchedules() { return world.schedules.map(cron => ({ cron })) },
    async listWorkerDomains(query) {
      return world.domains.filter(entry => (!query.service || entry.service === query.service) && (!query.hostname || entry.hostname === query.hostname))
    },
    async listZones() { return [{ id: 'zone-1', name: 'example.com' }] },
    async listZoneRoutes() { return [] },
  }
}

async function deploy(world, root, argv, { env = {}, prompt = null } = {}) {
  const stdout = []
  const stderr = []
  const code = await run({
    argv,
    root,
    cwd: root,
    env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_ENV: 'staging', ...env },
    runner: fakeRunner(world, root),
    createCloudflare: credentials => {
      assert.equal(world.forbidCloudflare, undefined, 'must refuse before making a Cloudflare client')
      assert.deepEqual(credentials, { accountId: env.CLOUDFLARE_ACCOUNT_ID ?? ACCOUNT, token: env.CLOUDFLARE_API_TOKEN ?? TOKEN })
      return fakeCloudflare(world)
    },
    fetch: async url => {
      world.events.push(`probe ${url}`)
      const status = world.health.length > 1 ? world.health.shift() : world.health[0]
      return { status, text: async () => 'ok' }
    },
    now: () => new Date('2026-12-18T12:00:00.000Z'),
    sleep: async () => {},
    prompt,
    stdout: { write: text => stdout.push(text) },
    stderr: { write: text => stderr.push(text) },
  })
  const records = existsSync(join(root, 'release/workers/spineworkspace-demo'))
    ? readdirSync(join(root, 'release/workers/spineworkspace-demo')).map(file => ({ file, ...JSON.parse(readFileSync(join(root, 'release/workers/spineworkspace-demo', file), 'utf8')) }))
    : []
  return { code, stdout: stdout.join(''), stderr: stderr.join(''), records }
}

const DEPLOY_ARGS = ['--config', 'services/demo/wrangler.toml', '--env', 'prod', '--message', 'wave 2a redeploy', '--yes']

test('deploy and rollback refuse credentials for an account other than the recorded Cloudflare account', async t => {
  const root = makeRepo()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const env = { CLOUDFLARE_ACCOUNT_ID: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }
  const deployResult = await deploy(makeWorld({ forbidCloudflare: true }), root, DEPLOY_ARGS, { env })
  const rollbackResult = await deploy(makeWorld({ forbidCloudflare: true }), root, ['rollback', '--worker', 'spineworkspace-demo', '--previous', '--yes'], { env })
  for (const result of [deployResult, rollbackResult]) {
    assert.equal(result.code, EXIT.refused)
    assert.match(result.stderr, /does not match the account snapshot/)
    assert.deepEqual(result.records, [])
  }
})

test('a deploy records the previous version, uploads a tagged version, deploys it, reads it back and probes health', async () => {
  const root = makeRepo()
  try {
    const world = makeWorld()
    const result = await deploy(world, root, DEPLOY_ARGS)
    assert.equal(result.code, EXIT.ok, result.stderr)
    assert.deepEqual(world.events, ['dry-run', 'upload', `deploy ${NEW}@100%`, 'probe https://demo.example.com/health'])
    // The previous deployment was on disk before anything was uploaded.
    assert.equal(world.recordAtUpload.length, 1)
    assert.equal(world.recordAtUpload[0].state, 'previous_recorded')
    assert.deepEqual(world.recordAtUpload[0].previous.versions, [{ versionId: OLD, percentage: 100 }])
    const upload = world.calls.find(call => call.args.includes('upload')).args
    assert.equal(upload[upload.indexOf('--tag') + 1], SHA.slice(0, 12))
    assert.equal(upload[upload.indexOf('--message') + 1], `Spineorg/spineworkspace-live-1@main ${SHA}: wave 2a redeploy`)
    assert.deepEqual(upload.slice(upload.indexOf('--env'), upload.indexOf('--env') + 2), ['--env', 'prod'])
    const [record] = result.records
    assert.equal(record.file, `20261218T120000Z-deploy-${SHA.slice(0, 12)}.json`)
    assert.equal(record.version, 'spine-worker-release.v1')
    assert.equal(record.state, 'healthy')
    assert.equal(record.deploymentComplete, true)
    assert.equal(record.reconciled, false)
    assert.deepEqual(record.deployment.readBack.versions, [{ versionId: NEW, percentage: 100 }])
    assert.equal(record.upload.versionId, NEW)
    assert.equal(record.source.commit, SHA)
    assert.equal(record.toolchain.wrangler, '4.76.0')
    assert.equal(record.toolchain.packageManager, 'pnpm@9.15.9')
    assert.match(result.stdout, /"state": "healthy"/)
    for (const text of [result.stdout, result.stderr, JSON.stringify(result.records)]) assert(!text.includes(TOKEN))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('--dry-run runs every check and the wrangler dry run, and changes nothing', async () => {
  const root = makeRepo()
  try {
    const world = makeWorld()
    const result = await deploy(world, root, ['--config', 'services/demo/wrangler.toml', '--env', 'prod', '--dry-run'])
    assert.equal(result.code, EXIT.ok, result.stderr)
    assert.deepEqual(world.events, ['dry-run'])
    assert.deepEqual(result.records, [])
    const plan = JSON.parse(result.stdout)
    assert.equal(plan.state, 'ready')
    assert.equal(plan.plan.worker, 'spineworkspace-demo')
    assert.equal(plan.plan.message.tag, SHA.slice(0, 12))
    assert.deepEqual(plan.plan.routing.declared, [{ kind: 'custom_domain', value: 'demo.example.com', attachedTo: 'spineworkspace-demo', state: 'attached' }])
    // Without credentials a dry run still checks everything local.
    const offline = await deploy(makeWorld(), root, ['--config', 'services/demo/wrangler.toml', '--env', 'prod', '--dry-run'], { env: { CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_ACCOUNT_ID: '' } })
    assert.equal(offline.code, EXIT.ok, offline.stderr)
    assert.match(offline.stderr, /live deployment, domains, bindings and migrations were not checked/)
    // A detached HEAD without --branch is refused, and no version message is invented for it.
    const detached = await deploy(makeWorld({ git: { branch: null } }), root, ['--config', 'services/demo/wrangler.toml', '--env', 'prod', '--dry-run'])
    assert.equal(detached.code, EXIT.refused)
    assert.equal(JSON.parse(detached.stdout).plan.message.version, null)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('refusals leave Cloudflare untouched', async () => {
  const root = makeRepo()
  try {
    const cases = [
      { name: 'dirty tree', world: { git: { status: ' M services/demo/src/index.ts\0' } }, check: /clean-tree/ },
      { name: 'unpushed commit', world: { git: { contained: false } }, check: /head-on-remote/ },
      { name: 'wrong origin', world: { git: { remoteUrl: 'git@github.com:SpineInnovTech/spineworkspace-live.git' } }, check: /release-authority/ },
      { name: 'domain on another Worker', world: { domains: [{ hostname: 'demo.example.com', service: 'spineworkspace-web' }] }, check: /routing: Declared but not attached to spineworkspace-demo: demo\.example\.com \(custom_domain, attached to spineworkspace-web\)/ },
      { name: 'domain not attached', world: { domains: [] }, check: /routing: .*not attached/ },
      { name: 'binding drop', world: { liveBindings: [{ name: 'JWKS_URL', type: 'plain_text' }, { name: 'CACHE', type: 'kv_namespace' }] }, check: /bindings: .*JWKS_URL \(plain_text\)/ },
      { name: 'pending migrations', config: `${DEMO_CONFIG}\n[[migrations]]\ntag = "v1"\nnew_classes = ["Room"]\n[[migrations]]\ntag = "v2"\ndeleted_classes = ["Room"]\n`, world: { migrationTag: 'v1' }, check: /durable-object-migrations: .*1 pending step\(s\) after "v1" \(v2: deleted_classes Room\)/ },
      { name: 'missing Worker', world: { exists: false }, check: /worker-exists: .*no live deployment/ },
      { name: 'wrangler resolves another name', world: { dryRunName: 'spineworkspace-demo-prod' }, check: /wrangler resolves this config to "spineworkspace-demo-prod"/ },
    ]
    for (const entry of cases) {
      const caseRoot = entry.config ? makeRepo({ config: entry.config }) : root
      const world = makeWorld(entry.world)
      const result = await deploy(world, caseRoot, DEPLOY_ARGS)
      assert.equal(result.code, EXIT.refused, `${entry.name}: ${result.stderr}`)
      assert.match(result.stderr, entry.check, entry.name)
      assert.deepEqual(world.events, ['dry-run'], `${entry.name} must not upload or deploy`)
      assert.deepEqual(result.records, [], `${entry.name} must not write a record`)
      if (entry.config) rmSync(caseRoot, { recursive: true, force: true })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('explicit overrides let a reviewed change through, and the plan says what it accepts', async () => {
  const root = makeRepo({ healthProbe: false })
  try {
    const world = makeWorld({ domains: [], liveBindings: [{ name: 'JWKS_URL', type: 'plain_text' }], schedules: ['0 * * * *'] })
    const result = await deploy(world, root, [...DEPLOY_ARGS, '--allow-domain-change', '--allow-binding-drop'])
    assert.equal(result.code, EXIT.ok, result.stderr)
    assert.match(result.stderr, /Allowed by --allow-domain-change; this deploy leaves them as they are live/)
    assert.match(result.stderr, /Cron triggers differ \(live: 0 \* \* \* \*; config: none\)/)
    assert.match(result.stderr, /No health probe is declared/)
    assert.equal(result.records[0].state, 'read_back')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('configuration hazards and missing env selection are refused before any upload', async () => {
  const root = makeRepo({ config: 'name = "spineworkspace-demo"\nmain = "src/index.ts"\n[env.prod]\nname = "spineworkspace-demo"\n' })
  try {
    const world = makeWorld()
    const reused = await deploy(world, root, DEPLOY_ARGS)
    assert.equal(reused.code, EXIT.refused)
    assert.match(reused.stderr, /top-level-name-reused/)
    const missingEnv = await deploy(makeWorld(), root, ['--config', 'services/demo/wrangler.toml', '--yes'])
    assert.equal(missingEnv.code, EXIT.refused)
    assert.match(missingEnv.stderr, /Choose one explicitly with --env <name>, or pass --top-level/)
    assert(!world.events.includes('upload'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a failed read-back rolls back automatically and loudly', async () => {
  const root = makeRepo()
  try {
    const world = makeWorld({ deployMovesTraffic: false })
    world.deployMovesTraffic = false
    // The deploy command fails without moving traffic: nothing to roll back.
    const unchanged = await deploy(world, root, DEPLOY_ARGS)
    assert.equal(unchanged.code, EXIT.refused, unchanged.stderr)
    assert.match(unchanged.stderr, /did not take effect/)
    assert.equal(unchanged.records[0].state, 'failed_unchanged')

    // The deploy moved traffic to something unexpected: restore the recorded deployment.
    const drifted = makeWorld()
    const runner = fakeRunner(drifted, root)
    const rootB = makeRepo()
    const client = fakeCloudflare(drifted)
    let reads = 0
    const result = await run({
      argv: DEPLOY_ARGS, root: rootB, cwd: rootB, env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
      runner: (command, args, options) => runner(command, args, options).then(output => output),
      createCloudflare: () => ({
        ...client,
        async getDeployments(name) {
          const list = await client.getDeployments(name)
          // After the deploy, pretend Cloudflare shows a 50/50 split instead of 100%.
          if (drifted.events.some(event => event.startsWith('deploy')) && !drifted.events.some(event => event.startsWith('rollback'))) {
            reads++
            return [{ id: 'odd', versions: [{ version_id: NEW, percentage: 50 }, { version_id: OLD, percentage: 50 }] }, ...list.slice(1)]
          }
          return list
        },
      }),
      fetch: async () => ({ status: 200, text: async () => '' }),
      now: () => new Date('2026-12-18T12:00:00.000Z'), sleep: async () => {}, prompt: null,
      stdout: { write: () => {} }, stderr: { write: text => drifted.stderrText = `${drifted.stderrText ?? ''}${text}` },
    })
    assert.equal(result, EXIT.rolledBack)
    assert(reads >= 1)
    assert.deepEqual(drifted.events.filter(event => event.startsWith('rollback')), [`rollback ${OLD}@100%`])
    assert.match(drifted.stderrText, /AUTOMATIC ROLLBACK: spineworkspace-demo was restored to 11111111-1111-4111-8111-111111111111@100%/)
    const record = JSON.parse(readFileSync(join(rootB, 'release/workers/spineworkspace-demo', readdirSync(join(rootB, 'release/workers/spineworkspace-demo'))[0]), 'utf8'))
    assert.equal(record.state, 'rolled_back')
    assert.equal(record.rollback.readBack, 'read_back')
    rmSync(rootB, { recursive: true, force: true })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a failing health probe rolls back to the recorded split; a failed rollback asks for manual action', async () => {
  const root = makeRepo()
  try {
    const split = [{ versionId: OLD, percentage: 70 }, { versionId: OLDER, percentage: 30 }]
    const world = makeWorld({ health: [503], active: split })
    const result = await deploy(world, root, DEPLOY_ARGS)
    assert.equal(result.code, EXIT.rolledBack, result.stderr)
    assert.deepEqual(world.active, split)
    assert(world.events.includes(`rollback ${OLD}@70% ${OLDER}@30%`))
    assert.match(result.stderr, /!! AUTOMATIC ROLLBACK: spineworkspace-demo/)
    assert.match(result.stderr, /health probe https:\/\/demo\.example\.com\/health failed \(HTTP 503\) after 2 attempt/)
    assert.equal(result.records[0].state, 'rolled_back')
    assert.equal(result.records[0].health.state, 'observed_failing')

    const rootB = makeRepo()
    const stuck = makeWorld({ health: [500], rollbackMovesTraffic: false })
    const failed = await deploy(stuck, rootB, DEPLOY_ARGS)
    assert.equal(failed.code, EXIT.manualAction)
    assert.match(failed.stderr, /AUTOMATIC ROLLBACK FAILED for spineworkspace-demo\. MANUAL ACTION NEEDED/)
    assert.match(failed.stderr, new RegExp(`rollback --worker spineworkspace-demo --to ${OLD} --yes`))
    assert.equal(failed.records[0].state, 'rollback_failed')
    rmSync(rootB, { recursive: true, force: true })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('an upload failure changes nothing and says so', async () => {
  const root = makeRepo()
  try {
    const world = makeWorld({ uploadFails: true })
    const result = await deploy(world, root, DEPLOY_ARGS)
    assert.equal(result.code, EXIT.refused)
    assert.deepEqual(world.events, ['dry-run', 'upload'])
    assert.equal(result.records[0].state, 'failed_unchanged')
    assert.match(result.stderr, /Live traffic was not changed/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('non-interactive runs need --yes; interactive runs need the Worker name typed', async () => {
  const root = makeRepo()
  try {
    const args = DEPLOY_ARGS.filter(arg => arg !== '--yes')
    const world = makeWorld()
    const refused = await deploy(world, root, args)
    assert.equal(refused.code, EXIT.refused)
    assert.match(refused.stderr, /Pass --yes for a non-interactive run/)
    assert(!world.events.includes('upload'))
    const declined = await deploy(makeWorld(), root, args, { prompt: async () => 'yes' })
    assert.equal(declined.code, EXIT.refused)
    const accepted = makeWorld()
    const confirmed = await deploy(accepted, root, args, { prompt: async () => 'spineworkspace-demo' })
    assert.equal(confirmed.code, EXIT.ok, confirmed.stderr)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('secret values never reach the output, even when wrangler echoes them', async () => {
  const root = makeRepo()
  try {
    const world = makeWorld({ echoToken: true })
    const result = await deploy(world, root, [...DEPLOY_ARGS, '--verbose'])
    assert.equal(result.code, EXIT.ok, result.stderr)
    assert.match(result.stderr, /debug token=\[REDACTED\]/)
    for (const text of [result.stdout, result.stderr, JSON.stringify(result.records)]) assert(!text.includes(TOKEN))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('rollback --previous restores the deployment before the current one; --to checks the version exists', async () => {
  const root = makeRepo({ healthProbe: false })
  try {
    const world = makeWorld({ active: [{ versionId: NEW, percentage: 100 }], history: [[{ versionId: OLD, percentage: 80 }, { versionId: OLDER, percentage: 20 }]] })
    const dry = await deploy(world, root, ['rollback', '--worker', 'spineworkspace-demo', '--previous', '--dry-run'])
    assert.equal(dry.code, EXIT.ok)
    assert.deepEqual(world.events, [])
    const result = await deploy(world, root, ['rollback', '--worker', 'spineworkspace-demo', '--previous', '--message', 'bad release', '--yes'])
    assert.equal(result.code, EXIT.ok, result.stderr)
    assert.deepEqual(world.events, [`rollback ${OLD}@80% ${OLDER}@20%`])
    assert.equal(result.records[0].kind, 'rollback')
    assert.equal(result.records[0].state, 'rolled_back')
    assert.deepEqual(result.records[0].previous.versions, [{ versionId: NEW, percentage: 100 }])
    const again = await deploy(world, root, ['rollback', '--worker', 'spineworkspace-demo', '--to', OLD, '--yes'])
    assert.equal(again.code, EXIT.ok)
    assert.match(again.stderr, /restore  11111111-1111-4111-8111-111111111111@100%/)
    const unknown = await deploy(world, root, ['rollback', '--worker', 'spineworkspace-demo', '--to', '44444444-4444-4444-8444-444444444444', '--yes'])
    assert.equal(unknown.code, EXIT.refused)
    assert.match(unknown.stderr, /has no version 44444444/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('usage errors exit 2 without touching anything', async () => {
  const root = makeRepo()
  try {
    for (const argv of [
      [],
      ['--config', 'services/demo/wrangler.toml', '--no-fetch'],
      ['--config', 'services/demo/wrangler.toml', '--message', '  '],
      ['rollback', '--worker', 'x'],
      ['rollback', '--worker', 'x', '--previous', '--to', OLD],
      ['rollback', '--worker', 'x', '--to', 'not-a-uuid'],
      ['--config', 'services/demo/wrangler.toml', '--unknown'],
      ['rollback', '--worker', 'x', '--previous', '--env', 'prod'],
    ]) {
      const world = makeWorld()
      const result = await deploy(world, root, argv)
      assert.equal(result.code, EXIT.usage, argv.join(' '))
      assert.deepEqual(world.calls, [], argv.join(' '))
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the Cloudflare deploy hook delegates Worker deploys to the traceable tool', () => {
  const hook = readFileSync(join(repoRoot, 'infra/hooks/deploy.sh'), 'utf8')
  assert.match(hook, /\$\{WORKER_CONFIG:\?/)
  assert.match(hook, /set -- --config "\$WORKER_CONFIG" --yes/)
  assert.match(hook, /node tools\/deploy-worker\.mjs "\$@"/)
  assert.doesNotMatch(hook, /npx --yes wrangler deploy/)
  // Without a Worker config the hook fails before running anything.
  const result = spawnSync('/bin/sh', ['infra/hooks/deploy.sh'], { cwd: repoRoot, encoding: 'utf8', env: { PATH: process.env.PATH, RUN_DEPLOY: '1', DEPLOY_TARGET: 'cloudflare' } })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /set WORKER_CONFIG/)
})
