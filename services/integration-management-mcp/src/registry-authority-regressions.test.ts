import { describe, it, expect } from "vitest";
import { NeonCapabilityRegistryStore, type NeonSqlFunction } from "./capability-registry-store";
import worker from "./worker";
import { TOOL_CAPABILITIES } from "@spineworkspace/capability";
describe("registry authority regressions", () => {
  it("does not accept a forged service-binding header", async () => {
    const response = await worker.fetch(
      new Request("https://owner/api/v1/capability-registry/tools", {
        headers: { "cf-worker": "attacker" },
      }),
      { ENVIRONMENT: "production" }
    );
    expect(response.status).toBe(403);
  });
  it("does not enable discovered write effects mislabeled as reads", async () => {
    const writes: unknown[][] = [];
    const sql: NeonSqlFunction = async (strings, ...values) => {
      if (strings.join("").includes("INSERT INTO platform.tool_capabilities")) writes.push(values);
      return [];
    };
    const seed = TOOL_CAPABILITIES.find((t) => t.id === "hubspot.account.update@2");
    if (!seed) throw new Error("seed missing");
    await expect(
      new NeonCapabilityRegistryStore(sql).upsertTool(
        { ...seed, riskClass: "read" },
        {
          sourceKind: "iw-native",
          registrationOrigin: "discovered",
          reviewStatus: "pending",
        }
      )
    ).rejects.toThrow("tool_readback_conflict");
    expect(writes[0][12]).toBe(false);
  });
  it("scopes the route side of a capability-filtered binding join", async () => {
    let statement = "";
    const sql: NeonSqlFunction = async (strings) => {
      statement = strings.join("?");
      return [];
    };
    await new NeonCapabilityRegistryStore(sql).listBindings({
      tenantId: "a",
      workspaceId: "w",
      capabilityId: "crm.account.read",
    });
    expect(statement).toContain("r.tenant_id = b.tenant_id");
    expect(statement).toContain("r.workspace_id = b.workspace_id");
  });
});
