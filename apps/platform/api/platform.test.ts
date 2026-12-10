import { describe, expect, it } from "vitest";
import { evaluateRuntimeBinding } from "../contracts/marketplace-bindings/runtime-binding.mjs";
import type { OnboardingInput, RuntimeProfile } from "../contracts/platform";
import { getCompiledIndex, getCompiledListing, getCompiledProfile } from "./services/marketplace";
import { oneAuthConfiguration } from "./services/one-auth";
import { freezeOnboardingPlan, getOnboardingReadiness, provisionOnboarding } from "./services/onboarding";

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

describe("One Auth and onboarding", () => {
  it("does not infer configured identity", () => { expect(oneAuthConfiguration().configured).toBe(false) });
  it("freezes a plan without reporting provisioning", async () => {
    const request = new Request("http://localhost/api/trpc/platform.onboarding.plan", { method: "POST" });
    const plan = await freezeOnboardingPlan(input, request);
    expect(plan.state).toBe("plan_frozen");
    expect(plan.planHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(plan.provisioned).toBe(false);
    expect(plan.runtimeProfileVerified).toBe(false);
    expect((await getOnboardingReadiness(plan.planHash)).checks.some(check => check.id === "readback" && check.state === "not_observed")).toBe(true);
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
