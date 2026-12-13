import {
  membershipTenantIdsFromClaims,
  resolveActiveTenantFromMembership,
} from "@spineworkspace/types";
import { verifyJWT } from "./lib/jwt";

/**
 * Descope auth adapter — Gateway backend validation only.
 *
 * Deny-by-default: authentication does NOT manufacture tenant membership,
 * workspace authority, or role. A valid token without a trusted tenant
 * binding returns empty tenantId — never a fabricated tenant from email.
 *
 * A tenant is granted only when the Descope `tenants` claim includes it.
 *
 * @deprecated Scoped to host-credential exchange only (ADR-2026-11-03-01):
 * per-host machine credentials (`iw-host-<host>` access keys exchanged for a
 * session JWT) and legacy JWKS issuers in `JWKS_URL`. Not a login path —
 * Neon Auth is the product login authority. Delete once every production
 * host principal is re-issued as a gateway-native service token (`st_`).
 * Not independently re-verified here that every current caller of
 * `mapDescopePrincipal`/`resolveDescopePrincipal` already satisfies that
 * scope — see register G-28.
 */

export type Surface = "spineworkspace-web" | "spineworkspace-api" | "iw-mcp";

export interface VerifiedPrincipal {
  userId: string;
  email?: string;
  name?: string;
  roles: readonly string[];
  tenantId: string;
  membershipTenantIds: readonly string[];
  needsTenantSelection: boolean;
  organizationId?: string;
  surface: Surface;
  /** Immutable adapter identity minted into the access key (customClaims).
   *  Present only for host-class principals; never request-derived. */
  hostAdapter?: string;
  isAgent?: boolean;
  agentId?: string;
  delegationRef?: string;
  issuedAt?: number;
  expiresAt?: number;
}

export interface DescopePrincipal {
  userId: string;
  email?: string;
  name?: string;
  roles?: string[];
  tenants?: unknown;
  /** Selected tenant (Descope `dct` / tenant_id). Must be in `tenants`. */
  selectedTenantId?: string;
  /** Access-key custom claim binding the credential to one host adapter. */
  hostAdapter?: string;
}

export interface MapDescopePrincipalOptions {
  surface: Surface;
  now?: number;
}

export interface ValidateDescopeOptions {
  surface: Surface;
}

export function mapDescopePrincipal(
  input: DescopePrincipal,
  options: MapDescopePrincipalOptions = { surface: "spineworkspace-web" }
): VerifiedPrincipal {
  const now = Math.floor((options.now ?? Date.now()) / 1000);
  const email = input.email?.toLowerCase();
  let roles = input.roles?.filter(Boolean) ?? [];
  const membershipTenantIds = membershipTenantIdsFromClaims({ tenants: input.tenants });
  const active = resolveActiveTenantFromMembership({
    membershipTenantIds,
    selectedTenantId: input.selectedTenantId,
  });
  const tenantId = active.tenantId ?? "";
  const organizationId = undefined;

  // Host identity class (canon 26): a principal with no email carrying a
  // tenant binding is a Descope access key — a runtime, not a human.
  if (!email && tenantId && !roles.length) roles = ["host"];

  return {
    userId: input.userId || `user-${email?.split("@")[0] ?? "unknown"}`,
    email,
    name: input.name,
    roles,
    tenantId,
    membershipTenantIds,
    needsTenantSelection: active.needsTenantSelection,
    organizationId,
    hostAdapter: input.hostAdapter,
    surface: options.surface,
    issuedAt: now,
    expiresAt: now + 86400,
  };
}

export function classifyTenantFromDescope(_email?: string, _customerZeroDomain?: string): {
  tenantId: string;
  organizationId?: string;
  roles: string[];
} {
  // Email domain is not a tenant. Membership is the Descope tenants claim.
  return { tenantId: "", roles: [] };
}

export interface DescopeSessionEnv {
  DESCOPE_PROJECT_ID?: string;
  DESCOPE_MANAGEMENT_KEY?: string | { get(): Promise<string> };
  CUSTOMER_ZERO_DOMAIN?: string;
}

/**
 * Resolve a Descope-validated principal from a bearer session token.
 * Returns null if Descope is not configured or validation fails.
 *
 * Shared by the gateway auth boundary and `/api/v1/auth/me` so Descope
 * sessions are accepted wherever the deployment has Descope configured.
 */
