import { SQL_ACTIVE_MEMBERSHIP_TENANT } from "./active-tenant";
/**
 * Verified request authority for early Gateway routes.
 *
 * Implements the shared trusted authorization boundary so that every route —
 * including those dispatched before the main auth block — derives tenant, user
 * and role from a VERIFIED credential and VERIFIED active membership, never
 * from caller-supplied trust headers.
 *
 * Boundary (see trust-headers.ts):
 *   verify credential → resolve principal → resolve active membership (D1,
 *   status='active') → validate requested tenant → return verified context.
 *
 * Fail-closed rules enforced here:
 *   - missing / invalid bearer or access token        → 401
 *   - membership lookup unavailable (DB error / none) → 503 (never a default tenant)
 *   - no active membership                            → 403 (never fabricate a tenant)
 *   - requested x-tenant-id not in active membership  → 403 (cross-tenant denied)
 *   - multi-tenant principal without a selection      → 403 (selection required)
 *
 * `x-user-id`, `x-user-role`, `x-user-email`, `x-workspace-id` and the
 * x-actor-* family are NEVER read here as authority. They are stripped and
 * re-stamped by the Gateway after verification.
 */

import { SQL_PRINCIPAL_MATCH } from "@spineworkspace/types";

import { resolveIdentityPrincipal, type IdentitySessionEnv } from "./identity-principal";
import { profileFromMembershipRows } from "./tenant-membership-profile";

export type AuthorityDenial = {
  ok: false;
  status: 401 | 403 | 503;
  code: string;
  message: string;
};

export type AuthorityOk = {
  ok: true;
  /** Verified principal id (JWT `sub`). Never a caller-supplied header. */
  userId: string;
  /** Verified active tenant, or null when selection is required. */
  tenantId: string | null;
  /** Verified membership role. */
  role: string;
  /** Email when the verified token carries one. */
  email?: string;
  /** True when the principal holds multiple memberships and none is selected. */
  needsTenantSelection: boolean;
};

export type AuthorityResult = AuthorityOk | AuthorityDenial;

/** Extract a bearer token from the Authorization header (or CF Access assertion). */
export function bearerTokenFromRequest(request: Request): string | null {
  const auth =
    request.headers.get("Authorization") || request.headers.get("authorization") || "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  const bearer = match ? match[1].trim() : null;
  if (bearer) return bearer;
  const cf = request.headers.get("Cf-Access-Jwt-Assertion");
  return cf && cf.trim().length > 0 ? cf.trim() : null;
}

type MembershipDb = {
  prepare(sql: string): {
    bind(...args: unknown[]): { all<T>(): Promise<{ results?: T[] }> };
  };
};

export type ResolveAuthorityEnv = IdentitySessionEnv & {
  DB?: MembershipDb | null;
};

/**
 * Resolve verified authority for a request.
 *
 * Returns an AuthorityDenial for every unauthorized / unresolvable case so the
 * caller can translate it directly into an HTTP response. Tenant identity is
 * derived only from the verified credential plus active D1 membership — never
 * from `x-tenant-id` / `x-user-id` / `x-user-role`.
 */
export async function resolveRequestAuthority(
  request: Request,
  env: ResolveAuthorityEnv
): Promise<AuthorityResult> {
  // 1. Verify credential (presence is not authentication).
  const token = bearerTokenFromRequest(request);
  if (!token) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", message: "Unauthorized" };
  }

  // 2. Resolve principal from the verified Neon Auth session.
  const principal = await resolveIdentityPrincipal(token, env);
  if (!principal || !principal.userId) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", message: "Unauthorized" };
  }

  // 3. Resolve active membership. The membership store is authoritative for
  //    tenant ownership and revocation. If it is unavailable we fail closed
  //    rather than trusting the token's own tenant claim.
  const db = env.DB ?? null;
  if (!db) {
    return {
      ok: false,
      status: 503,
      code: "MEMBERSHIP_STORE_UNAVAILABLE",
      message: "Membership store unavailable",
    };
  }

  let rows: { tenant_id: string | null; role?: string | null; id?: string }[];
  try {
    const memberships = await db
      .prepare(
        `SELECT COALESCE(principal_id, id) AS id, tenant_id, role FROM tenant_users
          WHERE ${SQL_PRINCIPAL_MATCH} AND status = 'active' AND ${SQL_ACTIVE_MEMBERSHIP_TENANT}`
      )
      .bind(principal.userId, principal.userId)
      .all<{ tenant_id: string | null; role?: string | null; id?: string }>();
    rows = memberships.results ?? [];
  } catch {
    return {
      ok: false,
      status: 503,
      code: "MEMBERSHIP_LOOKUP_UNAVAILABLE",
      message: "Membership lookup failed",
    };
  }

  // 4. No active membership → no tenant. Never fabricate one.
  if (rows.length === 0) {
    return {
      ok: false,
      status: 403,
      code: "TENANT_REQUIRED",
      message: "No active tenant membership",
    };
  }

  // 5. Resolve active tenant from the full membership set (multi-tenant aware).
  const requested = request.headers.get("x-tenant-id");
  const profile = profileFromMembershipRows(rows, requested || principal.tenantId || null);

  // Cross-tenant guard: a requested tenant that is not an active membership is
  // denied outright (not silently reassigned).
  if (requested && requested.trim().length > 0) {
    const requestedActive = rows.some(
      (r) => typeof r.tenant_id === "string" && r.tenant_id === requested.trim()
    );
    if (!requestedActive) {
      return { ok: false, status: 403, code: "TENANT_MISMATCH", message: "Tenant mismatch" };
    }
  }

  if (!profile.tenant_id) {
    // Multi-tenant principal with no authorized selection.
    return {
      ok: false,
      status: 403,
      code: profile.needsTenantSelection ? "TENANT_SELECTION_REQUIRED" : "TENANT_REQUIRED",
      message: profile.needsTenantSelection ? "Tenant selection required" : "No active tenant",
    };
  }

  return {
    ok: true,
    userId: principal.userId,
    tenantId: profile.tenant_id,
    role: profile.role || "member",
    email: principal.email,
    needsTenantSelection: false,
  };
}

/** Translate an authority denial into a JSON Response with CORS + no-store. */
export function authorityDenialResponse(
  denial: AuthorityDenial,
  corsOrigin: string
): Response {
  return new Response(JSON.stringify({ error: denial.message, code: denial.code }), {
    status: denial.status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": corsOrigin,
      "Cache-Control": "no-store",
    },
  });
}
