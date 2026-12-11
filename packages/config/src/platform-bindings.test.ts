import { describe, expect, it } from "vitest";

import { findPlatformConfigRoot, resolvePlatformConfiguration, toDeploymentEnvVars } from "./platform-config.ts";

describe("platform-bindings.yaml", () => {
  it("resolves prod gateway and MCP URLs from host templates", () => {
    const resolved = resolvePlatformConfiguration({ spineEnv: "prod", deployment: "cloudflare-prod" });
    const deployment = resolved.effective.deployment as { wranglerEnv?: string };
    expect(deployment.wranglerEnv).toBe("prod");
    const bindings = resolved.effective.bindings as { resolved: Record<string, string> };
    expect(bindings.resolved.gateway_url).toBe("https://gateway.spineworkspace.com");
    expect(bindings.resolved.mcp_url).toBe("https://mcp.spineworkspace.com");
    expect(bindings.resolved.auth_url).toBe("https://auth.spineworkspace.com");
  });

  it("maps bindings to deployment env vars", () => {
    const resolved = resolvePlatformConfiguration({ spineEnv: "test", deployment: "cloudflare-test" });
    const vars = toDeploymentEnvVars(resolved);
    expect(vars.GATEWAY_URL).toMatch(/^https:\/\/gateway\.test\.spineworkspace\.com/);
    expect(vars.MCP_GATEWAY_URL).toMatch(/^https:\/\/mcp\.test\.spineworkspace\.com/);
    expect(vars.AGENT_GATEWAY_URL).toBe(vars.MCP_GATEWAY_URL);
    expect(vars.PLATFORM_ORIGIN).toMatch(/^https:\/\/platform\.test\.spineworkspace\.com/);
    expect(vars.WEB_APP_URL).toMatch(/^https:\/\/app\.test\.spineworkspace\.com/);
    expect(vars.PLATFORM_ORIGIN).not.toBe(vars.WEB_APP_URL);
    expect(vars.NEXT_PUBLIC_PLATFORM_ORIGIN).toBe(vars.PLATFORM_ORIGIN);
  });

  it("uses localhost gateway when SPINE_LOCAL_DEV is set for local env", () => {
    const prev = process.env.SPINE_LOCAL_DEV;
    process.env.SPINE_LOCAL_DEV = "true";
    try {
      const resolved = resolvePlatformConfiguration({ spineEnv: "local", deployment: "local" });
      const bindings = resolved.effective.bindings as { resolved: Record<string, string> };
      expect(bindings.resolved.gateway_url).toBe("http://localhost:8786");
    } finally {
      if (prev === undefined) delete process.env.SPINE_LOCAL_DEV;
      else process.env.SPINE_LOCAL_DEV = prev;
    }
  });

  it("includes environment picker entries", () => {
    const resolved = resolvePlatformConfiguration({ spineEnv: "prod", deployment: "cloudflare-prod" });
    const picker = (resolved.effective.bindings as { environmentPicker: { spine_env: string }[] })
      .environmentPicker;
    expect(picker.some((e) => e.spine_env === "prod")).toBe(true);
    expect(picker.some((e) => e.spine_env === "local")).toBe(true);
  });

  it("merges public site URLs for the picker public_sites_env", () => {
    const root = findPlatformConfigRoot();
    expect(root).toBeTruthy();
    const resolved = resolvePlatformConfiguration({ spineEnv: "prod", deployment: "cloudflare-prod", configRoot: root });
    const publicSites = (resolved.effective.bindings as { publicSites: { spine_workspace_apex: string } })
      .publicSites;
    expect(publicSites.spine_workspace_apex).toBe("https://spineworkspace.com");
  });
});
