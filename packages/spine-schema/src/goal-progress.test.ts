import { describe, expect, it } from "vitest";
import { computeBaselineProgress, mapProgressToEvaluationResult } from "./goal-progress.js";

describe("computeBaselineProgress", () => {
  it("increasing: 30→10 days TTV with observed 20 yields 50%", () => {
    const r = computeBaselineProgress({
      direction: "lower_is_better",
      baseline: 30,
      target: 10,
      observed: 20,
    });
    expect(r.progress).toBe(0.5);
  });

  it("increasing higher_is_better", () => {
    const r = computeBaselineProgress({
      direction: "higher_is_better",
      baseline: 0,
      target: 100,
      observed: 50,
    });
    expect(r.progress).toBe(0.5);
  });

  it("rejects equal baseline and target for higher_is_better", () => {
    const r = computeBaselineProgress({
      direction: "higher_is_better",
      baseline: 10,
      target: 10,
      observed: 15,
    });
    expect(r.progress).toBeNull();
    expect(r.reason).toBe("invalid_direction_bounds");
  });

  it("milestone boolean", () => {
    expect(
      computeBaselineProgress({ direction: "milestone", observed: 1 }).progress
    ).toBe(1);
    expect(
      computeBaselineProgress({ direction: "milestone", observed: 0 }).progress
    ).toBe(0);
  });

  it("missing baseline returns null progress", () => {
    const r = computeBaselineProgress({
      direction: "higher_is_better",
      target: 100,
      observed: 40,
    });
    expect(r.progress).toBeNull();
  });
});

describe("mapProgressToEvaluationResult", () => {
  it("maps unavailable to unmeasurable", () => {
    expect(mapProgressToEvaluationResult(0.9, "unavailable")).toBe("unmeasurable");
  });

  it("maps full progress to achieved", () => {
    expect(mapProgressToEvaluationResult(1, "valid")).toBe("achieved");
  });
});
