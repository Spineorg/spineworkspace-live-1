// Observed Cloudflare estate snapshot.
//
// Reads the live Cloudflare account through the REST API (GET requests only) and writes
// redacted, deterministic JSON under config/infrastructure/cloudflare/. The files record what
// was observed at `observedAt`; they never declare intent and never prove readiness.
//
//   node tools/cloudflare-snapshot.mjs            rebuild and write the snapshot files
//   node tools/cloudflare-snapshot.mjs --check    rebuild in memory; exit 1 on drift (observedAt ignored)
//   node tools/cloudflare-snapshot.mjs --report   offline: compare the committed snapshot with the repository's declarations
//   --private-out <path>                          with the first two modes: also write each Worker's workers.dev and
//                                                 preview-URL state to <path>, which must be outside the repository
//
// CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set for the first two modes. There are no
// defaults, and the token is never printed. Every value read from the API passes through `redact`
// and the snapshot is refused by `assertRedacted` if anything that must not be published remains.
// Which Workers answer on workers.dev is exposure state: it is never written to the repository or
// printed, only to the private file named with --private-out.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SNAPSHOT_VERSION = 'spine-cloudflare-snapshot.v1'
export const SNAPSHOT_SOURCE = 'cloudflare-api'
export const SNAPSHOT_DIR = 'config/infrastructure/cloudflare'
export const SNAPSHOT_FILES = ['workers.json', 'routing.json', 'storage.json', 'dns.json', 'pages.json']
export const API_BASE = 'https://api.cloudflare.com/client/v4'
export const DEFAULT_DEPLOYED_SINCE = '2026-12-15'
export const WORKERS_SUBDOMAIN_PLACEHOLDER = '[workers-subdomain]'
export const EMAIL_PLACEHOLDER = '[email-redacted]'
export const CREDENTIALS_PLACEHOLDER = '[redacted]'

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url))

// ─── Redaction ────────────────────────────────────────────────────────────────────────────────

// Bindings that carry a value (plain-text vars, JSON vars, secrets): only `type` and `name` are written.
export const VALUE_BINDING_TYPES = new Set(['plain_text', 'json', 'secret_text', 'secret_key', 'secrets_store_secret'])

// Bindings that reference another resource: these target fields are written, nothing else.
// Any binding type not listed here (including types Cloudflare adds later) is written as type and name only.
export const BINDING_TARGETS = {
  kv_namespace: [['namespace_id', 'namespaceId']],
  d1: [['database_id', 'databaseId'], ['id', 'databaseId']],
  r2_bucket: [['bucket_name', 'bucketName'], ['jurisdiction', 'jurisdiction']],
  queue: [['queue_name', 'queueName']],
  service: [['service', 'service'], ['environment', 'environment'], ['entrypoint', 'entrypoint']],
  durable_object_namespace: [['class_name', 'className'], ['script_name', 'scriptName'], ['environment', 'environment'], ['namespace_id', 'namespaceId']],
  hyperdrive: [['id', 'hyperdriveId']],
  vectorize: [['index_name', 'indexName']],
  // Workers AI has no target resource id. The API's opaque `project` field is not written.
  ai: [],
  analytics_engine: [['dataset', 'dataset']],
  workflow: [['workflow_name', 'workflowName'], ['class_name', 'className'], ['script_name', 'scriptName']],
}

// Field names that must never appear anywhere in a snapshot document.
// Exposure state: written only to the private --private-out file, never to the repository.
export const EXPOSURE_KEYS = new Set(['workersDevEnabled', 'previewsEnabled'])
const FORBIDDEN_KEYS = new Set([
  'text', 'json', 'origin', 'password', 'user', 'host', 'database', 'author_email', 'authorEmail', 'comment', 'value', 'secret', 'token', 'subdomain', 'key_base64', 'key_jwk', 'env_vars',
  ...EXPOSURE_KEYS, 'workersDev', 'workers_dev', 'previews_enabled', 'preview_urls', 'previewUrls',
])
export const EXPOSURE_VERSION = 'spine-cloudflare-exposure.v1'

const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
const URL_CREDENTIALS_PATTERN = /([a-z][a-z0-9+.-]*:\/\/)[^\s/?#@]+@/gi
const WORKERS_DEV_PATTERN = /[A-Za-z0-9-]+\.workers\.dev\b/gi

/** Removes publication-unsafe fragments from a single string. Idempotent. */
export function scrubText(value) {
  return String(value)
    .replace(URL_CREDENTIALS_PATTERN, `$1${CREDENTIALS_PLACEHOLDER}@`)
    .replace(EMAIL_PATTERN, EMAIL_PLACEHOLDER)
    .replace(WORKERS_DEV_PATTERN, `${WORKERS_SUBDOMAIN_PLACEHOLDER}.workers.dev`)
}

const scrubDeep = value => {
  if (typeof value === 'string') return scrubText(value)
  if (Array.isArray(value)) return value.map(scrubDeep)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, scrubDeep(child)]))
  return value
}

const text = value => (typeof value === 'string' && value !== '' ? value : null)
const strings = values => [...new Set((Array.isArray(values) ? values : []).filter(item => typeof item === 'string' && item !== ''))]
const withoutNulls = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== undefined))

// Allowlist projections. Each rule copies only the fields named here; everything else is dropped.
const RULES = {
  binding(binding) {
    const projected = { type: text(binding.type) ?? 'unknown', name: text(binding.name) ?? '' }
    if (VALUE_BINDING_TYPES.has(projected.type)) return projected
    for (const [from, to] of BINDING_TARGETS[projected.type] ?? []) {
      if (projected[to] === undefined && typeof binding[from] === 'string' && binding[from] !== '') projected[to] = binding[from]
    }
    return projected
  },
  deployment(deployment) {
    return {
      createdOn: text(deployment.created_on),
      source: text(deployment.source),
      triggeredBy: text(deployment.annotations?.['workers/triggered_by']),
    }
  },
  // Private only: whether the Worker answers on its workers.dev address and on preview URLs.
  exposure({ name, subdomain }) {
    return {
      name: text(name),
      workersDevEnabled: typeof subdomain?.enabled === 'boolean' ? subdomain.enabled : null,
      previewsEnabled: typeof subdomain?.previews_enabled === 'boolean' ? subdomain.previews_enabled : null,
    }
  },
  worker({ script = {}, settings = {}, schedules = null, deployments = null }) {
    const latest = Array.isArray(deployments?.deployments) ? deployments.deployments[0] ?? null : null
    return {
      name: text(script.id),
      createdOn: text(script.created_on),
      lastModified: text(script.modified_on),
      latestDeployment: latest ? redact('deployment', latest) : null,
      lastDeployedFrom: text(script.last_deployed_from),
      compatibilityDate: text(settings.compatibility_date ?? script.compatibility_date),
      compatibilityFlags: strings(settings.compatibility_flags ?? script.compatibility_flags),
      usageModel: text(settings.usage_model ?? script.usage_model),
      placementMode: text(settings.placement?.mode ?? script.placement_mode),
      handlers: strings(script.handlers),
      tags: strings(settings.tags ?? script.tags),
      hasAssets: script.has_assets === true,
      bindings: (Array.isArray(settings.bindings) ? settings.bindings : []).map(binding => redact('binding', binding)),
      cronTriggers: strings((schedules?.schedules ?? []).map(schedule => schedule?.cron)),
      tailConsumers: (Array.isArray(settings.tail_consumers) ? settings.tail_consumers : []).map(consumer => withoutNulls({
        service: text(consumer?.service), environment: text(consumer?.environment), namespace: text(consumer?.namespace),
      })),
    }
  },
  customDomain(domain) {
    return { hostname: text(domain.hostname), service: text(domain.service), environment: text(domain.environment), zone: text(domain.zone_name), zoneId: text(domain.zone_id) }
  },
  workerRoute(route) {
    return { pattern: text(route.pattern), script: text(route.script) }
  },
  zone(zone) {
    return { id: text(zone.id), name: text(zone.name), status: text(zone.status) }
  },
  kvNamespace(namespace) {
    return { id: text(namespace.id), title: text(namespace.title) }
  },
  d1Database(database) {
    // num_tables and file_size are usage metrics, not configuration; they are not recorded.
    return { id: text(database.uuid), name: text(database.name), createdAt: text(database.created_at), version: text(database.version), jurisdiction: text(database.jurisdiction) }
  },
  r2Bucket(bucket) {
    return { name: text(bucket.name), location: text(bucket.location), jurisdiction: text(bucket.jurisdiction), createdAt: text(bucket.creation_date) }
  },
  queue(queue) {
    const endpoint = item => withoutNulls({ type: text(item?.type), script: text(item?.script), bucketName: text(item?.bucket_name) })
    return {
      id: text(queue.queue_id),
      name: text(queue.queue_name),
      producers: (Array.isArray(queue.producers) ? queue.producers : []).map(endpoint),
      consumers: (Array.isArray(queue.consumers) ? queue.consumers : []).map(item => withoutNulls({ ...endpoint(item), deadLetterQueue: text(item?.dead_letter_queue) })),
    }
  },
  hyperdrive(config) {
    // Name and id only: the origin (host, port, database, user) and every credential are never written.
    return { id: text(config.id), name: text(config.name) }
  },
  durableObjectNamespace(namespace) {
    return { id: text(namespace.id), name: text(namespace.name), script: text(namespace.script), className: text(namespace.class), sqlite: namespace.use_sqlite === true }
  },
  dnsRecord(record) {
    const projected = { name: text(record.name), type: text(record.type), proxied: record.proxied === true, ttl: typeof record.ttl === 'number' ? record.ttl : null }
    // Content of a proxied record would reveal the origin behind Cloudflare; it is only written for DNS-only records.
    if (!projected.proxied) {
      projected.content = typeof record.content === 'string' ? record.content : null
      if (typeof record.priority === 'number') projected.priority = record.priority
    }
    return projected
  },
  pagesProject(project) {
    return {
      name: text(project.name),
      domains: strings(project.domains),
      productionBranch: text(project.production_branch),
      createdOn: text(project.created_on),
      latestDeploymentAt: text(project.latest_deployment?.created_on),
      latestDeploymentEnvironment: text(project.latest_deployment?.environment),
    }
  },
}

