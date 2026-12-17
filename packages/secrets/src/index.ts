export type SecretRecord = { secretKey: string; secretValue: string }
export type SecretClientConfig = { baseUrl?: string; token: string; projectId: string; environment: 'dev' | 'prod' }

const runtimeEnvironmentMap: Record<string, string> = {
  DATABASE_URL: 'DATABASE_URL',
  ONE_AUTH_JWKS_URL: 'ONE_AUTH_JWKS_URL',
  ONE_AUTH_ISSUER: 'ONE_AUTH_ISSUER',
  ONE_AUTH_AUDIENCE: 'ONE_AUTH_AUDIENCE',
  RAZORPAY_KEY_ID: 'RAZORPAY_KEY_ID',
  RAZORPAY_KEY_SECRET: 'RAZORPAY_KEY_SECRET',
  RAZORPAY_WEBHOOK_SECRET: 'RAZORPAY_WEBHOOK_SECRET',
  STRIPE_SECRET_KEY: 'STRIPE_SECRET_KEY',
  STRIPE_WEBHOOK_SECRET: 'STRIPE_WEBHOOK_SECRET',
  BILLING_PLAN_PRICE_MAP: 'BILLING_PLAN_PRICE_MAP',
  BILLING_CHECKOUT_SUCCESS_URL: 'BILLING_CHECKOUT_SUCCESS_URL',
  BILLING_CHECKOUT_CANCEL_URL: 'BILLING_CHECKOUT_CANCEL_URL',
  BILLING_PORTAL_RETURN_URL: 'BILLING_PORTAL_RETURN_URL',
  PLATFORM_BILLING_URL: 'PLATFORM_BILLING_URL',
  GITHUB_TOKEN: 'GITHUB_TOKEN',
  DIGITALOCEAN_TOKEN: 'DIGITALOCEAN_TOKEN',
  COMPOSIO_API_KEY: 'COMPOSIO_API_KEY',
  CLOUDFLARE_API_TOKEN: 'CLOUDFLARE_API_TOKEN',
  CLOUDFLARE_ACCOUNT_ID: 'CLOUDFLARE_ACCOUNT_ID',
  OPENAI_API_KEY: 'OPENAI_API_KEY',
  ANTHROPIC_API_KEY: 'ANTHROPIC_API_KEY',
  GOOGLE_API_KEY: 'GOOGLE_API_KEY',
  XAI_API_KEY: 'XAI_API_KEY',
  REDIS_URL: 'REDIS_URL',
  R2_ACCESS_KEY_ID: 'R2_ACCESS_KEY_ID',
  R2_SECRET_ACCESS_KEY: 'R2_SECRET_ACCESS_KEY',
  R2_ACCOUNT_ID: 'R2_ACCOUNT_ID',
  R2_BUCKET: 'R2_BUCKET',
  SPINE_FABRIC_DATABASE_URL: 'SPINE_FABRIC_DATABASE_URL',
  SPINE_FABRIC_OBJECT_PROVIDER: 'SPINE_FABRIC_OBJECT_PROVIDER',
  SPINE_FABRIC_OBJECT_REGION: 'SPINE_FABRIC_OBJECT_REGION',
  SPINE_FABRIC_OBJECT_BUCKET: 'SPINE_FABRIC_OBJECT_BUCKET',
  SPINE_FABRIC_OBJECT_ENDPOINT: 'SPINE_FABRIC_OBJECT_ENDPOINT',
  SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE: 'SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE',
  SPINE_FABRIC_OBJECT_ACCESS_KEY_ID: 'SPINE_FABRIC_OBJECT_ACCESS_KEY_ID',
  SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY: 'SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY',
}

const aliases: Record<string, string[]> = {
  ONE_AUTH_JWKS_URL: ['ONE_AUTH_JWKS_URL', 'JWKS_URL', 'CLERK_JWKS_URL'],
  ONE_AUTH_ISSUER: ['ONE_AUTH_ISSUER', 'CLERK_ISSUER', 'OAUTH_ISSUER'],
  ONE_AUTH_AUDIENCE: ['ONE_AUTH_AUDIENCE', 'OAUTH_RESOURCE', 'SPINE_RUNTIME'],
  DIGITALOCEAN_TOKEN: ['DIGITALOCEAN_TOKEN', 'DO_TOKEN', 'DIGITAL_OCEAN_TOKEN'],
  GITHUB_TOKEN: ['GITHUB_TOKEN', 'GH_TOKEN'],
}

