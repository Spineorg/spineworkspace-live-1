/**
 * Governed effect chain — the durable record and transition contract that links
 * one model proposal to one verified, accepted, resumed outcome on the SAME Work.
 *
 *   proposal draft → (Govern) decision → [approval] → (Hermes) execution
 *   → read-back verification → (Pipeline) promotion → (Store/Projections) refresh
 *   → same-Work resume
 *
 * This module owns ordering and invariants only. It performs no authorization,
 * no provider call, no canonical write and no projection write; each remains
 * with its existing owner. The reducer records what an owner reported and says
 * which single owner action is permitted next.
 *
 * Invariants enforced here (spec: Platform Intelligence Runtime, sections 3 and 5):
 *  - A model draft is untrusted data; it cannot carry authority fields.
 *  - Approval is bound to plan id, plan hash and decision id, and is single use.
 *  - Dispatch intent is recorded BEFORE the provider is contacted. Any attempt
 *    that may have reached the provider is ambiguous until read-back proves the
 *    effect present or provably absent. An ambiguous attempt never allows a
 *    second dispatch.
 *  - A provider response alone is never verification.
 *  - A checkpoint is never a grant: resuming re-evaluates current authority.
 *  - Tool discovery and tool invocation use one eligibility rule, and every
 *    invocation consults current authorization.
 */

import { verifyPlanIntegrity } from "./execution-plan";
import type { EvidenceReference, ExecutionPlan, ExpectedEffectDraft } from "./execution-plan";
import type { GovernanceDecision, GovernanceDecisionOutcome } from "./governance";
import type { ApprovalTokenClaims } from "./approval";

export const EFFECT_CHAIN_CONTRACT_VERSION = 1 as const;

/** Upper bound on dispatch attempts for one plan; each retry needs proof of absence. */
export const MAX_EFFECT_ATTEMPTS = 3;

/* -------------------------------------------------------------------------- */
/* Proposal draft (untrusted model output)                                     */
/* -------------------------------------------------------------------------- */

export type EvidenceReferenceKind = EvidenceReference["kind"];

export interface EvidenceReferenceDraft {
  readonly id: string;
  readonly kind: EvidenceReferenceKind;
  readonly summary?: string;
}

/**
 * The only shape a model may emit. The runtime resolves the tool capability and
 * connection, stamps risk, reversibility, route and effect signature, and
 * attaches the actor and Work from trusted context. Anything else is rejected.
 */
export interface EffectProposalDraft {
  readonly capabilityId: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly expectedEffects: readonly ExpectedEffectDraft[];
  readonly evidence: readonly EvidenceReferenceDraft[];
  /** User-visible rationale. Never private chain-of-thought. */
  readonly rationale: string;
}

/** Runtime-supplied provenance linking a draft to the model attempt that made it. */
export interface EffectProposalProvenance {
  readonly proposalId: string;
  readonly runId: string;
  readonly modelAttemptId: string;
  readonly contextSnapshotId: string;
  readonly capturedAt: string;
}

export type ProposalRejectionCode =
  | "not_an_object"
  | "unknown_field"
  | "missing_capability"
  | "invalid_input"
  | "no_expected_effects"
  | "invalid_expected_effect"
  | "no_evidence"
  | "invalid_evidence"
  | "missing_rationale";

export interface ProposalIssue {
  readonly code: ProposalRejectionCode;
  readonly path: string;
  readonly message: string;
}

export type ParseProposalResult =
  | { readonly ok: true; readonly draft: EffectProposalDraft }
  | { readonly ok: false; readonly issues: readonly ProposalIssue[] };

