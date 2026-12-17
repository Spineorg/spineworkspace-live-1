/**
 * Verified membership authority for the tenants service.
 *
 * `x-tenant-id` and `x-user-id` are confirmation only. They never grant.
 * Authority comes from one of two verified sources:
 *
 *   1. a Gateway assertion — HMAC-signed, time-bounded and body-digest bound,
 *      produced after the Gateway resolved the session; or
 *   2. a Neon Auth session JWT verified against the issuer JWKS — the same
 *      credential the platform session cookie carries.
 *
 * Either way the asserted tenant must correspond to an active `tenant_users`
 * row owned by this service. A missing membership is DENY, never a default
 * tenant, never Customer Zero, never a user-derived tenant.
 *
 * When no identity authority is configured the resolver fails closed with
 * `identity_not_configured` (503) rather than inventing a session.
 */

import {
  assertTenantAuthority,
  neonAuthBaseUrlFromEnv,
  normalizeSessionTenantId,
  verifyNeonAuthJwt,
  type AuthorityDenial,
  type AuthorityDenialCode,
  type AuthorityResult,
  type MembershipAuditAction,
  type MembershipSummary,
  type TenantAuthorityDenialCode,
} from "@spineworkspace/types";
import { verifyContextGatewayAssertion } from "@spineworkspace/context-contracts";

export const GATEWAY_ASSERTION_HEADER = "x-iw-gateway-assertion";

/**
 * Audit anchor for the membership policy snapshot. Environments may pin a
 * different version through configuration; the constant is the documented
 * default, not a decision made at request time.
 */
export const DEFAULT_MEMBERSHIP_POLICY_VERSION = "membership.v1";

export interface AuthorityEnv {
  DB: D1Database;
  NEON_AUTH_URL?: string;
  NEON_AUTH_BASE_URL?: string;
  NEXT_PUBLIC_NEON_AUTH_URL?: string;
  CONTEXT_GATEWAY_ASSERTION_SECRET?: string;
  MEMBERSHIP_POLICY_VERSION?: string;
}

interface MembershipRow {
  id: string;
  tenant_id: string;
  principal_id: string | null;
  email: string | null;
  role: string | null;
  status: string | null;
}

export interface ResolveAuthorityOptions {
  /** Tenant the caller asked for. A request, not a grant. */
  requestedTenantId?: string | null;
  /** Require an active membership. Defaults to true. */
  requireMembership?: boolean;
  /**
   * Require the verified credential to carry an email address. Invitation
   * accept needs it to bind the accepting identity to the invited address; a
   * service-to-service assertion cannot satisfy it.
   */
  requireVerifiedEmail?: boolean;
}

function deny(
  code: AuthorityDenialCode,
  status: AuthorityDenial["status"],
  message: string
): AuthorityDenial {
  return { ok: false, code, status, message };
}

const DENIAL_CODE_MAP: Record<TenantAuthorityDenialCode, AuthorityDenialCode> = {
  UNAUTHENTICATED: "unauthenticated",
  PRINCIPAL_REQUIRED: "unauthenticated",
  PRINCIPAL_MISMATCH: "principal_mismatch",
  TENANT_REQUIRED: "tenant_selection_required",
  TENANT_MISMATCH: "tenant_mismatch",
};

function readBearer(request: Request): string | null {
  const raw = request.headers.get("authorization");
  if (!raw) return null;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match?.[1]?.trim() || null;
}

/**
 * Shape-tolerant membership read. The shared D1 database can carry either the
 * tenants-service shape (0001 + 0011) or the gateway-auth shape (016 + 023);
 * `principal_id` is nullable in the latter, so fall back to the row id exactly
 * as the One Access resolver does.
 */
