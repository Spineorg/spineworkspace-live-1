import { describe, expect, it } from "vitest";

import {
  GOVERNED_WORKBENCH_CAPABILITY_IDS,
  canDispatchViaGovernedChain,
  deriveWorkspaceId,
} from "@spineworkspace/capability";

describe("workbench-governed-dispatch helpers", () => {
  it("derives workspace id from tenant slug", () => {
    expect(deriveWorkspaceId({ tenantId: "ten_acme", userId: "u", role: "member" })).toBe(
      "wsp_acme"
    );
    expect(deriveWorkspaceId({ tenantId: "tenant-a", userId: "u", role: "member" })).toBe(
      "wsp_tenant-a"
    );
    expect(deriveWorkspaceId({ tenantId: "tenant-a", workspaceId: "wsp_revenue", userId: "u", role: "member" })).toBe("wsp_revenue");
  });

  it("registers governed workbench capabilities", () => {
    expect(GOVERNED_WORKBENCH_CAPABILITY_IDS.has("salesforce.account.update")).toBe(true);
    expect(GOVERNED_WORKBENCH_CAPABILITY_IDS.has("spine.proof.echo")).toBe(true);
    expect(GOVERNED_WORKBENCH_CAPABILITY_IDS.has("slack.message.send")).toBe(false);
  });

  it("maps every governed workbench capability to a semantic capability id", async () => {
    const { __test__ } = await import("./workbench-capabilities");
    for (const capabilityId of GOVERNED_WORKBENCH_CAPABILITY_IDS) {
      expect(__test__.WORKBENCH_SEMANTIC_CAPABILITY[capabilityId]).toBeTruthy();
    }
  });

  it("enables governed dispatch for governed capabilities when bindings exist", () => {
    const govern = { fetch: async () => new Response() };
    const hermes = { fetch: async () => new Response() };
    for (const capabilityId of ["salesforce.account.update", "spine.proof.echo"] as const) {
      expect(
        canDispatchViaGovernedChain(
          { GOVERN: govern, HERMES: hermes, SERVICE_SECRET: "sec" },
          capabilityId,
          "sec"
        )
      ).toBe(true);
    }
    expect(
      canDispatchViaGovernedChain(
        { GOVERN: govern, HERMES: hermes, SERVICE_SECRET: "sec" },
        "slack.message.send",
        "sec"
      )
    ).toBe(false);
    expect(
      canDispatchViaGovernedChain({ GOVERN: govern, HERMES: hermes }, "salesforce.account.update", "")
    ).toBe(false);
  });
});
