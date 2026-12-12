/**
 * Deferred store-access contract for the inbound webhook door.
 * Not mounted in Gateway until the canonical consent-grant owner and resolver
 * are implemented and verified; the production door retains signed dispatch.
 *
 * A valid provider signature proves who sent the bytes. It does not decide
 * whether that sender may put a capture into a tenant's store. The door asks
 * a WebhookCaptureAuthorizer for that second decision, evaluated as an
 * `external` principal writing `capture`, and both must pass before the
 * request is forwarded to ingress.
 *
 * The authorizer owns principal resolution (tenant, grant lookup) and the
 * access evaluation. This module deliberately holds none of the contract's
 * types or rules, so there is one place that decides access. Until an
 * authorizer is bound, the door fails closed.
 */

export type WebhookCaptureDenialCode =
  | "PRINCIPAL_UNRESOLVED"
  | "STORE_ACCESS_DENIED"
  | "STORE_ACCESS_UNAVAILABLE";

export type WebhookCaptureDecision =
  | { allowed: true }
  | { allowed: false; code: WebhookCaptureDenialCode; reason?: string };

export interface WebhookCaptureInput {
  provider: string;
  /** A clone of the inbound request; the authorizer may read its body. */
  request: Request;
}

export type WebhookCaptureAuthorizer = (
  input: WebhookCaptureInput
) => Promise<WebhookCaptureDecision>;

const UNAVAILABLE_UNWIRED: WebhookCaptureDecision = {
  allowed: false,
  code: "STORE_ACCESS_UNAVAILABLE",
  reason: "capture authorizer is not bound",
};

/**
 * Resolves the authorizer for this deployment. No authorizer is bound yet, so
 * every call returns a fail-closed decision. The binding lands with the
 * store access contract.
 */
export function resolveWebhookCaptureAuthorizer(_env: unknown): WebhookCaptureAuthorizer {
  return async () => UNAVAILABLE_UNWIRED;
}

/**
 * Runs the authorizer and normalizes its outcome. Only an explicit
 * `{ allowed: true }` passes. A throw, a rejected promise or a malformed
 * result is "unavailable", never an allow.
 */
export async function authorizeWebhookCapture(
  authorizer: WebhookCaptureAuthorizer,
  input: WebhookCaptureInput
): Promise<WebhookCaptureDecision> {
  try {
    const decision = await authorizer(input);
    if (decision && decision.allowed === true) return { allowed: true };
    if (
      decision &&
      decision.allowed === false &&
      (decision.code === "PRINCIPAL_UNRESOLVED" ||
        decision.code === "STORE_ACCESS_DENIED" ||
        decision.code === "STORE_ACCESS_UNAVAILABLE")
    ) {
      return decision;
    }
    return {
      allowed: false,
      code: "STORE_ACCESS_UNAVAILABLE",
      reason: "authorizer returned an unrecognized decision",
    };
  } catch {
    return {
      allowed: false,
      code: "STORE_ACCESS_UNAVAILABLE",
      reason: "authorizer failed",
    };
  }
}

const STATUS_BY_CODE: Record<WebhookCaptureDenialCode, number> = {
  PRINCIPAL_UNRESOLVED: 403,
  STORE_ACCESS_DENIED: 403,
  STORE_ACCESS_UNAVAILABLE: 503,
};

/** Rejection body carries the code only; the reason is for logs. */
export function webhookCaptureRejection(
  decision: Extract<WebhookCaptureDecision, { allowed: false }>,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify({ error: "webhook_capture_rejected", code: decision.code }), {
    status: STATUS_BY_CODE[decision.code],
    headers: { "Content-Type": "application/json", ...headers },
  });
}
