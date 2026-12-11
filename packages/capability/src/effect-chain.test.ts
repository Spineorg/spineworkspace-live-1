import { describe, expect, it } from "vitest";
import { contentHash } from "./canonical-json";
import type { ApprovalTokenClaims } from "./approval";
import type { ExecutionPlan } from "./execution-plan";
import type { GovernanceDecision, GovernanceDecisionOutcome } from "./governance";
import {
  MAX_EFFECT_ATTEMPTS,
  applyEffectChainEvent,
  authorizeToolInvocation,
  discoverEligibleTools,
  evaluateResume,
  nextDirective,
  openEffectChain,
  parseEffectProposalDraft,
  userStateFor,
  type CurrentAuthoritySnapshot,
  type EffectChainEvent,
  type EffectChainRecord,
  type PermittedToolSnapshot,
} from "./effect-chain";

const T0 = "2026-11-05T10:00:00.000Z";
const at = (minutes: number) => new Date(Date.parse(T0) + minutes * 60_000).toISOString();

async function makePlan(overrides: Partial<ExecutionPlan> = {}): Promise<ExecutionPlan> {
  const body = {
    tenantId: "t1",
    workspaceId: "w1",
    actorId: "twin_1",
    actorType: "twin",
    capabilityId: "cap.ticket.update",
    toolCapabilityId: "tool.zendesk.ticket.update",
    connectionId: "conn_1",
    normalizedInput: { ticketId: "42", status: "solved" },
    expectedEffects: [
      { kind: "ticket", operation: "update", targetType: "ticket", targetId: "42", description: "Solve ticket 42" },
    ],
    evidenceContext: [{ id: "ev1", kind: "source_record", capturedAt: T0 }],
    riskClass: "medium",
    reversibility: "compensatable",
    route: "connector",
    idempotencyKey: "t1:tool.zendesk.ticket.update:corr_1",
    correlationId: "corr_1",
    createdAt: T0,
    workId: "work_1",
    entityId: "acct_1",
    ...overrides,
  };
  return { id: "xpl_1", ...body, planHash: await contentHash(body) } as unknown as ExecutionPlan;
}

const decisionFor = (plan: ExecutionPlan, outcome: GovernanceDecisionOutcome): GovernanceDecision => ({
  id: "gd_1",
  decision: outcome,
  reasonCodes: [],
  capabilityId: plan.capabilityId,
  toolCapabilityId: plan.toolCapabilityId,
  tenantId: plan.tenantId,
  workspaceId: plan.workspaceId,
  actorId: plan.actorId,
  policySnapshotId: "pol_1",
  policySnapshotHash: "polhash_1",
  evidenceRequirements: [],
  executionPlanId: plan.id,
  planHash: plan.planHash,
  issuedAt: T0,
  expiresAt: at(15),
});

const provenance = {
  proposalId: "prop_1",
  runId: "run_1",
  modelAttemptId: "ma_1",
  contextSnapshotId: "ctx_1",
  capturedAt: T0,
};

async function open(outcome: GovernanceDecisionOutcome): Promise<EffectChainRecord> {
  const plan = await makePlan();
  const result = await openEffectChain({ plan, decision: decisionFor(plan, outcome), provenance, now: T0 });
  if (!result.ok) throw new Error(result.message);
  return result.record;
}

const claims = (record: EffectChainRecord, patch: Partial<ApprovalTokenClaims> = {}): ApprovalTokenClaims => ({
  v: 1,
  jti: "jti_1",
  governanceDecisionId: record.decisionId,
  executionPlanId: record.planId,
  planHash: record.planHash,
  tenantId: record.tenantId,
  workspaceId: record.workspaceId,
  actorId: record.actorId,
  approvedBy: "human_1",
  capabilityId: "cap.ticket.update",
  toolCapabilityId: record.toolCapabilityId,
  connectionId: record.connectionId,
  issuedAt: at(1),
  expiresAt: at(10),
  ...patch,
});

let seq = 0;
const ev = <E extends EffectChainEvent["type"]>(
  type: E,
  minutes: number,
  rest: Omit<Extract<EffectChainEvent, { type: E }>, "type" | "eventId" | "at">
) => ({ type, eventId: `e${++seq}`, at: at(minutes), ...rest }) as unknown as EffectChainEvent;