/**
 * The single redaction boundary. Every value read from the Cloudflare API reaches a snapshot
 * document only through this function: an allowlist projection for `kind`, then string scrubbing
 * (workers.dev account label, email addresses, credentials embedded in URLs). Unknown kinds throw.
 */
export function redact(kind, input) {
  const rule = RULES[kind]
  if (!rule) throw new Error(`No redaction rule for "${kind}"; refusing to write unreviewed data`)
  return scrubDeep(rule(input ?? {}))
}

/**
 * Returns every reason the documents must not be published. Messages carry paths, never values.
 * `allowedKeys` exists only for the private exposure document; repository documents never pass it.
 */
export function findRedactionViolations(documents, { subdomain = null, forbiddenValues = [], allowedKeys = new Set() } = {}) {
  const violations = []
  const accountLabel = typeof subdomain === 'string' && subdomain.length >= 4 ? subdomain.toLowerCase() : null
  const forbidden = forbiddenValues.filter(value => typeof value === 'string' && value.length >= 16)
  const visit = (value, path, file) => {
    if (typeof value === 'string') {
      if (accountLabel && value.toLowerCase().includes(accountLabel)) violations.push(`${file} ${path}: contains the account workers.dev subdomain`)
      if (/[A-Za-z0-9-]+\.workers\.dev\b/i.test(value)) violations.push(`${file} ${path}: contains a workers.dev account address`)
      if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/.test(value)) violations.push(`${file} ${path}: contains an email address`)
      if (/[a-z][a-z0-9+.-]*:\/\/(?!\[redacted\]@)[^\s/?#@]+@/i.test(value)) violations.push(`${file} ${path}: contains URL credentials`)
      if (/\bBearer\s+\S{8,}/i.test(value)) violations.push(`${file} ${path}: contains a bearer credential`)
      if (forbidden.some(secret => value.includes(secret))) violations.push(`${file} ${path}: contains a credential used for this run`)
      return
    }
    if (Array.isArray(value)) { value.forEach((item, index) => visit(item, `${path}[${index}]`, file)); return }
    if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (FORBIDDEN_KEYS.has(key) && !allowedKeys.has(key)) violations.push(`${file} ${path}.${key}: field must never be written`)
        visit(child, `${path}.${key}`, file)
      }
    }
  }
  for (const [file, document] of Object.entries(documents)) if (document) visit(document, '$', file)
  for (const worker of documents['workers.json']?.workers ?? []) {
    for (const binding of worker.bindings ?? []) {
      if (VALUE_BINDING_TYPES.has(binding.type) && Object.keys(binding).some(key => key !== 'type' && key !== 'name')) {
        violations.push(`workers.json ${worker.name} binding ${binding.name}: value binding carries more than its name`)
      }
    }
  }
  for (const zone of documents['dns.json']?.zones ?? []) {
    for (const record of zone.records ?? []) if (record.proxied && 'content' in record) violations.push(`dns.json ${zone.name} ${record.type} ${record.name}: proxied record carries content`)
  }
  for (const config of documents['storage.json']?.hyperdrive ?? []) {
    if (Object.keys(config).some(key => key !== 'id' && key !== 'name')) violations.push(`storage.json hyperdrive ${config.name}: carries more than name and id`)
  }
  return violations
}

export class RedactionError extends Error {
  constructor(violations) {
    super(`Snapshot refused: ${violations.length} redaction violation(s)\n${violations.map(item => `  ${item}`).join('\n')}`)
    this.violations = violations
  }
}

export function assertRedacted(documents, context) {
  const violations = findRedactionViolations(documents, context)
  if (violations.length) throw new RedactionError(violations)
}

// ─── Deterministic output ─────────────────────────────────────────────────────────────────────

const compareValues = (left, right) => {
  if (typeof left === 'number' && typeof right === 'number') return left - right
  const a = left === null || left === undefined ? '' : String(left)
  const b = right === null || right === undefined ? '' : String(right)
  return a < b ? -1 : a > b ? 1 : 0
}

const sortKeys = value => {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys(value[key])]))
  return value
}

/** JSON with recursively sorted keys, two-space indentation and a trailing newline. */
export function serialize(document) {
  return `${JSON.stringify(sortKeys(document), null, 2)}\n`
}

const sortBy = (items, ...keys) => [...(items ?? [])].sort((left, right) => {
  for (const key of keys) {
    const order = compareValues(key(left), key(right))
    if (order) return order
  }
  return compareValues(serialize(left), serialize(right))
})
const sortStrings = values => [...(values ?? [])].sort(compareValues)

/** Sorts every array in a snapshot document into its canonical order. */
export function canonicalize(file, document) {
  if (!document) return document
  switch (file) {
    case 'workers.json':
      return {
        ...document,
        workers: sortBy(document.workers, worker => worker.name).map(worker => ({
          ...worker,
          compatibilityFlags: sortStrings(worker.compatibilityFlags),
          handlers: sortStrings(worker.handlers),
          tags: sortStrings(worker.tags),
          cronTriggers: sortStrings(worker.cronTriggers),
          bindings: sortBy(worker.bindings, binding => binding.type, binding => binding.name),
          tailConsumers: sortBy(worker.tailConsumers, consumer => consumer.service, consumer => consumer.environment, consumer => consumer.namespace),
        })),
      }
    case 'routing.json':
      return {
        ...document,
        customDomains: sortBy(document.customDomains, domain => domain.hostname),
        zones: sortBy(document.zones, zone => zone.name).map(zone => ({ ...zone, workerRoutes: sortBy(zone.workerRoutes, route => route.pattern, route => route.script) })),
      }
    case 'storage.json':
      return {
        ...document,
        kvNamespaces: sortBy(document.kvNamespaces, item => item.title, item => item.id),
        d1Databases: sortBy(document.d1Databases, item => item.name, item => item.id),
        r2: document.r2 ? { ...document.r2, buckets: sortBy(document.r2.buckets, bucket => bucket.name, bucket => bucket.jurisdiction) } : document.r2,
        queues: sortBy(document.queues, queue => queue.name, queue => queue.id).map(queue => ({
          ...queue,
          producers: sortBy(queue.producers, item => item.type, item => item.script, item => item.bucketName),
          consumers: sortBy(queue.consumers, item => item.type, item => item.script, item => item.deadLetterQueue),
        })),
        hyperdrive: sortBy(document.hyperdrive, item => item.name, item => item.id),
        durableObjectNamespaces: sortBy(document.durableObjectNamespaces, item => item.name, item => item.id),
      }
    case 'dns.json':
      return {
        ...document,
        zones: sortBy(document.zones, zone => zone.name).map(zone => ({
          ...zone,
          records: sortBy(zone.records, record => record.name, record => record.type, record => record.content, record => record.priority, record => record.ttl),
        })),
      }
    case 'pages.json':
      return { ...document, projects: sortBy(document.projects, project => project.name).map(project => ({ ...project, domains: sortStrings(project.domains) })) }
    default:
      return document
  }
}

