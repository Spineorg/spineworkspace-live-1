/**
 * Hermes authority contract.
 *
 * Hermes Law: Hermes executes already-authorized execution commands and is
 * never a general arbitrary-HTTP escape hatch around Governance. Everything
 * Hermes needs to *refuse* is checked here, in one place, before any provider
 * dispatch happens.
 */

import type { ExecutionPlan } from "./execution-plan";
import { verifyPlanIntegrity } from "./execution-plan";
import type { GovernanceDecision } from "./governance";
import { isDecisionExpired } from "./governance";
import type { ApprovalReplayStore, ApprovalTokenClaims } from "./approval";
import { ApprovalError, verifyApprovalToken } from "./approval";
import { canonicalize } from "./canonical-json";

export interface AuthorizedExecutionCommand {
  readonly executionPlanId: string;

  readonly tenantId: string;
  readonly workspaceId: string;
  readonly actorId: string;

  readonly governanceDecisionId: string;
  readonly approvalToken?: string;

  readonly capabilityId: string;
  readonly toolCapabilityId: string;
  readonly connectionId: string;

  readonly idempotencyKey: string;

  readonly normalizedInput: Readonly<Record<string, unknown>>;
}

export type AuthorityFailureCode =
  | "plan_not_found"
  | "decision_not_found"
  | "plan_tampered"
  | "tenant_mismatch"
  | "workspace_mismatch"
  | "actor_mismatch"
  | "capability_mismatch"
  | "tool_capability_mismatch"
  | "connection_mismatch"
  | "plan_mismatch"
  | "input_mismatch"
  | "idempotency_key_mismatch"
  | "decision_denied"
  | "decision_blocked"
  | "decision_expired"
  | "approval_token_required"
  | "approval_token_rejected"
  | "duplicate_execution"
  | "execution_authority_revoked"
  | "execution_authority_unavailable";

export class AuthorityError extends Error {
  constructor(
    readonly code: AuthorityFailureCode,
    message: string,
    readonly detail?: Record<string, unknown>
  ) {
    super(message);
    this.name = "AuthorityError";
  }
}

/** Where Hermes reads the authority record that Governance wrote. */
export interface AuthorityStore {
  getExecutionPlan(tenantId: string, planId: string): Promise<ExecutionPlan | null>;
  getGovernanceDecision(tenantId: string, decisionId: string): Promise<GovernanceDecision | null>;
}

/** Idempotency: the same key must never dispatch twice. */
export interface IdempotencyStore {
  /** Returns false when the key was already claimed for a different execution. */
  claim(tenantId: string, idempotencyKey: string, executionId: string): Promise<boolean>;
  lookup(tenantId: string, idempotencyKey: string): Promise<string | null>;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  readonly #claims = new Map<string, string>();

  async claim(tenantId: string, idempotencyKey: string, executionId: string): Promise<boolean> {
    const key = `${tenantId}:${idempotencyKey}`;
    const existing = this.#claims.get(key);
    if (existing && existing !== executionId) return false;
    this.#claims.set(key, executionId);
    return true;
  }

  async lookup(tenantId: string, idempotencyKey: string): Promise<string | null> {
    return this.#claims.get(`${tenantId}:${idempotencyKey}`) ?? null;
  }
}

export interface VerifiedAuthority {
  readonly plan: ExecutionPlan;
  readonly decision: GovernanceDecision;
  readonly approval?: ApprovalTokenClaims;
  readonly executionId: string;
}

export interface VerifyAuthorityInput {
  readonly command: AuthorizedExecutionCommand;
  readonly store: AuthorityStore;
  readonly replayStore: ApprovalReplayStore;
  readonly idempotencyStore: IdempotencyStore;
  readonly approvalSecret: string;
  readonly executionId?: string;
  readonly now?: Date;
  /** Trusted fresh authority check after token validation, before dispatch claim. */
  readonly preDispatch?: (authority: VerifiedAuthority) => Promise<void>;
}

/**
 * The single gate in front of provider dispatch. Any failure throws; there is
 * deliberately no "warn and continue" branch.
 */
