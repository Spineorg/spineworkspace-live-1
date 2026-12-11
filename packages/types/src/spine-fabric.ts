/**
 * SPINE FABRIC CONTRACTS
 *
 * The platform fabric that creates, maintains, connects, governs, and serves
 * the Business Contextual Spine.
 *
 * This file is the single source of truth for all Spine Fabric contracts.
 * It defines the semantic layer, entity layer, relationship layer, temporal layer,
 * provenance layer, event layer, and governance layer.
 *
 * ARCHITECTURAL PRINCIPLE:
 *   Spine Fabric = the machinery + contracts + storage abstractions + semantic layer
 *   that maintain the Business Contextual Spine.
 *
 *   D1 can implement part of the Fabric. It cannot define the Fabric.
 *   Neon/Postgres can implement part of the Fabric. It cannot define the Fabric.
 *
 * FROZEN CONTRACTS:
 *   - 16 Root Concepts (never changes)
 *   - 7 Operational Primitives (never changes)
 *   - Canonical Entity Envelope (never changes)
 *   - Relationship Type Union (never changes)
 *   - Timeline Event Types (never changes)
 *
 * ADAPTIVE CONTRACTS (per tenant):
 *   - Entity Definitions
 *   - Connector Mappings
 *   - Governance Policies
 *   - Memory Strategies
 *   - Projections
 *   - AI Context
 *   - Workbench Views
 *
 * @packageDocumentation
 * @version 2.0.0
 * @frozen This contract is frozen. Changes require version bump and roadmap update.
 */

// ============================================================================
// 16 ROOT CONCEPTS (FROZEN)
// ============================================================================

/**
 * The 16 canonical business entity types.
 *
 * These are the only entity types that may exist in the Spine.
 * All source-specific entities (Salesforce Account, HubSpot Deal, etc.)
 * are mapped to these root concepts by the Pipeline.
 *
 * FROZEN: This list never changes. New business concepts must be expressed
 * through these 16 root types via operational definitions.
 */
export type RootConcept =
  // Business entities
  | "organization" // org_ - Legal entity, company, business unit
  | "workspace" // wsp_ - Bounded context for collaboration
  | "person" // usr_ - First-class human participant
  | "team" // team_ - Durable grouping of people
  | "process" // proc_ - Repeatable capability or workflow
  | "project" // prj_ - Temporary initiative with goals
  | "objective" // obj_ - Measurable goal or target
  | "outcome" // out_ - Evidence-verified result
  | "asset" // ast_ - Durable resource (document, file, record)
  | "knowledge" // knw_ - Curated institutional memory
  | "decision" // dec_ - Governance-approved choice
  | "policy" // pol_ - Declarative rule or constraint
  | "capability" // cap_ - Declarable action or operation
  | "signal" // sig_ - Derived delta with score
  | "memory" // mem_ - Captured observation with lifecycle
  | "conversation"; // conv_ - Twin-User dialog or communication

/**
 * Prefix for each root concept.
 * Used in canonical IDs: {prefix}{uuid}
 */
export const ROOT_CONCEPT_PREFIXES: Record<RootConcept, string> = {
  organization: "org_",
  workspace: "wsp_",
  person: "usr_",
  team: "team_",
  process: "proc_",
  project: "prj_",
  objective: "obj_",
  outcome: "out_",
  asset: "ast_",
  knowledge: "knw_",
  decision: "dec_",
  policy: "pol_",
  capability: "cap_",
  signal: "sig_",
  memory: "mem_",
  conversation: "conv_",
};

// ============================================================================
// 7 OPERATIONAL PRIMITIVES (FROZEN)
// ============================================================================

/**
 * The 7 operational primitives that support the 16 root concepts.
 *
 * These are infrastructure-level entities that enable the Spine to function.
 * They are not business entities themselves, but support business entity management.
 *
 * FROZEN: This list never changes.
 */