function step(record: EffectChainRecord, event: EffectChainEvent): EffectChainRecord {
  const result = applyEffectChainEvent(record, event);
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  return result.record;
}

const reconciled = (attemptNumber = 1) =>
  ev("verification_reported", 5, {
    attemptNumber,
    reconciliationId: "rec_1",
    executionId: "exe_1",
    state: "reconciled",
    observationSources: ["provider_read_back"],
    expectedCount: 1,
    matchedCount: 1,
    unexpectedEffectCount: 0,
    readBackAuthoritative: true,
  });

const absent = (attemptNumber = 1) =>
  ev("verification_reported", 5, {
    attemptNumber,
    reconciliationId: "rec_a",
    state: "reconciliation_failed",
    observationSources: ["provider_read_back"],
    expectedCount: 1,
    matchedCount: 0,
    unexpectedEffectCount: 0,
    readBackAuthoritative: true,
  });

const start = (n = 1, minutes = 2) =>
  ev("execution_started", minutes, { attemptNumber: n, idempotencyKey: "t1:tool.zendesk.ticket.update:corr_1" });

const healthy: CurrentAuthoritySnapshot = {
  now: at(3),
  tenantId: "t1",
  workspaceId: "w1",
  actorId: "twin_1",
  actorAuthorized: true,
  toolEligible: true,
  connectionActive: true,
  currentPolicySnapshotHash: "polhash_1",
  contextCurrent: true,
};

describe("proposal draft parsing", () => {
  const valid = {
    capabilityId: "cap.ticket.update",
    input: { ticketId: "42" },
    expectedEffects: [{ description: "Solve ticket 42", targetId: "42" }],
    evidence: [{ id: "ev1", kind: "source_record" }],
    rationale: "Customer confirmed the fix.",
  };

  it("accepts a bounded draft", () => {
    expect(parseEffectProposalDraft(valid).ok).toBe(true);
  });

  it("rejects authority fields rather than ignoring them", () => {
    const result = parseEffectProposalDraft({ ...valid, approved: true, riskClass: "read", tenantId: "t2" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.filter((i) => i.code === "unknown_field").map((i) => i.path).sort()).toEqual([
        "approved",
        "riskClass",
        "tenantId",
      ]);
    }
  });

  it("rejects a draft with no evidence or no effects", () => {
    expect(parseEffectProposalDraft({ ...valid, evidence: [] }).ok).toBe(false);
    expect(parseEffectProposalDraft({ ...valid, expectedEffects: [] }).ok).toBe(false);
    expect(parseEffectProposalDraft("not json object").ok).toBe(false);
  });
});

describe("opening a chain", () => {
  it.each([
    ["allowed", "authorized"],
    ["bounded_delegation", "authorized"],
    ["approval_required", "awaiting_approval"],
    ["denied", "denied"],
    ["blocked", "blocked"],
  ] as const)("maps decision %s to stage %s", async (outcome, stage) => {
    expect((await open(outcome)).stage).toBe(stage);
  });

  it("refuses a plan without a Work", async () => {
    const plan = await makePlan({ workId: undefined });
    const result = await openEffectChain({ plan, decision: decisionFor(plan, "allowed"), provenance });
    expect(result.ok).toBe(false);
  });

  it("refuses a tampered plan and a decision for a different hash", async () => {
    const plan = await makePlan();
    const tampered = { ...plan, normalizedInput: { ticketId: "99" } } as ExecutionPlan;
    const a = await openEffectChain({ plan: tampered, decision: decisionFor(plan, "allowed"), provenance });
    expect(a.ok === false && a.code).toBe("plan_integrity_failed");
    const b = await openEffectChain({ plan, decision: { ...decisionFor(plan, "allowed"), planHash: "other" }, provenance });
    expect(b.ok === false && b.code).toBe("plan_decision_mismatch");
  });
});

