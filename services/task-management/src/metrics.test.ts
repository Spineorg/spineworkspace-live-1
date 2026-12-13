import { describe, it, expect } from "vitest";
import { getHandler } from "./handlers";

describe("tasks.metrics", () => {
  it("aggregates success rate and avg duration", async () => {
    const handler = getHandler("tasks.metrics");
    if (!handler) throw new Error("tasks.metrics handler missing");

    const task = {
      id: "t1",
      name: "test",
      tenantId: "tenant-1",
      ownerId: "user-1",
      triggerType: "cron",
      schedule: "0 * * * *",
      eventPattern: null,
      eventFilter: null,
      conditionJson: null,
      pollIntervalSeconds: null,
      capability: "test",
      input: {},
      governancePolicy: "auto-approve",
      retryPolicy: { maxRetries: 2, backoff: "exponential" as const, initialDelayMs: 5000 },
      timeoutSeconds: 300,
      templateId: null,
      enabled: true,
      status: "idle",
      lastRunAt: new Date().toISOString(),
      nextRunAt: new Date(Date.now() + 3600000).toISOString(),
      lastRunStatus: "success",
      totalRuns: 10,
      totalErrors: 1,
      lastError: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const store = {
      get: async () => task,
      getExecutionHistory: async () => ({
        entries: Array.from({ length: 10 }, (_, i) => ({
          id: `e${i}`,
          taskId: "t1",
          tenantId: "tenant-1",
          status: i === 9 ? "failed" : "completed",
          trigger: "scheduled",
          inputSnapshot: null,
          resultSnapshot: null,
          startedAt: new Date(Date.now() - i * 60000).toISOString(),
          completedAt: new Date(Date.now() - i * 60000 + 120000).toISOString(),
          durationMs: 120000,
          errorMessage: null,
          retryAttempt: 0,
          correlationId: null,
          createdAt: new Date().toISOString(),
        })),
        total: 10,
      }),
    } as any;

    const result = await handler(
      store,
      { taskId: "t1" },
      { tenantId: "tenant-1", userId: "user-1" }
    );
    expect((result as any).success).toBe(true);
    const data = (result as any).data;
    expect(data.totalRuns).toBe(10);
    expect(data.failedRuns).toBe(1);
    expect(data.successRuns).toBe(9);
    expect(data.avgDurationMs).toBe(120000);
  });
});
