/**
 * Durable Work / run / attempt evidence — types (Platform Intelligence Runtime).
 *
 * This module persists EVIDENCE about intelligence runs. It does not own Work
 * authority (Work owner), approval (Govern), effects/receipts (Hermes) or
 * canonical acceptance (Store/Projections). Those appear here only as
 * references.
 *
 * Storage model: an append-only event log carried in the existing
 * spine.continuity_runs.stage_history JSONB (one RunEvidenceEvent per entry,
 * under metadata.intelligence_runtime). Current state is a pure fold over that
 * log (reducer.ts). No new table or migration is required; a dedicated
 * attempts table is an optional later optimisation, not a prerequisite.
 *
 * NEVER persisted: private chain-of-thought. Only operational inputs/outputs by
 * reference, evidence references, user-visible rationale and decision
 * summaries. guards.ts rejects reasoning-shaped keys on every append.
 */

export const EVIDENCE_SCHEMA_VERSION = 1 as const;

/** Logical run states required by the intelligence-runtime spec §5. */
export const RUN_LOGICAL_STATES = [
  "accepted",
  "preparing-context",
  "model-running",
  "waiting-for-human",
  "waiting-for-tool",
  "paused",
  "completed",
  "failed",
  "cancelled",
  "unknown",
] as const;
export type RunLogicalState = (typeof RUN_LOGICAL_STATES)[number];

export const TERMINAL_RUN_STATES: ReadonlySet<RunLogicalState> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

/** Mirrors packages/spine-schema ContinuityRunStage / ContinuityRunStatus. */
export type ContinuityRunStage =
  | "intent"
  | "context_assembly"
  | "capability_selection"
  | "governance"
  | "execution"
  | "outcome"
  | "verification"
  | "reconciliation"
  | "canonical_refresh";
export type ContinuityRunStatus = "in_progress" | "completed" | "failed" | "cancelled";

/**
 * Subset of spine-schema WorkStatus the runtime may SUGGEST. The Work owner
 * decides; this module never writes Work.
 */
export type WorkStatusHint = "in_progress" | "waiting_approval" | "waiting_input";

// ─── Identity, actor, scope, versions ───────────────────────────────────────

export interface RunActor {
  principal_id: string;
  kind: "human" | "agent" | "system";
  /** Human the agent/system acts for, when delegated. */
  on_behalf_of?: string;
}

export interface RunScope {
  tenant_id: string;
  workspace_id?: string;
  work_id: string;
  role?: string;
  /** Grant / authority references resolved at acceptance. References, not credentials. */
  grant_refs: string[];
  connection_refs: string[];
  /** Reference to the Work context contract in force. */
  context_contract_ref?: string;
}

export interface VersionRef {
  id: string;
  version: string;
  digest?: string;
}

export interface ModelRef {
  route_id: string;
  provider: string;
  model_id: string;
  version?: string;
}

export interface ContextSnapshotRef {
  snapshot_id: string;
  version?: string;
  assembled_at: string;
  freshness: "fresh" | "stale" | "unknown";
  source_anchor_count?: number;
  /** Explicit unknowns the context assembler reported. */
  unknowns?: string[];
}

export interface ToolSnapshotEntry {
  tool_id: string;
  capability_id?: string;
  version: string;
  eligibility: "eligible" | "ineligible";
  reason?: string;
}

/**
 * Tools the run was permitted to see at acceptance. A snapshot is NOT a grant:
 * every invocation re-authorizes (spec §5).
 */
export interface ToolSnapshot {
  snapshot_id: string;
  captured_at: string;
  tools: ToolSnapshotEntry[];
  digest?: string;
  grants_invocation: false;
}

export interface RunVersions {
  agent_definition: VersionRef;
  prompt: VersionRef;
  policy: VersionRef;
}

export interface AcceptedRun {
  intent: { source: string; description: string };
  actor: RunActor;
  scope: RunScope;
  versions: RunVersions;
  tool_snapshot: ToolSnapshot;
  trace_id: string;
  correlation_id: string;
  causation_id?: string;
  /** Caller-supplied key; a repeat accept with the same key returns the same run. */
  idempotency_key?: string;
  accepted_at: string;
}

// ─── Attempts ───────────────────────────────────────────────────────────────

export type AttemptKind = "model" | "tool" | "resume";
export type AttemptState = "started" | "succeeded" | "failed" | "abandoned";

export interface AttemptUsage {
  /** "unavailable" is a truthful value: never fill in estimated numbers. */
  status: "reported" | "unavailable";
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  cost_micros_usd?: number;
}

export type RuntimeErrorSource =
  | "model"
  | "tool"
  | "context"
  | "govern"
  | "validation"
  | "authority"
  | "runtime";

export interface RuntimeErrorRecord {
  code: string;
  message: string;
  source: RuntimeErrorSource;
  retryable: boolean;
  occurred_at: string;
  attempt_id?: string;
  provider_status?: number;
}

