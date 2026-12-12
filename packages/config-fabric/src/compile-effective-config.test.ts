import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { compileEffectiveConfig } from "./compile-effective-config.ts";
import { verifyGatewayWebEquivalence } from "./equivalence.ts";

const repoRoot = join(import.meta.dirname, "../../..");

describe("compileEffectiveConfig", () => {
  it("produces deterministic configSha for test", () => {
    const a = compileEffectiveConfig({ spineEnv: "test", configRoot: repoRoot });
    const b = compileEffectiveConfig({ spineEnv: "test", configRoot: repoRoot });
    expect(a.provenance.effectiveConfigSha).toBe(b.provenance.effectiveConfigSha);
    expect(a.provenance.envConfigSha).toBe(b.provenance.envConfigSha);
    expect(a.provenance.hostDiscoverySha).toBe(b.provenance.hostDiscoverySha);
    expect(a.provenance.configSha).toBe(a.provenance.effectiveConfigSha);
    expect(a.provenance.effectiveConfigSha).toMatch(/^[a-f0-9]{64}$/);
  });

  it("gateway/web equivalence PASS against wrangler authorities", () => {
    const bundle = compileEffectiveConfig({ spineEnv: "test", configRoot: repoRoot });
    const report = verifyGatewayWebEquivalence(bundle, repoRoot);
    expect(report.result).toBe("PASS");
  });
});