const DRAFT_FIELDS = new Set(["capabilityId", "input", "expectedEffects", "evidence", "rationale"]);
const EXPECTED_EFFECT_FIELDS = new Set(["description", "targetId", "assertions"]);
const EVIDENCE_FIELDS = new Set(["id", "kind", "summary"]);
const EVIDENCE_KINDS: readonly EvidenceReferenceKind[] = [
  "source_record",
  "spine_entity",
  "projection",
  "twin_reasoning",
  "document",
  "signal",
  "prior_execution",
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

/**
 * Validate untrusted model output. Valid JSON is not a valid proposal: unknown
 * keys (including any authority-looking field such as `approved`, `riskClass`,
 * `tenantId` or `toolCapabilityId`) are rejected, never ignored.
 */
export function parseEffectProposalDraft(raw: unknown): ParseProposalResult {
  const issues: ProposalIssue[] = [];
  if (!isRecord(raw)) {
    return { ok: false, issues: [{ code: "not_an_object", path: "$", message: "Proposal must be an object" }] };
  }

  for (const key of Object.keys(raw)) {
    if (!DRAFT_FIELDS.has(key)) {
      issues.push({ code: "unknown_field", path: key, message: `Field "${key}" is not permitted in a model proposal` });
    }
  }
  if (!isNonEmptyString(raw.capabilityId)) {
    issues.push({ code: "missing_capability", path: "capabilityId", message: "capabilityId is required" });
  }
  if (!isRecord(raw.input)) {
    issues.push({ code: "invalid_input", path: "input", message: "input must be an object" });
  }
  if (!isNonEmptyString(raw.rationale)) {
    issues.push({ code: "missing_rationale", path: "rationale", message: "A user-visible rationale is required" });
  }

  const effects: ExpectedEffectDraft[] = [];
  if (!Array.isArray(raw.expectedEffects) || raw.expectedEffects.length === 0) {
    issues.push({ code: "no_expected_effects", path: "expectedEffects", message: "At least one expected effect is required" });
  } else {
    raw.expectedEffects.forEach((entry, index) => {
      const path = `expectedEffects[${index}]`;
      if (!isRecord(entry) || !isNonEmptyString(entry.description)) {
        issues.push({ code: "invalid_expected_effect", path, message: "Expected effect needs a description" });
        return;
      }
      const extra = Object.keys(entry).filter((k) => !EXPECTED_EFFECT_FIELDS.has(k));
      if (extra.length > 0 || (entry.targetId !== undefined && !isNonEmptyString(entry.targetId)) ||
          (entry.assertions !== undefined && !isRecord(entry.assertions))) {
        issues.push({ code: "invalid_expected_effect", path, message: "Expected effect has invalid or unknown fields" });
        return;
      }
      effects.push({
        description: entry.description,
        targetId: entry.targetId as string | undefined,
        assertions: entry.assertions as Record<string, unknown> | undefined,
      });
    });
  }

  const evidence: EvidenceReferenceDraft[] = [];
  if (!Array.isArray(raw.evidence) || raw.evidence.length === 0) {
    issues.push({ code: "no_evidence", path: "evidence", message: "A proposal must cite evidence" });
  } else {
    raw.evidence.forEach((entry, index) => {
      const path = `evidence[${index}]`;
      const extra = isRecord(entry) ? Object.keys(entry).filter((k) => !EVIDENCE_FIELDS.has(k)) : ["?"];
      if (!isRecord(entry) || extra.length > 0 || !isNonEmptyString(entry.id) ||
          !EVIDENCE_KINDS.includes(entry.kind as EvidenceReferenceKind) ||
          (entry.summary !== undefined && typeof entry.summary !== "string")) {
        issues.push({ code: "invalid_evidence", path, message: "Evidence needs a known kind and id" });
        return;
      }
      evidence.push({ id: entry.id, kind: entry.kind as EvidenceReferenceKind, summary: entry.summary as string | undefined });
    });
  }

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    draft: {
      capabilityId: raw.capabilityId as string,
      input: raw.input as Record<string, unknown>,
      expectedEffects: effects,
      evidence,
      rationale: (raw.rationale as string).trim(),
    },
  };
}

/** Stamp evidence drafts with the context snapshot capture time. */
export function toEvidenceReferences(
  drafts: readonly EvidenceReferenceDraft[],
  provenance: Pick<EffectProposalProvenance, "capturedAt">
): EvidenceReference[] {
  return drafts.map((d) => ({ id: d.id, kind: d.kind, summary: d.summary, capturedAt: provenance.capturedAt }));
}

/* -------------------------------------------------------------------------- */
/* Chain record                                                                */
/* -------------------------------------------------------------------------- */

export type EffectChainStage =
  | "awaiting_approval"
  | "authorized"
  | "executing"
  | "verifying"
  | "outcome_unknown"
  | "verified"
  | "held"
  | "accepted"
  | "projection_refreshed"
  | "work_resumed"
  | "denied"
  | "rejected"
  | "blocked"
  | "cancelled"
  | "failed";

export const TERMINAL_STAGES: readonly EffectChainStage[] = [
  "work_resumed",
  "denied",
  "rejected",
  "blocked",
  "cancelled",
  "failed",
];

export type AttemptState =
  | "in_flight"
  | "refused_before_dispatch"
  | "returned"
  | "outcome_lost"
  | "verified_effect"
  | "verified_absent"
  | "unresolved";

export interface ExecutionAttempt {
  readonly attemptNumber: number;
  readonly idempotencyKey: string;
  readonly startedAt: string;
  readonly approvalJti?: string;
  readonly state: AttemptState;
  readonly executionId?: string;
  readonly providerReference?: string;
  readonly refusalCode?: string;
  readonly settledAt?: string;
}

export interface ChainApproval {
  readonly jti: string;
  readonly approvedBy: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
}

export interface ChainVerification {
  readonly reconciliationId: string;
  readonly executionId?: string;
  readonly observationSources: readonly string[];
  readonly verifiedAt: string;
}

