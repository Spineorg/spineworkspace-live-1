import { describe, expect, it, vi } from "vitest";

import { createWorkflowEngineFromStep } from "./workflow-engine";

describe("createWorkflowEngineFromStep", () => {
  it("delegates runStep to WorkflowStep.do", async () => {
    const step = {
      do: vi.fn(async (_name: string, fn: () => Promise<unknown>) => fn()),
    };
    const engine = createWorkflowEngineFromStep(step);
    const value = await engine.runStep("test-step", async () => 42);
    expect(value).toBe(42);
    expect(step.do).toHaveBeenCalledWith("test-step", expect.any(Function));
  });
});
