/**
 * One Access principal + tenant authority.
 *
 * Model: principal → tenant is many-to-many. `tenant_users` is the membership
 * projection. A user belonging to multiple tenants must explicitly select an
 * authorized active tenant.
 * - principalId is the authenticated user (JWT `sub` / identity user id)
 * - tenantId is the selected authorized tenant
 * They are independent identifiers. A user id is never a tenant id.
 *
 * Flow: authenticated principal → verified membership → active tenant.
 * `x-user-id` and `x-tenant-id` may only confirm those values. They never grant.
 * Missing membership is never Customer Zero, demo, or a user-derived tenant.
 * Customer Zero is an ordinary tenant when it is a verified membership.
 */

import type { GovernanceDecisionOutcome } from "@spineworkspace/capability";

export const TENANT_HEADER_NAME = "x-tenant-id";
export const PRINCIPAL_HEADER_NAME = "x-user-id";

/** Tenant ids that must never be substituted when session membership is missing. */
export const FORBIDDEN_TENANT_FALLBACKS = [
  "iw-customer-zero",
  "tenant-demo",
  "tenant_demo",
  "tenant-a",
] as const;

/** Principal ids that must never be substituted when the session has no user. */
export const FORBIDDEN_PRINCIPAL_FALLBACKS = [
  "system",
  "system-agent",
  "system-twin",
  "principal-demo",
  "usr_preview",
] as const;

export type ForbiddenTenantFallback = (typeof FORBIDDEN_TENANT_FALLBACKS)[number];

export type TenantAuthorityDenialCode =
  | "UNAUTHENTICATED"
  | "PRINCIPAL_REQUIRED"
  | "PRINCIPAL_MISMATCH"
  | "TENANT_REQUIRED"
  | "TENANT_MISMATCH";

export type TenantAuthorityOk = {
  ok: true;
  principalId: string;
  tenantId: string;
};

export type TenantAuthorityDenial = {
  ok: false;
  code: TenantAuthorityDenialCode;
  httpStatus: 401 | 403;
  message: string;
};

export type TenantAuthorityResult = TenantAuthorityOk | TenantAuthorityDenial;

export function isNonEmptyTenantId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function normalizeSessionTenantId(value: unknown): string | null {
  if (!isNonEmptyTenantId(value)) return null;
  return value.trim();
}

export const normalizeSessionPrincipalId = normalizeSessionTenantId;

export function isForbiddenTenantFallback(value: unknown): boolean {
  const normalized = normalizeSessionTenantId(value);
  if (!normalized) return false;
  return (FORBIDDEN_TENANT_FALLBACKS as readonly string[]).includes(normalized);
}

export function isForbiddenPrincipalFallback(value: unknown): boolean {
  const normalized = normalizeSessionPrincipalId(value);
  if (!normalized) return false;
  return (FORBIDDEN_PRINCIPAL_FALLBACKS as readonly string[]).includes(normalized);
}

function claimTenantId(value: unknown): string | null {
  if (typeof value === "string") {
    const tenant = value.trim();
    if (!tenant || tenant.includes("://") || tenant.includes(".")) return null;
    return tenant;
  }
  if (!value || typeof value !== "object") return null;
  return (
    claimTenantId((value as { id?: unknown; tenantId?: unknown }).id) ??
    claimTenantId((value as { tenantId?: unknown }).tenantId)
  );
}

/**
 * Membership tenant ids from identity claims.
 * Descope sessions use `tenants` as an object map; some tokens use an array.
 * Email domain is not a tenant. A user id is not a tenant.
 */
