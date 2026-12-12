/**
 * Workbench intelligence contracts
 *
 * The Workbench publishes references to the work a person is doing. The
 * Continuity Bridge resolves those references against identity, authority, the
 * Spine, memory, and knowledge before returning any cognitive output. These
 * contracts deliberately contain no prompt-building fields.
 */

export const WORKBENCH_CONTEXT_EVENT_TYPES = [
  "view.opened",
  "entity.focused",
  "entity.changed",
  "field.changed",
  "work.opened",
  "work.completed",
  "meeting.opened",
  "decision.recorded",
  "evidence.attached",
  "capability.considered",
] as const;

export type ContextEventType = (typeof WORKBENCH_CONTEXT_EVENT_TYPES)[number];

/**
 * A non-authoritative observation from the Workbench. The Bridge must resolve
 * tenant, workspace, role, and authority from the authenticated session rather
 * than trusting these client references.
 */
export interface WorkbenchContextEvent {
  eventId: string;
  tenantId?: string;
  workspaceId?: string;
  userId?: string;
  department?: string;
  role?: string;
  route: string;
  viewId: string;
  contextType?: string;
  contextId?: string;
  entityType?: string;
  entityId?: string;
  workId?: string;
  eventType: ContextEventType;
  occurredAt: string;
  correlationId?: string;
  metadata?: Record<string, unknown>;
}

export interface ActiveWorkContext {
  contextId: string;
  latestEvent: WorkbenchContextEvent;
  route: string;
  viewId: string;
  entity?: { type: string; id: string; name?: string };
  work?: { id: string; state?: string };
  updatedAt: string;
}

export interface ContinuityEvidenceRef {
  id: string;
  type:
    | "ENTITY"
    | "EVENT"
    | "FIELD"
    | "DOCUMENT"
    | "MEMORY"
    | "KNOWLEDGE"
    | "DECISION"
    | "COMMITMENT"
    | "SIGNAL"
    | "POLICY";
  label?: string;
  source?: string;
  entityType?: string;
  entityId?: string;
  observedAt?: string;
  freshness?: "FRESH" | "STALE" | "UNKNOWN";
  href?: string;
}

export interface ContinuityFact {
  id: string;
  summary: string;
  state?: "OBSERVED" | "INFERRED" | "PREPARED" | "PROPOSED" | "APPROVED" | "EXECUTED";
  evidenceRefs: ContinuityEvidenceRef[];
  occurredAt?: string;
}

export interface ContinuityRelationship {
  id: string;
  type: string;
  from: { type: string; id: string };
  to: { type: string; id: string };
  label?: string;
  evidenceRefs: ContinuityEvidenceRef[];
}

export interface AuthorityContext {
  actorId: string;
  tenantId: string;
  workspaceId?: string;
  role: string;
  permissions: string[];
  approvalScopes: string[];
  policyVersion?: string;
}

export interface AvailableCapability {
  id: string;
  name: string;
  description?: string;
  requiresApproval: boolean;
  available: boolean;
  reasonUnavailable?: string;
}

/**
 * The one grounded input allowed to reach Twin cognition. A browser should only
 * receive the permission-filtered projection it needs to render the current
 * surface.
 */
export interface ContinuityBundle {
  bundleId: string;
  eventId: string;
  correlationId: string;
  generatedAt: string;
  expiresAt?: string;
  freshness: "FRESH" | "STALE" | "DEGRADED";
  degradedReasons?: string[];
  actor: {
    userId: string;
    displayName?: string;
  };
  role: string;
  department: string;
  activeContext: ActiveWorkContext;
  activeView: { id: string; route: string };
  activeWork?: { id: string; state?: string; title?: string };
  /** Governed viewer and subject context that qualifies how the active work is interpreted. */
  businessContext: Record<string, unknown>;
  canonicalState: Record<string, unknown>;
  relationships: ContinuityRelationship[];
  recentChanges: ContinuityFact[];
  timeline: ContinuityFact[];
  decisions: ContinuityFact[];
  commitments: ContinuityFact[];
  permittedMemory: ContinuityFact[];
  relevantKnowledge: ContinuityFact[];
  availableCapabilities: AvailableCapability[];
  authorityContext: AuthorityContext;
  evidenceRefs: ContinuityEvidenceRef[];
}

export const TWIN_TRIGGER_ACTIONS = [
  "NO_INFERENCE",
  "PREFETCH_CONTEXT",
  "RETRIEVE_MEMORY",
  "RUN_LIGHT_ANALYSIS",
  "INVOKE_TWIN",
] as const;

export type TwinTriggerAction = (typeof TWIN_TRIGGER_ACTIONS)[number];

export interface TwinTriggerDecision {
  decisionId: string;
  eventId: string;
  continuityBundleId?: string;
  action: TwinTriggerAction;
  reason: string;
  suppressed: boolean;
  policyVersion: string;
  expiresAt?: string;
}

export const TWIN_INTERVENTION_KINDS = [
  "NOTICE",
  "PREPARED",
  "EXPLANATION",
  "RELATED",
  "RISK",
  "OPPORTUNITY",
  "NEXT_STEP",
  "DRAFT",
  "PLAN_READY",
] as const;

export type TwinInterventionKind = (typeof TWIN_INTERVENTION_KINDS)[number];

export const TWIN_INTERVENTION_PRIORITIES = [
  "BACKGROUND",
  "INLINE",
  "PROMINENT",
  "REQUIRES_ATTENTION",
] as const;

export type TwinInterventionPriority = (typeof TWIN_INTERVENTION_PRIORITIES)[number];

