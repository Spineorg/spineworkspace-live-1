import { describe, expect, it } from "vitest";
import { evaluateRuntimeBinding } from "../contracts/marketplace-bindings/runtime-binding.mjs";
import type { OnboardingInput, RuntimeProfile } from "../contracts/platform";
import { getCompiledIndex, getCompiledListing, getCompiledProfile } from "./services/marketplace";
import { oneAuthConfiguration } from "./services/one-auth";
import { freezeOnboardingPlan, getOnboardingReadiness, provisionOnboarding } from "./services/onboarding";
import { approveGovernedAction, prepareGovernedAction, resolvePersistedBinding } from "./services/governed-execution";
import { resetGovernedExecutionPreview } from "../../../packages/database/src/governed-execution";
import { resetOrganizationMemoryPreview } from "../../../packages/database/src/organization-memory";

const principal = (profile: RuntimeProfile) => ({ authenticated: true, profileVerified: true, profile, tenantId: "tenant-test", workspaceId: "workspace-test", subjectType: "organization" as const, subjectId: "tenant-test" });
const input: OnboardingInput = {
  organization: "Acme Test", businessModel: "product", industry: "Technology", role: "Founder / Executive",
  workspace: "Revenue", environment: "Production", operatingProfile: "Business Operations", focus: "Platform Control Plane", requestedProfile: "external",
  objectives: [{ id: "grr", label: "Gross revenue retention", target: "95%" }],
  applications: ["salesforce", "stripe"], entryIntent: "platform",
};

describe("compiled bindings", () => {
  it("pins one revision and preserves separate profiles", () => {
    const index = getCompiledIndex();
    expect(index.source.revision).toBe("f280b53e8f77b9182da70d585d5a7b2fe9825506");
    expect(index.profiles.map(item => item.profile)).toEqual(["development", "customer_zero", "external"]);
    expect(index.profiles.map(item => item.discoverable)).toEqual([1083, 1082, 1082]);
    expect(index.profiles.every(item => item.installableByCurrentEvidence === 0)).toBe(true);
  });
  it("keeps operator infrastructure inside Development", () => {
    expect(getCompiledListing("development", "tenant-mcp-pool")?.id).toBe("tenant-mcp-pool");
    expect(getCompiledListing("customer_zero", "tenant-mcp-pool")).toBeNull();
    expect(getCompiledListing("external", "tenant-mcp-pool")).toBeNull();
  });
  it("does not turn current evidence into installation or execution grants", () => {
    for (const profile of ["development", "customer_zero", "external"] as RuntimeProfile[]) {
      const binding = getCompiledProfile(profile);
      expect(binding.authority.installationGranted).toBe(false);
      expect(binding.authority.executionGranted).toBe(false);
      const result = evaluateRuntimeBinding({ listing: getCompiledListing(profile, "salesforce")!, principal: principal(profile) });
      expect(result.installationEligible).toBe(false);
      expect(result.bound).toBe(false);
      expect(result.execution.eligible).toBe(false);
    }
  });
});

describe("runtime binding resolution", () => {
  it("links a persisted tenant binding and valid approval into execution eligibility", async () => {
    resetGovernedExecutionPreview()
    resetOrganizationMemoryPreview()
    process.env.GOVERNED_EXECUTION_PREVIEW = '1'
    process.env.GOVERNED_EXECUTION_PERSISTENCE = 'memory'
    process.env.ORGANIZATION_MEMORY_PREVIEW = '1'
    process.env.ORGANIZATION_MEMORY_PERSISTENCE = 'memory'
    const scopedPrincipal = { ...principal('external'), tenantId: 'tenant-development', workspaceId: 'workspace-development', subjectId: 'tenant-development' }
    const prepared = await prepareGovernedAction({ tenantId: scopedPrincipal.tenantId, workspaceId: scopedPrincipal.workspaceId, bindingId: 'conn_salesforce_revenue', operation: 'connector.binding.suspend', payload: { intent: 'Suspend binding', accountId: 'bor_account_0184' }, expectedState: { state: 'suspended' }, createdBy: scopedPrincipal.subjectId, intent: 'Suspend binding' })
    await approveGovernedAction(scopedPrincipal, prepared.plan.planHash, 'Reviewed and approved', scopedPrincipal.subjectId)
    const { binding, approval } = await resolvePersistedBinding(scopedPrincipal, 'salesforce')
    const evaluation = evaluateRuntimeBinding({ listing: getCompiledListing('external', 'salesforce')!, principal: scopedPrincipal, binding, approval })
    expect(evaluation.bound).toBe(true)
    expect(evaluation.installationEligible).toBe(true)
    expect(evaluation.execution.eligible).toBe(true)
    expect(evaluation.execution.state).toBe('eligible_for_governed_dispatch')
  })

  it("does not link a binding outside the principal tenant", async () => {
    const scopedPrincipal = { ...principal('external'), tenantId: 'tenant-other' }
    const { binding, approval } = await resolvePersistedBinding(scopedPrincipal, 'salesforce')
    expect(binding).toBeUndefined()
    expect(approval).toBeUndefined()
    const evaluation = evaluateRuntimeBinding({ listing: getCompiledListing('external', 'salesforce')!, principal: scopedPrincipal, binding, approval })
    expect(evaluation.bound).toBe(false)
    expect(evaluation.execution.eligible).toBe(false)
  })
})

describe("One Auth and onboarding", () => {
  it("does not infer configured identity", () => { expect(oneAuthConfiguration().configured).toBe(false) });
  it("freezes a plan without reporting provisioning", async () => {
    const request = new Request("http://localhost/api/trpc/platform.onboarding.plan", { method: "POST" });
    const plan = await freezeOnboardingPlan(input, request);
    expect(plan.state).toBe("plan_frozen");
    expect(plan.planHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(plan.provisioned).toBe(false);
    expect(plan.runtimeProfileVerified).toBe(false);
    expect(plan.tenantId).toBe("tenant-acme-test");
    expect(plan.workspaceId).toBe("workspace-revenue");
    // Without a verified principal of the plan's workspace, readiness shows the plan view only.
    const readiness = await getOnboardingReadiness(plan.planHash, request);
    expect(readiness).toMatchObject({ state: "readiness_required", view: "plan" });
    expect(readiness).not.toHaveProperty("provisioned");
    expect(readiness.checks.map(check => check.id)).toEqual(["identity", "scope", "discovery", "runtime"]);
  });
  it("refuses real provisioning without One Auth", async () => {
    const request = new Request("http://localhost/api/trpc/platform.onboarding.provision", { method: "POST" });
    const plan = await freezeOnboardingPlan({ ...input, organization: "Acme Provisioning Test" }, request);
    const result = await provisionOnboarding(plan.planHash, request);
    expect(result.provisioned).toBe(false);
    expect(result.state).toBe("authentication_required");
    expect("reason" in result && result.reason).toBe("one_auth_not_configured");
  });
});
