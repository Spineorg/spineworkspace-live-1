/**
 * Fortress Audit Plane Contract (G-15)
 *
 * Implements the canon "Fortress" plane: an APPEND-ORIENTED, TAMPER-EVIDENT,
 * RETENTION-GOVERNED audit plane over decisions, approvals, policy checks,
 * actions, outcomes and verification. It gives every governed action a durable,
 * verifiable DECISION-TRACE from context → evidence → rationale → proposal →
 * approval → tool calls → results → verification.
 *
 * FROZEN INVARIANT (matches ADR-2026-09-06-03 rule 10, and the wave-2 ADR
 * ADR-2026-09-08-01): Fortress must NEVER persist raw model chain-of-thought.
 * The `rationaleSummary` field carries a human/agent-authored SUMMARY of the
 * reasoning only — never the verbatim intermediate token stream. There is no
 * field on any Fortress type that accepts raw chain-of-thought, and the writer
 * (see `fortress-writer.ts`) has no code path that would store it.
 *
 * All fields on these contracts are OPTIONAL / additive where they extend an
 * existing shape, so adding Fortress does not break existing consumers. This
 * module intentionally does NOT re-declare `VerificationState` (imported from
 * `./work.js`) or any other name already exported by the spine-schema barrel,
 * to avoid duplicate-re-export ambiguity in `index.ts`.
 */

import type { VerificationState } from "./work.js";

/**
 * Actor vocabulary for the Fortress plane. Aligns with the capability
 * ActorContext.actorType vocabulary (`human | twin | agent | service`): the
 * accountable party behind an audited record.
 */
export type FortressActorType = "human" | "twin" | "agent" | "service";

/** The party that produced or is accountable for a Fortress record. */
export interface FortressActor {
  /** human | twin | agent | service */
  readonly actorType: FortressActorType;
  /** Stable id of the actor (user id, agent id, service name, …). */
  readonly actorId: string;
  /** Optional display label for audit readability. */
  readonly displayName?: string;
}

/**
 * The kind of audited record. Covers the full canon Fortress surface:
 * decisions, approvals, policy checks, actions, outcomes and verification.
 */
export type FortressRecordType =
  | "decisions"
  | "approvals"
  | "policy_checks"
  | "actions"
  | "outcomes"
  | "verification";

/**
 * Retention governance class. Fortress is retention-governed; each record
 * declares the class that drives its retention/expiry policy downstream.
 */
export type FortressRetentionClass = "standard" | "extended" | "legal_hold" | "ephemeral";

/**
 * Model attribution for an audited decision/action. Optional and additive:
 * records not produced by a model omit this entirely.
 */
export interface FortressModelRef {
  readonly name: string;
  readonly version?: string;
}

/**
 * A single tool invocation captured in a decision-trace. Only a SUMMARY of the
 * arguments and a REFERENCE to the result are stored — never raw payloads or
 * raw model reasoning.
 */
export interface FortressToolCall {
  /** Tool/capability identifier that was invoked. */
  readonly tool: string;
  /** Short SUMMARY of the arguments (never raw sensitive payloads). */
  readonly argsSummary?: string;
  /** Reference (id/uri) to where the full result is stored, if anywhere. */
  readonly resultRef?: string;
}

/**
 * The canonical Fortress DECISION-TRACE shape.
 *
 * Captures the full chain for one governed decision/action WITHOUT ever
 * persisting raw model chain-of-thought. `rationaleSummary` is a summary only.
 */
export interface FortressDecisionTrace {
  /** References to the context snapshot(s) that grounded the decision. */
  readonly contextSnapshotRefs: string[];
  /** References to the evidence considered. */
  readonly evidenceRefs: string[];
  /**
   * SUMMARY of the rationale — explicitly NOT raw chain-of-thought. This field
   * must contain a concise, human-readable justification, never the verbatim
   * intermediate reasoning tokens of a model.
   */
  readonly rationaleSummary: string;
  /** Model attribution, when a model participated. Optional/additive. */
  readonly model?: FortressModelRef;
  /** Reference to the proposal that was raised (propose → govern → execute). */
  readonly proposalRef?: string;
  /** Reference to the approval that authorized execution. */
  readonly approvalRef?: string;
  /** Tool calls executed as part of the action (summaries + result refs). */
  readonly toolCalls?: FortressToolCall[];
  /** References to the results/outcomes produced. */
  readonly outcomeRefs?: string[];
  /** Post-execution verification state (reused from the Work contract). */
  readonly verificationState?: VerificationState;
}

/**
 * Subject references that anchor a Fortress record to what it is about.
 * All optional/additive: a record may reference Work, a ContinuityRun, and/or
 * arbitrary canonical entities.
 */
export interface FortressSubjectRefs {
  readonly workId?: string;
  readonly runId?: string;
  /** Arbitrary canonical entity references (entity ids/uris). */
  readonly entityRefs?: string[];
}

/**
 * An append-oriented Fortress audit record. Records are never mutated in place;
 * each carries tamper-evidence fields (`recordHash` + `prevHash`) forming a
 * hash chain per subject stream, so any later tampering breaks verification.
 */
export interface FortressRecord {
  /** Unique record id (append id). */
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId?: string;
  readonly recordType: FortressRecordType;
  /** What this record is about. */
  readonly subject: FortressSubjectRefs;
  /** Who produced / is accountable for this record. */
  readonly actor: FortressActor;
  /** The decision-trace payload (rationale is a SUMMARY only). */
  readonly trace: FortressDecisionTrace;
  /** ISO-8601 timestamp of record creation. */
  readonly createdAt: string;
  /** Retention governance class. */
  readonly retentionClass: FortressRetentionClass;
  /**
   * Tamper-evidence: hash of this record's canonical content chained onto the
   * previous record's hash. Populated by the writer, not the caller.
   */
  readonly recordHash?: string;
  /**
   * Tamper-evidence: the `recordHash` of the previous record in this subject's
   * append stream, or null for the first record. Populated by the writer.
   */
  readonly prevHash?: string | null;
}

/**
 * Record types that REQUIRE a rationale summary. Decisions, approvals and
 * policy checks are governance acts that must always carry a justification;
 * the writer refuses to append them without a non-empty `rationaleSummary`.
 */
export const FORTRESS_RATIONALE_REQUIRED: ReadonlySet<FortressRecordType> =
  new Set<FortressRecordType>(["decisions", "approvals", "policy_checks"]);

/** All Fortress record types, for iteration/validation. */
export const FORTRESS_RECORD_TYPES: readonly FortressRecordType[] = [
  "decisions",
  "approvals",
  "policy_checks",
  "actions",
  "outcomes",
  "verification",
] as const;
