/**
 * CompiledContinuityProjection — Context Compilation Process
 *
 * Implements the Frozen Canonical Spine Architecture's context compilation:
 * "Identity → Tenant → Workspace → Role → Delegated authority → Entity anchors
 *  → Work anchors → Decisions → Evidence → Relevant memory → Signals → Freshness
 *  → Constraints → Current state → Prior runs → Policy summary → CompiledContinuityProjection"
 *
 * The bundle distinguishes FACTS, INFERENCES, UNKNOWNS, and PROPOSALS.
 * It includes evidence references, access filtering, data-classification decisions,
 * freshness labels, and a retrieval trace.
 */

// ─── Types ──────────────────────────────────────────────────────────────────

export type ContinuityBundleScope = "organizational" | "human" | "ai";

export type FactType = "FACT" | "INFERENCE" | "UNKNOWN" | "PROPOSAL";

export type FreshnessLabel = "current" | "recent" | "stale" | "unknown";

/**
 * A fact in the continuity bundle — distinguishes observed facts from inferences.
 */
export interface BundleFact {
  /** Fact type classification */
  type: FactType;
  /** The fact statement or state */
  statement: string;
  /** Entity this fact is about */
  entity_ref?: string;
  /** Work this fact is related to */
  work_ref?: string;
  /** Supporting evidence references */
  evidence_refs: string[];
  /** Confidence score (0-1) */
  confidence: number;
  /** Freshness label */
  freshness: FreshnessLabel;
  /** Source system or run */
  source_ref: string;
  /** When this fact was last verified */
  verified_at?: string;
}

/**
 * A constraint that limits what actions are permitted.
 */
export interface BundleConstraint {
  /** Constraint type */
  type: "policy" | "authority" | "data_classification" | "scope" | "temporal";
  /** Human-readable constraint description */
  description: string;
  /** Constraint source (policy ID, authority rule, etc.) */
  source: string;
  /** Whether this constraint blocks action */
  blocking: boolean;
}

/**
 * A permitted capability in the current context.
 */
export interface PermittedCapability {
  /** Capability ID */
  capability_id: string;
  /** Execution mode allowed */
  execution_mode: "read_only" | "dry_run" | "proposal" | "live";
  /** Whether approval is required */
  approval_required: boolean;
  /** Any restrictions on this capability */
  restrictions?: string[];
}

/**
 * Freshness information for the bundle.
 */
export interface BundleFreshness {
  /** When the bundle was compiled */
  compiled_at: string;
  /** Oldest fact in the bundle */
  oldest_fact_at?: string;
  /** Newest fact in the bundle */
  newest_fact_at?: string;
  /** Number of stale facts */
  stale_count: number;
  /** Number of facts requiring verification */
  unverified_count: number;
  /** Overall freshness assessment */
  overall: FreshnessLabel;
}

/**
 * Retrieval trace for observability.
 */
export interface RetrievalTrace {
  /** Trace ID */
  trace_id: string;
  /** What was queried */
  queries: Array<{
    source: string;
    query: string;
    result_count: number;
    latency_ms: number;
  }>;
  /** Total compilation time */
  total_latency_ms: number;
  /** Any warnings during compilation */
  warnings: string[];
}

/**
 * The compiled continuity projection — a bounded projection, not a duplicate
 * memory store.
 *
 * F-007 repair (RCC-CTX-01 AC3): the canonical `ContinuityBundle` name is owned
 * by `ActiveContextBundle` (@spineworkspace/context-contracts). This compiled
 * projection is an input to assembly, never the assembled bundle itself.

 */
export interface CompiledContinuityProjection {
  /** Bundle identity */
  continuity_id: string;
  /** Tenant boundary */
  tenant_id: string;
  /** Workspace boundary */
  workspace_id: string;
  /** Bundle scope */
  scope: ContinuityBundleScope;

  /** Identity context */
  principal_id: string;
  role: string;
  department?: string;
  delegation_chain?: string[];

  /** Entity anchors — what this context is about */
  entity_anchors: Array<{
    entity_type: string;
    entity_id: string;
    entity_name?: string;
  }>;

  /** Work anchors — active work this context relates to */
  work_anchors: Array<{
    work_id: string;
    work_type: string;
    title: string;
    status: string;
    owner_id: string;
  }>;

