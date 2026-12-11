import { describe, it, expect } from "vitest";
import {
  createInMemoryEvidenceStore,
  createRunEvidenceRecorder,
  EvidenceGuardError,
  foldEvents,
  isAllowedTransition,
  RunEvidenceError,
  RUN_LOGICAL_STATES,
  STATE_PROJECTION,
  type AcceptInput,
} from "./index";

const T = "tenant-1";
const ACTOR = "agent:twin";

function makeInput(over: Partial<AcceptInput> = {}): AcceptInput {
  return {
    run_id: "run-1",
    intent: { source: "twin", description: "Summarise account" },
    actor: { principal_id: "user-1", kind: "human" },
    scope: { tenant_id: T, work_id: "work-1", grant_refs: ["grant-1"], connection_refs: [] },
    versions: {
      agent_definition: { id: "agent-a", version: "3" },
      prompt: { id: "prompt-a", version: "7" },
      policy: { id: "policy-a", version: "2" },
    },
    tool_snapshot: {
      snapshot_id: "ts-1",
      captured_at: "2026-11-05T00:00:00.000Z",
      tools: [{ tool_id: "crm.read", version: "1", eligibility: "eligible" }],
      grants_invocation: false,
    },
    ...over,
  };
}

function setup() {
  const store = createInMemoryEvidenceStore();
  let n = 0;
  let clock = Date.parse("2026-11-05T00:00:00.000Z");
  const recorder = createRunEvidenceRecorder({
    store,
    newId: () => `id-${++n}`,
    now: () => new Date((clock += 1000)).toISOString(),
  });
  return { store, recorder, advance: (ms: number) => (clock += ms) };
}

describe("state map", () => {
  it("projects every logical state and never claims terminal for paused/unknown", () => {
    for (const s of RUN_LOGICAL_STATES) expect(STATE_PROJECTION[s]).toBeDefined();
    expect(STATE_PROJECTION.paused.status).toBe("in_progress");
    expect(STATE_PROJECTION.unknown.status).toBe("in_progress");
    expect(STATE_PROJECTION.unknown.work_hint).toBeNull();
    expect(STATE_PROJECTION.completed.work_hint).toBeNull();
  });

  it("terminal states have no exits", () => {
    for (const s of ["completed", "failed", "cancelled"] as const) {
      for (const to of RUN_LOGICAL_STATES) expect(isAllowedTransition(s, to)).toBe(false);
    }
  });
});

