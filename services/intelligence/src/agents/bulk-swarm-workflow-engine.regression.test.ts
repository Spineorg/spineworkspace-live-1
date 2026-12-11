import { describe, expect, it, vi } from "vitest";
import { createWorkflowEngineFromStep } from "@spineworkspace/cloudflare-adapters";
import { DataCleanerAgent, EntityResolverAgent } from "./swarm/cleaner";
import type { IntelligenceEnv } from "./types";

describe("bulk-swarm WorkflowEngine regression", () => {
  it("swarm agents run through createWorkflowEngineFromStep (runStep, not step.do on agent)", async () => {
    const stepDo = vi.fn(async <T>(_name: string, fn: () => Promise<T>): Promise<T> => fn());
    const workflow = createWorkflowEngineFromStep({
      do: stepDo as unknown as <T>(name: string, fn: () => Promise<T>) => Promise<T>,
    });

    const env = {} as IntelligenceEnv;
    const cleaner = new DataCleanerAgent(env);
    const resolver = new EntityResolverAgent(env);

    const records = [{ id: "1", email: "a@example.com" }];
    const cleanRes = await cleaner.execute(
      {
        taskId: "chunk-0",
        tenantId: "t1",
        userId: "u1",
        objective: "clean",
        context: { records, sourceType: "csv" },
        priority: "medium",
      },
      workflow
    );

    expect(cleanRes.output).toMatchObject({ cleanedData: expect.any(Array) });
    expect(stepDo).toHaveBeenCalled();

    const resolveRes = await resolver.execute(
      {
        taskId: "chunk-0-resolve",
        tenantId: "t1",
        userId: "u1",
        objective: "resolve",
        context: { cleanedData: (cleanRes.output as { cleanedData: unknown[] }).cleanedData },
        priority: "medium",
      },
      workflow
    );

    expect(resolveRes.output).toMatchObject({ resolvedEntities: expect.any(Array) });
    expect(stepDo.mock.calls.some(([name]) => String(name).startsWith("clean-"))).toBe(true);
    expect(stepDo.mock.calls.some(([name]) => String(name).startsWith("resolve-"))).toBe(true);
  });
});
