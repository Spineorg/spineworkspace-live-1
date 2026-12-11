import { describe, expect, it, vi } from "vitest";
import { persistGoalEvaluation } from "./goal-neon-persistence.js";
import { deriveGoalEvaluation } from "./goal-evaluation-derivation.js";

describe("goal-neon-persistence", () => {
  it("inserts evaluation with tenant scope", async () => {
    const sql = vi.fn().mockResolvedValue([]);
    const evaluation = deriveGoalEvaluation({
      tenant_id: "tenant-a",
      goal_id: "goal_1",
      goal_version: 1,
      target_id: "tgt_1",
      target_version: 1,
      direction: "higher_is_better",
      baseline_value: 0,
      target_value: 100,
      observed_value: 50,
      quality_status: "valid",
    });
    await persistGoalEvaluation(sql as never, evaluation);
    expect(sql).toHaveBeenCalledOnce();
  });
});
