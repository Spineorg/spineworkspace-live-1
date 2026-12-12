// ═══════════════════════════════════════════════════════════════════════════════

import type { ResolvedProjectionProfile } from "@spineworkspace/workbench-config";
// Canonical business-context types live in ./types/index.ts (canonical module);
// re-exported here because consumers resolve "../types" to THIS file.
import type { BusinessObjective, BusinessGoal, BusinessKPI } from "./types/index";
export type { BusinessObjective, BusinessGoal, BusinessKPI };
// Projection Engine — Canonical Type Contracts
//
// This file defines the SOLE contract between the Projection Engine and all
// consumers. No package except the Projection Engine produces these shapes.
//
// Ownership: packages/projection-engine
// Consumers: gateway (BFF), twin-runtime, capability-fabric, web (via BFF)
// Prohibited: No consumer may construct SharedWorkbench directly.
// ═══════════════════════════════════════════════════════════════════════════════

// ─── Projection Request ──────────────────────────────────────────────────────

export interface ProjectionRequest {
  tenantId: string;
  workspaceId: string;
  principalId: string;
  hostname: string;
  roleIds: string[];
  departmentIds: string[];
  industryId: string | null;
  activeEntityId: string | null;
  activeWorkId: string | null;
  policySnapshotId: string;
  requestedViewPath: string;
}

/** Compatibility input for existing data-composition callers during migration. */
export interface LegacyProjectionRequest {
  tenant_id: string;
  workspace_id?: string;
  user_id?: string;
  department: string;
  domain?: string;
  include?: {
    entities?: boolean;
    relationships?: boolean;
    knowledge?: boolean;
    signals?: boolean;
    capabilities?: boolean;
    governance?: boolean;
    readiness?: boolean;
    timeline?: boolean;
    memory?: boolean;
    actions?: boolean;
    twinContext?: boolean;
  };
  options?: {
    entity_limit?: number;
    signal_severity_filter?: string[];
    capability_filter?: string[];
    readiness_detail?: "summary" | "detailed";
    as_of?: string; // ISO timestamp for point-in-time projection
  };
  entityId?: string; // for entity360
}

export type ProjectionEngineRequest = ProjectionRequest | LegacyProjectionRequest;

// ─── Shared Workbench (Canonical Output) ─────────────────────────────────────
//
// The SharedWorkbench is the single composition output of the Projection Engine.
// Everything downstream consumes this shape.
//
// Rule: No package except the Projection Engine produces a SharedWorkbench.

export interface SharedWorkbench {
  // Identity
  workspace_id: string;
  tenant_id: string;
  /** Adaptive projection authority identifier, distinct from legacy department. */
  projection_id: string;
  department: string;
  domain: string;
  user?: WorkbenchUser;
  /** Server-composed adaptive profile; consumers render it but never construct it. */
  profile: ResolvedProjectionProfile;

  // Canonical Spine State (read-only projection)
  /** Explicit JSON transport shape: entity_type -> authorized entities. */
  entities: Record<string, SpineEntity[]>;
  /** Work/task items extracted from the same bounded entity set. */
  tasks: SpineEntity[];

  // Business Context (Semantic Foundation — drives priority, ranking, decisions)
  business_objectives: BusinessObjective[];
  business_goals: BusinessGoal[];
  business_kpis: BusinessKPI[];
  current_priorities: string[];

  relationships: Relationship[];
  timeline: TimelineEvent[];

  // Intelligence Layer (derived, never canonical)
  memory: MemoryRecord[];
  knowledge: KnowledgeContext;
  signals: Signal[];

  // Capability Layer
  capabilities: Capability[];
  governance: GovernanceStateProjection[];
  actions: AvailableAction[];

  // Twin Context
  twinContext: TwinContext;

  // Operational Readiness
  readiness: ReadinessReport;

  // Provenance
  provenance: WorkbenchProvenance;

  // Composition metadata
  composed_at: string;
  composed_by: string;
  projection_version: string;
}

// ─── Workbench User ──────────────────────────────────────────────────────────

export interface WorkbenchUser {
  user_id: string;
  name: string;
  email: string;
  role: string;
  avatar_url?: string;
}

// ─── Spine Entity (Canonical Operational Truth) ──────────────────────────────

export interface SpineEntity {
  id: string;
  entity_type: string;
  name: string;
  status?: string;
  metadata: Record<string, any>;
  source_tool?: string;
  source_id?: string;
  tenant_id: string;
  created_at: string;
  updated_at: string;
  provenance?: EntityProvenance;

