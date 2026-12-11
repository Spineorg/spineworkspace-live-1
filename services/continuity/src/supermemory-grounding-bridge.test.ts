import { describe, expect, it, vi } from "vitest";

import {
  buildOrgMemorySupermemoryCustomId,
  parseStaleGroundingState,
  syncOrgMemoryGroundingToSupermemory,
} from "./supermemory-grounding-bridge";

describe("supermemory-grounding-bridge", () => {
  it("builds a stable customId under 100 characters", () => {
    expect(buildOrgMemorySupermemoryCustomId("tenant-1", "mem-abc")).toBe("org_mem_tenant-1_mem-abc");
    const long = buildOrgMemorySupermemoryCustomId("t".repeat(80), "m".repeat(80));
    expect(long.length).toBeLessThanOrEqual(100);
  });

  it("parses stale groundingState from org_memory content JSON", () => {
    const state = { stale: true, freshness: "stale" };
    const parsed = parseStaleGroundingState(JSON.stringify({ groundingState: state }));
    expect(parsed).toEqual(state);
  });

  it("PATCHes metadata when the Supermemory document already exists", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toContain("/v3/documents/org_mem_tenant-1_stale");
      expect(init?.method).toBe("PATCH");
      const body = JSON.parse(String(init?.body)) as { metadata: { memoryId: string } };
      expect(body.metadata.memoryId).toBe("stale");
      return new Response("{}", { status: 200 });
    });

    const result = await syncOrgMemoryGroundingToSupermemory(
      { resolveApiKey: () => "test-key", fetchImpl },
      "tenant-1",
      [
        {
          memoryId: "stale",
          contentJson: JSON.stringify({ groundingState: { stale: true } }),
        },
      ]
    );

    expect(result).toEqual({ synced: 1, skipped: 0, errors: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("POSTs a new document when PATCH returns 404", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "PATCH") {
        return new Response("not found", { status: 404 });
      }
      expect(url).toBe("https://api.supermemory.ai/v3/documents");
      expect(init?.method).toBe("POST");
      const body = JSON.parse(String(init?.body)) as {
        customId: string;
        containerTag: string;
        content: string;
        metadata: { authority: string; source: string };
      };
      expect(body.customId).toBe("org_mem_tenant-1_stale");
      expect(body.containerTag).toBe("iw_spine");
      expect(body.content).toContain("tenant=tenant-1");
      // C13: Supermemory mirror is historical/episodic only — never operational authority.
      expect(body.metadata.authority).toBe("historical_episodic");
      expect(body.metadata.source).toBe("spine_org_memory");
      return new Response("{}", { status: 201 });
    });

    const result = await syncOrgMemoryGroundingToSupermemory(
      { resolveApiKey: () => "test-key", fetchImpl },
      "tenant-1",
      [
        {
          memoryId: "stale",
          contentJson: JSON.stringify({ groundingState: { stale: true } }),
          lineageRef: "obj:abc",
        },
      ]
    );

    expect(result).toEqual({ synced: 1, skipped: 0, errors: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("skips updates without groundingState", async () => {
    const fetchImpl = vi.fn();
    const result = await syncOrgMemoryGroundingToSupermemory(
      { resolveApiKey: () => "test-key", fetchImpl },
      "tenant-1",
      [{ memoryId: "plain", contentJson: JSON.stringify({ topic: "no grounding" }) }]
    );
    expect(result).toEqual({ synced: 0, skipped: 1, errors: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
