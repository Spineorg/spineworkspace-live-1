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

/**
 * Sign-in is not configured yet. The fixed development principal exists only when ENVIRONMENT is exactly
 * "development"; everywhere else there is no principal, and routes that need one answer authorization_required.
 */
export function resolvePrincipal(_request: Request, env: Env): { principal: RuntimePrincipal | null; reason: string | null } {
  if (env.ENVIRONMENT === "development") return { principal: developmentPrincipal, reason: null };
  return { principal: null, reason: "sign_in_not_configured" };
}
