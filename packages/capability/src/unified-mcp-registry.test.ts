import { describe, expect, it } from "vitest";
import {
  REGISTRY_CATEGORIES,
  UNIFIED_MCP_REGISTRY_CATALOG,
  UnifiedMcpRegistry,
} from "./unified-mcp-registry";

describe("UnifiedMcpRegistry (Phase 3.3)", () => {
  const registry = new UnifiedMcpRegistry();

  it("separates Profile 1 (Dev) from Profile 2 (Runtime) capabilities", () => {
    const devEntries = registry.discover({ profile: "dev" });
    const runtimeEntries = registry.discover({ profile: "runtime" });

    expect(devEntries.length).toBeGreaterThanOrEqual(2);
    expect(runtimeEntries.length).toBeGreaterThanOrEqual(15);
    expect(devEntries.every((e) => e.profile === "dev")).toBe(true);
    expect(runtimeEntries.every((e) => e.profile === "runtime")).toBe(true);

    const deniedDevInRuntime = registry.resolve("dev.repo.discover", { profile: "runtime" });
    expect(deniedDevInRuntime.found).toBe(true);
    expect(deniedDevInRuntime.authorized).toBe(false);
  });

  it("filters capabilities by Adaptive Spine entity types and domain", () => {
    const csEntries = registry.discover({
      profile: "runtime",
      domain: "customer-success",
      activeEntityTypes: ["account", "signal", "work_item", "decision", "policy"],
    });
    const ids = csEntries.map((e) => e.id);
    expect(ids).toContain("account.context.get");
    expect(ids).toContain("account.health.get");
    expect(ids).toContain("account.success_plan.get");
    expect(ids).toContain("governance.approvals.list");

    const withoutSignal = registry.resolve("account.health.get", {
      profile: "runtime",
      activeEntityTypes: ["account"],
    });
    expect(withoutSignal.authorized).toBe(false);
    expect(withoutSignal.reason).toContain("signal");
  });

  it("covers the core 12 registry categories taxonomy cleanly", () => {
    expect(REGISTRY_CATEGORIES).toHaveLength(12);
    expect(UNIFIED_MCP_REGISTRY_CATALOG.some((e) => e.id === "schema.adaptive.get")).toBe(true);
    expect(UNIFIED_MCP_REGISTRY_CATALOG.some((e) => e.id === "mcp.pool.list")).toBe(true);
  });

  it("enforces Profile 1 (Dev) operator authorization and blocks Profile 1 leakage into Profile 2 (Runtime)", () => {
    const runtimeAdmin = registry.discover({ profile: "runtime", role: "admin" });
    expect(runtimeAdmin.some((e) => e.profile === "dev")).toBe(false);
    expect(runtimeAdmin.map((e) => e.id)).not.toContain("dev.repo.discover");
    expect(runtimeAdmin.map((e) => e.id)).not.toContain("dev.deploy.inspect");

    const runtimeOperatorBlocked = registry.resolve("dev.repo.discover", {
      profile: "runtime",
      role: "operator",
    });
    expect(runtimeOperatorBlocked.authorized).toBe(false);
    expect(runtimeOperatorBlocked.reason).toContain("Profile mismatch");

    const nonOperatorDevBlocked = registry.resolve("dev.deploy.inspect", {
      profile: "dev",
      role: "member",
    });
    expect(nonOperatorDevBlocked.authorized).toBe(false);
    expect(nonOperatorDevBlocked.reason).toContain("not permitted");

    const operatorDevAllowed = registry.resolve("dev.deploy.inspect", {
      profile: "dev",
      role: "operator",
    });
    expect(operatorDevAllowed.authorized).toBe(true);
    expect(operatorDevAllowed.route).toBe("mcp_pool");
  });

  it("filters capabilities by Two-Phase Adaptive Spine entity evolution and role approval gates", () => {
    const baseSpineEntities = [
      "account",
      "contact",
      "conversation",
      "decision",
      "document",
      "meeting",
      "memory",
      "policy",
      "signal",
      "task",
      "work_item",
    ];
    const tenantABase = registry.discover({
      profile: "runtime",
      activeEntityTypes: ["account", "memory", "work_item"],
    });
    expect(tenantABase.map((e) => e.id)).toEqual(
      expect.arrayContaining([
        "account.context.get",
        "integration.list",
        "connector.catalog.list",
        "mcp.pool.list",
        "schema.adaptive.get",
        "schema.adaptive.propagate",
      ])
    );
    expect(tenantABase.map((e) => e.id)).not.toContain("account.health.get");

    const tenantBAdapted = registry.discover({
      profile: "runtime",
      activeEntityTypes: [...baseSpineEntities, "deal", "subscription", "ticket", "invoice"],
    });
    expect(tenantBAdapted.map((e) => e.id)).toContain("account.health.get");
    expect(tenantBAdapted.map((e) => e.id)).toContain("governance.approvals.decide");

    const memberPropagate = registry.resolve("schema.adaptive.propagate", {
      profile: "runtime",
      role: "member",
    });
    expect(memberPropagate.authorized).toBe(false);

    const adminPropagate = registry.resolve("schema.adaptive.propagate", {
      profile: "runtime",
      role: "admin",
    });
    expect(adminPropagate.authorized).toBe(true);
    expect(adminPropagate.entry?.requiresApproval).toBe(true);
  });
});
