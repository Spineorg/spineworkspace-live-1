import { describe, expect, it } from "vitest";
import {
  CONTINUITY_RUN_STAGE_ORDER,
  HUMAN_AI_LOOP,
  TWIN_AI_HOME_ROUTE,
  WORKBENCH_HOME_ROUTE,
  continuityStagesForCurrentRun,
  loopStage,
} from "./work-loop.js";

describe("human-AI work loop", () => {
  it("keeps sixteen stages in order and records them on the nine-stage run", () => {
    expect(HUMAN_AI_LOOP.map((stage) => stage.stage)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
    ]);
    const recorded = new Set(continuityStagesForCurrentRun());
    expect([...recorded].sort()).toEqual([...CONTINUITY_RUN_STAGE_ORDER].sort());
  });

  it("does not treat a provider acknowledgement as the completed run", () => {
    expect(loopStage("action_on_source").continuityStage).toBe("execution");
    expect(loopStage("result_readback").continuityStage).toBe("outcome");
    expect(loopStage("memory_knowledge").continuityStage).toBe("verification");
    expect(loopStage("next_work").continuityStage).toBe("intent");
  });

  it("keeps the human home and the Twin AI home on different routes", () => {
    expect(WORKBENCH_HOME_ROUTE).toBe("/workspace/home");
    expect(TWIN_AI_HOME_ROUTE).toBe("/intelligence/twin");
    expect(loopStage("workspaces").surface).toContain(TWIN_AI_HOME_ROUTE);
    expect(loopStage("workspaces").surface).toContain(WORKBENCH_HOME_ROUTE);
    expect(loopStage("next_work").surface).toBe(TWIN_AI_HOME_ROUTE);
  });
});
