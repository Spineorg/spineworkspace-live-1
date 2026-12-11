import { beforeEach, expect, it, vi } from "vitest";
const { sql } = vi.hoisted(() => ({ sql: vi.fn() }));
vi.mock("../canonical/sql-client", () => ({ createCanonicalSql: async () => sql }));
import { readWorkResumption } from "./continuity-resume";

const row = { run_id: "run-fixture", tenant_id: "tenant", workspace_id: "workspace", actor_id: "actor", work_id: "work",
  execution_plan_id: "xpl_fixture", plan_hash: "a".repeat(64), execution_id: "execution", reconciliation_id: "receipt", reconciliation_state: "reconciled" };
const request = (headers: Record<string, string> = {}, extra = "") => new Request(
  `https://pipeline/v1/continuity-resume?work_id=work&plan_id=xpl_fixture&execution_id=execution&receipt_id=receipt&plan_hash=${row.plan_hash}${extra}`,
  { headers: { "x-service-secret": "fixture-secret", "x-tenant-id": "tenant", "x-workspace-id": "workspace", "x-actor-id": "actor", ...headers } });
beforeEach(() => { vi.resetAllMocks(); sql.mockResolvedValue([row]); });
it("reads an exact saved continuity record without exposing raw source metadata", async () => {
  sql.mockResolvedValue([{ ...row, metadata: { private: "must not escape" } }]);
  const response = await readWorkResumption(request(), { SERVICE_SECRET: "fixture-secret" });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ scope: { tenantId: "tenant", workspaceId: "workspace", actorId: "actor" }, workId: "work",
    planId: "xpl_fixture", planHash: row.plan_hash, executionId: "execution", receiptId: "receipt", state: "ready", continuityRunId: "run-fixture" });
  const [strings, ...bindings] = sql.mock.calls[0];
  expect(strings.join(" ")).toContain("metadata->>'workspace_id'");
  expect(bindings).toEqual(["tenant", "work", "execution", "receipt", "workspace", "actor", "xpl_fixture", row.plan_hash]);
});
it("does not accept a cf-worker header as private-service authentication", async () => {
  expect((await readWorkResumption(request({ "x-service-secret": "", "cf-worker": "forged" }), { SERVICE_SECRET: "fixture-secret" })).status).toBe(403);
  expect(sql).not.toHaveBeenCalled();
});
it("requires a complete unambiguous request scope", async () => {
  for (const [headers, extra] of [[{ "x-workspace-id": "" }, ""], [{}, "&tenant_id=foreign"], [{}, "&work_id=another"]] as const)
    expect((await readWorkResumption(request(headers, extra), { SERVICE_SECRET: "fixture-secret" })).status).toBe(400);
  expect(sql).not.toHaveBeenCalled();
});
it("distinguishes absent promotion from unavailable or mismatching readback", async () => {
  sql.mockResolvedValue([]);
  expect((await (await readWorkResumption(request(), { SERVICE_SECRET: "fixture-secret" })).json()).state).toBe("pending");
  for (const changed of [{ workspace_id: "other" }, { actor_id: "other" }, { execution_plan_id: "xpl_other" }, { reconciliation_id: "other" }, { plan_hash: "b".repeat(64) }]) {
    sql.mockResolvedValue([{ ...row, ...changed }]);
    expect((await readWorkResumption(request(), { SERVICE_SECRET: "fixture-secret" })).status).toBe(503);
  }
  sql.mockResolvedValue([row, row]); expect((await readWorkResumption(request(), { SERVICE_SECRET: "fixture-secret" })).status).toBe(409);
  sql.mockRejectedValue(new Error("owner offline")); expect((await readWorkResumption(request(), { SERVICE_SECRET: "fixture-secret" })).status).toBe(503);
});
