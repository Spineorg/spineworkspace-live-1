import { createRemoteJWKSet, jwtVerify } from "jose";
import type { RuntimePrincipal, RuntimeProfile } from "../../contracts/auth";
import { isRuntimeProfile } from "./marketplace";

export function oneAuthConfiguration() {
  const configured = Boolean(process.env.ONE_AUTH_JWKS_URL && process.env.ONE_AUTH_ISSUER && process.env.ONE_AUTH_AUDIENCE);
  return { configured, issuer: configured ? process.env.ONE_AUTH_ISSUER : null, audience: configured ? process.env.ONE_AUTH_AUDIENCE : null };
}

export async function resolveOneAuthPrincipal(request: Request): Promise<{ principal?: RuntimePrincipal; reason?: string }> {
  if (process.env.SERVICE_MANAGEMENT_PREVIEW === "1" && process.env.NODE_ENV !== "production" && request.headers.get("x-spine-preview-principal") === "tenant-test") {
    return { principal: { authenticated: true, profileVerified: true, profile: "development", tenantId: "tenant-test", workspaceId: "workspace-test", subjectType: "organization", subjectId: "tenant-test" } };
  }
  const config = oneAuthConfiguration();
  if (!config.configured) return { reason: "one_auth_not_configured" };
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return { reason: "one_auth_required" };
  try {
    const { payload } = await jwtVerify(authorization.slice(7), createRemoteJWKSet(new URL(process.env.ONE_AUTH_JWKS_URL!)), { issuer: process.env.ONE_AUTH_ISSUER, audience: process.env.ONE_AUTH_AUDIENCE });
    const profileClaim = String(payload.runtime_profile ?? "");
    if (!isRuntimeProfile(profileClaim)) return { reason: "runtime_profile_invalid" };
    const profile = profileClaim as RuntimeProfile;
    const tenantId = String(payload.tenant_id ?? "");
    const workspaceId = String(payload.workspace_id ?? "");
    const subjectId = String(payload.binding_subject_id ?? payload.sub ?? "");
    const subjectType = String(payload.binding_subject_type ?? "user");
    if (payload.profile_verified !== true) return { reason: "profile_membership_unverified" };
    if (!tenantId || !workspaceId || !subjectId || !["user", "organization"].includes(subjectType)) return { reason: "runtime_scope_required" };
    return { principal: { authenticated: true, profileVerified: true, profile, tenantId, workspaceId, subjectId, subjectType: subjectType as "user" | "organization" } };
  } catch {
    return { reason: "one_auth_token_invalid" };
  }
}
