import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  API_BASE, EXPOSURE_KEYS, EXPOSURE_VERSION, SNAPSHOT_DIR, SNAPSHOT_FILES, SNAPSHOT_SOURCE, SNAPSHOT_VERSION, RedactionError, assertPrivateOutputPath,
  assertRedacted, canonicalize, collectSnapshot, compareSnapshots, compareWithRepository, findRedactionViolations,
  formatReport, nameCores, parseWranglerConfig, redact, run, scrubText, serialize, stripJsonc, writeSnapshotFiles,
} from '../tools/cloudflare-snapshot.mjs'

const root = new URL('..', import.meta.url).pathname
const ACCOUNT = '0123456789abcdef0123456789abcdef'
const TOKEN = 'fixture-token-0123456789-must-never-be-printed'
const SUBDOMAIN = 'acmehiddenlabel'
const SENTINEL = {
  plainVar: 'plain-var-value-SENTINEL-alpha',
  jsonVar: 'json-var-value-SENTINEL-bravo',
  secret: 'secret-value-SENTINEL-charlie',
  futureTarget: 'future-binding-target-SENTINEL-delta',
  aiProject: 'aiproject-SENTINEL-echo',
  hyperdriveHost: 'origin-db.sentinel-foxtrot.internal',
  hyperdriveUser: 'sentinel_golf_user',
  hyperdriveDatabase: 'sentinel_hotel_db',
  hyperdrivePassword: 'sentinel-india-password',
  proxiedOrigin: '203.0.113.77',
  proxiedCname: 'origin.sentinel-juliet.example',
  deployer: 'deployer@sentinel-kilo.example',
  deployMessage: 'deploy message SENTINEL-lima',
  dmarcMailbox: 'reports@sentinel-mike.example',
  dnsComment: 'dns comment SENTINEL-november',
  ownerEmail: 'owner@sentinel-oscar.example',
  accountName: 'Account name SENTINEL-papa',
  pagesSecret: 'pages-env-SENTINEL-quebec',
  pagesCommit: 'commit message SENTINEL-romeo',
  credentialUrl: 'postgres://dbuser:SENTINEL-sierra@db.example/x',
}
const A = `/accounts/${ACCOUNT}`
const ok = (result, resultInfo) => ({ status: 200, body: { success: true, errors: [], messages: [], result, ...(resultInfo ? { result_info: resultInfo } : {}) } })
const failure = (status, code, message) => ({ status, body: { success: false, errors: [{ code, message }], messages: [], result: null } })
const keyOf = url => {
  const parsed = new URL(url)
  const params = [...parsed.searchParams].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `${parsed.pathname.replace('/client/v4', '')}${params.length ? `?${new URLSearchParams(params)}` : ''}`
}
const page = (count, extra = {}) => ({ page: 1, per_page: 100, count, total_count: count, total_pages: count ? 1 : 0, ...extra })

const apiSettings = () => ({
  compatibility_date: '2026-07-14', compatibility_flags: ['nodejs_compat'], usage_model: 'standard', placement: { mode: 'smart' },
  tags: ['cf:service=edge-api', 'cf:environment=prod'], tail_consumers: [{ service: 'edge-tail' }], logpush: false,
  bindings: [
    { type: 'plain_text', name: 'PLAIN_VAR', text: SENTINEL.plainVar },
    { type: 'json', name: 'JSON_VAR', json: { nested: SENTINEL.jsonVar } },
    { type: 'secret_text', name: 'API_SECRET', text: SENTINEL.secret },
    { type: 'secret_key', name: 'SIGNING_KEY', algorithm: { name: 'HMAC' }, format: 'raw', key_base64: SENTINEL.secret },
    { type: 'secrets_store_secret', name: 'STORE_SECRET', store_id: 'store-1', secret_name: 'STORE_SECRET_NAME_SENTINEL-tango' },
    { type: 'kv_namespace', name: 'CACHE', namespace_id: 'kv-1' },
    { type: 'd1', name: 'DB', id: 'd1-uuid-1', database_id: 'd1-uuid-1' },
    { type: 'r2_bucket', name: 'BUCKET', bucket_name: 'assets', jurisdiction: 'eu' },
    { type: 'queue', name: 'JOBS', queue_name: 'jobs' },
    { type: 'service', name: 'SITE', service: 'edge-site', environment: 'production', entrypoint: 'Public' },
    { type: 'durable_object_namespace', name: 'ROOMS', class_name: 'Room', namespace_id: 'do-1' },
    { type: 'hyperdrive', name: 'HYPERDRIVE', id: 'hd-1' },
    { type: 'vectorize', name: 'INDEX', index_name: 'docs' },
    { type: 'ai', name: 'AI', project: SENTINEL.aiProject },
    { type: 'analytics_engine', name: 'EVENTS', dataset: 'events' },
    { type: 'workflow', name: 'FLOW', workflow_name: 'flow', class_name: 'Flow' },
    { type: 'future_binding', name: 'FUTURE', target: SENTINEL.futureTarget },
  ],
})

