import { describe, expect, it, vi } from "vitest";
import { createImmediateWorkflowEngine } from "../runtime/immediate-workflow-engine";
import { DataCleanerAgent } from "./swarm/cleaner";
import type { IntelligenceEnv } from "./types";

describe("delegate WorkflowEngine regression", () => {
  it("createImmediateWorkflowEngine implements runStep (not WorkflowStep.do)", async () => {
    const workflow = createImmediateWorkflowEngine();
    expect(typeof workflow.runStep).toBe("function");
    expect((workflow as { do?: unknown }).do).toBeUndefined();

    const fn = vi.fn(async () => "done");
    const out = await workflow.runStep("sync-step", fn);
    expect(out).toBe("done");
    expect(fn).toHaveBeenCalledOnce();
  });

  it("agent.execute accepts immediate WorkflowEngine on delegate path", async () => {
    const agent = new DataCleanerAgent({} as IntelligenceEnv);
    const result = await agent.execute(
      {
        taskId: "t-delegate",
        tenantId: "tenant-1",
        userId: "user-1",
        sessionId: "sess-1",
        objective: "clean",
        context: { records: [{ id: "1" }] },
        priority: "medium",
      },
      createImmediateWorkflowEngine()
    );
    expect(result.agentId).toBe("data_cleaner");
    expect(result.output).toMatchObject({ cleanedData: expect.any(Array) });
  });
});