export function membershipTenantIdsFromClaims(claims: {
  tenants?: unknown;
  tenant_id?: unknown;
  tenantId?: unknown;
  dct?: unknown;
}): string[] {
  const tenants = claims.tenants;
  const ids: string[] = [];
  const push = (value: unknown) => {
    const id = claimTenantId(value);
    if (id && !ids.includes(id)) ids.push(id);
  };
  if (Array.isArray(tenants)) {
    for (const entry of tenants) push(entry);
    return ids;
  }
  if (tenants && typeof tenants === "object") {
    for (const key of Object.keys(tenants as Record<string, unknown>)) push(key);
    return ids;
  }
  // Tokens without a `tenants` claim may still carry one bound tenant_id.
  // An explicit empty `tenants` list is not filled from tenant_id.
  const direct =
    claimTenantId(claims.tenant_id) ?? claimTenantId(claims.tenantId) ?? claimTenantId(claims.dct);
  return direct ? [direct] : [];
}

export type ActiveTenantResolution = {
  tenantId: string | null;
  needsTenantSelection: boolean;
};

/**
 * Active tenant from verified membership.
 * One membership → that tenant (Customer Zero included when it is the membership).
 * Many memberships → selected tenant only if it is in the set; otherwise no default.
 * Zero memberships → no tenant. Never Customer Zero.
 */
export function resolveActiveTenantFromMembership(input: {
  membershipTenantIds: readonly string[];
  selectedTenantId?: string | null;
}): ActiveTenantResolution {
  const membership = input.membershipTenantIds
    .map((id) => normalizeSessionTenantId(id))
    .filter((id): id is string => Boolean(id));
  if (membership.length === 0) {
    return { tenantId: null, needsTenantSelection: false };
  }
  if (membership.length === 1) {
    return { tenantId: membership[0], needsTenantSelection: false };
  }
  const selected = normalizeSessionTenantId(input.selectedTenantId);
  if (selected && membership.includes(selected)) {
    return { tenantId: selected, needsTenantSelection: false };
  }
  return { tenantId: null, needsTenantSelection: true };
}

function headerMismatch(
  sessionValue: string,
  headerValue: string | null,
  code: "PRINCIPAL_MISMATCH" | "TENANT_MISMATCH",
  message: string
): TenantAuthorityDenial | null {
  if (headerValue && headerValue !== sessionValue) {
    return { ok: false, code, httpStatus: 403, message };
  }
  return null;
}

/**
 * Resolve the membership pair from the verified session.
 *
 * One tenant, many users: principal and tenant are both required for
 * tenant-scoped work, and neither is derived from the other.
 *
 * - Unauthenticated → 401
 * - Authenticated without a principal id → 401
 * - Authenticated without membership → 403 (never a default tenant)
 * - Header present and different from session → 403
 */
export function assertTenantAuthority(input: {
  authenticated: boolean;
  sessionPrincipalId?: string | null;
  sessionTenantId?: string | null;
  headerPrincipalId?: string | null;
  headerTenantId?: string | null;
  requireTenant?: boolean;
}): TenantAuthorityResult {
  if (!input.authenticated) {
    return {
      ok: false,
      code: "UNAUTHENTICATED",
      httpStatus: 401,
      message: "Unauthorized",
    };
  }

  const principalId = normalizeSessionPrincipalId(input.sessionPrincipalId);
  if (!principalId) {
    return {
      ok: false,
      code: "PRINCIPAL_REQUIRED",
      httpStatus: 401,
      message: "Unauthorized",
    };
  }

  const headerPrincipal = headerMismatch(
    principalId,
    normalizeSessionPrincipalId(input.headerPrincipalId),
    "PRINCIPAL_MISMATCH",
    "Principal mismatch"
  );
  if (headerPrincipal) return headerPrincipal;

  const requireTenant = input.requireTenant !== false;
  const sessionTenantId = normalizeSessionTenantId(input.sessionTenantId);
  if (requireTenant && !sessionTenantId) {
    return {
      ok: false,
      code: "TENANT_REQUIRED",
      httpStatus: 403,
      message: "No tenant context",
    };
  }

  if (sessionTenantId) {
    const headerTenant = headerMismatch(
      sessionTenantId,
      normalizeSessionTenantId(input.headerTenantId),
      "TENANT_MISMATCH",
      "Tenant mismatch"
    );
    if (headerTenant) return headerTenant;
    return { ok: true, principalId, tenantId: sessionTenantId };
  }

  return { ok: true, principalId, tenantId: "" };
}

