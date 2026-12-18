// Production settings and API-key contract.
//
// Declares every setting, secret and API key each deployment target needs and where it comes from
// (config/environments/settings-contract.json, state "declared"), and records which of them are present today
// (config/environments/settings-observed.json, state "observed"). Names only: no value is ever read into either
// file, and anything an Infisical or GitHub response carries besides a name is dropped where it arrives.
//
//   node tools/settings-contract.mjs --check     offline: re-derive the referenced names from the sources and
//                                                exit 1 on drift between code and contract (prints names only)
//   node tools/settings-contract.mjs --write     offline: regenerate the contract; curated purposes are kept
//   node tools/settings-contract.mjs --observe   network: refresh the observation from the Infisical REST API
//                                                (INFISICAL_TOKEN, INFISICAL_PROJECT_ID) and from gh
//       --infisical-snapshot <file>   use a names-only snapshot captured another way instead of the REST API
//       --repo <owner/name>           GitHub repository (default: the release authority in the estate)
//
// Sources: infra/docker (Compose, Dockerfiles, .env examples), tools/bind-secrets.mjs (Infisical binding and its
// aliases), config/environments/registry.json, config/infrastructure/estate.json, every wrangler config and the
// Worker Env types, .github/workflows, frontend builds and .env examples, and process.env reads in the Platform API.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

export const CONTRACT_PATH = 'config/environments/settings-contract.json'
export const OBSERVED_PATH = 'config/environments/settings-observed.json'
export const WORKERS_SNAPSHOT_PATH = 'config/infrastructure/cloudflare/workers.json'
const CONTRACT_VERSION = 'spine-settings-contract.v1'
const OBSERVED_VERSION = 'spine-settings-observed.v1'
const BIND_SECRETS = 'tools/bind-secrets.mjs'
const COMPOSE_PROD = 'infra/docker/docker-compose.prod.yml'
const COMPOSE_DEV = 'infra/docker/docker-compose.dev.yml'
const COMPOSE_CI = 'infra/docker/docker-compose.ci.yml'
const ENV_PRODUCTION_EXAMPLE = 'infra/docker/.env.production.example'
const ENV_SANDBOX_EXAMPLE = 'infra/docker/.env.sandbox.example'
const ENV_CLOUD_SANDBOX_EXAMPLE = 'infra/docker/.env.cloud-sandbox.example'
const PLATFORM_API = 'apps/platform/api'
const DEFAULT_SITE = 'https://app.infisical.com'

const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', 'build', '.next', '.open-next', '.wrangler', '.vercel', '.turbo', 'coverage', '.git', 'out', 'test-results', '.npm-cache'])
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
const NON_RUNTIME_FILE = /(?:^|\/)(?:test|tests|__tests__|test-support|fixtures?|__mocks__|e2e|scripts)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|\.d\.ts$/
const VITE_BUILTINS = new Set(['DEV', 'PROD', 'MODE', 'SSR', 'BASE_URL'])
// Set by the runner or the shell, never by a deployment store.
const RUNNER_PROVIDED = new Set(['CI', 'HOME', 'PATH', 'PWD', 'SHELL', 'USER', 'TMPDIR', 'TERM', 'LANG', 'HOSTNAME', 'IFS', 'OLDPWD', 'UID', 'RANDOM', 'LINENO', 'SECONDS'])