describe("run evidence recorder", () => {
  it("accepts a run idempotently and persists identity, scope, versions, tool snapshot", async () => {
    const { recorder } = setup();
    const view = await recorder.accept(makeInput({ idempotency_key: "k1" }), ACTOR);
    expect(view.logical_state).toBe("accepted");
    expect(view.accepted.versions.prompt.version).toBe("7");
    expect(view.accepted.tool_snapshot.grants_invocation).toBe(false);
    const again = await recorder.accept(makeInput({ run_id: "run-2", idempotency_key: "k1" }), ACTOR);
    expect(again.run_id).toBe("run-1");
  });

  it("runs the happy path and records attempt, usage gap, proposal, approval, receipt", async () => {
    const { recorder } = setup();
    await recorder.accept(makeInput(), ACTOR);
    await recorder.transition(T, "run-1", ACTOR, "preparing-context");
    const { attempt_id } = await recorder.beginAttempt(T, "run-1", ACTOR, {
      kind: "model",
      model: { route_id: "r1", provider: "gateway", model_id: "m" },
    });
    await recorder.linkProposal(T, "run-1", ACTOR, "prop-1");
    await recorder.linkApproval(T, "run-1", ACTOR, { approval_id: "ap-1", kind: "granted" });
    await recorder.linkReceipt(T, "run-1", ACTOR, { receipt_id: "rc-1", issuer: "hermes" });
    await recorder.finishAttempt(T, "run-1", ACTOR, { outcome: "succeeded", output_ref: "blob://x" });
    const done = await recorder.transition(T, "run-1", ACTOR, "completed");

    expect(done.logical_state).toBe("completed");
    expect(done.projection).toMatchObject({ continuity_status: "completed", continuity_stage: "outcome" });
    expect(done.proposal_ids).toEqual(["prop-1"]);
    expect(done.approval_refs[0].approval_id).toBe("ap-1");
    expect(done.receipt_refs[0].receipt_id).toBe("rc-1");
    const attempt = done.attempts.find((a) => a.attempt_id === attempt_id)!;
    expect(attempt.state).toBe("succeeded");
    expect(attempt.usage?.status).toBe("unavailable");
    expect(done.missing_evidence.some((m) => m.kind === "usage")).toBe(true);
  });

  it("rejects illegal and post-terminal transitions", async () => {
    const { recorder } = setup();
    await recorder.accept(makeInput(), ACTOR);
    await expect(recorder.transition(T, "run-1", ACTOR, "completed")).rejects.toMatchObject({
      code: "ILLEGAL_TRANSITION",
    });
    await recorder.transition(T, "run-1", ACTOR, "cancelled");
    await expect(recorder.transition(T, "run-1", ACTOR, "preparing-context")).rejects.toMatchObject({
      code: "TERMINAL",
    });
  });

  it("cannot complete with an open attempt; failed attempt requires the actual error", async () => {
    const { recorder } = setup();
    await recorder.accept(makeInput(), ACTOR);
    await recorder.transition(T, "run-1", ACTOR, "preparing-context");
    await recorder.beginAttempt(T, "run-1", ACTOR, { kind: "model" });
    await expect(recorder.transition(T, "run-1", ACTOR, "completed")).rejects.toMatchObject({
      code: "OPEN_ATTEMPT",
    });
    await expect(
      recorder.finishAttempt(T, "run-1", ACTOR, { outcome: "failed" })
    ).rejects.toBeInstanceOf(RunEvidenceError);
    const v = await recorder.finishAttempt(T, "run-1", ACTOR, {
      outcome: "failed",
      error: { code: "PROVIDER_500", message: "upstream", source: "model", retryable: true, provider_status: 500 } as never,
    });
    expect(v.errors[0].code).toBe("PROVIDER_500");
    expect(v.logical_state).toBe("model-running");
  });

  it("resumes from durable state with a fresh attempt, re-checking authority", async () => {
    const { recorder, store } = setup();
    await recorder.accept(makeInput(), ACTOR);
    await recorder.transition(T, "run-1", ACTOR, "preparing-context");
    const { attempt_id: first } = await recorder.beginAttempt(T, "run-1", ACTOR, { kind: "model" });
    await recorder.saveCheckpoint(T, "run-1", ACTOR, {
      requires_fresh_context: false,
      requires_approval: true,
      cursor: { step: "awaiting-approval" },
    });
    await recorder.finishAttempt(T, "run-1", ACTOR, { outcome: "succeeded" });
    await recorder.transition(T, "run-1", ACTOR, "waiting-for-human");

    // Simulate restart: a brand-new recorder over the same durable store.
    const restarted = createRunEvidenceRecorder({ store });
    const unavailable = await restarted.requestResume(T, "run-1", ACTOR, "unavailable");
    expect(unavailable).toMatchObject({ resumed: false, reason: "authority_unavailable" });
    expect(unavailable.view.logical_state).toBe("waiting-for-human");

    const result = await restarted.requestResume(T, "run-1", ACTOR, "current");
    expect(result.resumed).toBe(true);
    if (!result.resumed) return;
    expect(result.plan.attempt_id).not.toBe(first);
    expect(result.plan.approval_required).toBe(true);
    expect(result.plan.checkpoint?.grants_authority).toBe(false);
    expect(result.view.logical_state).toBe("preparing-context");
    const resumeAttempt = result.view.attempts.at(-1)!;
    expect(resumeAttempt.kind).toBe("resume");
    expect(resumeAttempt.parent_attempt_id).toBe(first);
  });

  it("denied authority on resume fails the run", async () => {
    const { recorder } = setup();
    await recorder.accept(makeInput(), ACTOR);
    await recorder.transition(T, "run-1", ACTOR, "paused");
    const r = await recorder.requestResume(T, "run-1", ACTOR, "denied");
    expect(r).toMatchObject({ resumed: false, reason: "authority_denied" });
    expect(r.view.logical_state).toBe("failed");
    expect(r.view.errors[0].code).toBe("AUTHORITY_DENIED");
  });

  it("recovers an interrupted attempt as unknown, never as success or failure", async () => {
    const { recorder, advance } = setup();
    await recorder.accept(makeInput(), ACTOR);
    await recorder.transition(T, "run-1", ACTOR, "preparing-context");
    await recorder.beginAttempt(T, "run-1", ACTOR, { kind: "model" });
    advance(120_000);
    const { recovered, view } = await recorder.recoverInterrupted(T, "run-1", ACTOR, 60_000);
    expect(recovered).toBe(true);
    expect(view.logical_state).toBe("unknown");
    expect(view.projection.continuity_status).toBe("in_progress");
    expect(view.attempts[0].state).toBe("abandoned");
    expect(view.missing_evidence.some((m) => m.kind === "attempt_outcome")).toBe(true);
  });

  it("refuses private reasoning and oversized payloads", async () => {
    const { recorder } = setup();
    await recorder.accept(makeInput(), ACTOR);
    await recorder.transition(T, "run-1", ACTOR, "preparing-context");
    await recorder.beginAttempt(T, "run-1", ACTOR, { kind: "model" });
    await expect(
      recorder.saveCheckpoint(T, "run-1", ACTOR, {
        requires_fresh_context: false,
        requires_approval: false,
        cursor: { chain_of_thought: "step 1..." } as never,
      })
    ).rejects.toBeInstanceOf(EvidenceGuardError);
    await expect(
      recorder.recordMissingEvidence(T, "run-1", ACTOR, { kind: "other", detail: "x".repeat(5000) })
    ).rejects.toBeInstanceOf(EvidenceGuardError);
  });

  it("fold is deterministic, deduplicates events and flags anomalies", async () => {
    const { recorder, store } = setup();
    await recorder.accept(makeInput(), ACTOR);
    await recorder.transition(T, "run-1", ACTOR, "preparing-context");
    const events = (await store.readEvents(T, "run-1"))!;
    const a = foldEvents([...events, events[1]]);
    const b = foldEvents(events);
    expect(a).toEqual(b);
    expect(foldEvents(events.slice(1))).toBeNull();
  });
});
