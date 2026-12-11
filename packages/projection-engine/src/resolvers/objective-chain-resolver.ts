// Objective Chain Resolver (G-12 / FEAT-005)
//
// ADR-2026-09-01-01 makes business context the PRIMARY dimension of every
// context action: "Priority follows business context." The BusinessContextEnricher
// already produces the per-domain Mission -> Objectives -> Goals -> KPIs lattice
// for the workbench projection. This resolver answers the §13 lifecycle-chain
// question for a SINGLE selected entity: which objective/goal do the entity's
// KPIs roll up to, and where does that objective rank by business priority?
//
// FROZEN INVARIANT (degraded != empty): when no objective resolves for the
// selected entity, this returns null. Callers must keep chainComplete:false
// (honest partial) rather than fabricate an objective/goal/rank.

import type {
  ContextRankContribution,
  ContextRanking,
} from "@spineworkspace/context-contracts";
import type { BusinessContext } from "../enrichers/business-context-enricher";
import type { BusinessGoal, BusinessKPI, BusinessObjective } from "../types/index";

/**
 * A resolved lifecycle chain for one selected entity: the objective and goal
 * its KPIs roll up to, plus a deterministic 1-based business-priority rank.
 * All fields present means the full Mission -> Objectives -> Goals -> KPIs
 * chain is anchored for this entity (chainComplete can flip to true).
 */
export interface EntityObjectiveChain {
  objectiveId: string;
  objectiveLabel: string;
  goalId: string;
  goalLabel: string;
  /** 1 = highest business priority among the domain's objectives. */
  priorityRank: number;
  /** Canonical KPI identifiers under the resolved goal that anchored the chain. */
  matchedKpiIds: string[];
}

/** Input describing the selected entity for chain resolution. */
export interface SelectedEntityChainInput {
  /** Canonical entity type, e.g. "Account", "Deal", "Invoice", "Ticket". */
  entityType?: string;
  /** Optional explicit goal id the entity's KPI records already point at. */
  goalId?: string;
  /** Optional explicit KPI ids the entity carries (from first-class KPI records). */
  kpiIds?: string[];
}

const PRIORITY_ORDER: Record<BusinessObjective["priority"], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/**
 * Deterministic 1-based business-priority ranking of the domain's objectives.
 * Ordered by objective priority (critical first), tie-broken by objective id so
 * the rank is stable across identical priorities. Rank 1 = highest priority.
 */
function rankObjectivesByBusinessPriority(objectives: BusinessObjective[]): Map<string, number> {
  const sorted = [...objectives].sort((a, b) => {
    const byPriority = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
    if (byPriority !== 0) return byPriority;
    return a.id.localeCompare(b.id);
  });
  const ranks = new Map<string, number>();
  sorted.forEach((objective, index) => ranks.set(objective.id, index + 1));
  return ranks;
}

/**
 * Resolve the objective/goal chain a selected entity's KPIs roll up to.
 *
 * Resolution order (most specific first):
 *   1. explicit goalId on the entity -> the goal's objective;
 *   2. explicit kpiIds on the entity -> the KPI's goal -> objective;
 *   3. the entity's canonical type matched to KPIs tagged with that entity_type
 *      -> the highest-business-priority goal/objective among those matches.
 *
 * Returns null when nothing resolves (honest partial — never fabricated).
 */
