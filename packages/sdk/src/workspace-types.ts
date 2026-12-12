/** Browser wire contracts. Domain-specific documents remain opaque until their owner publishes a schema. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type WorkbenchState = "new_workspace" | "awaiting_source" | "unpopulated" | "partially_populated" | "active" | "stale" | "degraded" | "conflicted" | "inactive";

/** GET /api/v1/entry; active tenant/workspace and grants are server-derived. */
export interface EntryResponse {
  identity: { principal_id: string; email: string | null; kind: "human" | "host"; host_adapter: string | null };
  memberships: Array<{ tenant_id: string; role: string; status: string; matched_by: "principal" | "email" }>;
  active_tenant: string | null;
  active_workspace: string | null;
  role: string | null;
  requested_domain: string | null;
  requested_domain_class: string | null;
  requested_domain_permitted: boolean | null;
  allowed_domains: string[];
  connections_count: number;
  activation_state: { activated: boolean; manifest_version: string | null } | null;
  decision: "onboard" | "resume";
  workbench_state: WorkbenchState | null;
  base_workbench: { version: string; shell_version: string; groups: unknown[]; modules: string[]; provisioned: boolean };
  continuity: { active_work_id: string | null; active_entity_id: string | null; route: string | null; updated_at: string | null } | null;
  next_actions: string[];
  onboard?: { method: string; path: string };
}

export interface WorkspaceNavigationItem {
  id: string;
  label: string;
  icon?: string;
  route: string;
  projectionId?: string;
  visibility: "visible" | "hidden" | "disabled";
  access: "read" | "operate" | "admin";
  badge?: { value: number; severity?: "info" | "warning" | "critical" };
  reasonDisabled?: string;
}

export interface WorkspaceProjectionSnapshot {
  contractVersion: string;
  snapshotId: string;
  projectionVersion: string;
  stateVersion: string;
  tenantId: string;
  workspaceId: string;
  generatedAt: string;
  expiresAt: string;
  contextHash: string;
  domains: unknown[];
  traceId: string;
}

/** The discovery handler's platform envelope, including partial/degraded results. */
export interface WorkspaceDiscoveryResponse {
  contractVersion: string;
  traceId: string;
  tenantId: string;
  workspaceId: string;
  generatedAt: string;
  freshness: string;
  state: "ready" | "partial" | "degraded" | "pending";
  errors?: Record<string, string>;
  provenance?: Record<string, unknown>;
  data: {
    navigation: Array<{ id: string; label: string; items: WorkspaceNavigationItem[] }>;
    projections: Array<{ id: string; route: string; state: string }>;
    connectors: { available: number; connected: number; degraded: number; syncRunning: number };
    connectedTools: Array<{ id: string; name: string; status: "active" | "connected"; capabilityIds: string[] }>;
    capabilities: Array<{ id: string; title: string; access: string }>;
    approvals: { pending: number; urgent: number };
    continuity: { freshness: string; lastHydratedAt?: string; contextAvailable: boolean };
    /** Owner-reported projection evidence, not inferred from the continuity timestamp. */
    projectionSnapshot: WorkspaceProjectionSnapshot;
    health: Record<"gateway" | "spine" | "integrations", "healthy" | "degraded" | "unavailable">;
  };
}

/** Projection/view selection is a request; it never grants domain access. */
export interface ProjectionQuery { projection?: string; view?: string }
export interface ProjectionEmptyState {
  state: "awaiting_context";
  requirement: "active_entity" | "active_work";
  nextActions: string[];
}
export interface ProjectionView {
  id: string; label: string; path: string; kind: string; entity: string; description: string;
  fields?: unknown[]; metrics?: unknown[]; signals?: unknown[];
}
export interface ProjectionProfile {
  status: "configured" | "invalid_view" | "forbidden_view" | "shared_surface" | "unconfigured";
  projectionId: string | null;
  emptyState?: ProjectionEmptyState;
  dimensions: {
    tenantId: string; workspaceId: string; principalId: string; hostname: string;
    roleIds: string[]; departmentIds: string[]; industryId: string | null;
    activeEntityId: string | null; activeWorkId: string | null; policySnapshotId: string;
  };
  navigation: { common: unknown[]; work: ProjectionView[]; ecosystem: unknown[]; platform: unknown[] };
  selectedView: ProjectionView | null;
  capabilities: string[];
  fieldVisibility: unknown[];
  contextLimits: unknown;
  skills: unknown[]; agents: unknown[]; workflows: unknown[]; pipelines: unknown[];
  interactionPolicy: unknown;
  workMenu?: unknown;
  sharedOwner?: string;
}
export interface ProjectionProfileResponse {
  profile: ProjectionProfile;
  workbench_state: WorkbenchState | null;
  next_actions?: string[];
}
/** The entity's domain fields and metadata are projected by the server. */
export interface ProjectedEntity {
  id: string; entity_type: string; name: string; tenant_id: string;
  status?: string; metadata: Record<string, unknown>; created_at: string; updated_at: string;
  [field: string]: unknown;
}
export interface ProjectionWorkbench {
  workspace_id: string; tenant_id: string; projection_id: string; department: string; domain: string;
  profile: ProjectionProfile;
  entities: Record<string, ProjectedEntity[]>;
  tasks: ProjectedEntity[];
  business_objectives: unknown[]; business_goals: unknown[]; business_kpis: unknown[];
  current_priorities: string[];
  relationships: unknown[]; timeline: unknown[]; memory: unknown[]; knowledge: unknown;
  signals: unknown[]; capabilities: unknown[]; governance: unknown[]; actions: unknown[];
  twinContext: unknown; readiness: unknown; provenance: unknown;
  composed_at: string; composed_by: string; projection_version: string;
}
export interface ProjectionComposeResponse {
  workbench: ProjectionWorkbench;
  metadata: unknown;
  workbench_state: WorkbenchState | null;
  next_actions?: string[];
  empty_state?: ProjectionEmptyState;
}
export interface Entity360Response {
  /** A missing entity is a 200 result with status not_found, not a fabricated entity. */
  spine: ProjectedEntity | { id: string; status: "not_found" };
  memory: unknown[];
  signals: unknown[];
  twinInsight: null;
  assembledAt: string;
}

