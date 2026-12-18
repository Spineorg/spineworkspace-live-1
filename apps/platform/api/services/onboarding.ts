import { createHash } from "node:crypto";
import type { OnboardingInput, OnboardingPlan } from "../../contracts/platform";
import { resolveOneAuthPrincipal } from "./one-auth";
import { scopeIdentifier, type OnboardingProvisioningContext, type OnboardingProvisioningReadback } from "./onboarding-provisioning";
import { createOnboardingStore, type OnboardingStore, type TenantWorkspaceScope } from "./onboarding-store";

let store: OnboardingStore | undefined;
function getStore() {
  store ??= createOnboardingStore();
  return store;
}
type ScopeResolver = (organization: string, workspace: string) => Promise<TenantWorkspaceScope>;
type OneAuthResolution = Awaited<ReturnType<typeof resolveOneAuthPrincipal>>;

/** A plan that cannot be frozen for this request; the transport answers it as an HTTP error. */
export class OnboardingPlanRefusal extends Error {
  readonly status: 400 | 401 | 403 | 409 | 503;
  readonly reason: string;
  constructor(status: OnboardingPlanRefusal["status"], reason: string) {
    super(reason);
    this.name = "OnboardingPlanRefusal";
    this.status = status;
    this.reason = reason;
  }
}

export async function resolveOnboardingPlanScope(
  plan: OnboardingPlan,
  resolveScope: ScopeResolver = (organization, workspace) => getStore().resolveScope(organization, workspace),
): Promise<TenantWorkspaceScope> {
  if (plan.tenantId?.trim() && plan.workspaceId?.trim()) {
    return { tenantId: plan.tenantId, workspaceId: plan.workspaceId };
  }
  return resolveScope(plan.organization, plan.workspace);
}

/**
 * The tenant and workspace a plan is frozen under when the Platform PostgreSQL
 * database stores plans: exactly the verified One Auth token's tenant and
 * workspace claims, which the One Auth issuer mints (founder decision, 18
 * December 2026). A request without a verified principal, or with a token
 * that does not carry both claims, is refused; names never stand in.
 */
function issuedScope({ principal, reason }: OneAuthResolution): TenantWorkspaceScope {
  if (!principal) {
    if (reason === "one_auth_not_configured") throw new OnboardingPlanRefusal(503, reason);
    // A verified token that does not carry the tenant and workspace claims.
    if (reason === "runtime_scope_required") throw new OnboardingPlanRefusal(403, "onboarding_scope_not_issued");
    if (!reason || reason === "one_auth_required" || reason === "one_auth_token_invalid") throw new OnboardingPlanRefusal(401, reason ?? "one_auth_required");
    throw new OnboardingPlanRefusal(403, reason);
  }
  const { tenantId, workspaceId } = principal;
  if (!tenantId || !workspaceId) throw new OnboardingPlanRefusal(403, "onboarding_scope_not_issued");
  if (!scopeIdentifier(tenantId) || !scopeIdentifier(workspaceId)) throw new OnboardingPlanRefusal(400, "onboarding_scope_invalid");
  return { tenantId, workspaceId };
}

export async function freezeOnboardingPlan(input: OnboardingInput, request: Request): Promise<OnboardingPlan> {
  const identity = await resolveOneAuthPrincipal(request);
  const { principal } = identity;
  const plans = getStore();
  // With the token as the scope source, organization and workspace names stay plan data.
  const scope = plans.scopeSource === "token" ? issuedScope(identity) : await plans.resolveScope(input.organization, input.workspace);
  const normalized = { ...input, ...scope, requestedProfile: principal?.profile ?? input.requestedProfile };
  const planHash = `sha256:${createHash("sha256").update(JSON.stringify({ version: "spine-onboarding-plan.v1", ...normalized })).digest("hex")}`;
  const plan: OnboardingPlan = {
    ...normalized, version: "spine-onboarding-plan.v1", planHash, state: "plan_frozen", provisioned: false,
    runtimeProfileVerified: Boolean(principal && principal.tenantId === scope.tenantId && principal.workspaceId === scope.workspaceId), createdAt: new Date().toISOString(),
    note: principal && principal.tenantId === scope.tenantId && principal.workspaceId === scope.workspaceId ? "Signed identity scope matches the frozen plan. Current membership and execution authority are still required." : "Preview plan only. Requested profile is not verified identity or authority. One Auth and Platform provisioning are required before workspace creation.",
  };
  try {
    await getStore().put(plan);
  } catch (error) {
    if (error instanceof Error && error.message === "onboarding_plan_scope_conflict") throw new OnboardingPlanRefusal(409, error.message);
    throw error;
  }
  return plan;
}

/** True only for a verified One Auth principal whose token carries the plan's tenant and workspace. */
async function holdsPlanScope(plan: OnboardingPlan, request: Request) {
  const { principal } = await resolveOneAuthPrincipal(request);
  if (!principal?.tenantId || !principal.workspaceId) return false;
  try {
    const scope = await resolveOnboardingPlanScope(plan);
    return principal.tenantId === scope.tenantId && principal.workspaceId === scope.workspaceId;
  } catch {
    return false;
  }
}

/**
 * Readiness is public and keyed only by plan hash. Provisioning state and its
 * readback are shown only to the workspace's own signed-in principal: a
 * verified One Auth token carrying the plan's tenant and workspace. The
 * legacy preview can show generic plan checks. Provisioning is verified only
 * from a fresh readback of the owner membership, profile and provisioning record.
 */
export async function getOnboardingReadiness(planHash: string, request: Request, onboarding?: OnboardingProvisioningContext) {
  const plans = getStore();
  const plan = await plans.get(planHash);
  if (!plan) return { state: "plan_not_found" as const, planHash, checks: [] };
  const declared = [
    { id: "scope", label: "Organization and workspace scope frozen", state: "declared" },
    { id: "discovery", label: "Compile-time profile binding resolved", state: "verified" },
    { id: "runtime", label: "Runtime binding evidence satisfied", state: "required" },
  ];
  if (!(await holdsPlanScope(plan, request))) {
    if (plans.scopeSource === "token") return { state: "plan_not_found" as const, planHash, checks: [] };
    return { state: "readiness_required" as const, planHash, view: "plan" as const, checks: [{ id: "identity", label: "Identity and profile verified", state: "required" }, ...declared] };
  }
  let readback: OnboardingProvisioningReadback | undefined;
  if (onboarding) {
    try { readback = await onboarding.provisioner.readback(plan); } catch { readback = { state: "unavailable" }; }
  }
  const provisioned = readback?.state === "verified";
  return {
    state: "readiness_required" as const, planHash, view: "workspace" as const, provisioned,
    checks: [
      { id: "identity", label: "Identity and profile verified", state: plan.runtimeProfileVerified ? "verified" : "required" },
      ...declared,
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
