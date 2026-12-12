// Builds the Service Management map of declared services from repository files:
// services/*/service.json (service manifests) and services/*/wrangler.{toml,jsonc} (Cloudflare Workers).
// A Worker is named by its production environment ([env.prod], else [env.production]) when it declares one:
// that is the deployed Worker, while the top-level name may be a development target.
//   node tools/service-map.mjs           write packages/service-management/src/generated/worker-manifests.json
//   node tools/service-map.mjs --check   exit 1 if that file is out of date
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUTPUT = 'packages/service-management/src/generated/worker-manifests.json'

function parseWranglerToml(source) {
  const config = { name: null, main: null, services: [], d1Count: 0 }
  const productionNames = {}
  let header = null
  let block = null
  for (const rawLine of source.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const arrayTable = line.match(/^\[\[\s*([^\]]+?)\s*\]\]$/)
    const table = line.match(/^\[\s*([^\]]+?)\s*\]$/)
    if (arrayTable || table) {
      header = (arrayTable ?? table)[1]
      block = null
      if (arrayTable && header === 'services') { block = { binding: null, service: null }; config.services.push(block) }
      if (arrayTable && header === 'd1_databases') config.d1Count += 1
      continue
    }
    const pair = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*"([^"]*)"/)
    if (!pair) continue
    const [, key, value] = pair
    if (header === null && (key === 'name' || key === 'main')) config[key] = value
    if ((header === 'env.prod' || header === 'env.production') && key === 'name') productionNames[header] = value
    if (block && (key === 'binding' || key === 'service')) block[key] = value
  }
  config.name = productionNames['env.prod'] ?? productionNames['env.production'] ?? config.name
  return config
}

function stripJsonComments(source) {
  let out = ''
  let inString = false
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (inString) {
      out += char
      if (char === '\\') { out += source[++i] ?? ''; continue }
      if (char === '"') inString = false
      continue
    }
    if (char === '"') { inString = true; out += char; continue }
    if (char === '/' && source[i + 1] === '/') { while (i < source.length && source[i] !== '\n') i++; out += '\n'; continue }
    if (char === '/' && source[i + 1] === '*') { i += 2; while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++; i++; continue }
    out += char
  }
  return out.replace(/,(\s*[}\]])/g, '$1')
}

function parseWranglerJsonc(source) {
  const json = JSON.parse(stripJsonComments(source))
  return {
    name: json.env?.prod?.name ?? json.env?.production?.name ?? json.name ?? null,
    main: json.main ?? null,
    services: (json.services ?? []).map((entry) => ({ binding: entry.binding ?? null, service: entry.service ?? null })),
    d1Count: (json.d1_databases ?? []).length,
  }
}

function declaresRoute(serviceDir, route) {
  const pattern = new RegExp(`['"]${route.replace(/\//g, '\\/')}['"]`)
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).some((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name !== 'node_modules' && walk(path)
    return /\.(ts|mts|js|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name) && pattern.test(readFileSync(path, 'utf8'))
  })
  const src = join(serviceDir, 'src')
  return existsSync(src) && walk(src)
}

export function buildServiceMap(root) {
  const servicesDir = join(root, 'services')
  const ids = readdirSync(servicesDir).filter((name) => statSync(join(servicesDir, name)).isDirectory()).sort()
  const serviceManifests = {}
  const workers = []
  for (const id of ids) {
    const dir = join(servicesDir, id)
    const manifestPath = join(dir, 'service.json')
    if (existsSync(manifestPath)) serviceManifests[id] = JSON.parse(readFileSync(manifestPath, 'utf8'))
    const toml = join(dir, 'wrangler.toml')
    const jsonc = join(dir, 'wrangler.jsonc')
    if (!existsSync(toml) && !existsSync(jsonc)) continue
    const config = existsSync(toml) ? parseWranglerToml(readFileSync(toml, 'utf8')) : parseWranglerJsonc(readFileSync(jsonc, 'utf8'))
    const pkgPath = join(dir, 'package.json')
    const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf8')) : {}
    workers.push({
      id,
      workerName: config.name,
      main: config.main,
      d1Count: config.d1Count,
      bindings: config.services.filter((entry) => entry.service).sort((a, b) => `${a.service}:${a.binding}`.localeCompare(`${b.service}:${b.binding}`)),
      packageName: pkg.name ?? null,
      version: pkg.version ?? null,
      description: pkg.description ?? null,
      health: declaresRoute(dir, '/health') ? '/health' : null,
      readiness: declaresRoute(dir, '/health/ready') ? '/health/ready' : null,
    })
  }
  return { schemaVersion: 'service-map.v1', serviceManifests, workers }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const content = JSON.stringify(buildServiceMap(root), null, 2) + '\n'
  const target = join(root, OUTPUT)
  if (process.argv.includes('--check')) {
    const current = existsSync(target) ? readFileSync(target, 'utf8') : ''
    if (current !== content) { console.error(`${OUTPUT} is out of date; run node tools/service-map.mjs`); process.exit(1) }
    console.log(JSON.stringify({ check: 'ok', output: OUTPUT }))
  } else {
    writeFileSync(target, content)
    console.log(JSON.stringify({ written: OUTPUT }))
  }
}