/** Canonical name for the membership-pair check. */
export const assertPrincipalAuthority = assertTenantAuthority;

/** Throw when a machine/runtime binding has no verified tenant. */
export function requireBoundTenantId(value: unknown, label = "runtime"): string {
  const tenantId = normalizeSessionTenantId(value);
  if (!tenantId) {
    throw new Error(`TENANT_REQUIRED: ${label} has no verified tenant binding`);
  }
  return tenantId;
}

/** Throw when a machine/runtime binding has no verified principal. */
export function requireBoundPrincipalId(value: unknown, label = "runtime"): string {
  const principalId = normalizeSessionPrincipalId(value);
  if (!principalId) {
    throw new Error(`PRINCIPAL_REQUIRED: ${label} has no verified principal binding`);
  }
  return principalId;
}

// ---------------------------------------------------------------------------
// Effective actor resolution
//
// The server resolves the effective actor. A browser may *request* a tenant,
// workspace, role or host; it never grants one. Every field below is derived
// from a verified credential plus the membership projection — never from a
// request header, query parameter or cookie value on its own.
// ---------------------------------------------------------------------------

/** Why an authority resolution produced no actor. Fail closed on every code. */
export type AuthorityDenialCode =
  | "identity_not_configured"
  | "unauthenticated"
  | "credential_rejected"
  | "membership_required"
  | "tenant_selection_required"
  | "tenant_mismatch"
  | "principal_mismatch"
  | "membership_inactive";

export interface AuthorityDenial {
  ok: false;
  code: AuthorityDenialCode;
  status: 401 | 403 | 503;
  message: string;
}

/** One active membership the principal holds. */
export interface MembershipSummary {
  tenantId: string;
  membershipId: string;
  role: string;
  status: string;
}

/**
 * The effective actor for one request. `policyVersion` identifies the policy
 * snapshot the decision was made under so a later change can invalidate it.
 */
export interface EffectiveActor {
  ok: true;
  principalId: string;
  tenantId: string;
  membershipId: string;
  role: string;
  email: string;
  policyVersion: string;
  /** Epoch seconds from the verified credential. */
  credentialExpiresAt: number;
  /**
   * How the principal was verified. A `session` is a person signed in through
   * the identity authority; a `gateway_assertion` is the Gateway vouching for a
   * principal it already resolved, and may stand for a host or agent acting on
   * someone's behalf. The distinction decides which continuity scopes are even
   * askable — it is derived from the credential, never from a request field.
   */
  credentialKind: "session" | "gateway_assertion";
  /** Every active membership, so a surface can offer a verified switch. */
  memberships: MembershipSummary[];
}

export type AuthorityResult = EffectiveActor | AuthorityDenial;

// ---------------------------------------------------------------------------
// Invitation accept
//
// Accepting an invitation binds a *verified* principal to the invited
// membership. The token alone is not authority: the accepting identity's
// verified email must match the invited address, and the decision is audited.
// ---------------------------------------------------------------------------

export interface InvitationAcceptRequest {
  token: string;
  /** Optional display name; never used to select the membership. */
  name?: string;
}

export type InvitationAcceptDenialCode =
  | "invitation_not_found"
  | "invitation_expired"
  | "invitation_already_accepted"
  | "invitation_email_mismatch"
  | "invitation_changed"
  | "invitation_store_unavailable"
  | "identity_not_configured"
  | "unauthenticated";

export interface InvitationAcceptSuccess {
  ok: true;
  membership: {
    id: string;
    tenantId: string;
    principalId: string;
    email: string;
    role: string;
    status: "active";
  };
  auditId: string;
}

