/**
 * Tenant Resolution Logic
 *
 * One Access order:
 * 1. JWT / session tenant (grant)
 * 2. Header (x-tenant-id) as a consistency check only
 * 3. Subdomain is a projection hint, never a tenant grant
 *
 * Missing membership does not fall through to Customer Zero, demo, or defaultTenantId.
 */

import type { TenantId } from "@spineworkspace/types";
import { assertTenantAuthority } from "@spineworkspace/types";
import type {
  TenantContext,
  TenantResolutionOptions,
  TenantResolutionResult,
  JWTPayload,
} from "./types";
import { TenantResolutionErrorCode } from "./types";
import {
  sanitizeError,
  normalizeTenantId,
  parseJWTPayload,
  createLogger,
} from "./utils";

/**
 * Common subdomain prefixes that should be skipped
 */
const SKIP_SUBDOMAIN_PREFIXES = [
  "www",
  "app",
  "api",
  "admin",
  "admin-api",
  "cdn",
  "static",
  "assets",
];

/**
 * Extract tenant ID from subdomain
 *
 * Examples:
 * - acme.example.com -> acme
 * - acme.app.example.com -> acme (if baseDomain is 'app.example.com')
 * - example.com -> null
 */
export function extractTenantFromSubdomain(hostname: string, baseDomain?: string): string | null {
  if (!hostname) return null;

  // Remove port if present
  const host = hostname.split(":")[0].toLowerCase();

  // If base domain is provided, extract subdomain relative to it
  if (baseDomain) {
    const normalizedBase = baseDomain.toLowerCase();
    const hostParts = host.split(".");
    const baseParts = normalizedBase.split(".");

    // Check if hostname ends with base domain
    if (
      hostParts.length > baseParts.length &&
      hostParts.slice(-baseParts.length).join(".") === normalizedBase
    ) {
      const subdomain = hostParts[0];
      // Skip common prefixes
      if (subdomain && !SKIP_SUBDOMAIN_PREFIXES.includes(subdomain)) {
        return subdomain;
      }
    }
    return null;
  }

  // Default: extract first subdomain
  const parts = host.split(".");
  if (parts.length >= 2) {
    const firstPart = parts[0];
    // Skip common prefixes like 'www', 'app', 'api'
    if (firstPart && !SKIP_SUBDOMAIN_PREFIXES.includes(firstPart)) {
      return firstPart;
    }
  }

  return null;
}

/**
 * Result of extracting tenant information from a JWT.
 */
export interface JWTTenantResult {
  /** Resolved tenant ID string (or null if not found) */
  tenantId: string | null;
  /**
   * Whether the JWT signature was cryptographically verified.
   *
   * WARNING: When `false`, the token payload has only been base64-decoded
   * without any signature check. An attacker can craft arbitrary payloads.
   * Always verify JWTs with a trusted secret/public key in production.
   */
  verified: boolean;
}

/**
 * Extract tenant ID from JWT token.
 *
 * Membership claim only: `tenant_id` / `tenantId`. JWT `sub` is the principal,
 * never the tenant — one tenant has many users.
 *
 * **SECURITY WARNING**: This function only base64-decodes the JWT payload; it
 * does **not** verify the token signature. In production you MUST verify the
 * JWT (e.g. via `jwtSecret` / JWKS) before trusting the returned tenant ID.
 * The `verified` field on the result is always `false` until signature
 * verification is implemented.
 */
export function extractTenantFromJWT(token: string): string | null;
export function extractTenantFromJWT(token: string, opts: { returnMeta: true }): JWTTenantResult;
export function extractTenantFromJWT(
  token: string,
  opts?: { returnMeta?: boolean }
): string | null | JWTTenantResult {
  const decoded = parseJWTPayload(token);

  const buildResult = (tenantId: string | null): string | null | JWTTenantResult => {
    if (opts?.returnMeta) {
      return { tenantId, verified: false };
    }
    return tenantId;
  };

  if (!decoded) {
    return buildResult(null);
  }

  const payload = decoded as JWTPayload;

  const tenantIdStr = payload.tenant_id || payload.tenantId || null;

  return buildResult(tenantIdStr);
}

/** JWT `sub` is the authenticated principal. It is never a tenant id. */
export function extractPrincipalFromJWT(token: string): string | null {
  const decoded = parseJWTPayload(token);
  if (!decoded) return null;
  const sub = (decoded as JWTPayload).sub;
  return typeof sub === "string" && sub.trim().length > 0 ? sub.trim() : null;
}

