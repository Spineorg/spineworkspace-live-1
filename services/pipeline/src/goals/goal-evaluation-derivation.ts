/**
 * Derives goal evaluations from metric observations (Goals-Based Architecture v2 §5.4, §6.4).
 */

import {
  computeBaselineProgress,
  mapProgressToEvaluationResult,
  type BaselineProgressInput,
} from "@spineworkspace/spine-schema";

export interface DeriveGoalEvaluationInput {
  tenant_id: string;
  goal_id: string;
  goal_version: number;
  target_id: string;
  target_version: number;
  direction: BaselineProgressInput["direction"];
  baseline_value?: number | null;
  target_value?: number | null;
  range_min?: number | null;
  range_max?: number | null;
  observed_value?: number | null;
  observation_id?: string;
  quality_status: "valid" | "partial" | "stale" | "conflicted" | "unavailable" | "provisional";
  trace_id?: string;
}

export interface DerivedGoalEvaluation {
  evaluation_id: string;
  tenant_id: string;
  goal_id: string;
  goal_version: number;
  target_id: string;
  target_version: number;
  observation_id?: string;
  result: ReturnType<typeof mapProgressToEvaluationResult>;
  progress: number | null;
  explanation: string;
  missing_requirements: string[];
  evaluated_at: string;
  evaluation_rule_version: string;
  trace_id?: string;
}

export function deriveGoalEvaluation(input: DeriveGoalEvaluationInput): DerivedGoalEvaluation {
  const progressResult = computeBaselineProgress({
    direction: input.direction,
    baseline: input.baseline_value,
    target: input.target_value,
    range_min: input.range_min,
    range_max: input.range_max,
    observed: input.observed_value,
  });

  const missing: string[] = [];
  if (progressResult.reason === "missing_observation") {
    missing.push("observation");
  }
  if (progressResult.reason === "missing_baseline_or_target") {
    missing.push("baseline_or_target");
  }
  if (input.quality_status === "stale") missing.push("freshness");
  if (input.quality_status === "partial") missing.push("coverage");

  const result = mapProgressToEvaluationResult(progressResult.progress, input.quality_status);

  return {
    evaluation_id: `gev_${input.goal_id}_${input.target_id}_${Date.now()}`,
    tenant_id: input.tenant_id,
    goal_id: input.goal_id,
    goal_version: input.goal_version,
    target_id: input.target_id,
    target_version: input.target_version,
    observation_id: input.observation_id,
    result,
    progress: progressResult.progress,
    explanation: progressResult.reason
      ? `Progress unavailable: ${progressResult.reason}`
      : `Deterministic progress ${progressResult.progress ?? "n/a"}`,
    missing_requirements: missing,
    evaluated_at: new Date().toISOString(),
    evaluation_rule_version: "goal-progress.v1",
    trace_id: input.trace_id,
  };
}

export interface GoalRemeasurementRequest {
  tenant_id: string;
  goal_id?: string;
  metric_id?: string;
  account_id?: string;
  reason: "reconciliation" | "backfill" | "binding_change" | "manual";
}

export function buildRemeasurementOutboxEvent(
  req: GoalRemeasurementRequest
): Record<string, unknown> {
  return {
    event_id: `grm_${crypto.randomUUID()}`,
    tenant_id: req.tenant_id,
    goal_id: req.goal_id ?? null,
    metric_id: req.metric_id ?? null,
    account_id: req.account_id ?? null,
    reason: req.reason,
    created_at: new Date().toISOString(),
    processed_at: null,
  };
}
