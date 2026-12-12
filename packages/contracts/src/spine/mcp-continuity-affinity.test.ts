import { describe, expect, it } from "vitest";

import {
  computeMcpFadeWeight,
  mcpBindingAlive,
  rankToolsByAffinity,
} from "./mcp-continuity-affinity";

describe("MCP continuity affinity", () => {
  it("never fades to zero", () => {
    const old = new Date("2020-01-01T00:00:00Z").toISOString();
    expect(computeMcpFadeWeight(old, Date.parse("2026-01-01T00:00:00Z"))).toBeGreaterThan(0.04);
  });

  it("recent use stays near 1", () => {
    const recent = new Date().toISOString();
    expect(computeMcpFadeWeight(recent)).toBeCloseTo(1, 2);
  });

  it("binding alive unless revoked", () => {
    expect(mcpBindingAlive("active")).toBe(true);
    expect(mcpBindingAlive("revoked")).toBe(false);
  });

  it("ranks by fade weight", () => {
    const ranked = rankToolsByAffinity(
      [
        { key: "a", lastUsedAt: "2020-01-01T00:00:00Z" },
        { key: "b", lastUsedAt: new Date().toISOString() },
      ],
      Date.parse("2026-06-01T00:00:00Z")
    );
    expect(ranked[0].key).toBe("b");
  });
});
