import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'

export type RuntimeProfile = 'development' | 'customer_zero' | 'external'
export type McpScope = 'mcp.read' | 'mcp.propose' | 'mcp.approve'

export type McpPrincipal = {
  profile: RuntimeProfile
  tenantId: string
  workspaceId: string
  subjectType: 'user' | 'organization'
  subjectId: string
  preview: boolean
  scopes: string[]
}

export type AuthSuccess = { ok: true; principal: McpPrincipal; bearer: string | null }
export type AuthFailure = {
  ok: false
  status: 401 | 403 | 503
  error: 'one_auth_required' | 'one_auth_token_invalid' | 'one_auth_not_configured' | 'runtime_scope_required' | 'profile_membership_unverified' | 'runtime_profile_invalid' | 'insufficient_scope'
  message: string
  requiredScope?: string
}
export type AuthResult = AuthSuccess | AuthFailure
export type McpAuthenticator = (request: Request) => Promise<AuthResult>

const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
const isProfile = (value: string): value is RuntimeProfile => ['development', 'customer_zero', 'external'].includes(value)

export function oauthRequired() {
  return process.env.NODE_ENV === 'production' || process.env.MCP_REQUIRE_OAUTH !== '0'
}

export function oneAuthConfigured() {
  return Boolean(process.env.ONE_AUTH_JWKS_URL && process.env.ONE_AUTH_ISSUER && process.env.ONE_AUTH_AUDIENCE)
}

function developmentPrincipal(): AuthSuccess {
  return {
    ok: true,
    bearer: null,
    principal: {
      profile: 'development',
      tenantId: 'tenant_development',
      workspaceId: 'workspace_development',
      subjectType: 'user',
      subjectId: 'development-user',
      preview: true,
      scopes: ['mcp.read', 'mcp.propose', 'mcp.approve'],
    },
  }
}

function scopesFrom(payload: JWTPayload) {
  if (typeof payload.scope === 'string') return payload.scope.split(/\s+/).filter(Boolean)
  if (Array.isArray(payload.scp)) return payload.scp.filter((scope): scope is string => typeof scope === 'string')
  if (typeof payload.scp === 'string') return payload.scp.split(/\s+/).filter(Boolean)
  return []
}

export const authenticateOneAuth: McpAuthenticator = async request => {
  if (!oauthRequired()) return developmentPrincipal()
  if (!oneAuthConfigured()) {
    return { ok: false, status: 503, error: 'one_auth_not_configured', message: 'One Auth JWKS, issuer, and audience must be configured.' }
  }
  const authorization = request.headers.get('authorization') ?? ''
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorization)
  if (!match) return { ok: false, status: 401, error: 'one_auth_required', message: 'A One Auth bearer token is required.' }

  try {
    const jwksUrl = process.env.ONE_AUTH_JWKS_URL!
    let keySet = jwks.get(jwksUrl)
    if (!keySet) {
      keySet = createRemoteJWKSet(new URL(jwksUrl))
      jwks.set(jwksUrl, keySet)
    }
    const { payload } = await jwtVerify(match[1], keySet, {
      issuer: process.env.ONE_AUTH_ISSUER,
      audience: process.env.ONE_AUTH_AUDIENCE,
      clockTolerance: 5,
    })
    const profileClaim = String(payload.runtime_profile ?? '')
    if (!isProfile(profileClaim)) {
      return { ok: false, status: 403, error: 'runtime_profile_invalid', message: 'The token does not contain a supported runtime profile.' }
    }
    if (payload.profile_verified !== true) {
      return { ok: false, status: 403, error: 'profile_membership_unverified', message: 'Verified tenant and workspace membership is required.' }
    }
    const preview = payload.preview === true
    if (preview && profileClaim !== 'development') {
      return { ok: false, status: 403, error: 'runtime_scope_required', message: 'Preview principals are restricted to the Development profile.' }
    }
    const tenantId = String(payload.tenant_id ?? '')
    const workspaceId = String(payload.workspace_id ?? '')
    const subjectId = String(payload.binding_subject_id ?? payload.sub ?? '')
    const subjectType = String(payload.binding_subject_type ?? 'user')
    if (!payload.sub || !tenantId || !workspaceId || !subjectId || !['user', 'organization'].includes(subjectType)) {
      return { ok: false, status: 403, error: 'runtime_scope_required', message: 'The token is missing required tenant, workspace, or subject scope.' }
    }
    return {
      ok: true,
      bearer: match[1],
      principal: {
        profile: profileClaim,
        tenantId,
        workspaceId,
        subjectType: subjectType as McpPrincipal['subjectType'],
        subjectId,
        preview,
        scopes: scopesFrom(payload),
      },
    }
  } catch (error) {
    const code = (error as { code?: string })?.code
    if (code === 'ERR_JWKS_REQUEST_FAILED') {
      return { ok: false, status: 503, error: 'one_auth_not_configured', message: 'The One Auth key service could not be reached.' }
    }
    return { ok: false, status: 401, error: 'one_auth_token_invalid', message: 'The One Auth bearer token is invalid or expired.' }
  }
}

export function missingScopes(principal: McpPrincipal, required: McpScope[]) {
  return required.filter(scope => !principal.scopes.includes(scope))
}

export function scopeFailure(requiredScope: McpScope): AuthFailure {
  return {
    ok: false,
    status: 403,
    error: 'insufficient_scope',
    message: `The authenticated principal lacks ${requiredScope}.`,
    requiredScope,
  }
}
