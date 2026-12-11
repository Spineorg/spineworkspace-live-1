import { describe, expect, it } from "vitest";

import { findPlatformConfigRoot, resolvePlatformConfiguration } from "./platform-config.ts";
import { resolveSecretPointer } from "./resolve-providers.ts";
import { isSecurePropertyPointer, resolveSecurePropertyBinding } from "./secure-properties.ts";

describe("secure-properties", () => {
  it("resolves secure:: chain to vault key name without vendor in pointer", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "test",
      configRoot: findPlatformConfigRoot(),
    });
    expect(isSecurePropertyPointer("secure::identity.managementKey")).toBe(true);
    expect(resolveSecurePropertyBinding(effective, "secure::identity.managementKey")).toBe(
      "env.auth_provider_management_key",
    );
    expect(resolveSecretPointer(effective, "secure::identity.managementKey")).toBe("DESCOPE_MANAGEMENT_KEY");
    expect(resolveSecretPointer(effective, "secrets.identity-management")).toBe("DESCOPE_MANAGEMENT_KEY");
  });

  it("declares secure access prefix and bootstrap key env", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "test",
      configRoot: findPlatformConfigRoot(),
    });
    const secrets = (effective.secrets ?? {}) as { access?: unknown; key?: unknown };
    expect(secrets.access).toBe("secure::");
    expect(String(secrets.key)).toBe("${SECURE_KEY}");
  });
});
