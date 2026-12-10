export type RuntimeProfile = 'development' | 'customer_zero' | 'external'
export type DeploymentEnvironment = 'dev' | 'prod'
export type ReleaseChannel = 'experimental' | 'preview' | 'stable'
export type RuntimeProfileConfig = {
  profile: RuntimeProfile
  environment: DeploymentEnvironment
  releaseChannels: ReleaseChannel[]
  credentialScope: 'engineering' | 'internal-business' | 'customer'
  requiredEvidenceLevel: number
  requiredPredicates: string[]
  databaseNamespace: string
  allowPreviewPrincipal: boolean
  discovery: 'superset' | 'customer-facing'
  authority: 'deny-by-default'
}

export const runtimeProfiles: Record<RuntimeProfile, RuntimeProfileConfig> = {
  development: {
    profile: 'development', environment: 'dev', releaseChannels: ['experimental', 'preview', 'stable'], credentialScope: 'engineering',
    requiredEvidenceLevel: 3, requiredPredicates: [], databaseNamespace: 'spine_development', allowPreviewPrincipal: true,
    discovery: 'superset', authority: 'deny-by-default',
  },
  customer_zero: {
    profile: 'customer_zero', environment: 'prod', releaseChannels: ['preview', 'stable'], credentialScope: 'internal-business',
    requiredEvidenceLevel: 4, requiredPredicates: ['tenant-isolation'], databaseNamespace: 'spine_customer_zero', allowPreviewPrincipal: false,
    discovery: 'customer-facing', authority: 'deny-by-default',
  },
  external: {
    profile: 'external', environment: 'prod', releaseChannels: ['stable'], credentialScope: 'customer',
    requiredEvidenceLevel: 5, requiredPredicates: ['tenant-isolation', 'readback-verified'], databaseNamespace: 'spine_external', allowPreviewPrincipal: false,
    discovery: 'customer-facing', authority: 'deny-by-default',
  },
}

export function resolveRuntimeProfile(profile: RuntimeProfile): RuntimeProfileConfig {
  const config = runtimeProfiles[profile]
  if (!config) throw new Error(`Unknown runtime profile: ${profile}`)
  return config
}

export function validateRuntimePrincipal(profile: RuntimeProfile, principal: {
  authenticated: boolean
  profileVerified: boolean
  tenantId?: string
  workspaceId?: string
  subjectType?: 'user' | 'organization'
  subjectId?: string
}) {
  const config = resolveRuntimeProfile(profile)
  if (!principal.authenticated) return { allowed: false, reason: 'one_auth_required' }
  if (!principal.profileVerified) return { allowed: false, reason: 'profile_membership_unverified' }
  if (!principal.tenantId || !principal.workspaceId || !principal.subjectId) return { allowed: false, reason: 'runtime_scope_required' }
  if (!['user', 'organization'].includes(principal.subjectType || '')) return { allowed: false, reason: 'unsupported_binding_subject' }
  if (!config.allowPreviewPrincipal && principal.subjectId === 'preview-tenant') return { allowed: false, reason: 'preview_principal_forbidden' }
  return { allowed: true, reason: null, profile: config.profile, environment: config.environment, authority: config.authority }
}

export function runtimeManifest(profile: RuntimeProfile) {
  const config = resolveRuntimeProfile(profile)
  return {
    version: 'spine-runtime-profile.v1',
    ...config,
    evidence: { state: 'not_observed', source: null, at: null },
    services: {
      database: { state: 'declared', url: `env.${config.environment.toUpperCase()}_DATABASE_URL` },
      oneAuth: { state: 'declared', jwks: 'env.ONE_AUTH_JWKS_URL', issuer: 'env.ONE_AUTH_ISSUER', audience: 'env.ONE_AUTH_AUDIENCE' },
      provisioning: { state: 'declared', url: 'env.PLATFORM_PROVISIONING_URL', readback: 'required' },
      models: { state: 'not_configured', routes: `env.MODEL_${profile.toUpperCase()}_ROUTES` },
      agents: { state: 'declared', autonomy: 'read-propose-governed-act' },
    },
  }
}
