/**
 * ContinuityBundle Tests
 *
 * Tests the context compilation process.
 */

import { describe, it, expect } from "vitest";
import { ContinuityBundleCompiler } from "./continuity-bundle.js";
import type { CompileBundleInput } from "./continuity-bundle.js";

function makeNeonSql(
  entityRows?: any[],
  workRows?: any[],
  signalRows?: any[],
  decisionRows?: any[],
  commitmentRows?: any[],
  kpiRows?: any[]
) {
  let callCount = 0;
  const allRows = [
    entityRows ?? [],
    workRows ?? [],
    signalRows ?? [],
    decisionRows ?? [],
    commitmentRows ?? [],
    kpiRows ?? [],
  ];
  const handler = (_strings: TemplateStringsArray, ..._values: unknown[]) => {
    const result = allRows[callCount] ?? [];
    callCount++;
    return Promise.resolve(result as any[]);
  };
  return handler as any;
}

function sampleInput(overrides?: Partial<CompileBundleInput>): CompileBundleInput {
  return {
    tenant_id: "tenant-abc",
    workspace_id: "cs-workspace",
    principal_id: "user-123",
    role: "customer_success",
    department: "cs",
    entity_refs: [{ entity_type: "Account", entity_id: "acct-acme" }],
    work_refs: ["work-renewal-001"],
    scope: "organizational",
    trace_id: "trace-001",
    ...overrides,
  };
}