// ─── Cloudflare REST client (GET only) ────────────────────────────────────────────────────────

export class CloudflareApiError extends Error {
  constructor(path, status, body) {
    const codes = (Array.isArray(body?.errors) ? body.errors : []).map(error => `${error.code ?? '?'} ${error.message ?? ''}`.trim()).join('; ')
    super(`Cloudflare API GET ${path} failed${status ? ` (HTTP ${status})` : ''}${codes ? `: ${codes}` : ''}`)
    this.status = status
    this.codes = (Array.isArray(body?.errors) ? body.errors : []).map(error => error.code)
  }
}

export class ConfigurationError extends Error {}

const defaultSleep = milliseconds => new Promise(done => setTimeout(done, milliseconds))

export function createApi({ token, fetchImpl = globalThis.fetch, sleep = defaultSleep, attempts = 4 } = {}) {
  if (!token) throw new ConfigurationError('CLOUDFLARE_API_TOKEN is not set')
  const request = async (path, query = {}) => {
    const url = new URL(`${API_BASE}${path}`)
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
    for (let attempt = 1; ; attempt += 1) {
      let response
      try {
        response = await fetchImpl(url.toString(), { method: 'GET', headers: { authorization: `Bearer ${token}`, accept: 'application/json' } })
      } catch {
        if (attempt < attempts) { await sleep(500 * 2 ** (attempt - 1)); continue }
        throw new CloudflareApiError(path, 0, { errors: [{ code: 'network', message: 'request failed' }] })
      }
      const raw = await response.text()
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch { body = null }
      if ((response.status === 429 || response.status >= 500) && attempt < attempts) { await sleep(500 * 2 ** (attempt - 1)); continue }
      return { status: response.status, ok: response.ok && body !== null && body.success !== false, body }
    }
  }
  const get = async (path, query) => {
    const response = await request(path, query)
    if (!response.ok) throw new CloudflareApiError(path, response.status, response.body)
    return response.body
  }
  return { request, get }
}

async function listAll(api, path, { perPage, query = {} }) {
  const items = []
  for (let page = 1; page <= 500; page += 1) {
    const body = await api.get(path, { ...query, page, per_page: perPage })
    const result = Array.isArray(body?.result) ? body.result : []
    items.push(...result)
    const info = body?.result_info ?? {}
    const pageSize = Number(info.per_page) || perPage
    const totalPages = info.total_pages !== undefined && info.total_pages !== null ? Number(info.total_pages)
      : info.total_count !== undefined && info.total_count !== null ? Math.ceil(Number(info.total_count) / pageSize) : null
    if (totalPages !== null && Number.isFinite(totalPages) ? page >= totalPages : result.length < pageSize) break
  }
  return items
}

async function mapLimit(items, limit, task) {
  const results = new Array(items.length)
  let next = 0
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await task(items[index], index)
    }
  })
  await Promise.all(lanes)
  return results
}

async function readAccountSubdomain(api, account) {
  const response = await api.request(`${account}/workers/subdomain`)
  if (response.ok) return text(response.body?.result?.subdomain)
  if (response.status === 404) return null
  throw new CloudflareApiError(`${account}/workers/subdomain`, response.status, response.body)
}

async function readR2(api, account) {
  const buckets = []
  let cursor
  for (let page = 0; page < 500; page += 1) {
    const response = await api.request(`${account}/r2/buckets`, { per_page: 1000, cursor })
    if (!response.ok) {
      // 10042: "Please enable R2 through the Cloudflare Dashboard." R2 is not enabled on the account.
      if (response.status === 403 && (response.body?.errors ?? []).some(error => error.code === 10042)) return { status: 'not_enabled', buckets: [] }
      throw new CloudflareApiError(`${account}/r2/buckets`, response.status, response.body)
    }
    const result = Array.isArray(response.body?.result?.buckets) ? response.body.result.buckets : []
    buckets.push(...result)
    cursor = response.body?.result_info?.cursor
    if (!cursor || result.length < 1000) break
  }
  return { status: 'enabled', buckets: buckets.map(bucket => redact('r2Bucket', bucket)) }
}

/**
 * Reads the account and returns the five repository snapshot documents plus the private exposure
 * document (each Worker's workers.dev and preview-URL state), which callers may write only outside
 * the repository. Throws instead of returning a partial or unredacted snapshot.
 */
export async function collectSnapshot({ accountId, token, fetchImpl = globalThis.fetch, now = () => new Date(), sleep = defaultSleep, concurrency = 6 } = {}) {
  if (!token) throw new ConfigurationError('CLOUDFLARE_API_TOKEN is not set')
  if (!accountId) throw new ConfigurationError('CLOUDFLARE_ACCOUNT_ID is not set')
  if (!/^[0-9a-f]{32}$/i.test(accountId)) throw new ConfigurationError('CLOUDFLARE_ACCOUNT_ID is not a 32-character Cloudflare account id')
  const observedAt = (typeof now === 'function' ? now() : now).toISOString()
  const api = createApi({ token, fetchImpl, sleep })
  const account = `/accounts/${accountId}`
  const subdomain = await readAccountSubdomain(api, account)

  const scripts = (await api.get(`${account}/workers/scripts`))?.result ?? []
  const workerReads = await mapLimit(scripts, concurrency, async script => {
    const base = `${account}/workers/scripts/${encodeURIComponent(script.id)}`
    const [settings, workersDev, schedules, deployments] = await Promise.all([
      api.get(`${base}/settings`), api.get(`${base}/subdomain`), api.get(`${base}/schedules`), api.get(`${base}/deployments`),
    ])
    return {
      worker: redact('worker', { script, settings: settings?.result ?? {}, schedules: schedules?.result ?? null, deployments: deployments?.result ?? null }),
      exposure: redact('exposure', { name: script.id, subdomain: workersDev?.result ?? null }),
    }
  })
  const workers = workerReads.map(item => item.worker)

  const customDomains = ((await api.get(`${account}/workers/domains`))?.result ?? []).map(domain => redact('customDomain', domain))
  const zones = await listAll(api, '/zones', { perPage: 50, query: { 'account.id': accountId } })
  const zoneDetails = await mapLimit(zones, concurrency, async zone => {
    const routes = (await api.get(`/zones/${zone.id}/workers/routes`))?.result ?? []
    const records = await listAll(api, `/zones/${zone.id}/dns_records`, { perPage: 100 })
    const summary = redact('zone', zone)
    return {
      routing: { ...summary, workerRoutes: routes.map(route => redact('workerRoute', route)) },
      dns: { id: summary.id, name: summary.name, records: records.map(record => redact('dnsRecord', record)) },
    }
  })

  const kvNamespaces = (await listAll(api, `${account}/storage/kv/namespaces`, { perPage: 100 })).map(item => redact('kvNamespace', item))
  const d1Databases = (await listAll(api, `${account}/d1/database`, { perPage: 100 })).map(item => redact('d1Database', item))
  const r2 = await readR2(api, account)
  const queues = (await listAll(api, `${account}/queues`, { perPage: 100 })).map(item => redact('queue', item))
  const hyperdrive = (await listAll(api, `${account}/hyperdrive/configs`, { perPage: 100 })).map(item => redact('hyperdrive', item))
  const durableObjectNamespaces = (await listAll(api, `${account}/workers/durable_objects/namespaces`, { perPage: 100 })).map(item => redact('durableObjectNamespace', item))
  const projects = (await listAll(api, `${account}/pages/projects`, { perPage: 10 })).map(item => redact('pagesProject', item))

  const header = { version: SNAPSHOT_VERSION, observedAt, source: SNAPSHOT_SOURCE, accountId }
  const documents = Object.fromEntries(Object.entries({
    'workers.json': { ...header, workers },
    'routing.json': { ...header, customDomains, zones: zoneDetails.map(zone => zone.routing) },
    'storage.json': { ...header, kvNamespaces, d1Databases, r2, queues, hyperdrive, durableObjectNamespaces },
    'dns.json': { ...header, zones: zoneDetails.map(zone => zone.dns) },
    'pages.json': { ...header, projects },
  }).map(([file, document]) => [file, canonicalize(file, document)]))
  assertRedacted(documents, { subdomain, forbiddenValues: [token] })
  const exposure = {
    version: EXPOSURE_VERSION, observedAt, source: SNAPSHOT_SOURCE, accountId,
    workers: sortBy(workerReads.map(item => item.exposure), item => item.name),
  }
  assertRedacted({ exposure }, { subdomain, forbiddenValues: [token], allowedKeys: EXPOSURE_KEYS })
  return { documents, exposure }
}

