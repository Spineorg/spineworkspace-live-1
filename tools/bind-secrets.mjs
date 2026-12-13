import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { getSecrets } from '../packages/secrets/dist/index.js'

const root = new URL('..', import.meta.url).pathname
const defaultProjectId = '6b21acb7-79c9-48bf-82e7-bf1a4dc9c031'

function envFile(values) {
  return `${Object.entries(values).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n')}\n`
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

export function composeEnvironment(secrets, target) {
  const values = Object.fromEntries(secrets.map(secret => [secret.secretKey, secret.secretValue]))
  const databaseUrl = values.DATABASE_URL || ''
  const common = {
    NODE_ENV: 'production',
    RUNTIME_PROFILE: target === 'dev' ? 'development' : 'external',
    DATABASE_URL: databaseUrl,
    DEV_DATABASE_URL: databaseUrl,
    PROD_DATABASE_URL: databaseUrl,
    ONE_AUTH_JWKS_URL: values.ONE_AUTH_JWKS_URL || values.JWKS_URL || values.CLERK_JWKS_URL || '',
    ONE_AUTH_ISSUER: values.ONE_AUTH_ISSUER || values.CLERK_ISSUER || values.OAUTH_ISSUER || '',
    ONE_AUTH_AUDIENCE: values.ONE_AUTH_AUDIENCE || values.OAUTH_RESOURCE || 'spine-runtime',
    GITHUB_TOKEN: values.GITHUB_TOKEN || values.GH_TOKEN || '',
    DIGITALOCEAN_TOKEN: values.DIGITALOCEAN_TOKEN || values.DO_TOKEN || values.DIGITAL_OCEAN_TOKEN || '',
    COMPOSIO_API_KEY: values.COMPOSIO_API_KEY || '',
    CLOUDFLARE_API_TOKEN: values.CLOUDFLARE_API_TOKEN || '',
    CLOUDFLARE_ACCOUNT_ID: values.CLOUDFLARE_ACCOUNT_ID || '',
    OPENAI_API_KEY: values.OPENAI_API_KEY || '',
    ANTHROPIC_API_KEY: values.ANTHROPIC_API_KEY || '',
    GOOGLE_API_KEY: values.GOOGLE_API_KEY || '',
    XAI_API_KEY: values.XAI_API_KEY || '',
    ...mysqlSettings(databaseUrl),
  }
  return {
    platform: { APP_ID: 'spine-preview', APP_SECRET: values.BETTER_AUTH_SECRET || 'local-preview-secret', ...common },
    production: common,
    bound: Object.values(common).filter(Boolean).length,
  }
}

export function writeEnvironmentFiles(composed, outputRoot) {
  const platformPath = resolve(outputRoot, 'apps/platform/.env')
  mkdirSync(dirname(platformPath), { recursive: true })
  writeFileSync(platformPath, envFile(composed.platform), { mode: 0o600 })
  const productionPath = resolve(outputRoot, 'infra/docker/.env.production')
  mkdirSync(dirname(productionPath), { recursive: true })
  writeFileSync(productionPath, envFile(composed.production), { mode: 0o600 })
  return ['apps/platform/.env', 'infra/docker/.env.production']
}

async function main() {
  const token = process.env.INFISICAL_TOKEN
  if (!token) throw new Error('INFISICAL_TOKEN is required for local secret binding')
  const target = process.env.INFISICAL_ENVIRONMENT || 'prod'
  const projectId = process.env.INFISICAL_PROJECT_ID || defaultProjectId
  const secrets = await getSecrets({ token, projectId, environment: target })
  const composed = composeEnvironment(secrets, target)
  const files = writeEnvironmentFiles(composed, root)
  console.log(JSON.stringify({ source: 'infisical', bound: composed.bound, files }, null, 2))
}

if (process.env.RUN_SECRET_BIND === '1') {
  main().catch(error => { console.error(error.stack); process.exitCode = 1 })
}
