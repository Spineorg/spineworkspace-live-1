import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getSecrets } from '../packages/secrets/dist/index.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const environment = process.env.INFISICAL_ENVIRONMENT || 'prod'
const projectId = process.env.INFISICAL_PROJECT_ID || '6b21acb7-79c9-48bf-82e7-bf1a4dc9c031'
const token = process.env.INFISICAL_TOKEN

// Quote literal dollars and hashes for Compose. Refuse ambiguous dotenv records.
function envFile(values) {
  return Object.keys(values).sort().map(key => {
    const value = values[key]
    if (typeof value !== 'string' || /[\r\n\0']/.test(value) || value.endsWith('\\')) {
      throw new Error('Unsupported environment file value for ' + key)
    }
    return key + "='" + value + "'\n"
  }).join('')
}

function writePrivateFile(relativePath, contents) {
  const path = resolve(root, relativePath)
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

async function main() {
  if (!token) throw new Error('INFISICAL_TOKEN is required for local secret binding')
  if (!['dev', 'prod'].includes(environment)) throw new Error('Expected dev or prod')
  const secrets = await getSecrets({ token, projectId, environment })
  const values = Object.create(null)
  for (const { secretKey, secretValue } of secrets) {
    if (Object.hasOwn(values, secretKey) && values[secretKey] !== secretValue) {
      throw new Error('Conflicting secret name in the selected project: ' + secretKey)
    }
    values[secretKey] = secretValue
  }

  const production = environment === 'prod'
  const settings = {
    NODE_ENV: production ? 'production' : 'development',
    RUNTIME_PROFILE: environment === 'dev' ? 'development' : 'external',
    APP_ID: values.APP_ID || (production ? '' : 'spine-preview'),
    APP_SECRET: values.APP_SECRET || values.BETTER_AUTH_SECRET || '',
    DATABASE_URL: values.DATABASE_URL || '',
    ONE_AUTH_JWKS_URL: values.ONE_AUTH_JWKS_URL || values.JWKS_URL || values.CLERK_JWKS_URL || '',
    ONE_AUTH_ISSUER: values.ONE_AUTH_ISSUER || values.CLERK_ISSUER || values.OAUTH_ISSUER || '',
    ONE_AUTH_AUDIENCE: values.ONE_AUTH_AUDIENCE || values.OAUTH_RESOURCE || 'spine-runtime',
    VITE_CLERK_PUBLISHABLE_KEY: values.VITE_CLERK_PUBLISHABLE_KEY || values.CLERK_PUBLISHABLE_KEY || '',
  }

  // Keep operator and deployment tokens out of the app and the Compose environment file.
  const allowed = [
    'SPINE_GATEWAY_URL', 'WORKBENCH_ORIGINS', 'PLATFORM_PROVISIONING_URL',
    'BILLING_PROVIDER', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET',
    'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'BILLING_PLAN_PRICE_MAP', 'BILLING_RAZORPAY_TOTAL_COUNT',
    'BILLING_CHECKOUT_SUCCESS_URL', 'BILLING_CHECKOUT_CANCEL_URL', 'BILLING_PORTAL_RETURN_URL'
  ]
  if (production) allowed.push(
    'MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_ROOT_PASSWORD',
    'CLERK_FRONTEND_HOST', 'VITE_PLATFORM_API_URL', 'UPSTREAM_GATEWAY_URL', 'PLATFORM_EXECUTION_URL', 'PLATFORM_BILLING_URL',
    'SPINE_FABRIC_DATABASE_URL', 'SPINE_FABRIC_DATABASE_ENGINE', 'SPINE_FABRIC_OBJECT_PROVIDER',
    'SPINE_FABRIC_OBJECT_BUCKET', 'SPINE_FABRIC_OBJECT_REGION', 'SPINE_FABRIC_OBJECT_ENDPOINT',
    'SPINE_FABRIC_OBJECT_ACCESS_KEY_ID', 'SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY',
    'SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE'
  )
  for (const key of allowed) if (values[key]) settings[key] = values[key]
  if (production) {
    const required = [
      'APP_ID', 'APP_SECRET', 'DATABASE_URL', 'MYSQL_PASSWORD', 'MYSQL_ROOT_PASSWORD',
      'VITE_CLERK_PUBLISHABLE_KEY', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'SPINE_GATEWAY_URL',
      'PLATFORM_EXECUTION_URL', 'PLATFORM_BILLING_URL'
    ]
    const missing = required.filter(key => !settings[key]?.trim())
    if (missing.length) throw new Error('Missing production settings: ' + missing.join(', '))
  }
  if (settings.VITE_CLERK_PUBLISHABLE_KEY && !/^pk_(test|live)_/.test(settings.VITE_CLERK_PUBLISHABLE_KEY)) {
    throw new Error('Expected a Clerk publishable key')
  }
  const path = production ? 'infra/docker/.env.production' : 'apps/platform/.env'
  writePrivateFile(path, envFile(settings))
  console.log(JSON.stringify({ source: 'infisical', environment, files: [path] }))
}

if (process.env.RUN_SECRET_BIND === '1') {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
