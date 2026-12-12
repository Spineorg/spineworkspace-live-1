import { describe, expect, it } from "vitest";
import { createOnboardingStore } from "./services/onboarding-store.ts";
import { resolveOnboardingPlanScope } from "./services/onboarding.ts";
import type { OnboardingPlan } from "../contracts/platform";

const plan: OnboardingPlan = {
  tenantId: "tenant-acme-test", workspaceId: "workspace-revenue",
  organization: "Acme Test", businessModel: "product", industry: "Technology", role: "Founder / Executive",
  workspace: "Revenue", environment: "Production", operatingProfile: "Business Operations", focus: "Platform Control Plane", requestedProfile: "external",
  objectives: [{ id: "grr", label: "Gross revenue retention", target: "95%" }], applications: ["salesforce"], entryIntent: "platform",
  version: "spine-onboarding-plan.v1", planHash: "sha256:test-plan", state: "plan_frozen", provisioned: false,
  runtimeProfileVerified: false, createdAt: "2026-12-10T00:00:00Z", note: "Test plan",
};

describe("onboarding persistence", () => {
  it("preserves the same planHash and frozen plan on repeated writes", async () => {
    const store = createOnboardingStore();
    await store.put(plan);
    await store.put(plan);
    const stored = await store.get(plan.planHash);
    expect(stored?.planHash).toBe(plan.planHash);
    expect(stored?.state).toBe("plan_frozen");
    expect(stored?.provisioned).toBe(false);
    expect(store.kind).toBe("memory");
  });

  it("returns null for an unknown plan", async () => {
    const store = createOnboardingStore();
    expect(await store.get("sha256:missing")).toBeNull();
  });

  it("resolves display names to canonical tenant and workspace IDs", async () => {
    const store = createOnboardingStore();
    expect(await store.resolveScope("Acme Test", "Revenue")).toEqual({ tenantId: "tenant-acme-test", workspaceId: "workspace-revenue" });
    expect(await store.resolveScope("Acme", "Revenue")).toEqual({ tenantId: "tenant-development", workspaceId: "workspace-development" });
    expect(await store.resolveScope("Spine InnovTech Private Limited", "workspace-customer-zero")).toEqual({ tenantId: "iw-customer-zero", workspaceId: "workspace-customer-zero" });
    expect(await store.resolveScope("iw-customer-zero", "workspace-customer-zero")).toEqual({ tenantId: "iw-customer-zero", workspaceId: "workspace-customer-zero" });
  });

  it("uses frozen scope IDs without resolving them again", async () => {
    let resolutions = 0;
    const scope = await resolveOnboardingPlanScope(plan, async () => {
      resolutions += 1;
      return { tenantId: "tenant-other", workspaceId: "workspace-other" };
    });
    expect(scope).toEqual({ tenantId: plan.tenantId, workspaceId: plan.workspaceId });
    expect(resolutions).toBe(0);
  });

  it("resolves legacy plans without mutating the frozen record", async () => {
    const legacy = { ...plan } as OnboardingPlan;
    delete (legacy as Partial<OnboardingPlan>).tenantId;
    delete (legacy as Partial<OnboardingPlan>).workspaceId;
    let resolutions = 0;
    const scope = await resolveOnboardingPlanScope(legacy, async (organization, workspace) => {
      resolutions += 1;
      expect(organization).toBe(plan.organization);
      expect(workspace).toBe(plan.workspace);
      return { tenantId: plan.tenantId, workspaceId: plan.workspaceId };
    });
    expect(scope).toEqual({ tenantId: "tenant-acme-test", workspaceId: "workspace-revenue" });
    expect(resolutions).toBe(1);
    expect(legacy.planHash).toBe(plan.planHash);
    expect("tenantId" in legacy).toBe(false);
    expect("workspaceId" in legacy).toBe(false);
  });
});
