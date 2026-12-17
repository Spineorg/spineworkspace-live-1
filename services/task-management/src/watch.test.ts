import { describe, it, expect } from "vitest";

describe("tasks.watch", () => {
  it("creates a task with triggerType event", async () => {
    const { getHandler } = await import("./handlers");
    const handler = getHandler("tasks.watch");
    if (!handler) throw new Error("tasks.watch handler missing");

    const store = {
      create: async (input: any) => {
        return {
          id: "watch-1",
          name: input.name,
          tenantId: input.tenantId,
          workspaceId: input.workspaceId ?? null,
          ownerId: input.ownerId,
          triggerType: "event",
          schedule: null,
          eventPattern: input.eventPattern,
          eventFilter: null,
          conditionJson: null,
          pollIntervalSeconds: null,
          capability: input.capability,
          input: input.input ?? {},
          governancePolicy: input.governancePolicy ?? "auto-approve",
          retryPolicy: input.retryPolicy ?? {
            maxRetries: 3,
            backoff: "exponential",
            initialDelayMs: 5000,
          },
          timeoutSeconds: input.timeoutSeconds ?? 300,
          templateId: input.templateId ?? null,
          enabled: true,
          status: "idle",
          lastRunAt: null,
          nextRunAt: null,
          lastRunStatus: null,
          totalRuns: 0,
          totalErrors: 0,
          lastError: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      },
    } as any;

    const result = await handler(
      store,
      {
        name: "test-watch",
        tenantId: "tenant-1",
        ownerId: "user-1",
        eventPattern: "provider.salesforce.opportunity.updated",
        capability: "salesforce.opportunity.sync",
      },
      { tenantId: "tenant-1", userId: "user-1" }
    );

    expect(result.success).toBe(true);
    const data = (result as any).data;
    expect(data.triggerType).toBe("event");
    expect(data.eventPattern).toBe("provider.salesforce.opportunity.updated");
  });
});
