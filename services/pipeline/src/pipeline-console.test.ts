import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePipelineConsoleEvidence } from "@spineworkspace/contracts";
import { handlePipelineConsole, recordPipelineObservation, readPipelineConsole, pipelineObservationScope } from "./pipeline-console";
import normalizer, { type PipelineMessage, type Env } from "./normalizer/index";
import { drainHeldPipelineIntake, holdPipelineIntake, receiveHeldIntake } from "./pipeline-intake-hold";

const queueSendResponse = () => ({ metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } });

function fixture(migrate = true) {
  const sql = new DatabaseSync(":memory:");
  if (migrate) sql.exec(readFileSync(new URL("../migrations/0017_pipeline_console.sql", import.meta.url), "utf8"));
  let tail = Promise.resolve();
  const db = {
    prepare(query: string) {
      let args: SQLInputValue[] = [];
      const statement = {
        bind(...values: SQLInputValue[]) { args = values; return statement; },
        async run() { return { success: true, meta: { changes: Number(sql.prepare(query).run(...args).changes) } }; },
        async first() { return sql.prepare(query).get(...args) ?? null; },
        async all() { return { success: true, results: sql.prepare(query).all(...args) }; },
      };
      return statement;
    },
    batch(statements: { run(): Promise<unknown> }[]) {
      const result = tail.then(async () => {
        sql.exec("BEGIN");
        try { const results = []; for (const item of statements) results.push(await item.run()); sql.exec("COMMIT"); return results; }
        catch (error) { sql.exec("ROLLBACK"); throw error; }
      });
      tail = result.then(() => undefined, () => undefined);
      return result;
    },
  } as unknown as D1Database;
  return { sql, db };
}
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "operator-a" };
const secret = "fixture-internal-only";
function request(suffix = "", change?: { revision: number; enabled: boolean; requestKey: string }, headers: Record<string, string> = {}) {
  return new Request(`https://pipeline/internal/console/pipelines${suffix}`, {
    method: change ? "PUT" : "GET", headers: { "x-service-secret": secret, "x-tenant-id": scope.tenantId,
      "x-workspace-id": scope.workspaceId, "x-actor-id": scope.principalId, "x-actor-role": "admin", ...headers },
    body: change ? JSON.stringify(change) : undefined,
  });
}
function message(workspaceId = scope.workspaceId): PipelineMessage {
  return { stage: "analyze", tenant_id: scope.tenantId, source: "hubspot", source_type: "webhook",
    payload: { _source_id: "company-1", name: "private company payload" },
    metadata: { trace_id: "trace-fixture", attempt: 0, received_at: "2026-11-10T12:00:00.000Z", workspace_id: workspaceId,
      actor_id: "admitted-user", identity: { tenant_id: scope.tenantId, provider: "hubspot", entity_type: "account", provider_record_id: "company-1" } } };
}
let f: ReturnType<typeof fixture>;
beforeEach(() => { f = fixture(); });
afterEach(() => { f.sql.close(); vi.useRealTimers(); });

