import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { createSearchService } from "./search";
import app from "./index";
import { knowledgeFixture, knowledgeHeaders } from "./test/knowledge-fixture";

vi.mock("cloudflare:workers", () => ({ DurableObject: class DurableObject {} }));
vi.mock("./search", () => ({ createSearchService: vi.fn() }));

describe("Flow B endpoints with verified source authority (actual D1)", () => {
  let fixture: ReturnType<typeof knowledgeFixture>;
  beforeEach(() => {
    fixture = knowledgeFixture();
    fixture.file("file-a", "version-a");
    fixture.file("file-other", "version-other", "user-b");
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected external request"); }));
  });
  afterEach(() => { fixture.db.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const request = (path: string, method = "GET", body?: unknown, headers: Record<string,string> = {}) =>
    app.fetch(new Request(`https://knowledge.internal${path}`, { method,
      headers: { ...knowledgeHeaders, "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body) }), fixture.env);

  it.each([
    ["/v1/knowledge/processing-status/file-a", "GET"],
    ["/v1/knowledge/extraction-feedback", "POST"],
    ["/v1/knowledge/reprocess/file-a", "POST"],
  ])("requires a verified tenant before %s", async (path, method) => {
    const response = await request(path, method, undefined, { "x-tenant-id": "" });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ success: false, error: { code: "AUTHORITY_UNRESOLVED" } });
  });

  it("returns current owned processing status and denies other owners or missing files", async () => {
    const response = await request("/v1/knowledge/processing-status/file-a");
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, data: { file_id: "file-a", version_id: "version-a", status: "completed", chunk_count: 0 } });
    expect((await request("/v1/knowledge/processing-status/missing")).status).toBe(404);
    expect((await request("/v1/knowledge/processing-status/file-other")).status).toBe(404);
    expect((await request("/v1/knowledge/processing-status/file-a", "GET", undefined, { "x-workspace-id": "workspace-b" })).status).toBe(404);
  });

  it("requires a document identifier for feedback", async () => {
    const response = await request("/v1/knowledge/extraction-feedback", "POST", { rating: 5 });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    expect(fixture.db.prepare("SELECT COUNT(*) n FROM extraction_feedback").get()?.n).toBe(0);
  });

  it("excludes contradictory foreign-tenant versions and embeddings from owned files", async () => {
    fixture.db.prepare("INSERT INTO file_versions(id,tenant_id,file_id,status,created_at) VALUES('foreign-version','tenant-b','file-a','failed','2099-01-01')").run();
    fixture.db.prepare("INSERT INTO file_embeddings(id,tenant_id,file_id,version_id,metadata) VALUES('foreign-embedding','tenant-b','file-a','version-a',?)")
      .run(JSON.stringify({topics:["Foreign topic"]}));
    const response=await request("/v1/knowledge/processing-status/file-a");
    expect(response.status,await response.clone().text()).toBe(200);
    expect(await response.json()).toMatchObject({data:{version_id:"version-a",status:"completed",chunk_count:0}});
    const documents=await request("/v1/knowledge/documents");
    expect(documents.status,await documents.clone().text()).toBe(200);
    expect(await documents.json()).toMatchObject({data:[{id:"file-a",status:"completed",chunk_count:0}]});
    expect((await request("/v1/knowledge/extraction-feedback","POST",{file_id:"file-a",version_id:"foreign-version",rating:4})).status).toBe(404);
    expect(fixture.db.prepare("SELECT COUNT(*) n FROM extraction_feedback").get()?.n).toBe(0);
    fixture.db.prepare("DELETE FROM file_versions WHERE id='version-a'").run();
    expect((await request("/v1/knowledge/processing-status/file-a")).status).toBe(404);
    expect((await request("/v1/knowledge/reprocess/file-a","POST")).status).toBe(404);
  });

  it.each([
    { documentId: "file-a", extractionId: "version-a", corrections: [{ field: "name", original: "Jon", corrected: "John" }], approved: true },
    { file_id: "file-a", version_id: "version-a", rating: 4, feedback_text: "Good extraction" },
  ])("persists owned feedback using either existing API shape %j", async body => {
    const response = await request("/v1/knowledge/extraction-feedback", "POST", body);
    expect(response.status, await response.clone().text()).toBe(200);
    const result = await response.json() as { data: { feedback_id: string } };
    expect(fixture.db.prepare("SELECT tenant_id,file_id,version_id,rating FROM extraction_feedback WHERE id=?").get(result.data.feedback_id))
      .toEqual({ tenant_id: "tenant-a", file_id: "file-a", version_id: "version-a", rating: "rating" in body ? 4 : 5 });
  });

  it("does not create feedback for another source, workspace, or unrelated version", async () => {
    for (const body of [{ file_id: "file-other", version_id: "version-other" }, { file_id: "file-a", version_id: "version-other" }])
      expect((await request("/v1/knowledge/extraction-feedback", "POST", body)).status).toBe(404);
    expect((await request("/v1/knowledge/extraction-feedback", "POST", { file_id: "file-a" }, { "x-workspace-id": "workspace-b" })).status).toBe(404);
    expect(fixture.db.prepare("SELECT COUNT(*) n FROM extraction_feedback").get()?.n).toBe(0);
  });

  it("reports unavailable reprocessing only for an owned source without effects", async () => {
    const response = await request("/v1/knowledge/reprocess/file-a", "POST");
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: "REPROCESS_UNAVAILABLE" } });
    expect((await request("/v1/knowledge/reprocess/file-other", "POST")).status).toBe(404);
    expect(fixture.env.TASKS_QUEUE.send).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("passes approved_only and server-derived actor scope through to search", async () => {
    const searchSessions = vi.fn().mockResolvedValue([]);
    vi.mocked(createSearchService).mockReturnValue({ searchSessions } as unknown as ReturnType<typeof createSearchService>);
    const response = await request("/knowledge/search/sessions", "POST", {
      query: "approved memory", approved_only: true, top_k: 5,
      authority: { tenantId: "forged", userId: "forged", workspaceId: "forged" },
    });
    expect(response.status, await response.clone().text()).toBe(200);
    expect(searchSessions).toHaveBeenCalledWith("tenant-a", "approved memory",
      expect.objectContaining({ approvedOnly: true, topK: 5 }),
      { tenantId: "tenant-a", userId: "user-a", workspaceId: "workspace-a", role: "member" });
  });
});