export function resolveEntityObjectiveChain(
  entity: SelectedEntityChainInput,
  context: BusinessContext | null | undefined
): EntityObjectiveChain | null {
  if (!context) return null;
  const { objectives, goals, kpis } = context;
  if (!objectives.length || !goals.length) return null;

  const goalById = new Map<string, BusinessGoal>(goals.map((g) => [g.id, g]));
  const objectiveById = new Map<string, BusinessObjective>(objectives.map((o) => [o.id, o]));
  const ranks = rankObjectivesByBusinessPriority(objectives);

  const build = (goal: BusinessGoal, matchedKpiIds: string[]): EntityObjectiveChain | null => {
    const objective = objectiveById.get(goal.objective_id);
    if (!objective) return null;
    const priorityRank = ranks.get(objective.id);
    if (priorityRank === undefined) return null;
    return {
      objectiveId: objective.id,
      objectiveLabel: objective.name,
      goalId: goal.id,
      goalLabel: goal.name,
      priorityRank,
      matchedKpiIds,
    };
  };

  // 1. explicit goal id on the entity.
  if (entity.goalId) {
    const goal = goalById.get(entity.goalId);
    if (goal) {
      const kpiIds = kpis.filter((k) => k.goal_id === goal.id).map((k) => k.id);
      const chain = build(goal, kpiIds);
      if (chain) return chain;
    }
  }

  // 2. explicit KPI ids on the entity.
  if (entity.kpiIds && entity.kpiIds.length) {
    const kpiIdSet = new Set(entity.kpiIds);
    const matched = kpis.filter((k) => kpiIdSet.has(k.id));
    const chain = bestChainForKpis(matched, goalById, build);
    if (chain) return chain;
  }

  // 3. entity type -> KPIs tagged with that canonical entity_type.
  if (entity.entityType) {
    const wanted = entity.entityType.toLowerCase();
    const matched = kpis.filter((k) => (k.entity_type || "").toLowerCase() === wanted);
    const chain = bestChainForKpis(matched, goalById, build);
    if (chain) return chain;
  }

  return null;
}

/**
 * Among the goals reachable from the matched KPIs, choose the one whose
 * objective has the highest business priority. Deterministic: ties broken by
 * goal id. Returns null when no matched KPI maps to a known goal.
 */