  // Canonical KPI & Business Context dimensions (§11.1a)
  target_value?: number;
  current_value?: number;
  unit?: string;
  measured_at?: string;
  value?: number;
  probability?: number;
  stage?: string;
  target_date?: string;
  amount?: number;
  currency?: string;
  financial_status?: string;
  effective_date?: string;
  health_score?: number;
  annual_value?: number;
  score?: number;
  severity?: string;
  sla_due_at?: string;
  progress_pct?: number;

  // ── First-Class Operational Business Fields ──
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
  health_band?: string;
  risk_tier?: string;
  arr?: number;
  mrr?: number;
  deal_name?: string;
  expected_close_date?: string;

  // Work Management / Tasks
  priority?: string;
  due_date?: string;
  assignee?: string;

  // Finance & Billing
  invoice_number?: string;
  amount_cents?: number;
  due_at?: string;
  paid_at?: string;
  line_items?: unknown[];
}

export interface EntityProvenance {
  source_tool_id: string;
  source_tool_name: string;
  raw_id: string;
  synced_at: string;
  confidence: number;
}

// ─── Relationship Graph ──────────────────────────────────────────────────────

export interface Relationship {
  source_entity_id: string;
  target_entity_id: string;
  relationship_type: string;
  strength: number; // 0-1
  source: "spine" | "knowledge" | "signal" | "manual";
  metadata?: Record<string, any>;
}

// ─── Timeline ────────────────────────────────────────────────────────────────

export interface TimelineEvent {
  id: string;
  type: string;
  title: string;
  description?: string;
  entity_id?: string;
  entity_type?: string;
  actor?: string;
  timestamp: string;
  metadata?: Record<string, any>;
}

// ─── Memory (Derived, Ephemeral) ─────────────────────────────────────────────
//
// Memory is written by the Intelligence Agent, not by the Loader.
// Memory is derived context, never canonical operational state.

export interface MemoryRecord {
  id: string;
  type: "conversation" | "learning" | "pattern" | "insight" | "decision";
  topic: string;
  content: string;
  confidence: number;
  source_entities: string[];
  created_at: string;
  last_validated: string;
}

// ─── Knowledge Context (IQ Hub) ──────────────────────────────────────────────
//
// Knowledge is assembled by the IQ Hub from the Knowledge Fabric.
// It is derived intelligence, never canonical operational state.

export interface KnowledgeContext {
  topic_summaries: TopicSummary[];
  learnings: Learning[];
  recent_conversations: Conversation[];
  embeddings_available: boolean;
}

export interface TopicSummary {
  id: string;
  topic: string;
  summary: string;
  confidence: number;
  source_entities: string[];
  related_topics: string[];
  last_updated: string;
  conversation_count: number;
}

export interface Learning {
  id: string;
  topic: string;
  pattern: string;
  confidence: number;
  evidence_count: number;
  source_entities: string[];
  last_validated: string;
}

export interface Conversation {
  id: string;
  topic: string;
  participants: string[];
  summary: string;
  key_decisions: string[];
  action_items: string[];
  timestamp: string;
  source: string;
}

// ─── Signals (Intelligence) ──────────────────────────────────────────────────

export interface Signal {
  id: string;
  entity_id: string;
  entity_type: string;
  category: string;
  severity: "critical" | "high" | "medium" | "low";
  title: string;
  description: string;
  source: string;
  timestamp: string;
  metadata?: Record<string, any>;
  actions?: SignalAction[];
  read?: boolean;
  // Wire-contract fields required by the authorized projection envelope
  // (apps/web/lib/projection-runtime-contract). Canonical KPI signals carry
  // these alongside the internal fields above.
  type?: string;
  data?: Record<string, unknown>;
  created_at?: string;
  acknowledged?: boolean;
}

export interface SignalAction {
  type: "acknowledge" | "dismiss" | "investigate" | "delegate" | "create_task";
  label: string;
  payload?: Record<string, any>;
}

// ─── Capabilities ────────────────────────────────────────────────────────────
//
// Capabilities are resolved by the Projection Engine from the Capability Fabric.
// They represent what the workspace CAN do, not what it HAS done.

export interface Capability {
  id: string;
  name: string;
  description: string;
  category: string;
  status: "available" | "configured" | "active" | "degraded" | "unavailable";
  required_connectors: string[];
  connected_connectors: string[];
  metadata?: Record<string, any>;
}