export type OperationalPrimitive =
  | "tenant" // tnt_ - Multi-tenant isolation boundary
  | "entity" // ent_ - Generic entity wrapper
  | "relationship" // rel_ - Directed edge between entities
  | "timeline" // tl_ - Immutable audit trail
  | "activity" // act_ - Operational work item
  | "evidence" // evd_ - Supporting artifact or lineage
  | "provenance"; // prov_ - Source tracking and field lineage

/**
 * Prefix for each operational primitive.
 */
export const OPERATIONAL_PRIMITIVE_PREFIXES: Record<OperationalPrimitive, string> = {
  tenant: "tnt_",
  entity: "ent_",
  relationship: "rel_",
  timeline: "tl_",
  activity: "act_",
  evidence: "evd_",
  provenance: "prov_",
};

// ============================================================================
// CANONICAL ENTITY ENVELOPE (FROZEN)
// ============================================================================

/**
 * The canonical entity envelope that every Spine entity must conform to.
 *
 * This is the base shape. Entity-specific fields are stored in the `payload` field.
 *
 * FROZEN: The envelope shape never changes. New fields must be added to `payload`.
 */
export interface CanonicalEntityEnvelope {
  /** Canonical stable ID (never changes) */
  readonly canonical_id: string;

  /** Entity type (one of the 16 root concepts) */
  readonly entity_type: RootConcept;

  /** Tenant ID for multi-tenant isolation */
  readonly tenant_id: string;

  /** Current version number (monotonically increasing) */
  readonly version: number;

  /** When this version became valid */
  readonly valid_from: string;

  /** When this version was invalidated (null = current) */
  readonly valid_until: string | null;

  /** Entity-specific business data */
  readonly payload: Record<string, unknown>;

  /** Per-field provenance (source system, field, confidence) */
  readonly evidence_refs: SpineEvidenceRef[];

  /** Entity-level permissions and capabilities */
  readonly permissions: EntityPermissions;

  /** Metadata about the entity (tags, labels, custom attributes) */
  readonly metadata: EntityMetadata;
}

/**
 * Evidence reference for provenance tracking.
 */
export interface SpineEvidenceRef {
  /** Source system that provided this data */
  readonly source_connector: string;

  /** Original field name in the source system */
  readonly source_field: string;

  /** Canonical field name in the Spine */
  readonly canonical_field: string;

  /** Confidence score (0-1) */
  readonly confidence: number;

  /** When this evidence was observed */
  readonly observed_at: string;

  /** Transformations applied to the source field */
  readonly transforms: string[];
}

/**
 * Entity-level permissions and capabilities.
 */
export interface EntityPermissions {
  /** Who can read this entity */
  readonly readers: Permission[];

  /** Who can update this entity */
  readonly writers: Permission[];

  /** Who can delete this entity */
  readonly deleters: Permission[];

  /** Capabilities that can be invoked on this entity */
  readonly capabilities: string[];
}

/**
 * Permission definition.
 */
export interface Permission {
  /** Principal type (user, team, role, etc.) */
  readonly principal_type: "user" | "team" | "role" | "all";

  /** Principal ID (or '*' for all) */
  readonly principal_id: string;

  /** Permission level */
  readonly level: "read" | "write" | "admin";
}

/**
 * Entity metadata.
 */
export interface EntityMetadata {
  /** Tags for categorization */
  readonly tags: string[];

  /** Labels for display */
  readonly labels: Record<string, string>;

  /** Custom attributes */
  readonly custom: Record<string, unknown>;

  /** When the entity was created */
  readonly created_at: string;

  /** When the entity was last updated */
  readonly updated_at: string;

  /** Who created the entity */
  readonly created_by: string;

  /** Who last updated the entity */
  readonly updated_by: string;
}

// ============================================================================
// RELATIONSHIP TYPE UNION (FROZEN)
// ============================================================================

