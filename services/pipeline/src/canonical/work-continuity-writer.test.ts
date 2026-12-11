/**
 * Work & ContinuityRun Canonical Writer Tests — G-20
 *
 * Tests the first-class Work, Decision, Commitment and ContinuityRun write paths.
 */

import { describe, it, expect } from "vitest";
import {
  WorkCanonicalWriter,
  DecisionCanonicalWriter,
  CommitmentCanonicalWriter,
  ContinuityRunCanonicalWriter,
} from "./work-continuity-writer";
import type {
  CanonicalWorkRecord,
  CanonicalDecisionRecord,
  CanonicalCommitmentRecord,
  CanonicalContinuityRun,
} from "./work-continuity-writer";

function makeNeonSql() {
  const handler = (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const q = strings.join("?");
    // Readback queries must see the row so the write is confirmed.
    return Promise.resolve(
      q.includes("SELECT") ? [{ ok: 1, write_revision: 0, write_intent_id: null }] : ([] as any[])
    );
  };
  return handler as any;
}

function sampleWork(overrides?: Partial<CanonicalWorkRecord>): CanonicalWorkRecord {
  return {
    work_id: "work-renewal-001",
    tenant_id: "tenant-abc",
    work_type: "renewal_intervention",
    title: "Acme Corp Renewal Review",
    objective: "Ensure successful renewal of Acme Corp contract",
    status: "in_progress",
    priority: "high",
    owner_id: "user-cs-lead",
    initiator: "system-signal-engine",
    human_participants: ["user-cs-lead", "user-cs-manager"],
    ai_participants: ["cs-twin"],
    assigned_agent_ids: ["agent-renewal-specialist"],
    related_entity_ids: ["Account:acct-acme", "Subscription:sub-acme-001"],
    related_kpi_ids: ["kpi-nrr-001"],
    context_contract: {
      tenant_id: "tenant-abc",
      workspace_id: "cs-workspace",
      work_id: "work-renewal-001",
      role: "customer_success",
      department: "cs",
      entities_in_scope: [{ entity_type: "Account", entity_id: "acct-acme" }],
      kpis_in_scope: ["kpi-nrr-001"],
      signals_in_scope: ["sig-renewal-risk-001"],
      allowed_capabilities: ["prepare_renewal_brief", "send_followup"],
      authority_boundary: "proposal_only",
      sensitivity_level: "confidential",
      snapshot_timestamp: new Date().toISOString(),
    },
    current_holder: "cs-twin",
    handoff_state: "delegated_to_twin",
    ...overrides,
  };
}

function sampleDecision(overrides?: Partial<CanonicalDecisionRecord>): CanonicalDecisionRecord {
  return {
    decision_id: "decision-001",
    tenant_id: "tenant-abc",
    title: "Renewal Strategy Decision",
    question: "Should we offer a discount to retain Acme Corp?",
    decision: "Offer 10% discount with 2-year commitment",
    rationale: "Customer health score dropped; champion left; competitor offering 15% discount",
    alternatives: ["No discount", "15% discount", "Switch to annual billing"],
    decided_by: "user-cs-manager",
    authority_basis: "CS Manager discount authority up to 15%",
    decided_at: new Date().toISOString(),
    work_id: "work-renewal-001",
    ...overrides,
  };
}

function sampleCommitment(
  overrides?: Partial<CanonicalCommitmentRecord>
): CanonicalCommitmentRecord {
  return {
    commitment_id: "commitment-001",
    tenant_id: "tenant-abc",
    statement: "Schedule renewal review meeting with Acme Corp by Friday",
    committed_by: "cs-twin",
    committed_to: "user-cs-lead",
    due_at: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
    owner_id: "user-cs-lead",
    ...overrides,
  };
}

function sampleContinuityRun(overrides?: Partial<CanonicalContinuityRun>): CanonicalContinuityRun {
  return {
    run_id: "run-001",
    tenant_id: "tenant-abc",
    work_id: "work-renewal-001",
    trace_id: "trace-001",
    correlation_id: "corr-001",
    intent_source: "signal-engine",
    intent_description: "Renewal risk signal triggered for Acme Corp",
    ...overrides,
  };
}

describe("WorkCanonicalWriter", () => {
  it("writes a Work record successfully", async () => {
    const writer = new WorkCanonicalWriter(makeNeonSql());
    const result = await writer.write(sampleWork());

    expect(result.success).toBe(true);
    expect(result.record_type).toBe("work");
    expect(result.record_id).toBe("work-renewal-001");
    expect(result.neon_written).toBe(true);
  });

  it("handles write failure gracefully", async () => {
    const failSql = (() => {
      throw new Error("DB connection failed");
    }) as any;
    const writer = new WorkCanonicalWriter(failSql);
    const result = await writer.write(sampleWork());

    expect(result.success).toBe(false);
    expect(result.error).toBe("DB connection failed");
  });
});

describe("DecisionCanonicalWriter", () => {
  it("writes a Decision record successfully", async () => {
    const writer = new DecisionCanonicalWriter(makeNeonSql());
    const result = await writer.write(sampleDecision());

    expect(result.success).toBe(true);
    expect(result.record_type).toBe("decision");
    expect(result.record_id).toBe("decision-001");
    expect(result.neon_written).toBe(true);
  });

  it("handles write failure gracefully", async () => {
    const failSql = (() => {
      throw new Error("DB connection failed");
    }) as any;
    const writer = new DecisionCanonicalWriter(failSql);
    const result = await writer.write(sampleDecision());

    expect(result.success).toBe(false);
    expect(result.error).toBe("DB connection failed");
  });
});

