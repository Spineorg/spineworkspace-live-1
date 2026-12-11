import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { findPlatformConfigRoot, resolvePlatformConfiguration } from "@spineworkspace/config/platform-config";

import {
  compileGatewayServiceBindings,
  parseWranglerTestServiceBinding,
  resolveWorkerDeployment,
} from "./wrangler-bindings.ts";

describe("wrangler-bindings", () => {
  it("does not emit PROJECTION_AUTHORITY external binding (gateway ctx.exports loopback)", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "test",
      deployment: "cloudflare-test",
      configRoot: findPlatformConfigRoot(),
    });
    const bindings = compileGatewayServiceBindings(effective);
    expect(bindings.find((b) => b.binding === "PROJECTION_AUTHORITY")).toBeUndefined();
    expect(resolveWorkerDeployment(effective.workers, "projection_authority")).toBe("projection-test");
  });

  it("resolveWorkerDeployment accepts flat string workers map", () => {
    expect(resolveWorkerDeployment({ gateway: "gateway-test" }, "gateway")).toBe("gateway-test");
  });

  it("parseWranglerTestServiceBinding: PROJECTION_AUDIENCE is loopback on test, CONTEXT_FETCH targets the test worker", () => {
    const repoRoot = findPlatformConfigRoot();
    const wrangler = readFileSync(join(repoRoot, "services/gateway/wrangler.toml"), "utf8");
    // PROJECTION_AUTHORITY / PROJECTION_AUDIENCE are co-hosted on gateway-test
    // via enable_ctx_exports + PROJECTION_INLINE_RESOLVERS — the [[env.test.services]]
    // binding was deliberately removed, so the parser must not find it.
    expect(parseWranglerTestServiceBinding(wrangler, "PROJECTION_AUDIENCE")).toBeUndefined();
    const contextFetch = parseWranglerTestServiceBinding(wrangler, "CONTEXT_FETCH");
    expect(contextFetch?.service).toBe("context-fetch-test");
  });
});
