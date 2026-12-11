import { describe, it, expect } from "vitest";
import { evaluateMetricStatus } from "./kpi-evaluation";

describe("evaluateMetricStatus (G53)", () => {
  it("higher_is_better: on_track, at_risk, achieved", () => {
    expect(
      evaluateMetricStatus({ current: 110, target: 100, direction: "higher_is_better" })
    ).toBe("achieved");
    expect(
      evaluateMetricStatus({ current: 95, target: 100, direction: "higher_is_better" })
    ).toBe("on_track");
    expect(
      evaluateMetricStatus({ current: 80, target: 100, direction: "higher_is_better" })
    ).toBe("at_risk");
  });

  it("lower_is_better: on_track, at_risk, achieved", () => {
    expect(
      evaluateMetricStatus({ current: 8, target: 10, direction: "lower_is_better" })
    ).toBe("achieved");
    expect(
      evaluateMetricStatus({ current: 10, target: 10, direction: "lower_is_better" })
    ).toBe("achieved");
    expect(
      evaluateMetricStatus({ current: 11, target: 10, direction: "lower_is_better" })
    ).toBe("on_track");
    expect(
      evaluateMetricStatus({ current: 15, target: 10, direction: "lower_is_better" })
    ).toBe("at_risk");
  });

  it("target_range: inside and outside band", () => {
    expect(
      evaluateMetricStatus({
        current: 100,
        target: 100,
        direction: "target_range",
        lower_threshold: 90,
        upper_threshold: 110,
      })
    ).toBe("achieved");
    expect(
      evaluateMetricStatus({
        current: 140,
        target: 100,
        direction: "target_range",
        lower_threshold: 90,
        upper_threshold: 110,
      })
    ).toBe("breached");
  });

  it("exact_target: match and near-match", () => {
    expect(
      evaluateMetricStatus({ current: 50, target: 50, direction: "exact_target" })
    ).toBe("achieved");
    expect(
      evaluateMetricStatus({ current: 52, target: 50, direction: "exact_target" })
    ).toBe("on_track");
    expect(
      evaluateMetricStatus({ current: 70, target: 50, direction: "exact_target" })
    ).toBe("at_risk");
  });

  it("boolean_state", () => {
    expect(
      evaluateMetricStatus({ current: 1, target: 1, direction: "boolean_state" })
    ).toBe("achieved");
    expect(
      evaluateMetricStatus({ current: 0, target: 1, direction: "boolean_state" })
    ).toBe("off_track");
  });

  it("unknown when observation missing", () => {
    expect(
      evaluateMetricStatus({ current: null, target: 100, direction: "higher_is_better" })
    ).toBe("unknown");
    expect(
      evaluateMetricStatus({ current: 50, target: null, direction: "lower_is_better" })
    ).toBe("unknown");
  });
});
