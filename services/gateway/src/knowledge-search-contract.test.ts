import { afterEach, expect, it, vi } from "vitest";
import knowledge from "../../knowledge/src/index";
import { SearchService } from "../../knowledge/src/search/service";
import { knowledgeFixture, knowledgeHeaders } from "../../knowledge/src/test/knowledge-fixture";
import { knowledgeSearchRequest } from "./knowledge-search-request";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("accepts the published Gateway search at the real Knowledge route with current membership", async () => {
  const fixture = knowledgeFixture();
  const search = vi.spyOn(SearchService.prototype, "search").mockResolvedValue({
    query: "renewal",
    searchType: "hybrid",
    totalResults: 0,
    results: [],
    processingTimeMs: 1,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected external request");
    })
  );
  try {
    const request = knowledgeSearchRequest(
      new Request("https://gateway.fixture/api/v1/knowledge/search?q=renewal&limit=5", {
        headers: knowledgeHeaders,
      })
    );
    if (!(request instanceof Request)) throw new Error("Expected owner request");
    const response = await knowledge.fetch(
      request,
      fixture.env as unknown as Parameters<typeof knowledge.fetch>[1]
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      data: { query: "renewal", results: [] },
    });
    expect(search).toHaveBeenCalledWith(
      "tenant-a",
      "renewal",
      expect.objectContaining({ topK: 5 }),
      {
        tenantId: "tenant-a",
        workspaceId: "workspace-a",
        userId: "user-a",
        role: "member",
      }
    );
    expect(fetch).not.toHaveBeenCalled();

    fixture.db.exec(
      "UPDATE tenant_users SET status='revoked' WHERE principal_id='user-a' AND tenant_id='tenant-a'"
    );
    search.mockClear();
    const denied = knowledgeSearchRequest(
      new Request("https://gateway.fixture/api/v1/knowledge/search?q=renewal", {
        headers: knowledgeHeaders,
      })
    );
    if (!(denied instanceof Request)) throw new Error("Expected owner request");
    const rejected = await knowledge.fetch(
      denied,
      fixture.env as unknown as Parameters<typeof knowledge.fetch>[1]
    );
    expect(rejected.status).toBe(403);
    expect(search).not.toHaveBeenCalled();
  } finally {
    fixture.db.close();
  }
});
