/**
 * Governance — one decision engine.
 *
 * Governance Law: confidence never grants authority. Every proposed action
 * resolves deterministically to exactly one of allowed | denied |
 * approval_required | bounded_delegation | blocked. The first four are the
 * canon governance outcomes (ALLOW · DENY · REQUIRE_APPROVAL ·
 * BOUNDED_DELEGATION): `denied` is an explicit tenant-policy refusal,
 * `bounded_delegation` is pre-authorized non-human execution scoped to a
 * capability by policy. `blocked` is reserved for integrity and availability
 * failures where governance cannot resolve the action at all.
 */

import {
  bindingAuthorityFailureCode,
  bindingAuthorityFromConnection,
  type ExecutionBindingAuthority,
} from "./binding-authority";
import type {
  ActorContext,
  Connection,
  ExecutionContext,
  ResolvedCapability,
  Reversibility,
  RiskClass,
} from "./contracts";
import { contentHash } from "./canonical-json";
import type { ExecutionPlan } from "./execution-plan";

import type { GovernanceDecisionOutcome } from "./governance-outcomes";
export type { GovernanceDecisionOutcome } from "./governance-outcomes";

export interface GovernanceDecision {
  readonly id: string;
  readonly decision: GovernanceDecisionOutcome;
  readonly reasonCodes: readonly string[];
  readonly capabilityId: string;
  readonly toolCapabilityId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly actorId: string;
  readonly policySnapshotId: string;
  /** Canonical policy contents; legacy decisions without it must be prepared again. */
  readonly policySnapshotHash?: string;
  readonly evidenceRequirements: readonly string[];
  readonly executionPlanId: string;
  readonly planHash: string;
  readonly issuedAt: string;
  readonly expiresAt?: string;
}

/** Policy state snapshotted for reproducible decisions. */
export interface PolicySnapshot {
  readonly id: string;
  readonly tenantId: string;
  readonly version: string;
  readonly approvalRiskThreshold: RiskClass;
  readonly approvalReversibilities: readonly Reversibility[];
  readonly blockedCapabilityIds: readonly string[];
  readonly delegatedCapabilityIds?: readonly string[];
  readonly blockedRiskThreshold?: RiskClass;
  readonly requiredPermissions: readonly string[];
  readonly approverRoles: readonly string[];
  readonly decisionTtlSeconds: number;
  readonly evidenceRequirements: readonly string[];
}

export const DEFAULT_POLICY_SNAPSHOT: Omit<PolicySnapshot, "id" | "tenantId"> = {
  version: "1",
  approvalRiskThreshold: "medium",
  approvalReversibilities: ["irreversible", "compensatable"],
  blockedCapabilityIds: [],
  delegatedCapabilityIds: [],
  requiredPermissions: [],
  approverRoles: ["Owner", "Admin", "Approver", "Manager"],
  decisionTtlSeconds: 900,
  evidenceRequirements: ["expected_effects", "evidence_context"],
};

interface GovernanceInputBase {
  readonly actor: ActorContext;
  readonly resolved: ResolvedCapability;
  readonly plan: ExecutionPlan;
  readonly policy: PolicySnapshot;
  readonly context: ExecutionContext;
  readonly now?: Date;
  readonly decisionId?: string;
}

/**
 * New callers pass the resolver-owned neutral `binding`; legacy callers may
 * still pass an operational `connection`. The latter is projected immediately
 * into the same non-secret authority shape and is not a second decision path.
 */
export type GovernanceInput = GovernanceInputBase &
  (
    | { readonly binding: ExecutionBindingAuthority; readonly connection?: never }
    | { readonly connection: Connection; readonly binding?: never }
  );