describe("governed effect chain, positive path (I05)", () => {
  it("runs proposal to same-Work resume with a verified effect", async () => {
    let r = await open("approval_required");
    expect(nextDirective(r).kind).toBe("request_approval");

    r = step(r, ev("approval_granted", 1, { claims: claims(r) }));
    expect(nextDirective(r)).toMatchObject({ kind: "execute", attemptNumber: 1, approvalJti: "jti_1" });

    r = step(r, start());
    expect(r.attempts[0].state).toBe("in_flight");
    expect(userStateFor(r.stage)).toBe("executing");

    r = step(r, ev("execution_returned", 3, { attemptNumber: 1, executionId: "exe_1", providerReference: "zd_1" }));
    expect(nextDirective(r).kind).toBe("verify");
    expect(userStateFor(r.stage)).toBe("verifying");

    r = step(r, reconciled());
    expect(r.stage).toBe("verified");
    expect(userStateFor(r.stage)).toBe("accepting");

    r = step(r, ev("promotion_decided", 6, { envelopeId: "pe_1", outcome: "PROMOTE" }));
    expect(nextDirective(r).kind).toBe("refresh_projection");
    expect(userStateFor(r.stage)).toBe("accepting");

    r = step(r, ev("projection_refreshed", 7, { invalidationKeys: ["acct_1"] }));
    expect(userStateFor(r.stage)).toBe("completed");
    expect(nextDirective(r)).toMatchObject({ kind: "resume_work", workId: "work_1" });

    r = step(r, ev("work_resumed", 8, { workId: "work_1" }));
    expect(r.stage).toBe("work_resumed");
  });

  it("resumes a different Work only if it is the proposing Work", async () => {
    let r = await open("allowed");
    r = step(r, start());
    r = step(r, ev("execution_returned", 3, { attemptNumber: 1, executionId: "exe_1" }));
    r = step(r, reconciled());
    r = step(r, ev("promotion_decided", 6, { envelopeId: "pe_1", outcome: "PROMOTE" }));
    r = step(r, ev("projection_refreshed", 7, { invalidationKeys: [] }));
    const result = applyEffectChainEvent(r, ev("work_resumed", 8, { workId: "work_other" }));
    expect(result.ok === false && result.code).toBe("work_mismatch");
  });
});

describe("denial and ordering", () => {
  it("never dispatches without the required approval", async () => {
    const r = await open("approval_required");
    const result = applyEffectChainEvent(r, start());
    expect(result.ok === false && result.code).toBe("invalid_transition");
  });

  it("rejects approval for a different plan hash, actor or an expired token", async () => {
    const r = await open("approval_required");
    for (const patch of [{ planHash: "x" }, { actorId: "other" }, { governanceDecisionId: "gd_x" }] as const) {
      const out = applyEffectChainEvent(r, ev("approval_granted", 1, { claims: claims(r, patch) }));
      expect(out.ok === false && out.code).toBe("approval_mismatch");
    }
    const expired = applyEffectChainEvent(r, ev("approval_granted", 11, { claims: claims(r) }));
    expect(expired.ok === false && expired.code).toBe("approval_expired");
  });

  it("stops at denied and blocked decisions", async () => {
    for (const outcome of ["denied", "blocked"] as const) {
      const r = await open(outcome);
      expect(nextDirective(r).kind).toBe("stop");
      expect(applyEffectChainEvent(r, start()).ok).toBe(false);
    }
  });

  it("does not complete on a provider response alone", async () => {
    let r = await open("allowed");
    r = step(r, start());
    r = step(r, ev("execution_returned", 3, { attemptNumber: 1, executionId: "exe_1" }));
    const result = applyEffectChainEvent(
      r,
      ev("verification_reported", 5, {
        attemptNumber: 1,
        reconciliationId: "rec_1",
        state: "reconciled",
        observationSources: ["provider_response"],
        expectedCount: 1,
        matchedCount: 1,
        unexpectedEffectCount: 0,
        readBackAuthoritative: false,
      })
    );
    expect(result.ok === false && result.code).toBe("verification_not_independent");
  });

  it("is idempotent on a redelivered event", async () => {
    const r = await open("allowed");
    const event = start();
    const once = step(r, event);
    const twice = applyEffectChainEvent(once, event);
    expect(twice.ok && twice.duplicate).toBe(true);
    expect(twice.ok && twice.record.attempts).toHaveLength(1);
  });
});

