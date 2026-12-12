/**
 * Learning Fabric — adaptive ranking around governed experience.
 *
 * ADR-2026-11-13-02.
 *
 * Spine decides what is true. Governance decides what is allowed.
 * The Capability Fabric decides what can be done. Adaptive models
 * learn what is likely to be useful. Those four stay separate.
 *
 * A model ranks choices the resolver has already marked eligible and
 * authorized. It does not write canonical records, permissions, or
 * its own neural weights after an interaction.
 */

export const LEARNING_ARCHITECTURE_PHRASE =
  "Spine provides governed experience and outcomes. Neural adaptation learns from that experience. Agents consume learned policies and preferences. Governance decides what may change.";

export const ADAPTIVE_AUTHORITIES = {
  spine: "what-is-true",
  governance: "what-is-allowed",
  capabilityFabric: "what-can-be-done",
  adaptiveModels: "what-is-likely-useful",
} as const;

/** Verified business outcomes are the only training source. */
export const VERIFIED_SIGNAL_PATH = [
  "execution",
  "readback",
  "reconciliation",
  "verified-outcome",
  "training-signal",
] as const;

export const EXCLUDED_TRAINING_SOURCES = [
  "agent-scratchpad",
  "raw-provider-response",
  "unreconciled-action",
] as const;

/**
 * Reconciliation alone is not a training example. The source has to be
 * the verified outcome. A blank source, an unrecognized source, an
 * earlier step on the path, and every excluded source stay out.
 */
export function trainingExampleAccepted(input: {
  readonly reconciled: boolean;
  readonly source: string;
}): boolean {
  return input.reconciled && input.source === "verified-outcome";
}

/**
 * First implementations, in the order they are allowed to land.
 * Fine-tuned agents stay behind this list.
 */
export const LEARNING_TARGETS = [
  "context-retrieval",
  "capability-ranking",
  "recommendation-ranking",
  "agent-routing",
  "projection-personalization",
] as const;

/** Capability ranking starts as a contextual bandit, not full reinforcement learning. */
export const FIRST_CAPABILITY_RANKER = "contextual-bandit" as const;

export const PREFERENCE_FIELDS = [
  "communication-style",
  "meeting-times",
  "accepted-recommendations",
  "rejected-recommendations",
  "usual-tools",
  "decision-contexts",
] as const;

export const ADAPTATION_LAYERS = [
  "base-model",
  "tenant-adapter",
  "role-adapter",
  "user-preference-state",
  "current-work-context",
] as const;

export const FAST_ADAPTATION = [
  "session-memory",
  "retrieval-weights",
  "ranking",
  "contextual-bandit",
  "temporary-preferences",
] as const;

export const MEDIUM_ADAPTATION = [
  "tenant-preferences",
  "strategy-ranking",
  "tool-routing",
  "projection-ranking",
  "recommendation-scoring",
] as const;

export const SLOW_ADAPTATION = [
  "fine-tuning",
  "lora-adapter",
  "domain-model",
  "policy-model",
  "business-reasoning-model",
] as const;

export const MODEL_PROMOTION_PATH = [
  "experience",
  "dataset",
  "evaluation",
  "candidate-model",
  "offline-training",
  "shadow-test",
  "governance-approval",
  "deployment",
  "monitoring",
] as const;

/** Consumers stay separate. OmniRoute ranks models. The Capability Fabric ranks execution routes. */
export const ADAPTIVE_POLICY_CONSUMERS = [
  "workbench",
  "twin",
  "agents",
  "capability-fabric",
  "omniroute",
] as const;

export const PROHIBITED_LEARNING_WRITES = [
  "rbac",
  "tenant-boundaries",
  "governance-policies",
  "connection-binding-scopes",
  "approval-requirements",
  "canonical-spine-records",
] as const;

const PROHIBITED_LEARNING_WRITE_SET: ReadonlySet<string> = new Set(PROHIBITED_LEARNING_WRITES);

/**
 * The learning layer never applies a permission, policy, binding, or
 * canonical write. Governance approval only marks the proposal ready
 * for a governed workflow outside this module.
 */