export interface InvitationAcceptFailure {
  ok: false;
  code: InvitationAcceptDenialCode;
  status: 400 | 401 | 403 | 404 | 409 | 410 | 503;
  message: string;
}

export type InvitationAcceptResult = InvitationAcceptSuccess | InvitationAcceptFailure;

// ---------------------------------------------------------------------------
// Host consent
//
// Consent is a recorded, auditable decision by a verified principal for one
// client, one scope set and one policy version. It is not a session and it is
// not a grant of provider credentials.
// ---------------------------------------------------------------------------

export type ConsentDecision = "granted" | "denied" | "revoked";

export interface HostConsentRequest {
  clientId: string;
  host?: string;
  scopes: string[];
  decision: ConsentDecision;
  redirectUri?: string;
  /** Optional ISO-8601 expiry for the recorded decision. */
  expiresAt?: string;
}

export interface HostConsentRecord {
  id: string;
  tenantId: string;
  principalId: string;
  clientId: string;
  host: string | null;
  scopes: string[];
  decision: ConsentDecision;
  policyVersion: string;
  redirectUri: string | null;
  expiresAt: string | null;
  /** Set when the grant is revoked. A revoked grant is never effective. */
  revokedAt: string | null;
  correlationId: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Continuity access
//
// The three continuity scopes are governed scopes inside one Spine and auth is
// what separates them (ADR-2026-08-31-02 / -03):
//   org      shared by tenant, workspace, role, classification and policy
//   human    private by default; shared or promoted only through a grant
//   ai       exposed only to an authorized agent, host or run; never canonical
//            truth by default
//
// Auth does not own Govern. It supplies the verified actor and consent facts and
// returns a decision in Govern's vocabulary, where `indeterminate` fails closed.
// ---------------------------------------------------------------------------

export type ContinuityScope = "org" | "human" | "ai";

export type ContinuityOperation = "read" | "write" | "promote";

export type GovernanceOutcome =
  | Exclude<GovernanceDecisionOutcome, "denied" | "bounded_delegation">
  | "indeterminate";

export interface ContinuityAccessRequest {
  scope: ContinuityScope;
  operation: ContinuityOperation;
  /** Tenant the record belongs to. Every record carries one. */
  recordTenantId: string | null | undefined;
  /** Human scope: the principal that owns the record. */
  subjectPrincipalId?: string | null;
  /** AI scope: the agent or run whose continuity is addressed. */
  agentId?: string | null;
  /** Org scope: dimensions auth cannot resolve yet; supplying one fails closed. */
  workspaceId?: string | null;
  classification?: string | null;
}

export interface ContinuityAccessDecision {
  outcome: GovernanceOutcome;
  scope: ContinuityScope;
  operation: ContinuityOperation;
  reason: string;
  policyVersion: string;
  tenantId: string;
  principalId: string;
  /**
   * Present only for `approval_required`. Names what the approval must bind to;
   * it is a request to Govern, not an approval.
   */
  approvalBinding?: {
    capability: string;
    target: { scope: ContinuityScope; recordTenantId: string; agentId: string | null };
    boundTo: string[];
  };
}

// ---------------------------------------------------------------------------
// Membership audit
//
// Append-only. Every consequential membership or consent decision writes one
// row so the decision can be reconstructed after the fact.
// ---------------------------------------------------------------------------

export type MembershipAuditAction =
  | "invitation.created"
  | "invitation.accepted"
  | "invitation.rejected"
  | "membership.removed"
  | "membership.recovery_invited"
  | "consent.recorded"
  | "consent.revoked"
  | "continuity.decided"
  | "authority.denied";

export interface MembershipAuditEvent {
  id: string;
  tenantId: string;
  principalId: string;
  actorId: string;
  action: MembershipAuditAction;
  subjectId: string | null;
  decision: "allowed" | "denied";
  reason: string | null;
  policyVersion: string;
  correlationId: string | null;
  evidence: Record<string, unknown>;
  createdAt: string;
}
