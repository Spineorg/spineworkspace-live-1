/**
 * Spine Context Envelope — the fail-closed enforcement point ("item 3").
 *
 * ADR-2026-09-06-03 (Spine-is-the-context-authority) names three artefacts. The
 * third is "a context-aware MCP middleware" and it is the enforcement point:
 * "Until the middleware fails closed, the law is advisory." This module is that
 * middleware.
 *
 * Every capability invoked at the MCP tool surface MUST carry a complete Spine
 * context envelope:
 *   - tenant id       (which workspace's canonical truth is in play)
 *   - principal id    (the actor/principal on whose behalf the call is made)
 *   - purpose         (why the context is being touched — minimum necessary)
 *   - permission scope (what class of access the caller claims)
 *   - correlation id  (audit thread that ties the call to its governance record)
 *
 * These are the same fields the surrounding pieces already model — this module
 * deliberately COMPOSES them rather than inventing a competing actor/boundary
 * abstraction:
 *   - `governance-client.ts` builds x-tenant-id / x-actor-id / x-correlation-id
 *     actor headers and raises typed GovernanceUnavailableError /
 *     GovernanceRejectedError.
 *   - `context-boundary.ts` models purpose / scope / permissions / policyRefs
 *     and fails closed on a DB error.
 *   - `middleware/actor.ts` resolves the authenticated actor + permissions.
 *
 * This is the single gate in front of tool dispatch. Any missing/blank/invalid
 * component throws `ContextEnvelopeError`; there is deliberately no "warn and
 * continue" branch — mirroring the Hermes authority gate in
 * packages/capability/src/authorization.ts (verifyAuthorizedCommand).
 */

/** Why the envelope was rejected. */
export type ContextEnvelopeFailureCode =
  | "tenant_missing"
  | "principal_missing"
  | "purpose_missing"
  | "permission_scope_missing"
  | "correlation_id_missing";

/**
 * Raised when the context envelope required by ADR-2026-09-06-03 is absent or
 * invalid. Mirrors the GovernanceUnavailableError style in governance-client.ts
 * so the tool surface can surface a single, typed fail-closed rejection.
 */
export class ContextEnvelopeError extends Error {
  constructor(
    readonly code: ContextEnvelopeFailureCode,
    message: string
  ) {
    super(message);
    this.name = "ContextEnvelopeError";
  }
}

/**
 * The verified Spine context envelope. Only produced by
 * {@link requireContextEnvelope}; a value of this type is proof that every
 * component was present and non-blank.
 */
export interface ContextEnvelope {
  readonly tenantId: string;
  readonly principalId: string;
  readonly purpose: string;
  readonly permissionScope: string;
  readonly correlationId: string;
}

/**
 * Raw candidate fields, before validation. Each surface derives these from its
 * already-resolved authenticated actor plus the request context (args/headers).
 * `undefined`/blank in any field is a fail-closed rejection.
 */
export interface ContextEnvelopeInput {
  readonly tenantId?: string | null;
  readonly principalId?: string | null;
  readonly purpose?: string | null;
  readonly permissionScope?: string | null;
  readonly correlationId?: string | null;
}

function requireField(
  value: string | null | undefined,
  code: ContextEnvelopeFailureCode,
  label: string
): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ContextEnvelopeError(
      code,
      `Spine context envelope is incomplete: ${label} is required (ADR-2026-09-06-03). ` +
        `The capability cannot be dispatched without a valid context envelope.`
    );
  }
  return value.trim();
}

/**
 * The single gate in front of MCP tool dispatch. Returns the verified envelope
 * or throws {@link ContextEnvelopeError}. There is deliberately no "warn and
 * continue" branch: an absent/invalid envelope always fails closed, before any
 * capability dispatch, vault read, or governance write can happen.
 */
export function requireContextEnvelope(input: ContextEnvelopeInput): ContextEnvelope {
  const tenantId = requireField(input.tenantId, "tenant_missing", "tenant id");
  const principalId = requireField(input.principalId, "principal_missing", "principal id");
  const purpose = requireField(input.purpose, "purpose_missing", "purpose");
  const permissionScope = requireField(
    input.permissionScope,
    "permission_scope_missing",
    "permission scope"
  );
  const correlationId = requireField(
    input.correlationId,
    "correlation_id_missing",
    "correlation id"
  );

  return Object.freeze({ tenantId, principalId, purpose, permissionScope, correlationId });
}