const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0)
export const uniqueSorted = values => [...new Set(values.filter(value => typeof value === 'string' && value !== ''))].sort(compare)
const byName = (left, right) => compare(left.name, right.name)
const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const entries = value => (isMap(value) ? Object.entries(value).filter(([key]) => !key.startsWith('__')) : [])
const scalar = value => (isMap(value) && '__scalar' in value ? value.__scalar : typeof value === 'string' ? value : null)
const unquote = text => (typeof text === 'string' ? text.trim().replace(/^(["'])([\s\S]*)\1$/, '$2') : text)
const within = (file, directories) => directories.some(directory => file === directory || file.startsWith(`${directory}/`))
/** Whether a name is an instance of a dynamic pattern such as SERVICE_MANAGEMENT_*_URL. */
export const matchesPattern = (pattern, name) => new RegExp(`^${pattern.split('*').map(part => part.replace(/[^A-Z0-9_]/g, '')).join('[A-Z0-9_]+')}$`).test(name)

// ---------------------------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------------------------

/** Whether a setting name denotes a secret. Browser-exposed names (VITE_, NEXT_PUBLIC_) and switches never do. */
export function isSecretName(name) {
  if (/^(?:VITE_|NEXT_PUBLIC_|RUN_)/.test(name)) return false
  if (/(?:PUBLISHABLE_KEY|PUBLIC_KEY)$/.test(name)) return false
  if (/(?:_ENABLED|_PREVIEW|_PERSISTENCE|_APPROVED|_MODE|_COUNT|_SECONDS|_MINUTES|_HOURS|_DAYS|_MS|_TTL|_SIZE|_LIMIT|_VERSION)$/.test(name)) return false
  if (/(?:DATABASE_URL|DATABASE_URI|_DB_URL|CONNECTION_STRING|REDIS_URL|_DSN|WEBHOOK|WEBHOOK_URL)$/.test(name)) return true
  if (/(?:_KEY_ID|_ID|_URL|_URI|_HOST|_ORIGIN|_ORIGINS|_ENDPOINT|_REGION|_BUCKET|_DOMAIN|_PATH|_NAME|_ISSUER|_AUDIENCE)$/.test(name)) return false
  return /(?:SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|CREDENTIAL|API_KEY|_KEY$|^KEY$|_KEY_|_PAT$)/.test(name)
}

// Purposes taken from the code that reads each production-container setting (file in the trailing comment).
// They outrank .env section labels, which name a group rather than what a setting does.
const CODE_PURPOSES = {
  CLERK_FRONTEND_HOST: 'Clerk frontend API host allowed by the Content Security Policy of the Platform and the Workbench', // apps/platform/api/lib/vite.ts, infra/docker/workbench-headers.mjs
  CUSTOMER_ZERO_PREVIEW: 'Serves customer-zero preview fixtures when 1, outside production only', // services/spine-fabric/src/index.ts
  DATABASE_URL: 'Platform database connection string (fortress PostgreSQL); the binder also derives the Compose MySQL credentials from it', // apps/platform/api/services/current-membership.ts, tools/bind-secrets.mjs
  FABRIC_REQUIRE_OAUTH: 'Requires OAuth for Spine Fabric unless 0 outside production', // packages/spine-fabric/src/auth.ts
  GATEWAY_HEALTH_URL: 'Gateway health URL checked by the Platform environment configuration', // apps/platform/api/services/environment-configuration.ts
  GOVERNED_EXECUTION_PERSISTENCE: 'Persistence mode for governed execution receipts', // packages/database/src/governed-execution.ts
  MCP_REQUIRE_OAUTH: 'Requires OAuth on the MCP connector unless 0 outside production', // services/mcp-connector/src/auth.ts
  MCP_SAMPLE_DATA: 'Serves MCP connector sample data when 1, outside production only', // services/mcp-connector/src/index.ts
  MYSQL_DATABASE: 'MySQL database name for the Compose database; derived from DATABASE_URL by the binder', // tools/bind-secrets.mjs
  MYSQL_PASSWORD: 'MySQL application password for the Compose database; derived from DATABASE_URL by the binder', // tools/bind-secrets.mjs
  MYSQL_ROOT_PASSWORD: 'MySQL root password for the Compose database; derived from DATABASE_URL by the binder', // tools/bind-secrets.mjs
  MYSQL_USER: 'MySQL application user for the Compose database; derived from DATABASE_URL by the binder', // tools/bind-secrets.mjs
  NODE_ENV: 'Runtime mode; production disables preview fixtures and sample fallbacks', // apps/platform/api/lib/env.ts, services/mcp-connector/src/index.ts
  ONE_AUTH_AUDIENCE: 'Expected audience of One Auth (Clerk) bearer tokens', // apps/platform/api/services/one-auth.ts
  ONE_AUTH_ISSUER: 'Expected issuer of One Auth (Clerk) bearer tokens', // apps/platform/api/services/one-auth.ts
  ONE_AUTH_JWKS_URL: 'JWKS URL used to verify One Auth (Clerk) bearer tokens', // apps/platform/api/services/one-auth.ts
  PLATFORM_BILLING_URL: 'Platform billing endpoint the payment gateway forwards to; without it the gateway answers configuration_required', // services/payment-gateway/src/index.ts
  PLATFORM_EXECUTION_URL: 'Platform execution endpoint the execution service forwards to; without it the service answers configuration_required', // services/execution/src/index.ts
  PORT: 'HTTP listen port', // apps/platform/api/boot.ts, services/mcp-connector/src/index.ts
  SERVICE_MANAGEMENT_GATEWAY_URL: 'Probe URL for the gateway in Service Management (one SERVICE_MANAGEMENT_<SERVICE>_URL)', // apps/platform/api/services/service-management.ts
  SPINE_FABRIC_DATABASE_ENGINE: 'Spine Fabric SQL engine; inferred from the connection URL when unset', // packages/database/src/fabric.ts
  SPINE_FABRIC_DATABASE_URL: 'Spine Fabric SQL plane connection string; falls back to DATABASE_URL', // packages/database/src/fabric.ts
  SPINE_FABRIC_OBJECT_ACCESS_KEY_ID: 'Static access key ID for the Spine Fabric object store; falls back to R2_ACCESS_KEY_ID', // packages/spine-fabric/src/storage.ts
  SPINE_FABRIC_OBJECT_BUCKET: 'Bucket for Spine Fabric artifacts', // packages/spine-fabric/src/storage.ts
  SPINE_FABRIC_OBJECT_ENDPOINT: 'S3-compatible endpoint of the Spine Fabric object store', // packages/spine-fabric/src/storage.ts
  SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE: 'Uses path-style S3 addressing when 1', // packages/spine-fabric/src/storage.ts
  SPINE_FABRIC_OBJECT_PROVIDER: 'S3-compatible provider of the Spine Fabric object store', // packages/spine-fabric/src/storage.ts
  SPINE_FABRIC_OBJECT_REGION: 'Region of the Spine Fabric object store', // packages/spine-fabric/src/storage.ts
  SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY: 'Static secret access key for the Spine Fabric object store; falls back to R2_SECRET_ACCESS_KEY', // packages/spine-fabric/src/storage.ts
  SPINE_GATEWAY_URL: 'Spine gateway base URL for governed capability calls from the Platform and the MCP connector; production has no sample fallback', // apps/platform/api/services/capability-transport.ts, services/mcp-connector/src/handlers.ts
  SPINE_MONOREPO_ROOT: 'Repository root inside the image, used to locate migrations and contracts', // packages/database/src/index.ts
  START_COMMAND: 'Command the Node image starts', // infra/docker/Dockerfile.node
  UPSTREAM_GATEWAY_URL: 'Upstream gateway the gateway service proxies to (HTTPS, no credentials)', // services/gateway/src/index.ts
  VITE_CLERK_PUBLISHABLE_KEY: 'Public Clerk key compiled into the Platform and Workbench bundles', // apps/platform/src/providers/auth.tsx, packages/workbench-ui/src/auth.tsx
  VITE_PLATFORM_API_URL: 'Platform API origin compiled into the Workbench bundle', // packages/workbench-ui/src/api-origin.ts
  VITE_PLATFORM_APP_URL: 'Platform app link on the marketing site', // apps/marketing/src/data/app-entry-links.ts
  VITE_WORKSPACE_APP_URL: 'Workspace app link on the marketing site', // apps/marketing/src/data/app-entry-links.ts
  WORKBENCH_ORIGINS: 'Origins allowed to call the Platform API from a deployed Workbench (CORS)', // apps/platform/api/lib/workbench-cors.ts
}

const UNSAFE_TEXT = /[A-Fa-f0-9]{24,}|[A-Za-z0-9+/=_-]{40,}|:\/\/[^\s/]*:[^\s/]*@|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b(?:sk|pk|rk)_(?:live|test)_|\bsk-|\bghp_|github_pat_|\bxox[abprs]-|AKIA[0-9A-Z]{8}|-----BEGIN|Bearer |eyJ[A-Za-z0-9]/

/** A short purpose from a code or configuration comment, or null when the comment is unusable. */
export function purposeFromComment(text) {
  if (typeof text !== 'string') return null
  const lines = text.split('\n').map(line => line.replace(/^[\s#/*!]+/, '').trim()).filter(Boolean)
  const header = lines[0] && /[─━═]{2,}/.test(lines[0]) ? lines.shift().replace(/[─━═]+/g, ' ').replace(/\s+/g, ' ').trim() : null
  // Names only: a URL in a comment is a value (usually a default), so it is redacted.
  let body = lines.filter(line => !/^[A-Z][A-Z0-9_]{2,}\s*=/.test(line)).join(' ').replace(/`/g, '').replace(/\bhttps?:\/\/[^\s)'"]+?(?=[.,;:]?(?:\s|$))/g, '<url>').replace(/\s+/g, ' ').trim()
  body = body.replace(/^[\s:—–-]+|[\s:—–-]+$/g, '')
  const sentence = body ? (body.match(/^(.+?[.!?])(?:\s|$)/)?.[1] ?? body) : ''
  let purpose = header && sentence ? `${header}: ${sentence}` : header || sentence
  if (!purpose || purpose.length < 4 || UNSAFE_TEXT.test(purpose)) return null
  // Section labels ("Variables", "Secrets") say where a name sits, not what it is for.
  if (/^(?:(?:environment|worker|runtime|plain|public|optional|required)\s+)?(?:variables?|vars|secrets?|bindings?|config(?:uration)?|settings?|env)[.:]?$/i.test(purpose)) return null
  if (purpose.length > 160) purpose = `${purpose.slice(0, 157).replace(/\s+\S*$/, '')}...`
  return purpose
}

// ---------------------------------------------------------------------------------------------------------------
// Repository files
// ---------------------------------------------------------------------------------------------------------------

/** Tracked and untracked-but-not-ignored files, so derivation never depends on build output or local secrets. */
export function repositoryFiles(root) {
  try {
    const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 })
    const files = output.toString('utf8').split('\0').filter(Boolean)
    if (files.length) {
      return files.filter(file => !file.split('/').some(part => SKIP_DIRECTORIES.has(part)) && existsSync(join(root, file))).sort(compare)
    }
  } catch { /* not a git checkout: walk the directory instead */ }
  const files = []
  const walk = directory => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      if (SKIP_DIRECTORIES.has(entry.name)) continue
      const path = directory ? `${directory}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) files.push(path)
    }
  }
  walk('')
  return files.sort(compare)
}

// ---------------------------------------------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------------------------------------------

/** A TOML reader for wrangler configuration: tables, arrays of tables, inline tables, arrays and strings. */
export function parseToml(source) {
  const src = source.replace(/\r\n/g, '\n')
  const data = {}
  const comments = {}
  let i = 0
  let table = data
  let tablePath = []
  let pending = []
  const fail = message => { throw new Error(`TOML ${message} at line ${src.slice(0, i).split('\n').length}`) }
  const skipWs = () => { while (src[i] === ' ' || src[i] === '\t') i++ }
  const skipBlank = () => {
    for (;;) {
      while (src[i] === ' ' || src[i] === '\t' || src[i] === '\n') i++
      if (src[i] !== '#') return
      while (i < src.length && src[i] !== '\n') i++
    }
  }
  const comment = () => { const start = ++i; while (i < src.length && src[i] !== '\n') i++; return src.slice(start, i).trim() }
  const basic = () => {
    i++
    let out = ''
    while (i < src.length && src[i] !== '"') {
      if (src[i] === '\n') fail('newline in string')
      if (src[i] === '\\') {
        const next = src[i + 1]
        if (next === 'u' || next === 'U') { const size = next === 'u' ? 4 : 8; out += String.fromCodePoint(parseInt(src.slice(i + 2, i + 2 + size), 16)); i += 2 + size; continue }
        out += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' }[next] ?? next
        i += 2
        continue
      }
      out += src[i++]
    }
    if (src[i] !== '"') fail('unterminated string')
    i++
    return out
  }
  const literal = () => { const start = ++i; while (i < src.length && src[i] !== "'" && src[i] !== '\n') i++; if (src[i] !== "'") fail('unterminated string'); return src.slice(start, i++) }
  const multiline = quote => { i += 3; if (src[i] === '\n') i++; const end = src.indexOf(quote.repeat(3), i); if (end < 0) fail('unterminated string'); const out = src.slice(i, end); i = end + 3; return out }
  const key = () => {
    const parts = []
    for (;;) {
      skipWs()
      if (src[i] === '"') parts.push(basic())
      else if (src[i] === "'") parts.push(literal())
      else { const match = /^[A-Za-z0-9_-]+/.exec(src.slice(i, i + 256)); if (!match) fail('invalid key'); parts.push(match[0]); i += match[0].length }
      skipWs()
      if (src[i] !== '.') return parts
      i++
    }
  }
  const assign = (target, parts, value) => {
    let node = target
    for (const part of parts.slice(0, -1)) { node[part] ??= {}; node = node[part]; if (Array.isArray(node)) node = node[node.length - 1] }
    node[parts[parts.length - 1]] = value
  }
  const value = () => {
    skipWs()
    if (src.startsWith('"""', i)) return multiline('"')
    if (src.startsWith("'''", i)) return multiline("'")
    if (src[i] === '"') return basic()
    if (src[i] === "'") return literal()
    if (src[i] === '[') {
      i++
      const out = []
      for (;;) {
        skipBlank()
        if (src[i] === ']') { i++; return out }
        out.push(value())
        skipBlank()
        if (src[i] === ',') { i++; continue }
        if (src[i] === ']') { i++; return out }
        fail('invalid array')
      }
    }
    if (src[i] === '{') {
      i++
      const out = {}
      for (;;) {
        skipBlank()
        if (src[i] === '}') { i++; return out }
        const parts = key()
        skipWs()
        if (src[i] !== '=') fail('expected =')
        i++
        assign(out, parts, value())
        skipBlank()
        if (src[i] === ',') { i++; continue }
        if (src[i] === '}') { i++; return out }
        fail('invalid inline table')
      }
    }
    const match = /^[^\s,\]}#]+/.exec(src.slice(i, i + 256))
    if (!match) fail('invalid value')
    i += match[0].length
    if (match[0] === 'true') return true
    if (match[0] === 'false') return false
    const number = Number(match[0].replace(/_/g, ''))
    return Number.isFinite(number) ? number : match[0]
  }
  const navigate = (parts, arrayTable) => {
    let node = data
    parts.forEach((part, index) => {
      if (index === parts.length - 1 && arrayTable) {
        if (!Array.isArray(node[part])) node[part] = []
        const element = {}
        node[part].push(element)
        node = element
        return
      }
      node[part] ??= {}
      node = node[part]
      if (Array.isArray(node)) node = node[node.length - 1]
    })
    return node
  }
  while (i < src.length) {
    skipWs()
    if (i >= src.length) break
    if (src[i] === '\n') { i++; pending = []; continue }
    if (src[i] === '#') { pending.push(comment()); if (src[i] === '\n') i++; continue }
    if (src[i] === '[') {
      const arrayTable = src[i + 1] === '['
      i += arrayTable ? 2 : 1
      const parts = key()
      skipWs()
      if (arrayTable ? !src.startsWith(']]', i) : src[i] !== ']') fail('invalid table header')
      i += arrayTable ? 2 : 1
      tablePath = parts
      table = navigate(parts, arrayTable)
      pending = []
      skipWs()
      if (src[i] === '#') comment()
      if (src[i] === '\n') i++
      continue
    }
    const parts = key()
    skipWs()
    if (src[i] !== '=') fail('expected =')
    i++
    assign(table, parts, value())
    skipWs()
    const trailing = src[i] === '#' ? comment() : null
    const note = trailing || pending.join('\n')
    if (note) comments[[...tablePath, ...parts].join('.')] = note
    pending = []
    if (src[i] === '\n') i++
    else if (i < src.length) fail('expected end of line')
  }
  return { data, comments }
}

/** JSON with comments and trailing commas, as wrangler.jsonc allows. */
export function parseJsonc(source) {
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
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

/**
 * A YAML reader for Compose files and GitHub workflows: block mappings, sequences and block scalars. Scalars
 * stay raw strings ({ __scalar, __line }); flow collections stay text; anchors are dropped and merges kept as keys.
 */
export function parseYaml(source) {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  let i = 0
  const skippable = text => { const trimmed = text.trim(); return trimmed === '' || trimmed.startsWith('#') }
  const indentOf = text => text.length - text.trimStart().length
  const next = () => { while (i < lines.length && skippable(lines[i])) i++; return i < lines.length ? indentOf(lines[i]) : -1 }
  const stripComment = text => {
    let quote = null
    for (let k = 0; k < text.length; k++) {
      const char = text[k]
      if (quote) { if (char === quote) quote = null; continue }
      if (char === '"' || char === "'") { quote = char; continue }
      if (char === '#' && (k === 0 || /\s/.test(text[k - 1]))) return text.slice(0, k).trimEnd()
    }
    return text
  }
  const blockScalar = parentIndent => {
    const out = []
    while (i < lines.length) {
      if (lines[i].trim() === '') { out.push(''); i++; continue }
      if (indentOf(lines[i]) <= parentIndent) break
      out.push(lines[i].trim())
      i++
    }
    return out.join('\n').trim()
  }
  const keyLine = /^((?:"[^"]*"|'[^']*'|[^\s:#'"][^:#]*?))\s*:(?:\s+(.*)|\s*)$/
  const parseMap = indent => {
    const map = { __line: i + 1 }
    while (next() === indent) {
      const raw = lines[i].trim()
      if (raw === '-' || raw.startsWith('- ')) break
      const match = raw.match(keyLine)
      if (!match) { i++; continue }
      const name = unquote(match[1])
      const line = i + 1
      let text = match[2] === undefined ? '' : stripComment(match[2]).trim()
      i++
      text = text.replace(/^&\S+\s*/, '')
      if (/^[|>][-+]?$/.test(text)) { map[name] = { __scalar: blockScalar(indent), __line: line }; continue }
      if (text === '') {
        const child = next()
        if (child > indent || (child === indent && /^-(\s|$)/.test(lines[i].trim()))) {
          map[name] = parseNode(child)
          continue
        }
        map[name] = { __scalar: '', __line: line }
        continue
      }
      map[name] = { __scalar: text, __line: line }
    }
    return map
  }
  const parseSeq = indent => {
    const list = []
    while (next() === indent && /^-(\s|$)/.test(lines[i].trim())) {
      const rest = lines[i].trim().replace(/^-\s?/, '')
      if (rest === '') {
        i++
        const child = next()
        list.push(child > indent ? parseNode(child) : { __scalar: '', __line: i })
        continue
      }
      const itemIndent = indentOf(lines[i]) + (lines[i].trim().length - rest.length)
      if (keyLine.test(rest) && !/^[[{]/.test(rest)) {
        lines[i] = `${' '.repeat(itemIndent)}${rest}`
        list.push(parseMap(itemIndent))
      } else {
        list.push({ __scalar: stripComment(rest).trim(), __line: i + 1 })
        i++
      }
    }
    return list
  }
  const parseNode = indent => (/^-(\s|$)/.test(lines[i].trim()) ? parseSeq(indent) : parseMap(indent))
  const first = next()
  return first < 0 ? {} : parseNode(first)
}

/** Keys of a dotenv example, with the comment block above each key as its purpose. */
export function parseEnvExample(source) {
  const out = []
  let block = []
  let lastWasKey = false
  for (const raw of source.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim()
    if (!line) { block = []; lastWasKey = false; continue }
    if (line.startsWith('#')) {
      if (lastWasKey) block = []
      lastWasKey = false
      block.push(line)
      continue
    }
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)
    if (!match) continue
    out.push({ name: match[1], purpose: purposeFromComment(block.join('\n')) })
    lastWasKey = true
  }
  return out
}

const INTERPOLATION = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?+=])([^}]*))?\}/g

/** ${VAR} references in a Compose value; `$$` escapes are not interpolation. */
export function interpolations(text) {
  if (typeof text !== 'string') return []
  const clean = text.replace(/\$\$/g, '')
  return [...clean.matchAll(INTERPOLATION)].map(match => ({ name: match[1], required: match[2] === ':?' || match[2] === '?', hasDefault: (match[2] === ':-' || match[2] === '-') && match[3] !== '' }))
}

/** Every environment read in JavaScript or TypeScript source: process.env, import.meta.env, Worker env and helpers. */
export function envReads(source) {
  const reads = new Map()
  const add = (name, kind) => {
    if (!/^[A-Z][A-Z0-9_]+$/.test(name)) return
    if (!reads.has(name)) reads.set(name, new Set())
    reads.get(name).add(kind)
  }
  for (const match of source.matchAll(/\bprocess\.env(?:\?\.|\.)([A-Z][A-Z0-9_]+)\b/g)) add(match[1], 'process')
  for (const match of source.matchAll(/\bprocess\.env\[\s*['"`]([A-Z][A-Z0-9_]+)['"`]\s*\]/g)) add(match[1], 'process')
  for (const match of source.matchAll(/\bimport\.meta\.env(?:\?\.|\.)([A-Z][A-Z0-9_]+)\b/g)) add(match[1], 'import-meta')
  for (const match of source.matchAll(/(?<!process\.|meta\.)\benv(?:\?\.|\.)([A-Z][A-Z0-9_]+)\b/g)) add(match[1], 'binding')
  for (const match of source.matchAll(/(?<!process\.|meta\.)\benv\[\s*['"`]([A-Z][A-Z0-9_]+)['"`]\s*\]/g)) add(match[1], 'binding')
  for (const match of source.matchAll(/\b(?:configuredValue|readEnv|getEnv|requireEnv|optionalEnv)\(\s*['"`]([A-Z][A-Z0-9_]+)['"`]/g)) add(match[1], 'process')
  for (const match of source.matchAll(/\{([^{}]*)\}\s*=\s*(?:[A-Za-z_$][\w$]*\.)?(?:process\.)?env\b/g)) {
    for (const part of match[1].split(',')) add(part.trim().split(/[\s:=]/)[0], 'binding')
  }
  const dynamic = /\b(?:process\.)?env\[\s*(?!['"`][A-Z])/.test(source)
    ? uniqueSorted([...source.matchAll(/`([A-Z][A-Z0-9_]*)\$\{[^}]+\}([A-Z0-9_]*)`/g)].map(match => `${match[1]}*${match[2]}`))
    : []
  return { reads, dynamic }
}

/** Environment names a POSIX shell script reads, and those it assigns itself. */
export function shellEnvReads(source) {
  const reads = uniqueSorted([...source.matchAll(/\$\{?([A-Z_][A-Za-z0-9_]*)/g)].map(match => match[1]))
  const assigned = uniqueSorted([...source.matchAll(/(?:^|[\s;(])(?:export\s+)?([A-Z_][A-Za-z0-9_]*)=/gm)].map(match => match[1]))
  return { reads: reads.filter(name => !RUNNER_PROVIDED.has(name)), assigned }
}

/** ARG and ENV names a Dockerfile declares. */
export function dockerfileModel(source) {
  const text = source.replace(/\\\r?\n/g, ' ')
  const args = uniqueSorted([...text.matchAll(/^\s*ARG\s+([A-Za-z_][A-Za-z0-9_]*)/gm)].map(match => match[1]))
  const env = []
  for (const match of text.matchAll(/^\s*ENV\s+(.+)$/gm)) {
    const body = match[1].trim()
    if (!body.includes('=')) env.push(body.split(/\s+/)[0])
    else for (const pair of body.matchAll(/(?:^|\s)([A-Za-z_][A-Za-z0-9_]*)=/g)) env.push(pair[1])
  }
  return { args, env: uniqueSorted(env) }
}

// TypeScript object-type members, enough to read Worker Env and Bindings declarations.
function skipQuoted(text, start) {
  const quote = text[start]
  let k = start + 1
  if (quote === '`') {
    let depth = 0
    for (; k < text.length; k++) {
      if (text[k] === '\\') { k++; continue }
      if (depth === 0 && text[k] === '`') return k + 1
      if (text[k] === '$' && text[k + 1] === '{') { depth++; k++; continue }
      if (depth > 0 && text[k] === '}') depth--
    }
    return k
  }
  for (; k < text.length; k++) {
    if (text[k] === '\\') { k++; continue }
    if (text[k] === quote || text[k] === '\n') return k + 1
  }
  return k
}

function matchingBrace(text, open) {
  let depth = 0
  for (let k = open; k < text.length; k++) {
    const char = text[k]
    if (char === '"' || char === "'" || char === '`') { k = skipQuoted(text, k) - 1; continue }
    if (char === '/' && text[k + 1] === '/') { const end = text.indexOf('\n', k); k = end < 0 ? text.length : end; continue }
    if (char === '/' && text[k + 1] === '*') { const end = text.indexOf('*/', k + 2); k = end < 0 ? text.length : end + 1; continue }
    if (char === '{') depth++
    if (char === '}' && --depth === 0) return k
  }
  return -1
}

function objectMembers(body) {
  const members = []
  let depth = 0
  let current = ''
  let doc = []
  let last = null
  let newlineSinceLast = true
  const flush = () => {
    const text = current.trim()
    current = ''
    if (!text) return
    // A // comment above the first member usually describes the whole type; only JSDoc documents that member.
    const own = members.length ? doc : doc.filter(entry => entry.block)
    const member = { text, doc: own.map(entry => entry.text).join('\n') }
    members.push(member)
    last = member
    doc = []
    newlineSinceLast = false
  }
  for (let k = 0; k < body.length; k++) {
    const char = body[k]
    if (char === '/' && (body[k + 1] === '/' || body[k + 1] === '*')) {
      const block = body[k + 1] === '*'
      const end = block ? body.indexOf('*/', k + 2) : body.indexOf('\n', k)
      const text = body.slice(k + 2, end < 0 ? body.length : end)
      if (depth === 0) {
        if (!current.trim() && last && !newlineSinceLast && !block) last.trailing = text
        else if (!current.trim()) doc.push({ text, block })
      }
      k = end < 0 ? body.length : block ? end + 1 : end - 1
      continue
    }
    if (char === '"' || char === "'" || char === '`') { const end = skipQuoted(body, k); current += body.slice(k, end); k = end - 1; continue }
    if (char === '{' || char === '(' || char === '[' || char === '<') depth++
    if (char === '}' || char === ')' || char === ']' || (char === '>' && body[k - 1] !== '=')) depth = Math.max(0, depth - 1)
    if (depth === 0 && (char === ';' || char === ',')) { flush(); continue }
    if (depth === 0 && char === '\n') {
      newlineSinceLast = true
      const ahead = body.slice(k + 1).trimStart()[0]
      if (current.trim() && !/[:|&=(,]$/.test(current.trim()) && ahead !== '|' && ahead !== '&') { flush(); newlineSinceLast = true }
      continue
    }
    current += char
  }
  flush()
  return members
}

/** The kind of a Worker binding type: a plain string, a Secrets Store secret, or a resource binding. */
export function classifyBindingType(typeText) {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of typeText.replace(/\s+/g, ' ')) {
    if ('{(<['.includes(char)) depth++
    if ('})>]'.includes(char)) depth--
    if (char === '|' && depth === 0) { parts.push(current.trim()); current = ''; continue }
    current += char
  }
  parts.push(current.trim())
  const kinds = parts.filter(Boolean).map(part => {
    if (/^(?:undefined|null|void)$/.test(part)) return 'nullish'
    if (/^(?:string|number|boolean)$/.test(part) || /^(["'`]).*\1$/.test(part)) return 'string'
    if (/SecretsStoreSecret|SecretStoreBinding|^\{\s*get\s*\(\s*\)\s*:\s*Promise<string>\s*;?\s*\}$/.test(part)) return 'secret-store'
    return 'binding'
  })
  const nullable = kinds.includes('nullish')
  if (kinds.includes('binding')) return { kind: 'binding', nullable }
  if (kinds.includes('secret-store')) return { kind: 'secret-store', nullable }
  return { kind: 'string', nullable }
}

/** UPPER_SNAKE members of every *Env and *Bindings interface or object type in a source file. */
export function envTypeFields(source) {
  const fields = []
  const dynamic = []
  const header = /(?:^|\n)[ \t]*(?:export[ \t]+)?(?:declare[ \t]+)?(?:interface[ \t]+([A-Za-z0-9_]*(?:Env|Bindings))\b[^{\n]*|type[ \t]+([A-Za-z0-9_]*(?:Env|Bindings))\b(?:<[^=\n]*>)?[ \t]*=)/g
  let match
  while ((match = header.exec(source))) {
    const bodies = []
    if (match[1]) {
      const open = source.indexOf('{', match.index + match[0].length - 1)
      const close = open < 0 ? -1 : matchingBrace(source, open)
      if (close > open) bodies.push(source.slice(open + 1, close))
    } else {
      let k = header.lastIndex
      for (; k < source.length; k++) {
        const char = source[k]
        if (char === '{') {
          const close = matchingBrace(source, k)
          if (close < 0) break
          bodies.push(source.slice(k + 1, close))
          k = close
          continue
        }
        if (char === ';') break
        if (char === '\n') {
          const before = source.slice(header.lastIndex, k).trim()
          const ahead = source.slice(k + 1).trimStart()[0]
          if (before && !/[=&|(,<]$/.test(before) && ahead !== '&' && ahead !== '|' && ahead !== '{') break
        }
      }
    }
    for (const body of bodies) {
      for (const member of objectMembers(body)) {
        const index = member.text.match(/^(?:readonly\s+)?\[\s*[A-Za-z_$][\w$]*\s*:\s*`([A-Z][A-Z0-9_]*)\$\{[^}]+\}([A-Z0-9_]*)`\s*\]\s*\??\s*:/)
        if (index) { dynamic.push(`${index[1]}*${index[2]}`); continue }
        const field = member.text.match(/^(?:readonly\s+)?(["']?)([A-Za-z_$][\w$]*)\1\s*(\?)?\s*:\s*([\s\S]+)$/)
        if (!field || !/^[A-Z][A-Z0-9_]*$/.test(field[2])) continue
        const type = classifyBindingType(field[4])
        fields.push({ name: field[2], optional: Boolean(field[3]) || type.nullable, kind: type.kind, doc: member.doc || member.trailing || '' })
      }
    }
  }
  return { fields, dynamic: uniqueSorted(dynamic) }
}

// ---------------------------------------------------------------------------------------------------------------
// Repository model
// ---------------------------------------------------------------------------------------------------------------

function createRepository(root, files) {
  const list = files ?? repositoryFiles(root)
  const set = new Set(list)
  const cache = new Map()
  const read = path => {
    if (!cache.has(path)) cache.set(path, existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null)
    return cache.get(path)
  }
  const runtimeSources = list.filter(file => SOURCE_FILE.test(file) && !NON_RUNTIME_FILE.test(file))
  const readIndex = new Map()
  const readsOf = file => {
    if (!readIndex.has(file)) readIndex.set(file, envReads(read(file) ?? ''))
    return readIndex.get(file)
  }
  const packages = new Map()
  for (const file of list) {
    if (!file.endsWith('package.json')) continue
    try {
      const manifest = JSON.parse(read(file))
      if (manifest?.name) packages.set(manifest.name, { dir: posix.dirname(file) === '.' ? '' : posix.dirname(file), manifest })
    } catch { /* not a package manifest */ }
  }
  const dirPackage = new Map([...packages.values()].map(entry => [entry.dir, entry]))
  /** A directory plus the workspace packages it depends on, transitively. */
  const closure = directories => {
    const seen = new Set()
    const queue = [...directories]
    while (queue.length) {
      const directory = queue.shift()
      if (seen.has(directory)) continue
      seen.add(directory)
      const manifest = dirPackage.get(directory)?.manifest
      for (const dependency of Object.keys({ ...(manifest?.dependencies ?? {}), ...(manifest?.peerDependencies ?? {}) })) {
        const target = packages.get(dependency)
        if (target && target.dir && !seen.has(target.dir)) queue.push(target.dir)
      }
    }
    return [...seen].filter(Boolean).sort(compare)
  }
  /** Runtime source files within the directories that read the name, directly or through a dynamic name. */
  const readersOf = (name, directories, kinds = null) => runtimeSources
    .filter(file => within(file, directories))
    .filter(file => {
      const { reads, dynamic } = readsOf(file)
      const found = reads.get(name)
      if (found && (!kinds || [...found].some(kind => kinds.includes(kind)))) return true
      return dynamic.some(pattern => matchesPattern(pattern, name))
    })
  // Purposes documented for the same setting in a .env example (the declared settings documentation).
  let purposes = null
  const purposeOf = name => {
    if (!purposes) {
      purposes = new Map()
      for (const file of list.filter(path => /(?:^|\/)\.env(?:\.[a-z-]+)?\.example$/.test(path)).sort(compare)) {
        for (const entry of parseEnvExample(read(file) ?? '')) if (entry.purpose && !purposes.has(entry.name)) purposes.set(entry.name, entry.purpose)
      }
    }
    return purposes.get(name) ?? null
  }
  return { root, files: list, has: path => set.has(path), read, runtimeSources, readsOf, readersOf, closure, packages, purposeOf }
}

/** The Infisical binder's project, environments and aliases, read from tools/bind-secrets.mjs. */
export function bindSecretsModel(source) {
  const projectId = source.match(/const defaultProjectId = '([^']+)'/)?.[1] ?? null
  const composePath = source.match(/const composePath = '([^']+)'/)?.[1] ?? COMPOSE_PROD
  const databaseSource = source.match(/const databaseUrl = values\.([A-Z][A-Z0-9_]*)/)?.[1] ?? 'DATABASE_URL'
  const bodyAfter = marker => {
    const start = source.indexOf(marker)
    if (start < 0) return ''
    const open = source.indexOf('{', start + marker.length - 1)
    const close = matchingBrace(source, open)
    return close > open ? source.slice(open + 1, close) : ''
  }
  const settings = body => {
    const out = {}
    for (const line of body.split('\n')) {
      if (/\.\.\.identity\b/.test(line)) { out['...identity'] = true; continue }
      if (/\.\.\.mysqlSettings\(/.test(line)) { out['...derived'] = true; continue }
      const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*:\s*(.+?),?\s*$/)
      if (!match) continue
      const expression = match[2]
      const candidates = [...expression.matchAll(/values\.([A-Z][A-Z0-9_]*)/g)].map(found => found[1])
      out[match[1]] = {
        candidates: /\bdatabaseUrl\b/.test(expression) && !candidates.length ? [databaseSource] : candidates,
        literalDefault: /'[^']+'\s*$/.test(expression.replace(/,\s*$/, '').trim()),
      }
    }
    return out
  }
  const derived = [...bodyAfter('function mysqlSettings(').matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*:/gm)].map(found => found[1])
  const identity = settings(bodyAfter('const identity = {'))
  // The dev branch builds its own settings object: `if (target === 'dev') { const settings = { ... } }`.
  const devStart = source.indexOf("if (target === 'dev')")
  const devSettings = devStart < 0 ? -1 : source.indexOf('const settings = {', devStart)
  const dev = devSettings < 0 ? {} : settings((() => {
    const open = source.indexOf('{', devSettings)
    const close = matchingBrace(source, open)
    return close > open ? source.slice(open + 1, close) : ''
  })())
  /** target name -> { source key, accepted aliases, derived from, literal default } for an environment */
  const resolution = target => {
    const out = {}
    const add = (name, rule) => {
      const [first, ...rest] = rule.candidates
      if (!first) return // a literal the binder writes itself, not a vault key
      const direct = first === name
      out[name] = {
        key: direct ? name : first,
        aliases: direct ? rest : [],
        derivedFrom: direct ? null : first,
        literalDefault: rule.literalDefault,
      }
    }
    if (target === 'dev') {
      for (const [name, rule] of Object.entries(dev)) {
        if (name === '...identity') { for (const [inner, innerRule] of Object.entries(identity)) if (!inner.startsWith('...')) add(inner, innerRule); continue }
        if (!name.startsWith('...')) add(name, rule)
      }
      if (dev['...identity'] && identity['...derived']) for (const name of derived) out[name] = { key: name, aliases: [], derivedFrom: databaseSource, literalDefault: false }
      return out
    }
    for (const [name, rule] of Object.entries(identity)) if (!name.startsWith('...')) add(name, rule)
    if (identity['...derived']) for (const name of derived) out[name] = { key: name, aliases: [], derivedFrom: databaseSource, literalDefault: false }
    return out
  }
  return { projectId, composePath, databaseSource, derived, identity, dev, devLiterals: Object.entries(dev).filter(([name, rule]) => !name.startsWith('...') && !rule.candidates.length).map(([name]) => name), resolution }
}

/** Services, interpolated variables and literal settings of a Compose file. */
export function composeModel(source) {
  const doc = parseYaml(source)
  const variables = new Map()
  const literals = new Map()
  const services = {}
  const record = (service, key, raw, kind) => {
    const found = interpolations(raw)
    if (!found.length) {
      if (kind === 'environment') {
        if (!literals.has(key)) literals.set(key, new Set())
        literals.get(key).add(service)
      }
      return
    }
    for (const reference of found) {
      if (!variables.has(reference.name)) variables.set(reference.name, { name: reference.name, required: false, hasDefault: false, services: new Set(), containerKeys: new Set(), kinds: new Set() })
      const variable = variables.get(reference.name)
      variable.required ||= reference.required
      variable.hasDefault ||= reference.hasDefault
      variable.services.add(service)
      if (key) variable.containerKeys.add(key)
      variable.kinds.add(kind)
    }
  }
  for (const [service, node] of entries(doc.services)) {
    const build = isMap(node.build) ? node.build : null
    const args = isMap(build?.args) ? build.args : {}
    const packageDir = unquote(scalar(args.PACKAGE_DIR) ?? scalar(args.APP_DIR) ?? '') || null
    services[service] = { packageDir, dockerfile: unquote(scalar(build?.dockerfile) ?? '') || null, environment: [], args: [] }
    const environment = node.environment
    if (Array.isArray(environment)) {
      for (const item of environment) {
        const text = scalar(item) ?? ''
        const [key, ...rest] = text.split('=')
        services[service].environment.push(key.trim())
        record(service, key.trim(), rest.join('='), 'environment')
      }
    } else {
      for (const [key, value] of entries(environment)) {
        services[service].environment.push(key)
        record(service, key, scalar(value) ?? '', 'environment')
      }
    }
    for (const [key, value] of entries(args)) {
      if (['PACKAGE_DIR', 'APP_DIR', 'START_COMMAND'].includes(key)) continue
      services[service].args.push(key)
      record(service, key, scalar(value) ?? '', 'build-arg')
    }
    for (const field of ['image', 'command', 'entrypoint', 'working_dir', 'user']) {
      const text = scalar(node[field])
      if (text) record(service, null, text, field)
    }
  }
  // Parity with the binder: anything interpolated outside a service block still counts.
  for (const reference of interpolations(source)) {
    if (!variables.has(reference.name)) variables.set(reference.name, { name: reference.name, required: reference.required, hasDefault: reference.hasDefault, services: new Set(), containerKeys: new Set(), kinds: new Set(['file']) })
    else if (reference.required) variables.get(reference.name).required = true
  }
  return { services, variables, literals }
}

/** secrets.* and vars.* references of a GitHub workflow, by job and step, with the environments each job binds. */
export function workflowModel(source) {
  const doc = parseYaml(source)
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const inputs = doc.on?.workflow_dispatch?.inputs
  const jobs = []
  const jobEntries = entries(doc.jobs).map(([id, node]) => ({ id, node, line: node.__line ?? 0 })).sort((left, right) => left.line - right.line)
  jobEntries.forEach((job, index) => {
    const end = jobEntries[index + 1]?.line ? jobEntries[index + 1].line - 1 : lines.length
    const environment = scalar(job.node.environment) ?? scalar(job.node.environment?.name) ?? null
    let environments = []
    if (environment) {
      const input = environment.match(/\$\{\{\s*inputs\.([A-Za-z0-9_-]+)\s*\}\}/)?.[1]
      const options = input ? scalar(inputs?.[input]?.options) : null
      environments = input ? (options ? options.replace(/^\[|\]$/g, '').split(',').map(option => unquote(option.trim())).filter(Boolean) : [`inputs.${input}`]) : [unquote(environment)]
    }
    const steps = Array.isArray(job.node.steps) ? job.node.steps.map(step => ({ name: unquote(scalar(step.name) ?? scalar(step.uses) ?? scalar(step.run)?.split('\n')[0] ?? ''), line: step.__line ?? 0, node: step })) : []
    const references = []
    for (let lineNumber = job.line; lineNumber <= end; lineNumber++) {
      const text = lines[lineNumber - 1] ?? ''
      for (const expression of text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) {
        for (const found of expression[1].matchAll(/\b(secrets|vars)\.([A-Za-z_][A-Za-z0-9_]*)/g)) {
          const step = [...steps].reverse().find(candidate => candidate.line && candidate.line <= lineNumber)
          // `secrets.A || 'default'` still works without A, so a reference with a fallback is optional.
          references.push({ kind: found[1] === 'secrets' ? 'secret' : 'variable', name: found[2], step: step?.name ?? null, exposedAs: text.match(/^\s*([A-Z_][A-Z0-9_]*)\s*:/)?.[1] ?? null, fallback: /\|\|/.test(expression[1]) })
        }
      }
    }
    const runs = steps.map(step => ({ step: step.name, run: scalar(step.node.run) ?? '', env: entries(step.node.env).map(([key]) => key) }))
    jobs.push({ id: job.id, environments, references, runs, env: entries(job.node.env).map(([key]) => key) })
  })
  return { name: unquote(scalar(doc.name) ?? ''), jobs, env: entries(doc.env).map(([key]) => key) }
}

// ---------------------------------------------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------------------------------------------

// Aliases keep the binder's precedence order (the first present name wins), not alphabetical order.
const inOrder = values => [...new Set(values.filter(value => typeof value === 'string' && value !== ''))]

function infisicalSource(project, environment, resolution, name) {
  const rule = resolution?.[name]
  return {
    store: 'infisical',
    project,
    environment,
    folder: '/',
    key: rule?.derivedFrom ?? rule?.key ?? name,
    ...(rule?.aliases?.length ? { aliases: inOrder(rule.aliases) } : {}),
    ...(rule?.derivedFrom ? { derivedBy: BIND_SECRETS } : {}),
  }
}

function variableRecord({ name, required, secret, purpose, readBy, source, extra = {} }) {
  return { name, required: Boolean(required), secret: Boolean(secret), purpose: purpose || 'unknown', readBy: uniqueSorted(readBy ?? []), source, ...extra }
}

function containerTarget(repo, binder) {
  const source = repo.read(COMPOSE_PROD)
  if (!source) return null
  const compose = composeModel(source)
  const project = binder.projectId
  const resolution = binder.resolution('prod')
  const dockerfiles = Object.fromEntries(uniqueSorted(Object.values(compose.services).map(service => service.dockerfile)).map(path => [path, dockerfileModel(repo.read(path) ?? '')]))
  const examplePurposes = Object.fromEntries(parseEnvExample(repo.read(ENV_PRODUCTION_EXAMPLE) ?? '').map(entry => [entry.name, entry.purpose]))
  const scopeFor = services => repo.closure(uniqueSorted(services.map(service => compose.services[service]?.packageDir)))
  const variables = []
  for (const variable of compose.variables.values()) {
    const services = uniqueSorted([...variable.services])
    const keys = uniqueSorted([...variable.containerKeys, variable.name])
    const scope = scopeFor(services)
    const readBy = [COMPOSE_PROD, ...(resolution[variable.name] ? [BIND_SECRETS] : []), ...keys.flatMap(key => repo.readersOf(key, scope))]
    for (const [path, model] of Object.entries(dockerfiles)) if (model.args.includes(variable.name) && services.some(service => compose.services[service]?.dockerfile === path)) readBy.push(path)
    if (variable.name === 'CLERK_FRONTEND_HOST' && repo.has('infra/docker/workbench-headers.mjs')) readBy.push('infra/docker/workbench-headers.mjs')
    variables.push(variableRecord({
      name: variable.name,
      required: variable.required,
      secret: isSecretName(variable.name),
      purpose: examplePurposes[variable.name],
      readBy,
      source: infisicalSource(project, 'prod', resolution, variable.name),
      extra: { composeServices: services },
    }))
  }
  // Literal settings: supplied by the Compose file or the image itself, so they cannot be missing.
  const literal = new Map()
  for (const [key, services] of compose.literals) literal.set(key, { services: new Set(services), files: new Set([COMPOSE_PROD]) })
  for (const [service, model] of Object.entries(compose.services)) {
    const dockerfile = model.dockerfile ? dockerfiles[model.dockerfile] : null
    for (const key of dockerfile?.env ?? []) {
      if (compose.variables.has(key)) continue
      if (!literal.has(key)) literal.set(key, { services: new Set(), files: new Set() })
      literal.get(key).services.add(service)
      literal.get(key).files.add(model.dockerfile)
    }
  }
  for (const [key, entry] of literal) {
    if (compose.variables.has(key)) continue
    const services = uniqueSorted([...entry.services])
    variables.push(variableRecord({
      name: key,
      required: false,
      secret: isSecretName(key),
      purpose: examplePurposes[key],
      readBy: [...entry.files, ...repo.readersOf(key, scopeFor(services))],
      source: { store: 'literal-config', file: uniqueSorted([...entry.files])[0] },
      extra: { composeServices: services },
    }))
  }
  // What the Platform API reads that its container is never given (informational, not required).
  const supplied = new Set()
  const platform = compose.services.platform
  for (const key of platform?.environment ?? []) supplied.add(key)
  for (const key of dockerfiles[platform?.dockerfile]?.env ?? []) supplied.add(key)
  const informational = []
  const unsupplied = new Map()
  const dynamic = new Map()
  for (const file of repo.runtimeSources.filter(path => within(path, [PLATFORM_API]))) {
    const { reads, dynamic: patterns } = repo.readsOf(file)
    for (const [name, kinds] of reads) {
      if (supplied.has(name) || kinds.has('import-meta')) continue
      if (!unsupplied.has(name)) unsupplied.set(name, new Set())
      unsupplied.get(name).add(file)
    }
    for (const pattern of patterns) { if (!dynamic.has(pattern)) dynamic.set(pattern, new Set()); dynamic.get(pattern).add(file) }
  }
  for (const [name, files] of unsupplied) informational.push({ name, composeService: 'platform', reason: 'read by the Platform API; the platform service is not given it', readBy: uniqueSorted([...files]) })
  for (const [pattern, files] of dynamic) {
    const given = [...supplied].filter(key => matchesPattern(pattern, key)).sort(compare)
    informational.push({ name: pattern, composeService: 'platform', reason: given.length ? `dynamic name read by the Platform API; the platform service is given only ${given.join(', ')}` : 'dynamic name read by the Platform API; the platform service is not given any', readBy: uniqueSorted([...files]) })
  }
  // Declared for production but never interpolated: the binder writes only what Compose references, so these
  // never reach a container however they are set in Infisical.
  for (const entry of parseEnvExample(repo.read(ENV_PRODUCTION_EXAMPLE) ?? '')) {
    if (compose.variables.has(entry.name) || compose.literals.has(entry.name)) continue
    informational.push({ name: entry.name, composeService: null, reason: 'declared in .env.production.example but not referenced by the production Compose file, so tools/bind-secrets.mjs never writes it and no service receives it', readBy: uniqueSorted([ENV_PRODUCTION_EXAMPLE, ...repo.readersOf(entry.name, scopeFor(Object.keys(compose.services)))]) })
  }
  // Host adapters resolve their secret refs from Infisical at run time; no container is given an Infisical token.
  const adapters = repo.read('config/hosts/host-adapters.json')
  if (adapters && repo.has('services/mcp-connector/src/infisical.ts')) {
    let refs = []
    try { refs = uniqueSorted(JSON.parse(adapters).adapters?.flatMap(adapter => adapter.requiredSecretRefs ?? []) ?? []) } catch { refs = [] }
    for (const name of refs) {
      informational.push({ name, composeService: 'mcp-connector', reason: 'host adapter secret ref resolved from Infisical at run time; the mcp-connector service is not given INFISICAL_TOKEN or INFISICAL_PROJECT_ID', readBy: ['config/hosts/host-adapters.json', 'services/mcp-connector/src/infisical.ts'] })
    }
  }
  return {
    id: 'platform-container',
    kind: 'container',
    title: 'Platform container stack (Docker Compose, production)',
    paths: uniqueSorted([COMPOSE_PROD, ENV_PRODUCTION_EXAMPLE, BIND_SECRETS, 'infra/hooks/deploy.sh', ...Object.keys(dockerfiles)]),
    deploymentEnvironments: [{ name: 'prod', infisicalEnvironment: 'prod', envFile: 'infra/docker/.env.production', profiles: profilesFor('prod', repo) }],
    variables: variables.sort(byName),
    informational: informational.sort((left, right) => compare(`${left.composeService ?? ''}:${left.name}`, `${right.composeService ?? ''}:${right.name}`)),
  }
}

function profilesFor(deploymentEnvironment, repo) {
  try {
    const registry = JSON.parse(repo.read('config/environments/registry.json') ?? '{}')
    return uniqueSorted(Object.entries(registry.profiles ?? {}).filter(([, profile]) => profile.deploymentEnvironment === deploymentEnvironment).map(([name]) => name))
  } catch { return [] }
}

function smokeTarget(repo) {
  const source = repo.read(COMPOSE_CI)
  if (!source) return null
  const compose = composeModel(source)
  const runner = repo.has('tests/docker-runtime-smoke.mjs') ? 'tests/docker-runtime-smoke.mjs' : null
  const variables = [...compose.variables.values()].map(variable => variableRecord({
    name: variable.name,
    required: variable.required,
    secret: isSecretName(variable.name),
    purpose: 'Ephemeral fixture generated for each smoke run',
    readBy: [COMPOSE_CI, ...(runner ? [runner] : [])],
    source: { store: 'literal-config', file: COMPOSE_CI, ...(runner ? { generatedBy: runner } : {}) },
  }))
  return {
    id: 'ci-docker-smoke',
    kind: 'ci-smoke',
    title: 'Disposable MySQL and Platform Docker smoke (non-production)',
    paths: uniqueSorted([COMPOSE_CI, 'infra/docker/Dockerfile.ci', ...(runner ? [runner] : [])]),
    deploymentEnvironments: [],
    variables: variables.sort(byName),
  }
}

function wranglerConfigs(repo) {
  return repo.files.filter(file => /(?:^|\/)wrangler(?:\.[a-z0-9-]+)?\.(?:toml|jsonc|json)$/.test(file))
}

function workerTargets(repo) {
  const targets = []
  const frontends = []
  const workerDirs = new Set()
  for (const path of wranglerConfigs(repo)) {
    const raw = repo.read(path) ?? ''
    let parsed
    try { parsed = path.endsWith('.toml') ? parseToml(raw) : { data: parseJsonc(raw), comments: {} } } catch (error) { throw new Error(`${path}: ${error.message}`) }
    const { data, comments } = parsed
    const directory = posix.dirname(path)
    const variant = posix.basename(path).match(/^wrangler\.([a-z0-9-]+)\.(?:toml|jsonc|json)$/)?.[1] ?? null
    if (!data.main && data.pages_build_output_dir) { frontends.push({ path, directory }); continue }
    // A top-level key written after a table header belongs to that table, so wrangler never sees it at the top.
    const configIssues = []
    if (!data.main || !data.name) {
      const misplaced = []
      const visitTable = (node, trail) => {
        for (const [key, value] of Object.entries(node ?? {})) {
          if (!isMap(value) || key === 'env' || key === 'vars') continue
          for (const field of ['main', 'name']) if (!data[field] && typeof value[field] === 'string') misplaced.push({ field, table: [...trail, key].join('.') })
          visitTable(value, [...trail, key])
        }
      }
      visitTable(data, [])
      if (!data.main && !misplaced.some(entry => entry.field === 'main')) continue
      for (const entry of misplaced) configIssues.push(`"${entry.field}" is declared inside [${entry.table}], so wrangler does not see a top-level ${entry.field}`)
    }
    workerDirs.add(directory)
    const id = `worker:${directory}${variant ? `#${variant}` : ''}`
    const declaredMain = data.main ?? findNested(data, 'main')
    const mainCandidates = declaredMain ? [posix.normalize(posix.join(directory, declaredMain)), posix.normalize(declaredMain)] : []
    const main = mainCandidates.find(candidate => repo.has(candidate)) ?? null
    let packageDir = directory
    if (main && !within(main, [directory])) {
      let probe = posix.dirname(main)
      while (probe && probe !== '.' && !repo.has(`${probe}/package.json`)) probe = posix.dirname(probe)
      packageDir = probe && probe !== '.' ? probe : posix.dirname(main)
    }
    const environments = [{ name: 'default', workerName: data.name ?? null, vars: Object.keys(data.vars ?? {}), store: data.secrets_store_secrets ?? [] }]
    for (const [name, env] of Object.entries(isMap(data.env) ? data.env : {})) {
      environments.push({ name, workerName: env?.name ?? (data.name ? `${data.name}-${name}` : null), vars: Object.keys(env?.vars ?? {}), store: env?.secrets_store_secrets ?? [] })
    }
    const scope = [packageDir]
    const sources = repo.runtimeSources.filter(file => within(file, scope))
    const typed = new Map()
    const dynamic = new Map()
    for (const file of sources) {
      const { fields, dynamic: patterns } = envTypeFields(repo.read(file) ?? '')
      for (const field of fields) {
        if (!typed.has(field.name)) typed.set(field.name, { ...field, files: new Set() })
        const known = typed.get(field.name)
        known.optional &&= field.optional
        if (known.kind === 'binding' && field.kind !== 'binding') known.kind = field.kind
        if (field.kind === 'secret-store') known.kind = 'secret-store'
        if (!known.doc && field.doc) known.doc = field.doc
        known.files.add(file)
      }
      for (const pattern of patterns) { if (!dynamic.has(pattern)) dynamic.set(pattern, new Set()); dynamic.get(pattern).add(file) }
    }
    const readers = name => repo.readersOf(name, scope)
    const variables = new Map()
    const put = (name, build) => { if (!variables.has(name)) variables.set(name, build()) }
    const varEnvironments = name => environments.filter(env => env.vars.includes(name)).map(env => env.name)
    const varComment = name => {
      for (const env of environments) {
        const key = env.name === 'default' ? `vars.${name}` : `env.${env.name}.vars.${name}`
        if (comments[key]) return comments[key]
      }
      return null
    }
    for (const env of environments) {
      for (const name of env.vars) {
        put(name, () => {
          const field = typed.get(name)
          return variableRecord({
            name,
            required: field ? !field.optional : false,
            secret: isSecretName(name),
            purpose: purposeFromComment(field?.doc) ?? purposeFromComment(varComment(name)),
            readBy: [path, ...(field ? [...field.files] : []), ...readers(name)],
            source: { store: 'wrangler-vars', file: path },
            extra: { environments: uniqueSorted(varEnvironments(name)) },
          })
        })
      }
    }
    for (const env of environments) {
      for (const binding of Array.isArray(env.store) ? env.store : []) {
        const name = binding?.binding
        if (typeof name !== 'string' || variables.has(name)) continue
        const field = typed.get(name)
        const declaredIn = environments.filter(candidate => (Array.isArray(candidate.store) ? candidate.store : []).some(item => item?.binding === name)).map(candidate => candidate.name)
        variables.set(name, variableRecord({
          name,
          required: field ? !field.optional : true,
          secret: true,
          purpose: purposeFromComment(field?.doc),
          readBy: [path, ...(field ? [...field.files] : []), ...readers(name)],
          source: { store: 'cloudflare-worker-secret', via: 'secrets-store', storeId: binding.store_id ?? null, secretName: binding.secret_name ?? name },
          extra: { environments: uniqueSorted(declaredIn) },
        }))
      }
    }
    for (const [name, field] of typed) {
      if (variables.has(name) || field.kind === 'binding') continue
      variables.set(name, variableRecord({
        name,
        required: !field.optional,
        secret: field.kind === 'secret-store' || isSecretName(name),
        purpose: purposeFromComment(field.doc),
        readBy: [...field.files, ...readers(name)],
        source: { store: 'cloudflare-worker-secret', ...(field.kind === 'secret-store' ? { via: 'secrets-store' } : {}) },
        extra: { environments: uniqueSorted(environments.map(env => env.name)) },
      }))
    }
    // Settings read without an Env type. Workers with no Env types at all (Next.js on OpenNext) declare their
    // settings by reading them; typed Workers count reads in their main entry. Under nodejs_compat, process.env
    // carries the Worker's vars and secrets. Other process.env reads in the package are reported, not asserted.
    const read = new Map()
    const elsewhere = new Map()
    for (const file of sources) {
      for (const [name, kinds] of repo.readsOf(file).reads) {
        if (variables.has(name) || name === 'NODE_ENV' || RUNNER_PROVIDED.has(name)) continue
        const counted = !typed.size ? (kinds.has('process') || kinds.has('binding')) : file === main && kinds.has('process')
        const bucket = counted ? read : (typed.size && kinds.has('process') && !typed.has(name) ? elsewhere : null)
        if (!bucket) continue
        if (!bucket.has(name)) bucket.set(name, new Set())
        bucket.get(name).add(file)
      }
    }
    for (const [name, files] of read) {
      const buildTime = /^NEXT_PUBLIC_/.test(name)
      variables.set(name, variableRecord({
        name,
        required: false,
        secret: isSecretName(name),
        purpose: buildTime ? 'Inlined into the Next.js bundle at build time' : null,
        readBy: [...files],
        source: buildTime ? { store: 'undeclared' } : { store: 'cloudflare-worker-secret' },
        extra: { environments: uniqueSorted(environments.map(env => env.name)) },
      }))
    }
    const resolvers = runtimeInfisicalResolvers(repo, packageDir)
    for (const resolver of resolvers) {
      // The production Worker (top level) names its Infisical environment in vars; the dev Worker reads dev.
      const infisicalEnvironment = typeof data.vars?.INFISICAL_ENVIRONMENT === 'string' ? data.vars.INFISICAL_ENVIRONMENT : 'prod'
      for (const ref of resolver.refs) {
        if (variables.has(ref.name)) continue
        variables.set(ref.name, variableRecord({
          name: ref.name,
          required: false,
          secret: true,
          purpose: ref.purpose,
          readBy: resolver.readBy,
          source: { store: 'infisical', project: resolver.project(data) ?? null, environment: infisicalEnvironment, folder: '/', key: ref.name, resolvedAt: 'runtime' },
          extra: { environments: uniqueSorted(environments.filter(env => env.vars.includes('INFISICAL_PROJECT_ID')).map(env => env.name)) },
        }))
      }
    }
    const informational = [...dynamic].map(([pattern, files]) => ({ name: pattern, reason: 'dynamic binding name declared by an index signature; set per instance outside the repository', readBy: uniqueSorted([...files]) }))
    for (const resolver of resolvers) {
      for (const name of resolver.unbound) informational.push({ name, reason: 'read through process.env by a provider route; no binding or Infisical ref supplies it', readBy: resolver.unboundReadBy })
    }
    for (const [name, files] of elsewhere) {
      if (variables.has(name)) continue
      informational.push({ name, reason: 'read through process.env in this package outside the Worker entry and Env types; not asserted as a Worker setting', readBy: uniqueSorted([...files]) })
    }
    // wrangler does not inherit vars into [env.*]: a required var missing from an environment's vars reaches that
    // Worker only if it is set outside the repository. Declared gaps to verify, not observed absences.
    const declaredGaps = [...variables.values()]
      .filter(variable => variable.required && variable.source.store === 'wrangler-vars')
      .map(variable => ({ name: variable.name, environments: environments.map(env => env.name).filter(name => !variable.environments.includes(name)).sort(compare), reason: 'required by the Env type but absent from these environments\' vars; wrangler does not inherit vars' }))
      .filter(gap => gap.environments.length)
    targets.push({
      id,
      kind: 'worker',
      title: data.name ? `Cloudflare Worker ${data.name}` : `Cloudflare Worker in ${directory} (no top-level name)`,
      paths: uniqueSorted([path, ...(main ? [main] : []), packageDir]),
      deploymentEnvironments: environments.map(env => ({ name: env.name, workerName: env.workerName })).sort(byName),
      variables: [...variables.values()].sort(byName),
      ...(configIssues.length ? { configIssues: configIssues.sort(compare) } : {}),
      ...(declaredGaps.length ? { declaredGaps } : {}),
      ...(informational.length ? { informational: informational.sort(byName) } : {}),
    })
  }
  return { targets, pages: frontends, workerDirs }
}

/** The first string value of `key` in a table below the top level of a parsed config (outside env and vars). */
function findNested(node, key) {
  for (const [name, value] of Object.entries(node ?? {})) {
    if (!isMap(value) || name === 'env' || name === 'vars') continue
    if (typeof value[key] === 'string') return value[key]
    const found = findNested(value, key)
    if (found) return found
  }
  return null
}

/** Workers that resolve declared secrets from Infisical at run time (the Service Management API). */
function runtimeInfisicalResolvers(repo, packageDir) {
  const declarations = 'packages/service-management/src/secrets.ts'
  const catalog = 'packages/models.dev/src/catalog.ts'
  const runtime = repo.runtimeSources.filter(file => within(file, [packageDir])).find(file => /\bresolveSecretRefs\b/.test(repo.read(file) ?? '') && /\bapiSecrets\b/.test(repo.read(file) ?? ''))
  if (!runtime || !repo.has(declarations)) return []
  const source = repo.read(declarations) ?? ''
  const catalogSource = repo.read(catalog) ?? ''
  const refs = [...source.matchAll(/\{\s*name:\s*"([A-Z][A-Z0-9_]*)",\s*purpose:\s*"([^"]*)"/g)].map(match => ({ name: match[1], purpose: purposeFromComment(match[2]) }))
  if (/credentialEnv/.test(source)) {
    for (const match of catalogSource.matchAll(/credentialEnv:\s*['"]([A-Z][A-Z0-9_]*)['"]/g)) refs.push({ name: match[1], purpose: 'Model provider key for models.dev delegation' })
  }
  const unbound = uniqueSorted([...catalogSource.matchAll(/endpointEnv:\s*['"]([A-Z][A-Z0-9_]*)['"]/g)].map(match => match[1]))
  return [{
    refs: [...new Map(refs.map(ref => [ref.name, ref])).values()],
    readBy: uniqueSorted([declarations, runtime, ...(/credentialEnv/.test(source) ? [catalog] : [])]),
    project: data => (typeof data.vars?.INFISICAL_PROJECT_ID === 'string' ? data.vars.INFISICAL_PROJECT_ID : null),
    unbound,
    unboundReadBy: [catalog],
  }]
}

function workflowTargets(repo) {
  const targets = []
  for (const path of repo.files.filter(file => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file))) {
    const model = workflowModel(repo.read(path) ?? '')
    const id = `workflow:${posix.basename(path).replace(/\.ya?ml$/, '')}`
    const variables = new Map()
    for (const job of model.jobs) {
      for (const reference of job.references) {
        const automatic = reference.kind === 'secret' && reference.name === 'GITHUB_TOKEN'
        const existing = variables.get(reference.name)
        const jobs = uniqueSorted([...(existing?.jobs ?? []), job.id])
        const environments = uniqueSorted([...(existing?.environments ?? []), ...job.environments])
        const required = Boolean(existing?.record.required) || (!automatic && !reference.fallback)
        variables.set(reference.name, {
          jobs,
          environments,
          record: variableRecord({
            name: reference.name,
            required,
            secret: reference.kind === 'secret',
            purpose: reference.step ? `Used by the "${reference.step}" step${reference.exposedAs ? ` as ${reference.exposedAs}` : ''}` : null,
            readBy: [path],
            source: { store: 'github-actions', kind: reference.kind, scope: environments.length ? 'environment-or-repository' : 'repository-or-organization', key: reference.name, ...(automatic ? { automatic: true } : {}) },
            extra: { jobs, ...(environments.length ? { environments } : {}), ...(reference.exposedAs ? { exposedAs: reference.exposedAs } : {}) },
          }),
        })
      }
    }
    // Scripts a job runs, and the settings they read that the workflow never passes (informational).
    const informational = new Map()
    for (const job of model.jobs) {
      const supplied = new Set([...model.env, ...job.env, ...job.runs.flatMap(run => run.env)])
      const visited = new Set()
      // `inherited` carries what a parent script sets for its children (`FOO=1 node tools/x.mjs`, export FOO).
      const visit = (file, depth, inherited) => {
        if (visited.has(file) || depth > 2 || !repo.has(file)) return
        visited.add(file)
        const text = repo.read(file) ?? ''
        const passed = name => supplied.has(name) || inherited.has(name) || RUNNER_PROVIDED.has(name) || name.startsWith('GITHUB_') || name.startsWith('RUNNER_')
        let assigned = []
        if (file.endsWith('.sh')) {
          const shell = shellEnvReads(text)
          assigned = shell.assigned
          for (const name of shell.reads) if (!passed(name) && !assigned.includes(name)) note(name, file)
        } else {
          for (const name of envReads(text).reads.keys()) if (!passed(name)) note(name, file)
        }
        for (const invoked of invokedFiles(text)) visit(invoked, depth + 1, new Set([...inherited, ...assigned]))
      }
      const note = (name, file) => { if (!informational.has(name)) informational.set(name, new Set()); informational.get(name).add(file) }
      for (const run of job.runs) for (const invoked of invokedFiles(run.run)) visit(invoked, 0, new Set(shellEnvReads(run.run).assigned))
    }
    const environments = uniqueSorted(model.jobs.flatMap(job => job.environments))
    targets.push({
      id,
      kind: 'ci-workflow',
      title: `GitHub Actions workflow "${model.name || posix.basename(path)}"`,
      paths: [path],
      deploymentEnvironments: environments.map(name => ({ name, github: 'environment' })),
      variables: [...variables.values()].map(entry => entry.record).sort(byName),
      ...(informational.size ? { informational: [...informational].map(([name, files]) => ({ name, reason: 'read by a script this workflow runs; the workflow does not pass it', readBy: uniqueSorted([...files]) })).sort(byName) } : {}),
    })
  }
  return targets
}

function invokedFiles(text) {
  return uniqueSorted([
    ...[...text.matchAll(/(?:^|[\s;&|(])(?:\/bin\/sh|sh|bash)\s+((?:infra|tools|scripts)\/[\w./-]+\.sh)\b/g)].map(match => match[1]),
    ...[...text.matchAll(/(?:^|[\s;&|(])node\s+((?:tools|scripts|infra)\/[\w./-]+\.m?js)\b/g)].map(match => match[1]),
  ])
}

function frontendTargets(repo, pages, workerDirs, binder) {
  const estate = (() => { try { return JSON.parse(repo.read('config/infrastructure/estate.json') ?? '{}') } catch { return {} } })()
  const compose = repo.read(COMPOSE_PROD) ? composeModel(repo.read(COMPOSE_PROD)) : { services: {}, variables: new Map() }
  const resolution = binder.resolution('prod')
  const dirs = new Map()
  const hosts = new Map()
  for (const app of estate.applications ?? []) if (/static/.test(app.build ?? '')) { dirs.set(app.path, app.surface); hosts.set(app.path, app.targets ?? []) }
  for (const surface of estate.portableSurfaces ?? []) { dirs.set(surface.path, surface.surface); hosts.set(surface.path, surface.targets ?? []) }
  for (const app of estate.supplementaryApps ?? []) if (app.kind === 'compatibility_app') { dirs.set(app.path, app.surface); hosts.set(app.path, app.targets ?? []) }
  for (const page of pages) dirs.set(page.directory, dirs.get(page.directory) ?? posix.basename(page.directory))
  const targets = []
  for (const [directory, surface] of [...dirs].sort(([left], [right]) => compare(left, right))) {
    if (workerDirs.has(directory) || !repo.has(`${directory}/package.json`)) continue
    const serverDirs = directory === 'apps/platform' ? [PLATFORM_API, 'apps/platform/db', 'apps/platform/scripts', 'apps/platform/contracts'] : []
    const files = repo.files.filter(file => within(file, [directory]) && SOURCE_FILE.test(file) && !NON_RUNTIME_FILE.test(file) && !within(file, serverDirs))
    const reads = new Map()
    for (const file of files) {
      const buildConfig = /(?:^|\/)(?:vite|vitest|next|astro|svelte|tailwind|postcss)\.config\.[cm]?[jt]s$/.test(file)
      for (const [name, kinds] of repo.readsOf(file).reads) {
        if (!kinds.has('import-meta') && !buildConfig) continue
        if (VITE_BUILTINS.has(name) || name === 'NODE_ENV' || RUNNER_PROVIDED.has(name)) continue
        if (!reads.has(name)) reads.set(name, new Set())
        reads.get(name).add(file)
      }
    }
    const example = repo.read(`${directory}/.env.example`)
    // A frontend build only receives browser-exposed names; anything else in the example is server-side.
    const examples = example ? parseEnvExample(example).filter(entry => /^(?:VITE_|NEXT_PUBLIC_)/.test(entry.name) || reads.has(entry.name)) : []
    const builders = Object.entries(compose.services).filter(([, service]) => service.packageDir === directory)
    const buildArgs = new Map()
    for (const [service, model] of builders) for (const key of model.args) for (const variable of compose.variables.values()) if (variable.services.has(service) && variable.containerKeys.has(key)) buildArgs.set(key, variable.name)
    const names = uniqueSorted([...reads.keys(), ...examples.map(entry => entry.name), ...buildArgs.keys()])
    const page = pages.find(candidate => candidate.directory === directory)
    const variables = names.map(name => {
      const viaCompose = buildArgs.get(name)
      return variableRecord({
        name,
        required: false,
        secret: isSecretName(name),
        purpose: examples.find(entry => entry.name === name)?.purpose,
        readBy: [...(reads.get(name) ?? []), ...(viaCompose ? [COMPOSE_PROD] : []), ...(name === 'CLERK_FRONTEND_HOST' && repo.has('infra/docker/workbench-headers.mjs') && builders.length ? ['infra/docker/workbench-headers.mjs'] : [])],
        source: viaCompose ? { ...infisicalSource(binder.projectId, 'prod', resolution, viaCompose), via: COMPOSE_PROD } : { store: 'undeclared' },
      })
    })
    targets.push({
      id: `frontend:${directory}`,
      kind: 'frontend-build',
      title: `Frontend build ${surface ? `(${surface}) ` : ''}${directory}`,
      paths: uniqueSorted([directory, ...(example ? [`${directory}/.env.example`] : []), ...(page ? [page.path] : []), ...(builders.length ? [COMPOSE_PROD] : [])]),
      // Hosting targets come from the estate; Compose and Pages builds are added where the repository declares them.
      deploymentEnvironments: uniqueSorted([...(hosts.get(directory) ?? []), ...(builders.length ? ['docker'] : []), ...(page ? ['cloudflare-pages'] : [])]).map(name => ({ name })),
      variables: variables.sort(byName),
    })
  }
  return targets
}

function localTargets(repo, binder) {
  const targets = []
  const resolution = binder.resolution('dev')
  const exampleFiles = uniqueSorted([ENV_SANDBOX_EXAMPLE, ...repo.files.filter(file => /^(?:apps|packages|services)\/[^/]+\/\.env\.example$/.test(file))]).filter(file => repo.has(file))
  const declared = new Map()
  for (const file of exampleFiles) {
    for (const entry of parseEnvExample(repo.read(file) ?? '')) {
      if (!declared.has(entry.name)) declared.set(entry.name, { files: [], purpose: null })
      declared.get(entry.name).files.push(file)
      declared.get(entry.name).purpose ??= entry.purpose
    }
  }
  const names = uniqueSorted([...declared.keys(), ...Object.keys(resolution), ...binder.devLiterals])
  // A developer runs the Platform and the Compose services locally, plus the tools and deploy hooks.
  const composeDirs = Object.values(composeModel(repo.read(COMPOSE_PROD) ?? '').services).map(service => service.packageDir).filter(Boolean)
  const localScope = uniqueSorted([...repo.closure(uniqueSorted([...composeDirs, ...exampleFiles.map(file => posix.dirname(file)).filter(directory => directory !== 'infra/docker')])), 'tools', 'infra/hooks'])
  const variables = names.map(name => {
    const entry = declared.get(name)
    const files = entry?.files ?? []
    const bound = resolution[name]
    const literal = binder.devLiterals.includes(name)
    return variableRecord({
      name,
      required: false,
      secret: isSecretName(name),
      purpose: entry?.purpose,
      readBy: [...(bound || literal ? [BIND_SECRETS] : []), ...repo.readersOf(name, localScope)],
      source: bound ? infisicalSource(binder.projectId, 'dev', resolution, name) : literal ? { store: 'literal-config', file: BIND_SECRETS } : { store: 'literal-config', file: files[0] },
      extra: { declaredIn: uniqueSorted(files) },
    })
  })
  targets.push({
    id: 'local-development',
    kind: 'local',
    title: 'Local development (Docker dev database, Platform and services on a developer machine)',
    paths: uniqueSorted([BIND_SECRETS, COMPOSE_DEV, 'tools/sandbox.mjs', ...exampleFiles].filter(file => repo.has(file))),
    deploymentEnvironments: [{ name: 'dev', infisicalEnvironment: 'dev', envFile: 'apps/platform/.env', profiles: profilesFor('dev', repo) }],
    variables: variables.sort(byName),
  })
  const cloud = repo.read(ENV_CLOUD_SANDBOX_EXAMPLE)
  if (cloud) {
    const scope = uniqueSorted([...repo.closure(Object.values(composeModel(repo.read(COMPOSE_PROD) ?? '').services).map(service => service.packageDir).filter(Boolean)), 'tools', 'infra/hooks'])
    targets.push({
      id: 'cloud-sandbox',
      kind: 'sandbox',
      title: 'Cloud development sandbox (digitalocean-dev, dry run by default)',
      paths: uniqueSorted([ENV_CLOUD_SANDBOX_EXAMPLE, 'tools/cloud-sandbox.mjs', 'infra/digitalocean/sandbox.yaml', 'infra/cloudflare/wrangler.sandbox.toml'].filter(file => repo.has(file))),
      deploymentEnvironments: [{ name: 'digitalocean-dev', profiles: profilesFor('dev', repo) }],
      variables: parseEnvExample(cloud).map(entry => variableRecord({
        name: entry.name,
        required: false,
        secret: isSecretName(entry.name),
        purpose: entry.purpose,
        readBy: [ENV_CLOUD_SANDBOX_EXAMPLE, ...repo.readersOf(entry.name, scope)],
        source: { store: 'literal-config', file: ENV_CLOUD_SANDBOX_EXAMPLE },
      })).sort(byName),
    })
  }
  return targets
}

/** Derive the declared contract from the repository. Purposes already curated in `previous` are kept. */
export function deriveContract(root, { files, previous } = {}) {
  const repo = createRepository(root, files)
  const binder = bindSecretsModel(repo.read(BIND_SECRETS) ?? '')
  const workers = workerTargets(repo)
  const targets = [
    containerTarget(repo, binder),
    smokeTarget(repo),
    ...workers.targets,
    ...workflowTargets(repo),
    ...frontendTargets(repo, workers.pages, workers.workerDirs, binder),
    ...localTargets(repo, binder),
  ].filter(Boolean).sort((left, right) => compare(left.id, right.id))
  const curated = new Map()
  for (const target of previous?.targets ?? []) for (const variable of target.variables ?? []) if (variable.purpose && variable.purpose !== 'unknown') curated.set(`${target.id}\u0000${variable.name}`, variable.purpose)
  // Purpose precedence: curated in the committed contract, then the code that reads the setting, then the
  // target's own comment or Env doc, then a .env example for the same name, else "unknown".
  // CODE_PURPOSES describe the Platform and Compose code paths, so they apply only to targets running that code.
  const platformCode = new Set(['container', 'local', 'sandbox', 'frontend-build'])
  for (const target of targets) {
    for (const variable of target.variables) {
      const derived = variable.purpose !== 'unknown' ? variable.purpose : repo.purposeOf(variable.name)
      const fromCode = platformCode.has(target.kind) ? CODE_PURPOSES[variable.name] : undefined
      variable.purpose = curated.get(`${target.id}\u0000${variable.name}`) ?? fromCode ?? derived ?? 'unknown'
    }
  }
  const aliases = environment => Object.fromEntries(Object.entries(binder.resolution(environment)).filter(([, rule]) => rule.aliases.length || rule.derivedFrom).map(([name, rule]) => [name, rule.derivedFrom ? { derivedFrom: rule.derivedFrom } : { aliases: inOrder(rule.aliases) }]).sort(([left], [right]) => compare(left, right)))
  return {
    version: CONTRACT_VERSION,
    state: 'declared',
    description: 'Every setting, secret and API key each deployment target needs, and where it comes from. Names only: no value is recorded. Presence is observed separately in settings-observed.json; nothing here implies a value exists. Arrays are sorted except alias lists, which keep the binder\'s precedence order.',
    generatedBy: 'node tools/settings-contract.mjs --write',
    observation: OBSERVED_PATH,
    infisical: { project: binder.projectId, binder: BIND_SECRETS, environments: ['dev', 'prod'], aliases: { dev: aliases('dev'), prod: aliases('prod') } },
    targets,
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Drift
// ---------------------------------------------------------------------------------------------------------------

/** Name-level differences between the contract derived from code and the committed contract. */
export function contractDrift(derived, committed) {
  const drift = []
  const index = contract => new Map((contract?.targets ?? []).map(target => [target.id, target]))
  const expected = index(derived)
  const actual = index(committed)
  for (const id of expected.keys()) if (!actual.has(id)) drift.push({ target: id, name: null, kind: 'target missing from contract' })
  for (const id of actual.keys()) if (!expected.has(id)) drift.push({ target: id, name: null, kind: 'target no longer in sources' })
  for (const [id, target] of expected) {
    const other = actual.get(id)
    if (!other) continue
    const known = new Map((other.variables ?? []).map(variable => [variable.name, variable]))
    const current = new Map(target.variables.map(variable => [variable.name, variable]))
    for (const [name, variable] of current) {
      const committedVariable = known.get(name)
      if (!committedVariable) { drift.push({ target: id, name, kind: 'referenced in code, missing from contract' }); continue }
      if (committedVariable.required !== variable.required) drift.push({ target: id, name, kind: 'required changed' })
      if (committedVariable.secret !== variable.secret) drift.push({ target: id, name, kind: 'secret changed' })
      if (committedVariable.source?.store !== variable.source?.store) drift.push({ target: id, name, kind: 'source store changed' })
      else if ((committedVariable.source?.key ?? null) !== (variable.source?.key ?? null) || (committedVariable.source?.environment ?? null) !== (variable.source?.environment ?? null)) drift.push({ target: id, name, kind: 'source key or environment changed' })
      if (JSON.stringify(committedVariable.source?.aliases ?? []) !== JSON.stringify(variable.source?.aliases ?? [])) drift.push({ target: id, name, kind: 'aliases changed' })
    }
    for (const name of known.keys()) if (!current.has(name)) drift.push({ target: id, name, kind: 'in contract, no longer referenced' })
  }
  return drift.sort((left, right) => compare(`${left.target}:${left.name ?? ''}:${left.kind}`, `${right.target}:${right.name ?? ''}:${right.kind}`))
}

// ---------------------------------------------------------------------------------------------------------------
// Observation
// ---------------------------------------------------------------------------------------------------------------

/**
 * Secret names in one Infisical environment, recursively. Values are not requested (viewSecretValue=false) and
 * every field except the name and folder is dropped here, so nothing else can reach the output.
 */
export async function listInfisicalNames({ token, projectId, environment, siteUrl, fetchImpl = fetch }) {
  const site = (siteUrl || DEFAULT_SITE).replace(/\/$/, '')
  const url = new URL(`${site}/api/v4/secrets`)
  url.searchParams.set('projectId', projectId)
  url.searchParams.set('environment', environment)
  url.searchParams.set('secretPath', '/')
  url.searchParams.set('recursive', 'true')
  url.searchParams.set('viewSecretValue', 'false')
  url.searchParams.set('include_imports', 'true')
  const response = await fetchImpl(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  if (!response.ok) { await response.body?.cancel?.(); throw new Error(`Infisical list failed for environment ${environment} with status ${response.status}`) }
  const payload = await response.json()
  const secrets = (Array.isArray(payload?.secrets) ? payload.secrets : [])
    .map(secret => ({ name: typeof secret?.secretKey === 'string' ? secret.secretKey : null, folder: typeof secret?.secretPath === 'string' ? secret.secretPath : '/' }))
    .filter(secret => secret.name)
  const imports = (Array.isArray(payload?.imports) ? payload.imports : []).flatMap(entry => (Array.isArray(entry?.secrets) ? entry.secrets : [])
    .map(secret => ({ name: typeof secret?.secretKey === 'string' ? secret.secretKey : null, folder: typeof entry?.secretPath === 'string' ? entry.secretPath : '/' }))
    .filter(secret => secret.name))
  return { environment, secrets, imports }
}

/** Environment slugs of an Infisical project, or null when the project cannot be read. */
export async function listInfisicalEnvironments({ token, projectId, siteUrl, fetchImpl = fetch }) {
  const site = (siteUrl || DEFAULT_SITE).replace(/\/$/, '')
  for (const path of [`/api/v1/projects/${encodeURIComponent(projectId)}`, `/api/v1/workspace/${encodeURIComponent(projectId)}`]) {
    try {
      const response = await fetchImpl(`${site}${path}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
      if (!response.ok) { await response.body?.cancel?.(); continue }
      const body = await response.json()
      const project = body?.project ?? body?.workspace ?? body
      const slugs = (Array.isArray(project?.environments) ? project.environments : []).map(environment => environment?.slug).filter(slug => typeof slug === 'string')
      if (slugs.length) return slugs
    } catch { /* try the next endpoint */ }
  }
  return null
}

function runGh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 })
}

/** Secret and variable names visible to a GitHub repository; gh is asked for names only. */
export function githubNames(repository, run = runGh) {
  const list = args => run(args).split('\n').map(line => line.trim()).filter(line => /^[A-Za-z_][A-Za-z0-9_]*$/.test(line))
  const environments = run(['api', `repos/${repository}/environments`, '--jq', '.environments[].name']).split('\n').map(line => line.trim()).filter(Boolean)
  return {
    repository,
    visibility: run(['api', `repos/${repository}`, '--jq', '.visibility']).trim() || null,
    repositorySecrets: uniqueSorted(list(['secret', 'list', '-R', repository, '--json', 'name', '--jq', '.[].name'])),
    repositoryVariables: uniqueSorted(list(['variable', 'list', '-R', repository, '--json', 'name', '--jq', '.[].name'])),
    organizationSecrets: uniqueSorted(list(['api', `repos/${repository}/actions/organization-secrets`, '--jq', '.secrets[].name'])),
    organizationVariables: uniqueSorted(list(['api', `repos/${repository}/actions/organization-variables`, '--jq', '.variables[].name'])),
    environments: uniqueSorted(environments).map(name => ({
      name,
      secrets: uniqueSorted(list(['secret', 'list', '-R', repository, '--env', name, '--json', 'name', '--jq', '.[].name'])),
      variables: uniqueSorted(list(['variable', 'list', '-R', repository, '--env', name, '--json', 'name', '--jq', '.[].name'])),
    })),
  }
}

/** Live Worker binding names from a Cloudflare snapshot. Values are never consumed. */
export function normalizeWorkersSnapshot(snapshot) {
  const list = Array.isArray(snapshot) ? snapshot
    : Array.isArray(snapshot?.workers) ? snapshot.workers
      : isMap(snapshot?.workers) ? Object.entries(snapshot.workers).map(([name, worker]) => ({ name, ...worker }))
        : []
  const workers = new Map()
  for (const worker of list) {
    const name = worker?.name ?? worker?.scriptName ?? worker?.script ?? worker?.id
    if (typeof name !== 'string') continue
    const bindings = Array.isArray(worker.bindings) ? worker.bindings : null
    const secrets = new Set()
    for (const item of [worker.secrets, worker.secretNames, worker.secretBindings, bindings?.filter(binding => /secret/i.test(String(binding?.type ?? '')))].flatMap(items => Array.isArray(items) ? items : [])) {
      const binding = typeof item === 'string' ? item : item?.name ?? item?.binding
      if (typeof binding === 'string') secrets.add(binding)
    }
    const vars = bindings ? new Set(bindings.filter(binding => ['plain_text', 'json'].includes(binding.type)).map(binding => binding.name)) : null
    workers.set(name, { secrets, vars })
  }
  return workers
}

/** Presence of one variable in one environment's name set: present, present via an alias, or missing. */
export function presence(variable, names) {
  if (names.has(variable.name)) return { state: 'present' }
  const source = variable.source ?? {}
  if (source.store === 'infisical' && source.key && source.key !== variable.name && names.has(source.key)) return { state: 'present_via_alias', via: source.key }
  for (const alias of source.aliases ?? []) if (names.has(alias)) return { state: 'present_via_alias', via: alias }
  return { state: 'missing' }
}

/**
 * Build the observation from names only. `infisical` maps environment slug -> array of names; `github` is the
 * result of githubNames(); `workers` is normalizeWorkersSnapshot() output or null.
 */
export function buildObservation(contract, { infisical, infisicalMeta, github, workers, observedAt, via }) {
  const sets = Object.fromEntries(Object.entries(infisical).map(([environment, names]) => [environment, new Set(names)]))
  const environments = Object.keys(sets).sort(compare)
  const githubSets = github ? {
    secrets: new Set([...github.repositorySecrets, ...github.organizationSecrets, ...github.environments.flatMap(environment => environment.secrets)]),
    variables: new Set([...github.repositoryVariables, ...github.organizationVariables, ...github.environments.flatMap(environment => environment.variables)]),
  } : null
  const targets = []
  for (const target of contract.targets) {
    const records = []
    for (const variable of target.variables) {
      const states = {}
      const via = {}
      for (const environment of environments) {
        const found = presence(variable, sets[environment])
        states[environment] = found.state
        if (found.via) via[environment] = found.via
      }
      const inGitHub = githubSets ? (githubSets.secrets.has(variable.name) || githubSets.variables.has(variable.name) ? 'present' : 'missing') : 'not_checked'
      const store = variable.source?.store
      let status
      let live = null
      if (store === 'infisical') {
        const declared = variable.source.environment
        status = sets[declared] ? states[declared] : 'not_checked'
      } else if (store === 'github-actions') {
        status = variable.source.automatic ? 'present' : inGitHub
      } else if (store === 'cloudflare-worker-secret') {
        if (!workers) status = 'not_checked'
        else {
          live = {}
          for (const environment of target.deploymentEnvironments ?? []) {
            if (variable.environments && !variable.environments.includes(environment.name)) continue
            const bindings = environment.workerName ? workers.get(environment.workerName) : null
            const names = variable.secret ? bindings?.secrets : bindings?.vars
            live[environment.name] = !bindings ? 'worker_not_in_snapshot'
              : !names ? 'not_checked'
                : names.has(variable.name) || names.has(variable.source.secretName) ? 'present' : 'missing'
          }
          const values = Object.values(live)
          status = values.includes('missing') ? 'missing' : values.length && values.every(value => value === 'present') ? 'present' : 'not_checked'
        }
      } else if (store === 'wrangler-vars' || store === 'literal-config') {
        status = 'declared_in_config'
      } else {
        status = 'no_source'
      }
      records.push({
        name: variable.name,
        required: variable.required,
        store,
        status,
        infisical: states,
        ...(Object.keys(via).length ? { infisicalVia: via } : {}),
        github: inGitHub,
        ...(live ? { liveWorker: live } : {}),
      })
    }
    records.sort(byName)
    // Names the code reads that no target supplies: whether a value exists anywhere it could come from.
    const informational = uniqueSorted((target.informational ?? []).map(entry => entry.name).filter(name => !name.includes('*'))).map(name => {
      const states = Object.fromEntries(environments.map(environment => [environment, sets[environment].has(name) ? 'present' : 'missing']))
      return { name, infisical: states, github: githubSets ? (githubSets.secrets.has(name) || githubSets.variables.has(name) ? 'present' : 'missing') : 'not_checked' }
    })
    // GitHub environments a workflow job binds: one that does not exist is created empty on first use.
    const declaredGithub = (target.deploymentEnvironments ?? []).filter(environment => environment.github === 'environment').map(environment => environment.name)
    const githubEnvironments = declaredGithub.length && github
      ? { present: declaredGithub.filter(name => github.environments.some(environment => environment.name === name)), missing: declaredGithub.filter(name => !github.environments.some(environment => environment.name === name)) }
      : null
    targets.push({
      id: target.id,
      requiredMissing: records.filter(record => record.required && (record.status === 'missing' || record.status === 'no_source')).map(record => record.name),
      requiredNotChecked: records.filter(record => record.required && record.status === 'not_checked').map(record => record.name),
      ...(githubEnvironments ? { githubEnvironments } : {}),
      variables: records,
      ...(informational.length ? { informational } : {}),
    })
  }
  return {
    version: OBSERVED_VERSION,
    state: 'observed',
    observedAt,
    contract: CONTRACT_PATH,
    description: 'Presence of each contract variable per Infisical environment and in GitHub, observed by name only. Present means a name exists in the store, not that its value is correct or that a deployment uses it.',
    sources: [
      { id: 'infisical', via: via?.infisical ?? 'Infisical REST API /api/v4/secrets (recursive, viewSecretValue=false)', project: contract.infisical?.project ?? null, environments: environments.map(environment => ({ slug: environment, referencedNamesPresent: sets[environment].size, ...(infisicalMeta?.[environment] ?? {}) })) },
      github ? { id: 'github', via: via?.github ?? 'gh secret list, gh variable list and gh api (names only)', repository: github.repository, visibility: github.visibility, repositorySecrets: github.repositorySecrets.length, repositoryVariables: github.repositoryVariables.length, organizationSecrets: github.organizationSecrets.length, organizationVariables: github.organizationVariables.length, environments: github.environments.map(environment => ({ name: environment.name, secrets: environment.secrets.length, variables: environment.variables.length })) } : { id: 'github', state: 'not_checked' },
      workers ? { id: 'cloudflare-workers', via: WORKERS_SNAPSHOT_PATH, workers: workers.size } : { id: 'cloudflare-workers', via: WORKERS_SNAPSHOT_PATH, state: 'not_available', note: 'Worker secrets stay not_checked until the live Worker snapshot exists.' },
    ],
    summary: Object.fromEntries(targets.filter(target => target.requiredMissing.length || target.requiredNotChecked.length).map(target => [target.id, { requiredMissing: target.requiredMissing, requiredNotChecked: target.requiredNotChecked }])),
    targets,
  }
}

/** Pretty JSON with each variable observation on one line, so a changed state is a one-line diff. */
export function formatObservation(observation) {
  const rows = (key, list) => `      ${JSON.stringify(key)}: [\n${list.map(item => `        ${JSON.stringify(item)}`).join(',\n')}\n      ]`
  const targets = observation.targets.map(target => {
    const head = [
      `      "id": ${JSON.stringify(target.id)}`,
      `      "requiredMissing": ${formatJson(target.requiredMissing)}`,
      `      "requiredNotChecked": ${formatJson(target.requiredNotChecked)}`,
      ...(target.githubEnvironments ? [`      "githubEnvironments": ${formatJson(target.githubEnvironments)}`] : []),
      target.variables.length ? rows('variables', target.variables) : '      "variables": []',
      ...(target.informational ? [rows('informational', target.informational)] : []),
    ]
    return `    {\n${head.join(',\n')}\n    }`
  }).join(',\n')
  return `${formatJson({ ...observation, targets: '__TARGETS__' }).replace('"__TARGETS__"', `[\n${targets}\n  ]`)}\n`
}

/** JSON with arrays of primitives and small flat objects on one line; key order is kept as built. */
export function formatJson(value, indent = '') {
  const next = `${indent}  `
  const primitive = item => item === null || ['string', 'number', 'boolean'].includes(typeof item)
  if (primitive(value)) return JSON.stringify(value)
  if (Array.isArray(value)) {
    if (!value.length) return '[]'
    if (value.every(primitive)) return `[${value.map(item => JSON.stringify(item)).join(', ')}]`
    return `[\n${value.map(item => `${next}${formatJson(item, next)}`).join(',\n')}\n${indent}]`
  }
  const keys = Object.keys(value)
  if (!keys.length) return '{}'
  if (keys.every(key => primitive(value[key]) || (Array.isArray(value[key]) && value[key].every(primitive)))) {
    const inline = `{ ${keys.map(key => `${JSON.stringify(key)}: ${formatJson(value[key])}`).join(', ')} }`
    if (inline.length <= 160) return inline
  }
  return `{\n${keys.map(key => `${next}${JSON.stringify(key)}: ${formatJson(value[key], next)}`).join(',\n')}\n${indent}}`
}

export function formatContract(contract) {
  return `${formatJson(contract)}\n`
}

// ---------------------------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------------------------

/** Every name the contract references: variables, their source keys and aliases, and informational reads. */
export function referencedNames(contract) {
  return new Set((contract?.targets ?? []).flatMap(target => [
    ...(target.variables ?? []).flatMap(variable => [variable.name, variable.source?.key, ...(variable.source?.aliases ?? [])]),
    ...(target.informational ?? []).map(entry => entry.name),
  ]).filter(name => typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)))
}

function option(args, name) {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : null
}

/**
 * Refresh the observation. Infisical is read with INFISICAL_TOKEN and INFISICAL_PROJECT_ID (or from a names-only
 * snapshot), GitHub through gh, live Workers from the Cloudflare snapshot when it exists. Only names the contract
 * references are kept, so the vault's full inventory never lands in the repository.
 */
export async function observe(root, { args = [], env = process.env, fetchImpl = fetch, run = runGh, now = () => new Date().toISOString() } = {}) {
  const contract = JSON.parse(readFileSync(join(root, CONTRACT_PATH), 'utf8'))
  const snapshotPath = option(args, '--infisical-snapshot')
  const infisical = {}
  const infisicalMeta = {}
  const via = {}
  const referenced = referencedNames(contract)
  if (snapshotPath) {
    const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'))
    for (const environment of snapshot.environments ?? []) {
      infisical[environment.slug] = uniqueSorted((environment.names ?? []).filter(name => referenced.has(name)))
      infisicalMeta[environment.slug] = { secretCount: environment.secretCount ?? null, folders: uniqueSorted(environment.folders ?? []), imports: environment.imports ?? 0 }
    }
    via.infisical = typeof snapshot.via === 'string' ? snapshot.via : 'names-only snapshot'
  } else {
    const token = env.INFISICAL_TOKEN
    if (!token) throw new Error('INFISICAL_TOKEN is required for --observe (or pass --infisical-snapshot)')
    const projectId = env.INFISICAL_PROJECT_ID || contract.infisical?.project
    const siteUrl = env.INFISICAL_SITE_URL
    const environments = env.INFISICAL_ENVIRONMENTS?.split(',').map(slug => slug.trim()).filter(Boolean)
      ?? await listInfisicalEnvironments({ token, projectId, siteUrl, fetchImpl })
      ?? contract.infisical?.environments
      ?? []
    for (const environment of environments) {
      const listed = await listInfisicalNames({ token, projectId, environment, siteUrl, fetchImpl })
      infisical[environment] = uniqueSorted(listed.secrets.map(secret => secret.name).filter(name => referenced.has(name)))
      infisicalMeta[environment] = { secretCount: listed.secrets.length, folders: uniqueSorted(listed.secrets.map(secret => secret.folder)), imports: listed.imports.length }
    }
  }
  const estatePath = join(root, 'config/infrastructure/estate.json')
  const estate = existsSync(estatePath) ? JSON.parse(readFileSync(estatePath, 'utf8')) : {}
  const repository = option(args, '--repo') ?? String(estate.releaseAuthority ?? '').replace(/^github:/, '')
  let github = null
  if (repository) {
    try { github = githubNames(repository, run) } catch (error) { console.error(`GitHub not observed: ${String(error.message).split('\n')[0]}`) }
  }
  const snapshotFile = join(root, WORKERS_SNAPSHOT_PATH)
  const workers = existsSync(snapshotFile) ? normalizeWorkersSnapshot(JSON.parse(readFileSync(snapshotFile, 'utf8'))) : null
  const observation = buildObservation(contract, { infisical, infisicalMeta, github, workers, observedAt: option(args, '--observed-at') ?? now(), via })
  writeFileSync(join(root, OBSERVED_PATH), formatObservation(observation))
  return observation
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const args = process.argv.slice(2)
  const contractFile = join(root, CONTRACT_PATH)
  const previous = existsSync(contractFile) ? JSON.parse(readFileSync(contractFile, 'utf8')) : null
  try {
    if (args.includes('--observe')) {
      const observation = await observe(root, { args })
      console.log(JSON.stringify({ written: OBSERVED_PATH, observedAt: observation.observedAt, requiredMissing: observation.summary }, null, 2))
    } else if (args.includes('--write')) {
      const contract = deriveContract(root, { previous })
      writeFileSync(contractFile, formatContract(contract))
      console.log(JSON.stringify({ written: CONTRACT_PATH, targets: contract.targets.length, variables: contract.targets.reduce((sum, target) => sum + target.variables.length, 0) }))
    } else {
      const derived = deriveContract(root, { previous })
      const drift = previous ? contractDrift(derived, previous) : [{ target: CONTRACT_PATH, name: null, kind: 'contract file missing' }]
      if (drift.length) {
        for (const entry of drift) console.error(`settings contract drift: ${entry.target}${entry.name ? ` ${entry.name}` : ''} (${entry.kind})`)
        console.error('Run node tools/settings-contract.mjs --write and review the change.')
        process.exitCode = 1
      } else {
        console.log(JSON.stringify({ check: 'ok', contract: CONTRACT_PATH, targets: derived.targets.length, variables: derived.targets.reduce((sum, target) => sum + target.variables.length, 0) }))
      }
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
