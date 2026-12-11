import { describe, expect, it } from "vitest";

import { chooseRoute, getConfigPath, getConfigString } from "./config-path.ts";
import { findPlatformConfigRoot, resolvePlatformConfiguration } from "./platform-config.ts";

describe("config-path", () => {
  it("getConfigPath reads nested infra wiring", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "test",
      configRoot: findPlatformConfigRoot(),
    });
    expect(getConfigString(effective, "infra_tool_wiring.relational.adapter")).toBe("neon");
  });

  it("chooseRoute picks first matching handler", () => {
    const rules = [
      { match: "/api/govern/**", handler: "govern" },
      { match: "/api/projections/**", handler: "projection_authority" },
      { match: "/api/**", handler: "api" },
    ];
    expect(chooseRoute("/api/projections/entity-360/acct", rules)?.handler).toBe("projection_authority");
    expect(chooseRoute("/api/govern/submit", rules)?.handler).toBe("govern");
  });

  it("getConfigPath returns undefined for missing path", () => {
    expect(getConfigPath({}, "a.b.c")).toBeUndefined();
  });
});