export function learningWriteDisposition(input: {
  readonly target: string;
  readonly governanceApproved: boolean;
}): "awaiting-governance" | "ready-for-governed-workflow" | "refused" {
  if (!PROHIBITED_LEARNING_WRITE_SET.has(input.target)) return "refused";
  return input.governanceApproved ? "ready-for-governed-workflow" : "awaiting-governance";
}

const WEIGHT_GATES = ["offline-training", "shadow-test", "governance-approval"] as const;

/**
 * Fast adaptation updates session statistics only.
 * Neural weights move only after offline training, a shadow test, and
 * governance approval, in that order.
 */
export function neuralWeightUpdateAllowed(input: {
  readonly speed: "fast" | "medium" | "slow";
  readonly promotionPath: readonly string[];
}): boolean {
  if (input.speed === "fast") return false;
  let cursor = 0;
  for (const step of input.promotionPath) {
    if (step === WEIGHT_GATES[cursor]) cursor += 1;
    if (cursor === WEIGHT_GATES.length) return true;
  }
  return false;
}

export function sessionStatisticAllowed(speed: "fast" | "medium" | "slow"): boolean {
  return speed === "fast";
}

/**
 * Learned order may reorder routes the caller already marked eligible
 * and authorized. An id outside that set is dropped. A missing learned
 * order leaves the resolver order unchanged, so host-first precedence
 * still applies when there is no evidence.
 */
export function learnedRouteOrder(input: {
  readonly eligibleAuthorized: readonly string[];
  readonly learnedOrder: readonly string[] | null;
}): readonly string[] {
  if (input.learnedOrder == null) return input.eligibleAuthorized;
  const allowed = new Set(input.eligibleAuthorized);
  const ranked: string[] = [];
  for (const id of input.learnedOrder) {
    if (allowed.has(id) && !ranked.includes(id)) ranked.push(id);
  }
  for (const id of input.eligibleAuthorized) {
    if (!ranked.includes(id)) ranked.push(id);
  }
  return ranked;
}

export function recommendationMayExecute(input: { readonly governanceApproved: boolean }): boolean {
  return input.governanceApproved;
}

export function orderedAuthorizedSections<
  T extends { readonly id: string; readonly authorized: boolean },
>(sections: readonly T[], learnedOrder: readonly string[] | null): readonly T[] {
  const visible = sections.filter((section) => section.authorized);
  const order = learnedRouteOrder({
    eligibleAuthorized: visible.map((section) => section.id),
    learnedOrder,
  });
  return order.flatMap((id) => {
    const section = visible.find((item) => item.id === id);
    return section ? [section] : [];
  });
}

export function tenantAdaptersStaySeparate(input: {
  readonly writerTenantId: string;
  readonly subjectTenantId: string;
}): boolean {
  return input.writerTenantId.length > 0 && input.writerTenantId === input.subjectTenantId;
}

export const AGENT_PERFORMANCE_FIELDS = [
  "agent",
  "task-type",
  "capability",
  "model",
  "tools",
  "route",
  "cost",
  "latency",
  "success",
  "human-corrections",
  "reconciliation-result",
  "business-outcome",
] as const;

/** Spine observation written after reconciliation. It is evidence, not a second authority. */
export interface AgentPerformanceObservation {
  readonly tenantId: string;
  readonly accountId: string;
  readonly agentId: string;
  readonly taskType: string;
  readonly capability: string;
  readonly model: string;
  readonly tools: readonly string[];
  readonly route: string;
  readonly cost: number;
  readonly latencyMs: number;
  readonly success: boolean;
  readonly humanCorrectionCount: number;
  readonly reconciled: boolean;
  readonly businessOutcome: string;
}

export function agentPerformanceTrains(row: AgentPerformanceObservation): boolean {
  return (
    row.reconciled &&
    row.tenantId.length > 0 &&
    row.accountId.length > 0 &&
    trainingExampleAccepted({ reconciled: true, source: "verified-outcome" })
  );
}
