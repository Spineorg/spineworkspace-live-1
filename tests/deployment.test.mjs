import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const root = new URL('..', import.meta.url).pathname
const config = JSON.parse(readFileSync(join(root, 'infra/deploy/profiles.json'), 'utf8'))
const hooks = JSON.parse(readFileSync(join(root, 'infra/hooks/hooks.json'), 'utf8')).hooks

test('all runtime profiles have complete deployment flows and valid targets', () => {
  for (const profile of ['development', 'customer_zero', 'external']) {
    const current = config.profiles[profile]
    assert(current)
    assert(current.allowedTargets.includes(current.defaultTarget))
    assert(current.readback)
    assert(current.environment)
    for (const stage of config.stages) assert(hooks[stage])
  }
})

test('every build hook exists and deployment remains unverified by default', () => {
  for (const stage of config.stages) assert(existsSync(join(root, hooks[stage])))
  for (const profile of ['development', 'customer_zero', 'external']) {
    const plan = JSON.parse(readFileSync(join(root, `release/deploy-${profile}.json`), 'utf8'))
    assert.equal(plan.deploymentComplete, false)
    assert.equal(plan.reconciled, false)
    assert.equal(plan.state, 'dry_run')
    assert.equal(plan.evidencePolicy.secretValuesNeverLogged, true)
  }
})

test('GCP is an explicitly gated target with no implicit apply', () => {
  assert.equal(config.targets.gcp.runtime, 'google-cloud-run')
  assert.equal(config.targets.gcp.apply, 'separate-explicit-approval')
  for (const profile of ['development', 'customer_zero', 'external']) {
    assert(config.profiles[profile].allowedTargets.includes('gcp'))
  }
  const hook = readFileSync(join(root, 'infra/hooks/gcp.sh'), 'utf8')
  assert(hook.includes('terraform -chdir=infra/gcp/terraform plan'))
  assert(hook.includes('export TF_VAR_project_id="$GOOGLE_CLOUD_PROJECT"'))
  assert(hook.includes('export TF_VAR_region="$GOOGLE_CLOUD_REGION"'))
  assert(hook.includes('export TF_VAR_bitbucket_workspace_uuid TF_VAR_bitbucket_repository_uuid TF_VAR_bitbucket_branch'))
  assert(hook.includes('GCP_DEPLOY_APPROVED'))
})

test('Composio is not registered as a compute runtime', () => {
  assert.equal(config.targets.composio.compute, false)
  assert.equal(config.targets.composio.runtime, 'integration-oauth')
})

test('every pnpm run in a service or app script names a script that exists where it runs', () => {
  const scriptsIn = dir => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts ?? {}
  const missing = []
  let checked = 0
  for (const group of ['services', 'apps']) {
    for (const name of readdirSync(join(root, group))) {
      const dir = join(root, group, name)
      if (!existsSync(join(dir, 'package.json'))) continue
      for (const [script, command] of Object.entries(scriptsIn(dir))) {
        for (const part of command.split(/&&|\|\||[;|]/)) {
          const words = part.trim().split(/\s+/)
          const pnpm = words.findIndex(word => /^pnpm(@\S+)?$/.test(word))
          const run = words.indexOf('run', pnpm)
          if (pnpm < 0 || run < 0) continue
          // `pnpm --dir ../.. run x` runs the root script x; `pnpm run x` runs the package's own script x.
          let target = dir
          for (let i = pnpm + 1; i < run; i++) {
            if (words[i] === '--dir' || words[i] === '-C') target = resolve(dir, words[++i])
            else if (words[i].startsWith('--dir=')) target = resolve(dir, words[i].slice('--dir='.length))
          }
          checked++
          if (!Object.hasOwn(scriptsIn(target), words[run + 1])) {
            missing.push(`${group}/${name} "${script}" runs "${words[run + 1]}", absent from ${relative(root, target) || 'the root'} package.json`)
          }
        }
      }
    }
  }
  assert(checked > 0, 'no pnpm run references found')
  assert.deepEqual(missing, [], `${missing.length} pnpm run reference(s) name a missing script:\n${missing.join('\n')}`)
})