  /** Facts — distinguished by type (fact, inference, unknown, proposal) */
  facts: BundleFact[];

  /** Evidence references */
  evidence_refs: string[];

  /** Decisions relevant to this context */
  decisions: Array<{
    decision_id: string;
    title: string;
    decision: string;
    decided_at: string;
    status: string;
  }>;

  /** Active signals */
  signals: Array<{
    signal_id: string;
    signal_type: string;
    severity: string;
    status: string;
    entity_ref?: string;
  }>;

  /** Commitments */
  commitments: Array<{
    commitment_id: string;
    statement: string;
    due_at: string;
    status: string;
    owner_id: string;
  }>;

  /** Memory references (not the memory itself) */
  memory_refs: string[];

  /** AI working state (for AI scope bundles) */
  ai_working_state?: Array<{
    agent_id: string;
    current_task?: string;
    handoff_state?: string;
    continuity_ref?: string;
  }>;

  /** Unknowns — what the system doesn't know */
  unknowns: Array<{
    question: string;
    entity_ref?: string;
    work_ref?: string;
    impact: "high" | "medium" | "low";
  }>;

  /** Constraints on action */
  constraints: BundleConstraint[];

  /** Permitted capabilities */
  permitted_capabilities: PermittedCapability[];

  /** Freshness information */
  freshness: BundleFreshness;

  /** Policy reference */
  policy_ref: string;

  /** State version for optimistic concurrency */
  state_version: number;

  /** Retrieval trace for observability */
  retrieval_trace: RetrievalTrace;

  /** When this bundle was created */
  created_at: string;
}

// ─── Compilation Input ──────────────────────────────────────────────────────

/**
 * Input parameters for compiling a CompiledContinuityProjection.
 */
export interface CompileBundleInput {
  tenant_id: string;
  workspace_id: string;
  principal_id: string;
  role: string;
  department?: string;
  delegation_chain?: string[];

  /** Entity anchors to include */
  entity_refs: Array<{ entity_type: string; entity_id: string }>;

  /** Work anchors to include */
  work_refs?: string[];

  /** Bundle scope */
  scope: ContinuityBundleScope;

  /** Maximum facts to include */
  max_facts?: number;

  /** Maximum signals to include */
  max_signals?: number;

  /** Whether to include AI working state (for AI scope) */
  include_ai_state?: boolean;

  /** Whether to include memory references */
  include_memory?: boolean;

  /** Trace ID for observability */
  trace_id: string;
}

// ─── Continuity Projection Compiler ─────────────────────────────────────────

type NeonSqlFunction = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

/**
 * The continuity projection compiler — compiles bounded context projections from Spine.
 */
export class ContinuityBundleCompiler {
  constructor(private readonly neonSql: NeonSqlFunction) {}