/** Declarative action — the Workbench owns interaction and execution routing. */
export interface TwinInterventionAction {
  id: string;
  label: string;
  verb: "OPEN" | "ASK" | "REVIEW" | "PREPARE" | "APPROVE" | "DISMISS";
  targetRef?: string;
  requiresApproval?: boolean;
  style?: "PRIMARY" | "SECONDARY" | "QUIET";
}

export interface TwinIntervention {
  interventionId: string;
  contextRef: string;
  kind: TwinInterventionKind;
  priority: TwinInterventionPriority;
  title: string;
  summary: string;
  evidenceRefs: ContinuityEvidenceRef[];
  preparedArtifactRef?: string;
  proposalRef?: string;
  executionPlanRef?: string;
  placement: {
    surface: string;
    anchor?: string;
  };
  actions: TwinInterventionAction[];
  generatedAt: string;
  expiresAt?: string;
  confidence?: number;
  uncertainty?: string;
}

export interface WorkbenchContinuityResponse {
  continuityBundle: ContinuityBundle;
  trigger: TwinTriggerDecision;
  interventions: TwinIntervention[];
}

// ─── Governed continuity exchange ──────────────────────────────────────────

/** The only ways continuity may move between humans, tools, and agents. */
export const CONTEXT_EXCHANGE_MODES = [
  "CONTEXT_SHARE",
  "STATE_RELAY",
  "AGENT_HANDOFF",
  "ACTION_DELEGATION",
] as const;

export type ContextExchangeMode = (typeof CONTEXT_EXCHANGE_MODES)[number];

export type ContextActorType = "human" | "tool" | "agent" | "application";

export interface ContextActorRef {
  tenantId: string;
  actorId: string;
  actorType: ContextActorType;
  displayName?: string;
}

export interface ContextRef {
  type: string;
  id: string;
  route?: string;
  workspaceId?: string;
}

/**
 * A scoped projection, not a blanket tenant read. Empty arrays mean “none”,
 * never “all”; a server may only widen a request through an explicit policy.
 */
export interface ContextBoundaryScope {
  entities: Array<{ type: string; ids?: string[] }>;
  fields: Array<{ entityType: string; field: string }>;
  relationships: Array<{ type: string; from?: ContextRef; to?: ContextRef }>;
  memoryScopes: Array<"personal" | "role" | "team" | "org">;
  temporalWindow?: { from?: string; to?: string; lookbackDays?: number };
}

export interface ContextBoundaryPermissions {
  read: boolean;
  derive: boolean;
  store: boolean;
  /** Capabilities the target may request; execution still goes through governance. */
  invoke: string[];
}

/**
 * The policy-bearing boundary for every continuity exchange. A target receives
 * only the projection approved for its purpose, never unrestricted Spine or
 * another agent’s private reasoning state.
 */
export interface ContextBoundary {
  boundaryId: string;
  subject: ContextActorRef;
  source: ContextRef;
  target: ContextActorRef;
  scope: ContextBoundaryScope;
  purpose: string;
  permissions: ContextBoundaryPermissions;
  policyRefs: string[];
  createdAt: string;
  expiresAt?: string;
}

export interface ContextProjectionRequest {
  exchangeId: string;
  mode: ContextExchangeMode;
  boundary: ContextBoundary;
  requestedAt: string;
  correlationId: string;
}

export interface ContextProjection {
  exchangeId: string;
  boundaryId: string;
  mode: ContextExchangeMode;
  purpose: string;
  contextRefs: ContextRef[];
  facts: ContinuityFact[];
  evidenceRefs: ContinuityEvidenceRef[];
  capabilityRefs: string[];
  policyRefs: string[];
  generatedAt: string;
  expiresAt?: string;
  redactions?: string[];
}

/** Agent handoffs intentionally exclude scratchpads and chain-of-thought. */
export interface AgentOutcomeHandoff {
  handoffId: string;
  sourceAgentId: string;
  targetAgentId: string;
  contextRef: ContextRef;
  summary: string;
  findings: ContinuityFact[];
  evidenceRefs: ContinuityEvidenceRef[];
  openQuestions: string[];
  confidence?: number;
  boundary: ContextBoundary;
  createdAt: string;
}

/**
 * Canonical placement for an entity-bound Workbench intervention. Both the
 * Bridge and the Workbench use this registry so a grounded notice cannot be
 * produced for a surface that has no matching inline location.
 */
export const WORKBENCH_ENTITY_SURFACES = {
  lead: "leads.detail",
  opportunity: "sales.deal",
  deal: "sales.deal",
  account: "account.overview.health",
  customer: "account.overview.health",
  campaign: "campaign.performance",
  product: "product.incident",
  feature: "product.roadmap",
  release: "product.release",
  bug: "product.incident",
  invoice: "finance.invoice",
  vendor: "finance.vendor",
  contract: "finance.contract",
  ticket: "service.ticket",
  incident: "service.incident",
  student: "education.student-risk",
  assignment: "education.assignment",
  renewal: "procurement.renewal",
  system: "it.system",
  access: "it.access",
  metric: "bizops.metric",
  forecast: "revops.forecast",
  work_item: "work.item.detail",
  "work-item": "work.item.detail",
  decision: "personal.decision",
} as const;

export type WorkbenchEntitySurface =
  (typeof WORKBENCH_ENTITY_SURFACES)[keyof typeof WORKBENCH_ENTITY_SURFACES];

/** A deliberate neutral fallback for supported but non-specialized entities. */
export function workbenchSurfaceForEntity(entityType?: string): string {
  if (!entityType) return "context.overview";
  const normalized = entityType.trim().toLowerCase().replace(/\s+/g, "_");
  return (
    WORKBENCH_ENTITY_SURFACES[normalized as keyof typeof WORKBENCH_ENTITY_SURFACES] ||
    "context.overview"
  );
}
