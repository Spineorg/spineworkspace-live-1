import { z } from "zod";
import type { Proposal, RunState } from "./contract";

/**
 * Governed effect chain contract: proposal -> approval -> execution ->
 * verification -> resume. Types and transition rules only; the effect-chain
 * slice implements storage and execution against these shapes.
 *
 * Invariants every implementation must hold:
 *  - A model never executes anything. `Proposal` is the only thing it emits.
 *  - `destructive` proposals never leave `rejected`; there is no approval path.
 *  - The approver is not the requester (separation of duties).
 *  - Execution is idempotent on `idempotencyKey` and is bound to the exact
 *    `contextVersion` and `policyVersion` the approver saw.
 *  - "executed" is not "done": only a `verified` verdict completes an effect.
 */

export const EFFECT_STATUSES = [
  "proposed",
  "awaiting_approval",
  "approved",
  "rejected",
  "executing",
  "executed",
  "verification_pending",
  "verified",
  "verification_failed",
  "expired",
  "cancelled",
] as const;
export type EffectStatus = (typeof EFFECT_STATUSES)[number];

export const EFFECT_TRANSITIONS: Readonly<Record<EffectStatus, readonly EffectStatus[]>> = {
  proposed: ["awaiting_approval", "rejected", "cancelled"],
  awaiting_approval: ["approved", "rejected", "expired", "cancelled"],
  approved: ["executing", "expired", "cancelled"],
  rejected: [],
  executing: ["executed", "verification_failed", "cancelled"],
  executed: ["verification_pending"],
  verification_pending: ["verified", "verification_failed"],
  verified: [],
  verification_failed: ["awaiting_approval"], // retry needs a fresh approval
  expired: [],
  cancelled: [],
};

export function canTransition(from: EffectStatus, to: EffectStatus): boolean {
  return EFFECT_TRANSITIONS[from].includes(to);
}

export interface EffectRecord {
  effectId: string;
  runId: string;
  workId: string;
  tenantId: string;
  requestedBy: string;
  proposal: Proposal;
  status: EffectStatus;
  contextVersion: string;
  policyVersion: string;
  idempotencyKey: string;
  createdAt: string;
  expiresAt: string;
}

export const ApprovalDecisionSchema = z.object({
  effectId: z.string().min(1),
  decision: z.enum(["approve", "reject"]),
  reason: z.string().max(1000).optional(),
});
export type ApprovalDecisionInput = z.infer<typeof ApprovalDecisionSchema>;

export interface ApprovalRecord extends ApprovalDecisionInput {
  tenantId: string;
  decidedBy: string;
  decidedAt: string;
  /** What the approver actually saw; execution must still match it. */
  contextVersion: string;
  policyVersion: string;
}

export interface ExecutionReceipt {
  executionId: string;
  effectId: string;
  tenantId: string;
  capability: string;
  idempotencyKey: string;
  startedAt: string;
  finishedAt?: string;
  result: "succeeded" | "failed" | "partial";
  externalRef?: string;
  error?: string;
}

export interface VerificationResult {
  executionId: string;
  effectId: string;
  tenantId: string;
  verifiedAt: string;
  verdict: "verified" | "failed" | "inconclusive";
  /** Evidence ids read back from the system of record after execution. */
  evidenceIds: string[];
  note?: string;
}

/** Resume a run that paused on a human or a tool; never restarts the model call. */
export interface ResumeToken {
  runId: string;
  workId: string;
  tenantId: string;
  resumeFrom: Extract<RunState, "waiting_for_human" | "waiting_for_tool">;
  effectId?: string;
}