  /**
   * Compile a CompiledContinuityProjection from Spine context.
   */
  async compile(input: CompileBundleInput): Promise<CompiledContinuityProjection> {
    const startTime = Date.now();
    const traceId = input.trace_id;
    const warnings: string[] = [];
    const queries: Array<{
      source: string;
      query: string;
      result_count: number;
      latency_ms: number;
    }> = [];

    // 1. Fetch entities
    const entityStart = Date.now();
    const entities = await this.fetchEntities(input.tenant_id, input.entity_refs);
    queries.push({
      source: "spine_entities",
      query: `entity_refs: ${input.entity_refs.length}`,
      result_count: entities.length,
      latency_ms: Date.now() - entityStart,
    });

    // 2. Fetch work items
    const workStart = Date.now();
    const workItems = input.work_refs?.length
      ? await this.fetchWork(input.tenant_id, input.work_refs)
      : [];
    queries.push({
      source: "spine.work_records",
      query: `work_refs: ${input.work_refs?.length ?? 0}`,
      result_count: workItems.length,
      latency_ms: Date.now() - workStart,
    });

    // 3. Fetch signals
    const signalsStart = Date.now();
    const entityIds = input.entity_refs.map((e) => e.entity_id);
    const signals = await this.fetchSignals(input.tenant_id, entityIds, input.max_signals ?? 10);
    queries.push({
      source: "spine.signal_records",
      query: `entity_ids: ${entityIds.length}`,
      result_count: signals.length,
      latency_ms: Date.now() - signalsStart,
    });

    // 4. Fetch decisions
    const decisionsStart = Date.now();
    const workIds = input.work_refs ?? [];
    const decisions = await this.fetchDecisions(input.tenant_id, workIds);
    queries.push({
      source: "spine.decision_records",
      query: `work_ids: ${workIds.length}`,
      result_count: decisions.length,
      latency_ms: Date.now() - decisionsStart,
    });

    // 5. Fetch commitments
    const commitmentsStart = Date.now();
    const commitments = await this.fetchCommitments(input.tenant_id, entityIds);
    queries.push({
      source: "spine.commitment_records",
      query: `entity_ids: ${entityIds.length}`,
      result_count: commitments.length,
      latency_ms: Date.now() - commitmentsStart,
    });

    // 6. Fetch KPIs for entities
    const kpisStart = Date.now();
    const kpis = await this.fetchKPIs(input.tenant_id, entityIds);
    queries.push({
      source: "spine.kpi_records",
      query: `entity_ids: ${entityIds.length}`,
      result_count: kpis.length,
      latency_ms: Date.now() - kpisStart,
    });

    // 7. Build facts from entities and KPIs
    const facts: BundleFact[] = [];
    for (const entity of entities) {
      facts.push({
        type: "FACT",
        statement: `${entity.entity_type} "${entity.name}" exists with status "${entity.status}"`,
        entity_ref: `${entity.entity_type}:${entity.id}`,
        evidence_refs: [],
        confidence: 1.0,
        freshness: "current",
        source_ref: "spine",
      });
    }
    for (const kpi of kpis) {
      facts.push({
        type: "FACT",
        statement: `${kpi.metric_name} = ${kpi.value}${kpi.unit} (${kpi.status})`,
        entity_ref: kpi.entity_id ? `${kpi.entity_type}:${kpi.entity_id}` : undefined,
        evidence_refs: [],
        confidence: kpi.confidence ?? 1.0,
        freshness: this.assessFreshness(kpi.freshness_at),
        source_ref: "spine.kpi_records",
      });
    }

    // 8. Build constraints
    const constraints: BundleConstraint[] = [
      {
        type: "data_classification",
        description: "Confidential data requires approval for external sharing",
        source: "policy_default",
        blocking: false,
      },
    ];

    // 9. Build permitted capabilities
    const permittedCapabilities: PermittedCapability[] = [
      {
        capability_id: "retrieve_context",
        execution_mode: "read_only",
        approval_required: false,
      },
      {
        capability_id: "propose_action",
        execution_mode: "proposal",
        approval_required: true,
      },
    ];

    // 10. Build entity anchors
    const entityAnchors = entities.map((e) => ({
      entity_type: e.entity_type,
      entity_id: e.id,
      entity_name: e.name,
    }));

    // 11. Build work anchors
    const workAnchors = workItems.map((w) => ({
      work_id: w.work_id,
      work_type: w.work_type,
      title: w.title,
      status: w.status,
      owner_id: w.owner_id,
    }));

    // 12. Build freshness
    const now = new Date().toISOString();
    const freshness: BundleFreshness = {
      compiled_at: now,
      oldest_fact_at: facts.length > 0 ? facts[facts.length - 1].verified_at : undefined,
      newest_fact_at: facts.length > 0 ? facts[0].verified_at : undefined,
      stale_count: facts.filter((f) => f.freshness === "stale").length,
      unverified_count: facts.filter((f) => f.freshness === "unknown").length,
      overall: facts.every((f) => f.freshness === "current") ? "current" : "recent",
    };

    // 13. Build retrieval trace
    const retrievalTrace: RetrievalTrace = {
      trace_id: traceId,
      queries,
      total_latency_ms: Date.now() - startTime,
      warnings,
    };

    // 14. Compile the bundle
    const bundle: CompiledContinuityProjection = {
      continuity_id: `cont_${crypto.randomUUID()}`,
      tenant_id: input.tenant_id,
      workspace_id: input.workspace_id,
      scope: input.scope,
      principal_id: input.principal_id,
      role: input.role,
      department: input.department,
      delegation_chain: input.delegation_chain,
      entity_anchors: entityAnchors,
      work_anchors: workAnchors,
      facts: facts.slice(0, input.max_facts ?? 100),
      evidence_refs: [],
      decisions: decisions.map((d) => ({
        decision_id: d.decision_id,
        title: d.title,
        decision: d.decision,
        decided_at: d.decided_at,
        status: d.status,
      })),
      signals: signals.map((s) => ({
        signal_id: s.signal_id,
        signal_type: s.signal_type,
        severity: s.severity,
        status: s.status,
        entity_ref: s.entity_id ? `${s.entity_type}:${s.entity_id}` : undefined,
      })),
      commitments: commitments.map((c) => ({
        commitment_id: c.commitment_id,
        statement: c.statement,
        due_at: c.due_at,
        status: c.status,
        owner_id: c.owner_id,
      })),
      memory_refs: [],
      unknowns: [],
      constraints,
      permitted_capabilities: permittedCapabilities,
      freshness,
      policy_ref: "policy_default",
      state_version: 1,
      retrieval_trace: retrievalTrace,
      created_at: now,
    };

    return bundle;
  }

