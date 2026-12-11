import { describe, expect, it } from "vitest";

import { listStrictDeploymentEnvKeys, loadPlatformBindingsDocument } from "./platform-bindings.ts";
import { findPlatformConfigRoot, resolvePlatformConfiguration, toDeploymentEnvVars } from "./platform-config.ts";

const PROD_GATEWAY_HOST = "gateway.spineworkspace.com";

function assertNonProdHost(url: string, deploySegment: string): void {
  expect(url).not.toContain(`https://${PROD_GATEWAY_HOST}`);
  expect(url).toContain(`.${deploySegment}.`);
}

describe("strict deployment env closure", () => {
  it("toDeploymentEnvVars emits every key required for strict compiled URL boot", () => {
    const root = findPlatformConfigRoot();
    const doc = loadPlatformBindingsDocument(root);
    const required = listStrictDeploymentEnvKeys(doc.deployment_env_map ?? {});

    for (const spineEnv of ["test", "uat", "prod"] as const) {
      const deployment =
        spineEnv === "test"
          ? "cloudflare-test"
          : spineEnv === "uat"
            ? "cloudflare-uat"
            : "cloudflare-prod";
      const resolved = resolvePlatformConfiguration({ spineEnv, deployment, configRoot: root });
      const vars = toDeploymentEnvVars(resolved);
      for (const key of required) {
        expect(vars[key], `${spineEnv} missing ${key}`).toBeTruthy();
      }
    }
  });

  it("test and uat compiler output never uses bare production gateway hosts", () => {
    const cases = [
      { spineEnv: "test", deployment: "cloudflare-test", segment: "test" },
      { spineEnv: "uat", deployment: "cloudflare-uat", segment: "uat" },
    ] as const;

    for (const { spineEnv, deployment, segment } of cases) {
      const resolved = resolvePlatformConfiguration({ spineEnv, deployment });
      const vars = toDeploymentEnvVars(resolved);
      assertNonProdHost(vars.GATEWAY_URL, segment);
      assertNonProdHost(vars.MCP_GATEWAY_URL, segment);
      assertNonProdHost(vars.WEB_APP_URL, segment);
      assertNonProdHost(vars.PLATFORM_ORIGIN, segment);
      expect(vars.WEB_APP_URL).not.toBe(vars.PLATFORM_ORIGIN);
    }
  });

  it("platform origin is independent from web app URL in all spine envs", () => {
    for (const spineEnv of ["test", "uat", "prod", "dev"] as const) {
      const deployment =
        spineEnv === "test"
          ? "cloudflare-test"
          : spineEnv === "uat"
            ? "cloudflare-uat"
            : spineEnv === "prod"
              ? "cloudflare-prod"
              : "local";
      const resolved = resolvePlatformConfiguration({ spineEnv, deployment });
      const bindings = resolved.effective.bindings as { resolved: Record<string, string> };
      expect(bindings.resolved.platform_url).toMatch(/^https:\/\/platform\./);
      expect(bindings.resolved.web_url).toMatch(/^https:\/\/app\./);
      expect(bindings.resolved.platform_url).not.toBe(bindings.resolved.web_url);
    }
  });

  it("bindingsToDeploymentEnvVars mirrors platform and MCP into NEXT_PUBLIC_*", () => {
    const resolved = resolvePlatformConfiguration({ spineEnv: "test", deployment: "cloudflare-test" });
    const vars = toDeploymentEnvVars(resolved);
    expect(vars.NEXT_PUBLIC_MCP_GATEWAY_URL).toBe(vars.MCP_GATEWAY_URL);
    expect(vars.NEXT_PUBLIC_PLATFORM_ORIGIN).toBe(vars.PLATFORM_ORIGIN);
    expect(vars.NEXT_PUBLIC_PLATFORM_URL).toBe(vars.PLATFORM_ORIGIN);
  });
});