async function loadMemberships(db: D1Database, principalId: string): Promise<MembershipRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, tenant_id, principal_id, email, role, status
         FROM tenant_users
        WHERE COALESCE(principal_id, id) = ?`
    )
    .bind(principalId)
    .all<MembershipRow>();
  return results ?? [];
}

function toSummary(row: MembershipRow): MembershipSummary {
  return {
    tenantId: row.tenant_id,
    membershipId: row.id,
    role: row.role ?? "member",
    status: row.status ?? "unknown",
  };
}

/**
 * Resolve the effective actor for a request, or a denial.
 *
 * Never throws for an authorization outcome — a denial is a value so callers
 * cannot accidentally continue past it.
 */
export async function resolveAuthority(
  request: Request,
  env: AuthorityEnv,
  options: ResolveAuthorityOptions = {}
): Promise<AuthorityResult> {
  const policyVersion =
    env.MEMBERSHIP_POLICY_VERSION?.trim() || DEFAULT_MEMBERSHIP_POLICY_VERSION;
  const headerTenantId = request.headers.get("x-tenant-id");
  const headerPrincipalId = request.headers.get("x-user-id");

  let principalId: string | null = null;
  let credentialExpiresAt = 0;
  let assertedTenantId: string | null = null;
  let verifiedEmail: string | null = null;
  let credentialKind: "session" | "gateway_assertion" = "session";

  const assertion = request.headers.get(GATEWAY_ASSERTION_HEADER);
  const assertionSecret = env.CONTEXT_GATEWAY_ASSERTION_SECRET?.trim();

  if (assertion && assertionSecret) {
    const claim = await verifyContextGatewayAssertion(assertionSecret, assertion);
    if (!claim) return deny("credential_rejected", 401, "Gateway assertion rejected");
    principalId = claim.principalId;
    assertedTenantId = claim.tenantId;
    credentialKind = "gateway_assertion";
    credentialExpiresAt =
      claim.expiresAt < 10_000_000_000 ? claim.expiresAt : Math.floor(claim.expiresAt / 1000);
  } else {
    const baseUrl = neonAuthBaseUrlFromEnv(env);
    if (!baseUrl) {
      return deny(
        "identity_not_configured",
        503,
        "Identity authority is not configured for this environment"
      );
    }
    const bearer = readBearer(request);
    if (!bearer) return deny("unauthenticated", 401, "A verified session credential is required");
    const claims = await verifyNeonAuthJwt(bearer, baseUrl);
    if (!claims) return deny("credential_rejected", 401, "Session credential rejected");
    principalId = claims.sub;
    credentialExpiresAt = claims.exp ?? 0;
    verifiedEmail = claims.email?.trim().toLowerCase() || null;
  }

  if (!principalId) return deny("unauthenticated", 401, "A verified principal is required");
  if (options.requireVerifiedEmail && !verifiedEmail) {
    return deny(
      "credential_rejected",
      401,
      "The verified credential carries no email address to bind this decision to"
    );
  }

  const memberships = await loadMemberships(env.DB, principalId);
  const active = memberships.filter((row) => (row.status ?? "").toLowerCase() === "active");

  if (options.requireMembership === false) {
    const confirmation = assertTenantAuthority({
      authenticated: true,
      sessionPrincipalId: principalId,
      sessionTenantId: normalizeSessionTenantId(assertedTenantId),
      headerPrincipalId,
      headerTenantId,
      requireTenant: false,
    });
    if (!confirmation.ok) {
      return deny(
        DENIAL_CODE_MAP[confirmation.code],
        confirmation.httpStatus,
        confirmation.message
      );
    }
    return {
      ok: true,
      principalId,
      tenantId: confirmation.tenantId ?? "",
      membershipId: "",
      role: "member",
      email: verifiedEmail ?? "",
      policyVersion,
      credentialExpiresAt,
      credentialKind,
      memberships: active.map(toSummary),
    };
  }

  if (active.length === 0) {
    return deny("membership_required", 403, "No active membership for this principal");
  }

  const requested =
    normalizeSessionTenantId(options.requestedTenantId) ??
    normalizeSessionTenantId(assertedTenantId);

  let selected: MembershipRow | null = null;
  if (requested) {
    selected = active.find((row) => row.tenant_id === requested) ?? null;
    if (!selected) {
      return deny("tenant_mismatch", 403, "Requested tenant is not an active membership");
    }
  } else if (active.length === 1) {
    selected = active[0];
  } else {
    return deny(
      "tenant_selection_required",
      403,
      "Multiple memberships; an explicit tenant selection is required"
    );
  }

  // Headers may only confirm the resolved pair. A differing header is a
  // forgery attempt, not a preference.
  const confirmation = assertTenantAuthority({
    authenticated: true,
    sessionPrincipalId: principalId,
    sessionTenantId: selected.tenant_id,
    headerPrincipalId,
    headerTenantId,
    requireTenant: true,
  });
  if (!confirmation.ok) {
    return deny(DENIAL_CODE_MAP[confirmation.code], confirmation.httpStatus, confirmation.message);
  }

  return {
    ok: true,
    principalId,
    tenantId: selected.tenant_id,
    membershipId: selected.id,
    role: selected.role ?? "member",
    email: selected.email ?? verifiedEmail ?? "",
    policyVersion,
    credentialExpiresAt,
    credentialKind,
    memberships: active.map(toSummary),
  };
}

/** Append one audit row. Audit is evidence: it is written once, never updated. */
export async function writeMembershipAudit(
  db: D1Database,
  event: {
    tenantId: string;
    principalId: string;
    actorId: string;
    action: MembershipAuditAction;
    subjectId?: string | null;
    decision: "allowed" | "denied";
    reason?: string | null;
    policyVersion: string;
    correlationId?: string | null;
    evidence?: Record<string, unknown>;
  }
): Promise<string> {
  const id = `aud_${crypto.randomUUID()}`;
  await db
    .prepare(
      `INSERT INTO membership_audit
         (id, tenant_id, principal_id, actor_id, action, subject_id, decision, reason,
          policy_version, correlation_id, evidence_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      event.tenantId,
      event.principalId,
      event.actorId,
      event.action,
      event.subjectId ?? null,
      event.decision,
      event.reason ?? null,
      event.policyVersion,
      event.correlationId ?? null,
      JSON.stringify(event.evidence ?? {}),
      new Date().toISOString()
    )
    .run();
  return id;
}

/** Correlation id for a request, propagated from the Gateway when present. */
export function correlationIdFrom(request: Request): string | null {
  return (
    request.headers.get("x-correlation-id") ??
    request.headers.get("x-request-id") ??
    request.headers.get("cf-ray") ??
    null
  );
}