function fixtureApi(overrides = {}) {
  const routes = new Map(Object.entries({
    [`${A}/workers/subdomain`]: ok({ subdomain: SUBDOMAIN }),
    [`${A}/workers/scripts`]: ok([
      { id: 'edge-api', created_on: '2026-10-01T00:00:00Z', modified_on: '2026-12-16T09:00:00Z', compatibility_date: '2026-07-14', usage_model: 'standard', handlers: ['scheduled', 'fetch'], has_assets: false, last_deployed_from: 'wrangler', etag: 'volatile-etag' },
      { id: 'edge-site', created_on: '2026-09-01T00:00:00Z', modified_on: '2026-11-01T00:00:00Z', compatibility_date: '2026-01-01', usage_model: 'standard', handlers: ['fetch'], has_assets: true, last_deployed_from: 'dash' },
    ]),
    [`${A}/workers/scripts/edge-api/settings`]: ok(apiSettings()),
    [`${A}/workers/scripts/edge-api/subdomain`]: ok({ enabled: true, previews_enabled: true }),
    [`${A}/workers/scripts/edge-api/schedules`]: ok({ schedules: [{ cron: '*/5 * * * *', created_on: 'x', modified_on: 'y' }] }),
    [`${A}/workers/scripts/edge-api/deployments`]: ok({ deployments: [
      { id: 'dep-2', source: 'wrangler', strategy: 'percentage', author_email: SENTINEL.deployer, created_on: '2026-12-16T09:00:00Z', annotations: { 'workers/triggered_by': 'upload', 'workers/message': SENTINEL.deployMessage }, versions: [{ version_id: 'v2', percentage: 100 }] },
      { id: 'dep-1', source: 'wrangler', created_on: '2026-12-01T09:00:00Z', annotations: { 'workers/triggered_by': 'upload' } },
    ] }),
    [`${A}/workers/scripts/edge-site/settings`]: ok({ compatibility_date: '2026-01-01', compatibility_flags: [], usage_model: 'standard', placement: {}, tail_consumers: [], bindings: [{ type: 'assets', name: 'ASSETS' }] }),
    [`${A}/workers/scripts/edge-site/subdomain`]: ok({ enabled: false, previews_enabled: true }),
    [`${A}/workers/scripts/edge-site/schedules`]: ok({ schedules: [] }),
    [`${A}/workers/scripts/edge-site/deployments`]: ok({ deployments: [] }),
    [`${A}/workers/domains`]: ok([
      { id: 'dom-2', zone_id: 'zone-1', zone_name: 'example.com', hostname: 'www.example.com', service: 'edge-site', environment: 'production', cert_id: 'cert-2' },
      { id: 'dom-1', zone_id: 'zone-1', zone_name: 'example.com', hostname: 'api.example.com', service: 'edge-api', environment: 'production', cert_id: 'cert-1' },
    ]),
    [`/zones?account.id=${ACCOUNT}&page=1&per_page=50`]: ok([{ id: 'zone-1', name: 'example.com', status: 'active', owner: { email: SENTINEL.ownerEmail }, account: { id: ACCOUNT, name: SENTINEL.accountName } }], page(1, { per_page: 50 })),
    ['/zones/zone-1/workers/routes']: ok([{ id: 'route-1', pattern: 'example.com/api/*', script: 'edge-api' }]),
    ['/zones/zone-1/dns_records?page=1&per_page=100']: ok([
      { id: 'r1', name: 'api.example.com', type: 'A', content: SENTINEL.proxiedOrigin, proxied: true, ttl: 1, comment: SENTINEL.dnsComment, tags: ['owner:SENTINEL-uniform'] },
      { id: 'r2', name: 'origin.example.com', type: 'CNAME', content: SENTINEL.proxiedCname, proxied: true, ttl: 1 },
      { id: 'r3', name: 'svc.example.com', type: 'CNAME', content: `edge-api.${SUBDOMAIN}.workers.dev`, proxied: false, ttl: 300 },
    ], { page: 1, per_page: 100, count: 3, total_count: 5, total_pages: 2 }),
    ['/zones/zone-1/dns_records?page=2&per_page=100']: ok([
      { id: 'r4', name: '_dmarc.example.com', type: 'TXT', content: `"v=DMARC1; p=none; rua=mailto:${SENTINEL.dmarcMailbox}"`, proxied: false, ttl: 3600 },
      { id: 'r5', name: 'example.com', type: 'MX', content: 'mx.mail.example', priority: 10, proxied: false, ttl: 3600 },
    ], { page: 2, per_page: 100, count: 2, total_count: 5, total_pages: 2 }),
    [`${A}/storage/kv/namespaces?page=1&per_page=100`]: ok([{ id: 'kv-1', title: 'cache', supports_url_encoding: true }], page(1)),
    [`${A}/d1/database?page=1&per_page=100`]: ok([{ uuid: 'd1-uuid-1', name: 'main', created_at: '2026-10-01T00:00:00Z', version: 'production', jurisdiction: null, num_tables: 7, file_size: 4096 }], { page: 1, per_page: 100, count: 1, total_count: 1 }),
    [`${A}/r2/buckets?per_page=1000`]: failure(403, 10042, 'Please enable R2 through the Cloudflare Dashboard.'),
    [`${A}/queues?page=1&per_page=100`]: ok([{ queue_id: 'q-1', queue_name: 'jobs', settings: { delivery_delay: 0 }, producers: [{ type: 'worker', script: 'edge-api' }], consumers: [{ type: 'worker', script: 'edge-api', dead_letter_queue: 'jobs-dlq', settings: { batch_size: 10 }, consumer_id: 'c-1' }] }], page(1)),
    [`${A}/hyperdrive/configs?page=1&per_page=100`]: ok([{ id: 'hd-1', name: 'fortress', origin: { host: SENTINEL.hyperdriveHost, port: 5432, database: SENTINEL.hyperdriveDatabase, user: SENTINEL.hyperdriveUser, password: SENTINEL.hyperdrivePassword, scheme: 'postgres' }, caching: { disabled: false } }], page(1)),
    [`${A}/workers/durable_objects/namespaces?page=1&per_page=100`]: ok([{ id: 'do-1', name: 'edge-api_Room', script: 'edge-api', class: 'Room', use_sqlite: true }], { page: 1, per_page: 100, count: 1, total_count: 1 }),
    [`${A}/pages/projects?page=1&per_page=10`]: ok([{
      id: 'p-1', name: 'docs-site', subdomain: 'docs-site.pages.dev', domains: ['docs.example.com', 'docs-site.pages.dev'], production_branch: 'main', created_on: '2026-11-01T00:00:00Z',
      latest_deployment: { id: 'pd-1', created_on: '2026-12-17T08:00:00Z', environment: 'production', url: 'https://abc123.docs-site.pages.dev', deployment_trigger: { metadata: { commit_message: SENTINEL.pagesCommit } } },
      deployment_configs: { production: { env_vars: { SECRET: { type: 'secret_text', value: SENTINEL.pagesSecret }, DATABASE_URL: { type: 'plain_text', value: SENTINEL.credentialUrl } } } },
    }], page(1, { per_page: 10 })),
    ...overrides,
  }))
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method, authorization: init.headers?.authorization })
    const route = routes.get(keyOf(url))
    if (!route) return new Response(JSON.stringify({ success: false, errors: [{ code: 7003, message: `no fixture for ${keyOf(url)}` }] }), { status: 404 })
    return new Response(JSON.stringify(route.body), { status: route.status, headers: { 'content-type': 'application/json' } })
  }
  return { fetchImpl, calls, routes }
}