/**
 * The canonical relationship types between entities.
 *
 * FROZEN: This list never changes. New relationship types must be expressed
 * through operational definitions.
 */
export type RelationshipType =
  // Organizational relationships
  | "parent_of" // org -> org (subsidiary)
  | "child_of" // org -> org (parent)
  | "part_of" // entity -> org (membership)
  | "works_for" // person -> org (employment)
  | "manages" // person -> person/team (management)
  | "leads" // person -> team (leadership)
  | "member_of" // person -> team (membership)

  // Work relationships
  | "owns" // person/team -> entity (ownership)
  | "responsible_for" // person/team -> entity (responsibility)
  | "assigned_to" // entity -> person (assignment)
  | "depends_on" // entity -> entity (dependency)
  | "blocks" // entity -> entity (blocker)
  | "related_to" // entity -> entity (generic relation)

  // Knowledge relationships
  | "derived_from" // entity -> entity (derivation)
  | "evidence_for" // entity -> entity (evidence)
  | "context_for" // entity -> entity (context)
  | "supersedes" // entity -> entity (replacement)

  // Communication relationships
  | "mentions" // conversation -> entity (mention)
  | "discusses" // conversation -> entity (discussion)
  | "decided_by" // decision -> person/team (decision maker)

  // Process relationships
  | "triggers" // entity -> entity (trigger)
  | "escalates_to" // entity -> person/team (escalation)
  | "notifies" // entity -> person/team (notification)
  | "requires_approval_from" // entity -> person/team (approval)

  // Temporal relationships
  | "precedes" // entity -> entity (temporal order)
  | "succeeds"; // entity -> entity (temporal order)

// ============================================================================
// TIMELINE EVENT TYPES (FROZEN)
// ============================================================================

/**
 * The canonical timeline event types.
 *
 * Every mutation to the Spine creates a timeline event.
 *
 * FROZEN: This list never changes.
 */
export type TimelineEventType =
  | "entity_created"
  | "entity_updated"
  | "entity_invalidated"
  | "relationship_created"
  | "relationship_updated"
  | "relationship_invalidated"
  | "evidence_attached"
  | "evidence_validated"
  | "decision_made"
  | "decision_reverted"
  | "work_started"
  | "work_paused"
  | "work_completed"
  | "work_failed"
  | "memory_captured"
  | "memory_promoted"
  | "memory_archived"
  | "knowledge_curated"
  | "knowledge_validated"
  | "governance_approved"
  | "governance_rejected"
  | "capability_invoked"
  | "capability_completed"
  | "capability_failed";

/**
 * Timeline event envelope.
 */
export interface TimelineEvent {
  /** Event ID */
  readonly event_id: string;

  /** Entity this event relates to */
  readonly entity_id: string;

  /** Tenant ID */
  readonly tenant_id: string;

  /** Event type */
  readonly event_type: TimelineEventType;

  /** When the event occurred */
  readonly occurred_at: string;

  /** Who caused the event */
  readonly actor_id: string;

  /** Actor type */
  readonly actor_type: "user" | "system" | "ai" | "connector";

  /** Event payload (event-specific data) */
  readonly payload: Record<string, unknown>;

  /** Evidence supporting this event */
  readonly evidence: SpineEvidenceRef[];
}

// ============================================================================
// ENTITY RESOLUTION CONTRACT
// ============================================================================

/**
 * Entity resolution mapping.
 * Maps external IDs to canonical IDs.
 */
export interface EntityResolution {
  /** Canonical ID in the Spine */
  readonly canonical_id: string;

  /** External ID from the source system */
  readonly external_id: string;

  /** Source system */
  readonly source_system: string;

  /** Entity type */
  readonly entity_type: RootConcept;

  /** Confidence in the mapping */
  readonly confidence: number;

  /** When the mapping was created */
  readonly created_at: string;

  /** When the mapping was last validated */
  readonly last_validated_at: string;
}

// ============================================================================
// PROVENANCE CONTRACT
// ============================================================================