describe("Pipeline console owner", () => {
  it("rejects spoofed service-binding headers and missing membership scope", async () => {
    const res = await handlePipelineConsole(request("", undefined, { "x-service-secret": "", "cf-worker": "claimed" }), { CACHE_DB: f.db, SERVICE_SECRET: secret });
    expect(res.status).toBe(403);
    const invalidHeaders: Record<string, string>[] = [{ "x-workspace-id": "" }, { "x-actor-id": "" }, { "x-actor-role": "guest" }];
    for (const headers of invalidHeaders) {
      expect((await handlePipelineConsole(request("", undefined, headers), { CACHE_DB: f.db, SERVICE_SECRET: secret })).status).toBe(403);
    }
  });
  it("returns verified empty evidence only when the scoped store can be read", async () => {
    const res = await handlePipelineConsole(request(), { CACHE_DB: f.db, SERVICE_SECRET: secret });
    const evidence = parsePipelineConsoleEvidence(await res.json(), scope);
    expect(res.status).toBe(200); expect(evidence?.runs).toEqual([]);
    expect(evidence?.workflow).toMatchObject({ enabled: true, revision: 0, updatedBy: null });
    const unavailable = fixture(false);
    try { expect((await handlePipelineConsole(request(), { CACHE_DB: unavailable.db, SERVICE_SECRET: secret })).status).toBe(503); }
    finally { unavailable.sql.close(); }
  });
  it("isolates runs and detail by tenant/workspace and never exposes input payloads", async () => {
    await recordPipelineObservation(f.db, message(), { id: "delivery-a", attempts: 1 }, "processed", 10);
    await recordPipelineObservation(f.db, message("workspace-b"), { id: "delivery-b", attempts: 1 }, "failed", 15);
    const evidence = await readPipelineConsole(f.db, scope);
    expect(evidence.runs).toHaveLength(1); expect(evidence.runs[0].errorCount).toBe(0);
    expect(JSON.stringify(evidence)).not.toContain("private company payload");
    const detail = await readPipelineConsole(f.db, scope, evidence.runs[0].id);
    expect(detail.steps).toHaveLength(1); expect(detail.steps[0]).toMatchObject({ observation: "processed", durationMs: 10 });
    const foreign = await handlePipelineConsole(request(`/runs/${evidence.runs[0].id}`, undefined, { "x-workspace-id": "workspace-b" }), { CACHE_DB: f.db, SERVICE_SECRET: secret });
    expect(foreign.status).toBe(404);
    expect(parsePipelineConsoleEvidence(evidence, { ...scope, principalId: "other" })).toBeNull();
  });
  it("does not invent workspace scope from business fields or merge different source records", async () => {
    const unscoped = message(); delete unscoped.metadata.workspace_id;
    unscoped.payload.workspace_id = scope.workspaceId;
    expect(pipelineObservationScope(unscoped)).toBeNull();
    await recordPipelineObservation(f.db, unscoped, { id: "unscoped", attempts: 1 }, "processed", 1);
    const first = message(), second = message(); second.metadata.identity!.provider_record_id = "company-2";
    await recordPipelineObservation(f.db, first, { id: "one", attempts: 1 }, "processed", 1);
    await recordPipelineObservation(f.db, second, { id: "two", attempts: 1 }, "processed", 1);
    expect((await readPipelineConsole(f.db, scope)).runs).toHaveLength(2);
  });
  it("records admitted personal binding provenance without requiring shared hydration", async () => {
    const personal = message();
    const metadata = { ...personal.metadata, binding_id: "grant-personal-a" };
    await recordPipelineObservation(f.db, { ...personal, metadata }, { id: "personal-delivery", attempts: 1 }, "processed", 1);
    expect((await readPipelineConsole(f.db, scope)).runs[0].bindingId).toBe("grant-personal-a");
    expect(pipelineObservationScope({ ...personal, metadata: { ...metadata, binding_id: "x".repeat(241) } })).toBeNull();
  });
  it("replays one delivery observation without duplicating a checkpoint or refreshing its timestamp", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-10T12:00:00Z"));
    await recordPipelineObservation(f.db, message(), { id: "same", attempts: 1 }, "processed", 9);
    vi.setSystemTime(new Date("2026-11-10T13:00:00Z"));
    await recordPipelineObservation(f.db, message(), { id: "same", attempts: 1 }, "processed", 9);
    const evidence = await readPipelineConsole(f.db, scope);
    expect(evidence.runs[0].checkpointCount).toBe(1);
    expect(evidence.runs[0].lastObservedAt).toBe("2026-11-10T12:00:00.000Z");
  });
  it("revision-checks control changes, survives a new request and persists actor/time", async () => {
    const env = { CACHE_DB: f.db, SERVICE_SECRET: secret, PIPELINE_QUEUE: { send: vi.fn(async () => queueSendResponse()) } };
    const change = { revision: 0, enabled: false, requestKey: "pause-once" };
    expect((await handlePipelineConsole(request("/workflow", change), env)).status).toBe(200);
    expect((await handlePipelineConsole(request("/workflow", change), env)).status).toBe(200);
    expect((await handlePipelineConsole(request("/workflow", { ...change, requestKey: "stale-writer", enabled: true }), env)).status).toBe(409);
    const evidence = parsePipelineConsoleEvidence(await (await handlePipelineConsole(request("/workflow"), env)).json(), scope);
    expect(evidence?.workflow).toMatchObject({ revision: 1, enabled: false, updatedBy: scope.principalId });
    expect(evidence?.workflow.updatedAt).toBeTruthy();
    expect(f.sql.prepare("SELECT count(*) AS n FROM pipeline_workflow_changes").get()?.n).toBe(1);
  });
  it("preserves the default policy when the first attempted change carries a stale revision", async () => {
    const env = { CACHE_DB: f.db, SERVICE_SECRET: secret };
    expect((await handlePipelineConsole(request("/workflow", { revision: 7, enabled: false, requestKey: "stale-first" }), env)).status).toBe(409);
    const evidence = await readPipelineConsole(f.db, scope);
    expect(evidence.workflow).toMatchObject({ revision: 0, enabled: true, updatedAt: null, updatedBy: null });
  });
  it("admits only one concurrent write for a revision and cannot overwrite another workspace", async () => {
    const env = { CACHE_DB: f.db, SERVICE_SECRET: secret, PIPELINE_QUEUE: { send: vi.fn(async () => queueSendResponse()) } };
    const results = await Promise.all(["one", "two"].map(requestKey => handlePipelineConsole(request("/workflow", { revision: 0, enabled: false, requestKey }), env)));
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    expect((await readPipelineConsole(f.db, { ...scope, workspaceId: "workspace-b" })).workflow.enabled).toBe(true);
    expect((await handlePipelineConsole(request("/workflow", { revision: 1, enabled: true, requestKey: "member" }, { "x-actor-role": "member" }), env)).status).toBe(403);
  });
});


