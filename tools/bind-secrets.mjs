import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getSecrets } from '../packages/secrets/dist/index.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const defaultProjectId = '6b21acb7-79c9-48bf-82e7-bf1a4dc9c031'

// Runtime configuration passed through when the project defines it. Compose marks several of
// these as required (gateway URL, Clerk publishable key), so a bound environment must carry them.
const passthrough = [
  'SPINE_GATEWAY_URL', 'WORKBENCH_ORIGINS', 'PLATFORM_PROVISIONING_URL', 'PLATFORM_EXECUTION_URL', 'PLATFORM_BILLING_URL',
  'UPSTREAM_GATEWAY_URL', 'VITE_PLATFORM_API_URL', 'CLERK_FRONTEND_HOST',
  'BILLING_PROVIDER', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET',
  'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'BILLING_PLAN_PRICE_MAP', 'BILLING_RAZORPAY_TOTAL_COUNT',
  'BILLING_CHECKOUT_SUCCESS_URL', 'BILLING_CHECKOUT_CANCEL_URL', 'BILLING_PORTAL_RETURN_URL',
  'SPINE_FABRIC_DATABASE_URL', 'SPINE_FABRIC_DATABASE_ENGINE', 'SPINE_FABRIC_OBJECT_PROVIDER',
  'SPINE_FABRIC_OBJECT_BUCKET', 'SPINE_FABRIC_OBJECT_REGION', 'SPINE_FABRIC_OBJECT_ENDPOINT',
  'SPINE_FABRIC_OBJECT_ACCESS_KEY_ID', 'SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY', 'SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE',
]

// Quote every value for Compose and dotenv. Refuse values that cannot be written unambiguously,
// so a secret containing a newline or quote can never inject another variable.
function envFile(values) {
  return Object.keys(values).sort().map(key => {
    const value = values[key]
    if (typeof value !== 'string' || /[\r\n\0']/.test(value) || value.endsWith('\\')) {
      throw new Error('Unsupported environment file value for ' + key)
    }
    return key + "='" + value + "'\n"
  }).join('')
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
  const values = Object.create(null)
  for (const { secretKey, secretValue } of secrets) {
    if (Object.hasOwn(values, secretKey) && values[secretKey] !== secretValue) {
      throw new Error('Conflicting secret name in the selected project: ' + secretKey)
    }
    values[secretKey] = secretValue
  }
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
    VITE_CLERK_PUBLISHABLE_KEY: values.VITE_CLERK_PUBLISHABLE_KEY || values.CLERK_PUBLISHABLE_KEY || '',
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
  for (const key of passthrough) if (values[key]) common[key] = values[key]
  if (common.VITE_CLERK_PUBLISHABLE_KEY && !/^pk_(test|live)_/.test(common.VITE_CLERK_PUBLISHABLE_KEY)) {
    throw new Error('Expected a Clerk publishable key')
  }
  const appSecret = values.APP_SECRET || values.BETTER_AUTH_SECRET || ''
  return {
    platform: { APP_ID: values.APP_ID || 'spine-preview', APP_SECRET: appSecret || 'local-preview-secret', ...common },
    production: { APP_ID: values.APP_ID || '', APP_SECRET: appSecret, ...common },
    bound: Object.values(common).filter(Boolean).length,
  }
}

// Write through a private temporary file and rename it into place, so a reader never sees a
// partial file and the result is never wider than owner-only.
function writePrivateFile(path, contents) {
  const temp = path + '.' + randomUUID()
  mkdirSync(dirname(path), { recursive: true })
  try {
    writeFileSync(temp, contents, { mode: 0o600, flag: 'wx' })
    chmodSync(temp, 0o600)
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function writeEnvironmentFiles(composed, outputRoot) {
  writePrivateFile(resolve(outputRoot, 'apps/platform/.env'), envFile(composed.platform))
  writePrivateFile(resolve(outputRoot, 'infra/docker/.env.production'), envFile(composed.production))
  return ['apps/platform/.env', 'infra/docker/.env.production']
}

async function main() {
  const token = process.env.INFISICAL_TOKEN
  if (!token) throw new Error('INFISICAL_TOKEN is required for local secret binding')
  const target = process.env.INFISICAL_ENVIRONMENT || 'prod'
  if (!['dev', 'prod'].includes(target)) throw new Error('Expected dev or prod')
  const projectId = process.env.INFISICAL_PROJECT_ID || defaultProjectId
  const secrets = await getSecrets({ token, projectId, environment: target })
  const composed = composeEnvironment(secrets, target)
  const files = writeEnvironmentFiles(composed, root)
  console.log(JSON.stringify({ source: 'infisical', bound: composed.bound, files }, null, 2))
}

if (process.env.RUN_SECRET_BIND === '1') {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