const noSleep = async () => {}
const snapshotOf = async ({ overrides, at = '2026-12-18T08:00:00.000Z' } = {}) => (await collectSnapshot({
  accountId: ACCOUNT, token: TOKEN, fetchImpl: fixtureApi(overrides).fetchImpl, now: () => new Date(at), sleep: noSleep,
})).documents
const published = documents => SNAPSHOT_FILES.map(file => serialize(documents[file])).join('\n')
const filesUnder = directory => readdirSync(directory, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? filesUnder(join(directory, entry.name)) : [join(directory, entry.name)]))
const EXPOSURE_WORDS = ['workersDevEnabled', 'previewsEnabled', 'previews_enabled', 'workers_dev', 'preview_urls']

test('snapshot keeps names and drops values: vars, secrets, Hyperdrive origin, proxied DNS content, workers.dev subdomain and emails', async () => {
  const documents = await snapshotOf()
  const output = published(documents)
  for (const [label, value] of Object.entries(SENTINEL)) assert(!output.includes(value), `${label} reached the snapshot`)
  assert(!output.includes(SUBDOMAIN), 'the account workers.dev subdomain reached the snapshot')
  assert(!output.includes(TOKEN))
  assert(!output.includes('SENTINEL'))

  for (const file of SNAPSHOT_FILES) {
    assert.equal(documents[file].version, SNAPSHOT_VERSION)
    assert.equal(documents[file].source, SNAPSHOT_SOURCE)
    assert.equal(documents[file].accountId, ACCOUNT)
    assert.equal(documents[file].observedAt, '2026-12-18T08:00:00.000Z')
  }

  const api = documents['workers.json'].workers.find(worker => worker.name === 'edge-api')
  const bindings = Object.fromEntries(api.bindings.map(binding => [binding.name, binding]))
  for (const name of ['PLAIN_VAR', 'JSON_VAR', 'API_SECRET', 'SIGNING_KEY', 'STORE_SECRET', 'AI', 'FUTURE']) assert.deepEqual(Object.keys(bindings[name]).sort(), ['name', 'type'], name)
  assert.deepEqual(bindings.CACHE, { type: 'kv_namespace', name: 'CACHE', namespaceId: 'kv-1' })
  assert.deepEqual(bindings.DB, { type: 'd1', name: 'DB', databaseId: 'd1-uuid-1' })
  assert.deepEqual(bindings.BUCKET, { type: 'r2_bucket', name: 'BUCKET', bucketName: 'assets', jurisdiction: 'eu' })
  assert.deepEqual(bindings.JOBS, { type: 'queue', name: 'JOBS', queueName: 'jobs' })
  assert.deepEqual(bindings.SITE, { type: 'service', name: 'SITE', service: 'edge-site', environment: 'production', entrypoint: 'Public' })
  assert.deepEqual(bindings.ROOMS, { type: 'durable_object_namespace', name: 'ROOMS', className: 'Room', namespaceId: 'do-1' })
  assert.deepEqual(bindings.HYPERDRIVE, { type: 'hyperdrive', name: 'HYPERDRIVE', hyperdriveId: 'hd-1' })
  assert.deepEqual(bindings.INDEX, { type: 'vectorize', name: 'INDEX', indexName: 'docs' })
  assert.deepEqual(bindings.EVENTS, { type: 'analytics_engine', name: 'EVENTS', dataset: 'events' })
  assert.deepEqual(bindings.FLOW, { type: 'workflow', name: 'FLOW', workflowName: 'flow', className: 'Flow' })
  assert.deepEqual(api.latestDeployment, { createdOn: '2026-12-16T09:00:00Z', source: 'wrangler', triggeredBy: 'upload' })
  assert.deepEqual(api.cronTriggers, ['*/5 * * * *'])
  assert.deepEqual(api.handlers, ['fetch', 'scheduled'])
  assert.deepEqual(api.tailConsumers, [{ service: 'edge-tail' }])
  assert.equal(api.placementMode, 'smart')
  const site = documents['workers.json'].workers.find(worker => worker.name === 'edge-site')
  assert.equal(site.latestDeployment, null)

  assert.deepEqual(documents['storage.json'].hyperdrive, [{ id: 'hd-1', name: 'fortress' }])
  assert.deepEqual(documents['storage.json'].r2, { status: 'not_enabled', buckets: [] })
  assert.deepEqual(documents['storage.json'].d1Databases, [{ id: 'd1-uuid-1', name: 'main', createdAt: '2026-10-01T00:00:00Z', version: 'production', jurisdiction: null }])
  assert.deepEqual(documents['storage.json'].queues, [{ id: 'q-1', name: 'jobs', producers: [{ type: 'worker', script: 'edge-api' }], consumers: [{ type: 'worker', script: 'edge-api', deadLetterQueue: 'jobs-dlq' }] }])

  const records = documents['dns.json'].zones[0].records
  assert.equal(records.length, 5, 'both DNS pages are read')
  for (const record of records) assert.deepEqual(Object.keys(record).filter(key => !['name', 'type', 'proxied', 'ttl', 'content', 'priority'].includes(key)), [])
  for (const record of records.filter(item => item.proxied)) assert(!('content' in record), `${record.name} is proxied but kept content`)
  assert.equal(records.find(record => record.name === 'svc.example.com').content, 'edge-api.[workers-subdomain].workers.dev')
  assert.equal(records.find(record => record.type === 'TXT').content, '"v=DMARC1; p=none; rua=mailto:[email-redacted]"')
  assert.equal(records.find(record => record.type === 'MX').priority, 10)

  assert.deepEqual(documents['routing.json'].customDomains.map(domain => domain.hostname), ['api.example.com', 'www.example.com'])
  assert.deepEqual(documents['routing.json'].zones, [{ id: 'zone-1', name: 'example.com', status: 'active', workerRoutes: [{ pattern: 'example.com/api/*', script: 'edge-api' }] }])
  assert.deepEqual(documents['pages.json'].projects, [{ name: 'docs-site', domains: ['docs-site.pages.dev', 'docs.example.com'], productionBranch: 'main', createdOn: '2026-11-01T00:00:00Z', latestDeploymentAt: '2026-12-17T08:00:00Z', latestDeploymentEnvironment: 'production' }])
  assert.deepEqual(findRedactionViolations(documents, { subdomain: SUBDOMAIN, forbiddenValues: [TOKEN] }), [])
})

