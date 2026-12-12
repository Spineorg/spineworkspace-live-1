import { describe, expect, it } from "vitest";

import { buildSessionContext, lensProjectionFromCompiledConfig } from "./session-context";

describe("session-context", () => {
  it("orders identity host hint before compiled lens slice", () => {
    const ctx = buildSessionContext({
      principal: null,
      hostAdapter: "cursor",
      effectiveConfig: {
        status: "loaded",
        authority: "legacy",
        bundle: {
          config: {
            effective: {},
            deploymentVars: {},
            layers: [],
            lenses: { service: { label: "service", projectionId: "service", hostTemplate: "service" } },
          },
          provenance: {
            envConfigSha: "a",
            hostDiscoverySha: "b",
            effectiveConfigSha: "c",
            compilerVersion: "1",
            environment: "test",
          },
        },
      },
    });
    expect(ctx.hostAdapter).toBe("cursor");
    expect(lensProjectionFromCompiledConfig(ctx.effectiveConfig, "service")).toBe("service");
  });
});