export function environmentFromSecrets(secrets: SecretRecord[]) {
  const values = new Map(secrets.map(secret => [secret.secretKey, secret.secretValue]))
  const environment: Record<string, string> = {}
  for (const [target, source] of Object.entries(runtimeEnvironmentMap)) {
    if (values.has(source)) environment[target] = values.get(source)!
  }
  for (const [target, candidates] of Object.entries(aliases)) {
    if (environment[target]) continue
    const source = candidates.find(candidate => values.has(candidate))
    if (source) environment[target] = values.get(source)!
  }
  return environment
}

export async function getSecrets(config: SecretClientConfig): Promise<SecretRecord[]> {
  const baseUrl = config.baseUrl || 'https://app.infisical.com/api'
  const url = new URL(`${baseUrl}/v4/secrets`)
  url.searchParams.set('projectId', config.projectId)
  url.searchParams.set('environment', config.environment)
  url.searchParams.set('recursive', 'true')
  url.searchParams.set('viewSecretValue', 'true')
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${config.token}`, accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`Infisical request failed with status ${response.status}`)
  const payload = await response.json() as { secrets?: SecretRecord[] }
  return payload.secrets ?? []
}

export async function bindRuntimeSecrets(config: SecretClientConfig) {
  const secrets = await getSecrets(config)
  const environment = environmentFromSecrets(secrets)
  return {
    profile: config.environment,
    environment,
    count: Object.keys(environment).length,
    source: 'infisical',
    evidence: 'configured_not_observed',
  }
}

/** A Cloudflare Secrets Store binding, or any object that yields a secret on demand. */
export type SecretStoreBinding = { get(): Promise<string> }

/** Where and as whom to read Infisical. The token may be a plain value or a Secrets Store binding. */
export type InfisicalAccess = {
  token: string | SecretStoreBinding | null | undefined
  projectId: string | null | undefined
  environment: string
  siteUrl?: string
  secretPath?: string
}

export type SecretRefState = 'present' | 'missing' | 'denied' | 'unreadable' | 'not_checked'

export type SecretRefCheck = {
  source: 'infisical'
  connection: 'not_configured' | 'verified' | 'authentication_failed' | 'unavailable'
  environment: string
  refs: { name: string; state: SecretRefState }[]
  checkedAt: string | null
}

export type SecretRefResolution = {
  values: Record<string, string>
  resolved: string[]
  /** Infisical answered that the secret does not exist. */
  missing: string[]
  /** The secret could not be read: no access, an error, or no working token. */
  unreadable: string[]
  refused: string[]
}

/** Raised by a token source whose Infisical login was refused or failed; carries no credential. */
export class InfisicalLoginError extends Error {
  readonly status: number | null
  constructor(status: number | null) {
    super(`infisical_login_failed${status ? `_${status}` : ''}`)
    this.status = status
  }
}

type TokenOutcome = { token: string | null; failure: 'authentication_failed' | 'unavailable' | null }

async function accessToken(access: InfisicalAccess): Promise<TokenOutcome> {
  const token = access.token
  if (!token) return { token: null, failure: null }
  try {
    const value = typeof token === 'string' ? token : await token.get()
    return { token: value?.trim() || null, failure: null }
  } catch (error) {
    const rejected = error instanceof InfisicalLoginError && (error.status === 400 || error.status === 401 || error.status === 403)
    return { token: null, failure: rejected ? 'authentication_failed' : 'unavailable' }
  }
}

async function readCredential(value: string | SecretStoreBinding | null | undefined): Promise<string | null> {
  if (!value) return null
  const text = typeof value === 'string' ? value : await value.get()
  return text?.trim() || null
}

/**
 * A token source for a machine identity using Infisical Universal Auth. It logs in with the client ID and
 * secret, reuses the access token until a minute before it expires, then logs in again, so the token never
 * goes stale in a long-lived Worker. It returns an empty token when the credentials are not configured.
 */
export function universalAuthToken(
  credentials: { clientId: string | SecretStoreBinding | null | undefined; clientSecret: string | SecretStoreBinding | null | undefined; siteUrl?: string },
  fetchImpl: typeof fetch = fetch,
): SecretStoreBinding {
  let cached: { token: string; expiresAt: number } | null = null
  return {
    async get() {
      if (cached && Date.now() < cached.expiresAt - 60_000) return cached.token
      const [clientId, clientSecret] = await Promise.all([readCredential(credentials.clientId), readCredential(credentials.clientSecret)])
      if (!clientId || !clientSecret) return ''
      const site = (credentials.siteUrl || 'https://app.infisical.com').replace(/\/$/, '')
      let response: Response
      try {
        response = await fetchImpl(`${site}/api/v1/auth/universal-auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ clientId, clientSecret }),
          signal: AbortSignal.timeout(10_000),
        })
      } catch {
        throw new InfisicalLoginError(null)
      }
      if (!response.ok) { await response.body?.cancel(); throw new InfisicalLoginError(response.status) }
      const body = await response.json() as { accessToken?: unknown; expiresIn?: unknown }
      if (typeof body.accessToken !== 'string' || !body.accessToken) throw new InfisicalLoginError(response.status)
      const lifetime = typeof body.expiresIn === 'number' && body.expiresIn > 0 ? body.expiresIn : 300
      cached = { token: body.accessToken, expiresAt: Date.now() + lifetime * 1000 }
      return cached.token
    },
  }
}

