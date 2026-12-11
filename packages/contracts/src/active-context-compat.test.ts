import { describe, expect, it } from "vitest";

import { ACTIVE_CONTEXT_CONTRACT_VERSION } from "./index.js";
import type { ActiveContextBundle as CanonicalActiveContextBundle } from "@spineworkspace/context-contracts";
import type { ActiveContextBundle, LegacyActiveContextBundleV1 } from "./index.js";

type Equal<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2
    ? true
    : false;
type ExpectTrue<Value extends true> = Value;
type CanonicalAliasProof = ExpectTrue<Equal<ActiveContextBundle, CanonicalActiveContextBundle>>;

describe("Active Context ownership compatibility", () => {
  it("re-exports the canonical context-contracts version", () => {
    const proof: CanonicalAliasProof = true;
    expect(proof).toBe(true);
    expect(ACTIVE_CONTEXT_CONTRACT_VERSION).toBe("active-context.v1");
  });

  it("retains the superseded shape only under an explicit versioned name", () => {
    const legacy: LegacyActiveContextBundleV1 = {
      contextId: "legacy-context",
      contextVersion: "1.0",
      relevantEntities: [],
      relevantEvents: [],
      relevantKnowledge: [],
      relevantMemory: [],
      generatedAt: "2026-08-09T00:00:00.000Z",
    };

    expect(legacy.contextVersion).toBe("1.0");
  });
});
