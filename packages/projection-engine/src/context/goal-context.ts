/**
 * Goal/KPI context resolution and fabrication guard (P0.1 / G47, G48, G53).
 *
 * Templates supply structure; persisted Spine state and evidence-backed
 * derivations supply facts. Missing state is explicit — never synthesized.
 */

import type {
  BusinessGoal,
  BusinessKPI,
  BusinessObjective,
  BusinessProvenance,
} from "../types/index";
import {
  evaluateMetricStatus,
  mapGoalStatus,
  mapPersistedKpiStatus,
  type KpiEvaluationDirection,
} from "./kpi-evaluation";

export interface KpiTemplateSlot {
  suffix: string;
  name: string;
  target_value: number;
  unit: string;
  trend: "up" | "down" | "flat";
  direction: KpiEvaluationDirection;
  entity_type?: string;
}

export interface GoalTemplateSlot {
  suffix: string;
  name: string;
  target_value: number;
  unit: string;
  kpis: KpiTemplateSlot[];
}

export interface ObjectiveTemplateSlot {
  suffix: string;
  name: string;
  description: string;
  priority: "critical" | "high" | "medium";
  goals: GoalTemplateSlot[];
}

export interface PersistedGoalRow {
  goal_id: string;
  tenant_id: string;
  name: string;
  description?: string | null;
  target_value?: number | null;
  current_value?: number | null;
  metric_name?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface PersistedKpiRow {
  kpi_id: string;
  tenant_id: string;
  metric_name?: string;
  metric_key?: string;
  value?: number | null;
  target_value?: number | null;
  unit?: string | null;
  trend?: string | null;
  direction?: string | null;
  status?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  goal_id?: string | null;
  freshness_at?: string | null;
  last_calculated_at?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  warning_threshold?: number | null;
  critical_threshold?: number | null;
}

export interface EntityDerivedMetric {
  metric_key: string;
  current_value: number;
  provenance: BusinessProvenance;
}

const DEFINITION_PREFIX = "def";

export function definitionObjectiveId(domain: string, suffix: string): string {
  return `${DEFINITION_PREFIX}:objective:${domain}:${suffix}`;
}

export function definitionGoalId(domain: string, suffix: string): string {
  return `${DEFINITION_PREFIX}:goal:${domain}:${suffix}`;
}

export function definitionKpiId(domain: string, suffix: string): string {
  return `${DEFINITION_PREFIX}:kpi:${domain}:${suffix}`;
}

export function buildDefinitionObjective(
  slot: ObjectiveTemplateSlot,
  tenantId: string,
  domain: string
): BusinessObjective {
  return {
    id: definitionObjectiveId(domain, slot.suffix),
    tenant_id: tenantId,
    name: slot.name,
    description: slot.description,
    status: "active",
    priority: slot.priority,
    value_state: "source_required",
    provenance: { source: "template_definition" },
  };
}

export function mapPersistedObjective(
  row: PersistedGoalRow,
  tenantId: string,
  department?: string
): BusinessObjective {
  return {
    id: row.goal_id,
    tenant_id: row.tenant_id ?? tenantId,
    name: row.name,
    description: row.description ?? undefined,
    target_date: row.period_end ?? undefined,
    status: mapObjectiveShellStatus(row.status),
    priority: "medium",
    department,
    value_state: "available",
    provenance: { source: "persisted", source_id: row.goal_id },
    created_at: row.created_at ?? undefined,
    updated_at: row.updated_at ?? undefined,
  };
}

function mapObjectiveShellStatus(
  raw?: string | null
): BusinessObjective["status"] {
  if (!raw) return "active";
  const normalized = raw.toLowerCase().replace(/-/g, "_");
  if (normalized === "completed" || normalized === "achieved") return "completed";
  if (normalized === "at_risk") return "at_risk";
  if (normalized === "paused") return "paused";
  return "active";
}

export function buildDefinitionGoal(
  slot: GoalTemplateSlot,
  objectiveId: string,
  tenantId: string,
  domain: string
): BusinessGoal {
  return {
    id: definitionGoalId(domain, slot.suffix),
    objective_id: objectiveId,
    tenant_id: tenantId,
    name: slot.name,
    target_value: slot.target_value,
    current_value: null,
    unit: slot.unit,
    status: "unknown",
    value_state: "source_required",
    provenance: { source: "template_definition" },
  };
}

export function mapPersistedGoal(
  row: PersistedGoalRow,
  objectiveId: string,
  tenantId: string,
  direction: KpiEvaluationDirection = "higher_is_better"
): BusinessGoal {
  const current =
    row.current_value != null && Number.isFinite(Number(row.current_value))
      ? Number(row.current_value)
      : null;
  const target =
    row.target_value != null && Number.isFinite(Number(row.target_value))
      ? Number(row.target_value)
      : null;

  const evaluation = evaluateMetricStatus({
    current,
    target,
    direction,
  });

  return {
    id: row.goal_id,
    objective_id: objectiveId,
    tenant_id: row.tenant_id ?? tenantId,
    name: row.name,
    description: row.description ?? undefined,
    target_value: target,
    current_value: current,
    unit: undefined,
    target_date: row.period_end ?? undefined,
    status: mapGoalStatus(row.status, evaluation),
    value_state: current !== null ? "available" : "unavailable",
    provenance: { source: "persisted", source_id: row.goal_id },
    created_at: row.created_at ?? undefined,
    updated_at: row.updated_at ?? undefined,
  };
}

export function resolveKpiFromPersisted(
  row: PersistedKpiRow,
  tenantId: string,
  goalId: string,
  template?: KpiTemplateSlot
): BusinessKPI {
  const direction = normalizeDirection(row.direction ?? template?.direction);
  const current =
    row.value != null && Number.isFinite(Number(row.value)) ? Number(row.value) : null;
  const target =
    row.target_value != null && Number.isFinite(Number(row.target_value))
      ? Number(row.target_value)
      : null;

  const evaluation =
    mapPersistedKpiStatus(row.status) ??
    evaluateMetricStatus({
      current,
      target,
      direction,
      lower_threshold: row.warning_threshold,
      upper_threshold: row.critical_threshold,
    });

  const measuredAt = row.freshness_at ?? row.last_calculated_at ?? row.updated_at ?? null;

  const id =
    row.kpi_id.startsWith("firstclass_") ||
    row.kpi_id.startsWith("def:") ||
    row.kpi_id.startsWith("canon-")
      ? row.kpi_id
      : `firstclass_${row.kpi_id}`;

  return {
    id,
    goal_id: row.goal_id ?? goalId,
    tenant_id: row.tenant_id ?? tenantId,
    name: row.metric_name ?? template?.name ?? row.metric_key ?? "KPI",
    metric_key: row.metric_key ?? template?.suffix,
    current_value: current,
    target_value: target,
    unit: row.unit ?? template?.unit,
    trend: normalizeTrend(row.trend ?? template?.trend),
    entity_id: row.entity_id ?? "portfolio",
    entity_type: row.entity_type ?? template?.entity_type ?? "Account",
    last_measured_at: measuredAt,
    created_at: row.created_at ?? undefined,
    updated_at: row.updated_at ?? undefined,
    value_state: current !== null ? "available" : "unavailable",
    evaluation_status: evaluation,
    evaluation_direction: direction,
    provenance: { source: "persisted", source_id: row.kpi_id },
    freshness_state: measuredAt ? "available" : "unavailable",
  };
}

export function buildDefinitionKpi(
  slot: KpiTemplateSlot,
  goalId: string,
  tenantId: string,
  domain: string
): BusinessKPI {
  return {
    id: definitionKpiId(domain, slot.suffix),
    goal_id: goalId,
    tenant_id: tenantId,
    name: slot.name,
    metric_key: slot.suffix,
    current_value: null,
    target_value: slot.target_value,
    unit: slot.unit,
    trend: slot.trend,
    entity_id: "portfolio",
    entity_type: slot.entity_type ?? "Account",
    last_measured_at: null,
    value_state: "source_required",
    evaluation_status: "unknown",
    evaluation_direction: slot.direction,
    provenance: { source: "template_definition" },
    freshness_state: "unavailable",
  };
}

export function buildDerivedKpi(
  slot: KpiTemplateSlot,
  goalId: string,
  tenantId: string,
  domain: string,
  derived: EntityDerivedMetric
): BusinessKPI {
  return {
    id: definitionKpiId(domain, slot.suffix),
    goal_id: goalId,
    tenant_id: tenantId,
    name: slot.name,
    metric_key: slot.suffix,
    current_value: derived.current_value,
    target_value: null,
    unit: slot.unit,
    trend: slot.trend,
    entity_id: "portfolio",
    entity_type: slot.entity_type ?? "Account",
    last_measured_at: null,
    value_state: "available",
    evaluation_status: "unknown",
    evaluation_direction: slot.direction,
    provenance: derived.provenance,
    freshness_state: "not_hydrated",
  };
}

export function indexPersistedKpisByMetricKey(
  rows: PersistedKpiRow[]
): Map<string, PersistedKpiRow> {
  const map = new Map<string, PersistedKpiRow>();
  for (const row of rows) {
    const key = (row.metric_key ?? "").toLowerCase();
    if (key) map.set(key, row);
  }
  return map;
}

export function indexPersistedGoalsByMetricName(
  rows: PersistedGoalRow[]
): Map<string, PersistedGoalRow> {
  const map = new Map<string, PersistedGoalRow>();
  for (const row of rows) {
    const key = (row.metric_name ?? row.name ?? "").toLowerCase();
    if (key) map.set(key, row);
  }
  return map;
}

function normalizeDirection(raw?: string | null): KpiEvaluationDirection {
  switch ((raw ?? "").toLowerCase()) {
    case "lower_is_better":
      return "lower_is_better";
    case "target_range":
      return "target_range";
    case "exact_target":
      return "exact_target";
    case "boolean_state":
      return "boolean_state";
    default:
      return "higher_is_better";
  }
}

function normalizeTrend(raw?: string | null): "up" | "down" | "flat" {
  const value = (raw ?? "flat").toLowerCase();
  if (value === "up" || value === "improving") return "up";
  if (value === "down" || value === "degrading") return "down";
  return "flat";
}

/**
 * Fabrication guard — fails when template-derived objects carry factual current
 * state without an authoritative persisted or derived source.
 */
export function findFabricatedFacts(
  kpis: BusinessKPI[],
  goals: BusinessGoal[]
): string[] {
  const violations: string[] = [];

  for (const kpi of kpis) {
    const hasFact =
      kpi.current_value !== null && kpi.current_value !== undefined && Number.isFinite(kpi.current_value);
    const source = kpi.provenance?.source;
    if (hasFact && source === "template_definition") {
      violations.push(`KPI ${kpi.id} (${kpi.metric_key ?? kpi.name}) has template_definition provenance with a factual current_value`);
    }
    if (hasFact && !source) {
      violations.push(`KPI ${kpi.id} (${kpi.metric_key ?? kpi.name}) has factual current_value without provenance`);
    }
    if (kpi.last_measured_at && source === "template_definition") {
      violations.push(`KPI ${kpi.id} has template_definition provenance with last_measured_at`);
    }
  }

  for (const goal of goals) {
    const hasFact =
      goal.current_value !== null &&
      goal.current_value !== undefined &&
      Number.isFinite(goal.current_value);
    const source = goal.provenance?.source;
    if (hasFact && source === "template_definition") {
      violations.push(`Goal ${goal.id} (${goal.name}) has template_definition provenance with a factual current_value`);
    }
    if (hasFact && !source) {
      violations.push(`Goal ${goal.id} (${goal.name}) has factual current_value without provenance`);
    }
  }

  return violations;
}

export function isKpiLagging(kpi: BusinessKPI): boolean {
  if (kpi.value_state !== "available" || kpi.current_value === null || kpi.target_value === null) {
    return false;
  }
  return (
    kpi.evaluation_status === "at_risk" ||
    kpi.evaluation_status === "breached" ||
    kpi.evaluation_status === "off_track"
  );
}
