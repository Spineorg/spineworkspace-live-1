// Reads a Wrangler configuration the way Wrangler 4 does, and reports the configuration hazards that
// make a deploy untraceable or dangerous before anything is uploaded.
//
// Resolution rules mirror wrangler 4.76.0 (wrangler-dist/cli.js, normalizeAndValidateEnvironment):
//   - an [env.<name>] block's Worker name is env.name, or "<top-level name>-<env>" when env.name is absent;
//   - route/routes, triggers, migrations and assets are inheritable: an env block without them uses
//     the top-level value;
//   - vars and every resource binding are not inheritable: an env block only has the ones it declares.

import { readFileSync } from 'node:fs'
import { parseToml } from './toml.mjs'

export class ConfigError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ConfigError'
  }
}

// Keys that only mean something at the top level or directly inside [env.<name>].
export const IDENTITY_KEYS = ['name', 'main', 'compatibility_date', 'compatibility_flags']
// Tables whose keys are chosen by the author, so a key called "name" there is legitimate.
const FREE_FORM_TABLES = new Set(['vars', 'define', 'alias', 'unsafe'])

// Binding declarations whose entries carry the binding name in `binding` (or `name`).
const ARRAY_BINDING_KEYS = [
  'kv_namespaces', 'd1_databases', 'r2_buckets', 'services', 'analytics_engine_datasets', 'vectorize',
  'hyperdrive', 'secrets_store_secrets', 'workflows', 'dispatch_namespaces', 'mtls_certificates',
  'pipelines', 'ratelimits', 'send_email', 'worker_loaders', 'vpc_services',
]
const SINGLE_BINDING_KEYS = ['ai', 'browser', 'images', 'version_metadata', 'media']
const NESTED_BINDING_KEYS = [['durable_objects', 'bindings'], ['queues', 'producers'], ['unsafe', 'bindings'], ['logfwdr', 'bindings']]
const MAP_BINDING_KEYS = ['vars', 'wasm_modules', 'text_blobs', 'data_blobs']

export function parseJsonc(text) {
  let out = ''
  let i = 0
  const skipTrivia = from => {
    let j = from
    for (;;) {
      while (j < text.length && /\s/.test(text[j])) j++
      if (text.startsWith('//', j)) { while (j < text.length && text[j] !== '\n') j++; continue }
      if (text.startsWith('/*', j)) { const end = text.indexOf('*/', j + 2); j = end === -1 ? text.length : end + 2; continue }
      return j
    }
  }
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      out += text.slice(i, j + 1)
      i = j + 1
      continue
    }
    if (text.startsWith('//', i)) { while (i < text.length && text[i] !== '\n') i++; continue }
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2)
      const comment = text.slice(i, end === -1 ? text.length : end + 2)
      out += comment.replace(/[^\n]/g, ' ') // keep line numbers stable for JSON.parse errors
      i = end === -1 ? text.length : end + 2
      continue
    }
    if (ch === ',') {
      const next = text[skipTrivia(i + 1)]
      if (next === '}' || next === ']') { i++; continue } // trailing comma
    }
    out += ch
    i++
  }
  return JSON.parse(out)
}

export function parseWranglerConfig(text, path) {
  if (/\.toml$/i.test(path)) {
    const { value, assignments } = parseToml(text)
    return { path, format: 'toml', raw: value, assignments }
  }
  if (/\.jsonc?$/i.test(path)) return { path, format: 'json', raw: parseJsonc(text), assignments: [] }
  throw new ConfigError(`${path}: not a Wrangler configuration file (expected .toml, .json or .jsonc)`)
}

export function loadWranglerConfig(path, displayPath = path) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    throw new ConfigError(`${displayPath}: cannot read the file (${error.code ?? error.message})`)
  }
  try {
    return parseWranglerConfig(text, displayPath)
  } catch (error) {
    if (error instanceof ConfigError) throw error
    throw new ConfigError(`${displayPath}: cannot parse the file: ${error.message}`)
  }
}

export function environmentNames(raw) {
  return isObject(raw.env) ? Object.keys(raw.env) : []
}

// One entry per deployable block: the top level, then each [env.<name>].
export function workerBlocks(raw) {
  const top = nonEmptyString(raw.name)
  const blocks = [{ env: null, name: top }]
  for (const env of environmentNames(raw)) {
    const block = isObject(raw.env[env]) ? raw.env[env] : {}
    blocks.push({ env, name: nonEmptyString(block.name) ?? (top ? `${top}-${env}` : null) })
  }
  return blocks
}

// Keys that TOML scoped to a table other than the top level or [env.<name>]. The classic case is
// services/capability/wrangler.toml, where `name` and `main` follow [observability.traces].
export function findMisplacedKeys(config) {
  const found = []
  for (const assignment of config.assignments ?? []) {
    if (assignment.tableKind !== 'table' || assignment.key.length !== 1) continue
    const [key] = assignment.key
    if (!IDENTITY_KEYS.includes(key)) continue
    const table = assignment.table
    const identityScope = table.length === 0 || (table.length === 2 && table[0] === 'env')
    if (identityScope || table.some(part => FREE_FORM_TABLES.has(part))) continue
    found.push({ line: assignment.line, key, table: `[${table.join('.')}]` })
  }
  return found
}

