/**
 * Provider reconciliation.
 *
 * Reconciliation Law: an HTTP 2xx is not proof that provider reality changed.
 * Expected effects declared on the immutable plan are compared against effects
 * actually observed in the provider before an execution may be shown as
 * complete or promoted into canonical Spine truth.
 */

import type { Effect } from "./execution-plan";
import type { ExecutionPlan } from "./execution-plan";
import type { StructuredError } from "./runtime-result";

export type ExecutionLifecycleState =
  | "dispatched"
  | "provider_acknowledged"
  | "reconciling"
  | "reconciled"
  | "partially_reconciled"
  | "reconciliation_failed"
  | "promoted";

/** States in which an execution may be presented to a user as fully complete. */
export const COMPLETE_LIFECYCLE_STATES: readonly ExecutionLifecycleState[] = [
  "reconciled",
  "promoted",
] as const;

export function isPresentableAsComplete(state: ExecutionLifecycleState): boolean {
  return COMPLETE_LIFECYCLE_STATES.includes(state);
}

/** An effect actually observed by reading provider state back or by an event. */
export interface ObservedEffect {
  readonly kind: string;
  readonly operation: Effect["operation"];
  readonly targetType: string;
  readonly targetId?: string;
  readonly observedAt: string;
  readonly source: "provider_read_back" | "provider_event" | "provider_response";
  readonly attributes?: Readonly<Record<string, unknown>>;
}

export interface EffectMatch {
  readonly expected: Effect;
  readonly observed?: ObservedEffect;
  readonly matched: boolean;
  readonly mismatchReasons: readonly string[];
}

export interface ReconciliationResult {
  readonly id: string;
  readonly executionId: string;
  readonly executionPlanId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly state: ExecutionLifecycleState;
  readonly matches: readonly EffectMatch[];
  readonly unexpectedEffects: readonly ObservedEffect[];
  readonly reconciledAt: string;
  readonly error?: StructuredError;
}

export interface ReconcileInput {
  readonly executionId: string;
  readonly plan: ExecutionPlan;
  readonly observedEffects: readonly ObservedEffect[];
  readonly providerError?: StructuredError;
  readonly reconciliationId?: string;
  readonly now?: Date;
}

export interface EffectComparisonInput {
  readonly expectedEffects: readonly Effect[];
  readonly observedEffects: readonly ObservedEffect[];
  readonly providerError?: StructuredError;
}

/** The comparison core of reconciliation, reusable outside a signed plan. */
export interface EffectComparison {
  readonly state: ExecutionLifecycleState;
  readonly expectedCount: number;
  readonly matchedCount: number;
  readonly matches: readonly EffectMatch[];
  readonly unexpectedEffects: readonly ObservedEffect[];
}

/**
 * Compare expected effects with observed provider reality.
 *
 * All expected effects matched and nothing unexpected → `reconciled`.
 * Some matched → `partially_reconciled`. None matched, or the provider errored
 * → `reconciliation_failed`. Never `reconciled` on an empty observation set for
 * a plan that expected effects.
 */
export function compareEffects(input: EffectComparisonInput): EffectComparison {
  const remaining = [...input.observedEffects];
  const matches: EffectMatch[] = [];

  for (const expected of input.expectedEffects) {
    const index = remaining.findIndex((observed) => effectsCorrespond(expected, observed));
    if (index === -1) {
      matches.push({
        expected,
        matched: false,
        mismatchReasons: ["no_observed_effect"],
      });
      continue;
    }
    const [observed] = remaining.splice(index, 1);
    const mismatchReasons = assertionMismatches(expected, observed);
    matches.push({
      expected,
      observed,
      matched: mismatchReasons.length === 0,
      mismatchReasons,
    });
  }

  const matchedCount = matches.filter((match) => match.matched).length;
  const expectedCount = input.expectedEffects.length;

  let state: ExecutionLifecycleState;
  if (input.providerError) {
    state = "reconciliation_failed";
  } else if (expectedCount === 0) {
    // A plan with no expected effects cannot be proven; treat as unreconciled.
    state = "reconciliation_failed";
  } else if (matchedCount === expectedCount && remaining.length === 0) {
    state = "reconciled";
  } else if (matchedCount > 0) {
    state = "partially_reconciled";
  } else {
    state = "reconciliation_failed";
  }

  return Object.freeze({
    state,
    expectedCount,
    matchedCount,
    matches: Object.freeze(matches),
    unexpectedEffects: Object.freeze(remaining),
  });
}

/**
 * Reconcile a dispatched execution: `compareEffects` over the signed plan's
 * expected effects, wrapped in the execution/result envelope.
 */
export function reconcile(input: ReconcileInput): ReconciliationResult {
  const now = input.now ?? new Date();
  const comparison = compareEffects({
    expectedEffects: input.plan.expectedEffects,
    observedEffects: input.observedEffects,
    providerError: input.providerError,
  });

  return Object.freeze({
    id: input.reconciliationId ?? `rec_${crypto.randomUUID()}`,
    executionId: input.executionId,
    executionPlanId: input.plan.id,
    tenantId: input.plan.tenantId,
    workspaceId: input.plan.workspaceId,
    state: comparison.state,
    matches: comparison.matches,
    unexpectedEffects: comparison.unexpectedEffects,
    reconciledAt: now.toISOString(),
    error: input.providerError,
  });
}

function effectsCorrespond(expected: Effect, observed: ObservedEffect): boolean {
  if (expected.kind !== observed.kind) return false;
  if (expected.operation !== observed.operation) return false;
  if (expected.targetType !== observed.targetType) return false;
  // F1 fix: if the plan names an exact target, the observation must confirm it.
  // A missing observed targetId is not proof that the expected record changed.
  if (expected.targetId && !observed.targetId) return false;
  if (expected.targetId && observed.targetId && expected.targetId !== observed.targetId) {
    return false;
  }
  return true;
}

function assertionMismatches(expected: Effect, observed: ObservedEffect): string[] {
  const reasons: string[] = [];
  // F1 consistency: missing observed targetId when expected names one is a mismatch
  if (expected.targetId && !observed.targetId) {
    reasons.push("target_id_missing");
  } else if (expected.targetId && observed.targetId && expected.targetId !== observed.targetId) {
    reasons.push("target_id_mismatch");
  }
  for (const [key, value] of Object.entries(expected.assertions ?? {})) {
    const actual = observed.attributes?.[key];
    if (JSON.stringify(actual) !== JSON.stringify(value)) {
      reasons.push(`assertion_mismatch:${key}`);
    }
  }
  return reasons;
}
