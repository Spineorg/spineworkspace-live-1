/**
 * Server-side operator authority for the Platform Console.
 *
 * Every console page and every console API call resolves authority here, on the
 * server, before any estate data is read. The chain is:
 *
 *   verify credential → resolve verified principal → read operator role from the
 *   identity record → derive scopes → resolve support access state
 *
 * Fail-closed rules:
 *   - no credential / bad signature / expired        → 401
 *   - verified principal with no operator role       → 403 (customer admins land here)
 *   - suspended identity                             → 403
 *   - identity or operator store not configured      → 503 (never a default grant)
 *
 * Browser-supplied headers, role names and tenant ids are never read as grants.
 */

import "server-only";
import { verifyCredential, type CredentialMethod } from "./credential";
import { resolveOperatorIdentity } from "./identity-store";
import { getSupportAccessState, type SupportAccessState } from "./support-access";
import { scopesForRole, type OperatorRole, type OperatorScope } from "./roles";

export interface OperatorActor {
  userId: string;
  email?: string;
  name?: string;
  role: OperatorRole;
  scopes: readonly OperatorScope[];
  method: CredentialMethod;
  issuer: string;
  sessionExpiresAt?: number;
}

export interface OperatorDenial {
  ok: false;
  status: 401 | 403 | 503;
  code: string;
  message: string;
  detail?: string;
}

export interface OperatorGrant {
  ok: true;
  actor: OperatorActor;
  support: SupportAccessState;
}

export type OperatorResolution = OperatorGrant | OperatorDenial;

export async function resolveOperator(request: Request): Promise<OperatorResolution> {
  const credential = await verifyCredential(request);

  if (!credential.ok) {
    switch (credential.code) {
      case "verifier-unavailable":
        return {
          ok: false,
          status: 503,
          code: "OPERATOR_AUTH_NOT_CONFIGURED",
          message: "Operator sign-in is not configured for this deployment.",
          detail: credential.detail,
        };
      case "expired":
        return {
          ok: false,
          status: 401,
          code: "SESSION_EXPIRED",
          message: "Your operator session has expired.",
          detail: credential.detail,
        };
      case "no-credential":
        return {
          ok: false,
          status: 401,
          code: "UNAUTHENTICATED",
          message: "Operator authentication is required.",
          detail: credential.detail,
        };
      default:
        return {
          ok: false,
          status: 401,
          code: "INVALID_CREDENTIAL",
          message: "Your credential could not be verified.",
          detail: credential.detail,
        };
    }
  }

  const identity = await resolveOperatorIdentity(credential.principal.userId);

  if (!identity.ok) {
    switch (identity.code) {
      case "not-configured":
      case "unavailable":
        return {
          ok: false,
          status: 503,
          code: "OPERATOR_STORE_UNAVAILABLE",
          message: "Operator authority cannot be resolved right now.",
          detail: identity.detail,
        };
      case "banned":
        return {
          ok: false,
          status: 403,
          code: "IDENTITY_SUSPENDED",
          message: "This identity is suspended.",
          detail: identity.detail,
        };
      case "unknown-principal":
        return {
          ok: false,
          status: 403,
          code: "OPERATOR_GRANT_MISSING",
          message: "This account has no operator grant.",
          detail: identity.detail,
        };
      default:
        return {
          ok: false,
          status: 403,
          code: "OPERATOR_GRANT_MISSING",
          message: "This account has no operator grant.",
          detail: identity.detail,
        };
    }
  }

  const support = await getSupportAccessState(identity.record.userId);

  return {
    ok: true,
    actor: {
      userId: identity.record.userId,
      email: identity.record.email ?? credential.principal.email,
      name: identity.record.name ?? credential.principal.name,
      role: identity.record.role,
      scopes: scopesForRole(identity.record.role),
      method: credential.principal.method,
      issuer: credential.principal.issuer,
      sessionExpiresAt: credential.principal.expiresAt,
    },
    support,
  };
}

/** Returns a denial when the actor lacks the scope, otherwise null. */
export function requireScope(grant: OperatorGrant, scope: OperatorScope): OperatorDenial | null {
  if (grant.actor.scopes.includes(scope)) return null;
  return {
    ok: false,
    status: 403,
    code: "SCOPE_REQUIRED",
    message: `This action requires the ${scope} scope.`,
    detail: `Operator role ${grant.actor.role} does not include ${scope}.`,
  };
}

export function denialResponse(denial: OperatorDenial): Response {
  return Response.json(
    {
      ok: false,
      code: denial.code,
      message: denial.message,
      detail: denial.detail ?? null,
    },
    { status: denial.status, headers: { "cache-control": "no-store" } }
  );
}
