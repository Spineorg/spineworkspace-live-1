import { describe, expect, it, vi } from "vitest";
import {
  drainGoalRemeasurementOutbox,
  ingestGoalRemeasurementRequest,
} from "./goal-remeasurement-processor.js";

describe("goal-remeasurement-processor", () => {
  it("drain marks rows processed when re-eval completes", async () => {
    const updates: string[] = [];
    const sql = vi.fn(async (strings: TemplateStringsArray) => {
      const q = strings.join("");
      if (
        q.includes("FROM spine.goal_remeasurement_outbox") &&
        q.includes("processed_at IS NULL")
      ) {
        return [
          {
            event_id: "grm_1",
            tenant_id: "tenant-a",
            goal_id: null,
            metric_id: null,
            account_id: "acc_1",
            reason: "reconciliation",
          },
        ];
      }
      if (q.includes("FROM spine.kpi_records")) return [];
      if (q.includes("UPDATE spine.goal_remeasurement_outbox")) {
        updates.push("processed");
        return [{ event_id: "grm_1" }];
      }
      return [];
    });

    const result = await drainGoalRemeasurementOutbox(sql as never, 5);
    expect(result.processed).toBe(1);
    expect(updates.length).toBe(1);
  });

  it("ingest enqueues and processes that exact pending row", async () => {
    let insertCount = 0;
    let eventId: unknown;
    const sql = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join("");
      if (q.includes("INSERT INTO spine.goal_remeasurement_outbox")) {
        insertCount += 1;
        eventId = values[0];
        return [];
      }
      if (q.includes("FROM spine.goal_remeasurement_outbox") && q.includes("LIMIT 1")) {
        expect(values).toEqual(["tenant-a", eventId]);
        return [
          {
            event_id: eventId,
            tenant_id: "tenant-a",
            goal_id: null,
            metric_id: null,
            account_id: "acc_1",
            reason: "reconciliation",
          },
        ];
      }
      if (q.includes("FROM spine.kpi_records")) return [];
      if (q.includes("UPDATE spine.goal_remeasurement_outbox")) return [];
      return [];
    });

    const result = await ingestGoalRemeasurementRequest(sql as never, {
      tenantId: "tenant-a",
      accountId: "acc_1",
      reason: "reconciliation",
    });
    expect(insertCount).toBe(1);
    expect(result.enqueued).toBe(true);
  });
});
