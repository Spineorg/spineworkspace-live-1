/** Links canonical KPI snapshots to their exact tenant-owned goal binding. */
import type { CanonicalKPIRecord } from "../canonical/kpi-signal-writer.js";
import { deriveGoalEvaluation } from "./goal-evaluation-derivation.js";
import { persistGoalEvaluation, persistMetricObservation } from "./goal-neon-persistence.js";

type NeonSql = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>;
interface GoalTargetRow {
  target_id: string;
  goal_id: string;
  goal_version: number;
  target_version: number;
  direction: "higher_is_better" | "lower_is_better" | "target_range" | "milestone";
  baseline_value: number | null;
  target_value: number | null;
  range_min: number | null;
  range_max: number | null;
  metric_id: string;
  definition_version: number;
  output_unit: string;
  binding_id: string | null;
  binding_version: number | null;
  filters: Record<string, unknown> | null;
  canonical_field_paths: unknown;
  source_authority_rule: string | null;
  refresh_expectation: string | null;
}

async function snapshotDigest(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value))
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function evaluateGoalsForCanonicalKpi(
  sql: NeonSql,
  kpi: CanonicalKPIRecord,
  scope: { goalId?: string | null; metricId?: string | null } = {}
): Promise<number> {
  const observedAt = kpi.last_calculated_at ?? kpi.freshness_at;
  if (
    !kpi.metric_key ||
    !kpi.tenant_id ||
    !kpi.source_system ||
    !Number.isFinite(kpi.value) ||
    !observedAt ||
    !Number.isFinite(Date.parse(observedAt))
  )
    return 0;
  if (
    [kpi.period_start, kpi.period_end].some(
      (value) => value != null && !Number.isFinite(Date.parse(value))
    )
  )
    return 0;
  const periodStart = kpi.period_start ? new Date(kpi.period_start).toISOString() : null;
  const periodEnd = kpi.period_end ? new Date(kpi.period_end).toISOString() : null;
  // An account measurement cannot become an organization-wide measurement.
  // Other entity-scoped measurements need their own explicit goal-scope contract.
  if (kpi.entity_id && kpi.entity_type !== "account") return 0;
  const accountId = kpi.entity_type === "account" ? kpi.entity_id : null;
  if (kpi.entity_type === "account" && !accountId) return 0;
  const rows = (await sql`
    SELECT t.target_id, t.goal_id, t.goal_version, t.effective_version AS target_version,
           t.direction, t.baseline_value, t.target_value, t.range_min, t.range_max,
           d.metric_id, d.definition_version, d.output_unit,
           b.binding_id, b.binding_version, b.filters, b.canonical_field_paths,
           b.source_authority_rule, b.refresh_expectation
    FROM spine.goal_metric_targets t
    JOIN spine.organization_goals g
      ON g.goal_id = t.goal_id AND g.tenant_id = t.tenant_id AND g.version = t.goal_version
    JOIN spine.metric_definitions d
      ON d.metric_id = t.metric_id AND d.definition_version = t.definition_version AND d.tenant_id = t.tenant_id
    LEFT JOIN spine.metric_source_bindings b
      ON b.tenant_id = d.tenant_id AND b.metric_id = d.metric_id AND b.definition_version = d.definition_version
      AND b.lifecycle_state = 'active' AND b.source_system = ${kpi.source_system}
    WHERE t.tenant_id = ${kpi.tenant_id} AND d.metric_key = ${kpi.metric_key}
      AND (${scope.goalId ?? null}::text IS NULL OR g.goal_id = ${scope.goalId ?? null})
      AND (${scope.metricId ?? null}::text IS NULL OR d.metric_id = ${scope.metricId ?? null})
      AND g.account_id IS NOT DISTINCT FROM ${accountId ?? null}
      AND g.lifecycle_state = 'active'
  `) as GoalTargetRow[];
  const targets = new Map<string, GoalTargetRow[]>();
  for (const row of rows) {
    const filters = row.filters ?? {};
    // Exclude only a supported, provably different account scope. Unknown
    // filters remain candidates so they cannot silently resolve ambiguity.
    if (
      typeof filters === "object" &&
      !Array.isArray(filters) &&
      Object.keys(filters).every((key) => key === "account_id") &&
      filters.account_id !== undefined &&
      filters.account_id !== accountId
    )
      continue;
    targets.set(row.target_id, [...(targets.get(row.target_id) ?? []), row]);
  }
  let written = 0;
  for (const candidates of targets.values()) {
    // More than one matching binding is ambiguous; do not choose by row order.
    if (candidates.length !== 1) continue;
    const row = candidates[0];
    if (
      !row.binding_id ||
      !Number.isInteger(row.binding_version) ||
      row.binding_version! < 1 ||
      row.output_unit !== kpi.unit
    )
      continue;
    // Only the currently supported account filter can be evaluated here.
    // Unsupported binding filters are not silently ignored.
    const filters = row.filters ?? {};
    if (
      typeof filters !== "object" ||
      Array.isArray(filters) ||
      Object.keys(filters).some((key) => key !== "account_id") ||
      (filters.account_id !== undefined && filters.account_id !== accountId)
    )
      continue;
    const calculatedAt = new Date(observedAt).toISOString();
    const unsupportedRules = [
      row.source_authority_rule?.trim() ? "unsupported_source_authority_rule" : null,
      !Array.isArray(row.canonical_field_paths) || row.canonical_field_paths.length > 0
        ? "unsupported_canonical_field_paths"
        : null,
      row.refresh_expectation?.trim() ? "unsupported_refresh_expectation" : null,
    ].filter((reason): reason is string => reason !== null);
    if (unsupportedRules.length > 0) {
      // A stored rule is not proof that this evaluator enforced it. Keep the
      // reason visible without creating an observation or claiming progress.
      const unavailable = deriveGoalEvaluation({
        tenant_id: kpi.tenant_id,
        goal_id: row.goal_id,
        goal_version: row.goal_version,
        target_id: row.target_id,
        target_version: row.target_version,
        direction: row.direction,
        quality_status: "unavailable",
      });
      unavailable.evaluation_id = `gev_unmeasured_${await snapshotDigest({
        tenant_id: kpi.tenant_id,
        goal_id: row.goal_id,
        goal_version: row.goal_version,
        target_id: row.target_id,
        target_version: row.target_version,
        metric_id: row.metric_id,
        definition_version: row.definition_version,
        binding_id: row.binding_id,
        binding_version: row.binding_version,
        kpi_id: kpi.kpi_id,
        observed_at: calculatedAt,
        reasons: unsupportedRules,
        source_authority_rule: row.source_authority_rule,
        canonical_field_paths: row.canonical_field_paths,
        refresh_expectation: row.refresh_expectation,
      })}`;
      unavailable.explanation = `Unmeasured: ${unsupportedRules.join(", ")}.`;
      unavailable.missing_requirements = unsupportedRules;
      await persistGoalEvaluation(sql, unavailable);
      continue;
    }
    const evidence = [...(kpi.evidence_refs ?? [])].sort();
    const snapshot = {
      tenant_id: kpi.tenant_id,
      goal_id: row.goal_id,
      goal_version: row.goal_version,
      target_id: row.target_id,
      target_version: row.target_version,
      metric_id: row.metric_id,
      definition_version: row.definition_version,
      binding_id: row.binding_id,
      binding_version: row.binding_version,
      account_id: accountId ?? null,
      kpi_id: kpi.kpi_id,
      source_system: kpi.source_system,
      source_record_id: kpi.source_record_id ?? null,
      observed_at: calculatedAt,
      period: kpi.period,
      period_start: periodStart,
      period_end: periodEnd,
      value: kpi.value,
      unit: kpi.unit,
      evidence_refs: evidence,
      direction: row.direction,
      baseline: row.baseline_value,
      target: row.target_value,
      range_min: row.range_min,
      range_max: row.range_max,
    };
    const digest = await snapshotDigest(snapshot);
    const observationId = `obs_${digest}`;
    await persistMetricObservation(sql, {
      observation_id: observationId,
      tenant_id: kpi.tenant_id,
      metric_id: row.metric_id,
      definition_version: row.definition_version,
      binding_version: row.binding_version!,
      goal_id: row.goal_id,
      account_id: accountId ?? null,
      value: kpi.value,
      unit: kpi.unit,
      quality_status: "valid",
      calculated_at: calculatedAt,
      kpi_record_id: kpi.kpi_id,
      source_versions: {
        binding_id: row.binding_id,
        binding_version: String(row.binding_version),
        definition_version: String(row.definition_version),
        source_system: kpi.source_system,
        source_record_id: kpi.source_record_id ?? "",
        observed_at: calculatedAt,
      },
      evidence_refs: evidence,
      period_start: periodStart,
      period_end: periodEnd,
      trace_id: null,
    });
    const evaluation = deriveGoalEvaluation({
      tenant_id: kpi.tenant_id,
      goal_id: row.goal_id,
      goal_version: row.goal_version,
      target_id: row.target_id,
      target_version: row.target_version,
      direction: row.direction,
      baseline_value: row.baseline_value,
      target_value: row.target_value,
      range_min: row.range_min,
      range_max: row.range_max,
      observed_value: kpi.value,
      observation_id: observationId,
      quality_status: "valid",
    });
    // Retry the same immutable measurement without creating duplicate history.
    evaluation.evaluation_id = `gev_${digest}`;
    await persistGoalEvaluation(sql, evaluation);
    written += 1;
  }
  return written;
}
