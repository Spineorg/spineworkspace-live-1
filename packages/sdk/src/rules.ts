/**
 * Pure Workbench rules — no network, no React, no environment. Every
 * workbench shows the same decision ladder by calling these functions instead
 * of re-deriving state from raw fields.
 */
import type { HandoffState, TwinProposal } from "./workbench-types.js";

export type DecisionStep =
  | "not_executable"
  | "proposed"
  | "awaiting_approval"
  | "approved"
  | "in_progress"
  | "awaiting_verification"
  | "verified"
  | "failed"
  | "dismissed";

export interface DecisionStepView {
  step: DecisionStep;
  label: string;
  /** True when a human decision is the next thing that can move it forward. */
  needsHumanDecision: boolean;
  /** True once nothing further will happen to it. */
  terminal: boolean;
}

const LABELS: Record<DecisionStep, string> = {
  not_executable: "Not executable",
  proposed: "Proposed",
  awaiting_approval: "Awaiting approval",
  approved: "Approved",
  in_progress: "In progress",
  awaiting_verification: "Awaiting verification",
  verified: "Verified",
  failed: "Failed",
  dismissed: "Dismissed",
};

const FROM_HANDOFF: Record<HandoffState, DecisionStep> = {
  PROPOSED: "awaiting_approval",
  APPROVED: "approved",
  EXECUTING: "in_progress",
  // A host success report alone stays here until the Gateway verifies it.
  AWAITING_OUTCOME: "awaiting_verification",
  // The Gateway reaches COMPLETED only after outcome verification succeeds.
  COMPLETED: "verified",
  FAILED: "failed",
  CANCELLED: "dismissed",
};

/**
 * Where a decision stands. Pass the handoff state once a package exists;
 * before that, pass the proposal alone.
 */
export function decisionStep(input: {
  proposal?: Pick<TwinProposal, "executable"> | null;
  handoffState?: HandoffState | null;
}): DecisionStepView {
  const step: DecisionStep = input.handoffState
    ? FROM_HANDOFF[input.handoffState]
    : input.proposal && !input.proposal.executable
      ? "not_executable"
      : "proposed";
  return {
    step,
    label: LABELS[step],
    needsHumanDecision: step === "proposed" || step === "awaiting_approval",
    terminal: step === "verified" || step === "failed" || step === "dismissed" || step === "not_executable",
  };
}

/** Whether a proposal can be sent to `execution.prepare`. */
export function canPrepare(proposal: Pick<TwinProposal, "executable" | "prepare_body">): boolean {
  return proposal.executable && proposal.prepare_body !== null;
}

/** Whether the prepared package still needs an explicit human approval. */
export function requiresHumanApproval(handoffState: HandoffState): boolean {
  return handoffState === "PROPOSED";
}
