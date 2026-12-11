import { describe, expect, it } from "vitest";

import {
  assertPublicProductHosts,
  findPlatformConfigRoot,
  resolvePlatformConfiguration,
} from "./platform-config.ts";

describe("public product hosts", () => {
  it("compiles test lane gateway as gateway.test.spineworkspace.com", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "test",
      configRoot: findPlatformConfigRoot(),
    });
    const endpoints = effective.service_endpoints as { id?: string; host?: string }[];
    const gateway = endpoints.find((entry) => entry.id === "gateway");
    expect(gateway?.host).toBe("gateway.test.spineworkspace.com");
    expect(JSON.stringify(effective.service_endpoints)).not.toContain("integratewise.ai");
    expect((effective.services as { gateway?: { host?: string } }).gateway?.host).toBe(
      "gateway.test.spineworkspace.com"
    );
  });

  it("compiles prod gateway as gateway.spineworkspace.com (no env infix)", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "prod",
      configRoot: findPlatformConfigRoot(),
    });
    const endpoints = effective.service_endpoints as { id?: string; host?: string }[];
    const gateway = endpoints.find((entry) => entry.id === "gateway");
    expect(gateway?.host).toBe("gateway.spineworkspace.com");
    expect(gateway?.host).not.toBe("gateway.prod.spineworkspace.com");
  });

  it("rejects integratewise.ai as a compiled product host", () => {
    expect(() =>
      assertPublicProductHosts({
        domain: { root: "spineworkspace.com" },
        service_endpoints: [{ id: "gateway", host: "gateway.test.integratewise.ai" }],
      })
    ).toThrow(/never integratewise\.ai/);
  });

  it("rejects an integratewise.ai overlay on the live test stack", () => {
    expect(() =>
      resolvePlatformConfiguration({
        spineEnv: "test",
        configRoot: findPlatformConfigRoot(),
        runtimeOverrides: {
          service_endpoints: [{ id: "gateway", host: "gateway.test.integratewise.ai" }],
        },
      })
    ).toThrow(/never integratewise\.ai/);
  });
});
