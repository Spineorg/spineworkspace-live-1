// Context Assembly Runtime — assembles ActiveContextBundle from Spine Fabric.
// This is where Workbench + Agents contribute to context:
//   1. Workbench selects entity → source_view_id + entity_spine_id → context:fetch
//   2. Gateway validates One Auth session → TrustedContextIdentity
//   3. This module resolves: entityContext + relationships + knowledge + memory (5 scopes)
//     + evidence + capabilities + freshness + policy + uncertainty
//   4. Twin/Agent OODA observes assembled bundle → reasons → proposes next action
//   5. Governed capability executes → receipt → re-ingestion → refreshed projection
//   6. MCP Pool + ADK orchestrator enable tool-to-tool + agent-to-agent continuity
// Spine = connecting layer between all tools; LLMs access operational DB via this bundle.

import {
  assembleEntity360,
  assessEntity360Formation,
  buildContextAssemblyReceipt,
  createEntityContext,
  type ActiveContextBundle,
  type AssemblyIntent,
  type BusinessContextAlignment,
  type CanonicalSpineContext,
  type ContextConfigPin,
  type ContextScope,
  type EffectiveCapability,
  type EvidenceContext,
  type FreshnessSource,
  type FreshnessSummary,
  type JsonValue,
  type ContextRanking,
  type KnowledgeContext,
  type MemoryScopes,
  type PolicySnapshot,
  type WorkRootContext,
} from "@spineworkspace/context-contracts";
import type {
  Entity360FormationInput,
  Entity360Projection,
  EntityContextUncertainty,
} from "@spineworkspace/types";

import {
  computePriorityRank,
  rankContext,
  resolveObjectiveChain,
  type ChainRelatedEntity,
  type KpiHealthInput,
  type PriorityRankingInput,
  type RankingSignalInput,
} from "@spineworkspace/projection-engine";

import { gateEntity360 } from "./entity360-gate.js";
import {
  ContextRequestError,
  parseAuthorizedContextFetchRequest,
  validateTrustedContextIdentity,
  type AuthorizedContextFetchRequest,
  type TrustedContextIdentity,
} from "./request-validator.js";

export interface ContextPlan {
  tenantId: string;
  principalId: string;
  sessionId: string;
  workspaceId?: string;
  roles: string[];
  permissions: string[];
  projectionId: string;
  viewId?: string;
  selectedEntityId: string;
  selectedEntityType?: string;
  scopes: ContextScope[];
  relationshipDepth: number;
  assemblyIntent: AssemblyIntent;
}

export interface ContextReadSnapshot {
  selectionFields: Record<string, JsonValue>;
  entityInput: Entity360FormationInput;
  knowledge: KnowledgeContext;
  memory: MemoryScopes;
  evidence: EvidenceContext;
  capabilities: EffectiveCapability[];
  freshnessSources: FreshnessSource[];
  uncertainties: EntityContextUncertainty[];
  /**
   * G-12 (FEAT-005): the objective/goal chain resolved for the selected entity
   * by the projection-engine BusinessContextEnricher lattice (resolveEntityObjectiveChain).
   * Optional and additive: when the read port resolves it, the assembled bundle
   * reports chainComplete:true with objective/goal labels + priorityRank; when
   * absent, the KPI-only honest partial (chainComplete:false) is preserved.
   */
  objectiveChain?: ResolvedObjectiveChain | null;
  /** Neon canonical row for this tenant, when the Spine service answered. */
  canonicalSpine?: CanonicalSpineContext | null;
  /** Tenant-scoped Work row when assemblyIntent.workId is set. */
  workRoot?: WorkRootContext | null;
  /** Tenant-scoped neighborhood signals feeding 08.6 ranking. */
  signals?: RankingSignalInput[];
  /** Goals canvas slice from Spine Neon (v2 §8.4). */
  goalsContext?: import("@spineworkspace/context-contracts").GoalsCanvasSlice | null;
}

export interface LastFormedEntity360Snapshot {
  projection: Entity360Projection;
  formedAt: string;
  expiresAt: string;
  freshness: Omit<FreshnessSummary, "degradedEntity360">;
}