export async function verifyAuthorizedCommand(
  input: VerifyAuthorityInput
): Promise<VerifiedAuthority> {
  const { command, store } = input;
  const now = input.now ?? new Date();
  const executionId = input.executionId ?? `exe_${crypto.randomUUID()}`;

  const plan = await store.getExecutionPlan(command.tenantId, command.executionPlanId);
  if (!plan) {
    throw new AuthorityError("plan_not_found", "Execution plan not found for this tenant");
  }

  const decision = await store.getGovernanceDecision(
    command.tenantId,
    command.governanceDecisionId
  );
  if (!decision) {
    throw new AuthorityError("decision_not_found", "Governance decision not found for this tenant");
  }

  // ── Execution plan immutability ──────────────────────────────────────────
  if (!(await verifyPlanIntegrity(plan))) {
    throw new AuthorityError("plan_tampered", "Execution plan content hash does not match");
  }
  if (decision.executionPlanId !== plan.id || decision.planHash !== plan.planHash) {
    throw new AuthorityError(
      "plan_mismatch",
      "Governance decision does not cover this execution plan"
    );
  }

  // ── Tenant / workspace / actor ───────────────────────────────────────────
  if (plan.tenantId !== command.tenantId || decision.tenantId !== command.tenantId) {
    throw new AuthorityError("tenant_mismatch", "Command tenant does not match authority record");
  }
  if (plan.workspaceId !== command.workspaceId || decision.workspaceId !== command.workspaceId) {
    throw new AuthorityError(
      "workspace_mismatch",
      "Command workspace does not match authority record"
    );
  }
  if (plan.actorId !== command.actorId || decision.actorId !== command.actorId) {
    throw new AuthorityError("actor_mismatch", "Command actor does not match authority record");
  }

  // ── Capability / tool capability / connection ────────────────────────────
  if (
    plan.capabilityId !== command.capabilityId ||
    decision.capabilityId !== command.capabilityId
  ) {
    throw new AuthorityError("capability_mismatch", "Command capability does not match the plan");
  }
  if (
    plan.toolCapabilityId !== command.toolCapabilityId ||
    decision.toolCapabilityId !== command.toolCapabilityId
  ) {
    throw new AuthorityError(
      "tool_capability_mismatch",
      "Command tool capability does not match the plan"
    );
  }
  if (plan.connectionId !== command.connectionId) {
    throw new AuthorityError("connection_mismatch", "Command connection does not match the plan");
  }

  // ── The command may not smuggle a different payload past the plan ────────
  if (canonicalize(command.normalizedInput) !== canonicalize(plan.normalizedInput)) {
    throw new AuthorityError(
      "input_mismatch",
      "Command input differs from the approved execution plan input"
    );
  }
  if (command.idempotencyKey !== plan.idempotencyKey) {
    throw new AuthorityError(
      "idempotency_key_mismatch",
      "Command idempotency key differs from the execution plan"
    );
  }

  // ── Governance decision validity ─────────────────────────────────────────
  if (!["allowed", "approval_required", "bounded_delegation", "denied", "blocked"].includes(decision.decision)) {
    throw new AuthorityError("decision_blocked", "Governance decision has an invalid outcome");
  }
  if (decision.decision === "denied") {
    throw new AuthorityError("decision_denied", "Governance denied this action", {
      reasonCodes: decision.reasonCodes,
    });
  }
  if (decision.decision === "blocked") {
    throw new AuthorityError("decision_blocked", "Governance blocked this action", {
      reasonCodes: decision.reasonCodes,
    });
  }
  if (isDecisionExpired(decision, now)) {
    throw new AuthorityError("decision_expired", "Governance decision has expired");
  }

  // ── Approval token when required ─────────────────────────────────────────
  let approval: ApprovalTokenClaims | undefined;
  if (decision.decision === "approval_required") {
    if (!command.approvalToken) {
      throw new AuthorityError(
        "approval_token_required",
        "Governance requires human approval and no approval token was presented"
      );
    }
    try {
      approval = await verifyApprovalToken({
        token: command.approvalToken,
        secret: input.approvalSecret,
        decision,
        planHash: plan.planHash,
        connectionId: command.connectionId,
        beforeConsume: input.preDispatch ? (claims) => input.preDispatch!({ plan, decision, approval: claims, executionId }) : undefined,
        replayStore: input.replayStore,
        now: input.now,
      });
    } catch (error) {
      if (error instanceof ApprovalError) {
        throw new AuthorityError(
          "approval_token_rejected",
          `Approval token rejected: ${error.message}`,
          { approvalFailure: error.code }
        );
      }
      throw error;
    }
  }

  if (!approval) await input.preDispatch?.({ plan, decision, approval, executionId });
  if (isDecisionExpired(decision, input.now ?? new Date())) {
    throw new AuthorityError("decision_expired", "Governance decision expired during authority verification");
  }

  // ── Replay / idempotency ─────────────────────────────────────────────────
  const claimed = await input.idempotencyStore.claim(
    command.tenantId,
    command.idempotencyKey,
    executionId
  );
  if (!claimed) {
    const existing = await input.idempotencyStore.lookup(command.tenantId, command.idempotencyKey);
    throw new AuthorityError("duplicate_execution", "This execution has already been dispatched", {
      existingExecutionId: existing,
    });
  }

  return { plan, decision, approval, executionId };
}

/** Build the command a caller sends to Hermes from an authority record. */
export function buildAuthorizedCommand(
  plan: ExecutionPlan,
  decision: GovernanceDecision,
  approvalToken?: string
): AuthorizedExecutionCommand {
  return Object.freeze({
    executionPlanId: plan.id,
    tenantId: plan.tenantId,
    workspaceId: plan.workspaceId,
    actorId: plan.actorId,
    governanceDecisionId: decision.id,
    approvalToken,
    capabilityId: plan.capabilityId,
    toolCapabilityId: plan.toolCapabilityId,
    connectionId: plan.connectionId,
    idempotencyKey: plan.idempotencyKey,
    normalizedInput: plan.normalizedInput,
  });
}