test('redact is the one allowlist: value bindings keep only their names and unreviewed kinds fail closed', () => {
  assert.deepEqual(redact('binding', { type: 'plain_text', name: 'MODE', text: 'value' }), { type: 'plain_text', name: 'MODE' })
  assert.deepEqual(redact('binding', { type: 'json', name: 'CONFIG', json: { key: 'value' } }), { type: 'json', name: 'CONFIG' })
  assert.deepEqual(redact('binding', { type: 'secret_text', name: 'TOKEN', text: 'value' }), { type: 'secret_text', name: 'TOKEN' })
  assert.deepEqual(redact('binding', { type: 'brand_new_type', name: 'NEW', secret: 'value', target: 'x' }), { type: 'brand_new_type', name: 'NEW' })
  assert.deepEqual(redact('hyperdrive', { id: 'h', name: 'n', origin: { host: 'db.internal', user: 'u', database: 'd' } }), { id: 'h', name: 'n' })
  assert.deepEqual(redact('dnsRecord', { name: 'a.example', type: 'A', content: '198.51.100.1', proxied: true, ttl: 1, comment: 'c' }), { name: 'a.example', type: 'A', proxied: true, ttl: 1 })
  assert.deepEqual(redact('dnsRecord', { name: 'b.example', type: 'A', content: '198.51.100.2', proxied: false, ttl: 300 }), { name: 'b.example', type: 'A', proxied: false, ttl: 300, content: '198.51.100.2' })
  assert.deepEqual(redact('deployment', { created_on: 't', source: 'wrangler', author_email: 'a@b.example', annotations: { 'workers/triggered_by': 'secret', 'workers/message': 'm' } }), { createdOn: 't', source: 'wrangler', triggeredBy: 'secret' })
  assert.throws(() => redact('unreviewed', {}), /No redaction rule/)
  assert.equal(scrubText('postgres://user:pass@db.example:5432/x'), 'postgres://[redacted]@db.example:5432/x')
  assert.equal(scrubText('rua=mailto:a.b@example.org'), 'rua=mailto:[email-redacted]')
  assert.equal(scrubText('svc.acct-1.workers.dev'), 'svc.[workers-subdomain].workers.dev')
  const once = scrubText('https://u:p@x.example svc.acct.workers.dev a@b.example')
  assert.equal(scrubText(once), once, 'scrubbing is idempotent')
})

