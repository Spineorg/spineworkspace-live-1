import type { GovernanceDecisionOutcome } from "@spineworkspace/capability";
import type {
  CanonicalEntityEnvelope,
  RelationshipWrite,
  RootConcept,
  SpineEvidenceRef,
} from "@spineworkspace/types";

/**
 * Projection Engine — Canonical Types
 *
 * The Projection Engine composes the Shared Workbench from the Adaptive Spine.
 * It assembles, resolves, enriches, and evaluates the operational surface
 * that both the Human User and the Twin collaborate over.
 *
 * This is NOT a database query layer. It is the composition layer.
 *
 * ARCHITECTURAL PRINCIPLE:
 *   The Projection Engine reads from Spine Fabric and derives view models.
 *   SpineEntity and EntityRelationship are VIEW MODELS, not storage models.
 *   The canonical storage models are CanonicalEntityEnvelope and RelationshipWrite.
 */

// ─── View Models (derived from Spine Fabric) ─────────────────────────

/**
 * View model for Spine entities in the Workbench.
 * Derived from CanonicalEntityEnvelope via projection mapping.
 */
export interface SpineEntity {
  /** Canonical ID (from Spine) */
  id: string;

  /** Entity type (one of the 16 root concepts or operational domain entities) */
  entity_type: string;

  /** Display name (derived from payload.name, title, subject, or deal_name) */
  name: string;

  /** Current status (derived from payload.status) */
  status: string;

  /** Display metadata (flattened from payload) */
  metadata: Record<string, unknown>;

  /** Last updated timestamp */
  updated_at: string;

  /** Provenance tracking (derived from evidence_refs) */
  provenance: EntityProvenance;

  /** Tenant ID */
  tenant_id?: string;

  /** Created timestamp */
  created_at?: string;

  /** Source tool / connector */
  source_tool?: string;

  /** Source ID in originating tool */
  source_id?: string;

  // ── First-Class Operational Business Fields (Never trapped in metadata) ──

  // Communication (Email)
  sender_name?: string;
  sender_email?: string;
  recipient_emails?: string[];
  cc_emails?: string[];
  subject?: string;
  preview?: string;
  body?: string;
  attachments?: unknown[];

  // Communication (Chat / Messaging)
  user_name?: string;
  user_email?: string;
  channel_name?: string;
  content?: string;
  reactions?: unknown[];

  // Sales / CRM / Accounts
  company_name?: string;
  domain?: string;
  industry?: string;
  health_score?: number;
  health_band?: string;
  risk_tier?: string;
  arr?: number;
  mrr?: number;
  deal_name?: string;
  amount?: number;
  currency?: string;
  stage?: string;
  probability?: number;
  expected_close_date?: string;

  // Work Management / Tasks / Issues
  priority?: string;
  due_date?: string;
  assignee?: string;

  // Finance & Billing
  invoice_number?: string;
  amount_cents?: number;
  due_at?: string;
  paid_at?: string;
  line_items?: unknown[];

  // Dimensions & Metric Values
  target_value?: number;
  current_value?: number;
  unit?: string;
  score?: number;
  severity?: string;
  sla_due_at?: string;
  progress_pct?: number;
}

/**
 * View model for entity provenance.
 * Derived from SpineEvidenceRef array.
 */
export interface EntityProvenance {
  /** Source system that provided this entity */
  source_tool_id: string;

  /** Display name of the source */
  source_tool_name: string;

  /** Original ID in the source system */
  raw_id: string;

  /** When the entity was last synced */
  synced_at: string;

  /** Confidence in the entity data */
  confidence: number;
}

/**
 * View model for entity relationships.
 * Derived from RelationshipWrite via projection mapping.
 */
export interface EntityRelationship {
  /** Source entity ID */
  source_entity_id: string;

  /** Source entity type */
  source_entity_type: string;

  /** Target entity ID */
  target_entity_id: string;

  /** Target entity type */
  target_entity_type: string;

  /** Relationship type */
  relationship_type: string;

  /** Confidence/strength (0-1) */
  strength: number;

  /** When the relationship was created */
  created_at: string;
}

// ─── Knowledge & Memory (from IQ Hub) ────────────────────────────────

export interface TopicSummary {
  id: string;
  topic_slug: string;
  topic_name: string;
  summary: string;
  key_decisions: string[];
  edge_cases: string[];
  open_questions: string[];
  terminology: Record<string, string>;
  conversation_count: number;
  embedding: number[];
  created_at: string;
  updated_at: string;
}

