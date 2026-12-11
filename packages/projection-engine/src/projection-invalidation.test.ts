import { describe, expect, it } from "vitest";

import type {
  ProjectionInvalidationEvent,
  ProjectionLineage,
} from "@spineworkspace/projection-contracts";

import {
  ProjectionInvalidationCoordinator,
  evaluateQueuedExecutionEligibility,
  projectionAffectedBy,
  type ProjectionDescriptor,
  type ProjectionStateRecord,
  type ProjectionStateStore,
} from "./projection-invalidation";

/** Isolated fixture store — never a production persistence path. */
class FixtureStore implements ProjectionStateStore {
  private readonly records = new Map<string, ProjectionStateRecord>();

  async get(projectionId: string): Promise<ProjectionStateRecord | null> {
    return this.records.get(projectionId) ?? null;
  }

  async put(record: ProjectionStateRecord): Promise<void> {
    this.records.set(record.descriptor.projectionId, record);
  }

  async listByTenant(tenantId: string): Promise<ProjectionStateRecord[]> {
    return [...this.records.values()].filter(
      (record) => record.descriptor.tenantId === tenantId
    );
  }
}

const TENANT = "tenant-a";

function descriptor(overrides: Partial<ProjectionDescriptor> = {}): ProjectionDescriptor {
  return {
    projectionId: "proj-account-1",
    tenantId: TENANT,
    workspaceId: "ws-1",
    entityIds: ["acct_1"],
    entityTypes: ["Account"],
    ttlMs: null,
    ...overrides,
  };
}

function event(overrides: Partial<ProjectionInvalidationEvent> = {}): ProjectionInvalidationEvent {
  return {
    eventId: "inv_1",
    tenantId: TENANT,
    cause: "canonical-write",
    canonicalId: "acct_1",
    entityType: "Account",
    occurredAt: "2026-11-05T11:00:00.000Z",
    traceId: "trace-1",
    ...overrides,
  };
}

const lineage: ProjectionLineage = {
  canonicalId: "acct_1",
  entityType: "Account",
  entityVersion: 3,
  mappingVersionId: "mv_1",
  mappingVersionHash: "hash_1",
  sourceConnector: "salesforce",
  sourceRecordId: "001",
  evidenceRefs: [],
  writtenAt: "2026-11-05T11:00:00.000Z",
  traceId: "trace-1",
};

describe("projectionAffectedBy", () => {
  it("affects a projection that embeds the changed entity", () => {
    expect(projectionAffectedBy(descriptor(), event())).toBe(true);
  });

  it("does not affect a projection scoped to a different entity", () => {
    expect(projectionAffectedBy(descriptor(), event({ canonicalId: "acct_2" }))).toBe(false);
  });

  it("affects a tenant-wide projection for any entity change", () => {
    expect(
      projectionAffectedBy(descriptor({ entityIds: [], entityTypes: [] }), event({ canonicalId: "acct_9" }))
    ).toBe(true);
  });

  it("affects every projection in the tenant for a mapping change", () => {
    expect(
      projectionAffectedBy(descriptor(), event({ cause: "mapping", canonicalId: undefined }))
    ).toBe(true);
  });

  it("does not cross tenants", () => {
    expect(projectionAffectedBy(descriptor(), event({ tenantId: "tenant-b" }))).toBe(false);
  });
});

describe("ProjectionInvalidationCoordinator", () => {
  it("marks an affected projection stale with an as-of stamp", async () => {
    const coordinator = new ProjectionInvalidationCoordinator(new FixtureStore());
    await coordinator.register(descriptor());
    await coordinator.markRefreshed("proj-account-1", {
      composedAt: "2026-11-05T10:00:00.000Z",
      lineage,
    });

    const before = await coordinator.freshness("proj-account-1", new Date("2026-11-05T10:30:00.000Z"));
    expect(before.state).toBe("fresh");

    const outcome = await coordinator.invalidate(event());
    expect(outcome.affectedProjectionIds).toEqual(["proj-account-1"]);
    expect(outcome.keys).toContain("projection:tenant-a:entity:acct_1");

    const after = await coordinator.freshness("proj-account-1", new Date("2026-11-05T12:00:00.000Z"));
    expect(after.state).toBe("stale");
    expect(after.asOf).toBe("2026-11-05T10:00:00.000Z");
    expect(after.invalidatedAt).toBe("2026-11-05T11:00:00.000Z");
    expect(after.invalidatedBy).toBe("canonical-write");
    expect(after.lineage?.entityVersion).toBe(3);
  });

  it("leaves an unaffected projection fresh", async () => {
    const coordinator = new ProjectionInvalidationCoordinator(new FixtureStore());
    await coordinator.register(descriptor());
    await coordinator.markRefreshed("proj-account-1", {
      composedAt: "2026-11-05T10:00:00.000Z",
      lineage,
    });

    const outcome = await coordinator.invalidate(event({ canonicalId: "acct_2" }));
    expect(outcome.affectedCount).toBe(0);

    const freshness = await coordinator.freshness("proj-account-1", new Date("2026-11-05T10:30:00.000Z"));
    expect(freshness.state).toBe("fresh");
  });

  it("clears staleness once the projection is recomposed", async () => {
    const coordinator = new ProjectionInvalidationCoordinator(new FixtureStore());
    await coordinator.register(descriptor());
    await coordinator.markRefreshed("proj-account-1", {
      composedAt: "2026-11-05T10:00:00.000Z",
      lineage,
    });
    await coordinator.invalidate(event());

    await coordinator.markRefreshed("proj-account-1", {
      composedAt: "2026-11-05T11:30:00.000Z",
      lineage: { ...lineage, entityVersion: 4, writtenAt: "2026-11-05T11:30:00.000Z" },
    });

    const freshness = await coordinator.freshness("proj-account-1", new Date("2026-11-05T12:00:00.000Z"));
    expect(freshness.state).toBe("fresh");
    expect(freshness.asOf).toBe("2026-11-05T11:30:00.000Z");
    expect(freshness.lineage?.entityVersion).toBe(4);
  });

  it("reports unknown for an unregistered projection", async () => {
    const coordinator = new ProjectionInvalidationCoordinator(new FixtureStore());
    const freshness = await coordinator.freshness("proj-missing");
    expect(freshness.state).toBe("unknown");
    expect(freshness.reason).toBe("projection_not_registered");
  });

  it("lists only non-fresh projections", async () => {
    const coordinator = new ProjectionInvalidationCoordinator(new FixtureStore());
    await coordinator.register(descriptor());
    await coordinator.register(descriptor({ projectionId: "proj-account-2", entityIds: ["acct_2"] }));
    await coordinator.markRefreshed("proj-account-1", {
      composedAt: "2026-11-05T10:00:00.000Z",
      lineage,
    });
    await coordinator.markRefreshed("proj-account-2", {
      composedAt: "2026-11-05T10:00:00.000Z",
      lineage,
    });
    await coordinator.invalidate(event());

    const stale = await coordinator.listStale(TENANT, new Date("2026-11-05T12:00:00.000Z"));
    expect(stale.map((report) => report.projectionId)).toEqual(["proj-account-1"]);
    expect(stale[0].freshness.asOf).toBe("2026-11-05T10:00:00.000Z");
  });
});

