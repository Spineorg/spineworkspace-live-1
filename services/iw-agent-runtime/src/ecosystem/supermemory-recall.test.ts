import assert from "node:assert/strict";
import test from "node:test";

import {
  SUPERMEMORY_HISTORICAL_AUTHORITY,
  buildSupermemoryContainerTags,
  formatHistoricalRecallBlock,
  recallHistoricalContext,
  searchSupermemoryHistorical,
} from "./supermemory-recall.ts";

test("buildSupermemoryContainerTags scopes tenant and user", () => {
  const tags = buildSupermemoryContainerTags("iw_spine", "tenant-1", "user-42");
  assert.deepEqual(tags, ["iw_spine", "tenant_tenant-1", "user_user-42"]);
});

test("formatHistoricalRecallBlock labels hits as non-authoritative", () => {
  const block = formatHistoricalRecallBlock([
    { text: "Prior renewal discussion", authority: SUPERMEMORY_HISTORICAL_AUTHORITY },
  ]);
  assert.match(block, /non-authoritative/);
  assert.match(block, /Prior renewal discussion/);
});

test("searchSupermemoryHistorical filters to historical_episodic metadata", async () => {
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    requests.push({ url, body });
    return new Response(
      JSON.stringify({
        results: [
          {
            chunk: "Operational fact from org_memory",
            similarity: 0.91,
            metadata: { authority: "governed_operational" },
          },
          {
            chunk: "Episodic handoff from March",
            similarity: 0.82,
            metadata: { authority: SUPERMEMORY_HISTORICAL_AUTHORITY },
            customId: "org_mem_tenant-1_mem-1",
          },
        ],
      }),
      { status: 200 }
    );
  };

  const result = await searchSupermemoryHistorical({
    apiKey: "test-key",
    tenantId: "tenant-1",
    userId: "user-1",
    query: "renewal risk",
    fetchImpl,
  });

  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.url, "https://api.supermemory.ai/v3/search");
  assert.deepEqual(requests[0]?.body.filters, {
    AND: [{ key: "authority", value: SUPERMEMORY_HISTORICAL_AUTHORITY, negate: false }],
  });
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0]?.text, "Episodic handoff from March");
  assert.equal(result.hits[0]?.authority, SUPERMEMORY_HISTORICAL_AUTHORITY);
});

test("recallHistoricalContext prefers CONTINUITY binding over direct API key", async () => {
  let continuityCalled = false;
  const env = {
    GATEWAY_CONNECTOR_AUTH_SECRET: "local-only-test-assertion",
    CONTINUITY: {
      fetch: async (url: string) => {
        continuityCalled = true;
        assert.match(url, /historical-recall/);
        return new Response(
          JSON.stringify({
            hits: [{ text: "via continuity", authority: SUPERMEMORY_HISTORICAL_AUTHORITY }],
            skipped: false,
          }),
          { status: 200 }
        );
      },
    },
    SUPERMEMORY_API_KEY: "should-not-be-used",
  };

  const result = await recallHistoricalContext(env, "tenant-1", "renewal", "user-1");
  assert.equal(continuityCalled, true);
  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0]?.text, "via continuity");
});

test("recallHistoricalContext skips when no continuity binding or API key", async () => {
  const result = await recallHistoricalContext({}, "tenant-1", "renewal");
  assert.equal(result.skipped, true);
  assert.equal(result.hits.length, 0);
});

test("searchSupermemoryHistorical surfaces API errors", async () => {
  const fetchImpl = async () => new Response("upstream error", { status: 503 });
  await assert.rejects(
    () =>
      searchSupermemoryHistorical({
        apiKey: "test-key",
        tenantId: "tenant-1",
        query: "renewal",
        fetchImpl,
      }),
    /Supermemory search failed \(503\)/
  );
});
