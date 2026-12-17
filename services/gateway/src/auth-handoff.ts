/**
 * Gateway issue/redeem for the cross-application handoff.
 *
 * The contract in `@spineworkspace/session/handoff` decides what a reference is and how it is redeemed. This module
 * is the runtime around it: it derives the credential digest server-side, refuses an unauthorised destination, and
 * constructs the authority revalidation the contract requires.
 *
 * Two rules are load-bearing:
 *   - the digest is computed from the credential the Gateway itself verified. A digest supplied by the browser is a
 *     claim, not evidence of possession, and is never read from the request body;
 *   - a missing entitlement source is a refusal (`entitlement_source_unavailable`), not a permissive default.
 */

import {
  createHandoff,
  credentialBinding,
  d1HandoffStore,
  HandoffError,
  redeemHandoff,
  type HandoffStore,
} from "@spineworkspace/session";

export interface HandoffCredential {
  /** SHA-256 (hex) of the credential the Gateway verified for this request. */
  binding: string;
  /** Epoch seconds from the verified credential. */
  expiresAt: number;
}

export interface HandoffActor {
  actorId: string;
  tenantId: string;
  workspaceId: string;
  role: string;
}

export interface HandoffGatewayDeps {
  store: HandoffStore;
  /** Exact origins that may receive a reference. Never a suffix or wildcard. */
  allowedAudiences: readonly string[];
  now?: () => number;
  /** Re-verify the credential and confirm the actor still holds membership. Null = refused. */
  verifyActor: (credential: HandoffCredential) => Promise<HandoffActor | null>;
  /** Application entitlements for the destination. Null = the source could not answer. */
  entitlementsFor?: (input: { actor: HandoffActor; audience: string }) => Promise<string[] | null>;
}

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });

const JSON_TYPE = "application/json";

function isJson(request: Request): boolean {
  return (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === JSON_TYPE
  );
}

function entitlementFor(audience: string): string {
  return `app:${new URL(audience).host}`;
}

const STATUS: Record<string, number> = {
  invalid: 400,
  "not-found": 400,
  expired: 400,
  "credential-expired": 400,
  "wrong-audience": 403,
  "wrong-tenant": 403,
  "credential-binding-mismatch": 403,
  "revoked-membership": 403,
  "missing-entitlement": 403,
  "credential-invalid": 401,
  "non-human": 403,
  unavailable: 503,
};

export function handoffErrorResponse(error: unknown): Response {
  if (error instanceof HandoffError) {
    return reply(
      { error: `handoff_${error.reason}`, reason: error.reason },
      STATUS[error.reason] ?? 400
    );
  }
  return reply({ error: "handoff_unavailable" }, 503);
}

/** Shared entitlement check. Undefined source means "membership-only deployment", which is declared in the response. */
async function authorizeDestination(
  deps: HandoffGatewayDeps,
  actor: HandoffActor,
  audience: string
): Promise<{ ok: true; entitlementSource: "membership" | "entitlements" } | { ok: false; response: Response }> {
  if (!deps.entitlementsFor) return { ok: true, entitlementSource: "membership" };
  let granted: string[] | null;
  try {
    granted = await deps.entitlementsFor({ actor, audience });
  } catch {
    return { ok: false, response: reply({ error: "entitlement_source_unavailable" }, 503) };
  }
  if (granted === null) return { ok: false, response: reply({ error: "entitlement_source_unavailable" }, 503) };
  if (!granted.includes(entitlementFor(audience))) {
    return { ok: false, response: reply({ error: "handoff_missing-entitlement", reason: "missing-entitlement" }, 403) };
  }
  return { ok: true, entitlementSource: "entitlements" };
}

/**
 * POST /api/v1/auth/handoff/issue  { audience }
 *
 * The caller has already been authenticated by the Gateway; `actor` is that verified session, and `credential` is
 * derived from the credential the Gateway checked — not from anything in the body.
 */
export async function handleHandoffIssue(
  request: Request,
  actor: HandoffActor,
  credential: HandoffCredential,
  deps: HandoffGatewayDeps
): Promise<Response> {
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  if (!isJson(request)) return reply({ error: "json_required" }, 415);
  let body: { audience?: unknown };
  try {
    body = (await request.json()) as { audience?: unknown };
  } catch {
    return reply({ error: "invalid_body" }, 400);
  }
  const audience = typeof body.audience === "string" ? body.audience : "";
  if (!deps.allowedAudiences.includes(audience)) {
    // Exact membership, so `https://cs.spineworkspace.com.evil.test` cannot pass by prefix.
    return reply({ error: "handoff_wrong-audience", reason: "wrong-audience" }, 403);
  }
  if (actor.role.toLowerCase() === "host") {
    return reply({ error: "human_session_required" }, 403);
  }
  const authorization = await authorizeDestination(deps, actor, audience);
  if (!authorization.ok) return authorization.response;

  try {
    const record = createHandoff({
      actorId: actor.actorId,
      tenantId: actor.tenantId,
      workspaceId: actor.workspaceId,
      audience,
      credentialBinding: credential.binding,
      credentialExpiresAt: credential.expiresAt,
      now: deps.now?.(),
    });
    // Abandoned and expired references are removed as new ones are issued, so the table stays bounded.
    await deps.store.purgeExpired?.(deps.now?.() ?? Math.floor(Date.now() / 1000)).catch(() => 0);
    await deps.store.issue(record);
    return reply(
      {
        handoff: record.id,
        audience: record.audience,
        expires_at: record.expiresAt,
        entitlement_source: authorization.entitlementSource,
        // The credential is never returned: the destination establishes its own.
      },
      201
    );
  } catch (error) {
    return handoffErrorResponse(error);
  }
}

