import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const defaultProjectId = '6b21acb7-79c9-48bf-82e7-bf1a4dc9c031'
const composePath = 'infra/docker/docker-compose.prod.yml'

// Compose and dotenv read single-quoted values literally. Refuse values that would
// end a record early or start a new one, so a secret can never inject a variable.
export function envFile(values) {
  return Object.keys(values).sort().map(key => {
    const value = values[key]
    if (typeof value !== 'string' || /[\r\n\0']/.test(value) || value.endsWith('\\')) {
      throw new Error(`Unsupported environment file value for ${key}`)
    }
    return `${key}='${value}'\n`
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

/** Variables the production Compose file interpolates, and those it requires (`:?`). */
export function composeVariables(compose) {
  const referenced = new Set([...compose.matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)].map(match => match[1]))
  const required = new Set([...compose.matchAll(/\$\{([A-Z][A-Z0-9_]*):\?/g)].map(match => match[1]))
  return { referenced, required }
}

/**
 * Compose the single environment file for the selected Infisical environment.
 * `dev` writes the local Platform file; `prod` writes the Compose file and only
 * the variables Compose reads, so operator and deployment tokens stay out.
 */
export function composeEnvironment(secrets, target, compose = { referenced: new Set(), required: new Set() }) {
  if (!['dev', 'prod'].includes(target)) throw new Error('Expected dev or prod')
  const values = Object.create(null)
  for (const { secretKey, secretValue } of secrets) {
    if (Object.hasOwn(values, secretKey) && values[secretKey] !== secretValue) {
      throw new Error(`Conflicting secret name in the selected environment: ${secretKey}`)
    }
    values[secretKey] = secretValue
  }
  const databaseUrl = values.DATABASE_URL || ''
  const identity = {
    DATABASE_URL: databaseUrl,
    ONE_AUTH_JWKS_URL: values.ONE_AUTH_JWKS_URL || values.JWKS_URL || values.CLERK_JWKS_URL || '',
    ONE_AUTH_ISSUER: values.ONE_AUTH_ISSUER || values.CLERK_ISSUER || values.OAUTH_ISSUER || '',
    ONE_AUTH_AUDIENCE: values.ONE_AUTH_AUDIENCE || values.OAUTH_RESOURCE || 'spine-runtime',
    VITE_CLERK_PUBLISHABLE_KEY: values.VITE_CLERK_PUBLISHABLE_KEY || values.CLERK_PUBLISHABLE_KEY || '',
    ...mysqlSettings(databaseUrl),
  }
  if (identity.VITE_CLERK_PUBLISHABLE_KEY && !/^pk_(test|live)_/.test(identity.VITE_CLERK_PUBLISHABLE_KEY)) {
    throw new Error('Expected a Clerk publishable key')
  }

  if (target === 'dev') {
    // A developer's own machine: keep the local tooling tokens the Platform can use.
    const settings = {
      NODE_ENV: 'development',
      RUNTIME_PROFILE: 'development',
      APP_ID: values.APP_ID || 'spine-preview',
      APP_SECRET: values.APP_SECRET || values.BETTER_AUTH_SECRET || 'local-preview-secret',
      DEV_DATABASE_URL: databaseUrl,
      ...identity,
      GITHUB_TOKEN: values.GITHUB_TOKEN || values.GH_TOKEN || '',
      COMPOSIO_API_KEY: values.COMPOSIO_API_KEY || '',
      OPENAI_API_KEY: values.OPENAI_API_KEY || '',
      ANTHROPIC_API_KEY: values.ANTHROPIC_API_KEY || '',
      GOOGLE_API_KEY: values.GOOGLE_API_KEY || '',
      XAI_API_KEY: values.XAI_API_KEY || '',
    }
    return { path: 'apps/platform/.env', settings, bound: Object.values(settings).filter(Boolean).length }
  }

  const settings = { NODE_ENV: 'production', RUNTIME_PROFILE: 'external' }
  for (const [key, value] of Object.entries(identity)) if (compose.referenced.has(key) && value) settings[key] = value
  for (const key of compose.referenced) if (!(key in settings) && values[key]) settings[key] = values[key]
  const missing = [...compose.required].filter(key => !settings[key]?.trim())
  if (missing.length) throw new Error(`Missing production settings: ${missing.sort().join(', ')}`)
  return { path: 'infra/docker/.env.production', settings, bound: Object.values(settings).filter(Boolean).length }
}

/** Atomically replace one private (0600) file. */
export function writePrivateFile(outputRoot, relativePath, contents) {
  const path = resolve(outputRoot, relativePath)
  const temp = `${path}.${randomUUID()}`
  mkdirSync(dirname(path), { recursive: true })
  try {
    writeFileSync(temp, contents, { mode: 0o600, flag: 'wx' })
    chmodSync(temp, 0o600)
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
  return relativePath
}

async function main() {
  const token = process.env.INFISICAL_TOKEN
  if (!token) throw new Error('INFISICAL_TOKEN is required for local secret binding')
  const target = process.env.INFISICAL_ENVIRONMENT || 'prod'
  const projectId = process.env.INFISICAL_PROJECT_ID || defaultProjectId
  const { getSecrets } = await import('../packages/secrets/dist/index.js')
  const secrets = await getSecrets({ token, projectId, environment: target })
  const composeFile = resolve(root, composePath)
  const compose = composeVariables(existsSync(composeFile) ? readFileSync(composeFile, 'utf8') : '')
  const composed = composeEnvironment(secrets, target, compose)
  const file = writePrivateFile(root, composed.path, envFile(composed.settings))
  console.log(JSON.stringify({ source: 'infisical', environment: target, bound: composed.bound, files: [file] }, null, 2))
}

if (process.env.RUN_SECRET_BIND === '1') {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