export interface AttemptStart {
  attempt_id: string;
  /** 1-based, strictly increasing within the run. */
  sequence: number;
  kind: AttemptKind;
  started_at: string;
  parent_attempt_id?: string;
  model?: ModelRef;
  prompt?: VersionRef;
  context?: ContextSnapshotRef;
  /** Key the downstream effect owner dedupes on; protects resume from duplicate effects. */
  idempotency_key?: string;
}

export interface AttemptFinish {
  attempt_id: string;
  outcome: "succeeded" | "failed" | "abandoned";
  ended_at: string;
  latency_ms?: number;
  usage?: AttemptUsage;
  error?: RuntimeErrorRecord;
  /** Reference to the stored result (never the reasoning). */
  output_ref?: string;
  /** User-visible rationale / decision summary, bounded. */
  output_summary?: string;
}

export interface AttemptRecord extends AttemptStart {
  state: AttemptState;
  ended_at?: string;
  latency_ms?: number;
  usage?: AttemptUsage;
  error?: RuntimeErrorRecord;
  output_ref?: string;
  output_summary?: string;
}

// ─── Checkpoints, references, missing evidence ──────────────────────────────

export interface Checkpoint {
  checkpoint_id: string;
  attempt_id: string;
  /** Increases within the run. */
  sequence: number;
  logical_state: RunLogicalState;
  created_at: string;
  /** What must be true before this checkpoint may be resumed from. */
  resume: {
    /** Always true: an old checkpoint is not a continuing grant. */
    recheck_authority: true;
    requires_fresh_context: boolean;
    requires_approval: boolean;
    context_snapshot_id?: string;
  };
  /** Small opaque cursor, e.g. { step, pending_tool_call_id }. Reasoning-free. */
  cursor: Record<string, string | number | boolean | null>;
  /** True: this checkpoint conveys no authority. */
  grants_authority: false;
}

export interface ApprovalRef {
  approval_id: string;
  kind: "requested" | "granted" | "denied" | "expired";
  linked_at: string;
}

export interface ReceiptRef {
  receipt_id: string;
  /** Owner of the receipt (Hermes, connector, Work). */
  issuer: string;
  linked_at: string;
}

export type MissingEvidenceKind =
  | "context_source"
  | "usage"
  | "model_output"
  | "approval"
  | "receipt"
  | "attempt_outcome"
  | "authority_recheck"
  | "other";

export interface MissingEvidence {
  kind: MissingEvidenceKind;
  detail: string;
  attempt_id?: string;
  recorded_at: string;
}

// ─── Events (the persisted unit) ────────────────────────────────────────────

interface EventBase {
  /** Idempotency key for the event itself; duplicates are ignored on fold. */
  event_id: string;
  run_id: string;
  /** 1-based position in the run's log. */
  seq: number;
  at: string;
  /** Principal that caused the event. */
  actor: string;
}

export type RunEvidenceEvent = EventBase &
  (
    | { type: "run.accepted"; payload: AcceptedRun }
    | {
        type: "state.changed";
        payload: { from: RunLogicalState; to: RunLogicalState; reason?: string };
      }
    | { type: "attempt.started"; payload: AttemptStart }
    | { type: "attempt.finished"; payload: AttemptFinish }
    | { type: "checkpoint.saved"; payload: Checkpoint }
    | { type: "proposal.emitted"; payload: { proposal_id: string } }
    | { type: "approval.linked"; payload: ApprovalRef }
    | { type: "receipt.linked"; payload: ReceiptRef }
    | { type: "evidence.missing"; payload: MissingEvidence }
    | { type: "error.recorded"; payload: RuntimeErrorRecord }
    | {
        type: "resume.requested";
        payload: {
          authority_recheck: "current" | "changed" | "denied" | "unavailable";
          from_checkpoint_id?: string;
          new_attempt_id?: string;
          fresh_context_required: boolean;
          approval_required: boolean;
        };
      }
  );

export type RunEvidenceEventType = RunEvidenceEvent["type"];

// ─── Folded view (what the execution and Twin slices consume) ───────────────

export interface RunEvidenceView {
  schema_version: typeof EVIDENCE_SCHEMA_VERSION;
  run_id: string;
  accepted: AcceptedRun;
  logical_state: RunLogicalState;
  state_changed_at: string;
  previous_state?: RunLogicalState;
  current_attempt_id: string | null;
  attempts: AttemptRecord[];
  latest_checkpoint: Checkpoint | null;
  proposal_ids: string[];
  approval_refs: ApprovalRef[];
  receipt_refs: ReceiptRef[];
  errors: RuntimeErrorRecord[];
  missing_evidence: MissingEvidence[];
  /** Events the reducer could not apply (e.g. finish for an unknown attempt). Never silently dropped. */
  anomalies: string[];
  last_seq: number;
  /** Projection onto the existing ContinuityRun / Work vocabulary. */
  projection: {
    continuity_status: ContinuityRunStatus;
    continuity_stage: ContinuityRunStage;
    /** null whenever the run says nothing about Work (terminal or unknown). */
    work_status_hint: WorkStatusHint | null;
  };
}
