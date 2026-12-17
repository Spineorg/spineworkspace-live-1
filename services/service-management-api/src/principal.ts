import { createRemoteJWKSet, jwtVerify } from "jose";
import type { RuntimePrincipal } from "@spineworkspace/service-management";
import type { Env } from "./env";

const developmentPrincipal: RuntimePrincipal = {
  authenticated: true,
  profileVerified: true,
  profile: "development",
  tenantId: "tenant-development",
  workspaceId: "workspace-development",
  subjectType: "organization",
  subjectId: "development",
};

type Permission = "cloudflare.read" | "cloudflare.plan" | "cloudflare.execute" | "secrets.read" | "models.delegate" | "probe";
type Access = { principal: RuntimePrincipal; reason: null; canProbe: boolean } | { principal: null; status: 401 | 403 | 503; reason: string };
const deny = (status: 401 | 403 | 503, reason: string): Access => ({ principal: null, status, reason });
const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value === value.trim();

let keyset: { url: string; get: ReturnType<typeof createRemoteJWKSet> } | undefined;
function signingKeys(url: string) {
  if (keyset?.url === url) return keyset.get;
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password) throw new Error("invalid_jwks_url");
  keyset = { url, get: createRemoteJWKSet(target, { timeoutDuration: 5000 }) };
  return keyset.get;
}

// Only public signing keys are cached. Resolve the user, workspace and permissions afresh for each call.
export async function resolvePrincipal(request: Request, env: Env, permission?: Permission): Promise<Access> {
  if (env.ENVIRONMENT === "development") return { principal: developmentPrincipal, reason: null, canProbe: true };
  const { ONE_AUTH_JWKS_URL: url, ONE_AUTH_ISSUER: issuer, ONE_AUTH_AUDIENCE: audience } = env;
  if (!url || !issuer || !audience) return deny(401, "sign_in_not_configured");
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return deny(401, "one_auth_required");
  try {
    const { payload } = await jwtVerify(token, signingKeys(url), {
      issuer, audience, algorithms: ["RS256", "ES256"], requiredClaims: ["exp", "sub"],
    });
    const { tenant_id: tenantId, workspace_id: workspaceId, runtime_profile: profile, sub } = payload;
    if (payload.profile_verified !== true || payload.preview === true ||
        (profile !== "external" && profile !== "customer_zero") ||
        !identifier(sub) || !identifier(tenantId) || !identifier(workspaceId)) {
      return deny(403, "runtime_scope_required");
    }
    const raw = payload.scope ?? payload.scp;
    const grants = typeof raw === "string" ? raw.split(/\s+/) : Array.isArray(raw) ? raw : [];
    if (!grants.includes("service-management.read")) return deny(403, "insufficient_scope");
    // Infrastructure and provider credentials belong to the configured operator workspace.
    const allows = (action: Permission) => tenantId === env.OPERATOR_TENANT_ID && workspaceId === env.OPERATOR_WORKSPACE_ID &&
      grants.includes("service-management." + action);
    if (permission && !allows(permission)) return deny(403, "insufficient_scope");
    // Keep audit attribution on the person even when the connection belongs to an organization.
    return { reason: null, canProbe: allows("probe"), principal: { authenticated: true, profileVerified: true, profile, tenantId, workspaceId, subjectType: "user", subjectId: sub } };
  } catch (error) {
    const code = (error as {code?: string}).code;
    if (code === "ERR_JWKS_TIMEOUT" || code === "ERR_JWKS_INVALID" || error instanceof TypeError ||
        (error instanceof Error && error.message === "invalid_jwks_url")) return deny(503, "identity_unavailable");
    return deny(401, "one_auth_token_invalid");
  }
}
