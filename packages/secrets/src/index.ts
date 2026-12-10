export type SecretRecord = { secretKey: string; secretValue: string }
export type SecretClientConfig = { baseUrl?: string; token: string; projectId: string; environment: 'dev' | 'prod' }

const runtimeEnvironmentMap: Record<string, string> = {
  DATABASE_URL: 'DATABASE_URL',
  ONE_AUTH_JWKS_URL: 'ONE_AUTH_JWKS_URL',
  ONE_AUTH_ISSUER: 'ONE_AUTH_ISSUER',
  ONE_AUTH_AUDIENCE: 'ONE_AUTH_AUDIENCE',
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
