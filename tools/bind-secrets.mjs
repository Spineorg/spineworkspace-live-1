import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { getSecrets } from '../packages/secrets/dist/index.js'

const root = new URL('..', import.meta.url).pathname
const environment = process.env.INFISICAL_ENVIRONMENT || 'prod'
const projectId = process.env.INFISICAL_PROJECT_ID || '6b21acb7-79c9-48bf-82e7-bf1a4dc9c031'
const token = process.env.INFISICAL_TOKEN

function envFile(values) {
  return `${Object.entries(values).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n')}\n`
}
function writeEnv(path, values) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, envFile(values), { mode: 0o600 })
}
function mysqlSettings(databaseUrl) {
  if (!databaseUrl) return {}
  try {
    const url = new URL(databaseUrl)
    return {
      MYSQL_ROOT_PASSWORD: decodeURIComponent(url.password),
      MYSQL_PASSWORD: decodeURIComponent(url.password),
      MYSQL_USER: decodeURIComponent(url.username),
      MYSQL_DATABASE: decodeURIComponent(url.pathname.slice(1)),
    }
  } catch { return {} }
}
function normalized(raw) {
  const databaseUrl = raw.DATABASE_URL
  return {
    NODE_ENV: 'production',
    RUNTIME_PROFILE: environment === 'dev' ? 'development' : 'external',
    DATABASE_URL: databaseUrl || '',
    DEV_DATABASE_URL: databaseUrl || '',
    PROD_DATABASE_URL: databaseUrl || '',
    ONE_AUTH_JWKS_URL: raw.ONE_AUTH_JWKS_URL || raw.JWKS_URL || raw.CLERK_JWKS_URL || '',
    ONE_AUTH_ISSUER: raw.ONE_AUTH_ISSUER || raw.CLERK_ISSUER || raw.OAUTH_ISSUER || '',
    ONE_AUTH_AUDIENCE: raw.ONE_AUTH_AUDIENCE || raw.OAUTH_RESOURCE || 'spine-runtime',
    GITHUB_TOKEN: raw.GITHUB_TOKEN || raw.GH_TOKEN || '',
    DIGITALOCEAN_TOKEN: raw.DIGITALOCEAN_TOKEN || raw.DO_TOKEN || raw.DIGITAL_OCEAN_TOKEN || '',
    ...mysqlSettings(databaseUrl),
  }
}
const clientMirrorKeys = ['CLERK_PUBLISHABLE_KEY', 'PLATFORM_API_URL', 'SPINE_GATEWAY_URL', 'GATEWAY_URL']
function clientEnv(all) {
  const out = {}
  for (const [key, value] of Object.entries(all)) {
    if (key.startsWith('VITE_')) out[key] = value
    for (const base of clientMirrorKeys) if (key === base) out[`VITE_${key}`] = value
  }
  return out
}

async function main() {
  if (!token) throw new Error('INFISICAL_TOKEN is required for local secret binding')
  const secrets = await getSecrets({ token, projectId, environment })
  const raw = Object.fromEntries(secrets.map(secret => [secret.secretKey, secret.secretValue]))
  const all = { ...normalized(raw), ...raw }
  const client = clientEnv(all)
  const files = [
    ['apps/platform/.env', { APP_ID: 'spine-preview', APP_SECRET: raw.BETTER_AUTH_SECRET || 'local-preview-secret', ...client, ...all }],
    ['apps/workbench/.env', client],
    ['apps/marketing/.env', client],
    ['infra/docker/.env.production', all],
    ['.env.ci', all],
  ]
  for (const [path, values] of files) writeEnv(resolve(root, path), values)
  console.log(JSON.stringify({ source: 'infisical', project: projectId, environment, bound: Object.keys(all).length, files: files.map(([path]) => path) }, null, 2))
}

if (process.env.RUN_SECRET_BIND === '1') {
  main().catch(error => { console.error(error.stack); process.exitCode = 1 })
}