export interface ContextFetchPorts {
  authorize(
    identity: TrustedContextIdentity,
    request: AuthorizedContextFetchRequest
  ): Promise<PolicySnapshot>;
  read(plan: ContextPlan): Promise<ContextReadSnapshot>;
  readLastFormedEntity360(plan: ContextPlan): Promise<LastFormedEntity360Snapshot | null>;
  persist(bundle: ActiveContextBundle): Promise<void>;
  now(): Date;
  newContextId(): string;
  expiresAt(now: Date): string;
  /** Observational pin only. Null SHA when the runtime has no compiled pin. */
  readConfigPin(): ContextConfigPin;
}

export class ContextFetchError extends ContextRequestError {}

function asContextError(error: unknown): ContextFetchError {
  if (error instanceof ContextFetchError) return error;
  if (error instanceof ContextRequestError) {
    return new ContextFetchError(error.code, error.status, error.message);
  }
  const message = error instanceof Error ? error.message : String(error);
  return new ContextFetchError("CONTEXT_FETCH_FAILED", 500, message);
}

function redactPath(value: unknown, path: string[], replacement: unknown = undefined): boolean {
  if (Array.isArray(value)) {
    return value.reduce((changed, item) => redactPath(item, path, replacement) || changed, false);
  }
  if (!value || typeof value !== "object" || !path.length) return false;
  const record = value as Record<string, unknown>;
  const [segment, ...remaining] = path;
  if (!(segment in record)) return false;
  if (!remaining.length) {
    if (replacement === undefined) delete record[segment];
    else record[segment] = replacement;
    return true;
  }
  return redactPath(record[segment], remaining, replacement);
}

function rankingTextLeaks(value: string, redactedFields: string[]): boolean {
  const haystack = value.toLowerCase();
  return redactedFields.some((field) => {
    const full = field.toLowerCase();
    if (full && haystack.includes(full)) return true;
    const leaf = field.split(".").filter(Boolean).at(-1)?.toLowerCase();
    return Boolean(leaf && leaf.length >= 4 && haystack.includes(leaf));
  });
}

function redactRankingExplanation(
  ranking: ContextRanking,
  redactedFields: string[]
): ContextRanking {
  if (!redactedFields.length) return ranking;
  return {
    ...ranking,
    contributions: ranking.contributions.map((contribution) => ({
      ...contribution,
      detail: rankingTextLeaks(contribution.detail, redactedFields)
        ? "[REDACTED]"
        : contribution.detail,
      evidenceRefs: contribution.evidenceRefs.filter(
        (ref) => !rankingTextLeaks(ref, redactedFields)
      ),
    })),
    conflicts: ranking.conflicts.map((conflict) => ({
      ...conflict,
      summary: rankingTextLeaks(conflict.summary, redactedFields)
        ? "[REDACTED]"
        : conflict.summary,
    })),
  };
}

function applyBundleRedaction(
  bundle: ActiveContextBundle,
  redactedFields: string[]
): ActiveContextBundle {
  const result = structuredClone(bundle);
  const typedSections = new Set(["entityContext", "entity360", "knowledge", "memory"]);

  for (const fieldPath of redactedFields) {
    const path = fieldPath.split(".").filter(Boolean);
    if (!path.length) continue;

    if (path[0] === "evidence" && path[1] === "items") {
      const itemPath = path.slice(2);
      for (const item of result.evidence.items) {
        if (redactPath(item, itemPath)) item.redacted = true;
      }
      continue;
    }
    if (path[0] === "evidence" && path[1] === "aiOutputs") {
      redactPath(result.evidence.aiOutputs, path.slice(2), "[REDACTED]");
      continue;
    }
    if (path[0] === "selection" && path[1] === "fields") {
      redactPath(result.selection.fields, path.slice(2));
      continue;
    }
    if (typedSections.has(path[0])) {
      redactPath(result as unknown as Record<string, unknown>, path, "[REDACTED]");
      continue;
    }

    // Existing view contracts express selection fields relative to `fields`.
    redactPath(result.selection.fields, path);
  }
  if (result.ranking) {
    result.ranking = redactRankingExplanation(result.ranking, redactedFields);
  }
  return result;
}

function summarizeFreshness(sources: FreshnessSource[]): FreshnessSummary {
  if (!sources.length) return { status: "unknown", sources: [] };
  const statuses = [...new Set(sources.map((source) => source.status))];
  return {
    status: statuses.length === 1 ? statuses[0] : "mixed",
    sources,
  };
}

