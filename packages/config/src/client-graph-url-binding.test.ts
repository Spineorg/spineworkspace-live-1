import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const configSrc = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(configSrc, "..", "..", "..");

const CLIENT_GRAPH_FILES = [
  "packages/config/src/runtime-url-binding.ts",
  "apps/marketing/lib/runtime-url-bindings.ts",
  "apps/platform/lib/runtime-url-bindings.ts",
  "apps/web/lib/platform/control-plane-origin.ts",
];

describe("client graph URL bindings", () => {
  it("does not use dynamic process.env[name] access in Edge/client binding modules", () => {
    for (const rel of CLIENT_GRAPH_FILES) {
      const source = readFileSync(join(repoRoot, rel), "utf8");
      expect(source.includes("process.env["), `${rel} must not use dynamic process.env[...]`).toBe(
        false,
      );
    }
  });

  it("runtime-url-binding resolves test deploy vars without prod gateway fallback", async () => {
    const resolved = await import("./platform-config.ts");
    const testVars = resolved.toDeploymentEnvVars(
      resolved.resolvePlatformConfiguration({ spineEnv: "test", deployment: "cloudflare-test" }),
    );

    const prev: Record<string, string | undefined> = {};
    const keys = Object.keys(testVars);
    for (const key of keys) {
      prev[key] = process.env[key];
      process.env[key] = testVars[key];
    }
    process.env.SPINE_URL_BINDINGS_STRICT = "1";

    try {
      const bindingMod = await import("./runtime-url-binding.ts");
      expect(bindingMod.compiledUrlBinding("GATEWAY_URL", "https://gateway.spineworkspace.com")).toBe(
        testVars.GATEWAY_URL,
      );
      expect(testVars.GATEWAY_URL).toContain("gateway.test.");
    } finally {
      delete process.env.SPINE_URL_BINDINGS_STRICT;
      for (const key of keys) {
        if (prev[key] === undefined) delete process.env[key];
        else process.env[key] = prev[key];
      }
    }
  });
});