function secretUrl(access: InfisicalAccess, name: string, viewSecretValue: boolean): URL {
  const site = (access.siteUrl || 'https://app.infisical.com').replace(/\/$/, '')
  const url = new URL(`${site}/api/v4/secrets/${encodeURIComponent(name)}`)
  url.searchParams.set('projectId', access.projectId ?? '')
  url.searchParams.set('environment', access.environment)
  url.searchParams.set('secretPath', access.secretPath || '/')
  url.searchParams.set('viewSecretValue', String(viewSecretValue))
  return url
}

function request(token: string): RequestInit {
  return { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) }
}

/**
 * Checks that each named secret exists, reading it with its value hidden, so no value leaves Infisical.
 * Without a token or project nothing is requested and every name stays not_checked.
 */
export async function checkSecretRefs(access: InfisicalAccess, names: string[], fetchImpl: typeof fetch = fetch): Promise<SecretRefCheck> {
  const { token, failure } = await accessToken(access)
  if (failure) {
    return { source: 'infisical', connection: failure, environment: access.environment, refs: names.map(name => ({ name, state: 'unreadable' as const })), checkedAt: new Date().toISOString() }
  }
  if (!token || !access.projectId) {
    return { source: 'infisical', connection: 'not_configured', environment: access.environment, refs: names.map(name => ({ name, state: 'not_checked' as const })), checkedAt: null }
  }
  const results = await Promise.all(names.map(async name => {
    try {
      const response = await fetchImpl(secretUrl(access, name, false), request(token))
      await response.body?.cancel()
      const state: SecretRefState = response.ok ? 'present' : response.status === 404 ? 'missing' : response.status === 403 ? 'denied' : 'unreadable'
      return { name, state, status: response.status as number | null }
    } catch {
      return { name, state: 'unreadable' as const, status: null }
    }
  }))
  const rejected = results.some(result => result.status === 401)
  const partial = results.some(result => result.state === 'denied' || result.state === 'unreadable')
  return {
    source: 'infisical',
    connection: rejected ? 'authentication_failed' : partial ? 'unavailable' : 'verified',
    environment: access.environment,
    refs: results.map(({ name, state }) => ({ name, state })),
    checkedAt: new Date().toISOString(),
  }
}

/**
 * Reads the values of declared secrets only. Undeclared names are refused before any request,
 * and a secret that cannot be read is reported missing rather than guessed.
 */
export async function resolveSecretRefs(access: InfisicalAccess, names: string[], declared: ReadonlySet<string>, fetchImpl: typeof fetch = fetch): Promise<SecretRefResolution> {
  const result: SecretRefResolution = { values: {}, resolved: [], missing: [], unreadable: [], refused: names.filter(name => !declared.has(name)) }
  const wanted = names.filter(name => declared.has(name))
  if (!wanted.length) return result
  const { token, failure } = await accessToken(access)
  if (failure) {
    result.unreadable = wanted
    return result
  }
  if (!token || !access.projectId) {
    result.missing = wanted
    return result
  }
  const values = await Promise.all(wanted.map(async (name): Promise<{ value: string } | 'missing' | 'unreadable'> => {
    try {
      const response = await fetchImpl(secretUrl(access, name, true), request(token))
      if (!response.ok) { await response.body?.cancel(); return response.status === 404 ? 'missing' : 'unreadable' }
      const body = await response.json() as { secret?: { secretValue?: unknown } }
      return typeof body.secret?.secretValue === 'string' ? { value: body.secret.secretValue } : 'missing'
    } catch {
      return 'unreadable'
    }
  }))
  wanted.forEach((name, index) => {
    const outcome = values[index]
    if (outcome === 'missing') result.missing.push(name)
    else if (outcome === 'unreadable') result.unreadable.push(name)
    else { result.values[name] = outcome.value; result.resolved.push(name) }
  })
  return result
}
