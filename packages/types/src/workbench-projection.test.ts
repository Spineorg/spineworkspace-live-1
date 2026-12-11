import { describe, expect, it } from "vitest";

import {
  DIRECT_REQUEST_INTERACTIONS,
  EVENT_DRIVEN_INTERACTIONS,
  GATEWAY_AUTHORITY,
  GOVERNANCE_AUTHORITY,
  WORKBENCH_ARCHITECTURE_PHRASE,
  WORKBENCH_COMMAND_PATH,
  WORKBENCH_HUB,
  WORKBENCH_LIFECYCLE_EVENTS,
  WORKBENCH_READ_PATH,
  projectionUpdatedNotice,
  workbenchProjectionEventRequiresReread,
  workbenchProjectionInitFrame,
  workbenchProjectionSseFrame,
} from "./workbench-projection";

describe("workbench architecture contract", () => {
  it("keeps Spine Fabric as the hub and Gateway as the access boundary", () => {
    expect(WORKBENCH_HUB).toBe("spine-fabric");
    expect(GATEWAY_AUTHORITY).toBe("access-boundary");
    expect(GOVERNANCE_AUTHORITY).toBe("policy-and-consequences");
    expect(WORKBENCH_ARCHITECTURE_PHRASE).toBe(
      "Spine is the hub, projections are the spokes, events propagate verified change, and commands govern consequential work."
    );
  });

  it("locks the read path, the command path, and the hybrid interaction split", () => {
    expect(WORKBENCH_READ_PATH.at(-1)).toBe("workbench");
    expect(WORKBENCH_READ_PATH).toContain("spine-fabric");
    expect(WORKBENCH_READ_PATH).not.toContain("gateway");
    expect(WORKBENCH_COMMAND_PATH.slice(0, 5)).toEqual([
      "workbench",
      "spine-context",
      "capability",
      "governance",
      "approval",
    ]);
    expect(DIRECT_REQUEST_INTERACTIONS).toContain("approvals");
    expect(EVENT_DRIVEN_INTERACTIONS).toContain("live UI refresh");
    expect(EVENT_DRIVEN_INTERACTIONS).not.toContain("approvals");
  });

  it("names the lifecycle events around a command without making them the command", () => {
    expect(WORKBENCH_LIFECYCLE_EVENTS).toEqual([
      "action.proposed",
      "action.approved",
      "execution.dispatched",
      "provider.acknowledged",
      "execution.reconciling",
      "execution.reconciled",
      "spine.promoted",
      "projection.updated",
    ]);
  });

  it("builds projection.updated from the projections the engine named", () => {
    const notice = projectionUpdatedNotice({
      tenantId: " tenant-a ",
      affectedProjectionIds: ["account-success", "account-success", " finance "],
      occurredAt: "2026-11-13T12:00:00.000Z",
    });
    expect(notice).toEqual({
      eventType: "projection.updated",
      tenantId: "tenant-a",
      affectedProjectionIds: ["account-success", "finance"],
      occurredAt: "2026-11-13T12:00:00.000Z",
    });
    expect(notice && "entities" in notice).toBe(false);
    expect(
      projectionUpdatedNotice({
        tenantId: "tenant-a",
        affectedProjectionIds: [],
        occurredAt: "2026-11-13T12:00:00.000Z",
      })
    ).toBeNull();
  });

  it("asks only the named projection to re-read", () => {
    const notice = projectionUpdatedNotice({
      tenantId: "tenant-a",
      affectedProjectionIds: ["account-success"],
      occurredAt: "2026-11-13T12:00:00.000Z",
    });
    expect(notice).not.toBeNull();
    const frame = workbenchProjectionSseFrame(notice!);
    const data = JSON.parse(frame.split("data: ")[1]) as {
      eventType: string;
      affectedProjectionIds: string[];
    };
    expect(frame.startsWith("event: sync\n")).toBe(true);
    expect(data).toEqual({
      eventType: "projection.updated",
      affectedProjectionIds: ["account-success"],
      occurredAt: "2026-11-13T12:00:00.000Z",
      tenant_id: "tenant-a",
      operation: "invalidate",
    });
    expect(data).not.toHaveProperty("entities");
    expect(workbenchProjectionEventRequiresReread("account-success", "sync", data)).toBe(true);
    expect(workbenchProjectionEventRequiresReread("finance", "sync", data)).toBe(false);
    expect(
      workbenchProjectionEventRequiresReread("account-success", "sync", {
        eventType: "provider.acknowledged",
        affectedProjectionIds: ["account-success"],
      })
    ).toBe(false);
    expect(workbenchProjectionEventRequiresReread("account-success", "invalidation", { initial: true })).toBe(
      false
    );
    const init = workbenchProjectionInitFrame("tenant-a", "2026-11-13T12:00:00.000Z");
    expect(init).toContain('"authority":"access-boundary"');
    expect(init).toContain('"hub":"spine-fabric"');
  });
});
