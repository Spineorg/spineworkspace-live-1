/**
 * Regression Tests: S11 Bypass Guard
 *
 * Asserts that ONLY customer_zero can enter S11 native execution.
 * All other tenant_class values MUST route to the handoff layer.
 */

import { describe, it, expect } from "vitest";
import { dispatch, type DispatchablePackage } from "./dispatch";

type MockEnv = {
  D1: {
    prepare: () => {
      bind: () => {
        first: () => Promise<{ tenant_class?: string } | null>;
      };
    };
  };
  CACHE?: any;
};

function mockEnv(tenantClass: string | null): MockEnv {
  return {
    D1: {
      prepare: () => ({
        bind: () => ({
          first: async () => (tenantClass !== null ? { tenant_class: tenantClass } : null),
        }),
      }),
    },
    CACHE: undefined,
  };
}

const basePkg: DispatchablePackage = {
  package_id: "pkg-test-001",
  tenant_id: "tenant-test",
};

describe("S11 Dispatch Guard", () => {
  it("routes customer_zero to s11_native", async () => {
    const result = await dispatch(basePkg, mockEnv("customer_zero") as any);
    expect(result.path).toBe("s11_native");
    expect(result.tenant_class).toBe("customer_zero");
  });

  it("routes 'external' to handoff_layer", async () => {
    const result = await dispatch(basePkg, mockEnv("external") as any);
    expect(result.path).toBe("handoff_layer");
    expect(result.tenant_class).toBe("external");
  });

  it("routes null tenant_class (not found in DB) to handoff_layer", async () => {
    const result = await dispatch(basePkg, mockEnv(null) as any);
    expect(result.path).toBe("handoff_layer");
    expect(result.tenant_class).toBe("external");
  });

  it("routes unknown/malformed tenant_class to handoff_layer", async () => {
    const result = await dispatch(basePkg, mockEnv("admin") as any);
    expect(result.path).toBe("handoff_layer");
    expect(result.tenant_class).toBe("external");
  });

  it("routes empty string tenant_class to handoff_layer", async () => {
    const result = await dispatch(basePkg, mockEnv("") as any);
    expect(result.path).toBe("handoff_layer");
    expect(result.tenant_class).toBe("external");
  });

  it("handles D1 error gracefully — defaults to external", async () => {
    const errorDb = {
      D1: {
        prepare: () => ({
          bind: () => ({
            first: async () => {
              throw new Error("D1 unavailable");
            },
          }),
        }),
      } as unknown as MockEnv["D1"],
    };

    const result = await dispatch(basePkg, errorDb as any);
    expect(result.path).toBe("handoff_layer");
    expect(result.tenant_class).toBe("external");
  });

  it("routes when tenant_id is empty to handoff_layer", async () => {
    const pkg = { ...basePkg, tenant_id: "" };
    const result = await dispatch(pkg as any, mockEnv("customer_zero") as any);
    expect(result.path).toBe("handoff_layer");
    expect(result.tenant_class).toBe("external");
  });
});
