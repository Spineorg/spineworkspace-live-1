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

async function main() {
  if (!token) throw new Error('INFISICAL_TOKEN is required for local secret binding')
  const secrets = await getSecrets({ token, projectId, environment: 'prod' })
  const environment = {}
  for (const secret of secrets) environment[secret.secretKey] = secret.secretValue
  const databaseUrl = environment.DATABASE_URL
  const common = {
    NODE_ENV: 'production',
    RUNTIME_PROFILE: environment === 'dev' ? 'development' : 'external',
    DATABASE_URL: databaseUrl || '',
    DEV_DATABASE_URL: databaseUrl || '',
    PROD_DATABASE_URL: databaseUrl || '',
    ONE_AUTH_JWKS_URL: environment.ONE_AUTH_JWKS_URL || environment.JWKS_URL || environment.CLERK_JWKS_URL || '',
    ONE_AUTH_ISSUER: environment.ONE_AUTH_ISSUER || environment.CLERK_ISSUER || environment.OAUTH_ISSUER || '',
    ONE_AUTH_AUDIENCE: environment.ONE_AUTH_AUDIENCE || environment.OAUTH_RESOURCE || 'spine-runtime',
    GITHUB_TOKEN: environment.GITHUB_TOKEN || '',
    DIGITALOCEAN_TOKEN: environment.DIGITALOCEAN_TOKEN || environment.DO_TOKEN || environment.DIGITAL_OCEAN_TOKEN || '',
    COMPOSIO_API_KEY: environment.COMPOSIO_API_KEY || '',
    CLOUDFLARE_API_TOKEN: environment.CLOUDFLARE_API_TOKEN || '',
    CLOUDFLARE_ACCOUNT_ID: environment.CLOUDFLARE_ACCOUNT_ID || '',
    OPENAI_API_KEY: environment.OPENAI_API_KEY || '',
    ANTHROPIC_API_KEY: environment.ANTHROPIC_API_KEY || '',
    GOOGLE_API_KEY: environment.GOOGLE_API_KEY || '',
    XAI_API_KEY: environment.XAI_API_KEY || '',
    ...mysqlSettings(databaseUrl),
  }
  const platformPath = resolve(root, 'apps/platform/.env')
  mkdirSync(dirname(platformPath), { recursive: true })
  writeFileSync(platformPath, envFile({
    APP_ID: 'spine-preview',
    APP_SECRET: environment.BETTER_AUTH_SECRET || 'local-preview-secret',
    ...common,
  }), { mode: 0o600 })
  const productionPath = resolve(root, 'infra/docker/.env.production')
  mkdirSync(dirname(productionPath), { recursive: true })
  writeFileSync(productionPath, envFile(common), { mode: 0o600 })
  console.log(JSON.stringify({ source: 'infisical', bound: Object.values(common).filter(Boolean).length, files: ['apps/platform/.env', 'infra/docker/.env.production'] }, null, 2))
}

if (process.env.RUN_SECRET_BIND === '1') {
  main().catch(error => { console.error(error.stack); process.exitCode = 1 })
}
