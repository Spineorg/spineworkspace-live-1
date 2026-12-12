import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { decisionRequest, sqliteFixture, fixtureReviewRevision } from "./test/triage-fixture";
vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }));

const fixtures: ReturnType<typeof sqliteFixture>[] = [];
function fixture() { const f = sqliteFixture(); fixtures.push(f); return f; }
async function call(f: ReturnType<typeof fixture>, action = "approve", path = "/v1/knowledge/triage/triage-a") {
  return worker.fetch(decisionRequest(path, { action, expected_revision: fixtureReviewRevision(f.row()) }), f.env as any);
}
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External requests are forbidden"); }));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { fixtures.splice(0).forEach(f => f.db.close()); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Triage source-consent authority and atomic decisions (real SQLite)", () => {
  it("does not let the manual processor turn source consent into organizational memory", async () => {
    const f = fixture();
    const prepare = vi.spyOn(f.DB, "prepare");
    const run = vi.fn();
    const response = await worker.fetch(new Request("https://knowledge.internal/v1/triage/run", {
      method: "POST", headers: { "content-type": "application/json", "x-tenant-id": "tenant-a",
        "x-user-id": "user-a", "x-workspace-id": "workspace-a", "cf-worker": "spineworkspace-gateway", "x-iw-gateway-auth": "fixture-private-assertion" },
      body: JSON.stringify({ type: "hourly" }),
    }), { ...f.env, AI: { run } } as any);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ success: false, error: { code: "MEMORY_CONSOLIDATION_UNAVAILABLE" } });
    expect(prepare.mock.calls.every(([query]) => !/org_memory|triage_results/i.test(query))).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["/v1/knowledge/triage/triage-a", "/v1/triage/triage-a"])("%s records the same approved source consent with scalar dates and real returned rows", async path => {
    const f = fixture();
    const response = await call(f, "approve", path);
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    const data = (await response.json() as any).data;
    expect(data).toMatchObject({ id: "triage-a", approval_status: "approved", approved_by: "user-a", approval_scope: "source_consent",
      consolidation: { submission: "submitted", durable: false, completed: false } });
    expect(f.row()).toMatchObject({ approval_status: "approved", approved_by: "user-a", approved_at: expect.any(String) });
    expect(JSON.parse(f.row().metadata as string)).toMatchObject({ reviewed_by: "user-a", review_workspace_id: "workspace-a", decision_revision: data.decision_revision });
    expect(f.send).toHaveBeenCalledExactlyOnceWith({ type: "immediate_consolidation", tenant_id: "tenant-a", workspace_id: "workspace-a",
      user_id: "user-a", triage_id: "triage-a", priority: "high", approval_scope: "source_consent", approval_revision: data.decision_revision });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["/v1/knowledge/triage/triage-a", "/v1/triage/triage-a"])("%s discards without a false 404 or approval audit", async path => {
    const f = fixture(); const response = await call(f, "discard", path);
    expect(response.status).toBe(200);
    expect(f.row()).toMatchObject({ approval_status: "discarded", approved_by: null, approved_at: null });
    expect(JSON.parse(f.row().metadata as string)).toMatchObject({ approval_action: "discard", approved_by: null, approved_at: null });
    expect(f.send).not.toHaveBeenCalled();
  });

  it.each(["", "forged"])("rejects missing/forged private assertion %s before mutation", async assertion => {
    const f = fixture();
    const response = await worker.fetch(decisionRequest(undefined, undefined, { "x-iw-gateway-auth": assertion, "x-user-role": "owner", "x-actor-access": "admin" }), f.env as any);
    expect(response.status).toBe(401); expect(f.row().approval_status).toBe("pending"); expect(f.send).not.toHaveBeenCalled();
  });
  it("fails closed when the private assertion is unconfigured", async () => {
    const f = fixture(); f.env.GATEWAY_CONNECTOR_AUTH_SECRET = "";
    expect((await call(f)).status).toBe(503); expect(f.row().approval_status).toBe("pending");
  });
  it("resolves a managed private assertion and fails closed if retrieval fails", async () => {
    const f = fixture();
    const boundEnv = { ...f.env, GATEWAY_CONNECTOR_AUTH_SECRET: { get: async () => "fixture-private-assertion" } };
    expect((await worker.fetch(decisionRequest(), boundEnv as any)).status).toBe(200);
    const unavailable = { ...f.env, GATEWAY_CONNECTOR_AUTH_SECRET: { get: async () => { throw new Error("unavailable"); } } };
    expect((await worker.fetch(decisionRequest(), unavailable as any)).status).toBe(503);
    expect(f.send).toHaveBeenCalledOnce();
  });
  it("supports an unlinked legacy membership but rejects a relinked identity", async () => {
    const f = fixture();
    f.db.exec("UPDATE tenant_users SET id='user-a',principal_id=''");
    expect((await call(f)).status).toBe(200);
    f.db.exec("UPDATE tenant_users SET principal_id='other-user'");
    expect((await call(f, 'discard')).status).toBe(403);
    expect(f.row().approval_status).toBe("approved");
  });
  it.each(["viewer", "host", "unknown"])("rejects database role %s despite forged operation headers", async role => {
    const f = fixture(); f.db.prepare("UPDATE tenant_users SET role=?").run(role);
    const response = await worker.fetch(decisionRequest(undefined, undefined, { "x-user-role": "owner", "x-actor-access": "admin" }), f.env as any);
    expect(response.status).toBe(403); expect(f.send).not.toHaveBeenCalled();
  });
  it.each([
    ["revoked membership", "UPDATE tenant_users SET status='inactive'", 403],
    ["rebound principal", "UPDATE tenant_users SET principal_id='other-user', id='user-a'", 403],
    ["different workspace tenant", "UPDATE workspaces SET tenant_id='tenant-b'", 403],
    ["different item tenant", "UPDATE triage_results SET metadata=json_set(metadata,'$.tenant_id','tenant-b')", 404],
    ["different owner", "UPDATE triage_results SET metadata=json_set(metadata,'$.user_id','other-user')", 403],
    ["different source owner", "UPDATE ai_conversations SET user_id='other-user'", 409],
    ["different source tenant", "UPDATE ai_conversations SET tenant_id='tenant-b'", 409],
    ["expired source", "UPDATE ai_conversations SET expires_at='2000-01-01'", 409],
    ["deleted source", "UPDATE ai_conversations SET status='deleted'", 409],
    ["malformed source expiry", "UPDATE ai_conversations SET expires_at='invalid'", 409],
    ["unknown source type", "UPDATE triage_results SET platform='spineworkspace_session'", 409],
    ["missing owner", "UPDATE triage_results SET metadata=json_remove(metadata,'$.user_id')", 409],
    ["mismatched source reference", "UPDATE triage_results SET message_id='different-conversation'", 409],
    ["mismatched source workspace", "UPDATE triage_results SET metadata=json_set(metadata,'$.workspace_id','other-workspace')", 403],
    ["missing tenant metadata", "UPDATE triage_results SET metadata='[]'", 404],
    ["malformed metadata", "UPDATE triage_results SET metadata='not-json'", 404],
  ] as const)("rejects %s", async (_label, change, status) => {
    const f = fixture(); f.db.exec(change);
    expect((await call(f)).status).toBe(status); expect(f.row().approval_status).toBe("pending"); expect(f.send).not.toHaveBeenCalled();
  });
  it.each([
    ["discard", "UPDATE triage_results SET approval_status='discarded'"],
    ["content edit", "UPDATE triage_results SET content='changed source'"],
    ["metadata edit", "UPDATE triage_results SET metadata=json_set(metadata,'$.changed',true)"],
    ["revoked membership", "UPDATE tenant_users SET status='inactive'"],
    ["role removal", "UPDATE tenant_users SET role='viewer'"],
    ["workspace removal", "DELETE FROM workspaces"],
    ["source deletion", "UPDATE ai_conversations SET status='deleted'"],
    ["source expiry", "UPDATE ai_conversations SET expires_at='2000-01-01'"],
  ])("cannot overwrite a concurrent %s between read and update", async (_label, change) => {
    const f = fixture(); f.beforeUpdate(() => f.db.exec(change));
    expect((await call(f)).status).toBe(409); expect(f.row().approval_status).not.toBe("approved"); expect(f.send).not.toHaveBeenCalled();
  });
  it("allows only one of two concurrent approvals and never resends on retry", async () => {
    const f = fixture(); const responses = await Promise.all([call(f), call(f)]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    expect((await call(f)).status).toBe(409); expect(f.send).toHaveBeenCalledOnce();
  });
  it("allows approval revocation by discard and cannot resurrect a discarded item", async () => {
    const f = fixture(); expect((await call(f)).status).toBe(200);
    expect((await call(f, "discard")).status).toBe(200);
    expect((await call(f)).status).toBe(409);
    expect(f.row()).toMatchObject({ approval_status: "discarded", approved_by: null, approved_at: null });
    expect(f.send).toHaveBeenCalledOnce();
  });
  it("defers and later approves without conflating defer with approval", async () => {
    const f = fixture(); expect((await call(f, "defer")).status).toBe(200);
    expect(f.row()).toMatchObject({ approval_status: "deferred", approved_by: null, approved_at: null });
    expect(f.send).not.toHaveBeenCalled(); expect((await call(f)).status).toBe(200);
  });
  it("reports a saved decision separately from a failed queue submission", async () => {
    const f = fixture(); f.send.mockRejectedValueOnce(new Error("queue unavailable"));
    const response = await call(f); expect(response.status).toBe(200);
    expect((await response.json() as any).data.consolidation).toEqual({ submission: "submission_failed", durable: false, completed: false });
    expect(f.row().approval_status).toBe("approved"); expect((await call(f)).status).toBe(409); expect(f.send).toHaveBeenCalledOnce();
  });
  it("reports missing queue honestly while retaining the saved decision", async () => {
    const f = fixture(); const response = await worker.fetch(decisionRequest(), { ...f.env, TASKS_QUEUE: undefined } as any);
    expect(response.status).toBe(200);
    expect((await response.json() as any).data.consolidation.submission).toBe("unavailable"); expect(f.send).not.toHaveBeenCalled();
  });
  it.each([{ action: "approve", tenant_id: "other-tenant" }, { action: "invalid" }, { action: "approve", reason: 123 }, { action: "approve", expected_revision: "stale" }])("rejects invalid or stale decision input %j", async body => {
    const f = fixture(); const response = await worker.fetch(decisionRequest(undefined, body), f.env as any);
    expect(response.status).toBe("expected_revision" in body ? 409 : 400); expect(f.row().approval_status).toBe("pending"); expect(f.send).not.toHaveBeenCalled();
  });
});
