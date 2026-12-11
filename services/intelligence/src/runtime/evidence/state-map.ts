/**
 * Logical run state -> existing ContinuityRun / Work vocabulary.
 *
 * The logical state itself is authoritative and stored in the event log;
 * `paused` and `unknown` have no ContinuityRun status of their own, so the
 * projection below is lossy by design and must never be read back as the state.
 */

import type {
  ContinuityRunStage,
  ContinuityRunStatus,
  RunLogicalState,
  WorkStatusHint,
} from "./types";

interface StateProjection {
  /** null = preserve the run's current stage (no stage advance). */
  stage: ContinuityRunStage | null;
  status: ContinuityRunStatus;
  work_hint: WorkStatusHint | null;
}

export const STATE_PROJECTION: Record<RunLogicalState, StateProjection> = {
  accepted: { stage: "intent", status: "in_progress", work_hint: null },
  "preparing-context": { stage: "context_assembly", status: "in_progress", work_hint: "in_progress" },
  // The model prepares/selects a capability or proposal; it is not an external effect.
  "model-running": { stage: "capability_selection", status: "in_progress", work_hint: "in_progress" },
  "waiting-for-human": { stage: "governance", status: "in_progress", work_hint: "waiting_approval" },
  // A tool wait sits at the execution stage; ack != done is preserved by the Work/Hermes owners.
  "waiting-for-tool": { stage: "execution", status: "in_progress", work_hint: "in_progress" },
  paused: { stage: null, status: "in_progress", work_hint: "waiting_input" },
  // Unknown must not claim a terminal outcome or any Work status.
  unknown: { stage: null, status: "in_progress", work_hint: null },
  // A completed RUN is not verified Work. Verification stays with Work/Hermes.
  completed: { stage: "outcome", status: "completed", work_hint: null },
  failed: { stage: null, status: "failed", work_hint: null },
  cancelled: { stage: null, status: "cancelled", work_hint: null },
};

export function projectState(
  state: RunLogicalState,
  previousStage: ContinuityRunStage
): { stage: ContinuityRunStage; status: ContinuityRunStatus; work_hint: WorkStatusHint | null } {
  const p = STATE_PROJECTION[state];
  return { stage: p.stage ?? previousStage, status: p.status, work_hint: p.work_hint };
}

/**
 * Allowed logical transitions. Terminal states have no exits: a retry after
 * `failed` is a NEW run linked by causation_id, never a reopened one.
 * `paused` and `unknown` can only re-enter through context preparation, so a
 * resumed run always re-checks authority and context first.
 */
export const ALLOWED_TRANSITIONS: Record<RunLogicalState, readonly RunLogicalState[]> = {
  accepted: ["preparing-context", "paused", "failed", "cancelled", "unknown"],
  "preparing-context": [
    "model-running",
    "waiting-for-human",
    "waiting-for-tool",
    "paused",
    "failed",
    "cancelled",
    "unknown",
  ],
  "model-running": [
    "preparing-context",
    "waiting-for-human",
    "waiting-for-tool",
    "paused",
    "completed",
    "failed",
    "cancelled",
    "unknown",
  ],
  "waiting-for-human": [
    "preparing-context",
    "model-running",
    "paused",
    "completed",
    "failed",
    "cancelled",
    "unknown",
  ],
  "waiting-for-tool": [
    "preparing-context",
    "model-running",
    "paused",
    "completed",
    "failed",
    "cancelled",
    "unknown",
  ],
  paused: ["preparing-context", "failed", "cancelled", "unknown"],
  unknown: ["preparing-context", "paused", "failed", "cancelled"],
  completed: [],
  failed: [],
  cancelled: [],
};

export function isAllowedTransition(from: RunLogicalState, to: RunLogicalState): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}
