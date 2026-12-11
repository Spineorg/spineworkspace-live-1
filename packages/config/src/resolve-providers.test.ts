import { describe, expect, it } from "vitest";

import { findPlatformConfigRoot, resolvePlatformConfiguration } from "./platform-config.ts";
import { resolve, resolveSecretPointer } from "./resolve-providers.ts";

describe("resolve-providers", () => {
  it("reads test-lane auth provider from merged config.yaml stack", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "test",
      configRoot: findPlatformConfigRoot(),
    });
    const r = resolve(effective);
    expect(r.infra.identity.adapter).toBe("descope");
    expect(r.infra.vault.adapter).toBe("infisical");
    expect(r.infra.identity.projectId).toMatch(/^P3KIm/);
    expect(r.infra.relational.adapter).toBe("neon");
    expect(r.infra.relational.branch).toBe("test");
    expect(r.infra.relational.connectionSecretName).toBe("DATABASE_URL");
    expect(r.infra.vault.projectEnv).toBe("prod");
    expect(r.infra.identity.hostTenant).toBeUndefined();
    expect(r.infra.cache.binding).toBe("CACHE");
    expect(r.connector("salesforce").adapter).toBe("salesforce");
    expect(r.model("strong").provider).toBe("openrouter");
    expect(r.model().provider).toBe("openrouter");
  });

  it("reads prod-lane identity from the single operator Descope project", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "prod",
      configRoot: findPlatformConfigRoot(),
    });
    const r = resolve(effective);
    expect(r.infra.identity.projectId).toMatch(/^P3KImU/);
    expect(r.infra.vault.projectEnv).toBe("prod");
  });

  it("resolves secrets.identity-management to vault secret name via environmental_variables", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "test",
      configRoot: findPlatformConfigRoot(),
    });
    const name = resolveSecretPointer(effective, "secrets.identity-management");
    expect(name).toBeTruthy();
    expect(resolve(effective).infra.identity.managementKeyVaultSecretName).toBe(name);
  });
});