describe("paused intake custody", () => {
  const pause = async () => {
    const response = await handlePipelineConsole(request("/workflow", { revision: 0, enabled: false, requestKey: "pause" }), { CACHE_DB: f.db, SERVICE_SECRET: secret });
    expect(response.status).toBe(200);
  };
  const resume = () => f.sql.prepare("UPDATE pipeline_workflow_controls SET enabled = 1 WHERE tenant_id = ? AND workspace_id = ?").run(scope.tenantId, scope.workspaceId);
  it("admits never-paused scoped intake with the same durable replay identity without mutating its input", async () => {
    const original = message(), saved = structuredClone(original);
    const first = await receiveHeldIntake(f.db, original), second = await receiveHeldIntake(f.db, original);
    expect(first.metadata.intake_event_id).toMatch(/^[a-f0-9]{64}$/); expect(second).toEqual(first); expect(original).toEqual(saved);
    expect(f.sql.prepare("SELECT COUNT(*) AS n FROM pipeline_intake_receipts").get()?.n).toBe(1);
    expect(f.sql.prepare("SELECT COUNT(*) AS n FROM pipeline_paused_intake").get()?.n).toBe(0);
    expect(await receiveHeldIntake(f.db, first)).toEqual(first);
  });
  it("carries never-paused admission identity into the next actual normalization stage", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const delivery = { id: "active-delivery", attempts: 1, timestamp: new Date(), body: message(), ack: vi.fn(), retry: vi.fn() };
    const send = vi.fn(), runtime = { D1: f.db, PIPELINE_QUEUE: { send } } as unknown as Env;
    try {
      await normalizer.queue({ queue: "pipeline-fixture", messages: [delivery], ackAll: vi.fn(), retryAll: vi.fn(), metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } }, runtime);
      expect(delivery.ack).toHaveBeenCalledOnce(); expect(delivery.retry).not.toHaveBeenCalled();
      expect(send).toHaveBeenCalledOnce(); expect(send.mock.calls[0][0]).toMatchObject({ stage: "classify", metadata: { intake_event_id: expect.stringMatching(/^[a-f0-9]{64}$/), intake_event_hash: expect.stringMatching(/^[a-f0-9]{64}$/) } });
      expect(delivery.body.metadata.intake_event_id).toBeUndefined();
      expect(f.sql.prepare("SELECT COUNT(*) AS n FROM pipeline_intake_receipts").get()?.n).toBe(1);
    } finally { errors.mockRestore(); warn.mockRestore(); }
  });
  it("acknowledges a paused queue message only after exact durable holding and never dispatches a stage", async () => {
    await pause();
    const delivery = { id: "admitted-delivery", attempts: 1, timestamp: new Date(), body: message(), ack: vi.fn(), retry: vi.fn() };
    const batch = { queue: "pipeline-fixture", messages: [delivery], ackAll: vi.fn(), retryAll: vi.fn(), metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } };
    const send = vi.fn();
    await normalizer.queue(batch, { D1: f.db, PIPELINE_QUEUE: { send } } as unknown as Env);
    expect(delivery.ack).toHaveBeenCalledOnce(); expect(delivery.retry).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
    expect(f.sql.prepare("SELECT COUNT(*) AS n FROM pipeline_paused_intake").get()?.n).toBe(1);
    const evidence = await readPipelineConsole(f.db, scope);
    expect(evidence.workflow.pendingIntakeCount).toBe(1); expect(evidence.runs[0].latestObservation).toBe("paused");
    expect(JSON.stringify(evidence)).not.toContain("private company payload");
  });
  it("retains held custody across restarts and excludes foreign paused work from resume", async () => {
    await pause();
    await holdPipelineIntake(f.db, message()); await holdPipelineIntake(f.db, message());
    await holdPipelineIntake(f.db, message("workspace-b")); resume();
    const sent: PipelineMessage[] = []; const queue = { send: vi.fn(async (value: PipelineMessage) => { sent.push(value); return queueSendResponse(); }) };
    await drainHeldPipelineIntake(f.db, queue, scope);
    expect(sent).toHaveLength(1); expect(sent[0].metadata.workspace_id).toBe(scope.workspaceId);
    expect(sent[0].metadata.intake_event_id).toMatch(/^[a-f0-9]{64}$/); expect(sent[0].metadata.intake_event_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(f.sql.prepare("SELECT COUNT(*) AS n FROM pipeline_paused_intake").get()?.n).toBe(2);
    await receiveHeldIntake(f.db, sent[0]); await receiveHeldIntake(f.db, sent[0]);
    expect(f.sql.prepare("SELECT COUNT(*) AS n FROM pipeline_intake_receipts").get()?.n).toBe(1);
    expect((await readPipelineConsole(f.db, scope)).workflow.pendingIntakeCount).toBe(0);
  });
  it("retains uncertain Queue sends and retries after a lease with exactly the same admitted event identity", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-10T12:00:00Z"));
    await pause(); await holdPipelineIntake(f.db, message()); resume();
    const sent: PipelineMessage[] = [];
    const queue = { send: vi.fn(async (value: PipelineMessage) => { sent.push(value); if (sent.length === 1) throw new Error("acknowledgement lost"); return queueSendResponse(); }) };
    await drainHeldPipelineIntake(f.db, queue);
    expect((await readPipelineConsole(f.db, scope)).workflow.pendingIntakeCount).toBe(1);
    expect((await readPipelineConsole(f.db, scope)).workflow.deliveryUnconfirmedCount).toBe(1);
    await drainHeldPipelineIntake(f.db, queue); expect(sent).toHaveLength(1);
    vi.setSystemTime(new Date("2026-11-10T12:02:00Z")); await drainHeldPipelineIntake(f.db, queue);
    expect(sent).toHaveLength(2); expect(sent[1]).toEqual(sent[0]);
    await receiveHeldIntake(f.db, sent[0]); await receiveHeldIntake(f.db, sent[1]);
    expect((await readPipelineConsole(f.db, scope)).workflow.pendingIntakeCount).toBe(0);
    expect(f.sql.prepare("SELECT COUNT(*) AS n FROM pipeline_intake_receipts").get()?.n).toBe(1);
  });
  it("recovers a sent envelope whose consumer never confirmed custody after the receipt lease expires", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-10T12:00:00Z"));
    await pause(); await holdPipelineIntake(f.db, message()); resume();
    const sent: PipelineMessage[] = [], queue = { send: vi.fn(async (value: PipelineMessage) => { sent.push(value); return queueSendResponse(); }) };
    await drainHeldPipelineIntake(f.db, queue);
    vi.setSystemTime(new Date("2026-11-10T12:04:00Z")); await drainHeldPipelineIntake(f.db, queue); expect(sent).toHaveLength(1);
    vi.setSystemTime(new Date("2026-11-10T12:06:00Z")); await drainHeldPipelineIntake(f.db, queue);
    expect(sent).toHaveLength(2); expect(sent[1]).toEqual(sent[0]);
    await receiveHeldIntake(f.db, sent[0]); await receiveHeldIntake(f.db, sent[1]);
    vi.setSystemTime(new Date("2026-11-10T13:00:00Z")); await drainHeldPipelineIntake(f.db, queue); expect(sent).toHaveLength(2);
    expect((await readPipelineConsole(f.db, scope)).workflow.pendingIntakeCount).toBe(0);
  });
  it("allows only one active drain lease and rejects altered delivered data", async () => {
    await pause(); await holdPipelineIntake(f.db, message()); resume();
    const sent: PipelineMessage[] = [], queue = { send: vi.fn(async (value: PipelineMessage) => { sent.push(value); return queueSendResponse(); }) };
    await Promise.all([drainHeldPipelineIntake(f.db, queue), drainHeldPipelineIntake(f.db, queue)]);
    expect(sent).toHaveLength(1);
    const forged = structuredClone(sent[0]); forged.payload.name = "altered source data";
    await expect(receiveHeldIntake(f.db, forged)).rejects.toThrow("hash_mismatch");
    expect((await readPipelineConsole(f.db, scope)).workflow.pendingIntakeCount).toBe(1);
  });
});
