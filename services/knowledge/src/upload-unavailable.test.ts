import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import knowledge from "./index";
import { knowledgeFixture, knowledgeHeaders } from "./test/knowledge-fixture";

vi.mock("cloudflare:workers", () => ({ DurableObject: class DurableObject {} }));

describe("Knowledge upload compatibility route without a storage writer", () => {
  let fixture: ReturnType<typeof knowledgeFixture>;
  beforeEach(() => { fixture = knowledgeFixture(); });
  afterEach(() => { fixture.db.close(); vi.restoreAllMocks(); });

  it("rejects unresolved tenant authority without consuming upload data", async () => {
    const request = new Request("https://knowledge.test/v1/store/upload", {
      method: "POST", headers: { ...knowledgeHeaders, "x-tenant-id": "" }, body: "file bytes",
    });
    const response = await knowledge.fetch(request, fixture.env);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ success: false, error: { code: "AUTHORITY_UNRESOLVED" } });
    expect(request.bodyUsed).toBe(false);
    expect(fixture.DB.prepare).not.toHaveBeenCalled();
  });

  it.each([
    ["test", "application/octet-stream", "file bytes"],
    ["production", "multipart/form-data; boundary=upload", "--upload\r\nfile bytes\r\n--upload--"],
    ["test", "application/json", JSON.stringify({ file_id: "unpersisted-id", content: "file bytes" })],
  ])("rejects authorized %s %s uploads without acknowledging or consuming data", async (environment, contentType, body) => {
    const env = { ...fixture.env, ENVIRONMENT: environment };
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected network"));
    const request = new Request("https://knowledge.test/v1/store/upload", {
      method: "POST", headers: { ...knowledgeHeaders, "content-type": contentType, "x-correlation-id": "upload-regression" }, body,
    });
    const response = await knowledge.fetch(request, env);
    const result = await response.json();
    expect(response.status).toBe(503);
    expect(result).toEqual({ success: false, error: { code: "STORE_UNAVAILABLE",
      message: "File storage is unavailable. Your file was not uploaded." }, correlation_id: "upload-regression" });
    expect(result).not.toHaveProperty("file_id");
    expect(result).not.toHaveProperty("instructions");
    expect(request.bodyUsed).toBe(false);
    expect(fixture.DB.prepare.mock.calls.every(([sql]) => sql.includes("FROM tenant_users"))).toBe(true);
    expect(env.FILES.put).not.toHaveBeenCalled();
    expect(env.STORE.fetch).not.toHaveBeenCalled();
    expect(env.TASKS_QUEUE.send).not.toHaveBeenCalled();
    expect(env.AI.run).not.toHaveBeenCalled();
    expect(env.VECTORIZE_INDEX.upsert).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it("leaves Knowledge health available while upload storage is unavailable", async () => {
    const response = await knowledge.fetch(new Request("https://knowledge.test/health"), fixture.env);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ service: "knowledge", status: "ok" });
  });
});
