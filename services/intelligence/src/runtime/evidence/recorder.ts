/**
 * RunEvidenceRecorder — the write/read API for durable run evidence.
 *
 * Every method re-reads the durable log, folds it, validates against the
 * current state, then appends. Nothing is cached between calls, so a restarted
 * process, a second Worker isolate, or a resumed run sees the same truth. A
 * browser state change or an in-memory session is never the source.
 *
 * This recorder records evidence ABOUT the run. It does not decide Work
 * status, approve, execute, or accept canonical writes.
 */

import { foldEvents } from "./reducer";
import { SeqConflictError, type RunEvidenceStore } from "./stores";
import { ALLOWED_TRANSITIONS, isAllowedTransition } from "./state-map";
import {
  assertMaxLength,
  EvidenceGuardError,
  MAX_ERROR_MESSAGE_CHARS,
  MAX_SUMMARY_CHARS,
} from "./guards";
import {
  TERMINAL_RUN_STATES,
  type AcceptedRun,
  type ApprovalRef,
  type AttemptFinish,
  type AttemptKind,
  type AttemptStart,
  type Checkpoint,
  type ContextSnapshotRef,
  type MissingEvidence,
  type ModelRef,
  type ReceiptRef,
  type RunEvidenceEvent,
  type RunEvidenceView,
  type RunLogicalState,
  type RuntimeErrorRecord,
  type VersionRef,
} from "./types";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type PlannedEvent = DistributiveOmit<RunEvidenceEvent, "event_id" | "run_id" | "seq" | "at" | "actor">;

export type EvidenceErrorCode =
  | "NOT_FOUND"
  | "ILLEGAL_TRANSITION"
  | "TERMINAL"
  | "OPEN_ATTEMPT"
  | "NO_OPEN_ATTEMPT"
  | "UNKNOWN_ATTEMPT"
  | "INVALID"
  | "CONFLICT";

export class RunEvidenceError extends Error {
  constructor(readonly code: EvidenceErrorCode, message: string) {
    super(message);
    this.name = "RunEvidenceError";
  }
}

export interface RecorderDeps {
  store: RunEvidenceStore;
  now?: () => string;
  newId?: () => string;
}

export interface AcceptInput extends Omit<AcceptedRun, "accepted_at" | "trace_id" | "correlation_id"> {
  run_id?: string;
  trace_id?: string;
  correlation_id?: string;
}

export interface BeginAttemptInput {
  kind: AttemptKind;
  model?: ModelRef;
  prompt?: VersionRef;
  context?: ContextSnapshotRef;
  idempotency_key?: string;
}

export interface FinishAttemptInput extends Omit<AttemptFinish, "ended_at" | "attempt_id"> {
  attempt_id?: string;
}

export interface CheckpointInput {
  attempt_id?: string;
  requires_fresh_context: boolean;
  requires_approval: boolean;
  context_snapshot_id?: string;
  cursor?: Checkpoint["cursor"];
}

export type AuthorityRecheck = "current" | "changed" | "denied" | "unavailable";

export interface ResumePlan {
  attempt_id: string;
  checkpoint: Checkpoint | null;
  fresh_context_required: boolean;
  approval_required: boolean;
}

export type ResumeResult =
  | { resumed: true; plan: ResumePlan; view: RunEvidenceView }
  | { resumed: false; reason: "authority_denied" | "authority_unavailable"; view: RunEvidenceView };

const RESUMABLE: ReadonlySet<RunLogicalState> = new Set([
  "paused",
  "unknown",
  "waiting-for-human",
  "waiting-for-tool",
]);

/** States where an open attempt means a live process is expected to be working. */
const ACTIVE_STATES: ReadonlySet<RunLogicalState> = new Set(["preparing-context", "model-running"]);