function bestChainForKpis(
  matched: BusinessKPI[],
  goalById: Map<string, BusinessGoal>,
  build: (goal: BusinessGoal, matchedKpiIds: string[]) => EntityObjectiveChain | null
): EntityObjectiveChain | null {
  const kpisByGoal = new Map<string, string[]>();
  for (const kpi of matched) {
    const goal = goalById.get(kpi.goal_id);
    if (!goal) continue;
    const bucket = kpisByGoal.get(goal.id);
    if (bucket) bucket.push(kpi.id);
    else kpisByGoal.set(goal.id, [kpi.id]);
  }
  if (!kpisByGoal.size) return null;

  let best: EntityObjectiveChain | null = null;
  for (const [goalId, kpiIds] of kpisByGoal) {
    const goal = goalById.get(goalId);
    if (!goal) continue;
    const chain = build(goal, kpiIds);
    if (!chain) continue;
    if (!best || chain.priorityRank < best.priorityRank) {
      best = chain;
    }
  }
  return best;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Objective Chain Resolver (G-12)
//
// Projection-engine-side resolution of an entity's place in the canon §13
// lifecycle chain: Mission → Objectives → Goals → KPIs → Work.
//
// The resolver is deliberately a pure function over Spine-shaped input so it is
// unit-testable and reusable from any bundle assembler (context-fetch threads
// the selected entity's canonical attributes and its resolved related entities
// through it). It NEVER fabricates an objective or goal: every field it emits is
// traced back to Spine data. When the chain above KPIs is not resolvable the
// resolver returns `chainComplete: false` and leaves objective/goal undefined —
// the honest-partial discipline the G-12 first slice established.
//
// Chain edges (canon §13 / `spine_relationships`):
//   - a KPI is `measured_by` its owning entity (or an entity `informs` a KPI)
//   - a KPI is `part_of` a Goal
//   - a Goal is `part_of` an Objective
//   - an Objective is `part_of` the Mission
// ═══════════════════════════════════════════════════════════════════════════════

/** Canonical relationship edge types that carry the objective chain. */
export const OBJECTIVE_CHAIN_EDGES = ["measured_by", "part_of", "informs"] as const;
export type ObjectiveChainEdge = (typeof OBJECTIVE_CHAIN_EDGES)[number];

/** Minimal Spine-shaped view of a related canonical entity. */
export interface ChainRelatedEntity {
  /** Canonical id of the related entity. */
  canonicalId: string;
  /** Canonical type, e.g. "Objective", "Goal", "KPI", "Mission". */
  canonicalType: string;
  /** Display label when the reader disclosed one; may be absent. */
  label?: string;
  /** Typed relationship from the anchor to this entity. */
  relationshipType: string;
  /** Optional business-priority signals carried on the related entity. */
  priority?: ObjectivePriority;
}

export type ObjectivePriority = "critical" | "high" | "medium" | "low";

/** Input the resolver walks. All fields are optional (honest partial). */
export interface ObjectiveChainInput {
  /** Canonical type of the anchor/selected entity. */
  anchorType?: string;
  /** Related canonical entities disclosed alongside the anchor. */
  relatedEntities?: ChainRelatedEntity[];
  /**
   * Objective/goal chain the projection engine already assembled onto the
   * anchor's canonical attributes (e.g. `objective_id`, `objective_label`,
   * `goal_id`, `goal_label`, `objective_priority`). This is the primary source
   * when the projection engine has flattened the chain onto the entity.
   */
  attributes?: Record<string, unknown>;
}

export interface ResolvedObjectiveChain {
  objectiveId?: string;
  objectiveLabel?: string;
  goalId?: string;
  goalLabel?: string;
  objectivePriority?: ObjectivePriority;
  /**
   * True only when the full Mission → Objectives → Goals → KPIs chain is present
   * for the entity (a governing objective AND goal AND at least one KPI are all
   * resolvable). False otherwise — KPI-only partial.
   */
  chainComplete: boolean;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function priority(value: unknown): ObjectivePriority | undefined {
  const v = typeof value === "string" ? value.toLowerCase() : undefined;
  return v === "critical" || v === "high" || v === "medium" || v === "low" ? v : undefined;
}

/** Case-insensitive canonical-type match. */
function isType(entity: ChainRelatedEntity, type: string): boolean {
  return entity.canonicalType.toLowerCase() === type.toLowerCase();
}

/**
 * Resolve the objective/goal chain for one entity from Spine data.
 *
 * Resolution precedence:
 *   1. Flattened attributes the projection engine already assembled onto the
 *      entity (objective_id/objective_label/goal_id/goal_label). These win
 *      because the engine has already walked the graph.
 *   2. Related canonical entities (Objective/Goal) reachable over the objective
 *      chain edges (part_of/measured_by/informs).
 *
 * A field is emitted only when it is actually present. `chainComplete` is true
 * only when a governing objective AND goal are both resolved AND at least one
 * KPI dimension is present (`hasKpi`).
 */
export function resolveObjectiveChain(
  input: ObjectiveChainInput,
  hasKpi: boolean
): ResolvedObjectiveChain {
  const attributes = input.attributes ?? {};
  const related = input.relatedEntities ?? [];

  // 1. Flattened attributes (primary source).
  let objectiveId = str(attributes.objective_id);
  let objectiveLabel = str(attributes.objective_label) ?? str(attributes.objective_name);
  let goalId = str(attributes.goal_id);
  let goalLabel = str(attributes.goal_label) ?? str(attributes.goal_name);
  let objectivePriority = priority(attributes.objective_priority) ?? priority(attributes.priority);

  // 2. Related canonical entities over the chain edges.
  const chainEdges = new Set<string>(OBJECTIVE_CHAIN_EDGES);
  for (const entity of related) {
    if (!chainEdges.has(entity.relationshipType)) continue;
    if (isType(entity, "Objective")) {
      objectiveId ??= str(entity.canonicalId);
      objectiveLabel ??= str(entity.label);
      objectivePriority ??= entity.priority;
    } else if (isType(entity, "Goal")) {
      goalId ??= str(entity.canonicalId);
      goalLabel ??= str(entity.label);
    }
  }

  // chainComplete only when the full chain above KPIs is present.
  const chainComplete = Boolean(objectiveId && goalId && hasKpi);

  return {
    ...(objectiveId ? { objectiveId } : {}),
    ...(objectiveLabel ? { objectiveLabel } : {}),
    ...(goalId ? { goalId } : {}),
    ...(goalLabel ? { goalLabel } : {}),
    ...(objectivePriority ? { objectivePriority } : {}),
    chainComplete,
  };
}

/** Health of a KPI relative to its target, used for priority ranking. */
export interface KpiHealthInput {
  currentValue?: number;
  targetValue?: number;
  healthScore?: number;
  /** true if lower values are better (e.g. DSO, MTTR); default higher-is-better. */
  lowerIsBetter?: boolean;
}

export type RankingSignalOrigin =
  | "pipeline"
  | "typescript_intelligence"
  | "ai"
  | "uncertain";
export type RankingSignalSeverity = "critical" | "high" | "medium" | "low" | "info";

const TRUSTED_RANKING_ORIGINS = new Set<RankingSignalOrigin>([
  "pipeline",
  "typescript_intelligence",
]);

/**
 * SEC-01: classify signal provenance. Only exact trusted generators become
 * deterministic authority. Missing, empty, malformed, or invented generators
 * are `uncertain` — never promoted to pipeline.
 */
export function classifyRankingOrigin(generatedBy: unknown): RankingSignalOrigin {
  if (generatedBy === "pipeline") return "pipeline";
  if (generatedBy === "typescript_intelligence") return "typescript_intelligence";
  if (generatedBy === "ai") return "ai";
  return "uncertain";
}

export function isTrustedRankingOrigin(origin: RankingSignalOrigin): boolean {
  return TRUSTED_RANKING_ORIGINS.has(origin);
}

export interface RankingSignalInput {
  signalId: string;
  type: string;
  severity: RankingSignalSeverity;
  origin: RankingSignalOrigin;
  evidenceRefs?: string[];
  stale?: boolean;
}

/** Signals that feed the business-priority ranking of an entity's work. */
export interface PriorityRankingInput {
  objectivePriority?: ObjectivePriority;
  kpis?: KpiHealthInput[];
  /** Nearest due date on authorized Work (ISO 8601). Ignored unless authorizedWork. */
  workDueDate?: string;
  /** Evaluation instant (defaults to now) for due-date proximity. */
  now?: Date;
  /** Authorized Work id. Only consumed when authorizedWork is true. */
  workId?: string;
  /** Work.priority label — ranking input, never presented as the rank. */
  workPriorityLabel?: string;
  /**
   * True only after tenant/workspace isolation resolved Work.
   * Unauthorized Work fields are ignored (fail-closed).
   */
  authorizedWork?: boolean;
  /** Requested workId when isolation failed or Work was missing. */
  requestedWorkId?: string;
  /** Entity-level due date; Work dueAt wins on conflict. */
  entityDueDate?: string;
  signals?: RankingSignalInput[];
  relatedEntityCount?: number;
  relationshipDepthApplied?: number;
  relationshipDepthRequested?: number;
  evidenceRefs?: string[];
  freshnessStatus?: "live" | "recent" | "stale" | "historical" | "mixed" | "unknown";
  configSha?: string | null;
}

export const RANKING_BUDGET = {
  maxSignals: 20,
  maxRelatedEntities: 25,
  maxEvidenceRefs: 50,
  maxRelationshipDepth: 4,
  maxInterpretedPoints: 8,
} as const;

const OBJECTIVE_PRIORITY_WEIGHT: Record<ObjectivePriority, number> = {
  critical: 40,
  high: 25,
  medium: 12,
  low: 4,
};

const WORK_PRIORITY_LABEL_WEIGHT: Record<string, number> = {
  critical: 12,
  urgent: 12,
  high: 8,
  medium: 4,
  low: 1,
};

const SIGNAL_SEVERITY_WEIGHT: Record<RankingSignalSeverity, number> = {
  critical: 20,
  high: 12,
  medium: 6,
  low: 2,
  info: 0,
};

const SIGNAL_SEVERITY_ORDER: Record<RankingSignalSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

function bucketRank(score: number): number {
  if (score >= 60) return 1;
  if (score >= 40) return 2;
  if (score >= 20) return 3;
  if (score >= 5) return 4;
  return 5;
}

function dueDatePoints(days: number): number {
  if (days <= 0) return 25;
  if (days <= 3) return 18;
  if (days <= 7) return 12;
  if (days <= 30) return 6;
  return 2;
}

function relationshipPoints(count: number): number {
  if (count <= 0) return 0;
  if (count <= 2) return 3;
  if (count <= 5) return 6;
  return 8;
}

function evidencePoints(count: number): number {
  if (count <= 0) return 0;
  if (count <= 2) return 2;
  return 4;
}

function freshnessPoints(
  status: PriorityRankingInput["freshnessStatus"]
): { points: number; detail: string } | null {
  if (status === "stale") return { points: 8, detail: "stale sources require attention" };
  if (status === "historical") return { points: 4, detail: "historical sources" };
  if (status === "mixed") return { points: 3, detail: "mixed freshness" };
  if (status === "recent") return { points: 1, detail: "recent sources" };
  if (status === "live") return { points: 0, detail: "live sources" };
  return null;
}

function isAssessableKpi(kpi: KpiHealthInput): boolean {
  return (
    typeof kpi.healthScore === "number" ||
    (typeof kpi.currentValue === "number" && typeof kpi.targetValue === "number")
  );
}

function sortContributions(contributions: ContextRankContribution[]): ContextRankContribution[] {
  return [...contributions].sort((a, b) => {
    const byKey = a.key.localeCompare(b.key);
    if (byKey !== 0) return byKey;
    return a.detail.localeCompare(b.detail);
  });
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/**
 * Full Context Ranker (08.6). Work-root-first, deterministic, explainable.
 *
 * Primary inputs (can produce a rank): authorized Work due/label, objective,
 * assessable KPI, trusted (pipeline / typescript_intelligence) signals.
 * Secondary (only once a primary exists): relationships, evidence, freshness,
 * interpreted AI signals (capped; never sole authority).
 *
 * Returns rank undefined when no primary input exists — never a guessed rank.
 * Identical authorized inputs + pinned configSha + evaluation instant → identical output.
 */
export function rankContext(input: PriorityRankingInput): ContextRanking {
  const now = input.now ?? new Date();
  const evaluatedAt = now.toISOString();
  const missing: string[] = [];
  const conflicts: ContextRanking["conflicts"] = [];
  const contributions: ContextRankContribution[] = [];

  const relatedRaw = Math.max(0, input.relatedEntityCount ?? 0);
  const relatedConsidered = Math.min(relatedRaw, RANKING_BUDGET.maxRelatedEntities);
  const evidenceRaw = uniqueSorted(input.evidenceRefs ?? []);
  const evidenceConsidered = evidenceRaw.slice(0, RANKING_BUDGET.maxEvidenceRefs);
  const signalsSorted = [...(input.signals ?? [])].sort((a, b) =>
    a.signalId.localeCompare(b.signalId)
  );
  const signalsConsidered = signalsSorted.slice(0, RANKING_BUDGET.maxSignals);
  const depthApplied = Math.max(0, input.relationshipDepthApplied ?? 0);
  const depthRequested = Math.max(0, input.relationshipDepthRequested ?? depthApplied);
  const depthCapped =
    depthRequested > depthApplied || depthApplied > RANKING_BUDGET.maxRelationshipDepth;

  const bounded: ContextRanking["bounded"] = {
    relatedEntitiesConsidered: relatedConsidered,
    relatedEntitiesCapped: relatedRaw > RANKING_BUDGET.maxRelatedEntities,
    signalsConsidered: signalsConsidered.length,
    signalsCapped: signalsSorted.length > RANKING_BUDGET.maxSignals,
    evidenceConsidered: evidenceConsidered.length,
    evidenceCapped: evidenceRaw.length > RANKING_BUDGET.maxEvidenceRefs,
    relationshipDepthApplied: Math.min(depthApplied, RANKING_BUDGET.maxRelationshipDepth),
    relationshipDepthCapped: depthCapped,
  };

  const isolated = Boolean(input.requestedWorkId && !input.authorizedWork);
  if (isolated) {
    missing.push("work_root");
  }

  const consumeWork = Boolean(input.authorizedWork) && !isolated;
  const workDue =
    !isolated && input.workDueDate && Number.isFinite(Date.parse(input.workDueDate))
      ? input.workDueDate
      : undefined;
  const entityDue =
    input.entityDueDate && Number.isFinite(Date.parse(input.entityDueDate))
      ? input.entityDueDate
      : undefined;

  if (consumeWork && workDue && entityDue && workDue !== entityDue) {
    conflicts.push({
      code: "due_date_conflict",
      summary: "Work dueAt takes precedence over entity due_date",
    });
  }

  // Work-root-first: authorized Work dueAt wins. Entity due is used when Work
  // has no due, or when Work was not the ranking root.
  const scoredDue = consumeWork ? (workDue ?? entityDue) : entityDue;

  const workLabel = consumeWork ? input.workPriorityLabel?.trim().toLowerCase() : undefined;
  const workLabelPoints = workLabel ? (WORK_PRIORITY_LABEL_WEIGHT[workLabel] ?? 0) : 0;
  if (consumeWork && workLabel && workLabelPoints === 0) {
    missing.push("work_priority_unmapped");
  }

  const kpis = input.kpis ?? [];
  const hasKpi = kpis.some(isAssessableKpi);
  if (kpis.length > 0 && !hasKpi) missing.push("kpi_unassessable");
  if (!input.objectivePriority) missing.push("objective");
  if (!scoredDue) missing.push("due_date");
  if (!workLabel && consumeWork) missing.push("work_priority_label");
  if (signalsSorted.length === 0) missing.push("signals");
  if ((input.evidenceRefs ?? []).length === 0) missing.push("evidence");
  if (!input.freshnessStatus || input.freshnessStatus === "unknown") missing.push("freshness");

  const trustedSignals = signalsConsidered.filter((signal) =>
    isTrustedRankingOrigin(signal.origin)
  );
  const interpretedSignals = signalsConsidered.filter((signal) => signal.origin === "ai");
  const uncertainSignals = signalsConsidered.filter((signal) => signal.origin === "uncertain");

  if (uncertainSignals.length > 0) {
    missing.push("signal_origin_uncertain");
    for (const signal of uncertainSignals) {
      conflicts.push({
        code: "uncertain_signal_origin",
        summary: `Signal ${signal.signalId} has untrusted origin and was not scored`,
      });
    }
  }

  const hasDeterministicSignal = trustedSignals.some(
    (signal) => !signal.stale && signal.severity !== "info"
  );
  const hasPrimary = Boolean(
    input.objectivePriority ||
      hasKpi ||
      scoredDue ||
      (consumeWork && workLabelPoints > 0) ||
      hasDeterministicSignal
  );

  if (!hasPrimary) {
    if (interpretedSignals.length > 0) missing.push("interpreted_signals_only");
    return {
      score: 0,
      ...(consumeWork && input.workId ? { workId: input.workId } : {}),
      ...(input.requestedWorkId && !consumeWork ? {} : {}),
      configSha: input.configSha ?? null,
      contributions: [],
      missing: uniqueSorted(missing),
      conflicts,
      bounded,
      evaluatedAt,
    };
  }

  let score = 0;

  if (input.objectivePriority) {
    const points = OBJECTIVE_PRIORITY_WEIGHT[input.objectivePriority];
    score += points;
    contributions.push({
      key: "objective_priority",
      points,
      detail: input.objectivePriority,
      source: "goal",
      authority: "spine",
      evidenceRefs: [],
    });
  }

  let worstBreach = 0;
  for (const kpi of kpis) {
    const breach = kpiBreachSeverity(kpi);
    if (breach > worstBreach) worstBreach = breach;
  }
  if (hasKpi) {
    score += worstBreach;
    contributions.push({
      key: "kpi_breach",
      points: worstBreach,
      detail: "worst governing KPI shortfall",
      source: "kpi",
      authority: "spine",
      evidenceRefs: [],
    });
  }

  if (consumeWork && workLabel) {
    contributions.push({
      key: "work_priority_label",
      points: workLabelPoints,
      detail: workLabel,
      source: "work",
      authority: "work",
      evidenceRefs: input.workId ? [`work:${input.workId}`] : [],
    });
    score += workLabelPoints;
  }

  if (scoredDue) {
    const dueMs = Date.parse(scoredDue);
    const days = (dueMs - now.getTime()) / 86_400_000;
    const points = dueDatePoints(days);
    score += points;
    contributions.push({
      key: "due_date_urgency",
      points,
      detail: days <= 0 ? "overdue" : `days_until_due:${Math.ceil(days)}`,
      source: "work",
      authority: consumeWork && workDue ? "work" : "spine",
      evidenceRefs: consumeWork && input.workId ? [`work:${input.workId}`] : [],
    });
  }

  const signalsByType = new Map<string, RankingSignalInput[]>();
  for (const signal of trustedSignals) {
    const group = signalsByType.get(signal.type) ?? [];
    group.push(signal);
    signalsByType.set(signal.type, group);
  }
  let worstDeterministic = 0;
  const signalEvidence: string[] = [];
  for (const [type, group] of [...signalsByType.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const live = group.filter((signal) => !signal.stale);
    const stale = group.filter((signal) => signal.stale);
    for (const signal of stale) {
      conflicts.push({
        code: "stale_signal",
        summary: `Signal ${signal.signalId} is stale and was not scored`,
      });
    }
    if (live.length === 0) continue;
    const uniqueSeverities = new Set(live.map((signal) => signal.severity));
    if (uniqueSeverities.size > 1) {
      conflicts.push({
        code: "conflicting_signals",
        summary: `Signal type ${type} has conflicting severities; worst severity was scored`,
      });
    }
    const worst = live.reduce((current, signal) =>
      SIGNAL_SEVERITY_ORDER[signal.severity] > SIGNAL_SEVERITY_ORDER[current.severity]
        ? signal
        : current
    );
    const points = SIGNAL_SEVERITY_WEIGHT[worst.severity];
    if (points > worstDeterministic) worstDeterministic = points;
    signalEvidence.push(
      ...live.flatMap((signal) => [
        `signal:${signal.signalId}`,
        ...(signal.evidenceRefs ?? []),
      ])
    );
  }
  if (hasDeterministicSignal) {
    score += worstDeterministic;
    contributions.push({
      key: "signal_severity",
      points: worstDeterministic,
      detail: "worst deterministic signal",
      source: "signal",
      authority: "spine",
      evidenceRefs: uniqueSorted(signalEvidence).slice(0, RANKING_BUDGET.maxEvidenceRefs),
    });
  }

  const relPoints = relationshipPoints(relatedConsidered);
  if (relPoints > 0) {
    score += relPoints;
    contributions.push({
      key: "relationship_proximity",
      points: relPoints,
      detail: `related:${relatedConsidered}`,
      source: "relationship",
      authority: "spine",
      evidenceRefs: [],
    });
  }

  const evPoints = evidencePoints(evidenceConsidered.length);
  if (evPoints > 0) {
    score += evPoints;
    contributions.push({
      key: "evidence_support",
      points: evPoints,
      detail: `evidence:${evidenceConsidered.length}`,
      source: "evidence",
      authority: "spine",
      evidenceRefs: evidenceConsidered,
    });
  }

  const fresh = freshnessPoints(input.freshnessStatus);
  if (fresh && fresh.points > 0) {
    score += fresh.points;
    contributions.push({
      key: "freshness_attention",
      points: fresh.points,
      detail: fresh.detail,
      source: "freshness",
      authority: "spine",
      evidenceRefs: [],
    });
  } else if (fresh && fresh.points === 0 && input.freshnessStatus === "live") {
    contributions.push({
      key: "freshness_attention",
      points: 0,
      detail: fresh.detail,
      source: "freshness",
      authority: "spine",
      evidenceRefs: [],
    });
  }

  let interpretedRaw = 0;
  const interpretedEvidence: string[] = [];
  for (const signal of interpretedSignals) {
    if (signal.stale) {
      conflicts.push({
        code: "stale_signal",
        summary: `Interpreted signal ${signal.signalId} is stale and was not scored`,
      });
      continue;
    }
    interpretedRaw += SIGNAL_SEVERITY_WEIGHT[signal.severity];
    interpretedEvidence.push(`signal:${signal.signalId}`, ...(signal.evidenceRefs ?? []));
    if (consumeWork && workLabelPoints > 0) {
      const workBand = workLabel ?? "";
      const workIsLow = workBand === "low" || workBand === "medium";
      if (workIsLow && (signal.severity === "critical" || signal.severity === "high")) {
        conflicts.push({
          code: "interpreted_signal_conflicts_with_work",
          summary: `Interpreted signal ${signal.signalId} (${signal.severity}) conflicts with Work.priority ${workBand}; Work authority is preserved`,
        });
      }
    }
  }
  const interpretedPoints = Math.min(interpretedRaw, RANKING_BUDGET.maxInterpretedPoints);
  if (interpretedSignals.length > 0) {
    score += interpretedPoints;
    contributions.push({
      key: "interpreted_signals",
      points: interpretedPoints,
      detail:
        interpretedRaw > RANKING_BUDGET.maxInterpretedPoints
          ? `capped:${interpretedRaw}->${interpretedPoints}`
          : `ai:${interpretedPoints}`,
      source: "signal",
      authority: "interpreted",
      evidenceRefs: uniqueSorted(interpretedEvidence).slice(0, RANKING_BUDGET.maxEvidenceRefs),
    });
  }

  const rank = bucketRank(score);
  return {
    rank,
    score,
    ...(consumeWork && input.workId ? { workId: input.workId } : {}),
    configSha: input.configSha ?? null,
    contributions: sortContributions(contributions),
    missing: uniqueSorted(missing),
    conflicts: [...conflicts].sort((a, b) => {
      const byCode = a.code.localeCompare(b.code);
      return byCode !== 0 ? byCode : a.summary.localeCompare(b.summary);
    }),
    bounded,
    evaluatedAt,
  };
}

/**
 * Compute a business-priority rank (1 = highest) for an entity's work.
 *
 * Delegates to rankContext (08.6). Returns `undefined` when NO primary ranking
 * input exists — never a guessed rank. Work.priority is never this number.
 */
export function computePriorityRank(input: PriorityRankingInput): number | undefined {
  return rankContext(input).rank;
}

/** 0..30 severity of a KPI missing its target (health-score aware). */
function kpiBreachSeverity(kpi: KpiHealthInput): number {
  if (typeof kpi.healthScore === "number") {
    // health_score is a 0..100 dimension; lower health = higher severity.
    const clamped = Math.max(0, Math.min(100, kpi.healthScore));
    return Math.round(((100 - clamped) / 100) * 30);
  }
  if (typeof kpi.currentValue === "number" && typeof kpi.targetValue === "number") {
    if (kpi.targetValue === 0) return 0;
    const ratio = kpi.currentValue / kpi.targetValue;
    // Distance from target in the "worse" direction.
    const shortfall = kpi.lowerIsBetter ? ratio - 1 : 1 - ratio;
    if (shortfall <= 0) return 0; // meeting or beating target
    return Math.round(Math.min(1, shortfall) * 30);
  }
  return 0;
}