// ─── Private exposure output ──────────────────────────────────────────────────────────────────

const caseInsensitivePaths = process.platform === 'darwin' || process.platform === 'win32'
const comparablePath = path => (caseInsensitivePaths ? path.toLowerCase() : path)
const isInside = (child, parent) => {
  const offset = relative(comparablePath(parent), comparablePath(child))
  return offset === '' || (!offset.startsWith('..') && !isAbsolute(offset))
}
const realpathOrSelf = path => { try { return realpathSync.native(path) } catch { return path } }
// Resolves symbolic links in the part of `path` that exists, so a link cannot smuggle output into the repository.
const realpathOfNearestExisting = path => {
  let existing = path
  const missing = []
  while (!existsSync(existing)) {
    const parent = dirname(existing)
    if (parent === existing) break
    missing.unshift(existing.slice(parent.length).replace(/^[/\\]/, ''))
    existing = parent
  }
  return join(realpathOrSelf(existing), ...missing)
}
const repositoryWorktrees = root => {
  try {
    return execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n').filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length))
  } catch {
    return []
  }
}

/**
 * Resolves the --private-out path and refuses any location inside this repository: the working
 * tree in use, every other worktree of the same repository, and anything reached through a symlink.
 */
export function assertPrivateOutputPath(target, root = repositoryRoot) {
  if (typeof target !== 'string' || target.trim() === '') throw new ConfigurationError('--private-out needs a file path outside the repository')
  const absolute = resolve(target)
  const real = realpathOfNearestExisting(absolute)
  const roots = [root, ...repositoryWorktrees(root)].flatMap(path => [resolve(path), realpathOrSelf(resolve(path))])
  if (roots.some(repository => isInside(absolute, repository) || isInside(real, repository))) {
    throw new ConfigurationError(`Refusing --private-out inside the repository (${target}); exposure state must stay outside version control`)
  }
  return absolute
}

/** Names of Workers whose exposure flags changed between two private exposure documents. */
export function compareExposure(previous, current) {
  const before = new Map((previous?.workers ?? []).map(item => [item.name, item]))
  const after = new Map((current?.workers ?? []).map(item => [item.name, item]))
  const changes = []
  for (const [name, item] of after) {
    if (!before.has(name)) changes.push({ worker: name, change: 'added' })
    else if (before.get(name).workersDevEnabled !== item.workersDevEnabled || before.get(name).previewsEnabled !== item.previewsEnabled) changes.push({ worker: name, change: 'changed' })
  }
  for (const name of before.keys()) if (!after.has(name)) changes.push({ worker: name, change: 'removed' })
  return sortBy(changes, item => item.worker)
}

/** Writes the private exposure document (owner-only permissions), with drift against the previous file if one exists. */
export function writePrivateExposure(path, exposure) {
  let previous = null
  if (existsSync(path)) {
    try { previous = JSON.parse(readFileSync(path, 'utf8')) } catch { previous = null }
  }
  const document = previous?.version === EXPOSURE_VERSION
    ? { ...exposure, drift: { comparedWith: previous.observedAt ?? null, changes: compareExposure(previous, exposure) } }
    : exposure
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, serialize(document), { mode: 0o600 })
  chmodSync(path, 0o600)
  return document
}

// ─── Committed files and drift ────────────────────────────────────────────────────────────────

export function readSnapshotFiles(directory) {
  const documents = {}
  for (const file of SNAPSHOT_FILES) {
    const path = join(directory, file)
    if (existsSync(path)) documents[file] = JSON.parse(readFileSync(path, 'utf8'))
  }
  return documents
}

export function writeSnapshotFiles(directory, documents) {
  mkdirSync(directory, { recursive: true })
  for (const file of SNAPSHOT_FILES) writeFileSync(join(directory, file), serialize(documents[file]))
}

const META_FIELDS = ['version', 'source', 'accountId']
const COLLECTIONS = {
  'workers.json': ['workers'],
  'routing.json': ['customDomains', 'zones'],
  'storage.json': ['kvNamespaces', 'd1Databases', 'r2', 'queues', 'hyperdrive', 'durableObjectNamespaces'],
  'dns.json': ['zones'],
  'pages.json': ['projects'],
}
const RESOURCES = {
  'workers.json': document => (document.workers ?? []).map(worker => [`worker ${worker.name}`, worker]),
  'routing.json': document => [
    ...(document.customDomains ?? []).map(domain => [`custom domain ${domain.hostname}`, domain]),
    ...(document.zones ?? []).flatMap(zone => [
      [`zone ${zone.name}`, { id: zone.id, name: zone.name, status: zone.status }],
      ...(zone.workerRoutes ?? []).map(route => [`route ${zone.name} ${route.pattern}`, route]),
    ]),
  ],
  'storage.json': document => [
    ...(document.kvNamespaces ?? []).map(item => [`kv namespace ${item.title}`, item]),
    ...(document.d1Databases ?? []).map(item => [`d1 database ${item.name}`, item]),
    ['r2 status', { status: document.r2?.status ?? null }],
    ...(document.r2?.buckets ?? []).map(item => [`r2 bucket ${item.name}`, item]),
    ...(document.queues ?? []).map(item => [`queue ${item.name}`, item]),
    ...(document.hyperdrive ?? []).map(item => [`hyperdrive ${item.name}`, item]),
    ...(document.durableObjectNamespaces ?? []).map(item => [`durable object namespace ${item.name}`, item]),
  ],
  'dns.json': document => (document.zones ?? []).flatMap(zone => [
    [`zone ${zone.name}`, { id: zone.id, name: zone.name }],
    ...(zone.records ?? []).map(record => [`dns ${zone.name} ${record.type} ${record.name}`, record]),
  ]),
  'pages.json': document => (document.projects ?? []).map(project => [`pages project ${project.name}`, project]),
}

const resourceIndex = (file, document) => {
  const index = new Map()
  for (const [id, value] of RESOURCES[file](document)) index.set(id, [...(index.get(id) ?? []), serialize(value)])
  for (const [id, values] of index) index.set(id, values.sort().join('\n'))
  return index
}

/**
 * Compares two snapshots resource by resource, ignoring observedAt. Returns
 * `{ file, change: 'added' | 'removed' | 'changed' | 'missing', resource }` entries naming resources only.
 */
export function compareSnapshots(committed, rebuilt) {
  const changes = []
  for (const file of SNAPSHOT_FILES) {
    const before = committed?.[file]
    const after = rebuilt?.[file]
    if (!before || !after) {
      if (before || after) changes.push({ file, change: before ? 'removed' : 'missing', resource: `file ${file}` })
      continue
    }
    for (const field of META_FIELDS) if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) changes.push({ file, change: 'changed', resource: `metadata ${field}` })
    const a = resourceIndex(file, before)
    const b = resourceIndex(file, after)
    for (const [id, value] of b) {
      if (!a.has(id)) changes.push({ file, change: 'added', resource: id })
      else if (a.get(id) !== value) changes.push({ file, change: 'changed', resource: id })
    }
    for (const id of a.keys()) if (!b.has(id)) changes.push({ file, change: 'removed', resource: id })
    const rest = document => serialize(Object.fromEntries(Object.entries(document).filter(([key]) => key !== 'observedAt' && !META_FIELDS.includes(key) && !COLLECTIONS[file].includes(key))))
    if (rest(before) !== rest(after)) changes.push({ file, change: 'changed', resource: 'document fields' })
  }
  return sortBy(changes, change => change.file, change => change.resource, change => change.change)
}

// ─── Repository declarations ──────────────────────────────────────────────────────────────────

const WRANGLER_FILE = /(^|\/)wrangler(\.[A-Za-z0-9_-]+)?\.(toml|json|jsonc)$/
const PRUNED_DIRECTORIES = new Set(['.git', 'node_modules', 'dist', 'build', '.wrangler', '.next', '.turbo', 'coverage', '.open-next'])

