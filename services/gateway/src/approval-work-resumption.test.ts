import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ApprovalOutcome } from "@spineworkspace/contracts";
import { readApprovalWorkResumption } from "./approval-work-resumption";
const scope = { tenantId: "tenant", workspaceId: "workspace", actorId: "actor", membershipRole: "admin", productSessionVerified: true };
let raw: DatabaseSync;
let db: D1Database;
let outcome: ApprovalOutcome;
const pipeline = { fetch: vi.fn<(request: Request) => Promise<Response>>() };
function call(actor = "actor") { return readApprovalWorkResumption(outcome, actor, scope, { db, pipeline, serviceSecret: "fixture-secret" }); }
beforeEach(() => {
  vi.resetAllMocks(); raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE entity_spine(entity_spine_id TEXT, tenant_id TEXT, primary_workspace_id TEXT, owner_user_id TEXT, canonical_type TEXT, lifecycle_state TEXT, deleted_at TEXT);
    CREATE TABLE spine_entities(id TEXT, tenant_id TEXT, entity_type TEXT, name TEXT, status TEXT, metadata TEXT);
    INSERT INTO entity_spine VALUES('work','tenant','workspace','actor','work','active',NULL);
    INSERT INTO spine_entities VALUES('work','tenant','work','Continue fixture work','active','{"owner_user_id":"actor","workspaceId":"workspace"}');`);
  db = { prepare(query: string) { let args: SQLInputValue[] = []; const statement = { bind(...values: SQLInputValue[]) { args = values; return statement; },
    async first() { return raw.prepare(query).get(...args) ?? null; } }; return statement; } } as unknown as D1Database;
  outcome = { scope: { tenantId: "tenant", workspaceId: "workspace" }, execution_plan_id: "xpl_fixture", governance_decision_id: "gvd_fixture", plan_hash: "a".repeat(64),
    work_id: "work", decision: null, history: [], execution: { id: "execution", claimed_at: "2026-11-10T00:00:00Z", receipt: {
      id: "receipt", state: "reconciled", reconciled_at: "2026-11-10T00:01:00Z", expected_effect_count: 1, matched_effect_count: 1, independent_readback_count: 1, verified: true } }, complete: true };
  pipeline.fetch.mockImplementation(async () => Response.json({ scope: { tenantId: "tenant", workspaceId: "workspace", actorId: "actor" },
    planId: outcome.execution_plan_id, planHash: outcome.plan_hash, workId: "work", executionId: "execution", receiptId: "receipt", state: "ready", continuityRunId: "run-fixture" }));
});
afterEach(() => raw.close());
it("restores the same currently owned Work only after exact independent promotion readback", async () => {
  const response = await call(); expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ work: { id: "work", title: "Continue fixture work", state: "active" }, continuity: { state: "ready", runId: "run-fixture" } });
  const request = pipeline.fetch.mock.calls[0][0];
  expect(request.headers.get("x-workspace-id")).toBe("workspace");
  expect(new URL(request.url).searchParams.get("receipt_id")).toBe("receipt");
  expect(raw.prepare("SELECT COUNT(*) AS count FROM spine_entities").get()?.count).toBe(1);
});
it("cannot restore another actor's or workspace's Work, or a mismatched ownership projection", async () => {
  expect((await call("another-actor")).status).toBe(403);
  raw.prepare("UPDATE entity_spine SET primary_workspace_id = 'other'").run();
  expect((await call()).status).toBe(404);
  raw.prepare("UPDATE entity_spine SET primary_workspace_id = 'workspace'").run();
  raw.prepare("UPDATE spine_entities SET metadata = '{}' ").run();
  expect((await call()).status).toBe(404);
  expect(pipeline.fetch).not.toHaveBeenCalled();
});
it("preserves current terminal Work state and never revives it from an old anchor", async () => {
  raw.prepare("UPDATE spine_entities SET status = 'closed'").run();
  expect(await (await call()).json()).toMatchObject({ work: { state: "closed" } });
});
it("keeps pending continuity distinct from missing or foreign evidence", async () => {
  outcome.complete = false;
  expect(await (await call()).json()).toMatchObject({ continuity: { state: "pending", runId: null } });
  expect(pipeline.fetch).not.toHaveBeenCalled();
  outcome.complete = true;
  pipeline.fetch.mockResolvedValue(Response.json({ state: "ready", continuityRunId: "foreign" }));
  expect((await call()).status).toBe(503);
  pipeline.fetch.mockResolvedValue(new Response(null, { status: 503 }));
  expect((await call()).status).toBe(503);
});
