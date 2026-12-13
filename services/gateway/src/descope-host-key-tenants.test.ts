import { describe, expect, it, vi } from "vitest";

/**
 * Live P3KIm… access-key exchange (2026-10-06) returns claims shaped
 * { sub: "K…", host_adapter: "claude-code", tenants: { "iw-customer-zero": {} } }
 * with NO `dct`. The host path passed the object map straight through, so
 * mapDescopePrincipal saw no tenant and every host resolved tenantless.
 */
vi.mock("@descope/node-sdk", () => ({
  default: () => ({
    validateSession: async () => {
      throw new Error("not a session");
    },
    exchangeAccessKey: async () => ({
      jwt: "x.y.z",
      token: { sub: "K3KIodTest", host_adapter: "claude-code", tenants: { "iw-customer-zero": {} } },
    }),
  }),
}));

import { resolveDescopePrincipal } from "./descope-auth";

describe("Descope host access-key exchange", () => {
  it("binds the host to the tenant from the exchanged `tenants` map", async () => {
    const p = await resolveDescopePrincipal("opaque-access-key-no-dots", {
      DESCOPE_PROJECT_ID: "P3KImTest",
      DESCOPE_MANAGEMENT_KEY: "test-only",
    });
    expect(p).toMatchObject({
      userId: "K3KIodTest",
      tenantId: "iw-customer-zero",
      roles: ["host"],
      hostAdapter: "claude-code",
    });
  });
});