// Configuration-wide hazards. Any of them refuses the deploy, whichever block was selected.
// productionEnvironments names the env blocks that hold production Workers (infra/deploy/workers.json).
export function configHazards(config, { productionEnvironments = ['prod', 'production'] } = {}) {
  const hazards = []
  for (const misplaced of findMisplacedKeys(config)) {
    hazards.push({
      id: 'misplaced-key',
      message: `${config.path}:${misplaced.line}: "${misplaced.key}" sits after the table header ${misplaced.table}, so TOML assigns it to that table, not to the Worker. Move it above the first table header.`,
    })
  }
  const raw = config.raw
  if (raw.legacy_env === false) {
    hazards.push({ id: 'service-environments', message: `${config.path}: legacy_env = false (service environments) is not supported; Worker names cannot be resolved the Wrangler 4 way.` })
  }
  const blocks = workerBlocks(raw)
  const [top, ...envs] = blocks
  if (envs.length && top.name) {
    const reused = envs.filter(block => block.name === top.name && productionEnvironments.includes(block.env))
    if (reused.length) {
      hazards.push({
        id: 'top-level-name-reused',
        message: `${config.path}: the top-level name "${top.name}" is also the production Worker name of ${reused.map(block => `[env.${block.env}]`).join(', ')}. A bare \`wrangler deploy\` without --env would push the top-level bindings to that production Worker. Give the top level its own name (for example "${top.name}-dev") or remove the env blocks.`,
      })
    }
  }
  const byName = new Map()
  for (const block of envs) {
    if (!block.name) continue
    byName.set(block.name, [...(byName.get(block.name) ?? []), block.env])
  }
  for (const [name, envNames] of byName) {
    if (envNames.length > 1) {
      hazards.push({
        id: 'duplicate-worker-name',
        message: `${config.path}: ${envNames.map(env => `[env.${env}]`).join(' and ')} all resolve to the Worker "${name}". Keep one block per Worker.`,
      })
    }
  }
  return hazards
}

// Chooses the block to deploy. Returns { env, block, workerName, errors }.
export function selectBlock(config, { env = null, topLevel = false } = {}) {
  const raw = config.raw
  const envNames = environmentNames(raw)
  const errors = []
  if (env && topLevel) errors.push('Pass either --env <name> or --top-level, not both.')
  if (env && !envNames.includes(env)) {
    errors.push(envNames.length
      ? `${config.path} has no [env.${env}] block. Available: ${envNames.join(', ')}.`
      : `${config.path} declares no env blocks, so --env ${env} would deploy to an unintended Worker named "${raw.name ?? '?'}-${env}". Omit --env.`)
  }
  if (!env && !topLevel && envNames.length) {
    errors.push(`${config.path} declares env blocks (${envNames.join(', ')}). Choose one explicitly with --env <name>, or pass --top-level to deploy the top-level Worker.`)
  }
  const selected = env && envNames.includes(env) ? env : null
  const block = selected ? (isObject(raw.env[selected]) ? raw.env[selected] : {}) : raw
  const workerName = workerBlocks(raw).find(entry => entry.env === selected)?.name ?? null
  if (!errors.length && !workerName) {
    errors.push(`${config.path}${selected ? ` [env.${selected}]` : ''} does not resolve to a Worker name.`)
  }
  return { env: selected, block, workerName, errors }
}

function inherited(raw, selection, key) {
  const block = selection.block
  if (block !== raw && block[key] !== undefined) return block[key]
  return raw[key]
}

// Routes and custom domains the selected block declares, after inheritance.
export function declaredRoutes(raw, selection) {
  const routes = inherited(raw, selection, 'routes')
  const route = inherited(raw, selection, 'route')
  const list = routes ?? (route ? [route] : [])
  return (Array.isArray(list) ? list : []).map(entry => {
    if (typeof entry === 'string') return { pattern: entry, customDomain: false, zoneId: null, zoneName: null }
    return {
      pattern: String(entry?.pattern ?? ''),
      customDomain: entry?.custom_domain === true,
      zoneId: entry?.zone_id ?? null,
      zoneName: entry?.zone_name ?? null,
    }
  })
}

export function declaredCrons(raw, selection) {
  const triggers = inherited(raw, selection, 'triggers')
  return Array.isArray(triggers?.crons) ? triggers.crons.map(String) : []
}

export function declaredMigrations(raw, selection) {
  const migrations = inherited(raw, selection, 'migrations')
  return Array.isArray(migrations) ? migrations : []
}

// Binding names that `wrangler versions upload` will send for the selected block. Secrets are not
// declared in the configuration; the upload keeps the Worker's existing secrets.
export function declaredBindingNames(raw, selection) {
  const block = selection.block
  const names = new Set()
  const add = entry => {
    const name = isObject(entry) ? (entry.binding ?? entry.name) : null
    if (typeof name === 'string' && name) names.add(name)
  }
  for (const key of MAP_BINDING_KEYS) if (isObject(block[key])) for (const name of Object.keys(block[key])) names.add(name)
  for (const key of ARRAY_BINDING_KEYS) for (const entry of asArray(block[key])) add(entry)
  for (const key of SINGLE_BINDING_KEYS) if (isObject(block[key])) add({ binding: block[key].binding })
  for (const [outer, inner] of NESTED_BINDING_KEYS) for (const entry of asArray(block[outer]?.[inner])) add(entry)
  const assets = inherited(raw, selection, 'assets')
  if (isObject(assets) && assets.binding) names.add(assets.binding)
  return names
}

// Mirrors wrangler's getMigrationsToUpload(): which Durable Object migration steps an upload applies.
export function pendingMigrations(migrations, liveTag) {
  if (!migrations.length) return { state: 'none', steps: [] }
  if (!liveTag) return { state: 'all', steps: migrations }
  const index = migrations.findIndex(migration => migration.tag === liveTag)
  if (index === -1) return { state: 'live-tag-not-in-config', steps: migrations }
  if (index === migrations.length - 1) return { state: 'in-sync', steps: [] }
  return { state: 'pending', steps: migrations.slice(index + 1) }
}

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonEmptyString(value) {
  return typeof value === 'string' && value ? value : null
}