  // ─── Private helpers ─────────────────────────────────────────────────────

  private async fetchEntities(
    tenantId: string,
    refs: Array<{ entity_type: string; entity_id: string }>
  ) {
    if (refs.length === 0) return [];
    const ids = refs.map((r) => r.entity_id);
    const rows = await this.neonSql`
      SELECT id, entity_type, name, status, canonical_fields
      FROM spine_entities
      WHERE tenant_id = ${tenantId}
        AND id = ANY(${ids})
        AND valid_until IS NULL
    `;
    return rows as any[];
  }

  private async fetchWork(tenantId: string, workIds: string[]) {
    if (workIds.length === 0) return [];
    const rows = await this.neonSql`
      SELECT work_id, work_type, title, status, owner_id
      FROM spine.work_records
      WHERE tenant_id = ${tenantId}
        AND work_id = ANY(${workIds})
    `;
    return rows as any[];
  }

  private async fetchSignals(tenantId: string, entityIds: string[], limit: number) {
    if (entityIds.length === 0) return [];
    const rows = await this.neonSql`
      SELECT signal_id, signal_type, severity, status, entity_type, entity_id
      FROM spine.signal_records
      WHERE tenant_id = ${tenantId}
        AND entity_id = ANY(${entityIds})
        AND status IN ('active', 'acknowledged', 'investigating')
      ORDER BY severity DESC, created_at DESC
      LIMIT ${limit}
    `;
    return rows as any[];
  }

  private async fetchDecisions(tenantId: string, workIds: string[]) {
    if (workIds.length === 0) return [];
    const rows = await this.neonSql`
      SELECT decision_id, title, decision, decided_at, status
      FROM spine.decision_records
      WHERE tenant_id = ${tenantId}
        AND work_id = ANY(${workIds})
        AND status = 'active'
      ORDER BY decided_at DESC
    `;
    return rows as any[];
  }

  private async fetchCommitments(tenantId: string, entityIds: string[]) {
    if (entityIds.length === 0) return [];
    const rows = await this.neonSql`
      SELECT commitment_id, statement, due_at, status, owner_id
      FROM spine.commitment_records
      WHERE tenant_id = ${tenantId}
        AND related_entity_ids ?| ${entityIds}
        AND status = 'pending'
      ORDER BY due_at ASC
    `;
    return rows as any[];
  }

  private async fetchKPIs(tenantId: string, entityIds: string[]) {
    if (entityIds.length === 0) return [];
    const rows = await this.neonSql`
      SELECT metric_name, value, unit, status, confidence, freshness_at,
             entity_type, entity_id
      FROM spine.kpi_records
      WHERE tenant_id = ${tenantId}
        AND entity_id = ANY(${entityIds})
        AND status_lifecycle = 'active'
      ORDER BY domain, metric_name
    `;
    return rows as any[];
  }

  private assessFreshness(freshnessAt?: string): FreshnessLabel {
    if (!freshnessAt) return "unknown";
    const age = Date.now() - new Date(freshnessAt).getTime();
    if (age < 3600000) return "current"; // < 1 hour
    if (age < 86400000) return "recent"; // < 1 day
    return "stale";
  }
}
