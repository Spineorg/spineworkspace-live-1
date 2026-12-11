import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose'

export type FabricPrincipal = {
  tenantId: string
  workspaceId: string
  subjectId: string
  subjectType: 'user' | 'organization'
  scopes: string[]
}

export type FabricAuthSuccess = { ok: true; principal: FabricPrincipal; bearer: string | null }
export type FabricAuthFailure = {
  ok: false
  status: 401 | 403 | 503
  error:
    | 'one_auth_required'
    | 'one_auth_token_invalid'
    | 'one_auth_not_configured'
    | 'runtime_scope_required'
    | 'profile_membership_unverified'
    | 'insufficient_scope'
  message: string
  requiredScope?: string
}
export type FabricAuthResult = FabricAuthSuccess | FabricAuthFailure

const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

export function oauthRequired() {
  return process.env.NODE_ENV === 'production' || process.env.REPLIT_DEPLOYMENT === '1' || process.env.FABRIC_REQUIRE_OAUTH !== '0'
}

export function oneAuthConfigured() {
  return Boolean(process.env.ONE_AUTH_JWKS_URL && process.env.ONE_AUTH_ISSUER && process.env.ONE_AUTH_AUDIENCE)
}

function developmentPrincipal(): FabricAuthSuccess {
  return {
    ok: true,
    bearer: null,
    principal: {
      tenantId: 'tenant_development',
      workspaceId: 'workspace_development',
      subjectId: 'development-user',
      subjectType: 'user',
      scopes: ['fabric.read'],
    },
  }
}

function scopesFrom(payload: JWTPayload) {
  if (typeof payload.scope === 'string') return payload.scope.split(/\s+/).filter(Boolean)
  if (Array.isArray(payload.scp)) return payload.scp.filter((scope): scope is string => typeof scope === 'string')
  if (typeof payload.scp === 'string') return payload.scp.split(/\s+/).filter(Boolean)
  return []
}

export const authenticateFabric: (request: Request) => Promise<FabricAuthResult> = async request => {
  if (!oauthRequired()) return developmentPrincipal()
  if (!oneAuthConfigured()) {
    return {
      ok: false,
      status: 503,
      error: 'one_auth_not_configured',
      message: 'One Auth JWKS, issuer, and audience must be configured.',
    }
  }

  const authorization = request.headers.get('authorization') ?? ''
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorization)
  if (!match) {
    return {
      ok: false,
      status: 401,
      error: 'one_auth_required',
      message: 'A One Auth bearer token is required.',
    }
  }

  let jwksUrl: URL
  try {
    jwksUrl = new URL(process.env.ONE_AUTH_JWKS_URL!)
  } catch {
    return { ok: false, status: 503, error: 'one_auth_not_configured', message: 'One Auth JWKS configuration is invalid.' }
  }
  if (jwksUrl.username || jwksUrl.password || ((process.env.NODE_ENV === 'production' || process.env.REPLIT_DEPLOYMENT === '1') && jwksUrl.protocol !== 'https:')) {
    return { ok: false, status: 503, error: 'one_auth_not_configured', message: 'One Auth JWKS configuration is invalid.' }
  }

  try {
    const jwksKey = jwksUrl.toString()
    let keySet = jwks.get(jwksKey)
    if (!keySet) {
      keySet = createRemoteJWKSet(jwksUrl)
      jwks.set(jwksKey, keySet)
    }

    const { payload } = await jwtVerify(match[1], keySet, {
      issuer: process.env.ONE_AUTH_ISSUER,
      audience: process.env.ONE_AUTH_AUDIENCE,
      clockTolerance: 5,
    })

    if (payload.profile_verified !== true) {
      return {
        ok: false,
        status: 403,
        error: 'profile_membership_unverified',
        message: 'Verified tenant and workspace membership is required.',
      }
    }

    const tenantId = String(payload.tenant_id ?? '')
    const workspaceId = String(payload.workspace_id ?? '')
    const subjectId = String(payload.binding_subject_id ?? payload.sub ?? '')
    const subjectType = String(payload.binding_subject_type ?? 'user')

    if (!payload.sub || !tenantId || !workspaceId || !subjectId || !['user', 'organization'].includes(subjectType)) {
      return {
        ok: false,
        status: 403,
        error: 'runtime_scope_required',
        message: 'The token is missing required tenant, workspace, or subject claims.',
      }
    }

    const scopes = scopesFrom(payload)

    return {
      ok: true,
      bearer: match[1],
      principal: {
        tenantId,
        workspaceId,
        subjectId,
        subjectType: subjectType as FabricPrincipal['subjectType'],
        scopes,
      },
    }
  } catch (error) {
    const code = (error as { code?: string })?.code
    if (code === 'ERR_JWKS_REQUEST_FAILED') {
      return {
        ok: false,
        status: 503,
        error: 'one_auth_not_configured',
        message: 'The One Auth key service could not be reached.',
      }
    }
    return {
      ok: false,
      status: 401,
      error: 'one_auth_token_invalid',
      message: 'The One Auth bearer token is invalid or expired.',
    }
  }
}

export function missingScopes(principal: FabricPrincipal, required: string[]) {
  return required.filter(scope => !principal.scopes.includes(scope))
}

export function requireFabricRead(principal: FabricPrincipal): FabricAuthFailure | null {
  if (!principal.scopes.includes('fabric.read')) {
    return {
      ok: false,
      status: 403,
      error: 'insufficient_scope',
      message: 'The authenticated principal lacks fabric.read.',
      requiredScope: 'fabric.read',
    }
  }
  return null
}

export function scopeFailure(requiredScope: string): FabricAuthFailure {
  return {
    ok: false,
    status: 403,
    error: 'insufficient_scope',
    message: `The authenticated principal lacks ${requiredScope}.`,
    requiredScope,
  }
}
