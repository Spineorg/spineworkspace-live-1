import { describe, expect, it } from "vitest";

import { parseEffectiveConfigJson, verifyPinnedSha } from "./load-effective-config.ts";

const FIXTURE = JSON.stringify({
  effective: { environment: { identity: "test" } },
  deploymentVars: { ENVIRONMENT: "test" },
  layers: ["config/base.yaml"],
  provenance: {
    envConfigSha: "abc123",
    hostDiscoverySha: "def456",
    effectiveConfigSha: "ghi789",
    compilerVersion: "fabric-0.2.0",
    environment: "test",
  },
});

describe("parseEffectiveConfigJson", () => {
  it("parses bundle with provenance", () => {
    const parsed = parseEffectiveConfigJson(FIXTURE);
    expect(parsed.provenance.envConfigSha).toBe("abc123");
    expect(parsed.config.deploymentVars.ENVIRONMENT).toBe("test");
  });

  it("rejects missing provenance", () => {
    expect(() => parseEffectiveConfigJson(JSON.stringify({ effective: {} }))).toThrow(/provenance/);
  });

  it("preserves only safe compiler source definition summaries", () => {
    const value = JSON.parse(FIXTURE);
    value.provenance.sourceDefinitions = [
      { kind: "Capability", id: "crm.read", version: "1.0.0", spec: { credential: "private" } },
    ];
    const parsed = parseEffectiveConfigJson(JSON.stringify(value));
    expect(parsed.config.sourceDefinitions).toEqual([
      { kind: "Capability", id: "crm.read", version: "1.0.0" },
    ]);
    expect(JSON.stringify(parsed.config.sourceDefinitions)).not.toContain("private");
    expect(parseEffectiveConfigJson(FIXTURE).config.sourceDefinitions).toEqual([]);
  });

  it.each([
    null,
    [{ kind: "Agent", id: "" }],
    [
      { kind: "Agent", id: "a" },
      { kind: "Agent", id: "a" },
    ],
    [{ kind: "Agent", id: "a", version: 42 }],
  ])("rejects malformed declaration provenance %j", (sourceDefinitions) => {
    const value = JSON.parse(FIXTURE);
    value.provenance.sourceDefinitions = sourceDefinitions;
    expect(() => parseEffectiveConfigJson(JSON.stringify(value))).toThrow(/source definition/);
  });
});

describe("verifyPinnedSha", () => {
  it("passes when pin matches", () => {
    const parsed = parseEffectiveConfigJson(FIXTURE);
    expect(verifyPinnedSha(parsed.provenance, { envConfigSha: "abc123" }).ok).toBe(true);
  });

  it("fails on mismatch", () => {
    const parsed = parseEffectiveConfigJson(FIXTURE);
    const r = verifyPinnedSha(parsed.provenance, { envConfigSha: "wrong" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.field).toBe("envConfigSha");
  });
});
