import { describe, expect, it } from "vitest";

import type { MemoryScopes } from "@spineworkspace/context-contracts";

import {
  alignmentToCurrentContext,
  parseGroundingFromContent,
  parseGroundingFromEntry,
  persistHotMemoryGroundingUpdates,
  reassessMemoryGrounding,
  type MemoryGroundingSource,
} from "./memory-grounding.js";

const FORMED_REF = {
  objectiveId: "obj-a",
  goalId: "goal-a",
  kpiRefs: ["health_score"],
  contextSnapshotId: "snap-1",
  contextVersion: 1,
  formedAgainstAt: "2026-08-01T00:00:00.000Z",
};

function memoryScopes(items: Array<{ id: string; summary: string }>): MemoryScopes {
  return {
    session: [],
    user: items.map((item) => ({
      memoryId: item.id,
      summary: item.summary,
      sourceRefs: [],
      observedAt: "2026-08-09T00:00:00.000Z",
    })),
    work: [],
    entity: [],
    organization: [],
  };
}

describe("memory-grounding (G50)", () => {
  it("parseGroundingFromContent extracts businessContextRef from content_json", () => {
    const parsed = parseGroundingFromContent({
      businessContextRef: FORMED_REF,
      groundingState: { freshness: "live", chainComplete: true, stale: false },
    });
    expect(parsed.businessContextRef?.goalId).toBe("goal-a");
    expect(parsed.groundingState?.stale).toBe(false);
  });

  it("withholds stale memory and queues groundingState persistence", () => {
    const memory = memoryScopes([{ id: "mem-1", summary: "Prior goal assumption" }]);
    const sources = new Map<string, MemoryGroundingSource>([
      [
        "mem-1",
        {
          memoryId: "mem-1",
          businessContextRef: FORMED_REF,
          contentRecord: { businessContextRef: FORMED_REF },
          origin: "d1",
        },
      ],
    ]);
    const current = alignmentToCurrentContext(
      {
        objectiveId: "obj-b",
        goalId: "goal-b",
        kpis: [{ dimension: "health_score", label: "Health", currentValue: 70 }],
        chainComplete: true,
        source: "projection_engine",
      },
      "snap-2"
    );

    const result = reassessMemoryGrounding(memory, sources, current, "2026-10-02T00:00:00.000Z");

    expect(result.memory.user).toHaveLength(0);
    expect(result.staleMemoryIds).toEqual(["mem-1"]);
    expect(result.persistUpdates).toHaveLength(1);
    expect(result.persistUpdates[0]?.memoryId).toBe("mem-1");
    const persisted = JSON.parse(result.persistUpdates[0]!.contentJson);
    expect(persisted.groundingState.stale).toBe(true);
    expect(result.uncertainties[0]?.code).toBe("memory_grounding_stale");
  });

  it("keeps memory when business context identity is unchanged", () => {
    const memory = memoryScopes([{ id: "mem-2", summary: "Still valid" }]);
    const sources = new Map<string, MemoryGroundingSource>([
      [
        "mem-2",
        {
          memoryId: "mem-2",
          businessContextRef: FORMED_REF,
          contentRecord: { businessContextRef: FORMED_REF },
          origin: "d1",
        },
      ],
    ]);
    const current = alignmentToCurrentContext(
      {
        objectiveId: "obj-a",
        goalId: "goal-a",
        kpis: [{ dimension: "health_score", label: "Health", currentValue: 78 }],
        chainComplete: true,
        source: "projection_engine",
      },
      "snap-1"
    );

    const result = reassessMemoryGrounding(memory, sources, current, "2026-10-02T00:00:00.000Z");

    expect(result.memory.user).toHaveLength(1);
    expect(result.staleMemoryIds).toHaveLength(0);
    expect(result.persistUpdates).toHaveLength(0);
  });

  it("parseGroundingFromEntry reads businessContextRef from DO entry shape", () => {
    const parsed = parseGroundingFromEntry({
      memory_id: "hot-1",
      content_json: JSON.stringify({
        businessContextRef: FORMED_REF,
        groundingState: { freshness: "live", chainComplete: true, stale: false },
      }),
    });
    expect(parsed.businessContextRef?.goalId).toBe("goal-a");
    expect(parsed.contentRecord.groundingState).toEqual({
      freshness: "live",
      chainComplete: true,
      stale: false,
    });
  });

  it("withholds stale hot memory and queues DO persistence metadata", () => {
    const memory = memoryScopes([{ id: "hot-1", summary: "Hot path memory" }]);
    const sources = new Map<string, MemoryGroundingSource>([
      [
        "hot-1",
        {
          memoryId: "hot-1",
          businessContextRef: FORMED_REF,
          contentRecord: { businessContextRef: FORMED_REF },
          origin: "do",
          doScope: "user",
          doOwnerId: "principal-a",
        },
      ],
    ]);
    const current = alignmentToCurrentContext(
      {
        objectiveId: "obj-b",
        goalId: "goal-b",
        kpis: [{ dimension: "health_score", label: "Health", currentValue: 70 }],
        chainComplete: true,
        source: "projection_engine",
      },
      "snap-2"
    );

    const result = reassessMemoryGrounding(memory, sources, current, "2026-10-02T00:00:00.000Z");

    expect(result.memory.user).toHaveLength(0);
    expect(result.persistUpdates[0]).toMatchObject({
      memoryId: "hot-1",
      origin: "do",
      doScope: "user",
      doOwnerId: "principal-a",
    });
  });

  it("persistHotMemoryGroundingUpdates posts only DO-origin updates", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const memoryBinding = {
      idFromName: (name: string) => name as unknown as DurableObjectId,
      get: () => ({
        fetch: async (url: string, init?: RequestInit) => {
          calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
      }),
    } as unknown as DurableObjectNamespace;

    await persistHotMemoryGroundingUpdates(memoryBinding, "tenant-a", [
      {
        memoryId: "hot-1",
        contentJson: JSON.stringify({ groundingState: { stale: true } }),
        origin: "do",
        doScope: "session",
        doOwnerId: "session-a",
      },
      {
        memoryId: "d1-1",
        contentJson: JSON.stringify({ groundingState: { stale: true } }),
        origin: "d1",
      },
    ]);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://memory.internal/grounding");
    expect(calls[0]?.body).toMatchObject({
      tenant_id: "tenant-a",
      scope: "session",
      owner_id: "session-a",
      memory_id: "hot-1",
    });
  });
});