/**
 * Field-level provenance tracking.
 * Records where each field value came from.
 */
export interface FieldProvenance {
  /** Canonical field name */
  readonly field: string;

  /** Source system */
  readonly source_system: string;

  /** Source field name */
  readonly source_field: string;

  /** When this value was observed */
  readonly observed_at: string;

  /** Confidence in the mapping */
  readonly confidence: number;

  /** Transformations applied */
  readonly transforms: string[];
}

// ============================================================================
// CANONICAL WRITE CONTRACT
// ============================================================================

/**
 * The canonical write contract for the Spine.
 *
 * Only the Pipeline may write to the Spine.
 * All writes go through this contract.
 */
export interface CanonicalWriteRequest {
  /** Entity to write */
  readonly entity: CanonicalEntityEnvelope;

  /** Relationships to create/update */
  readonly relationships: RelationshipWrite[];

  /** Timeline events to record */
  readonly events: TimelineEvent[];

  /** Entity resolutions to upsert */
  readonly resolutions: EntityResolution[];
}

/**
 * Relationship write request.
 */
export interface RelationshipWrite {
  /** Source entity ID */
  readonly source_id: string;

  /** Target entity ID */
  readonly target_id: string;

  /** Relationship type */
  readonly relationship_type: RelationshipType;

  /** Relationship metadata */
  readonly metadata: Record<string, unknown>;

  /** Temporal validity */
  readonly valid_from: string;
  readonly valid_until: string | null;
}

// ============================================================================
// CANONICAL READ CONTRACT
// ============================================================================

/**
 * The canonical read contract for the Spine.
 *
 * Projections read from this contract.
 * Twin context is derived from this contract.
 */
export interface CanonicalReadRequest {
  /** Tenant ID */
  readonly tenant_id: string;

  /** Entity types to read (optional filter) */
  readonly entity_types?: RootConcept[];

  /** Specific entity IDs (optional filter) */
  readonly entity_ids?: string[];

  /** Relationship types to traverse (optional) */
  readonly relationship_types?: RelationshipType[];

  /** Temporal point-in-time (optional, default = now) */
  readonly as_of?: string;

  /** Include invalidated entities (optional, default = false) */
  readonly include_invalidated?: boolean;

  /** Pagination */
  readonly limit?: number;
  readonly offset?: number;
}

/**
 * Canonical read response.
 */
export interface CanonicalReadResponse {
  /** Entities returned */
  readonly entities: CanonicalEntityEnvelope[];

  /** Relationships returned */
  readonly relationships: RelationshipWrite[];

  /** Timeline events returned */
  readonly events: TimelineEvent[];

  /** Total count (for pagination) */
  readonly total_count: number;

  /** Whether there are more results */
  readonly has_more: boolean;
}

// ============================================================================
// SPINE FABRIC INTERFACE
// ============================================================================

/**
 * The Spine Fabric interface.
 *
 * This is the contract that all Spine implementations must satisfy.
 * Physical storage (D1, Neon, etc.) implements this interface.
 */
export interface SpineFabric {
  // ---- Write Operations ----

  /** Write a canonical entity */
  writeEntity(request: CanonicalWriteRequest): Promise<void>;

  /** Write multiple entities atomically */
  writeEntities(requests: CanonicalWriteRequest[]): Promise<void>;

  // ---- Read Operations ----

  /** Read entities from the Spine */
  readEntities(request: CanonicalReadRequest): Promise<CanonicalReadResponse>;

  /** Read a single entity by canonical ID */
  readEntity(canonical_id: string, tenant_id: string): Promise<CanonicalEntityEnvelope | null>;

  /** Read entity history (all versions) */
  readEntityHistory(canonical_id: string, tenant_id: string): Promise<CanonicalEntityEnvelope[]>;

  /** Read entity at a specific point in time */
  readEntityAsOf(
    canonical_id: string,
    tenant_id: string,
    as_of: string
  ): Promise<CanonicalEntityEnvelope | null>;

