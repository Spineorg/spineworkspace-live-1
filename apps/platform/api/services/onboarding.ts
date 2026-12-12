import { createHash } from "node:crypto";
import type { OnboardingInput, OnboardingPlan } from "../../contracts/platform";
import { resolveOneAuthPrincipal } from "./one-auth";
import { createOnboardingStore, type OnboardingStore, type TenantWorkspaceScope } from "./onboarding-store";

let store: OnboardingStore | undefined;
function getStore() {
  store ??= createOnboardingStore();
  return store;
}
type ScopeResolver = (organization: string, workspace: string) => Promise<TenantWorkspaceScope>;

export async function resolveOnboardingPlanScope(
  plan: OnboardingPlan,
  resolveScope: ScopeResolver = (organization, workspace) => getStore().resolveScope(organization, workspace),
): Promise<TenantWorkspaceScope> {
  if (plan.tenantId?.trim() && plan.workspaceId?.trim()) {
    return { tenantId: plan.tenantId, workspaceId: plan.workspaceId };
  }
  return resolveScope(plan.organization, plan.workspace);
}

export async function freezeOnboardingPlan(input: OnboardingInput, request: Request): Promise<OnboardingPlan> {
  const { principal } = await resolveOneAuthPrincipal(request);
  const scope = await getStore().resolveScope(input.organization, input.workspace);
  const normalized = { ...input, ...scope, requestedProfile: principal?.profile ?? input.requestedProfile };
  const planHash = `sha256:${createHash("sha256").update(JSON.stringify({ version: "spine-onboarding-plan.v1", ...normalized })).digest("hex")}`;
  const plan: OnboardingPlan = {
    ...normalized, version: "spine-onboarding-plan.v1", planHash, state: "plan_frozen", provisioned: false,
    runtimeProfileVerified: Boolean(principal), createdAt: new Date().toISOString(),
    note: principal ? "Verified scope is frozen. Platform execution and independent readback are still required." : "Preview plan only. Requested profile is not verified identity or authority. One Auth and Platform provisioning are required before workspace creation.",
  };
  await getStore().put(plan);
  return plan;
}

export async function getOnboardingReadiness(planHash: string) {
  const plan = await getStore().get(planHash);
  if (!plan) return { state: "plan_not_found" as const, planHash, checks: [] };
  return {
    state: "readiness_required" as const, planHash, provisioned: false,
    checks: [
      { id: "identity", label: "Identity and profile verified", state: plan.runtimeProfileVerified ? "verified" : "required" },
      { id: "scope", label: "Organization and workspace scope frozen", state: "declared" },
      { id: "discovery", label: "Compile-time profile binding resolved", state: "verified" },
      { id: "runtime", label: "Runtime binding evidence satisfied", state: "required" },
      { id: "provisioning", label: "Platform workspace provisioned", state: "not_configured" },
      { id: "readback", label: "Independent provisioning readback reconciled", state: "not_observed" },
    ],
  };
}

export async function provisionOnboarding(planHash: string, request: Request) {
  const plan = await getStore().get(planHash);
  if (!plan) return { state: "plan_not_found" as const, planHash, provisioned: false };
  const { principal, reason } = await resolveOneAuthPrincipal(request);
  if (!principal) return { state: "authentication_required" as const, planHash, provisioned: false, reason: reason ?? "one_auth_required" };
  if (principal.profile !== plan.requestedProfile) return { state: "profile_scope_mismatch" as const, planHash, provisioned: false, reason: "onboarding_profile_changed" };
  let scope: TenantWorkspaceScope;
  try {
    scope = await resolveOnboardingPlanScope(plan);
  } catch {
    return { state: "unavailable" as const, planHash, provisioned: false, reason: "onboarding_scope_not_found" };
  }
  if (principal.tenantId !== scope.tenantId || principal.workspaceId !== scope.workspaceId) {
    return { state: "runtime_scope_mismatch" as const, planHash, provisioned: false, reason: "onboarding_scope_mismatch" };
  }
  const scopedPlan = { ...plan, ...scope };
  const provisioningUrl = process.env.PLATFORM_PROVISIONING_URL;
  if (!provisioningUrl) return { state: "unavailable" as const, planHash, provisioned: false, reason: "platform_provisioning_not_configured" };
  try {
    const response = await fetch(provisioningUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", authorization: request.headers.get("authorization") ?? "", "idempotency-key": plan.planHash, "x-spine-plan-hash": plan.planHash },
      body: JSON.stringify({ version: plan.version, plan: scopedPlan }), signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return { state: "failed" as const, planHash, provisioned: false, reason: "platform_provisioning_rejected", status: response.status };
    const execution = await response.json() as Record<string, unknown>;
    return { state: "executed_unverified" as const, planHash, provisioned: false, status: response.status, execution, readbackRequired: true, note: "A provisioning response is not a reconciled workspace. Independent readback remains required." };
  } catch {
    return { state: "unavailable" as const, planHash, provisioned: false, reason: "platform_provisioning_request_failed" };
  }
}
