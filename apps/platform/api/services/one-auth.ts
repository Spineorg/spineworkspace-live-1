import { createRemoteJWKSet, jwtVerify } from "jose";
import type { RuntimePrincipal, RuntimeProfile } from "../../contracts/marketplace-bindings/runtime-binding.mjs";
import { isRuntimeProfile } from "./marketplace";

export type VerifiedOneAuthIdentity = {
  principalId: string; tenantId: string; workspaceId: string; credentialExpiresAt: number; issuer: string;
  claims: Readonly<Record<string, unknown>>;
}
const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value === value.trim();

export function oneAuthConfiguration() {
  const configured = Boolean(process.env.ONE_AUTH_JWKS_URL && process.env.ONE_AUTH_ISSUER && process.env.ONE_AUTH_AUDIENCE);
  return { configured, issuer: configured ? process.env.ONE_AUTH_ISSUER : null, audience: configured ? process.env.ONE_AUTH_AUDIENCE : null };
}

export async function resolveOneAuthPrincipal(request: Request): Promise<{ principal?: RuntimePrincipal; identity?: VerifiedOneAuthIdentity; reason?: string }> {
  const config = oneAuthConfiguration();
  if (!config.configured) return { reason: "one_auth_not_configured" };
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return { reason: "one_auth_required" };
  try {
    const { payload } = await jwtVerify(authorization.slice(7), createRemoteJWKSet(new URL(process.env.ONE_AUTH_JWKS_URL!)), { issuer: process.env.ONE_AUTH_ISSUER, audience: process.env.ONE_AUTH_AUDIENCE, requiredClaims: ["sub", "exp"] });
    const profileClaim = typeof payload.runtime_profile === "string" ? payload.runtime_profile : "";
    if (!isRuntimeProfile(profileClaim)) return { reason: "runtime_profile_invalid" };
    const profile = profileClaim as RuntimeProfile;
    const tenantId = payload.tenant_id;
    const workspaceId = payload.workspace_id;
    const subjectId = payload.binding_subject_id ?? payload.sub;
    const subjectType = payload.binding_subject_type ?? "user";
    if (payload.profile_verified !== true) return { reason: "profile_membership_unverified" };
    if (!nonempty(payload.sub) || typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp <= Date.now() / 1000 || !nonempty(tenantId) || !nonempty(workspaceId) || !nonempty(subjectId) || typeof subjectType !== "string" || !["user", "organization"].includes(subjectType)) return { reason: "runtime_scope_required" };
    return { principal: { authenticated: true, profileVerified: true, profile, tenantId, workspaceId, subjectId, subjectType: subjectType as "user" | "organization" }, identity: { principalId: payload.sub, tenantId, workspaceId, credentialExpiresAt: payload.exp, issuer: String(payload.iss), claims: Object.freeze({ ...payload }) } };
  } catch {
    return { reason: "one_auth_token_invalid" };
  }
}
