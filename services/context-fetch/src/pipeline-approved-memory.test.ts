import { describe, expect, it } from "vitest";

import {
  approvedOrgMemoryToMemoryItems,
  fetchApprovedOrgMemoryFromPipeline,
} from "./pipeline-approved-memory.js";

describe("pipeline approved org memory", () => {
  it("maps approved rows to Orient memory items", () => {
    const items = approvedOrgMemoryToMemoryItems([
      {
        id: "mem-a",
        topic: "Renewal risk",
        content: "Customer may churn in Q4",
        confidence: 0.9,
        lineage_ref: "acct-1",
        approved_at: "2026-10-01T00:00:00Z",
      },
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].role).toBe("approved_memory");
    expect(items[0].governanceState).toBe("approved");
    expect(items[0].sourceRefs).toContain("spine:acct-1");
  });

  it("returns empty when pipeline binding is missing", async () => {
    const rows = await fetchApprovedOrgMemoryFromPipeline(undefined, "t1");
    expect(rows).toEqual([]);
  });

  it("fetches approved rows via service binding", async () => {
    const pipeline = {
      fetch: async () =>
        new Response(
          JSON.stringify({
            success: true,
            data: [{ id: "mem-b", topic: "Fact", approved_at: "2026-10-02T00:00:00Z" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        ),
    } as unknown as Fetcher;
    const rows = await fetchApprovedOrgMemoryFromPipeline(pipeline, "t1", {
      entitySpineId: "ent-1",
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("mem-b");
  });
});
