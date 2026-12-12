/**
 * Spine compounding loop — frozen contract labels.
 *
 * The Spine is a tenant asset that grows with use: operational inputs become
 * governed shared business context; AI surfaces read that context and return
 * proposals (never silent canonical writes); HITL and workflows execute through
 * Govern → Hermes; outcomes reconcile back into Spine (Work, Signal, Evidence).
 *
 * Version: 1.0.0
 */

/** OODA execution rhythm nested inside the compounding loop. */
export type OodaPhase = "observe" | "orient" | "decide" | "act" | "verify" | "learn";

/** Stages of the primary compounding loop (see docs/canon/SPINE_COMPOUNDING_ASSET.md). */
export type SpineCompoundingStage =
  | "observe"
  | "normalize"
  | "record"
  | "understand"
  | "suggest"
  | "govern"
  | "act"
  | "verify"
  | "reconcile"
  | "learn"
  | "memory_propose"
  | "memory_govern"
  | "memory_activate"
  | "assemble_context"
  | "evaluate"
  | "signal"
  | "work"
  | "assist"
  | "propose"
  | "hitl_review"
  | "execute"
  | "evidence"
  | "promote_memory";

/** Lifecycle for a truth-bearing record before and after memory promotion. */
export type TruthRecordLifecycleState =
  | "candidate"
  | "observed"
  | "normalized"
  | "verified"
  | "canonical_truth"
  | "memory_candidate"
  | "memory_proposed"
  | "memory_approved"
  | "memory_rejected"
  | "context_active"
  | "proposal_created"
  | "action_executed"
  | "outcome_observed"
  | "reconciled_truth";

/** Non-authoritative intelligence artifacts (see suggestion ladder in canon). */
export type IntelligenceArtifactKind =
  | "observation"
  | "signal"
  | "hypothesis"
  | "suggestion"
  | "proposal"
  | "workflow_candidate"
  | "verified_outcome"
  | "learned_playbook";

/** Minimum anchors tying an AI artifact to shared business context (R20 + Memory contract). */
export interface SpineContextAnchor {
  tenantId: string;
  workspaceId?: string;
  workId?: string;
  entityId?: string;
  entityType?: string;
  accountId?: string;
  signalId?: string;
  objectiveId?: string;
  kpiId?: string;
  processId?: string;
}

/** Non-authoritative AI output; canonical writes require promotion or governed writers. */
export interface GovernedTwinArtifact {
  stage: "propose" | "assist";
  anchor: SpineContextAnchor;
  summary: string;
  proposalId?: string;
  capabilityIntentRef?: string;
  evidenceRefs?: string[];
  confidence?: number;
}

/** Human-in-the-loop decision on a proposal or memory promotion candidate. */
export interface HitlDecisionRecord {
  anchor: SpineContextAnchor;
  decision: "approve" | "deny" | "defer";
  reviewerId: string;
  rationale?: string;
  proposalId?: string;
  promotionAuditId?: string;
  decidedAt: string;
}

/** Post-execution reconciliation feeding the next context assembly cycle. */
export interface SpineReconciliationOutcome {
  anchor: SpineContextAnchor;
  executionId?: string;
  continuityRunId?: string;
  status: "verified" | "partial" | "failed";
  evidenceRefs: string[];
  reconciledAt: string;
  /** Truth record produced by reconciliation (Truth N → Truth N+1). */
  nextTruthRecordId?: string;
  priorTruthRecordId?: string;
}

/** Proposal to promote a verified truth record into governed memory. */
export interface MemoryPromotionProposal {
  anchor: SpineContextAnchor;
  sourceTruthRecordId: string;
  memoryScope: "user" | "work" | "entity" | "organization" | "agent" | "conversation";
  memoryType: string;
  confidence: number;
  evidenceRefs: string[];
  proposedAt: string;
  reviewBy?: string;
}

/** Full OODA + compounding cycle reference for telemetry and continuity. */
export interface SpineCompoundingCycleRef {
  cycleId: string;
  tenantId: string;
  oodaPhase: OodaPhase;
  truthState?: TruthRecordLifecycleState;
  anchor: SpineContextAnchor;
}
