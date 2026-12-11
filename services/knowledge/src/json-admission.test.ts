import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import knowledge from "./index";
import { sqliteFixture } from "./test/triage-fixture";
import { JSON_ADMISSION_LIMITS } from "@spineworkspace/connector-utils";

vi.mock("cloudflare:workers", () => ({ DurableObject: class DurableObject {} }));
const headers = {
  "content-type": "application/json", "x-tenant-id": "tenant-a", "x-user-id": "user-a", "x-workspace-id": "workspace-a",
  "cf-worker": "spineworkspace-gateway", "x-iw-gateway-auth": "fixture-private-assertion", "x-correlation-id": "admission-fixture",
};
const routes = ["/knowledge/search", "/knowledge/search/sessions", "/knowledge/embed/session"];
const fixtures: ReturnType<typeof sqliteFixture>[] = [];
function fixture() {
  const f = sqliteFixture(); fixtures.push(f);
  return { ...f, env: { ...f.env, AI: { run: vi.fn() } }, prepare: vi.spyOn(f.DB, "prepare") };
}
function request(path: string, body: string) {
  return new Request("https://knowledge.internal" + path, { method: "POST", headers, body });
}
function noEffects(f: ReturnType<typeof fixture>) {
  expect(f.env.AI.run).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(f.prepare.mock.calls.filter(([sql]) => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql))).toHaveLength(0);
}
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request"); }));
  for (const method of ["log", "info", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  fixtures.splice(0).forEach(f => f.db.close());
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("Knowledge pre-schema resource admission with local membership fixture", () => {
  it.each(routes)("rejects aggregate input before Zod and effects on %s", async route => {
    const f = fixture();
    const parse = vi.spyOn(z.ZodObject.prototype, "safeParse");
    const response = await knowledge.fetch(request(route, JSON.stringify({ attack_marker: true, unexpected: Array(10_001).fill(null) })), f.env as any);
    expect(response.status).toBe(413);
    const body: any = await response.json();
    expect(body).toMatchObject({ success: false, error: { code: "PAYLOAD_TOO_COMPLEX" }, correlation_id: "admission-fixture" });
    expect(JSON.stringify(body).length).toBeLessThan(1000);
    expect(parse.mock.calls.some(([value]) => value && typeof value === "object" && "attack_marker" in value)).toBe(false);
    noEffects(f);
  });
  it.each(routes)("stops oversized chunked input on %s without trusting Content-Length", async route => {
    const f = fixture();
    const chunk = new TextEncoder().encode(" ".repeat(JSON_ADMISSION_LIMITS.maxBytes / 2));
    let reads = 0;
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ pull(controller) { reads++; controller.enqueue(chunk); }, cancel }, { highWaterMark: 0 });
    const init = { method: "POST", headers: { ...headers, "content-length": "1" }, body: stream, duplex: "half" } as unknown as RequestInit;
    const response = await knowledge.fetch(new Request("https://knowledge.internal" + route, init), f.env as any);
    expect(response.status).toBe(413);
    expect(reads).toBe(3);
    expect(cancel).toHaveBeenCalledOnce();
    noEffects(f);
  });
  it.each(routes)("rejects excessive nesting before effects on %s", async route => {
    const f = fixture();
    const body = '{"value":' + '['.repeat(32) + '0' + ']'.repeat(32) + '}';
    const response = await knowledge.fetch(request(route, body), f.env as any);
    expect(response.status).toBe(413);
    noEffects(f);
  });
  it.each(routes)("returns a bounded ordinary validation response on %s", async route => {
    const f = fixture();
    const fields = route.endsWith("session")
      ? { session_id: "00000000-0000-4000-8000-000000000001", tenant_id: "00000000-0000-4000-8000-000000000002", summary: "Fixture", memories: Array(512).fill(0) }
      : { query: "Fixture", source_types: Array(512).fill(0) };
    const response = await knowledge.fetch(request(route, JSON.stringify(fields)), f.env as any);
    expect(response.status).toBe(400);
    const body: any = await response.json();
    expect(body).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", details: { issueCount: 512, truncated: true } }, correlation_id: "admission-fixture" });
    expect(Object.values(body.error.details.fieldErrors).flat()).toHaveLength(20);
    expect(JSON.stringify(body).length).toBeLessThan(5000);
    noEffects(f);
  });
  it.each(routes)("reports malformed JSON as a bounded client error on %s", async route => {
    const f = fixture();
    const response = await knowledge.fetch(request(route, "{"), f.env as any);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ success: false, error: { code: "INVALID_JSON" }, correlation_id: "admission-fixture" });
    noEffects(f);
  });
});