export interface Learning {
  id: string;
  topic: string;
  pattern: string;
  confidence: number;
  success_count: number;
  failure_count: number;
  conversation_ids: string[];
  embedding: number[];
  created_at: string;
  updated_at: string;
}

export interface Conversation {
  id: string;
  session_id: string;
  user_message: string;
  ai_response: string;
  ai_provider: string;
  topics: string[];
  embedding: number[];
  created_at: string;
}

// ─── Business Context (Semantic Foundation) ──────────────────────────

/** Explicit absence/readiness for factual business values in projections. */
export type BusinessValueState =
  | "available"
  | "unavailable"
  | "stale"
  | "source_required"
  | "not_hydrated"
  | "invalid"
  | "conflict"
  | "unknown";

export type KpiEvaluationStatus =
  | "on_track"
  | "at_risk"
  | "off_track"
  | "achieved"
  | "breached"
  | "unknown";

export type KpiEvaluationDirection =
  | "higher_is_better"
  | "lower_is_better"
  | "target_range"
  | "exact_target"
  | "boolean_state";

export interface BusinessProvenance {
  source: "persisted" | "derived" | "template_definition";
  source_id?: string;
  derived_from?: string;
  evidence?: string;
}

export interface BusinessObjective {
  id: string;
  tenant_id: string;
  name: string;
  description?: string;
  target_value?: number;
  current_value?: number;
  unit?: string;
  target_date?: string;
  status: "active" | "completed" | "at_risk" | "paused";
  owner_id?: string;
  department?: string;
  priority: "critical" | "high" | "medium" | "low";
  created_at?: string;
  updated_at?: string;
  value_state?: BusinessValueState;
  provenance?: BusinessProvenance;
}

export interface BusinessGoal {
  id: string;
  objective_id: string;
  tenant_id: string;
  name: string;
  description?: string;
  target_value: number | null;
  current_value: number | null;
  unit?: string;
  target_date?: string;
  status: "on_track" | "at_risk" | "off_track" | "achieved" | "unknown";
  created_at?: string;
  updated_at?: string;
  value_state?: BusinessValueState;
  provenance?: BusinessProvenance;
}

export interface BusinessKPI {
  id: string;
  goal_id: string;
  tenant_id: string;
  name: string;
  metric_key?: string;
  target_value: number | null;
  current_value: number | null;
  unit?: string;
  trend: "up" | "down" | "flat";
  entity_id: string;
  entity_type: string;
  last_measured_at: string | null;
  created_at?: string;
  updated_at?: string;
  value_state: BusinessValueState;
  evaluation_status: KpiEvaluationStatus;
  evaluation_direction?: KpiEvaluationDirection;
  provenance?: BusinessProvenance;
  freshness_state?: BusinessValueState;
}

// ─── Signals & Intelligence ──────────────────────────────────────────

export interface Signal {
  id: string;
  type: string;
  severity: "critical" | "high" | "medium" | "low";
  entity_id: string;
  entity_type: string;
  title: string;
  description: string;
  data: Record<string, unknown>;
  created_at: string;
  acknowledged: boolean;
}

export interface Proposal {
  id: string;
  type: string;
  title: string;
  description: string;
  status: "pending" | "approved" | "rejected" | "executed";
  data: Record<string, unknown>;
  created_at: string;
  decided_at?: string;
  decided_by?: string;
}

// ─── Capabilities & Governance ───────────────────────────────────────

export interface Capability {
  id: string;
  label: string;
  description: string;
  category: string;
  requires_approval: boolean;
  approval_policy?: string;
  enabled: boolean;
}

/**
 * Projected governance state for one capability on the Workbench surface.
 *
 * `action` reuses the canonical Governance vocabulary. This is a projection for
 * display, never an authorization — execution still requires a Governance
 * decision issued against an immutable execution plan.
 */
export interface GovernanceStateProjection {
  action: GovernanceDecisionOutcome;
  reason: string;
  required_approvers?: string[];
  policy_reference: string;
}

// ─── Workbench Composition Types ─────────────────────────────────────

/**
 * The Shared Workbench — the primary product abstraction.
 * Composed by the Projection Engine from the Adaptive Spine.
 * Consumed by both Human User and Twin.
 */
export interface SharedWorkbench {
  // Core identity
  tenant_id: string;
  workspace_id: string;
  projection_id: string;
  department: string;
  domain: string;

  // Operational surface
  entities: Record<string, SpineEntity[]>; // entity_type -> entities, JSON-safe
  relationships: EntityRelationship[];

