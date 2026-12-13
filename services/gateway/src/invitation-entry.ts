import { neonAuthBaseUrlFromEnv } from "@spineworkspace/types";
import { readMcpCommand } from "@spineworkspace/contracts";
import { resolveVerifiedEntryClaims, type IdentitySessionEnv } from "./identity-principal";
type Env = IdentitySessionEnv & {
  TENANTS?: Pick<Fetcher, "fetch">;
};
/** Exact pre-membership exception. Only an issuer-verified user with verified email reaches the invitation owner. */
export async function handleInvitationEntry(request: Request, env: Env): Promise<Response> {
  const reply = (value: unknown, status = 200) =>
    Response.json(value, {
      status,
      headers: { "cache-control": "private, no-store", "referrer-policy": "no-referrer" },
    });
  const url = new URL(request.url),
    match = /^\/api\/v1\/invitations\/(preview|accept)$/.exec(url.pathname);
  if (!match || url.search) return reply({ error: "not_found" }, 404);
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1],
    hasIdentityAuthority = Boolean(neonAuthBaseUrlFromEnv(env) || env.CLERK_SECRET_KEY || env.CLERK_JWT_KEY);
  if (!hasIdentityAuthority || !env.TENANTS) return reply({ error: "invitation_service_unavailable" }, 503);
  if (!bearer) return reply({ error: "unauthenticated" }, 401);
  try {
    const claims = await resolveVerifiedEntryClaims(bearer, env);
    if (!claims?.sub) return reply({ error: "unauthenticated" }, 401);
    if (!claims.email || claims.emailVerified !== true)
      return reply({ error: "verified_email_required" }, 403);
    const body = await readMcpCommand(request);
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some((key) => !["token", "name", "reviewHash"].includes(key))
    )
      return reply({ error: "invalid_invitation" }, 400);
    const response = await env.TENANTS.fetch(
      new Request(`https://tenants/v1/invitations/${match[1]}`, {
        method: "POST",
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      })
    );
    const value: unknown = await response.json();
    if (!response.ok) {
      const code =
        value && typeof value === "object" && "error" in value
          ? value.error
          : value && typeof value === "object" && "code" in value
            ? value.code
            : null;
      return reply(
        {
          error:
            typeof code === "string" && /^[a-z_]{1,80}$/.test(code)
              ? code
              : "invitation_unavailable",
        },
        [400, 401, 403, 404, 409, 410].includes(response.status) ? response.status : 503
      );
    }
    if (!value || typeof value !== "object" || !("ok" in value) || value.ok !== true)
      return reply({ error: "invitation_owner_invalid" }, 502);
    if (match[1] === "preview") {
      const invitation = "invitation" in value ? value.invitation : null;
      if (
        !invitation ||
        typeof invitation !== "object" ||
        !("principalId" in value) ||
        value.principalId !== claims.sub ||
        !["id", "tenantId", "tenantName", "email", "role", "reviewHash"].every(
          (key) =>
            key in invitation && typeof (invitation as Record<string, unknown>)[key] === "string"
        ) ||
        !("accepted" in invitation) ||
        typeof invitation.accepted !== "boolean"
      )
        return reply({ error: "invitation_owner_invalid" }, 502);
      const row = invitation as Record<string, unknown>;
      return reply({
        ok: true,
        principalId: claims.sub,
        invitation: {
          reviewHash: row.reviewHash,
          id: row.id,
          tenantId: row.tenantId,
          tenantName: row.tenantName,
          email: row.email,
          role: row.role,
          accepted: row.accepted,
        },
      });
    }
    const membership = "membership" in value ? value.membership : null;
    if (
      !membership ||
      typeof membership !== "object" ||
      !("principalId" in membership) ||
      membership.principalId !== claims.sub ||
      !["id", "tenantId", "email", "role"].every(
        (key) =>
          key in membership && typeof (membership as Record<string, unknown>)[key] === "string"
      ) ||
      !("status" in membership) ||
      membership.status !== "active" ||
      !("auditId" in value) ||
      typeof value.auditId !== "string"
    )
      return reply({ error: "invitation_owner_invalid" }, 502);
    const row = membership as Record<string, unknown>;
    return reply({
      ok: true,
      membership: {
        id: row.id,
        tenantId: row.tenantId,
        principalId: claims.sub,
        email: row.email,
        role: row.role,
        status: "active",
      },
      auditId: value.auditId,
    });
  } catch (error) {
    return reply(
      {
        error:
          error instanceof SyntaxError ? "invalid_invitation" : "invitation_service_unavailable",
      },
      error instanceof SyntaxError ? 400 : 503
    );
  }
}