function evidenceBound(evidence: EvidenceContext): {
  evidence: EvidenceContext;
  uncertainties: EntityContextUncertainty[];
} {
  const available = new Set(evidence.items.map((item) => item.evidenceId));
  const accepted = evidence.aiOutputs.filter(
    (output) =>
      output.evidenceIds.length > 0 &&
      output.evidenceIds.every((evidenceId) => available.has(evidenceId))
  );
  const rejected = evidence.aiOutputs.filter((output) => !accepted.includes(output));

  return {
    evidence: { items: evidence.items, aiOutputs: accepted },
    uncertainties: rejected.map((output) => ({
      code: "ai_output_missing_evidence",
      summary: `AI output ${output.outputId} was omitted because its evidence is outside the bundle`,
      sourceRefs: output.evidenceIds.filter((evidenceId) => !available.has(evidenceId)),
    })),
  };
}

function dedupeUncertainty(values: EntityContextUncertainty[]): EntityContextUncertainty[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = JSON.stringify([value.code, value.summary, value.sourceRefs ?? []]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function withoutEntityEvidence<T extends { evidence: unknown[] }>(entity: T): T {
  return { ...entity, evidence: [] };
}

function stripEntityContextEvidence(
  context: ReturnType<typeof createEntityContext>
): ReturnType<typeof createEntityContext> {
  return {
    ...context,
    anchor: withoutEntityEvidence(context.anchor),
    resolvedRelatedEntities: context.resolvedRelatedEntities.map(withoutEntityEvidence),
    evidence: [],
  };
}

/**
 * G-12 (FEAT-005): the objective/goal chain resolved for the selected entity
 * by the projection-engine BusinessContextEnricher lattice. When present it
 * flips `chainComplete` to true and supplies objective/goal labels + a
 * deterministic business-priority rank. When absent the KPI-only honest
 * partial is preserved (chainComplete:false, no fabricated objective).
 *
 * Kept structural (not a hard import of @spineworkspace/projection-engine) so
 * this contract-shaped module stays backward-compatible and free of a runtime
 * dependency on the engine package. Mirrors EntityObjectiveChain.
 */
export interface ResolvedObjectiveChain {
  objectiveId: string;
  objectiveLabel: string;
  goalId: string;
  goalLabel: string;
  /** 1 = highest business priority among the domain's objectives. */
  priorityRank: number;
  objectivePriority?: "critical" | "high" | "medium" | "low";
}

function kpiHealthFromAttributes(attributes: Record<string, unknown>): KpiHealthInput[] {
  const kpis: KpiHealthInput[] = [];
  if (typeof attributes.health_score === "number") {
    kpis.push({ healthScore: attributes.health_score });
  }
  if (
    typeof attributes.current_value === "number" &&
    typeof attributes.target_value === "number"
  ) {
    kpis.push({
      currentValue: attributes.current_value,
      targetValue: attributes.target_value,
    });
  }
  return kpis;
}

function entityHasKpiMeasure(attributes: Record<string, unknown>): boolean {
  return (
    typeof attributes.health_score === "number" ||
    typeof attributes.current_value === "number" ||
    typeof attributes.probability === "number"
  );
}

/**
 * G-12 / G48 — resolve the objective→goal chain for a context-fetch read snapshot.
 *
 * Walks flattened selection attributes and related Objective/Goal entities via the
 * projection-engine resolver. Returns null when the chain is incomplete or when
 * priority rank cannot be computed from real inputs (honest partial).
 */
export function resolveReadSnapshotObjectiveChain(
  selectionFields: Record<string, JsonValue>,
  relatedEntities: ChainRelatedEntity[],
  now = new Date()
): ResolvedObjectiveChain | null {
  const attributes =
    selectionFields.attributes && typeof selectionFields.attributes === "object"
      ? (selectionFields.attributes as Record<string, unknown>)
      : {};

  const resolved = resolveObjectiveChain(
    {
      anchorType:
        typeof selectionFields.canonicalType === "string"
          ? selectionFields.canonicalType
          : undefined,
      attributes,
      relatedEntities,
    },
    entityHasKpiMeasure(attributes)
  );

  if (!resolved.chainComplete || !resolved.objectiveId || !resolved.goalId) {
    return null;
  }

  const priorityRank = computePriorityRank({
    objectivePriority: resolved.objectivePriority,
    kpis: kpiHealthFromAttributes(attributes),
    // G-12 overlay has no authorized Work root. Entity due_date is entityDueDate;
    // workDueDate is ignored unless authorizedWork is true.
    entityDueDate: typeof attributes.due_date === "string" ? attributes.due_date : undefined,
    now,
  });

  if (priorityRank === undefined) return null;

  return {
    objectiveId: resolved.objectiveId,
    objectiveLabel: resolved.objectiveLabel ?? resolved.objectiveId,
    goalId: resolved.goalId,
    goalLabel: resolved.goalLabel ?? resolved.goalId,
    priorityRank,
    ...(resolved.objectivePriority ? { objectivePriority: resolved.objectivePriority } : {}),
  };
}

/**
 * G-12 — derive the selected entity's business-context alignment.
 *
 * KPI measures are always projected from the canonical entity-level dimensions
 * (projection-engine §11.1a: target_value, current_value, health_score, …).
 *
 * When an objective/goal chain is resolved for the entity (FEAT-005; supplied
 * by the projection-engine resolver), the alignment additionally carries
 * objectiveId/objectiveLabel/goalId/goalLabel + priorityRank and sets
 * chainComplete:true. When no chain resolves, chainComplete stays false and
 * priorityRank is left undefined — an honest partial, never a fabricated
 * objective (FROZEN INVARIANT: degraded != empty).
 */
export function deriveBusinessContext(
  selectionFields: Record<string, unknown>,
  objectiveChain?: ResolvedObjectiveChain | null
): BusinessContextAlignment | null {
  const attributes =
    selectionFields.attributes && typeof selectionFields.attributes === "object"
      ? (selectionFields.attributes as Record<string, unknown>)
      : {};

  const KPI_DIMENSIONS: ReadonlyArray<{
    dimension: string;
    label: string;
    valueKey: string;
    targetKey?: string;
    unitKey?: string;
    dateKey?: string;
  }> = [
    { dimension: "health_score", label: "Health score", valueKey: "health_score" },
    { dimension: "probability", label: "Probability", valueKey: "probability" },
    {
      dimension: "target_value",
      label: "Target value",
      valueKey: "target_value",
      unitKey: "unit",
      dateKey: "target_date",
    },
    {
      dimension: "current_value",
      label: "Current value",
      valueKey: "current_value",
      unitKey: "unit",
    },
  ];

  const kpis = KPI_DIMENSIONS.map((d) => {
    const currentValue = attributes[d.valueKey];
    if (typeof currentValue !== "number") return null;
    return {
      dimension: d.dimension,
      label: d.label,
      currentValue,
      ...(d.targetKey !== undefined && typeof attributes[d.targetKey] === "number"
        ? { targetValue: attributes[d.targetKey] as number }
        : {}),
      ...(d.unitKey !== undefined && typeof attributes[d.unitKey] === "string"
        ? { unit: attributes[d.unitKey] as string }
        : {}),
      ...(d.dateKey !== undefined && typeof attributes[d.dateKey] === "string"
        ? { targetDate: attributes[d.dateKey] as string }
        : {}),
      ...(d.dimension === "health_score" ? { healthScore: currentValue } : {}),
    };
  }).filter((k): k is NonNullable<typeof k> => k !== null);

  // No KPI measures and no resolvable chain -> nothing to align on.
  if (kpis.length === 0 && !objectiveChain) return null;

  if (objectiveChain) {
    return {
      objectiveId: objectiveChain.objectiveId,
      objectiveLabel: objectiveChain.objectiveLabel,
      goalId: objectiveChain.goalId,
      goalLabel: objectiveChain.goalLabel,
      priorityRank: objectiveChain.priorityRank,
      kpis,
      chainComplete: true,
      source: "projection_engine",
    };
  }

  return {
    kpis,
    chainComplete: false,
    source: "projection_engine",
  };
}

function entityDueDateFromSelection(selectionFields: Record<string, JsonValue>): string | undefined {
  const attributes =
    selectionFields.attributes && typeof selectionFields.attributes === "object"
      ? (selectionFields.attributes as Record<string, unknown>)
      : {};
  return typeof attributes.due_date === "string" ? attributes.due_date : undefined;
}

function assembleContextRanking(input: {
  workRoot: WorkRootContext | null;
  requestedWorkId?: string;
  businessContext: BusinessContextAlignment | null;
  objectivePriority?: "critical" | "high" | "medium" | "low";
  signals: RankingSignalInput[];
  relatedEntityCount: number;
  relationshipDepthApplied: number;
  relationshipDepthRequested: number;
  evidenceRefs: string[];
  freshness: { status: NonNullable<PriorityRankingInput["freshnessStatus"]> };
  configSha: string | null;
  entityDueDate?: string;
  now: Date;
}): ContextRanking {
  const kpis: KpiHealthInput[] = (input.businessContext?.kpis ?? []).map((kpi) => ({
    ...(typeof kpi.currentValue === "number" ? { currentValue: kpi.currentValue } : {}),
    ...(typeof kpi.targetValue === "number" ? { targetValue: kpi.targetValue } : {}),
    ...(typeof kpi.healthScore === "number" ? { healthScore: kpi.healthScore } : {}),
  }));
  return rankContext({
    now: input.now,
    objectivePriority: input.objectivePriority,
    kpis,
    authorizedWork: Boolean(input.workRoot),
    workId: input.workRoot?.workId,
    requestedWorkId: input.requestedWorkId,
    workPriorityLabel: input.workRoot?.priority,
    workDueDate: input.workRoot?.dueAt,
    entityDueDate: input.entityDueDate,
    signals: input.signals,
    relatedEntityCount: input.relatedEntityCount,
    relationshipDepthApplied: input.relationshipDepthApplied,
    relationshipDepthRequested: input.relationshipDepthRequested,
    evidenceRefs: input.evidenceRefs,
    freshnessStatus: input.freshness.status as PriorityRankingInput["freshnessStatus"],
    configSha: input.configSha,
  });
}

export function createContextFetchService(ports: ContextFetchPorts) {
  return {
    async fetch(
      identity: TrustedContextIdentity,
      rawRequest: AuthorizedContextFetchRequest
    ): Promise<ActiveContextBundle> {
      try {
        validateTrustedContextIdentity(identity);
        const request = parseAuthorizedContextFetchRequest(rawRequest);
        if (request.tenantId && request.tenantId !== identity.tenantId) {
          throw new ContextFetchError("TENANT_MISMATCH", 403);
        }

        const policy = await ports.authorize(identity, request);
        const deniedScopes = request.requestedScopes.filter(
          (scope) => !policy.allowedScopes.includes(scope)
        );
        if (deniedScopes.length) {
          throw new ContextFetchError(
            "CONTEXT_SCOPE_FORBIDDEN",
            403,
            `Forbidden scopes: ${deniedScopes.join(", ")}`
          );
        }

        const plan: ContextPlan = {
          tenantId: identity.tenantId,
          principalId: identity.principalId,
          sessionId: identity.sessionId,
          ...(identity.workspaceId ? { workspaceId: identity.workspaceId } : {}),
          roles: [...identity.roles],
          permissions: [...identity.permissions],
          projectionId: request.projection.projectionId,
          ...(request.projection.viewId ? { viewId: request.projection.viewId } : {}),
          selectedEntityId: request.selection.entityId,
          ...(request.selection.entityType
            ? { selectedEntityType: request.selection.entityType }
            : {}),
          scopes: request.requestedScopes,
          relationshipDepth: Math.min(request.relationshipDepth, policy.maximumRelationshipDepth),
          assemblyIntent: request.assemblyIntent ?? { purpose: "context_assembly" },
        };
        const snapshot = await ports.read(plan);
        const entityContext = createEntityContext(snapshot.entityInput);
        const formation = assessEntity360Formation(snapshot.entityInput);
        const formedProjection = assembleEntity360(snapshot.entityInput);
        const now = ports.now();
        const lastFormed =
          formation.state === "degraded" && policy.allowDegradedEntity360
            ? await ports.readLastFormedEntity360(plan)
            : null;
        const gated = gateEntity360(formation, formedProjection, lastFormed, policy, now);
        const includeEvidence = plan.scopes.includes("evidence");
        const includeEntity360 = plan.scopes.includes("entity360");
        const outboundEntityContext = includeEvidence
          ? entityContext
          : stripEntityContextEvidence(entityContext);
        const outboundEntity360 = includeEntity360
          ? gated.entity360 && !includeEvidence
            ? {
                ...gated.entity360,
                entityContext: stripEntityContextEvidence(gated.entity360.entityContext),
              }
            : gated.entity360
          : null;
        const boundedEvidence = evidenceBound(
          includeEvidence
            ? {
                items: snapshot.evidence.items,
                aiOutputs: plan.scopes.includes("ai_output") ? snapshot.evidence.aiOutputs : [],
              }
            : { items: [], aiOutputs: [] }
        );
        const freshness = summarizeFreshness(snapshot.freshnessSources);
        if (gated.degradedFreshness) {
          freshness.degradedEntity360 = gated.degradedFreshness;
        }
        const workUncertainties: EntityContextUncertainty[] = [];
        let workRoot = snapshot.workRoot ?? null;
        const alreadyUnresolved = snapshot.uncertainties.some(
          (item) => item.code === "work_root_unresolved"
        );
        if (plan.assemblyIntent.workId && !workRoot && !alreadyUnresolved) {
          workUncertainties.push({
            code: "work_root_unresolved",
            summary: `Work ${plan.assemblyIntent.workId} was requested but is not available in this tenant scope.`,
            sourceRefs: [`work:${plan.assemblyIntent.workId}`],
          });
        }
        const uncertainty = dedupeUncertainty([
          ...entityContext.uncertainties,
          ...snapshot.uncertainties,
          ...boundedEvidence.uncertainties,
          ...workUncertainties,
        ]);
        let businessContext = deriveBusinessContext(
          snapshot.selectionFields,
          snapshot.objectiveChain
        );
        const pin = ports.readConfigPin();
        const receipt = buildContextAssemblyReceipt({
          pin,
          policyId: policy.policyId,
          policyVersion: policy.version,
          assembledAt: now.toISOString(),
          sourceRefs: snapshot.freshnessSources.map((source) => source.sourceRef),
        });
        const ranking = assembleContextRanking({
          workRoot,
          requestedWorkId: plan.assemblyIntent.workId,
          businessContext,
          objectivePriority: snapshot.objectiveChain?.objectivePriority,
          signals: snapshot.signals ?? [],
          relatedEntityCount: outboundEntityContext.resolvedRelatedEntities.length,
          relationshipDepthApplied: plan.relationshipDepth,
          relationshipDepthRequested: request.relationshipDepth,
          evidenceRefs: boundedEvidence.evidence.items.map((item) => item.evidenceId),
          freshness: { status: freshness.status },
          configSha: pin.configSha,
          entityDueDate: entityDueDateFromSelection(snapshot.selectionFields),
          now,
        });
        if (ranking.rank !== undefined) {
          if (workRoot) workRoot = { ...workRoot, priorityRank: ranking.rank };
          if (businessContext) {
            businessContext = { ...businessContext, priorityRank: ranking.rank };
          }
        }
        const bundle: ActiveContextBundle = {
          contextId: ports.newContextId(),
          tenantId: identity.tenantId,
          principal: {
            principalId: identity.principalId,
            sessionId: identity.sessionId,
            roles: [...identity.roles],
            permissions: [...identity.permissions],
            ...(identity.workspaceId ? { workspaceId: identity.workspaceId } : {}),
          },
          projection: {
            projectionId: request.projection.projectionId,
            ...(request.projection.viewId ? { viewId: request.projection.viewId } : {}),
            requestedScopes: [...request.requestedScopes],
            relationshipTraversal: {
              requested: request.relationshipDepth,
              applied: plan.relationshipDepth,
              maximum: policy.maximumRelationshipDepth,
            },
          },
          selection: {
            entityId: request.selection.entityId,
            ...(request.selection.entityType ? { entityType: request.selection.entityType } : {}),
            fields: structuredClone(snapshot.selectionFields),
          },
          entityContext: outboundEntityContext,
          entity360: outboundEntity360,
          formation,
          knowledge: plan.scopes.includes("knowledge")
            ? snapshot.knowledge
            : { items: [], completeness: "none", missingSources: [] },
          memory: plan.scopes.includes("memory")
            ? snapshot.memory
            : { session: [], user: [], work: [], entity: [], organization: [] },
          evidence: boundedEvidence.evidence,
          capabilities: plan.scopes.includes("capabilities") ? snapshot.capabilities : [],
          policy,
          freshness,
          uncertainty: {
            items: uncertainty,
            unresolvedLinkCount: entityContext.unresolvedLinks.length,
          },
          returnState: { ...request.returnState },
          assemblyIntent: plan.assemblyIntent,
          receipt,
          workRoot,
          ranking,
          businessContext,
          ...(snapshot.canonicalSpine ? { canonicalSpine: snapshot.canonicalSpine } : {}),
          ...(snapshot.goalsContext ? { goalsContext: snapshot.goalsContext } : {}),
          expiresAt: ports.expiresAt(now),
        };

        const redactedBundle = applyBundleRedaction(bundle, policy.redactedFields);
        await ports.persist(redactedBundle);
        return redactedBundle;
      } catch (error) {
        throw asContextError(error);
      }
    },
  };
}
