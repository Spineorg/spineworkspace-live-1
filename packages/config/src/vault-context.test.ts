import { describe, expect, it } from "vitest";

import {
  findRepoConfigRoot,
  readDescopeIdentityConfig,
  readInfisicalVaultConfig,
  resolveSpineVaultContext,
} from "./vault-context.ts";

describe("vault-context", () => {
  it("reads infisical vault from merged test config", () => {
    const ctx = resolveSpineVaultContext({ spineEnv: "test", configRoot: findRepoConfigRoot() });
    expect(ctx.infisical.projectId.length).toBeGreaterThan(10);
    expect(ctx.infisical.slug).toBe("iw-providers");
    expect(ctx.infisical.environment).toBe("prod");
    expect(ctx.descope.projectId).toMatch(/^P3KIm/);
    expect(ctx.descope.managementKeySecretRef).toBe("DESCOPE_MANAGEMENT_KEY");
  });

  it("throws when vault block missing", () => {
    expect(() => readInfisicalVaultConfig({})).toThrow(/vault\.infisical\.projectId/);
  });

  it("throws when descope project missing", () => {
    expect(() => readDescopeIdentityConfig({ identity: { descope: { managementKey: { secretRef: "X" } } } })).toThrow(
      /projectId/
    );
  });
});
