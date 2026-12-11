/**
 * Handoff -> ContinuityRun stage mapping — G-20 (FEAT-004), Canon 6.1 §19.
 *
 * PURE, deterministic mapping from a handoff state-machine transition
 * (@spineworkspace/types HandoffState) to the corresponding ContinuityRun
 * stage advance. This module performs NO I/O and NO canonical writes.
 *
 * ARCHITECTURE SEAM (do NOT redesign):
 *   The `intelligence` Worker has NO direct canonical Neon write authority.
 *   Canonical ContinuityRun rows live in Neon and are written only by the
 *   Pipeline's ContinuityRunCanonicalWriter. This file gives intelligence a
 *   testable contract for WHAT stage a transition advances to; the ACTUAL
 *   advance is routed through the Pipeline as an additive side-effect (see
 *   state-machine.ts advanceContinuityRun()). Capability -> Govern -> Hermes
 *   separation, and Hermes' refusal to do canonical Spine writes, are
 *   preserved: nothing here writes the Spine.
 *
 * The stage vocabulary mirrors packages/spine-schema/src/work.ts:
 *   ContinuityRunStage  = intent | context_assembly | capability_selection |
 *                         governance | execution | outcome | verification |
 *                         reconciliation | canonical_refresh
 *   ContinuityRunStatus = in_progress | completed | failed | cancelled
 *
 * FROZEN INVARIANT — ack != done: each distinct handoff state maps to a
 * distinct ContinuityRun stage, so "requested/approved/executing/awaiting/
 * completed" are never collapsed.
 */

import type { HandoffState } from "@spineworkspace/types";

/** ContinuityRun stages (mirrors spine-schema ContinuityRunStage). */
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

/** ContinuityRun status (mirrors spine-schema ContinuityRunStatus). */
export type ContinuityRunStatus = "in_progress" | "completed" | "failed" | "cancelled";

/** A single stage_history entry (mirrors spine-schema ContinuityRun.stage_history[n]). */
export interface ContinuityRunStageHistoryEntry {
  stage: ContinuityRunStage;
  entered_at: string;
  actor: string;
  outcome?: string;
  metadata?: Record<string, unknown>;
}

/** Deterministic advance derived from a handoff transition. */
export interface ContinuityRunAdvance {
  /** The stage the ContinuityRun should now be in. */
  current_stage: ContinuityRunStage;
  /** The overall run status implied by this transition. */
  status: ContinuityRunStatus;
  /** A stage_history entry to append. */
  stage_history_entry: ContinuityRunStageHistoryEntry;
}

/**
 * Static, canon-aligned map from a handoff target state to the ContinuityRun
 * stage + status it advances to. CANCELLED keeps whatever stage the run was
 * at (it is a status change, not a stage advance), so it is handled specially
 * in mapHandoffToContinuityRun.
 */
const HANDOFF_STAGE_MAP: Record<
  HandoffState,
  { stage: ContinuityRunStage; status: ContinuityRunStatus }
> = {
  // Governed proposal exists, capability selected, awaiting approval.
  PROPOSED: { stage: "capability_selection", status: "in_progress" },
  // Governance approved the action.
  APPROVED: { stage: "governance", status: "in_progress" },
  // Execution has started (Hermes / connector / agent route).
  EXECUTING: { stage: "execution", status: "in_progress" },
  // Dispatched; awaiting the observed outcome (ack != done).
  AWAITING_OUTCOME: { stage: "outcome", status: "in_progress" },
  // Outcome observed and verified — the run reaches verification, done.
  COMPLETED: { stage: "verification", status: "completed" },
  // Execution failed — the run terminates in a failed status at execution.
  FAILED: { stage: "execution", status: "failed" },
  // Cancelled — status change only; stage is preserved (see below).
  CANCELLED: { stage: "capability_selection", status: "cancelled" },
};

export interface MapHandoffOptions {
  /** Actor recorded on the stage_history entry. Defaults to "handoff_state_machine". */
  actor?: string;
  /** ISO timestamp for the entry. Defaults to now. */
  occurredAt?: string;
  /** Optional reason carried into the stage_history metadata. */
  reason?: string;
  /**
   * The stage the ContinuityRun is currently in. Used only for CANCELLED,
   * which preserves the current stage rather than advancing it.
   */
  currentStage?: ContinuityRunStage;
}

/**
 * Pure mapping from a handoff transition to a ContinuityRun advance.
 *
 * @param fromState the state being left (recorded in metadata for provenance)
 * @param toState   the state being entered (drives the stage/status)
 */
export function mapHandoffToContinuityRun(
  fromState: HandoffState,
  toState: HandoffState,
  options: MapHandoffOptions = {}
): ContinuityRunAdvance {
  const actor = options.actor ?? "handoff_state_machine";
  const enteredAt = options.occurredAt ?? new Date().toISOString();

  const mapped = HANDOFF_STAGE_MAP[toState];

  // CANCELLED is a status change, not a stage advance: preserve the current
  // stage if the caller supplied one; otherwise fall back to the mapped stage.
  const current_stage =
    toState === "CANCELLED" && options.currentStage ? options.currentStage : mapped.stage;

  const metadata: Record<string, unknown> = {
    handoff_from_state: fromState,
    handoff_to_state: toState,
  };
  if (options.reason) metadata.reason = options.reason;

  return {
    current_stage,
    status: mapped.status,
    stage_history_entry: {
      stage: current_stage,
      entered_at: enteredAt,
      actor,
      outcome: toState,
      metadata,
    },
  };
}
