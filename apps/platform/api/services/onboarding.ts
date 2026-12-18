import { createHash } from "node:crypto";
import type { OnboardingInput, OnboardingPlan } from "../../contracts/platform";
import { resolveOneAuthPrincipal } from "./one-auth";
import type { OnboardingProvisioningContext, OnboardingProvisioningReadback } from "./onboarding-provisioning";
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
    runtimeProfileVerified: Boolean(principal && principal.tenantId === scope.tenantId && principal.workspaceId === scope.workspaceId), createdAt: new Date().toISOString(),
    note: principal && principal.tenantId === scope.tenantId && principal.workspaceId === scope.workspaceId ? "Signed identity scope matches the frozen plan. Current membership and execution authority are still required." : "Preview plan only. Requested profile is not verified identity or authority. One Auth and Platform provisioning are required before workspace creation.",
  };
  await getStore().put(plan);
  return plan;
}

/** Provisioning is verified only from a fresh readback of the owner membership, profile and provisioning record. */
export async function getOnboardingReadiness(planHash: string, onboarding?: OnboardingProvisioningContext) {
  const plan = await getStore().get(planHash);
  if (!plan) return { state: "plan_not_found" as const, planHash, checks: [] };
  let readback: OnboardingProvisioningReadback | undefined;
  if (onboarding) {
    try { readback = await onboarding.provisioner.readback(plan); } catch { readback = { state: "unavailable" }; }
  }
  const provisioned = readback?.state === "verified";
  return {
    state: "readiness_required" as const, planHash, provisioned,
    checks: [
      { id: "identity", label: "Identity and profile verified", state: plan.runtimeProfileVerified ? "verified" : "required" },
      { id: "scope", label: "Organization and workspace scope frozen", state: "declared" },
      { id: "discovery", label: "Compile-time profile binding resolved", state: "verified" },
      { id: "runtime", label: "Runtime binding evidence satisfied", state: "required" },
      { id: "provisioning", label: "Platform workspace provisioned", state: !readback ? "not_configured" : provisioned ? "verified" : readback.state === "unavailable" ? "unavailable" : "required" },
      { id: "readback", label: "Independent provisioning readback reconciled", state: provisioned ? "observed" : "not_observed" },
    ],
  };
}

export async function provisionOnboarding(planHash: string, request: Request, onboarding?: OnboardingProvisioningContext) {
  const plan = await getStore().get(planHash);
  if (!plan) return { state: "plan_not_found" as const, planHash, provisioned: false };
  const { principal, identity, reason } = await resolveOneAuthPrincipal(request);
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
  // A global provisioning URL is not a human decision over an authorized binding.
  // Without the Platform database adapter, provisioning stays unavailable.
  if (!onboarding) return { state: "unavailable" as const, planHash, provisioned: false, reason: "onboarding_execution_authority_unconfigured" };
  // Only a person's own interactive session bootstraps an owner. The token
  // contract has no session-kind claim, so an organization- or delegated-
  // subject binding is treated as non-interactive and refused.
  if (!identity || principal.subjectType !== "user" || principal.subjectId !== identity.principalId) {
    return { state: "forbidden" as const, status: 403 as const, planHash, provisioned: false, reason: "interactive_human_required" };
  }
  return onboarding.provisioner.provision({ request, plan: { ...plan, ...scope }, identity, schema: onboarding.schema });
}
