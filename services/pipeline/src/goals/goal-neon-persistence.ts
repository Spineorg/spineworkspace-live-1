/**
 * Persists goal observations and evaluations to Neon (migration 107).
 */

import type { DerivedGoalEvaluation } from "./goal-evaluation-derivation.js";

export interface MetricObservationInsert {
  observation_id: string;
  tenant_id: string;
  metric_id: string;
  definition_version: number;
  binding_version: number;
  account_id?: string | null;
  goal_id?: string | null;
  value: number | null;
  unit: string;
  quality_status: string;
  calculated_at: string;
  kpi_record_id?: string | null;
  trace_id?: string | null;
  source_versions?: Record<string, string>;
  evidence_refs?: string[];
  period_start?: string | null;
  period_end?: string | null;
}

export interface NeonSqlClient {
  (strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]>;
}

export async function persistGoalEvaluation(
  sql: NeonSqlClient,
  evaluation: DerivedGoalEvaluation
): Promise<void> {
  await sql`
    INSERT INTO spine.goal_evaluations (
      evaluation_id, tenant_id, goal_id, goal_version, target_id, target_version,
      observation_id, result, progress, explanation, missing_requirements,
      evaluated_at, evaluation_rule_version, trace_id
    ) VALUES (
      ${evaluation.evaluation_id},
      ${evaluation.tenant_id},
      ${evaluation.goal_id},
      ${evaluation.goal_version},
      ${evaluation.target_id},
      ${evaluation.target_version},
      ${evaluation.observation_id ?? null},
      ${evaluation.result},
      ${evaluation.progress},
      ${evaluation.explanation},
      ${JSON.stringify(evaluation.missing_requirements)}::jsonb,
      ${evaluation.evaluated_at},
      ${evaluation.evaluation_rule_version},
      ${evaluation.trace_id ?? null}
    )
    ON CONFLICT (evaluation_id) DO NOTHING
  `;
}

export async function persistMetricObservation(
  sql: NeonSqlClient,
  row: MetricObservationInsert
): Promise<void> {
  await sql`
    INSERT INTO spine.metric_observations (
      observation_id, tenant_id, metric_id, definition_version, binding_version,
      goal_id, account_id, value, unit, quality_status, calculated_at, kpi_record_id, trace_id,
      source_versions, evidence_refs, period_start, period_end
    ) VALUES (
      ${row.observation_id},
      ${row.tenant_id},
      ${row.metric_id},
      ${row.definition_version},
      ${row.binding_version},
      ${row.goal_id ?? null},
      ${row.account_id ?? null},
      ${row.value},
      ${row.unit},
      ${row.quality_status},
      ${row.calculated_at},
      ${row.kpi_record_id ?? null},
      ${row.trace_id ?? null},
      ${JSON.stringify(row.source_versions ?? {})}::jsonb,
      ${JSON.stringify(row.evidence_refs ?? [])}::jsonb,
      ${row.period_start ?? null}, ${row.period_end ?? null}
    )
    ON CONFLICT (observation_id) DO NOTHING
  `;
}

export async function enqueueGoalRemeasurementOutbox(
  sql: NeonSqlClient,
  event: Record<string, unknown>
): Promise<void> {
  await sql`
    INSERT INTO spine.goal_remeasurement_outbox (
      event_id, tenant_id, goal_id, metric_id, account_id, reason, created_at, processed_at
    ) VALUES (
      ${String(event.event_id)},
      ${String(event.tenant_id)},
      ${event.goal_id ?? null},
      ${event.metric_id ?? null},
      ${event.account_id ?? null},
      ${String(event.reason)},
      ${String(event.created_at)},
      NULL
    )
    ON CONFLICT (event_id) DO NOTHING
  `;
}
