import { describe, expect, it } from "vitest";
import { deriveGoalEvaluation, buildRemeasurementOutboxEvent } from "./goal-evaluation-derivation.js";

describe("deriveGoalEvaluation", () => {
  it("evaluates product TTV-style lower-is-better goal", () => {
    const ev = deriveGoalEvaluation({
      tenant_id: "tenant-a",
      goal_id: "goal_1",
      goal_version: 1,
      target_id: "tgt_1",
      target_version: 1,
      direction: "lower_is_better",
      baseline_value: 30,
      target_value: 10,
      observed_value: 20,
      quality_status: "valid",
    });
    expect(ev.progress).toBe(0.5);
    expect(ev.result).toBe("at_risk");
  });

  it("marks unmeasurable when observation missing", () => {
    const ev = deriveGoalEvaluation({
      tenant_id: "tenant-a",
      goal_id: "goal_1",
      goal_version: 1,
      target_id: "tgt_1",
      target_version: 1,
      direction: "higher_is_better",
      baseline_value: 0,
      target_value: 100,
      observed_value: null,
      quality_status: "unavailable",
    });
    expect(ev.result).toBe("unmeasurable");
    expect(ev.missing_requirements).toContain("observation");
  });
});

describe("buildRemeasurementOutboxEvent", () => {
  it("creates pending outbox row shape", () => {
    const row = buildRemeasurementOutboxEvent({
      tenant_id: "tenant-a",
      goal_id: "g1",
      reason: "reconciliation",
    });
    expect(row.tenant_id).toBe("tenant-a");
    expect(row.processed_at).toBeNull();
  });
});