const RISK_ORDER: Record<RiskClass, number> = {
  read: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function isMutating(plan: ExecutionPlan): boolean {
  return plan.expectedEffects.some((effect) => effect.operation !== "read");
}

function authorityFromInput(input: GovernanceInput): ExecutionBindingAuthority {
  if ("binding" in input && input.binding) return input.binding;
  return bindingAuthorityFromConnection(input.connection);
}

/**
 * Deterministic policy evaluation. Same inputs → same decision and same ordered
 * reason codes. Connection and host-binding lifecycle vocabularies stay
 * distinct; both are evaluated through ExecutionBindingAuthority.
 */
export async function evaluate(input: GovernanceInput): Promise<GovernanceDecision> {
  const { actor, resolved, plan, policy, context } = input;
  const binding = authorityFromInput(input);
  const now = input.now ?? new Date();

  const blocked: string[] = [];
  const denied: string[] = [];
  const approval: string[] = [];
  const delegation: string[] = [];
  const allowed: string[] = [];

  // ── Identity and binding integrity ───────────────────────────────────────
  if (actor.tenantId !== plan.tenantId || resolved.tenantId !== plan.tenantId) {
    blocked.push("tenant_mismatch");
  }
  if (actor.workspaceId !== plan.workspaceId || resolved.workspaceId !== plan.workspaceId) {
    blocked.push("workspace_mismatch");
  }
  if (actor.actorId !== plan.actorId) blocked.push("actor_mismatch");
  if (resolved.semanticCapability.id !== plan.capabilityId) blocked.push("capability_mismatch");
  if (resolved.toolCapability.id !== plan.toolCapabilityId)
    blocked.push("tool_capability_mismatch");
  if (resolved.connectionId !== plan.connectionId || binding.id !== plan.connectionId) {
    blocked.push("connection_mismatch");
  }
  if (binding.tenantId !== plan.tenantId) blocked.push("connection_tenant_mismatch");
  if (binding.workspaceId !== plan.workspaceId) blocked.push("connection_workspace_mismatch");

  // ── Capability and selected binding state ────────────────────────────────
  if (policy.blockedCapabilityIds.includes(plan.capabilityId)) {
    denied.push("capability_blocked_by_policy");
  }
  if (!resolved.toolCapability.enabled) blocked.push("tool_capability_disabled");

  const bindingFailure = bindingAuthorityFailureCode(binding, now);
  if (bindingFailure) blocked.push(bindingFailure);

  const missingScopes = resolved.toolCapability.scopes.filter(
    (scope) => !binding.grantedScopes.includes(scope)
  );
  if (missingScopes.length > 0) blocked.push("insufficient_connection_scopes");

  const mutating = isMutating(plan);
  const risk = RISK_ORDER[plan.riskClass] ?? RISK_ORDER.critical;

  if (policy.blockedRiskThreshold && risk >= RISK_ORDER[policy.blockedRiskThreshold]) {
    denied.push("risk_class_blocked_by_policy");
  }

  // ── Actor authority ──────────────────────────────────────────────────────
  const missingPermissions = policy.requiredPermissions.filter(
    (permission) => !actor.permissions.includes(permission)
  );
  if (mutating && missingPermissions.length > 0) blocked.push("actor_missing_permission");

  const delegated =
    actor.actorType !== "human" &&
    (policy.delegatedCapabilityIds ?? []).includes(plan.capabilityId);
  if (mutating && delegated) delegation.push("bounded_delegation_by_policy");
  if (mutating && actor.actorType !== "human" && !delegated) {
    approval.push("non_human_actor_requires_human_approval");
  }

  // ── Risk and reversibility ───────────────────────────────────────────────
  if (mutating && !delegated && risk >= RISK_ORDER[policy.approvalRiskThreshold]) {
    approval.push("risk_class_requires_approval");
  }
  if (mutating && !delegated && policy.approvalReversibilities.includes(plan.reversibility)) {
    approval.push(`reversibility_${plan.reversibility}_requires_approval`);
  }
  if (mutating && !delegated && approval.length === 0) {
    approval.push("mutation_requires_approval");
  }
  if (!mutating) allowed.push("read_only_capability");

  // ── Single deterministic outcome ─────────────────────────────────────────
  const decision: GovernanceDecisionOutcome = denied.length
    ? "denied"
    : blocked.length
      ? "blocked"
      : approval.length
        ? "approval_required"
        : delegation.length
          ? "bounded_delegation"
          : "allowed";

  const reasonCodes = denied.length
    ? denied.sort()
    : blocked.length
      ? blocked.sort()
      : approval.length
        ? approval.sort()
        : delegation.length
          ? delegation.sort()
          : allowed.sort();

  const policyHash = await hashPolicySnapshot(policy);
  const issuedAt = now.toISOString();
  const expiresAt =
    decision === "blocked" || decision === "denied"
      ? undefined
      : new Date(now.getTime() + policy.decisionTtlSeconds * 1000).toISOString();

  const id =
    input.decisionId ??
    `gdc_${await contentHash({
      planHash: plan.planHash,
      policySnapshotId: policy.id,
      policySnapshotHash: policyHash,
      actorId: actor.actorId,
      decision,
      reasonCodes,
      issuedAt,
      correlationId: context.correlationId,
    })}`;

  return Object.freeze({
    id,
    decision,
    reasonCodes: Object.freeze(reasonCodes),
    capabilityId: plan.capabilityId,
    toolCapabilityId: plan.toolCapabilityId,
    tenantId: plan.tenantId,
    workspaceId: plan.workspaceId,
    actorId: plan.actorId,
    policySnapshotId: policy.id,
    policySnapshotHash: policyHash,
    evidenceRequirements: Object.freeze([...policy.evidenceRequirements]),
    executionPlanId: plan.id,
    planHash: plan.planHash,
    issuedAt,
    expiresAt,
  });
}

export function isDecisionExpired(decision: GovernanceDecision, now: Date = new Date()): boolean {
  if (!decision.expiresAt) return true;
  const expiry = new Date(decision.expiresAt).getTime();
  return !Number.isFinite(expiry) || !Number.isFinite(now.getTime()) || expiry <= now.getTime();
}

/** Identity/version labels alone do not make mutable policy contents immutable. */
export function hashPolicySnapshot(policy: PolicySnapshot): Promise<string> {
  return contentHash(policy);
}

export function canApprove(actor: ActorContext, policy: PolicySnapshot): boolean {
  if (actor.actorType !== "human") return false;
  return actor.roles.some((role) => policy.approverRoles.includes(role));
}

export function policySnapshot(
  tenantId: string,
  overrides: Partial<Omit<PolicySnapshot, "tenantId">> = {}
): PolicySnapshot {
  const merged = { ...DEFAULT_POLICY_SNAPSHOT, ...overrides };
  return Object.freeze({
    ...merged,
    id: overrides.id ?? `pol_${tenantId}_v${merged.version}`,
    tenantId,
  });
}

/** One local BFF policy contract, shared by preparation and approval hashing. */
export const LOCAL_GOVERNANCE_APPROVER_ROLES: readonly string[] = Object.freeze([
  "owner", "admin", "approver", "manager", "role:founder", "role:bizops", "role:owner", "role:admin",
]);

export function localGovernancePolicySnapshot(tenantId: string): PolicySnapshot {
  return policySnapshot(tenantId, {
    id: `pol_${tenantId}_live`,
    approverRoles: LOCAL_GOVERNANCE_APPROVER_ROLES,
  });
}
