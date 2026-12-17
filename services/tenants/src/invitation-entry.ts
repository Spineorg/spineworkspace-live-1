import { neonAuthBaseUrlFromEnv, verifyNeonAuthJwt } from "@spineworkspace/types";
import { readMcpCommand } from "@spineworkspace/contracts";
import { acceptInvitation, previewInvitation } from "./invitations";
import type { AuthorityEnv } from "./authority";

/** Pre-membership entry. The original issuer credential is verified here; headers and service assertions cannot supply email. */
export async function handleInvitationEntry(
  request: Request,
  env: AuthorityEnv
): Promise<Response> {
  const reply = (value: unknown, status = 200) =>
    Response.json(value, {
      status,
      headers: { "cache-control": "private, no-store", "referrer-policy": "no-referrer" },
    });
  const url = new URL(request.url);
  if (!["/v1/invitations/preview", "/v1/invitations/accept"].includes(url.pathname) || url.search)
    return reply({ error: "not_found" }, 404);
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const base = neonAuthBaseUrlFromEnv(env),
    bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!base) return reply({ error: "identity_not_configured" }, 503);
  if (!bearer || request.headers.has("x-iw-gateway-assertion"))
    return reply({ error: "unauthenticated" }, 401);
  try {
    const claims = await verifyNeonAuthJwt(bearer, base);
    if (!claims?.sub) return reply({ error: "unauthenticated" }, 401);
    if (!claims.email || claims.emailVerified !== true)
      return reply({ error: "verified_email_required" }, 403);
    const body = await readMcpCommand(request);
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some((key) => !["token", "name", "reviewHash"].includes(key)) ||
      !("token" in body) ||
      typeof body.token !== "string" ||
      !body.token.trim() ||
      body.token.length > 512 ||
      ("name" in body && (typeof body.name !== "string" || body.name.length > 200))
    )
      return reply({ error: "invalid_invitation" }, 400);
    if (
      url.pathname.endsWith("/accept") &&
      (!("reviewHash" in body) ||
        typeof body.reviewHash !== "string" ||
        !/^[a-f0-9]{64}$/.test(body.reviewHash))
    )
      return reply({ error: "invitation_review_required" }, 400);
    const input = {
      reviewHash: "reviewHash" in body ? String(body.reviewHash) : undefined,
      db: env.DB,
      token: body.token.trim(),
      name: "name" in body ? String(body.name) : undefined,
      principalId: claims.sub,
      verifiedEmail: claims.email,
      policyVersion: env.MEMBERSHIP_POLICY_VERSION?.trim() || "membership.v1",
    };
    const result = url.pathname.endsWith("/preview")
      ? await previewInvitation(input)
      : await acceptInvitation(input);
    return reply(
      result.ok === true && url.pathname.endsWith("/preview")
        ? { ...result, principalId: claims.sub }
        : result,
      result.ok === false ? result.status : 200
    );
  } catch (error) {
    return reply(
      {
        error: error instanceof SyntaxError ? "invalid_invitation" : "invitation_store_unavailable",
      },
      error instanceof SyntaxError ? 400 : 503
    );
  }
}