test('the guard refuses documents that would publish a value, address or credential', () => {
  const header = { version: SNAPSHOT_VERSION, observedAt: '2026-12-18T00:00:00.000Z', source: SNAPSHOT_SOURCE, accountId: ACCOUNT }
  const leaking = {
    'workers.json': { ...header, workers: [{ name: 'w', bindings: [{ type: 'plain_text', name: 'V', text: 'x' }, { type: 'secret_text', name: 'S', hint: 'x' }] }] },
    'dns.json': { ...header, zones: [{ name: 'example.com', records: [{ name: 'a.example.com', type: 'A', proxied: true, ttl: 1, content: '198.51.100.9' }, { name: 'b.example.com', type: 'TXT', proxied: false, ttl: 1, content: 'mailto:x@example.org' }] }] },
    'storage.json': { ...header, hyperdrive: [{ id: 'h', name: 'n', origin: 'db.internal' }] },
    'routing.json': { ...header, customDomains: [{ hostname: `svc.${SUBDOMAIN}.workers.dev` }] },
    'pages.json': { ...header, projects: [{ name: 'p', note: `Bearer ${TOKEN}`, link: 'postgres://u:p@db.example/x' }] },
  }
  const violations = findRedactionViolations(leaking, { subdomain: SUBDOMAIN, forbiddenValues: [TOKEN] })
  for (const pattern of [/field must never be written/, /value binding carries more than its name/, /proxied record carries content/, /contains an email address/, /hyperdrive n: carries more than name and id/, /workers\.dev subdomain/, /workers\.dev account address/, /bearer credential/, /credential used for this run/, /URL credentials/]) {
    assert(violations.some(violation => pattern.test(violation)), `expected a violation matching ${pattern}`)
  }
  for (const violation of violations) for (const value of ['198.51.100.9', 'x@example.org', TOKEN, 'db.internal']) assert(!violation.includes(value), 'violations name paths, not values')
  assert.throws(() => assertRedacted(leaking, { subdomain: SUBDOMAIN }), RedactionError)

  // Exposure flags are refused in repository documents and allowed only in the private exposure document.
  const exposed = { 'workers.json': { ...header, workers: [{ name: 'w', bindings: [], workersDevEnabled: true, previewsEnabled: false }] } }
  assert.deepEqual(findRedactionViolations(exposed).filter(violation => /workersDevEnabled|previewsEnabled/.test(violation)).length, 2)
  assert.deepEqual(findRedactionViolations({ exposure: exposed['workers.json'] }, { allowedKeys: EXPOSURE_KEYS }), [])
})