describe("evaluateQueuedExecutionEligibility", () => {
  it("blocks a queued execution whose projection was superseded", async () => {
    const coordinator = new ProjectionInvalidationCoordinator(new FixtureStore());
    await coordinator.register(descriptor());
    await coordinator.markRefreshed("proj-account-1", {
      composedAt: "2026-11-05T10:00:00.000Z",
      lineage,
    });
    await coordinator.invalidate(event());

    const [decision] = await evaluateQueuedExecutionEligibility(
      coordinator,
      [
        {
          executionId: "exec_1",
          tenantId: TENANT,
          workspaceId: "ws-1",
          entityIds: ["acct_1"],
          projectionIds: ["proj-account-1"],
          planHash: "plan_hash_1",
          queuedAt: "2026-11-05T10:05:00.000Z",
        },
      ],
      new Date("2026-11-05T12:00:00.000Z")
    );

    expect(decision.state).toBe("blocked");
    expect(decision.reasons).toEqual(["PROJECTION_STALE"]);
    expect(decision.staleProjectionIds).toEqual(["proj-account-1"]);
  });

  it("keeps a queued execution eligible while its projection is fresh", async () => {
    const coordinator = new ProjectionInvalidationCoordinator(new FixtureStore());
    await coordinator.register(descriptor());
    await coordinator.markRefreshed("proj-account-1", {
      composedAt: "2026-11-05T10:00:00.000Z",
      lineage,
    });

    const [decision] = await evaluateQueuedExecutionEligibility(
      coordinator,
      [
        {
          executionId: "exec_1",
          tenantId: TENANT,
          workspaceId: "ws-1",
          entityIds: ["acct_1"],
          projectionIds: ["proj-account-1"],
          planHash: "plan_hash_1",
          queuedAt: "2026-11-05T10:05:00.000Z",
        },
      ],
      new Date("2026-11-05T10:30:00.000Z")
    );

    expect(decision.state).toBe("eligible");
    expect(decision.reasons).toEqual([]);
  });

  it("blocks a queued execution bound to no projection", async () => {
    const coordinator = new ProjectionInvalidationCoordinator(new FixtureStore());
    const [decision] = await evaluateQueuedExecutionEligibility(
      coordinator,
      [
        {
          executionId: "exec_2",
          tenantId: TENANT,
          workspaceId: null,
          entityIds: [],
          projectionIds: [],
          planHash: "plan_hash_2",
          queuedAt: "2026-11-05T10:05:00.000Z",
        },
      ],
      new Date("2026-11-05T10:30:00.000Z")
    );

    expect(decision.state).toBe("blocked");
    expect(decision.reasons).toEqual(["NO_PROJECTION_BOUND"]);
  });

  it("blocks a queued execution whose projection is unknown", async () => {
    const coordinator = new ProjectionInvalidationCoordinator(new FixtureStore());
    const [decision] = await evaluateQueuedExecutionEligibility(
      coordinator,
      [
        {
          executionId: "exec_3",
          tenantId: TENANT,
          workspaceId: null,
          entityIds: [],
          projectionIds: ["proj-never-registered"],
          planHash: "plan_hash_3",
          queuedAt: "2026-11-05T10:05:00.000Z",
        },
      ],
      new Date("2026-11-05T10:30:00.000Z")
    );

    expect(decision.state).toBe("blocked");
    expect(decision.reasons).toEqual(["PROJECTION_UNKNOWN"]);
  });
});