  // Operational context
  tasks: SpineEntity[];
  signals: Signal[];
  proposals: Proposal[];

  // Knowledge & memory (IQ Hub)
  topic_summaries: TopicSummary[];
  learnings: Learning[];
  recent_conversations: Conversation[];

  // Business Context (Semantic Foundation — drives priority, ranking, decisions)
  business_objectives: BusinessObjective[];
  business_goals: BusinessGoal[];
  business_kpis: BusinessKPI[];
  current_priorities: string[]; // Derived from objectives/goals/KPIs

  // Capabilities & governance
  capabilities: Capability[];
  governance: GovernanceStateProjection[];

  // Metadata
  composed_at: string;
  composed_by: "projection-engine";
  projection_version: string;
}

/**
 * Department-specific view of the Shared Workbench.
 * The Projection Engine produces one per department.
 */
export interface DepartmentWorkbench extends SharedWorkbench {
  department: string;
  domain: string;
  resource_types: string[]; // from DOMAIN_RESOURCE_TYPES
  priority_signals: Signal[];
  key_metrics: Record<string, number>;
  readiness: DepartmentReadiness;
}

export interface DepartmentReadiness {
  department: string;
  label: string;
  overall_state: "off" | "adding" | "seeded" | "live";
  overall_score: number;
  buckets: ReadinessBucket[];
}

export interface ReadinessBucket {
  capability: string;
  state: "off" | "adding" | "seeded" | "live";
  label: string;
  coverage: number;
  completeness: number;
  freshness: number;
  confidence: number;
  score: number;
}

// ─── Projection Engine Request/Response ───────────────────────────────

export interface ProjectionRequest {
  tenant_id: string;
  department: string;
  user_id?: string; // for permission filtering
  include?: ProjectionIncludes;
  options?: ProjectionOptions;
}

export interface ProjectionIncludes {
  entities?: boolean;
  relationships?: boolean;
  knowledge?: boolean;
  signals?: boolean;
  capabilities?: boolean;
  governance?: boolean;
}

export interface ProjectionOptions {
  entity_limit?: number;
  signal_severity?: SignalSeverity[];
  knowledge_topics?: string[];
  freshness_threshold_hours?: number;
}

export type SignalSeverity = "critical" | "high" | "medium" | "low";

export interface ProjectionResponse {
  workbench: DepartmentWorkbench;
  metadata: ProjectionMetadata;
}

export interface ProjectionMetadata {
  composed_at: string;
  projection_version: string;
  source_tenants: string[];
  entity_counts: Record<string, number>;
  signal_counts: Record<string, number>;
  knowledge_topics: number;
  compose_duration_ms: number;
  cache_hits: string[];
  cache_misses: string[];
}

// ─── Assembler/Resolver/Enricher Interfaces ───────────────────────────

export interface EntityAssembler {
  assemble(request: ProjectionRequest): Promise<SpineEntity[]>;
}

export interface RelationshipResolver {
  resolve(entities: SpineEntity[], request: ProjectionRequest): Promise<EntityRelationship[]>;
}

export interface KnowledgeEnricher {
  enrich(
    entities: SpineEntity[],
    request: ProjectionRequest
  ): Promise<{
    topic_summaries: TopicSummary[];
    learnings: Learning[];
    conversations: Conversation[];
  }>;
}

export interface SignalEnricher {
  enrich(entities: SpineEntity[], request: ProjectionRequest): Promise<Signal[]>;
}

export interface CapabilityResolver {
  resolve(request: ProjectionRequest): Promise<Capability[]>;
}

export interface GovernanceEvaluator {
  evaluate(
    capabilities: Capability[],
    request: ProjectionRequest
  ): Promise<GovernanceStateProjection[]>;
}

export interface ReadinessCalculator {
  calculate(
    entities: SpineEntity[],
    signals: Signal[],
    request: ProjectionRequest
  ): Promise<DepartmentReadiness>;
}

// ─── Spine Fabric Mapping Functions ──────────────────────────────────

/**
 * Map a canonical Spine entity to a view model.
 *
 * This is the bridge between Spine Fabric storage models and Projection Engine
 * view models. The Projection Engine never reads directly from storage — it
 * always goes through this mapping layer.
 */