  // ---- Relationship Operations ----

  /** Read relationships for an entity */
  readRelationships(
    entity_id: string,
    tenant_id: string,
    direction?: "outgoing" | "incoming" | "both"
  ): Promise<RelationshipWrite[]>;

  /** Read the full entity graph (entity + all relationships) */
  readEntityGraph(entity_id: string, tenant_id: string): Promise<EntityGraph>;

  // ---- Timeline Operations ----

  /** Read timeline events for an entity */
  readTimeline(entity_id: string, tenant_id: string, limit?: number): Promise<TimelineEvent[]>;

  // ---- Resolution Operations ----

  /** Resolve external ID to canonical ID */
  resolveEntity(
    external_id: string,
    source_system: string,
    tenant_id: string
  ): Promise<string | null>;

  /** Upsert entity resolution */
  upsertResolution(resolution: EntityResolution): Promise<void>;
}

/**
 * Entity graph (entity + relationships).
 */
export interface EntityGraph {
  /** The entity */
  readonly entity: CanonicalEntityEnvelope;

  /** Outgoing relationships */
  readonly outgoing: RelationshipWrite[];

  /** Incoming relationships */
  readonly incoming: RelationshipWrite[];
}

// ============================================================================
// FIELD UNIVERSE CONTRACT
// ============================================================================

/**
 * The Field Universe contract.
 *
 * Defines how fields enter the Spine Fabric.
 * This is the semantic layer that gives fields meaning.
 */
export interface FieldUniverseContract {
  /** Canonical field name */
  readonly canonical_field: string;

  /** Semantic role of the field */
  readonly role: SpineFieldRole;

  /** Entity type this field belongs to */
  readonly entity_type: RootConcept;

  /** Data type of the field */
  readonly data_type: "string" | "number" | "boolean" | "date" | "datetime" | "json";

  /** Whether this field is required */
  readonly required: boolean;

  /** Whether this field is sensitive (PII, financial, etc.) */
  readonly sensitive: boolean;

  /** Whether this field is derived (calculated from other fields) */
  readonly derived: boolean;

  /** Source fields this field is derived from (if derived) */
  readonly derived_from?: string[];

  /** Whether to track provenance for this field */
  readonly track_provenance: boolean;

  /** Whether to track temporal history for this field */
  readonly track_temporal: boolean;
}

/**
 * Field roles (semantic meanings).
 */
export type SpineFieldRole =
  | "identity" // Unique identifier
  | "classification" // Category, type, segment
  | "ownership" // Owner, assignee, creator
  | "organization" // Org, department, team
  | "contact" // Email, phone, address
  | "date" // Any date/time field
  | "monetary" // Currency amount
  | "quantity" // Numeric count or measure
  | "score" // Rating, score, probability
  | "stage" // Pipeline stage, status
  | "status" // Current state
  | "recency" // Last updated, last activity
  | "category" // Category, type, segment
  | "text" // Free text content
  | "derived" // Calculated field
  | "metric" // Business metric
  | "kpi" // Key performance indicator
  | "relationship" // Relationship to another entity
  | "evidence"; // Supporting artifact

// ============================================================================
// GOVERNANCE CONTRACT
// ============================================================================

/**
 * Governance rule for the Spine.
 *
 * Controls what can become canonical truth.
 */
export interface GovernanceRule {
  /** Rule ID */
  readonly rule_id: string;

  /** Tenant ID */
  readonly tenant_id: string;

  /** Rule name */
  readonly name: string;

  /** Rule description */
  readonly description: string;

  /** What the rule applies to */
  readonly applies_to: {
    /** Entity types */
    readonly entity_types?: RootConcept[];

    /** Relationship types */
    readonly relationship_types?: RelationshipType[];

    /** Field roles */
    readonly field_roles?: SpineFieldRole[];

    /** Source systems */
    readonly source_systems?: string[];
  };

