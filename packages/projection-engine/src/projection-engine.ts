// ═══════════════════════════════════════════════════════════════════════════════
// Projection Engine — The Sole Composition Layer
//
// This is the ONLY component that produces a SharedWorkbench.
// It reads from the Adaptive Spine, IQ Hub, and Capability Fabric,
// and composes the single operational surface where Human and Twin collaborate.
//
// Ownership: packages/projection-engine
// Prohibited: No other package may produce SharedWorkbench shapes.
// ═══════════════════════════════════════════════════════════════════════════════

import type {
  ProjectionRequest,
  LegacyProjectionRequest,
  ProjectionEngineRequest,
  ProjectionResponse,
  SharedWorkbench,
  SpineEntity,
  WorkbenchProvenance,
  TimelineEvent,
  MemoryRecord,
  KnowledgeContext,
  AvailableAction,
  TwinContext,
} from "./types";
import {
  boundProjectionContextLimits,
  createEmptyProjectionProfile,
  type ProjectionManifestSource,
  type ProjectionProfileAuthority,
  type ResolvedProjectionProfile,
} from "@spineworkspace/workbench-config";

import { EntityAssembler } from "./assemblers/entity-assembler";
import type { BusinessContext } from "./enrichers/business-context-enricher";
import { RelationshipResolver } from "./resolvers/relationship-resolver";
import { CapabilityResolver } from "./resolvers/capability-resolver";
import { ReadinessCalculator } from "./resolvers/readiness-calculator";
import { KnowledgeEnricher } from "./enrichers/knowledge-enricher";
import { SignalEnricher } from "./enrichers/signal-enricher";
import { AIProjectionEnricher } from "./enrichers/ai-projection-enricher";
import { BusinessContextEnricher } from "./enrichers/business-context-enricher";
import { GovernanceEvaluator } from "./evaluators/governance-evaluator";
import { ProjectionProfileResolver } from "./resolvers/projection-profile-resolver";
import { applyProjectionDataPolicy } from "./projection-data-policy";

/**
 * Projection Engine — The composition layer that transforms the Adaptive Spine
 * into the Shared Workbench.
 *
 * Canonical data flow:
 *   Adaptive Spine → Projection Engine → Shared Workbench → Human + Twin
 *
 * This is the only component that knows how to compose the Spine's distributed
 * canonical state into the single operational surface where Human and Twin collaborate.
 */
export class ProjectionEngine {
  private entityAssembler: EntityAssembler;
  private relationshipResolver: RelationshipResolver;
  private capabilityResolver: CapabilityResolver;
  private readinessCalculator: ReadinessCalculator;
  private knowledgeEnricher: KnowledgeEnricher;
  private signalEnricher: SignalEnricher;
  private aiProjectionEnricher: AIProjectionEnricher;
  private businessContextEnricher: BusinessContextEnricher;
  private governanceEvaluator: GovernanceEvaluator;
  private projectionProfileResolver: ProjectionProfileResolver | null;

  constructor(env: any, projectionManifestSource?: ProjectionManifestSource) {
    this.entityAssembler = new EntityAssembler(env);
    this.relationshipResolver = new RelationshipResolver(env);
    this.capabilityResolver = new CapabilityResolver(env);
    this.readinessCalculator = new ReadinessCalculator(env);
    this.knowledgeEnricher = new KnowledgeEnricher(env);
    this.signalEnricher = new SignalEnricher(env);
    this.aiProjectionEnricher = new AIProjectionEnricher(env);
    this.businessContextEnricher = new BusinessContextEnricher(env);
    this.governanceEvaluator = new GovernanceEvaluator(env);
    this.projectionProfileResolver = projectionManifestSource
      ? new ProjectionProfileResolver(projectionManifestSource)
      : null;
  }