export async function resolveDescopePrincipal(
  bearerToken: string,
  env: DescopeSessionEnv
): Promise<VerifiedPrincipal | null> {
  const projectId = env.DESCOPE_PROJECT_ID;
  if (!projectId) return null;
  const managementKey =
    typeof env.DESCOPE_MANAGEMENT_KEY === "object" && env.DESCOPE_MANAGEMENT_KEY?.get
      ? await env.DESCOPE_MANAGEMENT_KEY.get()
      : typeof env.DESCOPE_MANAGEMENT_KEY === "string"
        ? env.DESCOPE_MANAGEMENT_KEY
        : undefined;

  // 1. Try Descope node-sdk validation (local/Node environment)
  try {
    const { default: createDescopeClient } = await import("@descope/node-sdk");
    const client = createDescopeClient(managementKey ? { projectId, managementKey } : { projectId });

    try {
      const result = await client.validateSession(bearerToken);
      if (result && result.token) {
        const token = result.token;

        const rawTenants = (token as unknown as Record<string, unknown>).tenants;
        const tenants = Array.isArray(rawTenants)
          ? rawTenants
          : rawTenants && typeof rawTenants === "object"
            ? Object.keys(rawTenants)
            : [];

        const tokenRecord = token as unknown as Record<string, unknown>;
        const principal: DescopePrincipal = {
          userId: token.sub || "",
          email: (token as any).email || "",
          name: (token as any).name || (token as any).nickname || "",
          roles: Array.isArray((token as any).roles) ? (token as any).roles : [],
          tenants,
          selectedTenantId:
            (typeof tokenRecord.dct === "string" && tokenRecord.dct) ||
            (typeof tokenRecord.tenant_id === "string" && tokenRecord.tenant_id) ||
            undefined,
          hostAdapter: (token as any).host_adapter || undefined,
        };
        return mapDescopePrincipal(principal, {
          surface: "spineworkspace-web",
        });
      }
    } catch {
      // Not a user session or token validation failed via SDK; check access key or JWKS
    }

    // Host Identity Federation (canon 26): an opaque non-JWT token may be a
    // Descope access key (iw-host-<host>).
    if (!bearerToken.includes(".") && managementKey) {
      const exchanged = await (client as any).exchangeAccessKey?.(bearerToken);
      const claims = exchanged?.token;
      if (claims) {
        const principal: DescopePrincipal = {
          userId: claims.sub || "",
          name: claims.name || "host",
          roles: ["host"],
          tenants: Array.isArray(claims.tenants)
            ? claims.tenants
            : claims.tenants && typeof claims.tenants === "object"
              ? Object.keys(claims.tenants)
              : claims.dct
                ? [{ id: claims.dct }]
                : [],
          selectedTenantId: typeof claims.dct === "string" ? claims.dct : undefined,
          hostAdapter: claims.host_adapter || undefined,
        };
        return mapDescopePrincipal(principal, {
          surface: "spineworkspace-web",
        });
      }
    }
  } catch {
    // node-sdk unavailable or threw, fall through to JWKS
  }

  // 2. Direct edge-native JWKS verification for Descope session JWTs
  if (bearerToken.includes(".")) {
    try {
      const result = await verifyJWT(
        bearerToken,
        "https://auth.spineworkspace.com",
        "https://app.spineworkspace.com",
        undefined,
        undefined,
        { descopeProjectId: projectId }
      );
      if (result.valid && result.payload) {
        const payload = result.payload;
        const rawTenants = payload.tenants;
        const tenants = Array.isArray(rawTenants)
          ? rawTenants
          : rawTenants && typeof rawTenants === "object"
            ? Object.keys(rawTenants)
            : [];
        const principal: DescopePrincipal = {
          userId: (payload.sub as string) || "",
          email: (payload.email as string) || "",
          name: (payload.name as string) || (payload.nickname as string) || "",
          roles: Array.isArray(payload.roles)
            ? (payload.roles as string[])
            : typeof payload.role === "string"
              ? [payload.role]
              : [],
          tenants,
          selectedTenantId:
            (typeof payload.dct === "string" && payload.dct) ||
            (typeof payload.tenant_id === "string" && payload.tenant_id) ||
            undefined,
          hostAdapter: typeof payload.host_adapter === "string" ? payload.host_adapter : undefined,
        };
        return mapDescopePrincipal(principal, {
          surface: "spineworkspace-web",
        });
      }
    } catch (err) {
      console.error("[Gateway] Descope JWKS verification failed:", err);
    }
  }

  return null;
}
