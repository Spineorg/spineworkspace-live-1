import { describe, expect, it } from "vitest";

import { createCanonicalRegistry } from "./catalog";
import { classifyForDiscovery, isWriteCapableTool } from "./registry";
import { compareEffects, type ObservedEffect } from "./reconciliation";
import type { Effect } from "./execution-plan";

describe("spine.proof.echo effect contract", () => {
  const tool = createCanonicalRegistry().getTool("spine.proof.echo@1")!;
  const expected: Effect = {
    ...tool.effectSignature,
    targetId: "proof-anchor",
    description: "Create an echo receipt for the governed canary",
    assertions: { message: "canary" },
  };
  const observed: ObservedEffect = {
    kind: "proof_echo",
    operation: "create",
    targetType: "spine_proof_anchor",
    targetId: "proof-anchor",
    observedAt: "2026-10-05T00:00:00.000Z",
    source: "provider_read_back",
    attributes: { message: "canary" },
  };

  it("classifies the echo receipt as a write requiring discovery review", () => {
    expect(isWriteCapableTool(tool)).toBe(true);
    const classification = classifyForDiscovery(tool);
    expect(classification.reviewRequired).toBe(true);
    expect(classification.tool.enabled).toBe(false);
  });

  it("reconciles the declared receipt with matching provider readback", () => {
    expect(compareEffects({ expectedEffects: [expected], observedEffects: [observed] }).state)
      .toBe("reconciled");
  });

  it("does not complete without a matching receipt", () => {
    for (const observations of [[], [{ ...observed, targetId: "another-anchor" }],
      [{ ...observed, attributes: { message: "divergent" } }]]) {
      expect(compareEffects({ expectedEffects: [expected], observedEffects: observations }).state)
        .toBe("reconciliation_failed");
    }
  });
});