test('reads are authenticated GET requests only, retried when throttled, and the token is never printed', async () => {
  const api = fixtureApi()
  let throttled = 1
  let slept = 0
  const flaky = async (url, init) => (url.endsWith('/workers/domains') && throttled-- > 0 ? new Response('{}', { status: 429 }) : api.fetchImpl(url, init))
  const { documents } = await collectSnapshot({ accountId: ACCOUNT, token: TOKEN, fetchImpl: flaky, now: () => new Date('2026-12-18T08:00:00Z'), sleep: async () => { slept += 1 } })
  assert.equal(slept, 1)
  assert.equal(documents['routing.json'].customDomains.length, 2)
  assert(api.calls.length > 20)
  for (const call of api.calls) {
    assert.equal(call.method, 'GET')
    assert.equal(call.authorization, `Bearer ${TOKEN}`)
    assert(call.url.startsWith(`${API_BASE}/`))
  }

  const broken = async (url, init) => (url.includes('/dns_records') ? new Response('{}', { status: 500 }) : api.fetchImpl(url, init))
  await assert.rejects(collectSnapshot({ accountId: ACCOUNT, token: TOKEN, fetchImpl: broken, sleep: noSleep }), /dns_records failed \(HTTP 500\)/)
  await assert.rejects(collectSnapshot({ accountId: 'not-an-account', token: TOKEN, fetchImpl: api.fetchImpl, sleep: noSleep }), error => !error.message.includes('not-an-account'))

  const directory = mkdtempSync(join(tmpdir(), 'cloudflare-snapshot-'))
  try {
    const lines = []
    const denied = fixtureApi({ [`${A}/workers/scripts`]: { status: 403, body: { success: false, errors: [{ code: 10000, message: `Authentication error for ${TOKEN}` }] } } })
    const code = await run({ argv: [], env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT }, fetchImpl: denied.fetchImpl, root: directory, sleep: noSleep, stdout: line => lines.push(line), stderr: line => lines.push(line) })
    assert.equal(code, 2)
    assert.match(lines.join('\n'), /workers\/scripts failed \(HTTP 403\)/)
    assert(!lines.join('\n').includes(TOKEN), 'the token must never be printed')

    const missing = []
    assert.equal(await run({ argv: ['--check'], env: {}, root: directory, stdout: line => missing.push(line), stderr: line => missing.push(line) }), 2)
    assert.match(missing.join('\n'), /CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID/)
    assert.equal(await run({ argv: ['--unknown'], root: directory, stdout: () => {}, stderr: () => {} }), 2)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('--check ignores observedAt and reports drift as resource names only', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cloudflare-snapshot-'))
  try {
    writeSnapshotFiles(join(directory, SNAPSHOT_DIR), await snapshotOf({ at: '2026-12-18T08:00:00.000Z' }))
    const check = async overrides => {
      const lines = []
      const code = await run({
        argv: ['--check'], env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT }, fetchImpl: fixtureApi(overrides).fetchImpl, root: directory,
        now: () => new Date('2026-12-19T00:00:00.000Z'), sleep: noSleep, stdout: line => lines.push(line), stderr: line => lines.push(line),
      })
      return { code, output: lines.join('\n') }
    }

    let result = await check()
    assert.equal(result.code, 0, result.output)
    assert.match(result.output, /matches the live account/)

    // Values are never recorded, so a changed var value is not drift and is never printed.
    const settingsKey = `${A}/workers/scripts/edge-api/settings`
    const settings = apiSettings()
    result = await check({ [settingsKey]: ok({ ...settings, bindings: settings.bindings.map(binding => (binding.name === 'PLAIN_VAR' ? { ...binding, text: 'changed-value-SENTINEL-victor' } : binding)) }) })
    assert.equal(result.code, 0, result.output)
    assert(!result.output.includes('SENTINEL'))

    // workers.dev and preview-URL state is exposure: switching it is never repository drift and is never printed.
    result = await check({ [`${A}/workers/scripts/edge-site/subdomain`]: ok({ enabled: true, previews_enabled: false }) })
    assert.equal(result.code, 0, result.output)
    assert(!/edge-site/.test(result.output), 'exposure changes must not be reported outside the private file')

    const dnsPage = fixtureApi().routes.get('/zones/zone-1/dns_records?page=2&per_page=100').body
    result = await check({
      [settingsKey]: ok({ ...settings, bindings: settings.bindings.map(binding => (binding.name === 'PLAIN_VAR' ? { ...binding, name: 'RENAMED_VAR' } : binding)) }),
      ['/zones/zone-1/dns_records?page=2&per_page=100']: ok([...dnsPage.result, { name: 'new.example.com', type: 'TXT', content: 'verification-SENTINEL-whiskey', proxied: false, ttl: 300 }], dnsPage.result_info),
      [`${A}/storage/kv/namespaces?page=1&per_page=100`]: ok([], page(0)),
      [`${A}/workers/scripts/edge-site/subdomain`]: ok({ enabled: false, previews_enabled: false }),
    })
    assert.equal(result.code, 1, result.output)
    assert.match(result.output, /changed\s+workers\.json\s+worker edge-api/)
    assert(!/worker edge-site/.test(result.output), 'an exposure change is not drift')
    assert.match(result.output, /added\s+dns\.json\s+dns example\.com TXT new\.example\.com/)
    assert.match(result.output, /removed\s+storage\.json\s+kv namespace cache/)
    for (const value of ['RENAMED_VAR', 'SENTINEL', TOKEN]) assert(!result.output.includes(value), `${value} must not be printed`)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('compareSnapshots names added, removed and changed resources and ignores observedAt', async () => {
  const before = await snapshotOf({ at: '2026-12-18T08:00:00.000Z' })
  const after = await snapshotOf({ at: '2026-12-20T08:00:00.000Z' })
  assert.deepEqual(compareSnapshots(before, after), [])
  const moved = structuredClone(after)
  moved['routing.json'].customDomains[0].service = 'edge-site'
  moved['storage.json'].hyperdrive.push({ id: 'hd-2', name: 'replica' })
  delete moved['pages.json']
  assert.deepEqual(compareSnapshots(before, moved).map(item => `${item.change} ${item.file} ${item.resource}`), [
    'removed pages.json file pages.json',
    'changed routing.json custom domain api.example.com',
    'added storage.json hyperdrive replica',
  ])
})

test('wrangler names include [env.*] names, derive unnamed environments and ignore binding names', () => {
  const toml = parseWranglerConfig([
    'name = "svc"', 'main = "src/index.ts"', '',
    '[[durable_objects.bindings]]', 'name = "ROOM"', 'class_name = "Room"', '',
    '[[workflows]]', 'name = "flow"', 'binding = "FLOW"', 'class_name = "Flow"', '',
    '[env.prod]', 'name = "svc-production" # production name', 'compatibility_flags = [', '  "nodejs_compat",', ']', '',
    '[[env.prod.d1_databases]]', 'binding = "DB"', '',
    '[env.dev]', 'vars = { NAME = "not-a-worker" }', '',
    '[[env.test.services]]', 'binding = "X"', 'service = "y"', '',
    '[observability.traces]', 'name = "misplaced-name"',
  ].join('\n'), 'services/svc/wrangler.toml')
  assert.equal(toml.kind, 'worker')
  assert.deepEqual(toml.names, [
    { name: 'svc', env: null, derived: false },
    { name: 'svc-dev', env: 'dev', derived: true },
    { name: 'svc-production', env: 'prod', derived: false },
    { name: 'svc-test', env: 'test', derived: true },
  ])
  assert.deepEqual(toml.misplacedNames, [{ table: 'observability.traces', name: 'misplaced-name' }])

  const jsonc = parseWranglerConfig('// header\n{\n  "$schema": "node_modules/wrangler/config-schema.json", /* block */\n  "name": "app-local",\n  "routes": ["https://x.example/*"],\n  "env": { "prod": { "name": "app", }, "test": {}, },\n}\n', 'apps/app/wrangler.jsonc')
  assert.deepEqual(jsonc.names.map(entry => entry.name), ['app-local', 'app', 'app-local-test'])
  assert.equal(parseWranglerConfig('{ "name": "site", "pages_build_output_dir": "dist" }', 'apps/site/wrangler.jsonc').kind, 'pages')
  assert.deepEqual(JSON.parse(stripJsonc('{"a": "// kept", "b": "/* kept */", "c": [1, 2,],}')), { a: '// kept', b: '/* kept */', c: [1, 2] })
  assert.deepEqual(nameCores('spineworkspace-agent-registry-dev'), ['agent-registry', 'spineworkspace-agent-registry'])
  assert.deepEqual(nameCores('spineworkspace-spine-fabric-dev'), ['fabric', 'spine-fabric', 'spineworkspace-spine-fabric'])
  assert.deepEqual(nameCores('spine-fabric'), ['fabric', 'spine-fabric'])
  assert.deepEqual(nameCores('dns-dashboard'), ['dns-dashboard'])
})

test('repository comparison accepts exact names only and lists ambiguous candidates separately', async () => {
  const documents = await snapshotOf()
  const declarations = {
    wranglerConfigs: [
      parseWranglerConfig('name = "edge-api-dev"\n[env.prod]\nname = "edge-api"\n', 'services/edge-api/wrangler.toml'),
      parseWranglerConfig('name = "old-worker"\n', 'services/old/wrangler.toml'),
      parseWranglerConfig('{ "name": "docs-site", "pages_build_output_dir": "dist" }', 'apps/docs/wrangler.jsonc'),
    ],
    estate: {
      services: [
        { path: 'services/edge-api', workerConfig: 'services/edge-api/wrangler.toml', portability: 'worker_configured' },
        { path: 'services/old', workerConfig: 'services/old/wrangler.toml', portability: 'worker_configured' },
        { path: 'services/edge-site', portability: 'adapter_required' },
      ],
      applications: [{ path: 'apps/docs' }, { path: 'apps/portal' }],
    },
    atlas: {
      stages: [{ stage: '01', workers: [{ service: 'services/edge-api', workerName: 'edge-api' }, { service: 'services/ghost', workerName: 'ghost-worker' }], apps: [{ app: 'apps/docs', pagesProject: 'docs-site' }] }],
      stores: { kv: { cache: 'kv-1', missing: 'kv-404' }, queues: ['jobs', 'absent-queue'], d1: { main: { name: 'main', id: 'd1-uuid-1' } }, fortressPostgres: { hyperdriveBindings: { api: 'hd-1' } } },
    },
    runtimeOwnership: {
      hosts: [
        { hostname: 'www.example.com', declaredOwner: 'apps/portal', productionRuntime: 'portal-worker' },
        { hostname: 'api.example.com', declaredOwner: 'services/edge-api', productionRuntime: 'edge-api' },
        { hostname: 'gone.example.com', declaredOwner: 'apps/portal', productionRuntime: 'portal-worker' },
      ],
    },
  }
  const report = compareWithRepository(documents, declarations, { deployedSince: '2026-12-15' })
  assert.equal(report.counts.workers, 2)
  assert.deepEqual(report.wrangler.liveWithoutConfig, ['edge-site'])
  assert.deepEqual(report.wrangler.configsWithoutLiveWorker.map(item => item.path), ['services/old/wrangler.toml'])
  assert.deepEqual(report.wrangler.pagesConfigs.map(item => item.observed), [true])
  assert.deepEqual(report.runtimeOwnership.map(item => `${item.hostname} ${item.status}`), ['api.example.com matches', 'gone.example.com no_live_custom_domain', 'www.example.com differs'])
  assert.deepEqual(report.estate.servicesNotObserved.map(item => item.path), ['services/old'])
  assert.deepEqual(report.estate.servicesWithoutWorkerConfig, [{ path: 'services/edge-site', portability: 'adapter_required', liveNameCandidates: ['edge-site'] }])
  assert.deepEqual(report.estate.liveDeclared, [{ name: 'edge-api', declaredBy: ['atlas stage 01', 'services/edge-api'] }])
  assert.deepEqual(report.estate.liveAmbiguous, [{ name: 'edge-site', candidates: ['services/edge-site'] }])
  assert.deepEqual(report.estate.liveUndeclared, [])
  assert.deepEqual(report.estate.applicationsNotObserved.map(item => item.path), ['apps/portal'])
  assert.deepEqual(report.deployedRecently.map(item => item.name), ['edge-api'])
  for (const word of [...EXPOSURE_WORDS, 'workers.dev']) assert(!JSON.stringify(report).includes(word) && !formatReport(report).includes(word), `the repository report must not carry ${word}`)
  assert.deepEqual(report.atlas.workersNotObserved.map(item => item.workerName), ['ghost-worker'])
  assert.deepEqual(report.atlas.kv.filter(item => item.status !== 'observed').map(item => item.key), ['missing'])
  assert.deepEqual(report.atlas.queues.filter(item => item.status !== 'observed').map(item => item.name), ['absent-queue'])
  assert.deepEqual(report.atlas.d1.map(item => item.status), ['observed'])
  assert.deepEqual(report.modifiedRecentlyWithoutDeployment, [])
  assert.deepEqual(report.pagesWithoutDeployment, [])
  assert.match(formatReport(report), /www\.example\.com: declared portal-worker, observed edge-site/)

  // A settings change (for example switching workers.dev off) moves lastModified without a deployment.
  const changed = structuredClone(documents)
  changed['workers.json'].workers.find(worker => worker.name === 'edge-site').lastModified = '2026-12-18T07:51:29Z'
  changed['pages.json'].projects[0].latestDeploymentAt = null
  const later = compareWithRepository(changed, { ...declarations, runtimeOwnership: { hosts: [{ hostname: 'www.example.com', productionRuntime: 'edge-site', implementationStatus: 'retired' }] } })
  assert.deepEqual(later.modifiedRecentlyWithoutDeployment, [{ name: 'edge-site', lastModified: '2026-12-18T07:51:29Z' }])
  assert.deepEqual(later.pagesWithoutDeployment, ['docs-site'])
  assert.match(formatReport(later), /declared retired that still have a live custom domain \(1\)\n  www\.example\.com: edge-site/)
})

test('exposure flags never reach repository output, stdout or the exit code; only the private file', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'cloudflare-snapshot-repo-'))
  const outside = mkdtempSync(join(tmpdir(), 'cloudflare-snapshot-private-'))
  const privateFile = join(outside, 'nested', 'exposure.json')
  try {
    const { documents, exposure } = await collectSnapshot({ accountId: ACCOUNT, token: TOKEN, fetchImpl: fixtureApi().fetchImpl, now: () => new Date('2026-12-18T08:00:00Z'), sleep: noSleep })
    for (const worker of documents['workers.json'].workers) for (const key of EXPOSURE_KEYS) assert(!(key in worker), `${key} reached workers.json`)
    for (const word of EXPOSURE_WORDS) assert(!published(documents).includes(word), `${word} reached the repository documents`)
    assert.equal(exposure.version, EXPOSURE_VERSION)
    assert.deepEqual(exposure.workers, [
      { name: 'edge-api', workersDevEnabled: true, previewsEnabled: true },
      { name: 'edge-site', workersDevEnabled: false, previewsEnabled: true },
    ])

    const runWith = async (argv, overrides) => {
      const lines = []
      const code = await run({ argv, env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT }, fetchImpl: fixtureApi(overrides).fetchImpl, root: directory, now: () => new Date('2026-12-18T08:00:00Z'), sleep: noSleep, stdout: line => lines.push(line), stderr: line => lines.push(line) })
      return { code, output: lines.join('\n') }
    }
    const repositoryText = () => filesUnder(directory).map(file => readFileSync(file, 'utf8')).join('\n')

    // Without --private-out the state is collected but written nowhere.
    let result = await runWith([])
    assert.equal(result.code, 0, result.output)
    assert(!existsSync(privateFile))
    for (const word of EXPOSURE_WORDS) assert(!repositoryText().includes(word), `${word} reached the repository`)

    // With --private-out it goes only to the private file, owner-readable only.
    result = await runWith(['--private-out', privateFile])
    assert.equal(result.code, 0, result.output)
    for (const word of EXPOSURE_WORDS) assert(!repositoryText().includes(word), `${word} reached the repository`)
    for (const name of ['edge-api', 'edge-site', SUBDOMAIN, TOKEN]) assert(!result.output.includes(name), 'stdout names no exposed Worker')
    assert.equal(statSync(privateFile).mode & 0o777, 0o600)
    const written = JSON.parse(readFileSync(privateFile, 'utf8'))
    assert.deepEqual(written.workers, exposure.workers)
    assert(!readFileSync(privateFile, 'utf8').includes(SUBDOMAIN), 'the private file never holds the account subdomain')

    // --check: an exposure change is not repository drift; it is reported only in the private file.
    result = await runWith(['--check', `--private-out=${privateFile}`], { [`${A}/workers/scripts/edge-api/subdomain`]: ok({ enabled: false, previews_enabled: false }) })
    assert.equal(result.code, 0, result.output)
    assert(!/edge-api|edge-site/.test(result.output), 'exposure drift must not be printed')
    assert.deepEqual(JSON.parse(readFileSync(privateFile, 'utf8')).drift, { comparedWith: '2026-12-18T08:00:00.000Z', changes: [{ worker: 'edge-api', change: 'changed' }] })
  } finally {
    rmSync(directory, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('--private-out refuses any path inside the repository before reading anything', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'cloudflare-snapshot-link-'))
  try {
    symlinkSync(root, join(outside, 'repository-link'))
    const attempts = [
      ['--private-out', join(root, SNAPSHOT_DIR, 'exposure.json')],
      ['--check', '--private-out', join(root, 'config', '..', 'exposure.json')],
      [`--private-out=${join(outside, 'repository-link', 'exposure.json')}`],
      ['--private-out'],
      ['--private-out', '--check'],
      ['--report', '--private-out', join(outside, 'exposure.json')],
    ]
    for (const argv of attempts) {
      const lines = []
      let fetched = false
      const code = await run({ argv, env: { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT }, fetchImpl: async () => { fetched = true; throw new Error('must not read') }, root, stdout: line => lines.push(line), stderr: line => lines.push(line) })
      assert.equal(code, 2, argv.join(' '))
      assert.equal(fetched, false, `${argv.join(' ')} must be refused before any read`)
      assert.match(lines.join('\n'), /Refusing --private-out inside the repository|--private-out needs|cannot be combined/)
    }
    assert(!existsSync(join(root, SNAPSHOT_DIR, 'exposure.json')))
    assert(!existsSync(join(root, 'exposure.json')))
    assert.throws(() => assertPrivateOutputPath(join(root, 'tools'), root), /inside the repository/)
    assert.equal(assertPrivateOutputPath(join(outside, 'exposure.json'), root), join(outside, 'exposure.json'))
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})

test('committed snapshot files are versioned, canonical, redacted and from one observation', async () => {
  const atlas = JSON.parse(readFileSync(join(root, 'config/infrastructure/atlas-stage-bindings.json'), 'utf8'))
  const documents = {}
  for (const file of SNAPSHOT_FILES) {
    const raw = readFileSync(join(root, SNAPSHOT_DIR, file), 'utf8')
    const document = JSON.parse(raw)
    assert.equal(document.version, SNAPSHOT_VERSION, file)
    assert.equal(document.source, SNAPSHOT_SOURCE, file)
    assert.equal(document.accountId, atlas.cloudflareAccountId, file)
    assert.match(document.observedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/, file)
    assert.equal(serialize(document), raw, `${file} is not in stable key order`)
    assert.deepEqual(canonicalize(file, document), document, `${file} arrays are not in canonical order`)
    documents[file] = document
  }
  assert.equal(new Set(SNAPSHOT_FILES.map(file => documents[file].observedAt)).size, 1)
  assert.deepEqual(findRedactionViolations(documents), [])
  const committedText = filesUnder(join(root, SNAPSHOT_DIR)).map(file => readFileSync(file, 'utf8')).join('\n')
  for (const word of EXPOSURE_WORDS) assert(!committedText.includes(word), `${word} must not be committed`)
  const lines = []
  assert.equal(await run({ argv: ['--report'], root, stdout: line => lines.push(line), stderr: line => lines.push(line) }), 0)
  assert.match(lines.join('\n'), /Observed Cloudflare estate, observedAt /)
})
