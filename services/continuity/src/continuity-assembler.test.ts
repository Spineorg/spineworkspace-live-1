import { describe, expect, it, vi } from "vitest";

import {
  assembleContinuity,
  persistOrgMemoryGroundingUpdates,
  type OrgMemoryGroundingPersistUpdate,
} from "./continuity-assembler";

describe("Continuity business context", () => {
  it("assembles governed tenant business context from server-side Spine configuration", async () => {
    const db = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => {
            if (!sql.includes("tenant_spine_config")) return null;
            return {
              domains: JSON.stringify(["customer_success", "revenue"]),
              org_type: "b2b_saas",
              industry: "saas",
              company_size: "mid_market",
              user_type: "operator",
              department: "CUSTOMER_SUCCESS",
              twin_context: JSON.stringify({
                role: "Account Success Manager",
                businessContext: {
                  market_position: "leader",
                  strategic_priority: "retention",
                },
              }),
            };
          }),
          all: vi.fn(async () => ({ results: [] })),
        })),
      })),
    };

    const result = await assembleContinuity(db as unknown as D1Database, {
      tenantId: "tenant-123",
      userId: "user-456",
      role: "account_success",
    });

    expect(result.businessContext).toEqual({
      domains: ["customer_success", "revenue"],
      organization_type: "b2b_saas",
      industry: "saas",
      company_size: "mid_market",
      user_type: "operator",
      department: "CUSTOMER_SUCCESS",
      market_position: "leader",
      strategic_priority: "retention",
    });
  });

  it("withholds org memory whose businessContextRef is stale under groundingContext (G50)", async () => {
    const formedRef = {
      objectiveId: "obj-a",
      goalId: "goal-a",
      kpiRefs: ["health_score"],
      contextSnapshotId: "snap-1",
      formedAgainstAt: "2026-08-01T00:00:00.000Z",
    };
    const db = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => {
            if (!sql.includes("tenant_spine_config")) return null;
            return { twin_context: JSON.stringify({ department: "SALES" }) };
          }),
          all: vi.fn(async () => {
            if (!sql.includes("org_memory")) return { results: [] };
            return {
              results: [
                {
                  id: "ungrounded",
                  topic: "Ungrounded",
                  category: "account_context",
                  content: "plain approved memory without grounding ref",
                  confidence: 0.9,
                  updated_at: "2026-01-01",
                  created_at: "2026-01-01",
                  lineage_ref: null,
                },
                {
                  id: "stale",
                  topic: "Stale",
                  category: "account_context",
                  content: JSON.stringify({ businessContextRef: formedRef }),
                  confidence: 0.8,
                  updated_at: "2026-01-01",
                  created_at: "2026-01-01",
                  lineage_ref: null,
                },
              ],
            };
          }),
          run: vi.fn(async () => undefined),
        })),
      })),
      batch: vi.fn(async () => undefined),
    };

    const result = await assembleContinuity(db as unknown as D1Database, {
      tenantId: "tenant-123",
      scopes: ["org"],
      groundingContext: {
        objectiveId: "obj-b",
        goalId: "goal-b",
        kpiRefs: ["health_score"],
        contextSnapshotId: "snap-2",
        chainComplete: true,
        freshness: "live",
      },
    });

    expect(result.scopes.org.map((row) => row.id)).toEqual(["ungrounded"]);
  });

  it("auto-resolves groundingContext from twin_context when caller omits it (G50)", async () => {
    const formedRef = {
      objectiveId: "obj-a",
      goalId: "goal-a",
      kpiRefs: ["health_score"],
      contextSnapshotId: "snap-1",
      formedAgainstAt: "2026-08-01T00:00:00.000Z",
    };
    const db = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => {
            if (!sql.includes("tenant_spine_config")) return null;
            return {
              twin_context: JSON.stringify({
                department: "SALES",
                groundingContext: {
                  objectiveId: "obj-b",
                  goalId: "goal-b",
                  kpiRefs: ["health_score"],
                  contextSnapshotId: "snap-2",
                  chainComplete: true,
                  freshness: "live",
                },
              }),
            };
          }),
          all: vi.fn(async () => {
            if (!sql.includes("org_memory")) return { results: [] };
            return {
              results: [
                {
                  id: "stale",
                  topic: "Stale",
                  category: "account_context",
                  content: JSON.stringify({ businessContextRef: formedRef }),
                  confidence: 0.8,
                  updated_at: "2026-01-01",
                  created_at: "2026-01-01",
                  lineage_ref: null,
                },
              ],
            };
          }),
          run: vi.fn(async () => undefined),
        })),
      })),
      batch: vi.fn(async () => undefined),
    };

    const result = await assembleContinuity(db as unknown as D1Database, {
      tenantId: "tenant-123",
      scopes: ["org"],
    });

    expect(result.scopes.org).toHaveLength(0);
  });

  it("invokes Supermemory mirror hook after persisting stale grounding (G50)", async () => {
    const formedRef = {
      objectiveId: "obj-a",
      goalId: "goal-a",
      kpiRefs: ["health_score"],
      contextSnapshotId: "snap-1",
      formedAgainstAt: "2026-08-01T00:00:00.000Z",
    };
    const mirror = vi.fn<
      (updates: OrgMemoryGroundingPersistUpdate[], tenantId: string) => Promise<void>
    >(async () => undefined);
    const db = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => {
            if (!sql.includes("tenant_spine_config")) return null;
            return { twin_context: JSON.stringify({ department: "SALES" }) };
          }),
          all: vi.fn(async () => {
            if (!sql.includes("org_memory")) return { results: [] };
            return {
              results: [
                {
                  id: "stale",
                  topic: "Stale",
                  category: "account_context",
                  content: JSON.stringify({ businessContextRef: formedRef }),
                  confidence: 0.8,
                  updated_at: "2026-01-01",
                  created_at: "2026-01-01",
                  lineage_ref: "obj:abc",
                },
              ],
            };
          }),
          run: vi.fn(async () => undefined),
        })),
      })),
      batch: vi.fn(async () => undefined),
    };

    await assembleContinuity(
      db as unknown as D1Database,
      {
        tenantId: "tenant-123",
        scopes: ["org"],
        groundingContext: {
          objectiveId: "obj-b",
          goalId: "goal-b",
          kpiRefs: ["health_score"],
          contextSnapshotId: "snap-2",
          chainComplete: true,
          freshness: "live",
        },
      },
      { mirrorGroundingToSupermemory: mirror }
    );

    expect(mirror).toHaveBeenCalledTimes(1);
    expect(mirror).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          memoryId: "stale",
          lineageRef: "obj:abc",
        }),
      ],
      "tenant-123"
    );
  });

  it.each([false, true])("withholds stale grounding and persists only outside read-only capabilities (readOnly=%s)", async readOnly => {
    const formedRef = {
      objectiveId: "obj-a",
      goalId: "goal-a",
      kpiRefs: ["health_score"],
      contextSnapshotId: "snap-1",
      formedAgainstAt: "2026-08-01T00:00:00.000Z",
    };
    const updates: Array<{ sql: string; binds: unknown[] }> = [];
    const db = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...binds: unknown[]) => {
          const statement = {
            first: vi.fn(async () => {
              if (!sql.includes("tenant_spine_config")) return null;
              return { twin_context: JSON.stringify({ department: "SALES" }) };
            }),
            all: vi.fn(async () => {
              if (!sql.includes("org_memory")) return { results: [] };
              return {
                results: [
                  {
                    id: "stale",
                    topic: "Stale",
                    category: "account_context",
                    content: JSON.stringify({ businessContextRef: formedRef }),
                    confidence: 0.8,
                    updated_at: "2026-01-01",
                    created_at: "2026-01-01",
                    lineage_ref: null,
                  },
                ],
              };
            }),
            run: vi.fn(async () => {
              updates.push({ sql, binds });
            }),
          };
          return statement;
        }),
      })),
      batch: vi.fn(async (statements: Array<{ run: () => Promise<void> }>) => {
        for (const statement of statements) {
          await statement.run();
        }
      }),
    };

    const mirror = vi.fn(async () => {});
    const result = await assembleContinuity(db as unknown as D1Database, {
      tenantId: "tenant-123",
      scopes: ["org"],
      groundingContext: {
        objectiveId: "obj-b",
        goalId: "goal-b",
        kpiRefs: ["health_score"],
        contextSnapshotId: "snap-2",
        chainComplete: true,
        freshness: "live",
      },
    }, { readOnly, mirrorGroundingToSupermemory: mirror });

    expect(result.scopes.org).toEqual([]);
    if (readOnly) {
      expect(updates).toHaveLength(0);
      expect(mirror).not.toHaveBeenCalled();
      return;
    }
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).toContain("UPDATE org_memory");
    const persisted = JSON.parse(String(updates[0].binds[0])) as {
      groundingState?: { stale?: boolean };
    };
    expect(persisted.groundingState?.stale).toBe(true);
  });

  it("auto-resolves groundingContext from entity metadata when entityId is set (G50)", async () => {
    const formedRef = {
      objectiveId: "obj-a",
      goalId: "goal-a",
      contextSnapshotId: "snap-1",
      formedAgainstAt: "2026-08-01T00:00:00.000Z",
    };
    const db = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => {
            if (sql.includes("tenant_spine_config")) {
              return { twin_context: JSON.stringify({ department: "SALES" }) };
            }
            if (sql.includes("spine_entities")) {
              return {
                id: "acct-1",
                entity_type: "account",
                name: "Acme",
                metadata: JSON.stringify({
                  objectiveId: "obj-b",
                  goalId: "goal-b",
                  contextSnapshotId: "snap-2",
                }),
                updated_at: "2026-01-01",
              };
            }
            return null;
          }),
          all: vi.fn(async () => {
            if (!sql.includes("org_memory")) return { results: [] };
            return {
              results: [
                {
                  id: "stale",
                  topic: "Stale",
                  category: "account_context",
                  content: JSON.stringify({ businessContextRef: formedRef }),
                  confidence: 0.8,
                  updated_at: "2026-01-01",
                  created_at: "2026-01-01",
                  lineage_ref: null,
                },
              ],
            };
          }),
          run: vi.fn(async () => undefined),
        })),
      })),
      batch: vi.fn(async () => undefined),
    };

    const result = await assembleContinuity(db as unknown as D1Database, {
      tenantId: "tenant-123",
      scopes: ["org"],
      entityId: "acct-1",
    });

    expect(result.scopes.org).toHaveLength(0);
    expect(result.entityBusinessContext?.objectiveId).toBe("obj-b");
  });
});

describe("persistOrgMemoryGroundingUpdates", () => {
  it("no-ops when there are no updates", async () => {
    const db = { batch: vi.fn() };
    await persistOrgMemoryGroundingUpdates(db as unknown as D1Database, "tenant-1", []);
    expect(db.batch).not.toHaveBeenCalled();
  });
});