describe("CommitmentCanonicalWriter", () => {
  it("writes a Commitment record successfully", async () => {
    const writer = new CommitmentCanonicalWriter(makeNeonSql());
    const result = await writer.write(sampleCommitment());

    expect(result.success).toBe(true);
    expect(result.record_type).toBe("commitment");
    expect(result.record_id).toBe("commitment-001");
    expect(result.neon_written).toBe(true);
  });

  it("handles write failure gracefully", async () => {
    const failSql = (() => {
      throw new Error("DB connection failed");
    }) as any;
    const writer = new CommitmentCanonicalWriter(failSql);
    const result = await writer.write(sampleCommitment());

    expect(result.success).toBe(false);
    expect(result.error).toBe("DB connection failed");
  });
});

describe("ContinuityRunCanonicalWriter", () => {
  it("writes a ContinuityRun record successfully", async () => {
    const writer = new ContinuityRunCanonicalWriter(makeNeonSql());
    const result = await writer.write(sampleContinuityRun());

    expect(result.success).toBe(true);
    expect(result.record_type).toBe("continuity_run");
    expect(result.record_id).toBe("run-001");
    expect(result.neon_written).toBe(true);
  });

  it("handles write failure gracefully", async () => {
    const failSql = (() => {
      throw new Error("DB connection failed");
    }) as any;
    const writer = new ContinuityRunCanonicalWriter(failSql);
    const result = await writer.write(sampleContinuityRun());

    expect(result.success).toBe(false);
    expect(result.error).toBe("DB connection failed");
  });

  it("appends stage transition", async () => {
    const writer = new ContinuityRunCanonicalWriter(makeNeonSql());
    // Should not throw
    await writer.appendStage("tenant-abc", "run-001", "governance", "governance-engine", "allowed");
  });

  it("returns false when tenant_id is missing (fail-closed)", async () => {
    const writer = new ContinuityRunCanonicalWriter(makeNeonSql());
    const advanced = await writer.appendStage("", "run-001", "governance", "governance-engine");
    expect(advanced).toBe(false);
  });

  it("returns false when the run_id does not exist (fail-closed)", async () => {
    const writer = new ContinuityRunCanonicalWriter(async () => []);
    const advanced = await writer.appendStage(
      "tenant-abc",
      "run-missing",
      "governance",
      "governance-engine",
      "allowed"
    );
    expect(advanced).toBe(false);
  });

  it("returns true when a run row matched under tenant scope", async () => {
    const queries: string[] = [];
    const hitSql = ((strings: TemplateStringsArray) => {
      queries.push(strings.join("?").replace(/\s+/g, " ").trim());
      return Promise.resolve([{ run_id: "run-001", write_revision: 0, write_intent_id: null }]);
    }) as any;
    const writer = new ContinuityRunCanonicalWriter(hitSql);
    const advanced = await writer.appendStage(
      "tenant-abc",
      "run-001",
      "governance",
      "governance-engine",
      "allowed"
    );
    expect(advanced).toBe(true);
    expect(queries.some((q) => q.includes("tenant_id"))).toBe(true);
  });

  it("refuses foreign-tenant run advancement even when run_id exists elsewhere", async () => {
    const queries: string[] = [];
    const missSql = ((strings: TemplateStringsArray) => {
      queries.push(strings.join("?").replace(/\s+/g, " ").trim());
      return Promise.resolve([]);
    }) as any;
    const writer = new ContinuityRunCanonicalWriter(missSql);
    const advanced = await writer.appendStage(
      "tenant-trusted",
      "run-foreign",
      "governance",
      "governance-engine"
    );
    expect(advanced).toBe(false);
    expect(queries.some((q) => q.includes("tenant_id"))).toBe(true);
  });

  it("binds work_id when provided so run_id alone is insufficient", async () => {
    const queries: string[] = [];
    const hitSql = ((strings: TemplateStringsArray) => {
      queries.push(strings.join("?").replace(/\s+/g, " ").trim());
      return Promise.resolve([{ run_id: "run-001", write_revision: 0, write_intent_id: null }]);
    }) as any;
    const writer = new ContinuityRunCanonicalWriter(hitSql);
    await writer.appendStage("tenant-abc", "run-001", "execution", "hermes", "started", undefined, {
      workId: "work-renewal-001",
    });
    expect(queries.some((q) => q.includes("work_id"))).toBe(true);
  });
});

describe("WorkCanonicalWriter upsert continuity fields (G51)", () => {
  it("refreshes mutable continuity fields on conflict", async () => {
    const queries: string[] = [];
    const sql = ((strings: TemplateStringsArray) => {
      const q = strings.join("?").replace(/\s+/g, " ").trim();
      queries.push(q);
      return Promise.resolve(
        q.includes("SELECT") ? [{ ok: 1, write_revision: 0, write_intent_id: null }] : []
      );
    }) as any;
    const writer = new WorkCanonicalWriter(sql);
    await writer.write(
      sampleWork({
        objective: "Updated renewal objective",
        related_kpi_ids: ["kpi-nrr-002"],
        context_contract: {
          work_id: "work-renewal-001",
          snapshot_timestamp: "2026-10-02T00:00:00.000Z",
        },
        last_context_at: "2026-10-02T12:00:00.000Z",
        previous_holder: "user-cs-lead",
        continuity_thread_id: "thread-renewal-001",
      })
    );
    const upsert = queries.find((q) => q.includes("ON CONFLICT"));
    expect(upsert).toBeDefined();
    for (const field of [
      "objective",
      "related_kpi_ids",
      "context_contract",
      "last_context_at",
      "previous_holder",
      "continuity_thread_id",
    ]) {
      expect(upsert).toContain(field);
    }
  });
});
