import { describe, expect, it } from "vitest";
import { completeWorkFromPromotedOutcome, workRecordFromRow } from "./work-completion";

type Call = { query: string; values: unknown[] };

const storedWork = {
  work_id: "work-1",
  tenant_id: "tenant-1",
  workspace_id: "ws-1",
  work_type: "follow_up",
  title: "Follow up",
  objective: "Send the follow-up",
  status: "in_progress",
  priority: "medium",
  owner_id: "user-1",
  initiator: "workbench",
  human_participants: ["user-1"],
  ai_participants: [],
  assigned_agent_ids: [],
  related_entity_ids: ["Account:acct-1"],
  related_kpi_ids: [],
  context_contract: null,
  authority_context: null,
  evidence_refs: [],
  decision_refs: ["dec-1"],
  commitment_refs: [],
  dependency_ids: [],
  blocker_ids: [],
  handoff_state: "human_holding",
  current_holder: "user-1",
  previous_holder: null,
  continuity_thread_id: null,
  proposal_refs: [],
  execution_plan_refs: ["plan-1"],
  outcome_refs: ["outcome:earlier"],
  verification_state: "pending_verification",
  reconciliation_state: "pending",
  next_action: null,
  due_at: null,
  last_context_at: null,
  metadata: { source: "test" },
};

function fakeSql(options: { reconciledRun?: boolean; work?: Record<string, unknown> | null; readbackRevision?: number }) {
  const calls: Call[] = [];
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    calls.push({ query, values });
    if (query.includes("FROM spine.continuity_runs"))
      return Promise.resolve(options.reconciledRun ? [{ run_id: "run-prm-1" }] : []);
    if (query.includes("SELECT * FROM spine.work_records"))
      return Promise.resolve(options.work === null ? [] : [options.work ?? storedWork]);
    if (query.includes("SELECT work_id, write_revision, write_intent_id"))
      return Promise.resolve([{ work_id: "work-1", write_revision: options.readbackRevision ?? 0, write_intent_id: null }]);
    return Promise.resolve([]);
  };
  return { sql: sql as never, calls };
}

const input = { tenantId: "tenant-1", workId: "work-1", executionId: "exec-1", outcomeRefs: ["outcome:provider-comment-1"] };

describe("work completion on the Pipeline path", () => {
  it("refuses to complete work whose Hermes outcome has not been promoted", async () => {
    const { sql, calls } = fakeSql({ reconciledRun: false });
    expect(await completeWorkFromPromotedOutcome(sql, undefined, input)).toEqual({ status: "not_promoted" });
    expect(calls.some((call) => /INSERT INTO spine\.work_records/.test(call.query))).toBe(false);
  });

  it("requires the reconciled run to come from Hermes for this exact execution", async () => {
    const { sql, calls } = fakeSql({ reconciledRun: true });
    await completeWorkFromPromotedOutcome(sql, undefined, input);
    const evidence = calls.find((call) => call.query.includes("FROM spine.continuity_runs"))!;
    expect(evidence.query).toContain("execution_route = 'hermes'");
    expect(evidence.query).toContain("reconciliation_state = 'reconciled'");
    expect(evidence.values).toEqual(["tenant-1", "work-1", "exec-1"]);
  });

  it("completes the work through the canonical writer, keeping every other field", async () => {
    const { sql, calls } = fakeSql({ reconciledRun: true });
    expect(await completeWorkFromPromotedOutcome(sql, undefined, input)).toEqual({ status: "completed", workId: "work-1", runId: "run-prm-1" });
    const write = calls.find((call) => /INSERT INTO spine\.work_records/.test(call.query))!;
    expect(write).toBeDefined();
    expect(write.values).toContain("completed");
    expect(write.values).toContain("verified_in_source_provider");
    expect(write.values).toContain("reconciled");
    expect(write.values).toContain(JSON.stringify(["outcome:earlier", "outcome:provider-comment-1"]));
    expect(write.values).toContain(JSON.stringify(["dec-1"]));
    expect(write.values).toContain("Send the follow-up");
    expect(write.query).toContain("write_revision < EXCLUDED.write_revision");
  });

  it("does not rewrite work that is already completed with the same outcome", async () => {
    const done = { ...storedWork, status: "completed", verification_state: "verified_in_source_provider", reconciliation_state: "reconciled", outcome_refs: ["outcome:earlier", "outcome:provider-comment-1"] };
    const { sql, calls } = fakeSql({ reconciledRun: true, work: done });
    expect((await completeWorkFromPromotedOutcome(sql, undefined, input)).status).toBe("already_completed");
    expect(calls.some((call) => /INSERT INTO spine\.work_records/.test(call.query))).toBe(false);
  });

  it("reports missing work instead of creating it", async () => {
    const { sql } = fakeSql({ reconciledRun: true, work: null });
    expect(await completeWorkFromPromotedOutcome(sql, undefined, input)).toEqual({ status: "not_found" });
  });

  it("reads stored JSON columns whether the driver returns arrays or text", () => {
    const record = workRecordFromRow({ ...storedWork, outcome_refs: '["a","b"]', metadata: '{"k":1}', due_at: new Date("2026-11-22T00:00:00Z") });
    expect(record.outcome_refs).toEqual(["a", "b"]);
    expect(record.metadata).toEqual({ k: 1 });
    expect(record.due_at).toBe("2026-11-22T00:00:00.000Z");
  });
});