  /** Resolve only the adaptive profile, without reading Spine data. */
  resolveProfile(
    request: ProjectionRequest,
    authority: ProjectionProfileAuthority
  ): ResolvedProjectionProfile {
    if (this.projectionProfileResolver) {
      return this.projectionProfileResolver.resolve(request, authority);
    }
    return createEmptyProjectionProfile(
      "unconfigured",
      {
        tenantId: request.tenantId,
        workspaceId: request.workspaceId,
        principalId: request.principalId,
        hostname: request.hostname.trim().toLowerCase(),
        roleIds: [...request.roleIds],
        departmentIds: [...request.departmentIds],
        industryId: request.industryId,
        activeEntityId: request.activeEntityId,
        activeWorkId: request.activeWorkId,
        policySnapshotId: request.policySnapshotId,
      },
      boundProjectionContextLimits(authority.contextLimits)
    );
  }

  /**
   * Compose a department-specific Shared Workbench from the Adaptive Spine.
   * This is the primary entry point for the BFF /api/v1/workspace/projection/:dept endpoint.
   */
  async compose(
    request: ProjectionEngineRequest,
    authority?: ProjectionProfileAuthority
  ): Promise<ProjectionResponse> {
    const startTime = Date.now();
    try {
      const profile = requirePermittedProfile(request, authority, this.projectionProfileResolver);
      const baseDataRequest = toLegacyProjectionRequest(request, profile.projectionId);
      const dataRequest = isAdaptiveProjectionRequest(request)
        ? {
            ...baseDataRequest,
            options: {
              ...baseDataRequest.options,
              entity_limit: profile.contextLimits.maxEntities,
            },
          }
        : baseDataRequest;
      // 1. ASSEMBLE — Get canonical entities from Spine
      const entities = await this.entityAssembler.assemble(dataRequest);

      // 2. RESOLVE — Build relationship graph
      const relationships = await this.relationshipResolver.resolve(entities, dataRequest);

      // 2.5 AI PROJECTION — Enrich entities with AI insights
      await this.aiProjectionEnricher.enrich(entities, dataRequest);

      // 2.6 BUSINESS CONTEXT — Semantic foundation: objectives, goals, KPIs, priorities
      const businessContext = await this.businessContextEnricher.enrich(entities, dataRequest);

      // 3. ENRICH — Knowledge, Signals, Capabilities, Governance (parallel)
      const { topic_summaries, learnings, conversations } = await this.knowledgeEnricher.enrich(
        entities,
        dataRequest
      );
      const [canonicalSignals, legacySignals] = await Promise.all([
        this.signalEnricher.enrichCanonical(entities, dataRequest),
        this.signalEnricher.enrich(entities, dataRequest),
      ]);
      const canonicalIds = new Set(canonicalSignals.signals.map((s) => s.id));
      const signals = [
        ...canonicalSignals.signals,
        ...legacySignals.filter((s) => !canonicalIds.has(s.id)),
      ];
      const resolvedCapabilities = await this.capabilityResolver.resolve(dataRequest);
      const governanceDecisions = await this.governanceEvaluator.evaluate(
        resolvedCapabilities,
        dataRequest
      );

      // 4. READINESS — Department operational readiness
      const readiness = await this.readinessCalculator.calculate(
        entities,
        signals as any[],
        dataRequest
      );

      // 5. ACTIONS — Derive available actions from capabilities + governance
      const actions = this.deriveAvailableActions(
        resolvedCapabilities as any[],
        governanceDecisions as any[]
      );

      // 6. MEMORY — Assemble memory from Knowledge
      const memory = this.assembleMemory(learnings, conversations);

      // 7. POLICY — Bound and redact actual data before Workbench or Twin composition
      const governedData =
        isAdaptiveProjectionRequest(request) && authority
          ? applyProjectionDataPolicy(
              {
                entities: entities as SpineEntity[],
                relationships: relationships as any[],
                signals: signals as any[],
                capabilities: resolvedCapabilities as any[],
                memory,
                knowledge: {
                  topic_summaries,
                  learnings,
                  recent_conversations: conversations,
                  embeddings_available: true,
                },
              },
              {
                fieldPolicy: authority.fieldPolicy,
                contextLimits: profile.contextLimits,
                activeEntityId: request.activeEntityId,
                permittedCapabilities: profile.capabilities,
              }
            )
          : {
              entities: entities as SpineEntity[],
              relationships: relationships as any[],
              signals: signals as any[],
              capabilities: resolvedCapabilities as any[],
              memory,
              knowledge: {
                topic_summaries,
                learnings,
                recent_conversations: conversations,
                embeddings_available: true,
              },
            };
      const governedCapabilityIds = new Set(
        governedData.capabilities.map((capability) => capability.id)
      );
      const governedGovernance = governanceDecisions.filter((decision: any) =>
        governedCapabilityIds.has(decision.capability_id)
      );
      const governedActions = actions.filter((action) =>
        governedCapabilityIds.has(action.capability_id)
      );

      // 8. TIMELINE — Build only from policy-filtered Spine entities
      const timeline = this.buildTimeline(governedData.entities);

      // 8.5 WORK/TASKS — Entity-derived work plus canonical signal-linked
      // Work (the accountable item a KPI condition created).
      const tasks = [
        ...this.extractWorkFromEntities(governedData.entities),
        ...canonicalSignals.work,
      ];

      // 9. TWIN CONTEXT — Compose from the same bounded data as the Workbench
      const twinContext = this.composeTwinContext({
        department: dataRequest.department,
        domain: this.departmentToDomain(dataRequest.department),
        entities: governedData.entities,
        relationships: governedData.relationships,
        signals: governedData.signals,
        memory: governedData.memory,
        knowledge: governedData.knowledge,
        recent_proposals: [],
        active_capabilities: governedData.capabilities,
        governance_summary: governedGovernance,
        businessContext,
      });

      // 10. PROVENANCE — Track data lineage
      const provenance: WorkbenchProvenance = {
        spine_read_at: new Date().toISOString(),
        knowledge_read_at: new Date().toISOString(),
        signals_read_at: new Date().toISOString(),
        composed_at: new Date().toISOString(),
        projection_version: "1.0.0",
        source_tenants: [dataRequest.tenant_id],
        entity_counts: this.countEntitiesByType(governedData.entities),
        signal_counts: this.countSignalsBySeverity(governedData.signals),
        knowledge_topics: governedData.knowledge.topic_summaries.length,
        compose_duration_ms: Date.now() - startTime,
        cache_hits: [],
        cache_misses: [],
        spine_read_path: this.entityAssembler.lastReadPath,
      };

      // 11. COMPOSE — Build the Shared Workbench (the ONLY output)
      const workbench: SharedWorkbench = {
        workspace_id: dataRequest.workspace_id ?? dataRequest.tenant_id,
        tenant_id: dataRequest.tenant_id,
        projection_id: profile.projectionId ?? dataRequest.department,
        department: dataRequest.department,
        domain: this.departmentToDomain(dataRequest.department),
        user: undefined, // Set by BFF after auth resolution
        profile,
        entities: this.groupEntitiesByType(governedData.entities),
        relationships: governedData.relationships,
        timeline,
        tasks,

        // Business Context (Semantic Foundation)
        business_objectives: businessContext.objectives,
        business_goals: businessContext.goals,
        business_kpis: businessContext.kpis,
        current_priorities: businessContext.priorities,

        memory: governedData.memory,
        knowledge: governedData.knowledge,
        signals: governedData.signals,
        capabilities: governedData.capabilities,
        governance: governedGovernance,
        actions: governedActions,
        twinContext,
        readiness: readiness as any,
        provenance,
        composed_at: new Date().toISOString(),
        composed_by: "projection-engine",
        projection_version: "1.0.0",
      };

      if (isAdaptiveProjectionRequest(request)) {
        const maxBytes = profile.contextLimits.maxContextBytes;
        trimOptionalFinalPayload(workbench, maxBytes);
        if (
          serializedBytes(workbench) > maxBytes ||
          serializedBytes(workbench.twinContext) > maxBytes
        ) {
          throw new ProjectionCompositionError("PROJECTION_CONTEXT_BUDGET_EXCEEDED", profile);
        }
      }

      return { workbench, metadata: provenance };
    } catch (error) {
      console.error("[ProjectionEngine] Composition failed:", error);
      throw error;
    }
  }

