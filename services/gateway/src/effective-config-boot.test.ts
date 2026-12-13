import { describe, expect, it, beforeEach } from "vitest";

import {
  ensureEffectiveConfigBoot,
  effectiveConfigBootBlocksTraffic,
  resetEffectiveConfigBootForTests,
} from "./effective-config-boot";

const BUNDLE = JSON.stringify({
  effective: { environment: { identity: "test" } },
  deploymentVars: {},
  layers: [],
  provenance: {
    envConfigSha: "sha-env",
    hostDiscoverySha: "sha-disc",
    effectiveConfigSha: "sha-eff",
    compilerVersion: "fabric-0.2.0",
    environment: "test",
  },
});

describe("effective-config-boot", () => {
  beforeEach(() => {
    resetEffectiveConfigBootForTests();
  });

  it("shadow mode: mismatch does not block", async () => {
    const state = await ensureEffectiveConfigBoot({
      EFFECTIVE_CONFIG_JSON: BUNDLE,
      ENV_CONFIG_SHA: "wrong-pin",
      EFFECTIVE_CONFIG_AUTHORITY: "legacy",
    });
    expect(state.status).toBe("mismatch");
    expect(effectiveConfigBootBlocksTraffic(state)).toBe(false);
  });

  it("compiled authority: mismatch blocks", async () => {
    const state = await ensureEffectiveConfigBoot({
      EFFECTIVE_CONFIG_JSON: BUNDLE,
      ENV_CONFIG_SHA: "wrong-pin",
      EFFECTIVE_CONFIG_AUTHORITY: "compiled",
    });
    expect(effectiveConfigBootBlocksTraffic(state)).toBe(true);
  });

  it("compiled authority: missing bundle blocks", async () => {
    const state = await ensureEffectiveConfigBoot({
      EFFECTIVE_CONFIG_AUTHORITY: "compiled",
    });
    expect(state.status).toBe("failed");
    expect(effectiveConfigBootBlocksTraffic(state)).toBe(true);
  });

  it("loads when pin matches", async () => {
    const state = await ensureEffectiveConfigBoot({
      EFFECTIVE_CONFIG_JSON: BUNDLE,
      ENV_CONFIG_SHA: "sha-env",
      EFFECTIVE_CONFIG_AUTHORITY: "compiled",
    });
    expect(state.status).toBe("loaded");
    expect(effectiveConfigBootBlocksTraffic(state)).toBe(false);
  });

  it("compiled authority without embed flag still fails closed when bundle is absent", async () => {
    const state = await ensureEffectiveConfigBoot({
      EFFECTIVE_CONFIG_AUTHORITY: "compiled",
      EFFECTIVE_CONFIG_USE_EMBEDDED: "false",
    });
    expect(state.status).toBe("failed");
    expect(effectiveConfigBootBlocksTraffic(state)).toBe(true);
  });

  it("compiled authority loads the TEST embedded bundle when the embed flag is on", async () => {
    const state = await ensureEffectiveConfigBoot({
      EFFECTIVE_CONFIG_AUTHORITY: "compiled",
      EFFECTIVE_CONFIG_USE_EMBEDDED: "true",
      ENVIRONMENT: "test",
    });
    expect(state.status).toBe("loaded");
    expect(effectiveConfigBootBlocksTraffic(state)).toBe(false);
    expect(state.bundle?.provenance.environment).toBe("test");
  });
});