export function mapSpineEntityToView(entity: CanonicalEntityEnvelope): SpineEntity {
  const payload = (entity.payload || {}) as Record<string, any>;

  return {
    id: entity.canonical_id,
    entity_type: entity.entity_type,
    tenant_id: entity.tenant_id,
    source_tool: (payload.source_tool as string) || (payload.source as string) || "canonical-spine",
    source_id: (payload.source_id as string) || entity.canonical_id,
    created_at: entity.metadata?.created_at || entity.valid_from || new Date().toISOString(),
    name:
      (payload.name as string) ||
      (payload.Name as string) ||
      (payload.title as string) ||
      (payload.Title as string) ||
      (payload.subject as string) ||
      (payload.deal_name as string) ||
      (payload.company_name as string) ||
      entity.canonical_id,
    status: (payload.status as string) || "unknown",
    metadata: payload,
    updated_at: entity.metadata.updated_at,
    provenance: mapEvidenceRefsToProvenance(entity.evidence_refs),

    // Email
    sender_name: payload.sender_name,
    sender_email: payload.sender_email,
    recipient_emails: payload.recipient_emails,
    cc_emails: payload.cc_emails,
    subject: payload.subject || payload.title,
    preview: payload.preview,
    body: payload.body,
    attachments: payload.attachments,

    // Chat
    user_name: payload.user_name,
    user_email: payload.user_email,
    channel_name: payload.channel_name,
    content: payload.content,
    reactions: payload.reactions,

    // CRM / Accounts
    company_name: payload.company_name || payload.name,
    domain: payload.domain,
    industry: payload.industry,
    health_score: payload.health_score,
    health_band: payload.health_band,
    risk_tier: payload.risk_tier,
    arr: payload.arr,
    mrr: payload.mrr,
    deal_name: payload.deal_name || payload.name,
    amount: payload.amount ?? payload.amount_usd ?? payload.value,
    currency: payload.currency,
    stage: payload.stage,
    probability: payload.probability,
    expected_close_date: payload.expected_close_date || payload.close_date,

    // Tasks
    priority: payload.priority,
    due_date: payload.due_date,
    assignee: payload.assignee,

    // Invoices / Billing
    invoice_number: payload.invoice_number,
    amount_cents: payload.amount_cents,
    due_at: payload.due_at,
    paid_at: payload.paid_at,
    line_items: payload.line_items,

    // Metrics / Dimensions
    target_value: payload.target_value,
    current_value: payload.current_value,
    unit: payload.unit,
    score: payload.score,
    severity: payload.severity,
    sla_due_at: payload.sla_due_at,
    progress_pct: payload.progress_pct,
  };
}

/**
 * Map evidence refs to a provenance view model.
 *
 * Takes the first (highest confidence) evidence ref and maps it to the view model.
 * If no evidence refs exist, returns a default provenance.
 */
function mapEvidenceRefsToProvenance(evidenceRefs: SpineEvidenceRef[]): EntityProvenance {
  if (evidenceRefs.length === 0) {
    return {
      source_tool_id: "unknown",
      source_tool_name: "Unknown Source",
      raw_id: "",
      synced_at: new Date().toISOString(),
      confidence: 0,
    };
  }

  // Sort by confidence descending and take the first
  const sorted = [...evidenceRefs].sort((a, b) => b.confidence - a.confidence);
  const primary = sorted[0];

  return {
    source_tool_id: primary.source_connector,
    source_tool_name: primary.source_connector,
    raw_id: primary.source_field,
    synced_at: primary.observed_at,
    confidence: primary.confidence,
  };
}

/**
 * Map a canonical Spine relationship to a view model.
 */
export function mapSpineRelationshipToView(
  relationship: RelationshipWrite,
  sourceEntityType: RootConcept,
  targetEntityType: RootConcept
): EntityRelationship {
  return {
    source_entity_id: relationship.source_id,
    source_entity_type: sourceEntityType,
    target_entity_id: relationship.target_id,
    target_entity_type: targetEntityType,
    relationship_type: relationship.relationship_type,
    strength: 1.0, // Default confidence
    created_at: relationship.valid_from,
  };
}

/**
 * Map multiple Spine entities to view models.
 */
export function mapSpineEntitiesToView(entities: CanonicalEntityEnvelope[]): SpineEntity[] {
  return entities.map(mapSpineEntityToView);
}

/**
 * Map multiple Spine relationships to view models.
 */
export function mapSpineRelationshipsToView(
  relationships: RelationshipWrite[],
  entityTypes: Map<string, RootConcept>
): EntityRelationship[] {
  return relationships.map((rel) => {
    const sourceType = entityTypes.get(rel.source_id) || ("entity" as RootConcept);
    const targetType = entityTypes.get(rel.target_id) || ("entity" as RootConcept);
    return mapSpineRelationshipToView(rel, sourceType, targetType);
  });
}