  /**
   * Compose morning context projection (for /desk).
   * Returns a focused view of the workbench for daily standup.
   */
  async morningContext(request: ProjectionEngineRequest): Promise<any> {
    const dataRequest = toLegacyProjectionRequest(request);
    const response = await this.compose({
      ...dataRequest,
      include: {
        ...dataRequest.include,
        signals: true,
        knowledge: true,
        capabilities: true,
        governance: true,
      },
    });
    const workbench = response.workbench;
    return {
      signals: workbench.signals.filter((s) => s.severity === "critical" || s.severity === "high"),
      agenda: [],
      commitments: [],
      renewals: workbench.signals.filter((s) => s.category === "renewal"),
      proposalsPending: workbench.twinContext.recent_proposals.length,
      proposalsPreview: workbench.twinContext.recent_proposals.slice(0, 3),
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * Compose Entity 360 projection.
   * Returns a comprehensive view of a single entity.
   */
  async entity360(request: ProjectionEngineRequest & { entityId: string }): Promise<any> {
    const dataRequest = toLegacyProjectionRequest(request);
    const entities = await this.entityAssembler.assemble({
      ...dataRequest,
      include: { entities: true },
    });
    const entity = entities.find((e) => e.id === request.entityId);
    const signals = await this.signalEnricher.enrich(entity ? [entity] : [], dataRequest);
    const knowledge = await this.knowledgeEnricher.enrich(entity ? [entity] : [], dataRequest);
    return {
      spine: entity || { id: request.entityId, status: "not_found" },
      memory: [...knowledge.topic_summaries, ...knowledge.learnings],
      signals,
      twinInsight: null,
      assembledAt: new Date().toISOString(),
    };
  }

  /**
   * Compose inbox projection.
   * Returns prioritized items for the user's attention.
   */
  async inbox(request: ProjectionEngineRequest): Promise<any> {
    const dataRequest = toLegacyProjectionRequest(request);
    const response = await this.compose({
      ...dataRequest,
      include: {
        ...dataRequest.include,
        entities: true,
        signals: true,
        knowledge: true,
        actions: true,
      },
    });
    const workbench = response.workbench;
    const items = [
      ...(workbench.entities.task?.map((t) => ({ type: "task", ...(t as any) })) || []),
      ...workbench.signals
        .filter((s) => s.severity === "critical" || s.severity === "high")
        .map((s) => ({ type: "signal", ...(s as any) })),
      ...workbench.twinContext.recent_proposals.map((p) => ({ type: "proposal", ...(p as any) })),
    ].sort(
      (a: any, b: any) =>
        new Date(b.updated_at || b.timestamp || 0).getTime() -
        new Date(a.updated_at || a.timestamp || 0).getTime()
    );
    return { items, total: items.length, unread: items.filter((i) => !i.read).length };
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────

  private departmentToDomain(department: string): string {
    const map: Record<string, string> = {
      CUSTOMER_SUCCESS: "CUSTOMER_SUCCESS",
      SALES: "SALES",
      REVOPS: "REVOPS",
      MARKETING: "MARKETING",
      PRODUCT_ENGINEERING: "PRODUCT_ENGINEERING",
      FINANCE: "FINANCE",
      SERVICE: "SERVICE",
      PROCUREMENT: "PROCUREMENT",
      BIZOPS: "BIZOPS",
      PERSONAL: "PERSONAL",
    };
    return map[department] || "BIZOPS";
  }

  private groupEntitiesByType(entities: SpineEntity[]): Record<string, SpineEntity[]> {
    const groups: Record<string, SpineEntity[]> = {};
    for (const entity of entities) {
      const arr = groups[entity.entity_type] || [];
      arr.push(entity);
      groups[entity.entity_type] = arr;
    }
    return groups;
  }

  private countEntitiesByType(entities: SpineEntity[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const entity of entities) {
      counts[entity.entity_type] = (counts[entity.entity_type] || 0) + 1;
    }
    return counts;
  }

  private countSignalsBySeverity(signals: any[]): Record<string, number> {
    const counts: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const signal of signals) {
      counts[signal.severity] = (counts[signal.severity] || 0) + 1;
    }
    return counts;
  }

  /**
   * The contextual capability surface.
   *
   * An action that needs approval is shown, marked as needing approval —
   * hiding it would leave the user guessing. A blocked action is not offered.
   */
  private deriveAvailableActions(capabilities: any[], governance: any[]): AvailableAction[] {
    const actions: AvailableAction[] = [];
    for (const cap of capabilities) {
      const gov = governance.find((g) => g.capability_id === cap.id);
      if (cap.status !== "active") continue;
      if (!gov || gov.decision === "blocked") continue;

      actions.push({
        id: `action_${cap.id}`,
        capability_id: cap.id,
        label: cap.name,
        description: cap.description,
        type: "button",
        requires_approval: gov.decision === "approval_required",
      });
    }
    return actions;
  }

  private buildTimeline(entities: SpineEntity[]): TimelineEvent[] {
    const events: TimelineEvent[] = [];
    for (const entity of entities) {
      events.push({
        id: `timeline_${entity.id}`,
        type: entity.entity_type,
        title: entity.name,
        entity_id: entity.id,
        entity_type: entity.entity_type,
        timestamp: entity.updated_at || entity.created_at,
        metadata: entity.metadata,
      });
    }
    return events.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }

  private assembleMemory(learnings: any[], conversations: any[]): MemoryRecord[] {
    const memory: MemoryRecord[] = [];
    for (const l of learnings) {
      memory.push({
        id: l.id,
        type: "learning",
        topic: l.topic,
        content: l.pattern,
        confidence: l.confidence,
        source_entities: l.source_entities || [],
        created_at: l.last_validated || new Date().toISOString(),
        last_validated: l.last_validated || new Date().toISOString(),
      });
    }
    for (const c of conversations) {
      memory.push({
        id: c.id,
        type: "conversation",
        topic: c.topic,
        content: c.summary,
        confidence: 0.8,
        source_entities: [],
        created_at: c.timestamp,
        last_validated: c.timestamp,
      });
    }
    return memory;
  }

  /**
   * Extract work items (Activity/task entities) from entities for the workbench.
   * Work is stored as "Activity" entity type in the Spine.
   */
  private extractWorkFromEntities(entities: SpineEntity[]): SpineEntity[] {
    return entities
      .filter((e) => e.entity_type === "Activity" || e.entity_type === "task")
      .map((e) => ({
        ...e,
        metadata: {
          ...e.metadata,
          workType: e.metadata?.work_type || e.metadata?.type || "task",
          assignee: e.metadata?.assigned_to,
          dueAt: e.metadata?.dueAt,
          priority: e.metadata?.priority,
          relatedEntityId: e.metadata?.relatedCanonicalId,
        },
      }));
  }

  private composeTwinContext(params: {
    department: string;
    domain: string;
    entities: SpineEntity[];
    relationships: any[];
    signals: any[];
    memory: MemoryRecord[];
    knowledge: KnowledgeContext;
    recent_proposals: any[];
    active_capabilities: any[];
    governance_summary: any[];
    businessContext: BusinessContext;
  }): TwinContext {
    return {
      department: params.department,
      domain: params.domain,
      entities: params.entities,
      relationships: params.relationships,
      signals: params.signals,
      memory: params.memory,
      knowledge: params.knowledge,
      recent_proposals: params.recent_proposals,
      active_capabilities: params.active_capabilities,
      governance_summary: params.governance_summary,

      // Business Context (Semantic Foundation for AI reasoning)
      business_objectives: params.businessContext.objectives,
      business_goals: params.businessContext.goals,
      business_kpis: params.businessContext.kpis,
      current_priorities: params.businessContext.priorities,
    };
  }
}

export type { ProjectionRequest, ProjectionResponse, SharedWorkbench } from "./types";

export class ProjectionCompositionError extends Error {
  constructor(
    public readonly code:
      | "PROJECTION_AUTHORITY_REQUIRED"
      | "PROJECTION_UNCONFIGURED"
      | "PROJECTION_SHARED_SURFACE"
      | "PROJECTION_INVALID_VIEW"
      | "PROJECTION_FORBIDDEN_VIEW"
      | "PROJECTION_CONTEXT_BUDGET_EXCEEDED",
    public readonly profile?: ResolvedProjectionProfile
  ) {
    super(code);
    this.name = "ProjectionCompositionError";
  }
}

function serializedBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function trimOptionalFinalPayload(workbench: SharedWorkbench, maxBytes: number): void {
  const overBudget = () =>
    serializedBytes(workbench) > maxBytes || serializedBytes(workbench.twinContext) > maxBytes;
  while (overBudget()) {
    const entity = workbench.twinContext.entities.pop();
    if (entity) {
      const grouped = workbench.entities[entity.entity_type];
      if (grouped) {
        workbench.entities[entity.entity_type] = grouped.filter((item) => item.id !== entity.id);
      }
      workbench.timeline = workbench.timeline.filter((event) => event.entity_id !== entity.id);
      workbench.relationships = workbench.relationships.filter(
        (relationship) =>
          relationship.source_entity_id !== entity.id && relationship.target_entity_id !== entity.id
      );
      workbench.twinContext.relationships = workbench.relationships;
      continue;
    }
    if (workbench.timeline.length) workbench.timeline.pop();
    else if (workbench.actions.length) workbench.actions.pop();
    else if (workbench.governance.length) workbench.governance.pop();
    else if (workbench.signals.length) workbench.signals.pop();
    else if (workbench.relationships.length) workbench.relationships.pop();
    else if (workbench.memory.length) workbench.memory.pop();
    else if (workbench.knowledge.recent_conversations.length)
      workbench.knowledge.recent_conversations.pop();
    else if (workbench.knowledge.learnings.length) workbench.knowledge.learnings.pop();
    else if (workbench.knowledge.topic_summaries.length) workbench.knowledge.topic_summaries.pop();
    else if (workbench.capabilities.length) workbench.capabilities.pop();
    else if (workbench.twinContext.recent_proposals.length)
      workbench.twinContext.recent_proposals.pop();
    else break;
  }
}

function isAdaptiveProjectionRequest(
  request: ProjectionEngineRequest
): request is ProjectionRequest {
  return "tenantId" in request;
}

function requirePermittedProfile(
  request: ProjectionEngineRequest,
  authority: ProjectionProfileAuthority | undefined,
  resolver: ProjectionProfileResolver | null
): ResolvedProjectionProfile {
  if (!isAdaptiveProjectionRequest(request)) return legacyUnconfiguredProfile(request);
  if (!authority) throw new ProjectionCompositionError("PROJECTION_AUTHORITY_REQUIRED");

  const profile = resolver
    ? resolver.resolve(request, authority)
    : createEmptyProjectionProfile(
        "unconfigured",
        {
          tenantId: request.tenantId,
          workspaceId: request.workspaceId,
          principalId: request.principalId,
          hostname: request.hostname.trim().toLowerCase(),
          roleIds: [...request.roleIds],
          departmentIds: [...request.departmentIds],
          industryId: request.industryId,
          activeEntityId: request.activeEntityId,
          activeWorkId: request.activeWorkId,
          policySnapshotId: request.policySnapshotId,
        },
        boundProjectionContextLimits(authority.contextLimits)
      );

  const errorByStatus = {
    unconfigured: "PROJECTION_UNCONFIGURED",
    shared_surface: "PROJECTION_SHARED_SURFACE",
    invalid_view: "PROJECTION_INVALID_VIEW",
    forbidden_view: "PROJECTION_FORBIDDEN_VIEW",
  } as const;
  if (profile.status !== "configured") {
    throw new ProjectionCompositionError(errorByStatus[profile.status], profile);
  }
  return profile;
}

function toLegacyProjectionRequest(
  request: ProjectionEngineRequest,
  resolvedProjectionId?: string | null
): LegacyProjectionRequest {
  if (!isAdaptiveProjectionRequest(request)) return request;
  const department = resolvedProjectionId ?? request.departmentIds[0]?.trim();
  return {
    tenant_id: request.tenantId,
    workspace_id: request.workspaceId,
    user_id: request.principalId,
    department: adaptiveDepartmentToLegacy(department ?? ""),
    entityId: request.activeEntityId ?? undefined,
  };
}

const ADAPTIVE_TO_LEGACY_DEPARTMENT: Readonly<Record<string, string>> = {
  founder: "BIZOPS",
  founderops: "FOUNDER",
  sales: "SALES",
  cs: "CUSTOMER_SUCCESS",
  marketing: "MARKETING",
  content: "MARKETING",
  finance: "FINANCE",
  operations: "BIZOPS",
  businessops: "BIZOPS",
  product: "PRODUCT_ENGINEERING",
  productengineering: "PRODUCT_ENGINEERING",
  engineering: "PRODUCT_ENGINEERING",
  "account-success": "CUSTOMER_SUCCESS",
  "technical-account-success": "SERVICE",
  "business-intelligence": "BIZOPS",
  campaigns: "MARKETING",
  "knowledge-management": "BIZOPS",
  revops: "REVOPS",
  support: "SERVICE",
  service: "SERVICE",
  brandstore: "MARKETING",
  "book-of-records": "BIZOPS",
  ops: "BIZOPS",
  humanresources: "HUMAN_RESOURCES",
  legal: "LEGAL",
  personal: "PERSONAL",
};

export function adaptiveDepartmentToLegacy(department: string): string {
  const canonical = department.trim().toLowerCase().replaceAll("_", "-");
  const legacy = ADAPTIVE_TO_LEGACY_DEPARTMENT[canonical];
  if (!legacy) throw new Error(`UNSUPPORTED_ADAPTIVE_DEPARTMENT: ${department || "missing"}`);
  return legacy;
}

function legacyUnconfiguredProfile(request: ProjectionEngineRequest): ResolvedProjectionProfile {
  if (isAdaptiveProjectionRequest(request)) {
    return createEmptyProjectionProfile(
      "unconfigured",
      {
        tenantId: request.tenantId,
        workspaceId: request.workspaceId,
        principalId: request.principalId,
        hostname: request.hostname.trim().toLowerCase(),
        roleIds: [...request.roleIds],
        departmentIds: [...request.departmentIds],
        industryId: request.industryId,
        activeEntityId: request.activeEntityId,
        activeWorkId: request.activeWorkId,
        policySnapshotId: request.policySnapshotId,
      },
      {
        maxEntities: 0,
        maxRelationships: 0,
        relationshipDepth: 0,
        maxFields: 0,
        maxContextBytes: 0,
      }
    );
  }
  return createEmptyProjectionProfile(
    "unconfigured",
    {
      tenantId: request.tenant_id,
      workspaceId: request.workspace_id ?? request.tenant_id,
      principalId: request.user_id ?? "",
      hostname: "",
      roleIds: [],
      departmentIds: [request.department],
      industryId: null,
      activeEntityId: request.entityId ?? null,
      activeWorkId: null,
      policySnapshotId: "legacy-unconfigured",
    },
    {
      maxEntities: 0,
      maxRelationships: 0,
      relationshipDepth: 0,
      maxFields: 0,
      maxContextBytes: 0,
    }
  );
}