const walkFiles = (root, directory = '') => {
  const files = []
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const relativePath = directory ? `${directory}/${entry.name}` : entry.name
    if (entry.isDirectory()) { if (!PRUNED_DIRECTORIES.has(entry.name)) files.push(...walkFiles(root, relativePath)) }
    else files.push(relativePath)
  }
  return files
}

export function listWranglerConfigs(root = repositoryRoot) {
  let files
  try {
    files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean)
  } catch {
    files = walkFiles(root)
  }
  return files.filter(file => WRANGLER_FILE.test(file) && !file.split('/').some(part => PRUNED_DIRECTORIES.has(part))).sort(compareValues)
}

const stripTomlComment = line => {
  let quote = null
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]
    if (quote) {
      if (character === '\\' && quote === '"') index += 1
      else if (character === quote) quote = null
      continue
    }
    if (character === '"' || character === "'") quote = character
    else if (character === '#') return line.slice(0, index)
  }
  return line
}

const splitKey = key => {
  const parts = []
  let current = ''
  let quote = null
  for (const character of key) {
    if (quote) { if (character === quote) quote = null; else current += character; continue }
    if (character === '"' || character === "'") { quote = character; continue }
    if (character === '.') { parts.push(current.trim()); current = ''; continue }
    current += character
  }
  parts.push(current.trim())
  return parts
}

const bracketDepth = value => {
  let depth = 0
  let quote = null
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]
    if (quote) {
      if (character === '\\' && quote === '"') index += 1
      else if (character === quote) quote = null
      continue
    }
    if (character === '"' || character === "'") quote = character
    else if (character === '[' || character === '{') depth += 1
    else if (character === ']' || character === '}') depth -= 1
  }
  return depth
}

const tomlString = value => {
  const basic = value.match(/^"((?:[^"\\]|\\.)*)"/)
  if (basic) return basic[1]
  const literal = value.match(/^'([^']*)'/)
  return literal ? literal[1] : null
}

