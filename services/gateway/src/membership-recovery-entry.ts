import { neonAuthBaseUrlFromEnv } from "@spineworkspace/types";
import { resolveVerifiedEntryClaims, type IdentitySessionEnv } from "./identity-principal";
type Env = IdentitySessionEnv & {
  TENANTS?: Pick<Fetcher, "fetch">;
};
const MAX_BODY_BYTES = 16 * 1024;
const TOKEN = /^[A-Za-z0-9_-]{1,8192}$/;
/**
 * Exact pre-membership exception for one-time membership recovery. The recovering person has no
 * membership in the tenants being recovered, so the ordinary tenant-bound route cannot carry the
 * request. Only an issuer-verified user with a verified email reaches the membership owner, and
 * only with the signed approval; Tenants verifies both again.
 */
export async function handleMembershipRecoveryEntry(request: Request, env: Env): Promise<Response> {
  const reply = (value: unknown, status = 200) =>
    Response.json(value, {
      status,
      headers: { "cache-control": "private, no-store", "referrer-policy": "no-referrer" },
    });
  const url = new URL(request.url);
  if (url.pathname !== "/api/v1/recovery/memberships" || url.search) return reply({ error: "not_found" }, 404);
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1],
    hasIdentityAuthority = Boolean(neonAuthBaseUrlFromEnv(env) || env.CLERK_SECRET_KEY || env.CLERK_JWT_KEY);
  if (!hasIdentityAuthority || !env.TENANTS) return reply({ error: "recovery_service_unavailable" }, 503);
  if (!bearer) return reply({ error: "unauthenticated" }, 401);
  try {
    const claims = await resolveVerifiedEntryClaims(bearer, env);
    if (!claims?.sub) return reply({ error: "unauthenticated" }, 401);
    if (!claims.email || claims.emailVerified !== true) return reply({ error: "verified_email_required" }, 403);
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return reply({ error: "request_too_large" }, 413);
    const body: unknown = JSON.parse(text);
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).sort().join() !== "approval,signature" ||
      typeof (body as Record<string, unknown>).approval !== "string" ||
      typeof (body as Record<string, unknown>).signature !== "string" ||
      !TOKEN.test((body as Record<string, string>).approval) ||
      !TOKEN.test((body as Record<string, string>).signature)
    )
      return reply({ error: "recovery_approval_invalid" }, 400);
    const { approval, signature } = body as Record<string, string>;
    const response = await env.TENANTS.fetch(
      new Request("https://tenants/v1/recovery/memberships", {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: JSON.stringify({ approval, signature }),
        signal: AbortSignal.timeout(10000),
      })
    );
    const value: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const code = value && typeof value === "object" && "error" in value ? value.error : null;
      return reply(
        { error: typeof code === "string" && /^[a-z_]{1,80}$/.test(code) ? code : "recovery_unavailable" },
        [400, 401, 403, 404, 409, 410, 413].includes(response.status) ? response.status : 503
      );
    }
    if (
      !value ||
      typeof value !== "object" ||
      !("ok" in value) ||
      value.ok !== true ||
      !("invitations" in value) ||
      !Array.isArray(value.invitations)
    )
      return reply({ error: "recovery_owner_invalid" }, 502);
    return reply(value, response.status === 201 ? 201 : 200);
  } catch (error) {
    return reply(
      { error: error instanceof SyntaxError ? "recovery_approval_invalid" : "recovery_unavailable" },
      error instanceof SyntaxError ? 400 : 503
    );
  }
}
