import { describe, expect, it } from "vitest";
import {
  FORTRESS_RATIONALE_REQUIRED,
  FORTRESS_RECORD_TYPES,
  type FortressDecisionTrace,
  type FortressRecord,
  type FortressRecordType,
} from "./fortress.js";
import {
  appendFortressRecord,
  computeRecordHash,
  FortressRationaleRequiredError,
  verifyFortressChain,
  type FortressAppendInput,
  type FortressStore,
  type FortressSubjectKey,
} from "./fortress-writer.js";

/**
 * In-memory fake FortressStore. Append-oriented: records are never mutated in
 * place; `list` returns them in append order per subject stream.
 */
class InMemoryFortressStore implements FortressStore {
  private readonly byStream = new Map<string, FortressRecord[]>();

  private keyOf(k: FortressSubjectKey): string {
    return [k.tenantId, k.recordType ?? "", k.workId ?? "", k.runId ?? ""].join("::");
  }

  async append(record: FortressRecord): Promise<void> {
    const key = this.keyOf({
      tenantId: record.tenantId,
      workId: record.subject.workId,
      runId: record.subject.runId,
    });
    const list = this.byStream.get(key) ?? [];
    list.push(record);
    this.byStream.set(key, list);
  }

  async head(subjectKey: FortressSubjectKey): Promise<{ recordHash: string } | null> {
    const list = this.byStream.get(this.keyOf(subjectKey)) ?? [];
    const last = list[list.length - 1];
    return last?.recordHash ? { recordHash: last.recordHash } : null;
  }

  async list(subjectKey: FortressSubjectKey): Promise<FortressRecord[]> {
    return [...(this.byStream.get(this.keyOf(subjectKey)) ?? [])];
  }
}

function makeTrace(overrides: Partial<FortressDecisionTrace> = {}): FortressDecisionTrace {
  return {
    contextSnapshotRefs: ["ctx_snap_001"],
    evidenceRefs: ["ev_ticket_88"],
    rationaleSummary: "Renewal risk high; propose executive review (summary, not raw CoT).",
    model: { name: "twin-planner", version: "1.2.0" },
    proposalRef: "prop_001",
    approvalRef: "appr_001",
    toolCalls: [
      { tool: "schedule_review", argsSummary: "exec review next week", resultRef: "res_001" },
    ],
    outcomeRefs: ["out_001"],
    verificationState: "pending_verification",
    ...overrides,
  };
}

function makeInput(overrides: Partial<FortressAppendInput> = {}): FortressAppendInput {
  return {
    id: "fr_001",
    tenantId: "tenant_acme",
    workspaceId: "ws_default",
    recordType: "decisions",
    subject: { workId: "work_renewal_99", runId: "run_001", entityRefs: ["acc_99"] },
    actor: { actorType: "twin", actorId: "twin_csm", displayName: "CSM Twin" },
    trace: makeTrace(),
    createdAt: "2026-09-08T12:00:00Z",
    retentionClass: "standard",
    ...overrides,
  };
}

const subjectKey = (recordType?: FortressRecordType): FortressSubjectKey => ({
  tenantId: "tenant_acme",
  recordType,
  workId: "work_renewal_99",
  runId: "run_001",
});

describe("Fortress contract shape", () => {
  it("covers the full canon record-type surface", () => {
    expect(FORTRESS_RECORD_TYPES).toEqual([
      "decisions",
      "approvals",
      "policy_checks",
      "actions",
      "outcomes",
      "verification",
    ]);
  });

  it("requires rationale for governance record types only", () => {
    expect(FORTRESS_RATIONALE_REQUIRED.has("decisions")).toBe(true);
    expect(FORTRESS_RATIONALE_REQUIRED.has("approvals")).toBe(true);
    expect(FORTRESS_RATIONALE_REQUIRED.has("policy_checks")).toBe(true);
    expect(FORTRESS_RATIONALE_REQUIRED.has("outcomes")).toBe(false);
  });

  it("round-trips a decision-trace through the record without loss", () => {
    const input = makeInput();
    const clone: FortressRecord = JSON.parse(JSON.stringify(input));
    expect(clone.trace.rationaleSummary).toBe(input.trace.rationaleSummary);
    expect(clone.trace.contextSnapshotRefs).toEqual(input.trace.contextSnapshotRefs);
    expect(clone.trace.evidenceRefs).toEqual(input.trace.evidenceRefs);
    expect(clone.trace.toolCalls).toEqual(input.trace.toolCalls);
    expect(clone.trace.verificationState).toBe("pending_verification");
    expect(clone.actor.actorType).toBe("twin");
  });

  it("exposes no field that would accept raw chain-of-thought", () => {
    // The only reasoning-bearing field is the rationale SUMMARY. Assert the
    // trace surface carries a summary and no verbatim-reasoning field name.
    const trace = makeTrace();
    const keys = Object.keys(trace);
    expect(keys).toContain("rationaleSummary");
    expect(keys).not.toContain("chainOfThought");
    expect(keys).not.toContain("rawReasoning");
    expect(keys).not.toContain("reasoningTokens");
    expect(keys).not.toContain("thoughts");
  });
});