export function createRunEvidenceRecorder(deps: RecorderDeps) {
  const { store } = deps;
  const now = deps.now ?? (() => new Date().toISOString());
  const newId = deps.newId ?? (() => crypto.randomUUID());

  async function load(tenantId: string, runId: string): Promise<RunEvidenceView> {
    const events = await store.readEvents(tenantId, runId);
    const view = events ? foldEvents(events) : null;
    if (!view) throw new RunEvidenceError("NOT_FOUND", `No evidence for run ${runId}`);
    return view;
  }

  /**
   * Read -> fold -> plan -> append, retrying once on a seq conflict.
   * `plan` must be pure with respect to the view it is given.
   */
  async function mutate<T>(
    tenantId: string,
    runId: string,
    actor: string,
    plan: (view: RunEvidenceView) => { events: PlannedEvent[]; result: T }
  ): Promise<{ view: RunEvidenceView; result: T }> {
    for (let tries = 0; tries < 3; tries++) {
      const existing = await store.readEvents(tenantId, runId);
      const view = existing ? foldEvents(existing) : null;
      if (!existing || !view) throw new RunEvidenceError("NOT_FOUND", `No evidence for run ${runId}`);

      const { events: planned, result } = plan(view);
      const at = now();
      const appended: RunEvidenceEvent[] = planned.map(
        (p, i) =>
          ({
            ...p,
            event_id: newId(),
            run_id: runId,
            seq: view.last_seq + 1 + i,
            at,
            actor,
          }) as RunEvidenceEvent
      );

      try {
        for (const event of appended) await store.appendEvent(tenantId, event);
      } catch (err) {
        if (err instanceof SeqConflictError) continue;
        throw err;
      }
      const next = foldEvents([...existing, ...appended]);
      if (!next) throw new RunEvidenceError("CONFLICT", `Run ${runId} could not be re-folded`);
      return { view: next, result };
    }
    throw new RunEvidenceError("CONFLICT", `Concurrent writers kept conflicting on run ${runId}`);
  }

  function assertOpen(view: RunEvidenceView): void {
    if (TERMINAL_RUN_STATES.has(view.logical_state)) {
      throw new RunEvidenceError("TERMINAL", `Run ${view.run_id} is ${view.logical_state}`);
    }
  }

  function openAttempt(view: RunEvidenceView) {
    return view.attempts.find((a) => a.attempt_id === view.current_attempt_id && a.state === "started");
  }

  /** Events that close a dangling attempt honestly: outcome unknown, not success. */
  function abandonOpenAttempt(view: RunEvidenceView, at: string, why: string): PlannedEvent[] {
    const open = openAttempt(view);
    if (!open) return [];
    return [
      {
        type: "attempt.finished",
        payload: {
          attempt_id: open.attempt_id,
          outcome: "abandoned",
          ended_at: at,
          latency_ms: Math.max(0, Date.parse(at) - Date.parse(open.started_at)),
          usage: { status: "unavailable" },
        },
      },
      {
        type: "evidence.missing",
        payload: { kind: "attempt_outcome", detail: why, attempt_id: open.attempt_id, recorded_at: at },
      },
    ];
  }

  function planTransition(
    view: RunEvidenceView,
    to: RunLogicalState,
    reason: string | undefined,
    at: string
  ): PlannedEvent[] {
    assertOpen(view);
    if (!isAllowedTransition(view.logical_state, to)) {
      throw new RunEvidenceError(
        "ILLEGAL_TRANSITION",
        `${view.logical_state} -> ${to} not allowed (allowed: ${ALLOWED_TRANSITIONS[view.logical_state].join(", ") || "none"})`
      );
    }
    assertMaxLength("reason", reason, MAX_SUMMARY_CHARS);
    const events: PlannedEvent[] = [];
    if (to === "completed") {
      if (openAttempt(view)) {
        throw new RunEvidenceError("OPEN_ATTEMPT", "Finish the open attempt before completing the run");
      }
    } else if (to === "failed" || to === "cancelled" || to === "paused" || to === "unknown") {
      events.push(...abandonOpenAttempt(view, at, `Run moved to ${to} while attempt was in flight`));
    }
    events.push({ type: "state.changed", payload: { from: view.logical_state, to, reason } });
    return events;
  }

  return {
    async accept(input: AcceptInput, actor: string): Promise<RunEvidenceView> {
      const tenantId = input.scope.tenant_id;
      if (!tenantId || !input.scope.work_id) {
        throw new RunEvidenceError("INVALID", "scope.tenant_id and scope.work_id are required");
      }
      if (input.tool_snapshot.grants_invocation !== false) {
        throw new RunEvidenceError("INVALID", "tool_snapshot must not grant invocation");
      }
      if (input.idempotency_key) {
        const prior = await store.findRunIdByIdempotencyKey(tenantId, input.idempotency_key);
        if (prior) return load(tenantId, prior);
      }
      const runId = input.run_id ?? newId();
      const at = now();
      const accepted: AcceptedRun = {
        intent: input.intent,
        actor: input.actor,
        scope: input.scope,
        versions: input.versions,
        tool_snapshot: input.tool_snapshot,
        trace_id: input.trace_id ?? `trace-${runId}`,
        correlation_id: input.correlation_id ?? `corr-${runId}`,
        causation_id: input.causation_id,
        idempotency_key: input.idempotency_key,
        accepted_at: at,
      };
      const event: RunEvidenceEvent = {
        type: "run.accepted",
        payload: accepted,
        event_id: newId(),
        run_id: runId,
        seq: 1,
        at,
        actor,
      };
      await store.createRun({
        run_id: runId,
        tenant_id: tenantId,
        work_id: input.scope.work_id,
        trace_id: accepted.trace_id,
        correlation_id: accepted.correlation_id,
        causation_id: accepted.causation_id,
        intent_source: input.intent.source,
        intent_description: input.intent.description,
        actor,
        accepted_event: event,
      });
      return load(tenantId, runId);
    },

    getView: load,

    async transition(
      tenantId: string,
      runId: string,
      actor: string,
      to: RunLogicalState,
      reason?: string
    ): Promise<RunEvidenceView> {
      const at = now();
      return (await mutate(tenantId, runId, actor, (view) => ({
        events: planTransition(view, to, reason, at),
        result: null,
      }))).view;
    },

    async beginAttempt(
      tenantId: string,
      runId: string,
      actor: string,
      input: BeginAttemptInput
    ): Promise<{ view: RunEvidenceView; attempt_id: string }> {
      const attemptId = newId();
      const at = now();
      const { view } = await mutate(tenantId, runId, actor, (v) => {
        assertOpen(v);
        if (openAttempt(v)) {
          throw new RunEvidenceError("OPEN_ATTEMPT", `Attempt ${v.current_attempt_id} is still open`);
        }
        const start: AttemptStart = {
          attempt_id: attemptId,
          sequence: v.attempts.length + 1,
          kind: input.kind,
          started_at: at,
          parent_attempt_id: v.attempts.at(-1)?.attempt_id,
          model: input.model,
          prompt: input.prompt,
          context: input.context,
          idempotency_key: input.idempotency_key,
        };
        const events: PlannedEvent[] = [];
        if (input.kind === "model" && v.logical_state !== "model-running") {
          events.push(...planTransition(v, "model-running", "model attempt started", at));
        }
        events.push({ type: "attempt.started", payload: start });
        return { events, result: null };
      });
      return { view, attempt_id: attemptId };
    },

    async finishAttempt(
      tenantId: string,
      runId: string,
      actor: string,
      input: FinishAttemptInput
    ): Promise<RunEvidenceView> {
      const at = now();
      assertMaxLength("output_summary", input.output_summary, MAX_SUMMARY_CHARS);
      assertMaxLength("error.message", input.error?.message, MAX_ERROR_MESSAGE_CHARS);
      if (input.outcome === "failed" && !input.error) {
        throw new RunEvidenceError("INVALID", "A failed attempt must carry the actual error");
      }
      return (await mutate(tenantId, runId, actor, (v) => {
        const open = openAttempt(v);
        if (!open) throw new RunEvidenceError("NO_OPEN_ATTEMPT", "No attempt is open");
        if (input.attempt_id && input.attempt_id !== open.attempt_id) {
          throw new RunEvidenceError("UNKNOWN_ATTEMPT", `${input.attempt_id} is not the open attempt`);
        }
        const usage = input.usage ?? { status: "unavailable" as const };
        const events: PlannedEvent[] = [
          {
            type: "attempt.finished",
            payload: {
              ...input,
              attempt_id: open.attempt_id,
              ended_at: at,
              latency_ms: input.latency_ms ?? Math.max(0, Date.parse(at) - Date.parse(open.started_at)),
              usage,
              error: input.error ? { ...input.error, attempt_id: open.attempt_id } : undefined,
            },
          },
        ];
        if (usage.status === "unavailable" && open.kind === "model" && input.outcome === "succeeded") {
          events.push({
            type: "evidence.missing",
            payload: {
              kind: "usage",
              detail: "Provider did not report token usage",
              attempt_id: open.attempt_id,
              recorded_at: at,
            },
          });
        }
        return { events, result: null };
      })).view;
    },

    async saveCheckpoint(
      tenantId: string,
      runId: string,
      actor: string,
      input: CheckpointInput
    ): Promise<RunEvidenceView> {
      const at = now();
      const checkpointId = newId();
      return (await mutate(tenantId, runId, actor, (v) => {
        assertOpen(v);
        const attemptId = input.attempt_id ?? v.current_attempt_id ?? v.attempts.at(-1)?.attempt_id;
        if (!attemptId || !v.attempts.some((a) => a.attempt_id === attemptId)) {
          throw new RunEvidenceError("UNKNOWN_ATTEMPT", "Checkpoint requires an existing attempt");
        }
        const checkpoint: Checkpoint = {
          checkpoint_id: checkpointId,
          attempt_id: attemptId,
          sequence: (v.latest_checkpoint?.sequence ?? 0) + 1,
          logical_state: v.logical_state,
          created_at: at,
          resume: {
            recheck_authority: true,
            requires_fresh_context: input.requires_fresh_context,
            requires_approval: input.requires_approval,
            context_snapshot_id: input.context_snapshot_id,
          },
          cursor: input.cursor ?? {},
          grants_authority: false,
        };
        return { events: [{ type: "checkpoint.saved", payload: checkpoint }], result: null };
      })).view;
    },

    async linkProposal(tenantId: string, runId: string, actor: string, proposalId: string) {
      return (await mutate(tenantId, runId, actor, (v) => {
        assertOpen(v);
        return { events: [{ type: "proposal.emitted", payload: { proposal_id: proposalId } }], result: null };
      })).view;
    },

    async linkApproval(
      tenantId: string,
      runId: string,
      actor: string,
      ref: Omit<ApprovalRef, "linked_at">
    ) {
      const at = now();
      return (await mutate(tenantId, runId, actor, () => ({
        events: [{ type: "approval.linked", payload: { ...ref, linked_at: at } }],
        result: null,
      }))).view;
    },

    async linkReceipt(
      tenantId: string,
      runId: string,
      actor: string,
      ref: Omit<ReceiptRef, "linked_at">
    ) {
      const at = now();
      return (await mutate(tenantId, runId, actor, () => ({
        events: [{ type: "receipt.linked", payload: { ...ref, linked_at: at } }],
        result: null,
      }))).view;
    },

    async recordMissingEvidence(
      tenantId: string,
      runId: string,
      actor: string,
      input: Omit<MissingEvidence, "recorded_at">
    ) {
      const at = now();
      assertMaxLength("detail", input.detail, MAX_SUMMARY_CHARS);
      return (await mutate(tenantId, runId, actor, () => ({
        events: [{ type: "evidence.missing", payload: { ...input, recorded_at: at } }],
        result: null,
      }))).view;
    },

    async recordError(
      tenantId: string,
      runId: string,
      actor: string,
      input: Omit<RuntimeErrorRecord, "occurred_at">
    ) {
      const at = now();
      assertMaxLength("error.message", input.message, MAX_ERROR_MESSAGE_CHARS);
      return (await mutate(tenantId, runId, actor, () => ({
        events: [{ type: "error.recorded", payload: { ...input, occurred_at: at } }],
        result: null,
      }))).view;
    },

    /**
     * Resume from durable state. Always re-checks authority first (caller
     * supplies the result of the Govern/Work recheck) and always opens a NEW
     * attempt; an old attempt id or checkpoint is never reused as a grant.
     */
    async requestResume(
      tenantId: string,
      runId: string,
      actor: string,
      authority: AuthorityRecheck
    ): Promise<ResumeResult> {
      const at = now();
      const attemptId = newId();
      const { view, result } = await mutate<
        | { kind: "resumed"; plan: ResumePlan }
        | { kind: "denied" }
        | { kind: "unavailable" }
      >(tenantId, runId, actor, (v) => {
        assertOpen(v);
        if (!RESUMABLE.has(v.logical_state)) {
          throw new RunEvidenceError("ILLEGAL_TRANSITION", `Cannot resume from ${v.logical_state}`);
        }
        const checkpoint = v.latest_checkpoint;
        const fresh =
          authority === "changed" ||
          v.logical_state === "unknown" ||
          !checkpoint ||
          checkpoint.resume.requires_fresh_context;
        const approval = checkpoint?.resume.requires_approval ?? false;
        const base: PlannedEvent = {
          type: "resume.requested",
          payload: {
            authority_recheck: authority,
            from_checkpoint_id: checkpoint?.checkpoint_id,
            new_attempt_id: authority === "current" || authority === "changed" ? attemptId : undefined,
            fresh_context_required: fresh,
            approval_required: approval,
          },
        };

        if (authority === "unavailable") {
          return {
            events: [
              base,
              {
                type: "evidence.missing",
                payload: {
                  kind: "authority_recheck",
                  detail: "Authority could not be re-checked; run left as-is (fail closed)",
                  recorded_at: at,
                },
              },
            ],
            result: { kind: "unavailable" as const },
          };
        }
        if (authority === "denied") {
          return {
            events: [
              base,
              {
                type: "error.recorded",
                payload: {
                  code: "AUTHORITY_DENIED",
                  message: "Authority re-check denied resume",
                  source: "authority",
                  retryable: false,
                  occurred_at: at,
                },
              },
              ...planTransition(v, "failed", "authority denied on resume", at),
            ],
            result: { kind: "denied" as const },
          };
        }

        const events: PlannedEvent[] = [base, ...abandonOpenAttempt(v, at, "Superseded by resume")];
        // abandonOpenAttempt events are applied before the transition so the view stays consistent.
        const stateEvents = planTransition(
          { ...v, current_attempt_id: null },
          "preparing-context",
          "resumed from durable evidence",
          at
        );
        events.push(...stateEvents);
        events.push({
          type: "attempt.started",
          payload: {
            attempt_id: attemptId,
            sequence: v.attempts.length + 1,
            kind: "resume",
            started_at: at,
            parent_attempt_id: v.attempts.at(-1)?.attempt_id,
            idempotency_key: `${runId}:resume:${v.attempts.length + 1}`,
          },
        });
        return {
          events,
          result: {
            kind: "resumed" as const,
            plan: {
              attempt_id: attemptId,
              checkpoint,
              fresh_context_required: fresh,
              approval_required: approval,
            },
          },
        };
      });

      if (result.kind === "resumed") return { resumed: true, plan: result.plan, view };
      return {
        resumed: false,
        reason: result.kind === "denied" ? "authority_denied" : "authority_unavailable",
        view,
      };
    },

    /**
     * Restart recovery. If a process died mid-attempt, the attempt outcome is
     * unknown: close it as abandoned, record the gap, and move the run to
     * `unknown`. Never infers success or failure.
     */
    async recoverInterrupted(
      tenantId: string,
      runId: string,
      actor: string,
      staleAfterMs: number
    ): Promise<{ recovered: boolean; view: RunEvidenceView }> {
      const at = now();
      const { view, result } = await mutate(tenantId, runId, actor, (v) => {
        const open = openAttempt(v);
        const stale =
          open &&
          ACTIVE_STATES.has(v.logical_state) &&
          Date.parse(at) - Date.parse(open.started_at) >= staleAfterMs;
        if (!stale) return { events: [], result: false };
        return {
          events: planTransition(v, "unknown", "attempt exceeded liveness window; outcome unknown", at),
          result: true,
        };
      });
      return { recovered: result, view };
    },
  };
}

export type RunEvidenceRecorder = ReturnType<typeof createRunEvidenceRecorder>;
export { EvidenceGuardError };