export type ContextScope = "entity" | "relationships" | "knowledge" | "memory" | "evidence" | "capabilities" | "entity360" | "ai_output";
export interface ContextReturnState {
  route: string;
  projectionId?: string;
  selectionId?: string;
  scrollOffset?: number;
  [key: string]: JsonValue | undefined;
}
export interface ContextAssemblyIntent {
  purpose: string;
  workId?: string;
  intendedCapability?: string;
  temporalScope?: { from?: string; to?: string; lookbackDays?: number };
}
/** Only browser inputs accepted by Gateway; no tenant/principal/role fields. */
export interface ContextFetchInput extends Partial<ContextAssemblyIntent> {
  projection: { projectionId: string; viewId?: string };
  selection: { entityId: string; entityType?: string };
  requestedScopes: ContextScope[];
  relationshipDepth: number;
  returnState: ContextReturnState;
}
export type ContextAuthority = "system_of_record" | "canonical" | "derived" | "user_supplied";
export interface ContextEvidenceItem {
  evidenceId: string;
  sourceRef: string;
  observedAt: string;
  freshness: "live" | "recent" | "stale" | "historical";
  authority: ContextAuthority;
  summary?: string;
  redacted: boolean;
  role?: string;
}
export interface ContextMemoryItem {
  memoryId: string;
  summary: string;
  sourceRefs: string[];
  observedAt: string;
  confidence?: number;
  authority?: ContextAuthority;
  role?: string;
  governanceState?: "staging" | "approved";
  writeAuthority?: string;
  approvalId?: string;
  classification?: unknown;
}
export interface ActiveContextResponse {
  contextId: string;
  tenantId: string;
  principal: { principalId: string; sessionId: string; roles: string[]; permissions: string[]; workspaceId?: string };
  projection: { projectionId: string; viewId?: string; requestedScopes: ContextScope[]; relationshipTraversal: { requested: number; applied: number; maximum: number } };
  selection: { entityId: string; entityType?: string; fields: Record<string, JsonValue> };
  entityContext: unknown; entity360: unknown | null; formation: unknown;
  knowledge: {
    items: Array<{ knowledgeId: string; summary: string; sourceRefs: string[]; confidence?: number; authority?: ContextAuthority; role?: string; governanceState?: "staging" | "approved" }>;
    completeness: "none" | "partial" | "complete";
    missingSources: string[];
  };
  memory: Record<"session" | "user" | "work" | "entity" | "organization", ContextMemoryItem[]>;
  evidence: {
    items: ContextEvidenceItem[];
    aiOutputs: Array<{ outputId: string; content: string; evidenceIds: string[]; uncertainty: unknown[] }>;
  };
  capabilities: Array<{ capabilityId: string; allowed: boolean; reason: string; requiresApproval: boolean }>;
  policy: { policyId: string; version: string; evaluatedAt: string; maximumRelationshipDepth: number; redactedFields: string[]; allowDegradedEntity360: boolean; allowedScopes: ContextScope[] };
  freshness: { status: "live" | "recent" | "stale" | "historical" | "mixed" | "unknown"; sources: Array<{ sourceRef: string; observedAt: string; status: "live" | "recent" | "stale" | "historical" }> };
  uncertainty: { items: unknown[]; unresolvedLinkCount: number };
  returnState: ContextReturnState;
  assemblyIntent: ContextAssemblyIntent;
  receipt: { configSha: string | null; configAuthority: "compiled" | "legacy" | "unknown"; policyId: string; policyVersion: string; assembledAt: string; sourceRefs: string[] };
  workRoot?: unknown; ranking?: unknown; businessContext?: unknown; canonicalSpine?: unknown; goalsContext?: unknown;
  expiresAt: string;
}
export interface EmptyContextResponse {
  state: WorkbenchState;
  workbench_state: WorkbenchState;
  empty: true;
  reason: string;
  contextId: null;
  entity: null;
  relatedEntities: unknown[];
  evidence: unknown[];
  next_actions: string[];
}
export type ContextFetchResponse = ActiveContextResponse | EmptyContextResponse;

export type WorkspaceScope = { scope: "personal" | "organization" } | { scope: "team"; teamId: string };
export interface WorkspaceCanvasInput { viewPath?: string; projectionId?: string; scope?: WorkspaceScope }
/** Preserves the actual HTTP canvas envelope; read the result from response.body. */
export interface WorkspaceCanvasResponse {
  status: number;
  body: {
    profile: ProjectionProfileResponse;
    payload: ProjectionComposeResponse | null;
    activeContext: ContextFetchResponse | null;
    activeContextState: "available" | "not_requested" | "unavailable";
    /** Absent when the profile has no configured view. */
    navigationSummary?: { pendingApprovals: number; unreadNotifications: number; openWork: number; asOf: string } | null;
    activeScope?: "personal" | "team" | "organization";
    activeTeamId?: string;
    scopeAccess?: { personal: true; teamIds: string[]; organization: boolean };
    meta?: { transport: "canvas-rpc"; timings: Record<"sessionMs" | "authorityMs" | "profileMs" | "composeMs" | "totalMs", number>; correlationId: string | null };
  };
}
