import { describe, expect, it, vi } from "vitest";
import { handleGoalRemeasurementRequested } from "./goal-remeasurement-handler.js";

describe("goal-remeasurement-handler", () => {
  it("writes outbox row for reconciliation events", async () => {
    const sql = vi.fn().mockResolvedValue([]);
    await handleGoalRemeasurementRequested(sql as never, {
      tenantId: "tenant-a",
      accountId: "acc_1",
      reason: "reconciliation",
    });
    expect(sql).toHaveBeenCalledOnce();
  });

  it("no-ops without tenant", async () => {
    const sql = vi.fn();
    await handleGoalRemeasurementRequested(sql as never, { accountId: "acc_1" });
    expect(sql).not.toHaveBeenCalled();
  });
});