function toSessionTenantId(raw: string | null | undefined): TenantId | null {
  if (!raw) return null;
  const normalized = normalizeTenantId(raw);
  if (!normalized) return null;
  return normalized as TenantId;
}

/**
 * Resolve tenant from the verified session.
 *
 * Header may confirm the session tenant. Subdomain is a projection hint.
 * `defaultTenantId` is ignored — it must not grant membership.
 */
export async function resolveTenant(
  request: Request,
  options: TenantResolutionOptions = {}
): Promise<TenantResolutionResult> {
  const {
    requireTenant = false,
    tenantHeaderName = "x-tenant-id",
    baseDomain,
    debug = false,
    logger = createLogger(debug),
  } = options;

  const log = logger;

  try {
    const authHeader = request.headers.get("authorization");
    const authenticated = Boolean(authHeader?.startsWith("Bearer "));
    let sessionTenantId: string | null = null;
    let sessionPrincipalId: string | null = null;

    if (authenticated && authHeader) {
      const token = authHeader.slice(7);
      sessionPrincipalId = extractPrincipalFromJWT(token);
      sessionTenantId = extractTenantFromJWT(token);
      if (sessionTenantId) {
        log(`Session tenant present: ${sessionTenantId}`);
      } else {
        log("JWT token present but no tenant ID found");
      }
    }

    const tenantHeader = request.headers.get(tenantHeaderName);
    const authority = assertTenantAuthority({
      authenticated,
      sessionPrincipalId,
      sessionTenantId,
      headerPrincipalId: request.headers.get("x-user-id"),
      headerTenantId: tenantHeader,
      requireTenant,
    });

    if (!authority.ok) {
      if (authority.code === "UNAUTHENTICATED" && !requireTenant && !tenantHeader) {
        log("No authentication and no tenant grant");
        return {
          success: false,
          context: null,
          error: "No tenant identifier found",
          errorCode: TenantResolutionErrorCode.NOT_FOUND,
        };
      }
      if (authority.code === "UNAUTHENTICATED") {
        return {
          success: false,
          context: null,
          error: authority.message,
          errorCode: TenantResolutionErrorCode.JWT_INVALID,
        };
      }
      if (authority.code === "TENANT_MISMATCH") {
        log(`Header tenant does not match session tenant`);
        return {
          success: false,
          context: null,
          error: authority.message,
          errorCode: TenantResolutionErrorCode.HEADER_MISMATCH,
        };
      }
      if (authority.code === "PRINCIPAL_MISMATCH") {
        log(`Header principal does not match session principal`);
        return {
          success: false,
          context: null,
          error: authority.message,
          errorCode: TenantResolutionErrorCode.PRINCIPAL_MISMATCH,
        };
      }
      log(`Tenant resolution failed: ${authority.message}`);
      return {
        success: false,
        context: null,
        error: authority.message,
        errorCode: TenantResolutionErrorCode.NOT_FOUND,
      };
    }

    const hostname = request.headers.get("host") || new URL(request.url).hostname;
    const subdomain = hostname ? extractTenantFromSubdomain(hostname, baseDomain) : null;

    return {
      success: true,
      context: {
        tenantId: toSessionTenantId(authority.tenantId) as TenantId,
        subdomain: subdomain || undefined,
        method: "jwt",
        metadata: {
          headerName: tenantHeaderName,
          headerConfirmed: Boolean(tenantHeader),
          principalId: authority.principalId,
          subdomainHint: subdomain || undefined,
          defaultTenantIgnored: Boolean(options.defaultTenantId),
        },
        resolvedAt: new Date(),
      },
    };
  } catch (error) {
    const errorMessage = sanitizeError(error, debug);
    log(`Tenant resolution error: ${errorMessage}`, error);

    return {
      success: false,
      context: null,
      error: errorMessage,
      errorCode: TenantResolutionErrorCode.NOT_FOUND,
    };
  }
}

/**
 * Get tenant context from request (convenience wrapper)
 *
 * Note: This is async now due to potential subdomain lookup.
 * Use await when calling this function.
 */
export async function getTenantContext(
  request: Request,
  options?: TenantResolutionOptions
): Promise<TenantContext | null> {
  const result = await resolveTenant(request, options);
  return result.context;
}