describe("ContinuityBundleCompiler", () => {
  it("compiles a bundle with entities", async () => {
    const entityRows = [
      { id: "acct-acme", entity_type: "Account", name: "Acme Corp", status: "active" },
    ];
    const compiler = new ContinuityBundleCompiler(makeNeonSql(entityRows));
    const bundle = await compiler.compile(sampleInput());

    expect(bundle.continuity_id).toBeTruthy();
    expect(bundle.tenant_id).toBe("tenant-abc");
    expect(bundle.workspace_id).toBe("cs-workspace");
    expect(bundle.scope).toBe("organizational");
    expect(bundle.principal_id).toBe("user-123");
    expect(bundle.role).toBe("customer_success");
    expect(bundle.entity_anchors.length).toBe(1);
    expect(bundle.entity_anchors[0].entity_id).toBe("acct-acme");
    expect(bundle.entity_anchors[0].entity_name).toBe("Acme Corp");
    expect(bundle.facts.length).toBeGreaterThan(0);
    expect(bundle.facts[0].type).toBe("FACT");
    expect(bundle.freshness.compiled_at).toBeTruthy();
    expect(bundle.retrieval_trace.trace_id).toBe("trace-001");
  });

  it("compiles a bundle with work items", async () => {
    const entityRows = [
      { id: "acct-acme", entity_type: "Account", name: "Acme Corp", status: "active" },
    ];
    const workRows = [
      {
        work_id: "work-renewal-001",
        work_type: "renewal_intervention",
        title: "Acme Renewal",
        status: "in_progress",
        owner_id: "user-cs-lead",
      },
    ];
    const compiler = new ContinuityBundleCompiler(makeNeonSql(entityRows, workRows));
    const bundle = await compiler.compile(sampleInput());

    expect(bundle.work_anchors.length).toBe(1);
    expect(bundle.work_anchors[0].work_id).toBe("work-renewal-001");
    expect(bundle.work_anchors[0].title).toBe("Acme Renewal");
  });

  it("compiles a bundle with signals", async () => {
    const entityRows = [
      { id: "acct-acme", entity_type: "Account", name: "Acme Corp", status: "active" },
    ];
    const workRows: any[] = [];
    const signalRows = [
      {
        signal_id: "sig-001",
        signal_type: "renewal_risk",
        severity: "high",
        status: "active",
        entity_type: "Account",
        entity_id: "acct-acme",
      },
    ];
    const compiler = new ContinuityBundleCompiler(makeNeonSql(entityRows, workRows, signalRows));
    const bundle = await compiler.compile(sampleInput());

    expect(bundle.signals.length).toBe(1);
    expect(bundle.signals[0].signal_id).toBe("sig-001");
    expect(bundle.signals[0].severity).toBe("high");
  });

  it("compiles a bundle with decisions", async () => {
    const entityRows = [
      { id: "acct-acme", entity_type: "Account", name: "Acme Corp", status: "active" },
    ];
    const workRows = [
      {
        work_id: "work-renewal-001",
        work_type: "renewal_intervention",
        title: "Acme Renewal",
        status: "in_progress",
        owner_id: "user-cs-lead",
      },
    ];
    const signalRows: any[] = [];
    const decisionRows = [
      {
        decision_id: "dec-001",
        title: "Discount Decision",
        decision: "Offer 10% discount",
        decided_at: new Date().toISOString(),
        status: "active",
      },
    ];
    const compiler = new ContinuityBundleCompiler(
      makeNeonSql(entityRows, workRows, signalRows, decisionRows)
    );
    const bundle = await compiler.compile(sampleInput());

    expect(bundle.decisions.length).toBe(1);
    expect(bundle.decisions[0].decision_id).toBe("dec-001");
  });

  it("compiles a bundle with commitments", async () => {
    const entityRows = [
      { id: "acct-acme", entity_type: "Account", name: "Acme Corp", status: "active" },
    ];
    const workRows: any[] = [];
    const signalRows: any[] = [];
    const decisionRows: any[] = [];
    const commitmentRows = [
      {
        commitment_id: "com-001",
        statement: "Schedule renewal meeting",
        due_at: new Date(Date.now() + 86400000).toISOString(),
        status: "pending",
        owner_id: "user-cs-lead",
      },
    ];
    const compiler = new ContinuityBundleCompiler(
      makeNeonSql(entityRows, workRows, signalRows, decisionRows, commitmentRows)
    );
    const bundle = await compiler.compile(sampleInput());

    expect(bundle.commitments.length).toBe(1);
    expect(bundle.commitments[0].commitment_id).toBe("com-001");
  });

  it("compiles a bundle with KPIs as facts", async () => {
    const entityRows = [
      { id: "acct-acme", entity_type: "Account", name: "Acme Corp", status: "active" },
    ];
    const workRows: any[] = [];
    const signalRows: any[] = [];
    const decisionRows: any[] = [];
    const commitmentRows: any[] = [];
    const kpiRows = [
      {
        metric_name: "Net Revenue Retention",
        value: 112,
        unit: "%",
        status: "on_track",
        confidence: 0.95,
        freshness_at: new Date().toISOString(),
        entity_type: "Account",
        entity_id: "acct-acme",
      },
    ];
    const compiler = new ContinuityBundleCompiler(
      makeNeonSql(entityRows, workRows, signalRows, decisionRows, commitmentRows, kpiRows)
    );
    const bundle = await compiler.compile(sampleInput());

    expect(bundle.facts.length).toBeGreaterThan(1); // entity fact + KPI fact
    const kpiFact = bundle.facts.find((f) => f.statement.includes("Net Revenue Retention"));
    expect(kpiFact).toBeTruthy();
    expect(kpiFact?.type).toBe("FACT");
  });

  it("includes constraints and permitted capabilities", async () => {
    const compiler = new ContinuityBundleCompiler(makeNeonSql([]));
    const bundle = await compiler.compile(sampleInput());

    expect(bundle.constraints.length).toBeGreaterThan(0);
    expect(bundle.permitted_capabilities.length).toBeGreaterThan(0);
    expect(bundle.policy_ref).toBeTruthy();
  });

  it("includes retrieval trace with latency", async () => {
    const compiler = new ContinuityBundleCompiler(makeNeonSql([]));
    const bundle = await compiler.compile(sampleInput());

    expect(bundle.retrieval_trace.trace_id).toBe("trace-001");
    expect(bundle.retrieval_trace.queries.length).toBeGreaterThan(0);
    expect(bundle.retrieval_trace.total_latency_ms).toBeGreaterThanOrEqual(0);
  });

  it("handles empty entity refs gracefully", async () => {
    const compiler = new ContinuityBundleCompiler(makeNeonSql([]));
    const bundle = await compiler.compile(sampleInput({ entity_refs: [] }));

    expect(bundle.entity_anchors.length).toBe(0);
    expect(bundle.facts.length).toBe(0);
    expect(bundle.signals.length).toBe(0);
  });
});