  /** What the rule requires */
  readonly requires: {
    /** Approval from specific roles/users */
    readonly approval_from?: string[];

    /** Evidence requirements */
    readonly evidence?: string[];

    /** Confidence threshold */
    readonly min_confidence?: number;

    /** Documentation requirements */
    readonly documentation?: string[];
  };

  /** What the rule allows/blocks */
  readonly action: "require_approval" | "block" | "allow" | "flag_for_review";

  /** Priority (higher = evaluated first) */
  readonly priority: number;

  /** Whether the rule is active */
  readonly active: boolean;
}

// ============================================================================
// MEMORY CONTRACT
// ============================================================================

/**
 * Memory lifecycle states.
 *
 * Memory derives from Spine, never replaces it.
 * Memory informs truth. Memory is not truth.
 */
export type MemoryState =
  | "observed" // Just captured from Spine
  | "triaged" // Assessed for relevance
  | "promoted" // Validated and promoted to knowledge
  | "archived"; // No longer relevant

/**
 * Memory contract.
 */
export interface MemoryContract {
  /** Memory ID */
  readonly memory_id: string;

  /** Tenant ID */
  readonly tenant_id: string;

  /** Entity this memory is about */
  readonly entity_id: string;

  /** Memory content */
  readonly content: Record<string, unknown>;

  /** Lifecycle state */
  readonly state: MemoryState;

  /** Source of the memory */
  readonly source: {
    /** What triggered this memory */
    readonly trigger: "observation" | "decision" | "action" | "outcome";

    /** Entity that triggered it */
    readonly source_entity_id: string;

    /** Evidence supporting this memory */
    readonly evidence: SpineEvidenceRef[];
  };

  /** When the memory was captured */
  readonly captured_at: string;

  /** When the memory was last updated */
  readonly updated_at: string;

  /** Relevance score (0-1) */
  readonly relevance: number;

  /** Confidence in the memory */
  readonly confidence: number;
}

// ============================================================================
// PROJECTION CONTRACT
// ============================================================================

/**
 * Projection contract.
 *
 * Projections are role-specific views of the Spine.
 * Different users see different views of the same underlying organizational reality.
 */
export interface ProjectionContract {
  /** Projection ID */
  readonly projection_id: string;

  /** Tenant ID */
  readonly tenant_id: string;

  /** Role this projection is for */
  readonly role: string;

  /** Domain this projection covers */
  readonly domain: string;

  /** Entity types included in this projection */
  readonly entity_types: RootConcept[];

  /** Fields visible in this projection */
  readonly visible_fields: string[];

  /** Fields hidden in this projection */
  readonly hidden_fields: string[];

  /** Relationship types included */
  readonly relationship_types: RelationshipType[];

  /** Capabilities available in this projection */
  readonly capabilities: string[];

  /** Governance rules that apply */
  readonly governance_rules: string[];
}

// ============================================================================
// CONTINUITY CONTRACT
// ============================================================================

/**
 * Continuity contract.
 *
 * Allows humans and AI to continue work without reconstructing context.
 */
export interface ContinuityContract {
  /** Continuity session ID */
  readonly session_id: string;

  /** Tenant ID */
  readonly tenant_id: string;

  /** Participant (user or AI) */
  readonly participant_id: string;

  /** Participant type */
  readonly participant_type: "user" | "ai";

  /** Context bundle for this session */
  readonly context: {
    /** Active work items */
    readonly work: string[];

    /** Relevant entities */
    readonly entities: string[];

    /** Recent decisions */
    readonly decisions: string[];

    /** Open questions */
    readonly questions: string[];

    /** Next actions */
    readonly next_actions: string[];
  };

  /** When the session started */
  readonly started_at: string;

  /** When the session was last updated */
  readonly updated_at: string;

  /** Whether the session is active */
  readonly active: boolean;
}