describe("Fortress append-writer + hash chain", () => {
  it("appends a chain where each record links to the previous hash", async () => {
    const store = new InMemoryFortressStore();

    const r1 = await appendFortressRecord(store, makeInput({ id: "fr_001" }), subjectKey());
    const r2 = await appendFortressRecord(
      store,
      makeInput({ id: "fr_002", createdAt: "2026-09-08T12:05:00Z" }),
      subjectKey()
    );
    const r3 = await appendFortressRecord(
      store,
      makeInput({ id: "fr_003", createdAt: "2026-09-08T12:10:00Z", recordType: "outcomes" }),
      subjectKey()
    );

    expect(r1.prevHash).toBeNull();
    expect(typeof r1.recordHash).toBe("string");
    expect(r2.prevHash).toBe(r1.recordHash);
    expect(r3.prevHash).toBe(r2.recordHash);

    const records = await store.list(subjectKey());
    const verification = await verifyFortressChain(records);
    expect(verification.valid).toBe(true);
  });

  it("detects tampering when an earlier record's content is mutated", async () => {
    const store = new InMemoryFortressStore();
    await appendFortressRecord(store, makeInput({ id: "fr_001" }), subjectKey());
    await appendFortressRecord(
      store,
      makeInput({ id: "fr_002", createdAt: "2026-09-08T12:05:00Z" }),
      subjectKey()
    );
    await appendFortressRecord(
      store,
      makeInput({ id: "fr_003", createdAt: "2026-09-08T12:10:00Z" }),
      subjectKey()
    );

    const records = await store.list(subjectKey());
    // Chain is valid before tampering.
    expect((await verifyFortressChain(records)).valid).toBe(true);

    // Tamper with the FIRST record's rationale summary (content only; hashes
    // left intact, simulating an attacker rewriting history).
    const tampered = records.map((r, i) =>
      i === 0 ? { ...r, trace: { ...r.trace, rationaleSummary: "backdated approval" } } : r
    );

    const verification = await verifyFortressChain(tampered);
    expect(verification.valid).toBe(false);
    expect(verification.brokenAtIndex).toBe(0);
  });

  it("detects a broken prevHash link even if content hashes are self-consistent", async () => {
    const store = new InMemoryFortressStore();
    await appendFortressRecord(store, makeInput({ id: "fr_001" }), subjectKey());
    await appendFortressRecord(
      store,
      makeInput({ id: "fr_002", createdAt: "2026-09-08T12:05:00Z" }),
      subjectKey()
    );

    const records = await store.list(subjectKey());
    // Sever the link: rewrite record 2's prevHash and recompute its own hash so
    // it is internally consistent but no longer chained to record 1.
    const severedPrev = "0".repeat(64);
    const rehashed = await computeRecordHash({ ...records[1] }, severedPrev);
    const broken = [records[0], { ...records[1], prevHash: severedPrev, recordHash: rehashed }];

    const verification = await verifyFortressChain(broken);
    expect(verification.valid).toBe(false);
    expect(verification.brokenAtIndex).toBe(1);
  });

  it("REFUSES to append a governance record missing a rationale summary", async () => {
    const store = new InMemoryFortressStore();
    const bad = makeInput({
      recordType: "approvals",
      trace: makeTrace({ rationaleSummary: "   " }),
    });

    await expect(appendFortressRecord(store, bad, subjectKey())).rejects.toBeInstanceOf(
      FortressRationaleRequiredError
    );
    // Nothing was written.
    expect(await store.list(subjectKey())).toHaveLength(0);
  });

  it("allows non-governance records without a rationale summary", async () => {
    const store = new InMemoryFortressStore();
    const outcome = makeInput({
      id: "fr_outcome",
      recordType: "outcomes",
      trace: makeTrace({ rationaleSummary: "" }),
    });

    const sealed = await appendFortressRecord(store, outcome, subjectKey());
    expect(sealed.recordType).toBe("outcomes");
    expect(sealed.recordHash).toBeTruthy();
  });

  it("produces deterministic hashes for identical content + prevHash", async () => {
    const input = makeInput();
    const a = await computeRecordHash(input, null);
    const b = await computeRecordHash(input, null);
    expect(a).toBe(b);
    const c = await computeRecordHash(input, "abc");
    expect(c).not.toBe(a);
  });
});