/**
 * POST /api/v1/auth/handoff/redeem  { handoff, audience }
 *
 * The reference is consumed before revalidation, so a failed or unreachable authority burns it — by design.
 */
export async function handleHandoffRedeem(
  request: Request,
  credential: HandoffCredential,
  deps: HandoffGatewayDeps
): Promise<Response> {
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  if (!isJson(request)) return reply({ error: "json_required" }, 415);
  let body: { handoff?: unknown; audience?: unknown };
  try {
    body = (await request.json()) as { handoff?: unknown; audience?: unknown };
  } catch {
    return reply({ error: "invalid_body" }, 400);
  }
  const handoff = typeof body.handoff === "string" ? body.handoff.trim() : "";
  const audience = typeof body.audience === "string" ? body.audience : "";
  if (!/^[0-9a-f]{64}$/.test(handoff)) return reply({ error: "handoff_invalid", reason: "invalid" }, 400);
  if (!deps.allowedAudiences.includes(audience)) {
    return reply({ error: "handoff_wrong-audience", reason: "wrong-audience" }, 403);
  }
  // The audience in the body is a claim. A browser redemption names its own origin, so it must be the destination the
  // reference was issued for; otherwise another frontend holding the credential could consume a reference meant for a
  // different application. A server-to-server redemption carries no Origin and stays bound by the stored audience.
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== audience) {
    return reply({ error: "handoff_wrong-audience", reason: "wrong-audience" }, 403);
  }

  const actor = await deps.verifyActor(credential).catch(() => null);
  if (!actor) return reply({ error: "handoff_credential-invalid", reason: "credential-invalid" }, 401);

  const entitlementSource = deps.entitlementsFor ? "entitlements" : "membership";
  try {
    const record = await redeemHandoff(deps.store, {
      id: handoff,
      audience,
      credentialBinding: credential.binding,
      tenantId: actor.tenantId,
      now: deps.now?.(),
      revalidate: async (redeemed) => {
        // Membership is re-read from the authority, never taken from the reference.
        if (redeemed.actorId !== actor.actorId) return { ok: false, reason: "revoked-membership" };
        if (!actor.role || ["", "host", "guest"].includes(actor.role.toLowerCase())) {
          return { ok: false, reason: "revoked-membership" };
        }
        if (!deps.entitlementsFor) return { ok: true };
        const granted = await deps.entitlementsFor({ actor, audience });
        if (granted === null) return { ok: false, reason: "unavailable" };
        return granted.includes(entitlementFor(audience))
          ? { ok: true }
          : { ok: false, reason: "missing-entitlement" };
      },
    });
    return reply({
      actor_id: record.actorId,
      actor_type: "human",
      tenant_id: record.tenantId,
      workspace_id: record.workspaceId,
      roles: [actor.role],
      entitlement_source: entitlementSource,
      // No credential: the destination must establish its own through the approved mechanism.
    });
  } catch (error) {
    return handoffErrorResponse(error);
  }
}

/**
 * The credential is the one the Gateway verified for this request. Its digest is
 * computed here, from the credential itself — a caller-supplied digest is never read.
 */
export async function deriveHandoffCredential(request: Request): Promise<HandoffCredential | null> {
  const verified = verifiedCredentialToken(request);
  if (!verified) return null;
  const claims = decodeJwtClaims(verified);
  if (typeof claims?.exp !== "number" || !Number.isFinite(claims.exp)) return null;
  return { binding: await credentialBinding(verified), expiresAt: claims.exp };
}

/**
 * The token the Gateway authenticated, in the Gateway's own precedence: a Cloudflare Access assertion is verified when
 * present and the Authorization bearer is then never checked (index.ts), so the assertion must win here too. Taking
 * the bearer first would bind a handoff — and its expiry — to a credential nobody verified.
 */
export function verifiedCredentialToken(request: Request): string | null {
  const assertion = request.headers.get("Cf-Access-Jwt-Assertion")?.trim();
  if (assertion) return assertion;
  const match = (request.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() || null : null;
}

function decodeJwtClaims(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const padded = part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((part.length + 3) % 4);
    const parsed: unknown = JSON.parse(atob(padded));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Exact destination origins. An environment override exists for test deployments. */
export function handoffAudiences(env: {
  ENVIRONMENT?: string;
  HANDOFF_AUDIENCES?: string;
}): string[] {
  const override = (env.HANDOFF_AUDIENCES ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  if (override.length) return override;
  const suffix = env.ENVIRONMENT === "test" ? "test.spineworkspace.com" : "spineworkspace.com";
  // No apex: the handoff contract (`ALLOWED_AUDIENCE` in @spineworkspace/session) accepts only an exact subdomain
  // origin, so listing `https://spineworkspace.com` here only produced a 403 after the allowlist admitted it.
  return [
    // Human Workbench, both the in-repo reference app and its registered host.
    `https://workbench.${suffix}`,
    `https://platform.${suffix}`,
    `https://admin.${suffix}`,
    `https://ai.${suffix}`,
    `https://fabric.${suffix}`,
    `https://auth.${suffix}`,
    `https://docs.${suffix}`,
    `https://cs.${suffix}`,
    `https://app.${suffix}`,
  ];
}

export function handoffRoutes(deps: { db?: { prepare(sql: string): never } }): HandoffStore | null {
  return deps.db ? d1HandoffStore(deps.db) : null;
}