describe("ambiguous outcomes never trigger a second effect (I06)", () => {
  it("lost outcome goes to verification, and cannot be redispatched or cancelled", async () => {
    let r = await open("allowed");
    r = step(r, start());
    r = step(r, ev("execution_outcome_lost", 3, { attemptNumber: 1 }));
    expect(r.stage).toBe("verifying");
    expect(nextDirective(r).kind).toBe("verify");
    expect(applyEffectChainEvent(r, start(2)).ok).toBe(false);
    const cancel = applyEffectChainEvent(r, ev("cancelled", 4, { cancelledBy: "u" }));
    expect(cancel.ok === false && cancel.code).toBe("cancel_after_dispatch");
  });

  it("inconclusive verification stays unknown and needs an operator", async () => {
    let r = await open("allowed");
    r = step(r, start());
    r = step(r, ev("execution_outcome_lost", 3, { attemptNumber: 1 }));
    r = step(
      r,
      ev("verification_reported", 5, {
        attemptNumber: 1,
        reconciliationId: "rec_p",
        state: "partially_reconciled",
        observationSources: ["provider_read_back"],
        expectedCount: 2,
        matchedCount: 1,
        unexpectedEffectCount: 0,
        readBackAuthoritative: true,
      })
    );
    expect(r.stage).toBe("outcome_unknown");
    expect(nextDirective(r).kind).toBe("operator_reconcile");
    expect(userStateFor(r.stage)).toBe("outcome_unknown");
    expect(applyEffectChainEvent(r, start(2)).ok).toBe(false);
    // A later authoritative read-back can still settle it.
    r = step(r, reconciled());
    expect(r.stage).toBe("verified");
  });

  it("a failed read-back without authoritative absence is not proof of absence", async () => {
    let r = await open("allowed");
    r = step(r, start());
    r = step(r, ev("execution_outcome_lost", 3, { attemptNumber: 1 }));
    r = step(r, { ...absent(), eventId: "x1", readBackAuthoritative: false } as EffectChainEvent);
    expect(r.stage).toBe("outcome_unknown");
  });

  it("retries only after authoritative absence, with the same key and fresh approval", async () => {
    let r = await open("approval_required");
    r = step(r, ev("approval_granted", 1, { claims: claims(r, { jti: "jti_1" }) }));
    r = step(r, start());
    r = step(r, ev("execution_returned", 3, { attemptNumber: 1, executionId: "exe_1" }));
    r = step(r, absent());
    expect(r.attempts[0].state).toBe("verified_absent");
    expect(r.stage).toBe("awaiting_approval");

    const reuse = applyEffectChainEvent(r, ev("approval_granted", 6, { claims: claims(r, { jti: "jti_1", expiresAt: at(20) }) }));
    expect(reuse.ok === false && reuse.code).toBe("approval_already_used");

    r = step(r, ev("approval_granted", 6, { claims: claims(r, { jti: "jti_2", expiresAt: at(20) }) }));
    const wrongKey = applyEffectChainEvent(r, ev("execution_started", 7, { attemptNumber: 2, idempotencyKey: "new" }));
    expect(wrongKey.ok === false && wrongKey.code).toBe("idempotency_key_mismatch");
    r = step(r, start(2, 7));
    expect(r.attempts).toHaveLength(2);
  });

  it("bounds attempts", async () => {
    let r = await open("allowed");
    for (let n = 1; n <= MAX_EFFECT_ATTEMPTS; n++) {
      r = step(r, start(n, n * 10));
      r = step(r, ev("execution_returned", n * 10 + 1, { attemptNumber: n, executionId: `exe_${n}` }));
      r = step(r, absent(n));
    }
    expect(r.stage).toBe("failed");
  });

  it("a refusal before provider contact is safe to retry and re-requests approval", async () => {
    let r = await open("approval_required");
    r = step(r, ev("approval_granted", 1, { claims: claims(r) }));
    r = step(r, start());
    const lying = applyEffectChainEvent(
      r,
      { ...ev("execution_refused", 3, { attemptNumber: 1, providerContacted: false, code: "x" }), providerContacted: true } as unknown as EffectChainEvent
    );
    expect(lying.ok === false && lying.code).toBe("refusal_requires_no_provider_contact");
    r = step(r, ev("execution_refused", 3, { attemptNumber: 1, providerContacted: false, code: "approval_replayed" }));
    expect(r.stage).toBe("awaiting_approval");
    expect(r.attempts[0].state).toBe("refused_before_dispatch");
  });

  it("a held or rejected promotion is never presented as completed", async () => {
    let r = await open("allowed");
    r = step(r, start());
    r = step(r, ev("execution_returned", 3, { attemptNumber: 1, executionId: "exe_1" }));
    r = step(r, reconciled());
    const held = step(r, ev("promotion_decided", 6, { envelopeId: "pe_1", outcome: "HOLD" }));
    expect(held.stage).toBe("held");
    expect(userStateFor(held.stage)).not.toBe("completed");
    expect(nextDirective(held).kind).toBe("wait");
    const rejected = step(r, ev("promotion_decided", 6, { envelopeId: "pe_2", outcome: "REJECT" }));
    expect(rejected.stage).toBe("failed");
  });
});