// ─── Governance ──────────────────────────────────────────────────────────────
//
// The Projection Engine projects governance *state* so the Workbench can show
// which actions are open and which need approval. It does not decide anything:
// the binding decision is made by the Governance service against an immutable
// execution plan, and this projection reuses that canonical vocabulary rather
// than defining one of its own.

import type { GovernanceStateProjection } from "./evaluators/governance-evaluator";

export type { GovernanceStateProjection };

// ─── Available Actions ───────────────────────────────────────────────────────
//
// Actions are the executable operations available on the Workbench.
// They are derived from capabilities + governance, not stored.

export interface AvailableAction {
  id: string;
  capability_id: string;
  label: string;
  description: string;
  type: "button" | "menu" | "inline" | "bulk";
  requires_approval: boolean;
  parameters?: ActionParameter[];
  metadata?: Record<string, any>;
}

export interface ActionParameter {
  name: string;
  type: "string" | "number" | "boolean" | "select";
  label: string;
  required: boolean;
  options?: string[];
  default?: any;
}

// ─── Twin Context ────────────────────────────────────────────────────────────
//
// TwinContext is what the Twin Runtime consumes.
// It is a projection of the SharedWorkbench filtered for AI reasoning.

export interface TwinContext {
  department: string;
  domain: string;
  entities: SpineEntity[];
  relationships: Relationship[];
  signals: Signal[];
  memory: MemoryRecord[];
  knowledge: KnowledgeContext;
  recent_proposals: Proposal[];
  active_capabilities: Capability[];
  governance_summary: GovernanceStateProjection[];

  // Business Context (Semantic Foundation for AI reasoning)
  business_objectives: BusinessObjective[];
  business_goals: BusinessGoal[];
  business_kpis: BusinessKPI[];
  current_priorities: string[];
}

// ─── Proposals ───────────────────────────────────────────────────────────────

export interface Proposal {
  id: string;
  type: string;
  title: string;
  description: string;
  status: "pending" | "approved" | "rejected" | "expired";
  created_by: string;
  created_at: string;
  expires_at?: string;
  metadata?: Record<string, any>;
  actions?: ProposalAction[];
}

export interface ProposalAction {
  type: "approve" | "reject" | "modify";
  label: string;
  payload?: Record<string, any>;
}

// ─── Readiness ───────────────────────────────────────────────────────────────

export interface ReadinessReport {
  department: string;
  overall_score: number;
  overall_state: "off" | "adding" | "seeded" | "live";
  buckets: ReadinessBucket[];
  calculated_at: string;
}

export interface ReadinessBucket {
  capability: string;
  state: "off" | "adding" | "seeded" | "live";
  score: number;
  coverage: number;
  completeness: number;
  freshness: number;
  confidence: number;
  blockers: string[];
}

// ─── Workbench Provenance ────────────────────────────────────────────────────
//
// Provenance tracks where every piece of data came from.
// This is critical for audit and trust.

export interface WorkbenchProvenance {
  spine_read_at: string;
  knowledge_read_at: string;
  signals_read_at: string;
  composed_at: string;
  projection_version: string;
  source_tenants: string[];
  entity_counts: Record<string, number>;
  signal_counts: Record<string, number>;
  knowledge_topics: number;
  compose_duration_ms: number;
  cache_hits: string[];
  cache_misses: string[];
  /** Substrate that served the entity read: pipeline | hyperdrive | neon-http | d1 | none. */
  spine_read_path?: string;
}

// ─── Projection Response ─────────────────────────────────────────────────────

export interface ProjectionResponse {
  workbench: SharedWorkbench;
  metadata: WorkbenchProvenance;
}

// ─── Projection Metadata ─────────────────────────────────────────────────────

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

// ─── Canonical Spine Fabric mapping functions ─────────────────────────────────
//
// CanonicalEntityEnvelope → view-model mapping lives in ./types/index.ts, but
// "../types" imports resolve to THIS file (types.ts shadows types/ in module
// resolution). Commit b45ee839 added the functions only to the directory module,
// so EntityAssembler hit "mapSpineEntitiesToView is not a function" at runtime
// and its catch-block failed closed to an empty entity list.
export {
  mapSpineEntityToView,
  mapSpineEntitiesToView,
  mapSpineRelationshipToView,
  mapSpineRelationshipsToView,
} from "./types/index";
