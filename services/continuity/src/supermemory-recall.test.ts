import { describe, expect, it, vi } from "vitest";

import {
  SUPERMEMORY_HISTORICAL_AUTHORITY,
  buildSupermemoryContainerTags,
  recallHistoricalContext,
  searchSupermemoryHistorical,
} from "./supermemory-recall";

describe("supermemory-recall", () => {
  it("buildSupermemoryContainerTags scopes tenant and user", () => {
    expect(buildSupermemoryContainerTags("iw_spine", "tenant-1", "user-42")).toEqual([
      "iw_spine",
      "tenant_tenant-1",
      "user_user-42",
    ]);
  });

  it("filters search results to historical_episodic authority", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              chunk: "Governed operational row",
              metadata: { authority: "governed_operational" },
            },
            {
              chunk: "Episodic handoff",
              similarity: 0.8,
              metadata: { authority: SUPERMEMORY_HISTORICAL_AUTHORITY, tenantId: "tenant-1", userId: "user-1" },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const result = await searchSupermemoryHistorical({
      resolveApiKey: () => "test-key",
      tenantId: "tenant-1",
      userId: "user-1",
      query: "renewal",
      fetchImpl,
    });

    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]?.text).toBe("Episodic handoff");
  });

  it("recallHistoricalContext skips without API key", async () => {
    const result = await recallHistoricalContext({}, "tenant-1", "renewal");
    expect(result.skipped).toBe(true);
    expect(result.hits).toHaveLength(0);
  });
});

describe("historical provider identity boundary", () => {
  it("requires exact participant metadata even if the provider returns unrelated hits", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ results: [
      {chunk:"mine",metadata:{authority:SUPERMEMORY_HISTORICAL_AUTHORITY,tenantId:"tenant/1",userId:"u1"}},
      {chunk:"sanitized collision",metadata:{authority:SUPERMEMORY_HISTORICAL_AUTHORITY,tenantId:"tenant_1",userId:"u1"}},
      {chunk:"other user",metadata:{authority:SUPERMEMORY_HISTORICAL_AUTHORITY,tenantId:"tenant/1",userId:"u2"}},
      {chunk:"unknown owner",metadata:{authority:SUPERMEMORY_HISTORICAL_AUTHORITY}},
      {chunk:"no metadata"},
    ] }));
    const result = await searchSupermemoryHistorical({resolveApiKey:()=>"fixture",tenantId:"tenant/1",userId:"u1",query:"context",fetchImpl});
    expect(result.hits.map(x=>x.text)).toEqual(["mine"]);
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit | undefined;
    // Test transport is deliberately permissive; inspect the outbound contract too.
    expect(JSON.parse(String(init?.body)).filters.AND).toEqual([
      {key:"authority",value:SUPERMEMORY_HISTORICAL_AUTHORITY,negate:false},
      {key:"tenantId",value:"tenant/1",negate:false}, {key:"userId",value:"u1",negate:false},
    ]);
  });
  it("does not issue broad tenant-only provider searches", async () => {
    const fetchImpl=vi.fn();
    const result=await searchSupermemoryHistorical({resolveApiKey:()=>"fixture",tenantId:"t1",query:"context",fetchImpl});
    expect(result.skipped).toBe(true);expect(fetchImpl).not.toHaveBeenCalled();
  });
});
