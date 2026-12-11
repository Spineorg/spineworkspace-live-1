/**
 * Drift guard (G-12): barrel re-export ⇄ context-fetch tsc narrowing.
 *
 * services/context-fetch/tsconfig.json intentionally narrows the
 * @spineworkspace/projection-engine tsc path to this single self-contained
 * resolver module (the package barrel does not compile under the worker's
 * strict config). At RUNTIME the bundler resolves the same import against the
 * package barrel (src/index.ts). These two views must agree on the symbols
 * context-fetch consumes — resolveObjectiveChain and computePriorityRank — or
 * the worker would typecheck against a surface that differs from what runs.
 *
 * This test fails loudly if either symbol stops being re-exported from the
 * barrel, catching the drift the narrowing could otherwise hide.
 */

import { describe, it, expect } from "vitest";
import * as barrel from "../index";
import {
  resolveObjectiveChain as directResolveObjectiveChain,
  computePriorityRank as directComputePriorityRank,
  rankContext as directRankContext,
  classifyRankingOrigin as directClassifyRankingOrigin,
  isTrustedRankingOrigin as directIsTrustedRankingOrigin,
} from "./objective-chain-resolver";

describe("projection-engine barrel re-exports (context-fetch drift guard)", () => {
  it("re-exports resolveObjectiveChain from the package entry", () => {
    expect(typeof (barrel as Record<string, unknown>).resolveObjectiveChain).toBe("function");
    expect((barrel as Record<string, unknown>).resolveObjectiveChain).toBe(
      directResolveObjectiveChain
    );
  });

  it("re-exports computePriorityRank from the package entry", () => {
    expect(typeof (barrel as Record<string, unknown>).computePriorityRank).toBe("function");
    expect((barrel as Record<string, unknown>).computePriorityRank).toBe(directComputePriorityRank);
  });

  it("re-exports rankContext from the package entry", () => {
    expect(typeof (barrel as Record<string, unknown>).rankContext).toBe("function");
    expect((barrel as Record<string, unknown>).rankContext).toBe(directRankContext);
  });

  it("re-exports classifyRankingOrigin and isTrustedRankingOrigin", () => {
    expect((barrel as Record<string, unknown>).classifyRankingOrigin).toBe(
      directClassifyRankingOrigin
    );
    expect((barrel as Record<string, unknown>).isTrustedRankingOrigin).toBe(
      directIsTrustedRankingOrigin
    );
  });
});