export interface ChainPromotion {
  readonly envelopeId: string;
  readonly outcome: PromotionOutcomeInput;
  readonly decidedAt: string;
}

export interface ChainProjection {
  readonly invalidationKeys: readonly string[];
  readonly projectionVersion?: string;
  readonly refreshedAt: string;
}

export interface ChainEventLogEntry {
  readonly eventId: string;
  readonly type: EffectChainEvent["type"];
  readonly at: string;
}

export type PromotionOutcomeInput = "PROMOTE" | "HOLD" | "REJECT" | "NO_OP";

/**
 * Durable chain record. Persisted by the Work owner against the Work/run row; it
 * stores references and states, never secrets, tokens or provider credentials.
 */
export interface EffectChainRecord {
  readonly v: typeof EFFECT_CHAIN_CONTRACT_VERSION;
  readonly chainId: string;

  readonly tenantId: string;
  readonly workspaceId: string;
  readonly actorId: string;
  /** The Work that proposed the effect and that resumes after it. Required. */
  readonly workId: string;

  readonly proposalId: string;
  readonly runId: string;
  readonly modelAttemptId: string;
  readonly contextSnapshotId: string;

  readonly planId: string;
  readonly planHash: string;
  readonly idempotencyKey: string;
  readonly toolCapabilityId: string;
  readonly connectionId: string;

  readonly decisionId: string;
  readonly decisionOutcome: GovernanceDecisionOutcome;
  readonly decisionExpiresAt?: string;
  readonly policySnapshotId: string;
  readonly policySnapshotHash?: string;
  readonly approvalRequired: boolean;

  readonly stage: EffectChainStage;
  readonly approval?: ChainApproval;
  readonly attempts: readonly ExecutionAttempt[];
  readonly verification?: ChainVerification;
  readonly promotion?: ChainPromotion;
  readonly projection?: ChainProjection;
  readonly events: readonly ChainEventLogEntry[];

  readonly createdAt: string;
  readonly updatedAt: string;
}

export type ChainErrorCode =
  | "plan_integrity_failed"
  | "plan_decision_mismatch"
  | "work_required"
  | "provenance_mismatch"
  | "invalid_transition"
  | "approval_mismatch"
  | "approval_expired"
  | "approval_already_used"
  | "approval_missing"
  | "attempt_mismatch"
  | "ambiguous_attempt_blocks_dispatch"
  | "attempt_limit_reached"
  | "idempotency_key_mismatch"
  | "refusal_requires_no_provider_contact"
  | "cancel_after_dispatch"
  | "verification_not_independent"
  | "verification_mismatch"
  | "absence_not_proven"
  | "work_mismatch";

export type ChainResult<T = EffectChainRecord> =
  | { readonly ok: true; readonly record: T; readonly duplicate?: boolean }
  | { readonly ok: false; readonly code: ChainErrorCode; readonly message: string };

const fail = (code: ChainErrorCode, message: string): { ok: false; code: ChainErrorCode; message: string } => ({
  ok: false,
  code,
  message,
});

/* -------------------------------------------------------------------------- */
/* Opening a chain from a Govern decision                                      */
/* -------------------------------------------------------------------------- */

export interface OpenEffectChainInput {
  readonly plan: ExecutionPlan;
  readonly decision: GovernanceDecision;
  readonly provenance: EffectProposalProvenance;
  readonly chainId?: string;
  readonly now?: string;
}

const STAGE_FOR_DECISION: Record<GovernanceDecisionOutcome, EffectChainStage> = {
  allowed: "authorized",
  bounded_delegation: "authorized",
  approval_required: "awaiting_approval",
  denied: "denied",
  blocked: "blocked",
};