describe("resume checks current authority (I03, I06)", () => {
  it("resumes when everything is current", async () => {
    const r = await open("allowed");
    expect(evaluateResume(r, healthy)).toEqual({ kind: "resume", workId: "work_1" });
  });

  it("denies when the actor lost access, even with an old approval", async () => {
    let r = await open("approval_required");
    r = step(r, ev("approval_granted", 1, { claims: claims(r) }));
    expect(evaluateResume(r, { ...healthy, actorAuthorized: false }).kind).toBe("denied");
    expect(evaluateResume(r, { ...healthy, tenantId: "t2" }).kind).toBe("denied");
    expect(evaluateResume(r, { ...healthy, toolEligible: false }).kind).toBe("denied");
  });

  it("requires regovern on policy change or decision expiry, approval on expiry, context when stale", async () => {
    let r = await open("approval_required");
    r = step(r, ev("approval_granted", 1, { claims: claims(r) }));
    expect(evaluateResume(r, { ...healthy, currentPolicySnapshotHash: "changed" }).kind).toBe("requires_regovern");
    expect(evaluateResume(r, { ...healthy, now: at(16) }).kind).toBe("requires_regovern");
    const noExpiry: EffectChainRecord = { ...r, decisionExpiresAt: undefined };
    expect(evaluateResume(noExpiry, { ...healthy, now: at(11) }).kind).toBe("requires_approval");
    expect(evaluateResume(r, { ...healthy, contextCurrent: false }).kind).toBe("requires_fresh_context");
  });

  it("an interrupted dispatch resumes into verification, never dispatch", async () => {
    let r = await open("allowed");
    r = step(r, start());
    const out = evaluateResume(r, healthy);
    expect(out).toMatchObject({ kind: "verify_first", attemptNumber: 1 });
    const lost = evaluateResume(r, { ...healthy, actorAuthorized: false });
    expect(lost).toMatchObject({ kind: "denied", unresolvedAttempt: 1 });
  });

  it("reports terminal chains", async () => {
    expect(evaluateResume(await open("denied"), healthy)).toEqual({ kind: "terminal", stage: "denied" });
  });
});

describe("tool authorization on every invocation", () => {
  const snapshot: PermittedToolSnapshot = {
    snapshotId: "ts_1",
    runId: "run_1",
    tenantId: "t1",
    workspaceId: "w1",
    actorId: "twin_1",
    capturedAt: T0,
    toolCapabilityIds: ["tool.a", "tool.b"],
  };

  it("consults the probe each call, so a revoked tool is denied on the next call", async () => {
    let allowed = true;
    let calls = 0;
    const probe = async () => {
      calls++;
      return { allowed };
    };
    expect((await authorizeToolInvocation(snapshot, "tool.a", probe)).eligible).toBe(true);
    allowed = false;
    expect((await authorizeToolInvocation(snapshot, "tool.a", probe)).eligible).toBe(false);
    expect(calls).toBe(2);
  });

  it("denies tools outside the snapshot without asking the probe", async () => {
    let calls = 0;
    const result = await authorizeToolInvocation(snapshot, "tool.z", async () => {
      calls++;
      return { allowed: true };
    });
    expect(result).toEqual({ eligible: false, reasonCode: "not_in_permitted_snapshot" });
    expect(calls).toBe(0);
  });

  it("fails closed when authorization is unavailable", async () => {
    const result = await authorizeToolInvocation(snapshot, "tool.a", async () => {
      throw new Error("down");
    });
    expect(result).toEqual({ eligible: false, reasonCode: "authorization_unavailable" });
  });

  it("discovery lists exactly what invocation would allow", async () => {
    const probe = async (q: { toolCapabilityId: string }) => ({ allowed: q.toolCapabilityId === "tool.b" });
    const discovered = await discoverEligibleTools(snapshot, probe);
    expect(discovered).toEqual(["tool.b"]);
    for (const id of snapshot.toolCapabilityIds) {
      expect((await authorizeToolInvocation(snapshot, id, probe)).eligible).toBe(discovered.includes(id));
    }
  });
});
