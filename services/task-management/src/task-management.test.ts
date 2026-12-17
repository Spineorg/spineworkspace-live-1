import { describe, it, expect } from "vitest";

describe("task-management smoke tests", () => {
  it("exports handlers and capabilities", async () => {
    const { getHandler, listCapabilities } = await import("./handlers");
    const caps = listCapabilities();
    expect(caps).toContain("tasks.dlq");
    expect(getHandler("tasks.dlq")).toBeDefined();
  });

  it("includes tasks.run and tasks.schedule", async () => {
    const { getHandler, listCapabilities } = await import("./handlers");
    const caps = listCapabilities();
    expect(caps).toContain("tasks.run");
    expect(caps).toContain("tasks.runNow");
    expect(caps).toContain("tasks.schedule");
    expect(getHandler("tasks.run")).toBeDefined();
    expect(getHandler("tasks.schedule")).toBeDefined();
  });

  it("tasks.schedule updates an existing task", async () => {
    const { getHandler } = await import("./handlers");
    const store = {
      get: async () =>
        ({
          id: "1",
          tenantId: "t1",
          name: "Test",
          schedule: null,
          triggerType: "event",
          enabled: false,
          status: "paused",
        }) as any,
      update: async (id: string, fields: any) => ({ id, ...fields }),
    } as any;

    const handler = getHandler("tasks.schedule");
    expect(handler).toBeDefined();
    const result = await handler!(
      store,
      { id: "1", schedule: "0 * * * *", triggerType: "cron" },
      { tenantId: "t1", userId: "u1" }
    );
    expect(result.success).toBe(true);
    expect((result as any).data.schedule).toBe("0 * * * *");
    expect((result as any).data.enabled).toBe(true);
    expect((result as any).data.status).toBe("idle");
  });

  it("tasks.run queues immediate execution", async () => {
    const { getHandler } = await import("./handlers");
    const store = {
      get: async () => ({ id: "1", tenantId: "t1", input: {} }) as any,
      markRunning: async () => {},
      logExecution: async () => {},
    } as any;

    const handler = getHandler("tasks.run");
    expect(handler).toBeDefined();
    const result = await handler!(store, { id: "1" }, { tenantId: "t1", userId: "u1" });
    expect(result.success).toBe(true);
    expect((result as any).data.status).toBe("queued");
  });
});
