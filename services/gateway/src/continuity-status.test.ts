import { describe, expect, it, vi } from "vitest";
import { handleContinuityStatus } from "./continuity-status";

const TENANT = "tenant-u3kp0tvmnupr6l9jp2zphwxzorbg";
const USER = "U3KP0tvmnuPR6L9jP2zPhWXzorBG";

function db(row: Record<string, unknown> | null, fail = false) {
  const binds: unknown[][] = [];
  const database = {
    prepare: vi.fn(() => ({
      bind: (...values: unknown[]) => {
        binds.push(values);
        return { first: async () => { if (fail) throw new Error("no table"); return row; } };
      },
    })),
  } as unknown as D1Database;
  return { database, binds };
}

describe("GET /api/v1/continuity status", () => {
  it("returns the principal's active Work anchor, scoped to the verified tenant/user", async () => {
    const { database, binds } = db({
      work_id: "work-347f848e-abdd-42ea-a9f1-2241221d1d50", entity_id: null, entity_type: "work",
      route: "/workspace/my-work", view_id: "my-work", event_type: "work_created",
      occurred_at: "2026-10-09T06:00:00Z", expires_at: "2026-11-08T06:00:00Z",
    });
    const res = await handleContinuityStatus(database, { tenantId: TENANT, principalId: USER }, new Date("2026-10-09T07:00:00Z"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.state).toBe("active");
    expect(body.active_work.work_id).toBe("work-347f848e-abdd-42ea-a9f1-2241221d1d50");
    expect(body.links.runs).toBe("/api/v1/spine/continuity-runs");
    expect(binds[0]).toEqual([TENANT, USER, "2026-10-09T07:00:00.000Z"]);
  });

  it("reports none (200) when there is no live anchor, unavailable (503) when the store fails", async () => {
    const none = await handleContinuityStatus(db(null).database, { tenantId: TENANT, principalId: USER });
    expect(none.status).toBe(200);
    expect(((await none.json()) as { state: string }).state).toBe("none");
    const down = await handleContinuityStatus(db(null, true).database, { tenantId: TENANT, principalId: USER });
    expect(down.status).toBe(503);
    const unbound = await handleContinuityStatus(undefined, { tenantId: TENANT, principalId: USER });
    expect(unbound.status).toBe(503);
  });
});