// TOML as the wrangler files here write it: tables, arrays of tables, bare or quoted (dotted) keys, strings,
// numbers, booleans, arrays and inline tables. Anything else fails loudly rather than being misread.
function parseToml(text) {
  const root = {}
  let table = root
  let i = 0
  const fail = message => { throw new Error(`${message} at line ${text.slice(0, i).split('\n').length}`) }
  const skip = newlines => {
    for (;;) {
      if (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || (newlines && text[i] === '\n')) i++
      else if (text[i] === '#') while (i < text.length && text[i] !== '\n') i++
      else return
    }
  }
  const string = () => {
    const quote = text[i]
    if (text.startsWith(quote.repeat(3), i)) fail('multi-line string')
    let out = ''
    for (i++; text[i] !== quote;) {
      if (i >= text.length || text[i] === '\n') fail('unterminated string')
      if (quote === "'" || text[i] !== '\\') { out += text[i++]; continue }
      const escape = text[++i]
      const simple = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' }
      if (escape in simple) { out += simple[escape]; i++; continue }
      const width = { u: 4, U: 8 }[escape] ?? fail('unknown escape')
      out += String.fromCodePoint(parseInt(text.slice(i + 1, i + 1 + width), 16))
      i += width + 1
    }
    i++
    return out
  }
  const key = () => {
    const parts = []
    for (;;) {
      skip(false)
      if (text[i] === '"' || text[i] === "'") parts.push(string())
      else {
        const bare = /^[A-Za-z0-9_-]+/.exec(text.slice(i))?.[0] ?? fail('key expected')
        parts.push(bare)
        i += bare.length
      }
      skip(false)
      if (text[i] !== '.') return parts
      i++
    }
  }
  const descend = (object, path) => {
    for (const part of path) {
      object[part] ??= {}
      object = Array.isArray(object[part]) ? object[part].at(-1) : object[part]
    }
    return object
  }
  const assign = (object, path, value) => {
    const target = descend(object, path.slice(0, -1))
    if (Object.hasOwn(target, path.at(-1))) fail(`duplicate key ${path.join('.')}`)
    target[path.at(-1)] = value
  }
  const value = () => {
    skip(false)
    if (text[i] === '"' || text[i] === "'") return string()
    if (text[i] === '[') {
      const items = []
      for (i++; ;) {
        skip(true)
        if (text[i] === ']') { i++; return items }
        items.push(value())
        skip(true)
        if (text[i] === ',') i++
        else if (text[i] !== ']') fail('"," or "]" expected')
      }
    }
    if (text[i] === '{') {
      const object = {}
      for (i++; ;) {
        skip(false)
        if (text[i] === '}' && !Object.keys(object).length) { i++; return object }
        const path = key()
        if (text[i++] !== '=') fail('"=" expected')
        assign(object, path, value())
        skip(false)
        if (text[i] === '}') { i++; return object }
        if (text[i++] !== ',') fail('"," or "}" expected')
      }
    }
    const scalar = /^(?:true|false|[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?=[\s,\]}#]|$)/.exec(text.slice(i))?.[0] ?? fail('value expected')
    i += scalar.length
    return scalar === 'true' ? true : scalar === 'false' ? false : Number(scalar.replace(/_/g, ''))
  }
  for (;;) {
    skip(true)
    if (i >= text.length) return root
    if (text[i] === '[') {
      const array = text[i + 1] === '['
      i += array ? 2 : 1
      const path = key()
      if (!text.startsWith(array ? ']]' : ']', i)) fail('"]" expected')
      i += array ? 2 : 1
      const parent = descend(root, path.slice(0, -1))
      if (array) (parent[path.at(-1)] ??= []).push(table = {})
      else table = descend(parent, [path.at(-1)])
    } else {
      const path = key()
      if (text[i++] !== '=') fail('"=" expected')
      assign(table, path, value())
    }
    skip(false)
    if (i < text.length && text[i] !== '\n') fail('end of line expected')
  }
}

const readWrangler = path => {
  const source = readFileSync(path, 'utf8')
  if (path.endsWith('.toml')) return parseToml(source)
  return JSON.parse(source
    .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, match => (match.startsWith('"') ? match : ''))
    .replace(/,(\s*[}\]])/g, '$1'))
}

const wranglerConfigs = dir => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  if (entry.isDirectory()) {
    return entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist' ? [] : wranglerConfigs(join(dir, entry.name))
  }
  return /^wrangler(\.[\w-]+)?\.(toml|jsonc?)$/.test(entry.name) ? [join(dir, entry.name)] : []
})

// Wrangler 4 lets a named environment inherit these keys from the top level. Everything else it deploys, vars,
// define and every binding included, comes from the environment alone.
const INHERITED_BY_ENVIRONMENTS = new Set([
  'account_id', 'assets', 'base_dir', 'build', 'cache', 'compatibility_date', 'compatibility_flags', 'compliance_region',
  'find_additional_modules', 'first_party_worker', 'jsx_factory', 'jsx_fragment', 'keep_names', 'limits', 'logfwdr', 'logpush',
  'main', 'migrations', 'minify', 'no_bundle', 'observability', 'placement', 'preserve_file_names', 'preview_urls',
  'python_modules', 'route', 'routes', 'rules', 'triggers', 'tsconfig', 'upload_source_maps', 'usage_model', 'workers_dev',
])
// Settings of the whole file, the same for every deploy of it.
const WHOLE_FILE = new Set(['name', 'env', 'legacy_env', 'send_metrics', 'dev', 'site', 'keep_vars', 'alias', 'wasm_modules', 'text_blobs', 'data_blobs', '$schema'])