function readTomlNames(source) {
  let table = []
  let arrayTable = false
  let depth = 0
  let multilineString = null
  let name = null
  let pages = false
  const envs = new Map()
  const misplaced = []
  const noteEnv = env => { if (env && !envs.has(env)) envs.set(env, null) }
  for (const raw of source.split(/\r?\n/)) {
    if (multilineString) { if (raw.includes(multilineString)) multilineString = null; continue }
    const line = stripTomlComment(raw).trim()
    if (!line) continue
    if (depth > 0) { depth += bracketDepth(line); continue }
    const header = line.match(/^(\[\[?)\s*([^[\]]+?)\s*\]\]?$/)
    if (header) {
      arrayTable = header[1] === '[['
      table = splitKey(header[2])
      if (table[0] === 'env') noteEnv(table[1])
      continue
    }
    const assignment = line.match(/^([A-Za-z0-9_\-."' ]+?)\s*=\s*(.*)$/)
    if (!assignment) continue
    const value = assignment[2]
    for (const marker of ['"""', "'''"]) if (value.startsWith(marker) && value.indexOf(marker, 3) === -1) multilineString = marker
    depth += Math.max(0, bracketDepth(value))
    if (arrayTable) continue
    const key = [...table, ...splitKey(assignment[1])]
    if (key[0] === 'env') noteEnv(key[1])
    if (key.length === 1 && key[0] === 'name' && tomlString(value) !== null) name = tomlString(value)
    else if (key.length === 1 && key[0] === 'pages_build_output_dir') pages = true
    else if (key.length === 3 && key[0] === 'env' && key[2] === 'name' && tomlString(value) !== null) envs.set(key[1], tomlString(value))
    // A `name` key inside any other single table (for example after an [observability.traces] header) is
    // not a Worker name under TOML scoping. It is kept so the comparison can report it instead of guessing.
    else if (key[key.length - 1] === 'name' && tomlString(value) !== null) misplaced.push({ table: key.slice(0, -1).join('.'), name: tomlString(value) })
  }
  return { name, pages, envs, misplaced }
}

/** Removes // and block comments and trailing commas outside strings, so JSONC parses as JSON. */
export function stripJsonc(source) {
  let withoutComments = ''
  let inString = false
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (inString) {
      withoutComments += character
      if (character === '\\') { withoutComments += source[index + 1] ?? ''; index += 1 } else if (character === '"') inString = false
      continue
    }
    if (character === '"') { inString = true; withoutComments += character; continue }
    if (character === '/' && source[index + 1] === '/') { while (index < source.length && source[index] !== '\n') index += 1; withoutComments += '\n'; continue }
    if (character === '/' && source[index + 1] === '*') { index += 2; while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) index += 1; index += 1; continue }
    withoutComments += character
  }
  let result = ''
  inString = false
  for (let index = 0; index < withoutComments.length; index += 1) {
    const character = withoutComments[index]
    if (inString) {
      result += character
      if (character === '\\') { result += withoutComments[index + 1] ?? ''; index += 1 } else if (character === '"') inString = false
      continue
    }
    if (character === '"') { inString = true; result += character; continue }
    if (character === ',') {
      let next = index + 1
      while (next < withoutComments.length && /\s/.test(withoutComments[next])) next += 1
      if (withoutComments[next] === '}' || withoutComments[next] === ']') continue
    }
    result += character
  }
  return result
}

function readJsonNames(source) {
  const config = JSON.parse(stripJsonc(source))
  const envs = new Map()
  for (const [env, value] of Object.entries(config?.env ?? {})) envs.set(env, typeof value?.name === 'string' ? value.name : null)
  return { name: typeof config?.name === 'string' ? config.name : null, pages: Boolean(config && 'pages_build_output_dir' in config), envs, misplaced: [] }
}

/**
 * Worker names a wrangler config can deploy: the top-level `name` and every `[env.*]` name. An
 * environment without its own name deploys as `<name>-<env>`; such names are marked `derived`.
 */
export function parseWranglerConfig(source, path) {
  const parsed = path.endsWith('.toml') ? readTomlNames(source) : readJsonNames(source)
  const names = []
  if (parsed.name) names.push({ name: parsed.name, env: null, derived: false })
  for (const env of [...parsed.envs.keys()].sort(compareValues)) {
    const name = parsed.envs.get(env)
    if (name) names.push({ name, env, derived: false })
    else if (parsed.name) names.push({ name: `${parsed.name}-${env}`, env, derived: true })
  }
  return { path, kind: parsed.pages ? 'pages' : 'worker', names, misplacedNames: parsed.misplaced }
}

export function loadRepositoryDeclarations(root = repositoryRoot) {
  const readJson = path => (existsSync(join(root, path)) ? JSON.parse(readFileSync(join(root, path), 'utf8')) : null)
  return {
    wranglerConfigs: listWranglerConfigs(root).map(path => parseWranglerConfig(readFileSync(join(root, path), 'utf8'), path)),
    estate: readJson('config/infrastructure/estate.json'),
    atlas: readJson('config/infrastructure/atlas-stage-bindings.json'),
    runtimeOwnership: readJson('config/runtime-ownership.json'),
  }
}

// ─── Observed vs declared ─────────────────────────────────────────────────────────────────────

const NAME_PREFIXES = ['spineworkspace-', 'spine-', 'iw-']
const NAME_SUFFIXES = ['-dev', '-test', '-staging', '-prod', '-production', '-local', '-worker', '-preview', '-ui']

const stripSuffixes = value => {
  let core = value
  for (let changed = true; changed;) {
    changed = false
    for (const suffix of NAME_SUFFIXES) {
      if (core.endsWith(suffix) && core.length > suffix.length) { core = core.slice(0, -suffix.length); changed = true }
    }
  }
  return core
}

/**
 * Name cores used only to suggest ambiguous candidates, never to assert a match: the name without
 * environment suffixes, at every depth of known-prefix stripping (spineworkspace-spine-fabric-dev →
 * spineworkspace-spine-fabric, spine-fabric, fabric).
 */
export function nameCores(name) {
  const cores = new Set()
  let current = String(name).toLowerCase()
  for (let depth = 0; depth <= NAME_PREFIXES.length; depth += 1) {
    cores.add(stripSuffixes(current))
    const prefix = NAME_PREFIXES.find(item => current.startsWith(item) && current.length > item.length)
    if (!prefix) break
    current = current.slice(prefix.length)
  }
  return [...cores].sort(compareValues)
}

const unique = values => sortStrings([...new Set(values.filter(Boolean))])
const basename = path => String(path).split('/').filter(Boolean).pop() ?? ''

/**
 * Compares an observed snapshot with the repository's declarations. Exact name equality is the
 * only accepted match; name-core similarity is reported separately as ambiguous.
 */
export function compareWithRepository(documents, declarations = {}, { deployedSince = DEFAULT_DEPLOYED_SINCE } = {}) {
  const workers = documents['workers.json']?.workers ?? []
  const liveNames = new Set(workers.map(worker => worker.name))
  const customDomains = documents['routing.json']?.customDomains ?? []
  const domainByHost = new Map(customDomains.map(domain => [domain.hostname, domain]))
  const projects = documents['pages.json']?.projects ?? []
  const projectNames = new Set(projects.map(project => project.name))
  const storage = documents['storage.json'] ?? {}
  const dnsZones = documents['dns.json']?.zones ?? []
  const dnsByName = new Map()
  for (const zone of dnsZones) for (const record of zone.records ?? []) dnsByName.set(record.name, [...(dnsByName.get(record.name) ?? []), `${record.type} ${record.proxied ? 'proxied' : 'dns-only'}`])
  const wranglerConfigs = declarations.wranglerConfigs ?? []
  const hosts = declarations.runtimeOwnership?.hosts ?? []
  const estate = declarations.estate ?? {}
  const stages = declarations.atlas?.stages ?? []

  const sinceTime = Date.parse(`${deployedSince}T00:00:00Z`)
  const counts = {
    workers: workers.length,
    customDomains: customDomains.length,
    zones: (documents['routing.json']?.zones ?? []).length,
    workerRoutes: (documents['routing.json']?.zones ?? []).reduce((total, zone) => total + (zone.workerRoutes ?? []).length, 0),
    kvNamespaces: (storage.kvNamespaces ?? []).length,
    d1Databases: (storage.d1Databases ?? []).length,
    r2Status: storage.r2?.status ?? null,
    r2Buckets: (storage.r2?.buckets ?? []).length,
    queues: (storage.queues ?? []).length,
    hyperdrive: (storage.hyperdrive ?? []).length,
    durableObjectNamespaces: (storage.durableObjectNamespaces ?? []).length,
    dnsRecords: dnsZones.reduce((total, zone) => total + (zone.records ?? []).length, 0),
    dnsRecordsProxied: dnsZones.reduce((total, zone) => total + (zone.records ?? []).filter(record => record.proxied).length, 0),
    pagesProjects: projects.length,
    workersWithCronTriggers: workers.filter(worker => (worker.cronTriggers ?? []).length).length,
  }

  const domainsByWorker = new Map()
  for (const domain of customDomains) domainsByWorker.set(domain.service, [...(domainsByWorker.get(domain.service) ?? []), domain.hostname])
  const customDomainWorkers = [...domainsByWorker].map(([worker, hostnames]) => ({ worker, hostnames: sortStrings(hostnames) })).sort((a, b) => compareValues(a.worker, b.worker))

  const deployedRecently = sortBy(workers.filter(worker => {
    const at = Date.parse(worker.latestDeployment?.createdOn ?? '')
    return Number.isFinite(at) && at >= sinceTime
  }).map(worker => ({ name: worker.name, deployedAt: worker.latestDeployment.createdOn, triggeredBy: worker.latestDeployment.triggeredBy ?? null, source: worker.latestDeployment.source ?? null })), item => item.name)

  const modifiedRecentlyWithoutDeployment = sortBy(workers.filter(worker => {
    const modified = Date.parse(worker.lastModified ?? '')
    const deployed = Date.parse(worker.latestDeployment?.createdOn ?? '')
    return Number.isFinite(modified) && modified >= sinceTime && !(Number.isFinite(deployed) && deployed >= sinceTime)
  }).map(worker => ({ name: worker.name, lastModified: worker.lastModified })), item => item.name)
  const pagesWithoutDeployment = sortStrings(projects.filter(project => !project.latestDeploymentAt).map(project => project.name))

  // Wrangler configs ↔ live Workers (exact names, including [env.*] names).
  const workerConfigs = wranglerConfigs.filter(config => config.kind === 'worker')
  const declaredByName = new Map()
  for (const config of workerConfigs) for (const entry of config.names) declaredByName.set(entry.name, [...(declaredByName.get(entry.name) ?? []), { path: config.path, env: entry.env, derived: entry.derived }])
  const misplacedByName = new Map()
  for (const config of workerConfigs) for (const item of config.misplacedNames ?? []) misplacedByName.set(item.name, [...(misplacedByName.get(item.name) ?? []), `${config.path} [${item.table}]`])
  const liveMisplaced = config => (config?.misplacedNames ?? []).filter(item => liveNames.has(item.name)).map(item => `${item.name} [${item.table}]`)
  const wrangler = {
    liveWithoutConfig: sortStrings([...liveNames].filter(name => !declaredByName.has(name) && !misplacedByName.has(name))),
    liveMatchedOnlyByDerivedName: sortStrings([...liveNames].filter(name => declaredByName.has(name) && declaredByName.get(name).every(entry => entry.derived))),
    liveMatchedOnlyByMisplacedName: sortStrings([...liveNames].filter(name => !declaredByName.has(name) && misplacedByName.has(name))).map(name => ({ name, configs: sortStrings(misplacedByName.get(name)) })),
    configsWithoutLiveWorker: workerConfigs.filter(config => !config.names.some(entry => liveNames.has(entry.name))).map(config => ({ path: config.path, names: config.names.map(entry => entry.name), liveMisplacedNames: liveMisplaced(config) })),
    configsPartiallyLive: workerConfigs.filter(config => config.names.some(entry => liveNames.has(entry.name)) && config.names.some(entry => !liveNames.has(entry.name))).map(config => ({
      path: config.path, live: unique(config.names.filter(entry => liveNames.has(entry.name)).map(entry => entry.name)), notLive: unique(config.names.filter(entry => !liveNames.has(entry.name)).map(entry => entry.name)),
    })),
    pagesConfigs: wranglerConfigs.filter(config => config.kind === 'pages').map(config => ({ path: config.path, names: config.names.map(entry => entry.name), observed: config.names.some(entry => projectNames.has(entry.name)) })),
  }

  // config/runtime-ownership.json hostnames ↔ live custom domains.
  const ownership = hosts.map(host => {
    const observed = domainByHost.get(host.hostname)?.service ?? null
    const declared = host.productionRuntime ?? null
    return {
      hostname: host.hostname,
      declaredOwner: host.declaredOwner ?? null,
      declaredImplementationStatus: host.implementationStatus ?? null,
      declaredProductionRuntime: declared,
      observedService: observed,
      status: observed === null ? 'no_live_custom_domain' : observed === declared ? 'matches' : 'differs',
      dns: sortStrings(dnsByName.get(host.hostname) ?? []),
    }
  }).sort((a, b) => compareValues(a.hostname, b.hostname))

  // config/infrastructure/estate.json and atlas-stage-bindings.json ↔ observed.
  const configByPath = new Map(wranglerConfigs.map(config => [config.path, config]))
  const services = (estate.services ?? []).map(service => {
    const config = service.workerConfig ? configByPath.get(service.workerConfig) : null
    const declaredNames = config ? unique(config.names.map(entry => entry.name)) : []
    const live = declaredNames.filter(name => liveNames.has(name))
    return {
      path: service.path,
      portability: service.portability ?? null,
      workerConfig: service.workerConfig ?? null,
      declaredNames,
      liveNames: live,
      liveMisplacedNames: liveMisplaced(config),
      status: !service.workerConfig ? 'no_worker_declared' : live.length ? 'observed' : 'not_observed',
    }
  })
  const atlasApps = stages.flatMap(stage => stage.apps ?? [])
  const applicationEntries = [
    ...(estate.applications ?? []).map(item => ({ path: item.path, group: 'applications' })),
    ...(estate.supplementaryApps ?? []).map(item => ({ path: item.path, group: 'supplementaryApps' })),
    ...(estate.portableSurfaces ?? []).map(item => ({ path: item.path, group: 'portableSurfaces' })),
  ]
  const applications = applicationEntries.map(app => {
    const configs = wranglerConfigs.filter(config => config.path.startsWith(`${app.path}/`))
    const configWorkerNames = configs.filter(config => config.kind === 'worker').flatMap(config => config.names.map(entry => entry.name))
    const ownedHosts = hosts.filter(host => host.declaredOwner === app.path)
    const runtimeNames = ownedHosts.map(host => host.productionRuntime).filter(name => name && name !== 'unmapped')
    const declaredPages = unique([...configs.filter(config => config.kind === 'pages').flatMap(config => config.names.map(entry => entry.name)), ...atlasApps.filter(item => item.app === app.path && item.pagesProject).map(item => item.pagesProject)])
    const declaredWorkers = unique([...configWorkerNames, ...runtimeNames])
    const liveWorkers = declaredWorkers.filter(name => liveNames.has(name))
    const livePages = declaredPages.filter(name => projectNames.has(name))
    const hostsServedAsDeclared = sortStrings(ownedHosts.filter(host => domainByHost.get(host.hostname)?.service === host.productionRuntime).map(host => host.hostname))
    return {
      path: app.path,
      group: app.group,
      declaredWorkers,
      declaredPagesProjects: declaredPages,
      declaredHosts: sortStrings(ownedHosts.map(host => host.hostname)),
      liveWorkers,
      livePagesProjects: livePages,
      hostsServedAsDeclared,
      status: liveWorkers.length || livePages.length || hostsServedAsDeclared.length ? 'observed' : 'not_observed',
    }
  })

  const estateNames = new Map()
  const note = (name, source) => { if (name) estateNames.set(name, unique([...(estateNames.get(name) ?? []), source])) }
  for (const service of services) for (const name of service.declaredNames) note(name, service.path)
  for (const app of applicationEntries) for (const config of wranglerConfigs.filter(item => item.kind === 'worker' && item.path.startsWith(`${app.path}/`))) for (const entry of config.names) note(entry.name, app.path)
  for (const stage of stages) for (const worker of stage.workers ?? []) note(worker.workerName, `atlas stage ${stage.stage}`)
  const runtimeOwnershipNames = new Map()
  for (const host of hosts) if (host.productionRuntime && host.productionRuntime !== 'unmapped') runtimeOwnershipNames.set(host.productionRuntime, unique([...(runtimeOwnershipNames.get(host.productionRuntime) ?? []), host.hostname]))
  const candidatePaths = [...(estate.services ?? []).map(item => item.path), ...applicationEntries.map(item => item.path)]
  const coresByPath = new Map(candidatePaths.map(path => {
    const service = services.find(item => item.path === path)
    const app = applications.find(item => item.path === path)
    return [path, new Set([basename(path), ...(service?.declaredNames ?? []), ...(app?.declaredWorkers ?? [])].flatMap(nameCores))]
  }))
  const sharesCore = (path, name) => nameCores(name).some(core => coresByPath.get(path)?.has(core))
  const candidatesFor = name => sortStrings(candidatePaths.filter(path => sharesCore(path, name)))

  const liveDeclared = []
  const liveRuntimeOwnershipOnly = []
  const liveAmbiguous = []
  const liveUndeclared = []
  for (const name of sortStrings([...liveNames])) {
    if (estateNames.has(name)) liveDeclared.push({ name, declaredBy: estateNames.get(name) })
    else if (runtimeOwnershipNames.has(name)) liveRuntimeOwnershipOnly.push({ name, hostnames: runtimeOwnershipNames.get(name), candidates: candidatesFor(name) })
    else if (candidatesFor(name).length) liveAmbiguous.push({ name, candidates: candidatesFor(name) })
    else liveUndeclared.push(name)
  }
  const servicesWithoutWorkerConfig = services.filter(service => service.status === 'no_worker_declared').map(service => ({
    path: service.path, portability: service.portability, liveNameCandidates: sortStrings([...liveNames].filter(name => sharesCore(service.path, name))),
  }))

  const atlasWorkers = new Map()
  for (const stage of stages) for (const worker of stage.workers ?? []) atlasWorkers.set(worker.workerName, { workerName: worker.workerName, service: worker.service, observed: liveNames.has(worker.workerName) })
  const stores = declarations.atlas?.stores ?? {}
  const d1ById = new Map((storage.d1Databases ?? []).map(item => [item.id, item]))
  const atlas = {
    workersNotObserved: sortBy([...atlasWorkers.values()].filter(item => !item.observed), item => item.workerName),
    pagesProjectsNotObserved: unique(atlasApps.filter(item => item.pagesProject && !projectNames.has(item.pagesProject)).map(item => item.pagesProject)),
    d1: Object.entries(stores.d1 ?? {}).map(([key, item]) => ({
      key, name: item.name, id: item.id,
      status: !d1ById.has(item.id) ? 'not_observed' : d1ById.get(item.id).name === item.name ? 'observed' : 'observed_with_different_name',
      observedName: d1ById.get(item.id)?.name ?? null,
    })),
    kv: Object.entries(stores.kv ?? {}).map(([key, id]) => ({ key, id, status: (storage.kvNamespaces ?? []).some(item => item.id === id) ? 'observed' : 'not_observed' })),
    queues: (stores.queues ?? []).map(name => ({ name, status: (storage.queues ?? []).some(item => item.name === name) ? 'observed' : 'not_observed' })),
    hyperdrive: Object.entries(stores.fortressPostgres?.hyperdriveBindings ?? {}).map(([key, id]) => ({ key, id, status: (storage.hyperdrive ?? []).some(item => item.id === id) ? 'observed' : 'not_observed' })),
  }

  return {
    observedAt: documents['workers.json']?.observedAt ?? null,
    deployedSince,
    counts,
    customDomainWorkers,
    deployedRecently,
    modifiedRecentlyWithoutDeployment,
    pagesWithoutDeployment,
    wrangler,
    runtimeOwnership: ownership,
    estate: {
      servicesNotObserved: services.filter(service => service.status === 'not_observed').map(service => ({ path: service.path, workerConfig: service.workerConfig, declaredNames: service.declaredNames, liveMisplacedNames: service.liveMisplacedNames })),
      servicesWithoutWorkerConfig,
      applicationsNotObserved: applications.filter(app => app.status === 'not_observed').map(app => ({ path: app.path, group: app.group, declaredWorkers: app.declaredWorkers, declaredPagesProjects: app.declaredPagesProjects, declaredHosts: app.declaredHosts })),
      applications,
      liveDeclared,
      liveRuntimeOwnershipOnly,
      liveAmbiguous,
      liveUndeclared,
    },
    atlas,
  }
}

const list = values => (values.length ? values.join(', ') : '(none)')

/** Plain-text rendering of compareWithRepository output. Names only; never values. */
export function formatReport(report) {
  const lines = []
  const section = (title, items) => { lines.push('', `${title} (${items.length})`); for (const item of items) lines.push(`  ${item}`); if (!items.length) lines.push('  (none)') }
  const c = report.counts
  lines.push(`Observed Cloudflare estate, observedAt ${report.observedAt ?? 'unknown'}`)
  lines.push(`  Workers ${c.workers} · custom domains ${c.customDomains} · zones ${c.zones} · zone Worker routes ${c.workerRoutes} · KV ${c.kvNamespaces} · D1 ${c.d1Databases} · R2 ${c.r2Status === 'not_enabled' ? 'not enabled' : c.r2Buckets} · queues ${c.queues} · Hyperdrive ${c.hyperdrive} · Durable Object namespaces ${c.durableObjectNamespaces} · DNS records ${c.dnsRecords} (${c.dnsRecordsProxied} proxied) · Pages projects ${c.pagesProjects}`)
  section('Workers with a custom domain', report.customDomainWorkers.map(item => `${item.worker}: ${item.hostnames.join(', ')}`))
  section(`Workers whose latest deployment is on or after ${report.deployedSince}`, report.deployedRecently.map(item => `${item.name} (${item.deployedAt}, ${item.triggeredBy ?? 'unknown trigger'})`))
  section(`Workers modified on or after ${report.deployedSince} without a deployment since then`, report.modifiedRecentlyWithoutDeployment.map(item => `${item.name} (${item.lastModified})`))
  section('Pages projects with no deployment', report.pagesWithoutDeployment)
  section('Live Workers with no wrangler config in this repository', report.wrangler.liveWithoutConfig)
  section('Live Workers matched only by a derived [env.*] name', report.wrangler.liveMatchedOnlyByDerivedName)
  section('Live Workers matched only by a `name` key outside the top level or [env.*] (TOML scoping)', report.wrangler.liveMatchedOnlyByMisplacedName.map(item => `${item.name}: ${item.configs.join(', ')}`))
  section('Wrangler Worker configs with no deployed Worker', report.wrangler.configsWithoutLiveWorker.map(item => `${item.path} [${item.names.join(', ')}]${item.liveMisplacedNames.length ? `; live misplaced name ${item.liveMisplacedNames.join(', ')}` : ''}`))
  section('Wrangler Pages configs', report.wrangler.pagesConfigs.map(item => `${item.path} [${item.names.join(', ')}] ${item.observed ? 'project observed' : 'project not observed'}`))
  section('runtime-ownership hostnames whose live custom-domain service differs from productionRuntime', report.runtimeOwnership.filter(item => item.status === 'differs').map(item => `${item.hostname}: declared ${item.declaredProductionRuntime}, observed ${item.observedService}`))
  section('runtime-ownership hostnames with no live Worker custom domain', report.runtimeOwnership.filter(item => item.status === 'no_live_custom_domain').map(item => `${item.hostname}: declared ${item.declaredProductionRuntime}; DNS ${list(item.dns)}`))
  section('runtime-ownership hostnames whose live custom-domain service matches productionRuntime', report.runtimeOwnership.filter(item => item.status === 'matches').map(item => `${item.hostname}: ${item.observedService}`))
  section('runtime-ownership hostnames declared retired that still have a live custom domain', report.runtimeOwnership.filter(item => item.declaredImplementationStatus === 'retired' && item.observedService).map(item => `${item.hostname}: ${item.observedService}`))
  section('estate.json Worker services with no live Worker', report.estate.servicesNotObserved.map(item => `${item.path} [${item.declaredNames.join(', ')}]${item.liveMisplacedNames.length ? `; live misplaced name ${item.liveMisplacedNames.join(', ')}` : ''}`))
  section('estate.json services without a Worker config (live name candidates are ambiguous, not asserted)', report.estate.servicesWithoutWorkerConfig.map(item => `${item.path} (${item.portability}): ${list(item.liveNameCandidates)}`))
  section('estate.json applications with no live Worker, Pages project or declared host', report.estate.applicationsNotObserved.map(item => `${item.path} (${item.group})`))
  section('Live Workers declared only in runtime-ownership.json', report.estate.liveRuntimeOwnershipOnly.map(item => `${item.name}: ${item.hostnames.join(', ')}`))
  section('Live Workers not declared, with ambiguous name candidates', report.estate.liveAmbiguous.map(item => `${item.name} ~ ${item.candidates.join(', ')}`))
  section('Live Workers not declared anywhere in the estate', report.estate.liveUndeclared)
  section('atlas-stage-bindings Workers not observed', report.atlas.workersNotObserved.map(item => `${item.workerName} (${item.service})`))
  section('atlas-stage-bindings Pages projects not observed', report.atlas.pagesProjectsNotObserved)
  section('atlas-stage-bindings stores not observed as declared', [
    ...report.atlas.d1.filter(item => item.status !== 'observed').map(item => `D1 ${item.name} (${item.status})`),
    ...report.atlas.kv.filter(item => item.status !== 'observed').map(item => `KV ${item.key} (${item.status})`),
    ...report.atlas.queues.filter(item => item.status !== 'observed').map(item => `queue ${item.name} (${item.status})`),
    ...report.atlas.hyperdrive.filter(item => item.status !== 'observed').map(item => `Hyperdrive ${item.key} (${item.status})`),
  ])
  return lines.join('\n')
}

// ─── Command line ─────────────────────────────────────────────────────────────────────────────

const KNOWN_FLAGS = new Set(['--check', '--report', '--json', '--help'])
const USAGE = [
  'Usage: node tools/cloudflare-snapshot.mjs [--check] [--private-out <path>] | --report [--json]',
  '  (no flag)             read the account and write config/infrastructure/cloudflare/*.json',
  '  --check               read the account and compare with the committed files, ignoring observedAt; exit 1 on drift',
  '  --report              offline: compare the committed snapshot with the repository declarations',
  '  --private-out <path>  also write each Worker\'s workers.dev and preview-URL state (with drift against the',
  '                        previous file at <path>) to <path>; refused inside the repository. Never printed.',
  'Requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID for reads. The token is never printed.',
].join('\n')

const parseArguments = argv => {
  const flags = new Set()
  const unknown = []
  let privateOut
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--private-out') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) privateOut = ''
      else { privateOut = value; index += 1 }
    }
    else if (argument.startsWith('--private-out=')) privateOut = argument.slice('--private-out='.length)
    else if (KNOWN_FLAGS.has(argument)) flags.add(argument)
    else unknown.push(argument)
  }
  return { flags, unknown, privateOut }
}