export async function openEffectChain(input: OpenEffectChainInput): Promise<ChainResult> {
  const { plan, decision, provenance } = input;
  if (!plan.workId) {
    return fail("work_required", "An effect chain must belong to a Work so the same Work can resume");
  }
  if (!(await verifyPlanIntegrity(plan))) {
    return fail("plan_integrity_failed", "Execution plan content does not match its hash");
  }
  if (
    decision.executionPlanId !== plan.id ||
    decision.planHash !== plan.planHash ||
    decision.tenantId !== plan.tenantId ||
    decision.workspaceId !== plan.workspaceId ||
    decision.actorId !== plan.actorId ||
    decision.toolCapabilityId !== plan.toolCapabilityId
  ) {
    return fail("plan_decision_mismatch", "Governance decision does not cover this exact plan");
  }
  if (!provenance.proposalId || !provenance.runId || !provenance.modelAttemptId || !provenance.contextSnapshotId) {
    return fail("provenance_mismatch", "Proposal must link its run, model attempt and context snapshot");
  }

  const now = input.now ?? new Date().toISOString();
  return {
    ok: true,
    record: {
      v: EFFECT_CHAIN_CONTRACT_VERSION,
      chainId: input.chainId ?? `efc_${crypto.randomUUID()}`,
      tenantId: plan.tenantId,
      workspaceId: plan.workspaceId,
      actorId: plan.actorId,
      workId: plan.workId,
      proposalId: provenance.proposalId,
      runId: provenance.runId,
      modelAttemptId: provenance.modelAttemptId,
      contextSnapshotId: provenance.contextSnapshotId,
      planId: plan.id,
      planHash: plan.planHash,
      idempotencyKey: plan.idempotencyKey,
      toolCapabilityId: plan.toolCapabilityId,
      connectionId: plan.connectionId,
      decisionId: decision.id,
      decisionOutcome: decision.decision,
      decisionExpiresAt: decision.expiresAt,
      policySnapshotId: decision.policySnapshotId,
      policySnapshotHash: decision.policySnapshotHash,
      approvalRequired: decision.decision === "approval_required",
      stage: STAGE_FOR_DECISION[decision.decision],
      attempts: [],
      events: [],
      createdAt: now,
      updatedAt: now,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Events reported by the owning services                                      */
/* -------------------------------------------------------------------------- */

interface EventBase {
  readonly eventId: string;
  readonly at: string;
}

export type EffectChainEvent =
  /** Govern issued an approval token for this exact plan. Claims come from verifyApprovalToken. */
  | (EventBase & { readonly type: "approval_granted"; readonly claims: ApprovalTokenClaims })
  | (EventBase & { readonly type: "approval_rejected"; readonly rejectedBy: string; readonly reason: string })
  /** Written BEFORE Hermes contacts the provider. */
  | (EventBase & {
      readonly type: "execution_started";
      readonly attemptNumber: number;
      readonly idempotencyKey: string;
    })
  /** Hermes refused before any provider contact (AuthorityError). */
  | (EventBase & {
      readonly type: "execution_refused";
      readonly attemptNumber: number;
      readonly providerContacted: false;
      readonly code: string;
    })
  /** Hermes returned from dispatch (ack, error or neither). Still unverified. */
  | (EventBase & {
      readonly type: "execution_returned";
      readonly attemptNumber: number;
      readonly executionId: string;
      readonly providerReference?: string;
    })
  /** Timeout, crash or lost response: the provider may or may not have acted. */
  | (EventBase & { readonly type: "execution_outcome_lost"; readonly attemptNumber: number })
  /** Hermes read provider reality back and reconciled against the plan. */
  | (EventBase & {
      readonly type: "verification_reported";
      readonly attemptNumber: number;
      readonly reconciliationId: string;
      readonly executionId?: string;
      readonly state:
        | "reconciled"
        | "promoted"
        | "partially_reconciled"
        | "reconciliation_failed"
        | "reconciling"
        | "unverifiable";
      readonly observationSources: readonly string[];
      readonly expectedCount: number;
      readonly matchedCount: number;
      readonly unexpectedEffectCount: number;
      /** True only when an authoritative read-back succeeded and found none of the planned effects. */
      readonly readBackAuthoritative: boolean;
    })
  | (EventBase & {
      readonly type: "promotion_decided";
      readonly envelopeId: string;
      readonly outcome: PromotionOutcomeInput;
    })
  | (EventBase & {
      readonly type: "projection_refreshed";
      readonly invalidationKeys: readonly string[];
      readonly projectionVersion?: string;
    })
  | (EventBase & { readonly type: "work_resumed"; readonly workId: string })
  | (EventBase & { readonly type: "cancelled"; readonly cancelledBy: string });

const PRE_DISPATCH: readonly EffectChainStage[] = ["awaiting_approval", "authorized"];
const AMBIGUOUS: readonly AttemptState[] = ["in_flight", "returned", "outcome_lost", "unresolved"];

export const hasAmbiguousAttempt = (record: EffectChainRecord): boolean =>
  record.attempts.some((a) => AMBIGUOUS.includes(a.state));

const isTerminal = (stage: EffectChainStage): boolean => TERMINAL_STAGES.includes(stage);

function replaceAttempt(
  record: EffectChainRecord,
  attemptNumber: number,
  patch: Partial<ExecutionAttempt>
): readonly ExecutionAttempt[] {
  return record.attempts.map((a) => (a.attemptNumber === attemptNumber ? { ...a, ...patch } : a));
}

function currentAttempt(record: EffectChainRecord, attemptNumber: number): ExecutionAttempt | undefined {
  const latest = record.attempts[record.attempts.length - 1];
  return latest && latest.attemptNumber === attemptNumber ? latest : undefined;
}

function commit(record: EffectChainRecord, event: EffectChainEvent, patch: Partial<EffectChainRecord>): ChainResult {
  return {
    ok: true,
    record: {
      ...record,
      ...patch,
      events: [...record.events, { eventId: event.eventId, type: event.type, at: event.at }],
      updatedAt: event.at,
    },
  };
}

const invalid = (record: EffectChainRecord, event: EffectChainEvent) =>
  fail("invalid_transition", `Event ${event.type} is not valid in stage ${record.stage}`);

/**
 * Apply one owner-reported event. Pure and idempotent on `eventId`, so a durable
 * replay or a redelivered message cannot advance the chain twice.
 */
export function applyEffectChainEvent(record: EffectChainRecord, event: EffectChainEvent): ChainResult {
  if (record.events.some((e) => e.eventId === event.eventId)) {
    return { ok: true, record, duplicate: true };
  }
  if (isTerminal(record.stage)) return invalid(record, event);

  switch (event.type) {
    case "approval_granted": {
      if (record.stage !== "awaiting_approval") return invalid(record, event);
      const c = event.claims;
      if (
        c.executionPlanId !== record.planId ||
        c.planHash !== record.planHash ||
        c.governanceDecisionId !== record.decisionId ||
        c.tenantId !== record.tenantId ||
        c.workspaceId !== record.workspaceId ||
        c.actorId !== record.actorId ||
        c.toolCapabilityId !== record.toolCapabilityId ||
        c.connectionId !== record.connectionId
      ) {
        return fail("approval_mismatch", "Approval does not cover this exact plan, decision and actor");
      }
      if (Date.parse(c.expiresAt) <= Date.parse(event.at)) {
        return fail("approval_expired", "Approval had already expired when reported");
      }
      if (record.attempts.some((a) => a.approvalJti === c.jti)) {
        return fail("approval_already_used", "Approval token was already used by an earlier attempt");
      }
      return commit(record, event, {
        stage: "authorized",
        approval: { jti: c.jti, approvedBy: c.approvedBy, issuedAt: c.issuedAt, expiresAt: c.expiresAt },
      });
    }

    case "approval_rejected":
      if (record.stage !== "awaiting_approval") return invalid(record, event);
      return commit(record, event, { stage: "rejected" });

    case "execution_started": {
      if (record.stage !== "authorized") return invalid(record, event);
      if (hasAmbiguousAttempt(record)) {
        return fail("ambiguous_attempt_blocks_dispatch", "A prior attempt may have reached the provider; verify, do not redispatch");
      }
      if (record.attempts.length >= MAX_EFFECT_ATTEMPTS) {
        return fail("attempt_limit_reached", "Attempt limit reached for this plan");
      }
      if (event.attemptNumber !== record.attempts.length + 1) {
        return fail("attempt_mismatch", "Attempt number must follow the last recorded attempt");
      }
      if (event.idempotencyKey !== record.idempotencyKey) {
        return fail("idempotency_key_mismatch", "Dispatch must reuse the plan idempotency key");
      }
      if (record.approvalRequired) {
        if (!record.approval) return fail("approval_missing", "Approval is required before dispatch");
        if (Date.parse(record.approval.expiresAt) <= Date.parse(event.at)) {
          return fail("approval_expired", "Approval expired before dispatch");
        }
      }
      return commit(record, event, {
        stage: "executing",
        attempts: [
          ...record.attempts,
          {
            attemptNumber: event.attemptNumber,
            idempotencyKey: event.idempotencyKey,
            startedAt: event.at,
            approvalJti: record.approval?.jti,
            state: "in_flight",
          },
        ],
      });
    }

    case "execution_refused": {
      if (record.stage !== "executing") return invalid(record, event);
      if (event.providerContacted !== false) {
        return fail("refusal_requires_no_provider_contact", "A refusal is valid only when no provider contact occurred");
      }
      const attempt = currentAttempt(record, event.attemptNumber);
      if (!attempt || attempt.state !== "in_flight") return fail("attempt_mismatch", "No in-flight attempt matches");
      return commit(record, event, {
        // The approval jti is consumed on any dispatch intent, so approval is requested again.
        stage: record.approvalRequired ? "awaiting_approval" : "authorized",
        approval: undefined,
        attempts: replaceAttempt(record, event.attemptNumber, {
          state: "refused_before_dispatch",
          refusalCode: event.code,
          settledAt: event.at,
        }),
      });
    }

    case "execution_returned":
    case "execution_outcome_lost": {
      if (record.stage !== "executing") return invalid(record, event);
      const attempt = currentAttempt(record, event.attemptNumber);
      if (!attempt || attempt.state !== "in_flight") return fail("attempt_mismatch", "No in-flight attempt matches");
      return commit(record, event, {
        stage: "verifying",
        attempts: replaceAttempt(
          record,
          event.attemptNumber,
          event.type === "execution_returned"
            ? { state: "returned", executionId: event.executionId, providerReference: event.providerReference }
            : { state: "outcome_lost" }
        ),
      });
    }

    case "verification_reported": {
      if (record.stage !== "verifying" && record.stage !== "outcome_unknown") return invalid(record, event);
      const attempt = currentAttempt(record, event.attemptNumber);
      if (!attempt || !AMBIGUOUS.includes(attempt.state)) {
        return fail("attempt_mismatch", "No unresolved attempt matches this verification");
      }
      if (event.executionId && attempt.executionId && event.executionId !== attempt.executionId) {
        return fail("verification_mismatch", "Verification refers to a different execution");
      }

      const complete = event.state === "reconciled" || event.state === "promoted";
      if (complete) {
        const independent = event.observationSources.some((s) => s !== "provider_response");
        if (!independent) {
          return fail("verification_not_independent", "A provider response alone cannot verify an effect");
        }
        if (event.expectedCount === 0 || event.matchedCount !== event.expectedCount) {
          return fail("verification_mismatch", "Every expected effect must be matched");
        }
        return commit(record, event, {
          stage: "verified",
          attempts: replaceAttempt(record, event.attemptNumber, { state: "verified_effect", settledAt: event.at }),
          verification: {
            reconciliationId: event.reconciliationId,
            executionId: attempt.executionId ?? event.executionId,
            observationSources: event.observationSources,
            verifiedAt: event.at,
          },
        });
      }

      const provablyAbsent =
        event.readBackAuthoritative &&
        event.matchedCount === 0 &&
        event.unexpectedEffectCount === 0 &&
        event.state === "reconciliation_failed" &&
        event.observationSources.some((s) => s === "provider_read_back");
      if (provablyAbsent) {
        const exhausted = record.attempts.length >= MAX_EFFECT_ATTEMPTS;
        return commit(record, event, {
          stage: exhausted ? "failed" : record.approvalRequired ? "awaiting_approval" : "authorized",
          approval: undefined,
          attempts: replaceAttempt(record, event.attemptNumber, { state: "verified_absent", settledAt: event.at }),
        });
      }

      // Partial, failed-without-proof, in-progress or unverifiable: stay ambiguous.
      return commit(record, event, {
        stage: "outcome_unknown",
        attempts: replaceAttempt(record, event.attemptNumber, { state: "unresolved" }),
      });
    }

    case "promotion_decided": {
      if (record.stage !== "verified" && record.stage !== "held") return invalid(record, event);
      const promotion: ChainPromotion = { envelopeId: event.envelopeId, outcome: event.outcome, decidedAt: event.at };
      const stage: EffectChainStage =
        event.outcome === "HOLD" ? "held" : event.outcome === "REJECT" ? "failed" : "accepted";
      return commit(record, event, { stage, promotion });
    }

    case "projection_refreshed":
      if (record.stage !== "accepted") return invalid(record, event);
      return commit(record, event, {
        stage: "projection_refreshed",
        projection: {
          invalidationKeys: event.invalidationKeys,
          projectionVersion: event.projectionVersion,
          refreshedAt: event.at,
        },
      });

    case "work_resumed":
      if (record.stage !== "projection_refreshed") return invalid(record, event);
      if (event.workId !== record.workId) {
        return fail("work_mismatch", "Resume must continue the same Work that proposed the effect");
      }
      return commit(record, event, { stage: "work_resumed" });

    case "cancelled":
      if (!PRE_DISPATCH.includes(record.stage) || record.attempts.length > 0 && hasAmbiguousAttempt(record)) {
        return fail("cancel_after_dispatch", "An effect that may have been dispatched cannot be cancelled; verify it");
      }
      return commit(record, event, { stage: "cancelled" });
  }
}

/* -------------------------------------------------------------------------- */
/* What may happen next, and what to tell the user                             */
/* -------------------------------------------------------------------------- */

export type EffectChainDirective =
  | { readonly kind: "request_approval"; readonly owner: "govern"; readonly planId: string; readonly planHash: string; readonly decisionId: string }
  | {
      readonly kind: "execute";
      readonly owner: "hermes";
      readonly planId: string;
      readonly planHash: string;
      readonly attemptNumber: number;
      readonly idempotencyKey: string;
      readonly approvalJti?: string;
    }
  /** Read-back only. Never dispatch while this directive is current. */
  | { readonly kind: "verify"; readonly owner: "hermes"; readonly planId: string; readonly attemptNumber: number; readonly executionId?: string }
  | { readonly kind: "promote"; readonly owner: "pipeline"; readonly planId: string; readonly reconciliationId: string }
  | { readonly kind: "refresh_projection"; readonly owner: "store_projections"; readonly workId: string }
  | { readonly kind: "resume_work"; readonly owner: "work"; readonly workId: string }
  | { readonly kind: "operator_reconcile"; readonly owner: "operator"; readonly planId: string; readonly attemptNumber: number }
  | { readonly kind: "wait"; readonly owner: "pipeline"; readonly reason: "promotion_held" }
  | { readonly kind: "stop"; readonly terminal: EffectChainStage };

/** Derived from durable state only, so any process can recompute it after restart. */
export function nextDirective(record: EffectChainRecord): EffectChainDirective {
  const attempt = record.attempts[record.attempts.length - 1];
  switch (record.stage) {
    case "awaiting_approval":
      return { kind: "request_approval", owner: "govern", planId: record.planId, planHash: record.planHash, decisionId: record.decisionId };
    case "authorized":
      return {
        kind: "execute",
        owner: "hermes",
        planId: record.planId,
        planHash: record.planHash,
        attemptNumber: record.attempts.length + 1,
        idempotencyKey: record.idempotencyKey,
        approvalJti: record.approval?.jti,
      };
    case "executing":
    case "verifying":
      return { kind: "verify", owner: "hermes", planId: record.planId, attemptNumber: attempt?.attemptNumber ?? 1, executionId: attempt?.executionId };
    case "outcome_unknown":
      return { kind: "operator_reconcile", owner: "operator", planId: record.planId, attemptNumber: attempt?.attemptNumber ?? 1 };
    case "verified":
      return { kind: "promote", owner: "pipeline", planId: record.planId, reconciliationId: record.verification?.reconciliationId ?? "" };
    case "held":
      return { kind: "wait", owner: "pipeline", reason: "promotion_held" };
    case "accepted":
      return { kind: "refresh_projection", owner: "store_projections", workId: record.workId };
    case "projection_refreshed":
      return { kind: "resume_work", owner: "work", workId: record.workId };
    default:
      return { kind: "stop", terminal: record.stage };
  }
}

/** Honest user-visible state. "completed" appears only once verified AND accepted. */
export type EffectChainUserState =
  | "awaiting_approval"
  | "ready"
  | "executing"
  | "verifying"
  | "outcome_unknown"
  | "accepting"
  | "completed"
  | "denied"
  | "rejected"
  | "blocked"
  | "cancelled"
  | "failed";

export function userStateFor(stage: EffectChainStage): EffectChainUserState {
  switch (stage) {
    case "awaiting_approval": return "awaiting_approval";
    case "authorized": return "ready";
    case "executing": return "executing";
    case "verifying": return "verifying";
    case "outcome_unknown": return "outcome_unknown";
    case "verified":
    case "held":
    case "accepted": return "accepting";
    case "projection_refreshed":
    case "work_resumed": return "completed";
    default: return stage;
  }
}

/** Mirrors AgentWorkStatus in @spineworkspace/contracts (no dependency is added). */
export type ChainWorkStatus =
  | "pending"
  | "running"
  | "awaiting_approval"
  | "blocked"
  | "completed"
  | "failed"
  | "cancelled";

export function workStatusFor(stage: EffectChainStage): ChainWorkStatus {
  switch (stage) {
    case "awaiting_approval": return "awaiting_approval";
    case "authorized": return "pending";
    case "executing":
    case "verifying":
    case "verified":
    case "accepted":
    case "projection_refreshed": return "running";
    case "outcome_unknown":
    case "held":
    case "denied":
    case "blocked": return "blocked";
    case "work_resumed": return "completed";
    case "cancelled": return "cancelled";
    case "rejected":
    case "failed": return "failed";
  }
}

/* -------------------------------------------------------------------------- */
/* Resume: a checkpoint is never a grant                                       */
/* -------------------------------------------------------------------------- */

/** Facts gathered fresh from the owners at resume time. Never read from the checkpoint. */
export interface CurrentAuthoritySnapshot {
  readonly now: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly actorId: string;
  /** One Access: membership, grants and consent still hold for this actor. */
  readonly actorAuthorized: boolean;
  /** Resolver/Integration Manager: tool capability still eligible and connection active. */
  readonly toolEligible: boolean;
  readonly connectionActive: boolean;
  /** Govern: current policy snapshot hash for the tenant. */
  readonly currentPolicySnapshotHash?: string;
  /** Store/Projections: the context used by the proposal is still current. */
  readonly contextCurrent: boolean;
}

export type ResumeAssessment =
  | { readonly kind: "resume"; readonly workId: string }
  | { readonly kind: "verify_first"; readonly attemptNumber: number; readonly reasons: readonly string[] }
  | { readonly kind: "requires_regovern"; readonly reasons: readonly string[] }
  | { readonly kind: "requires_approval"; readonly reasons: readonly string[] }
  | { readonly kind: "requires_fresh_context"; readonly reasons: readonly string[] }
  | { readonly kind: "denied"; readonly reasons: readonly string[]; readonly unresolvedAttempt?: number }
  | { readonly kind: "terminal"; readonly stage: EffectChainStage };

/**
 * Decide whether and how a paused or interrupted chain may continue. Precedence:
 * denied, verify_first, regovern, approval, fresh context, resume. An ambiguous
 * attempt is never redispatched on any outcome here.
 */
export function evaluateResume(record: EffectChainRecord, current: CurrentAuthoritySnapshot): ResumeAssessment {
  if (isTerminal(record.stage)) return { kind: "terminal", stage: record.stage };

  const unresolved = hasAmbiguousAttempt(record) ? record.attempts[record.attempts.length - 1] : undefined;

  const denied: string[] = [];
  if (
    current.tenantId !== record.tenantId ||
    current.workspaceId !== record.workspaceId ||
    current.actorId !== record.actorId
  ) {
    denied.push("identity_scope_changed");
  }
  if (!current.actorAuthorized) denied.push("actor_no_longer_authorized");
  if (!current.toolEligible) denied.push("tool_no_longer_eligible");
  if (!current.connectionActive) denied.push("connection_inactive");
  if (denied.length > 0) return { kind: "denied", reasons: denied, unresolvedAttempt: unresolved?.attemptNumber };

  if (unresolved) {
    return { kind: "verify_first", attemptNumber: unresolved.attemptNumber, reasons: ["prior_attempt_unresolved"] };
  }

  if (PRE_DISPATCH.includes(record.stage)) {
    const regovern: string[] = [];
    const now = Date.parse(current.now);
    if (record.decisionExpiresAt && Date.parse(record.decisionExpiresAt) <= now) regovern.push("decision_expired");
    if (
      record.policySnapshotHash !== undefined &&
      current.currentPolicySnapshotHash !== undefined &&
      record.policySnapshotHash !== current.currentPolicySnapshotHash
    ) {
      regovern.push("policy_changed");
    }
    if (record.policySnapshotHash === undefined) regovern.push("legacy_decision_without_policy_hash");
    if (regovern.length > 0) return { kind: "requires_regovern", reasons: regovern };

    if (record.approvalRequired && (!record.approval || Date.parse(record.approval.expiresAt) <= now)) {
      return { kind: "requires_approval", reasons: [record.approval ? "approval_expired" : "approval_missing"] };
    }
  }

  if (!current.contextCurrent) return { kind: "requires_fresh_context", reasons: ["context_stale"] };

  return { kind: "resume", workId: record.workId };
}

/* -------------------------------------------------------------------------- */
/* Tool discovery and invocation share one rule                                */
/* -------------------------------------------------------------------------- */

/** Tools a run was offered. Offering is necessary, never sufficient. */
export interface PermittedToolSnapshot {
  readonly snapshotId: string;
  readonly runId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly actorId: string;
  readonly capturedAt: string;
  readonly toolCapabilityIds: readonly string[];
}

export interface ToolAuthorizationQuery {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly actorId: string;
  readonly toolCapabilityId: string;
  readonly runId: string;
}

/** Implemented by One Access / Govern. Called on every invocation and every discovery. */
export type ToolAuthorizationProbe = (
  query: ToolAuthorizationQuery
) => Promise<{ readonly allowed: boolean; readonly reasonCode?: string }>;

export type ToolEligibility =
  | { readonly eligible: true }
  | { readonly eligible: false; readonly reasonCode: string };

/** The single eligibility rule. Fails closed on probe error. */
export async function isToolEligible(
  snapshot: PermittedToolSnapshot,
  toolCapabilityId: string,
  probe: ToolAuthorizationProbe
): Promise<ToolEligibility> {
  if (!snapshot.toolCapabilityIds.includes(toolCapabilityId)) {
    return { eligible: false, reasonCode: "not_in_permitted_snapshot" };
  }
  try {
    const verdict = await probe({
      tenantId: snapshot.tenantId,
      workspaceId: snapshot.workspaceId,
      actorId: snapshot.actorId,
      toolCapabilityId,
      runId: snapshot.runId,
    });
    return verdict.allowed ? { eligible: true } : { eligible: false, reasonCode: verdict.reasonCode ?? "authorization_denied" };
  } catch {
    return { eligible: false, reasonCode: "authorization_unavailable" };
  }
}

/** Invocation: re-checked on every call; a prior approval of discovery does not carry over. */
export const authorizeToolInvocation = isToolEligible;

/** Discovery: exactly the tools invocation would currently allow, so the two cannot drift. */
export async function discoverEligibleTools(
  snapshot: PermittedToolSnapshot,
  probe: ToolAuthorizationProbe
): Promise<readonly string[]> {
  const verdicts = await Promise.all(
    snapshot.toolCapabilityIds.map(async (id) => [id, await isToolEligible(snapshot, id, probe)] as const)
  );
  return verdicts.filter(([, v]) => v.eligible).map(([id]) => id);
}