test('a bare wrangler deploy never sends non-production settings to a production Worker', () => {
  // A bare `wrangler deploy` uploads the top-level configuration to the Worker the top-level name names. When that
  // is also the name of [env.prod] or [env.production], the bare deploy replaces the live Worker, so the top-level
  // configuration must then be the production one: exactly what `wrangler deploy --env prod` would upload.
  const configs = wranglerConfigs(root)
  assert(configs.length > 0, 'no wrangler configs found')
  const hazards = []
  let production = 0
  for (const path of configs) {
    const config = readWrangler(path)
    for (const environment of ['prod', 'production']) {
      const env = config.env?.[environment]
      if (!env) continue
      production++
      if (config.name === undefined || env.name !== config.name) continue
      const keys = new Set([...Object.keys(config), ...Object.keys(env)].filter(key => !WHOLE_FILE.has(key)))
      const differing = [...keys].filter(key => !isDeepStrictEqual(config[key], Object.hasOwn(env, key) ? env[key] : INHERITED_BY_ENVIRONMENTS.has(key) ? config[key] : undefined))
      if (differing.length) hazards.push(`${relative(root, path)}: a bare deploy updates ${config.name}, the [env.${environment}] Worker, but differs from --env ${environment} in ${differing.join(', ')}`)
    }
  }
  assert(production > 0, 'no wrangler config declares [env.prod] or [env.production]')
  assert.deepEqual(hazards, [], `${hazards.length} wrangler config(s) would push non-production settings onto a production Worker:\n${hazards.join('\n')}`)
})

const PRODUCTION_ENVIRONMENTS = ['prod', 'production']

// The hostnames a deploy target claims: a named environment's own route or routes, or the top level's when it sets
// neither (Wrangler inherits them). The top-level target is the one a bare `wrangler deploy` reaches.
const claimedHosts = (config, env) => {
  const source = env && (Object.hasOwn(env, 'routes') || Object.hasOwn(env, 'route')) ? env : config
  return [source.routes ?? [], source.route ?? []].flat()
    .map(route => (typeof route === 'string' ? route : route?.pattern))
    .filter(Boolean)
    .map(pattern => pattern.split('/')[0])
}

test('no non-production deploy target claims a hostname the production Worker serves', () => {
  // A custom domain or route belongs to one Worker. A bare or test deploy that claims the production hostname moves
  // that live domain off the production Worker, so only the production target may claim it.
  const clashes = []
  for (const path of wranglerConfigs(root)) {
    const config = readWrangler(path)
    for (const environment of PRODUCTION_ENVIRONMENTS) {
      const env = config.env?.[environment]
      if (!env) continue
      const live = new Set(claimedHosts(config, env))
      const others = [['top level', config.name, claimedHosts(config)]]
      for (const [name, other] of Object.entries(config.env)) {
        if (!PRODUCTION_ENVIRONMENTS.includes(name)) others.push([`[env.${name}]`, other.name, claimedHosts(config, other)])
      }
      for (const [target, worker, hosts] of others) {
        if (worker === env.name) continue // the same Worker: the bare-deploy test above covers it
        for (const host of hosts) {
          if (live.has(host)) clashes.push(`${relative(root, path)}: ${target} (${worker}) claims ${host}, which [env.${environment}] (${env.name}) serves`)
        }
      }
    }
  }
  assert.deepEqual(clashes, [], `${clashes.length} non-production target(s) would take a production hostname:\n${clashes.join('\n')}`)
})

test('each release includes the Service Management screen, API, package and endpoint contract', () => {
  const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'))
  for (const profile of ['development', 'customer_zero', 'external']) {
    const release = read('release/' + profile + '.json')
    const paths = release.packages.map(item => item.path)
    for (const path of ['packages/service-management-ui','services/service-management-api','packages/service-management']) {
      assert(paths.includes(path), profile + ' is missing ' + path)
    }
    for (const key of ['serviceManagementEndpoints','serviceManagementWorker','serviceManagementMigration']) {
      assert.match(release.evidence[key], /^sha256:[a-f0-9]{64}$/)
    }
    assert.equal(release.publication.runtime.observed, false)
  }
})