export async function run({ argv = process.argv.slice(2), env = process.env, fetchImpl = globalThis.fetch, root = repositoryRoot, now, sleep, stdout = line => console.log(line), stderr = line => console.error(line) } = {}) {
  const { flags, unknown, privateOut } = parseArguments(argv)
  if (unknown.length || flags.has('--help')) { (unknown.length ? stderr : stdout)(USAGE); return unknown.length ? 2 : 0 }
  if (privateOut !== undefined && flags.has('--report')) { stderr('--private-out needs a live read; it cannot be combined with --report'); return 2 }
  let privatePath = null
  if (privateOut !== undefined) {
    try {
      privatePath = assertPrivateOutputPath(privateOut, root)
    } catch (error) {
      stderr(error.message)
      return 2
    }
  }
  const directory = join(root, SNAPSHOT_DIR)

  if (flags.has('--report')) {
    const committed = readSnapshotFiles(directory)
    const missing = SNAPSHOT_FILES.filter(file => !committed[file])
    if (missing.length) { stderr(`Missing snapshot files: ${missing.join(', ')}`); return 2 }
    const report = compareWithRepository(committed, loadRepositoryDeclarations(root))
    stdout(flags.has('--json') ? JSON.stringify(report, null, 2) : formatReport(report))
    return 0
  }

  const token = env.CLOUDFLARE_API_TOKEN
  const accountId = env.CLOUDFLARE_ACCOUNT_ID
  const missing = [!token && 'CLOUDFLARE_API_TOKEN', !accountId && 'CLOUDFLARE_ACCOUNT_ID'].filter(Boolean)
  if (missing.length) {
    stderr(`Set ${missing.join(' and ')} in the environment (read-only Cloudflare API token; see ${SNAPSHOT_DIR}/README.md). No defaults are used.`)
    return 2
  }
  const conceal = message => String(message).split(token).join('[token]')
  let documents
  let exposure
  try {
    ({ documents, exposure } = await collectSnapshot({ accountId, token, fetchImpl, now, sleep }))
  } catch (error) {
    stderr(`Cloudflare snapshot failed: ${conceal(error?.message ?? error)}`)
    return 2
  }
  // Exposure state never reaches stdout, stderr, the exit code or the repository; only the private file.
  const writePrivate = () => {
    if (!privatePath) return
    writePrivateExposure(privatePath, exposure)
    stdout('Wrote workers.dev and preview-URL state to the private file given with --private-out.')
  }

  if (flags.has('--check')) {
    writePrivate()
    const drift = compareSnapshots(readSnapshotFiles(directory), documents)
    if (drift.length) {
      stdout(`Cloudflare snapshot drift: ${drift.length} resource(s) differ from ${SNAPSHOT_DIR} (observedAt ignored)`)
      for (const item of drift) stdout(`  ${item.change.padEnd(8)} ${item.file.padEnd(13)} ${item.resource}`)
    } else {
      stdout(`Cloudflare snapshot matches the live account (observedAt ignored).`)
    }
    const declarations = loadRepositoryDeclarations(root)
    if (declarations.estate || declarations.wranglerConfigs.length) stdout(formatReport(compareWithRepository(documents, declarations)))
    return drift.length ? 1 : 0
  }

  writeSnapshotFiles(directory, documents)
  writePrivate()
  const report = compareWithRepository(documents)
  const c = report.counts
  stdout(`Wrote ${SNAPSHOT_FILES.length} files to ${SNAPSHOT_DIR} (observedAt ${report.observedAt}): Workers ${c.workers}, custom domains ${c.customDomains}, zones ${c.zones}, zone Worker routes ${c.workerRoutes}, KV ${c.kvNamespaces}, D1 ${c.d1Databases}, R2 ${c.r2Status === 'not_enabled' ? 'not enabled' : c.r2Buckets}, queues ${c.queues}, Hyperdrive ${c.hyperdrive}, Durable Object namespaces ${c.durableObjectNamespaces}, DNS records ${c.dnsRecords}, Pages projects ${c.pagesProjects}`)
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run()
}
