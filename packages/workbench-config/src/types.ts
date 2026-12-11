/**
 * Workbench Config — canonical types.
 *
 * Frozen from the Workbench Matrix (July 17, 2026).
 * These types define the role→capability mapping for the User Workbench.
 */

// ─── Role Identity ────────────────────────────────────────────────────────────

/** The 12 canonical workbench roles. */
export type RoleId =
  | "founder"
  | "customer-success"
  | "sales"
  | "support"
  | "project-management"
  | "marketing"
  | "business-operations"
  | "technology"
  | "human-resources"
  | "finance"
  | "legal"
  | "personal";

// ─── Module ───────────────────────────────────────────────────────────────────

/** L1 Module types available in the Workbench. */
export type ModuleId =
  | "home"
  | "accounts"
  | "contacts"
  | "meetings"
  | "docs"
  | "tasks"
  | "calendar"
  | "risks"
  | "expansion"
  | "analytics"
  | "pipeline"
  | "knowledge-space"
  | "projects"
  | "notes"
  | "team"
  | "ingress"
  | "governance"
  | "continuity"
  | "integrations"
  | "configuration"
  | "activation"
  | "network-graphs"
  | "operations"
  | "admin"
  | "settings"
  | "profile";

// ─── Connector Category ───────────────────────────────────────────────────────

/** The 13 canonical connector categories. */
export type ConnectorCategory =
  | "crm"
  | "support"
  | "billing"
  | "marketing"
  | "analytics"
  | "communication"
  | "productivity"
  | "project"
  | "engineering"
  | "hr"
  | "finance"
  | "security"
  | "custom";

// ─── Connected System ─────────────────────────────────────────────────────────

/** External systems that feed data into the Spine. */
export type ConnectedSystem =
  | "salesforce"
  | "hubspot"
  | "zendesk"
  | "freshdesk"
  | "intercom"
  | "slack"
  | "gmail"
  | "google-calendar"
  | "google-analytics"
  | "google-drive"
  | "notion"
  | "confluence"
  | "jira"
  | "linear"
  | "asana"
  | "github"
  | "gitlab"
  | "linkedin"
  | "outreach"
  | "calendly"
  | "zoom"
  | "stripe"
  | "quickbooks"
  | "xero"
  | "netsuite"
  | "docusign"
  | "ironclad"
  | "bamboohr"
  | "workday"
  | "greenhouse"
  | "deel"
  | "gusto"
  | "cloudflare"
  | "kubernetes"
  | "meta"
  | "mailchimp"
  | "gainsight"
  | "pipedrive"
  | "close"
  | "chargebee"
  | "tally"
  | "todoist"
  | "ticktick"
  | "obsidian"
  | "readwise"
  | "gong"
  | "mixpanel"
  | "amplitude";

// ─── AI Capability ────────────────────────────────────────────────────────────

/** Twin cognitive capabilities per role. */
export type AiCapability =
  | "executive-twin"
  | "cross-domain-intelligence"
  | "predictive-insights"
  | "risk-prediction"
  | "next-best-action"
  | "meeting-intelligence"
  | "deal-intelligence"
  | "forecasting"
  | "opportunity-scoring"
  | "case-summaries"
  | "auto-classification"
  | "suggested-resolution"
  | "delivery-intelligence"
  | "sprint-analysis"
  | "campaign-intelligence"
  | "attribution"
  | "content-assistant"
  | "operational-twin"
  | "process-mining"
  | "code-intelligence"
  | "architecture-advisor"
  | "talent-intelligence"
  | "hiring-assistant"
  | "financial-intelligence"
  | "variance-analysis"
  | "contract-intelligence"
  | "clause-review"
  | "personal-twin"
  | "daily-briefing";

// ─── Operational Feature ──────────────────────────────────────────────────────

/** Workflows and operational tools per role. */
export type OperationalFeature =
  | "governance"
  | "continuity"
  | "approvals"
  | "kpis"
  | "command-center"
  | "qbrs"
  | "health-scores"
  | "expansion"
  | "renewals"
  | "pipeline-reviews"
  | "forecasting"
  | "sla-tracking"
  | "escalations"
  | "incident-response"
  | "resource-planning"
  | "dependencies"
  | "risks"
  | "campaign-planning"
  | "roi-analysis"
  | "process-mapping"
  | "workflow-automation"
  | "code-reviews"
  | "ci-cd-insights"
  | "recruiting-pipeline"
  | "onboarding-workflows"
  | "general-ledger"
  | "invoicing"
  | "budgeting"
  | "contract-management"
  | "compliance-tracking"
  | "daily-focus"
  | "habit-tracking"
  | "cross-functional-coordination"
  | "deployments"
  | "change-management"
  | "reviews"
  | "onboarding"
  | "compliance"
  | "close-process"
  | "personal-productivity";

// ─── MCP Capability ───────────────────────────────────────────────────────────

/** Capabilities resolved through the MCP Pool. */
export type McpCapability =
  | "entity360.*"
  | "entity360.account"
  | "entity360.contact"
  | "entity360.deal"
  | "entity360.ticket"
  | "entity360.project"
  | "entity360.campaign"
  | "entity360.contract"
  | "entity360.employee"
  | "entity360.invoice"
  | "entity360.subscription"
  | "entity360.task"
  | "connections.*"
  | "connections.list"
  | "connections.get"
  | "connections.connect"
  | "connections.status"
  | "sync.*"
  | "tasks.*"
  | "tasks.create"
  | "tasks.assign"
  | "tasks.status-change"
  | "analytics.*"
  | "analytics.health-score"
  | "analytics.nrr"
  | "analytics.pipeline-velocity"
  | "analytics.win-rate"
  | "analytics.campaign-performance"
  | "analytics.revenue"
  | "analytics.mrr"
  | "knowledge.*"
  | "knowledge.search"
  | "knowledge.create"
  | "pipeline.*"
  | "signals.*"
  | "projects.*"
  | "calendar.*"
  | "docs.*"
  | "meetings.*"
  | "admin.*"
  | "billing.*"
  | "connectors.*"
  | "webhooks.*"
  | "schemas.*";

// ─── Role Configuration ───────────────────────────────────────────────────────

/** Complete configuration for a Workbench role. */
export interface RoleConfig {
  /** Unique role identifier. */
  id: RoleId;
  /** Human-readable label. */
  label: string;
  /** Short label for sidebar. */
  shortLabel: string;
  /** Role description. */
  description: string;
  /** Departmental modules for this role. */
  modules: ModuleId[];
  /** Required generic connector categories for this role projection. */
  connectorCategories: readonly ConnectorCategory[];
  /** Optional reference systems (examples) for this role. */
  connectedSystems?: ConnectedSystem[];
  /** AI capabilities available to this role. */
  aiCapabilities: AiCapability[];
  /** Operational features for this role. */
  operationalFeatures: OperationalFeature[];
  /** MCP capabilities this role can invoke. */
  mcpCapabilities: McpCapability[];
  /** Spine projection key. */
  spineProjection: string;
  /** Default role for RBAC. */
  defaultRole: string;
  /** Department / function this role represents (from canonical role workbook). */
  department?: string;
  /** Personas that belong to this role. */
  personas?: readonly string[];
  /** Primary work entity for this role. */
  primaryEntity?: string;
  /** Source workbook file for this role specification. */
  workbookFile?: string;
  /** Projection view IDs generated for this role. */
  projectionViewIds?: readonly string[];
}

// ─── Adaptive Projection Profile ─────────────────────────────────────────────

/** Opaque registry identifier. The apps/web manifest registry owns the values. */
export type ProjectionId = string;

export type ProjectionViewKind = "table" | "board" | "calendar" | "dashboard" | "canvas" | "feed";

export interface SharedHostDefinition {
  hostname: string;
  surface:
    | "public_marketing"
    | "one_access"
    | "platform_control_plane"
    | "connector_runtime"
    | "connector_marketplace"
    | "mcp_connector"
    | "mcp_gateway"
    | "platform_administration"
    | "platform_administration_api"
    | "platform_console";
  owner:
    | "apps/marketing"
    | "services/gateway"
    | "apps/platform"
    | "apps/admin"
    | "services/mcp-gateway"
    | "services/admin"
    | "services/connector"
    | "services/marketplace-installation"
    | "services/mcp-connector";
}

export interface OperationalHostDefinition {
  hostname: string;
  projectionId: ProjectionId;
  runtimeOwner: "apps/web";
}

export type WorkbenchHostResolution =
  | ({ kind: "shared" } & SharedHostDefinition)
  | ({ kind: "operational" } & OperationalHostDefinition)
  | { kind: "unconfigured"; hostname: string | null };

export interface ProjectionSourceField {
  id: string;
  label: string;
  type: string;
}

/** Declared metric slot a view is allowed to render (value still comes from the governed read path). */
export interface ProjectionSourceMetric {
  id: string;
  label: string;
  /** Where the value is sourced — an entity field, aggregate query, or derivation key. */
  source: string;
  format?: "number" | "currency" | "percent" | "duration" | "text";
}

/** Declared signal slot a view is allowed to surface; severity is data, not inferred by the view. */
export interface ProjectionSourceSignal {
  id: string;
  label: string;
  /** Signal kind the view is authorized to display (e.g. "renewal_risk", "kpi_breach"). */
  kind?: string;
}

export type ProjectionContextRequirement = "none" | "active_entity" | "active_work";

/**
 * Structural adapter over the PR #128/#130 manifest inventory. Optional policy
 * fields let a server-side registry add restrictions without changing the
 * browser-owned presentation metadata.
 */
export interface ProjectionSourceView {
  id: string;
  label: string;
  path: string;
  kind: ProjectionViewKind;
  entity: string;
  description: string;
  fields?: ProjectionSourceField[];
  metrics?: ProjectionSourceMetric[];
  signals?: ProjectionSourceSignal[];
  requiredPermissions?: string[];
  requiredEntitlements?: string[];
  requiredCapabilities?: string[];
  roleRules?: string[];
  departmentRules?: string[];
  industryRules?: string[];
  contextRequirement?: ProjectionContextRequirement;
}

export interface ProjectionSourceBinding {
  id: string;
  label: string;
  description: string;
  capabilityRef?: string;
  executableBindingRef?: string;
  requiredPermissions?: string[];
  requiredEntitlements?: string[];
}

export interface ProjectionSourceWorkflow extends ProjectionSourceBinding {
  trigger: "manual" | "signal" | "schedule" | "event";
}

export interface ProjectionSourceManifest {
  id: ProjectionId;
  name: string;
  description: string;
  homeView?: string;
  views: ProjectionSourceView[];
  skills: ProjectionSourceBinding[];
  agents: ProjectionSourceBinding[];
  workflows: ProjectionSourceWorkflow[];
  pipelines?: ProjectionSourceBinding[];
  capabilityRefs: string[];
  roleRules: string[];
  departmentRules?: string[];
  industryRules: string[];
}

/** Server-side adapter; it points at the existing manifest registry rather than copying it. */
export interface ProjectionManifestSource {
  /** Resolve a normalized hostname through the authoritative host registry. */
  resolveProjectionId(hostname: string): ProjectionId | null;
  getProjection(projectionId: ProjectionId): ProjectionSourceManifest | null;
}

export interface ProjectionProfileFieldPolicy {
  allowedFieldIds: string[];
  deniedFieldIds: string[];
}

export interface ProjectionContextLimits {
  maxEntities: number;
  maxRelationships: number;
  relationshipDepth: number;
  maxFields: number;
  maxContextBytes: number;
}

export interface ProjectionInteractionContext {
  materialSignal: boolean;
  pendingProposalId: string | null;
  canApprovePendingProposal: boolean;
}

/** One Access connection projection — no credentials, tenant-scoped evidence only. */
export interface ProjectionOneAccessConnection {
  providerConfigKey: string;
  connectionReference: string;
  status: string;
  host: string | null;
  scopes: string[];
  capabilityIds: string[];
  updatedAt: string | null;
}

export interface ProjectionOneAccessActivationState {
  resolutionPlane: "activated_manifest" | "connection_registry" | "unavailable";
  manifestVersion: string | null;
  source: string | null;
  activatedAt: string | null;
  activatedBindingCount: number;
  confirmedConnectionCount: number;
}

/** Resolved One Access boundary supplied by the Gateway authority plane. */
export interface ProjectionOneAccessBoundary {
  confirmedConnections: ProjectionOneAccessConnection[];
  connectorProjections: ProjectionOneAccessConnection[];
  hostCapabilities: string[];
  managedCapabilities: string[];
  spineCapabilities: string[];
  activationState: ProjectionOneAccessActivationState;
}

/** Values in this structure are supplied only by the authenticated Gateway boundary. */
export interface ProjectionProfileAuthority {
  permissions: string[];
  entitlements: string[];
  effectiveCapabilities: string[];
  fieldPolicy: ProjectionProfileFieldPolicy;
  contextLimits: ProjectionContextLimits;
  interaction: ProjectionInteractionContext;
  executableBindings: string[];
  /** When present, capability activation is enforced at binding resolution time (G06). */
  oneAccess?: ProjectionOneAccessBoundary;
}

export interface ProjectionDimensions {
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
}

export type NavigationGroupId =
  | "home"
  | "my-work"
  | "communications"
  | "personal"
  | "ecosystem"
  | "platform"
  | "administration"
  | "commercial";

export interface CommonNavigationItem {
  id: string;
  label: string;
  href: string;
  requiredPermission: string;
  group?: NavigationGroupId;
  description?: string;
  owner?: string;
}

/**
 * Connected Ecosystem navigation item — the in-workspace view of what approved
 * tools, information, and actions are available. A top-level stable nav entry,
 * kept separate from the Platform & Administration system path.
 */
export interface EcosystemNavigationItem extends CommonNavigationItem {
  group: "ecosystem";
}

/**
 * System-path navigation item. The flat list is grouped at render time by
 * `group` into the three "Platform & Administration" subgroups:
 * Platform (external control plane), Administration (in-workspace), Commercial.
 */
export interface PlatformNavigationItem extends CommonNavigationItem {
  owner: string;
  group: "platform" | "administration" | "commercial";
  external?: boolean;
}

/**
 * A grouped section of the Workbench sidebar. Groups are the same for every
 * operational hostname; capabilities and role rules determine which items are
 * visible for the current viewer.
 */
export interface NavigationGroup<T extends CommonNavigationItem = CommonNavigationItem> {
  id: string;
  label: string;
  description?: string;
  owner?: string;
  items: readonly T[];
}

export type WorkbenchNavigationGroup =
  | NavigationGroup<CommonNavigationItem>
  | NavigationGroup<PlatformNavigationItem>
  | NavigationGroup<EcosystemNavigationItem>;

export interface ResolvedWorkView {
  id: string;
  label: string;
  path: string;
  kind: ProjectionViewKind;
  entity: string;
  description: string;
  /**
   * Manifest-declared field/metric/signal definitions for this view, carried
   * through resolution so renderers know which slots the manifest authorizes.
   * Field *visibility* policy still applies via `fieldVisibility` — these are
   * the view's declared surface, not an override.
   */
  fields?: ProjectionSourceField[];
  metrics?: ProjectionSourceMetric[];
  signals?: ProjectionSourceSignal[];
}

export interface ResolvedFieldVisibility extends ProjectionSourceField {
  visible: boolean;
}

export interface ResolvedBindingDescriptor {
  id: string;
  label: string;
  description: string;
  capabilityRef?: string;
  trigger?: "manual" | "signal" | "schedule" | "event";
  execution: { kind: "descriptor" } | { kind: "executable_binding"; bindingRef: string };
}

export interface InteractionControl {
  id: "store-in-spine" | "ask-twin" | "assign-twin" | "approve-twin-action";
  label: "Store in Spine" | "Ask your Twin" | "Assign your Twin" | "Approve Twin's Action";
  proposalId?: string;
}

export interface ResolvedInteractionPolicy {
  placement: "contextual";
  globalSticky: false;
  twinState: "silent" | "material_signal";
  controls: InteractionControl[];
}

export type ResolvedProjectionProfileStatus =
  | "configured"
  | "invalid_view"
  | "forbidden_view"
  | "shared_surface"
  | "unconfigured";

/**
 * Universal entry model: "no data is a valid state, not an error". When the
 * principal is authorized for the requested view but the view's context
 * requirement (an active entity / active Work) is not yet satisfied — e.g. a
 * brand-new workspace — the profile stays `configured` and carries this
 * explicit empty state instead of `forbidden_view`.
 */
export interface ResolvedProjectionEmptyState {
  state: "awaiting_context";
  requirement: "active_entity" | "active_work";
  nextActions: string[];
}

export interface ResolvedProjectionProfile {
  status: ResolvedProjectionProfileStatus;
  emptyState?: ResolvedProjectionEmptyState;
  projectionId: ProjectionId | null;
  sharedOwner?: SharedHostDefinition["owner"];
  dimensions: ProjectionDimensions;
  navigation: {
    common: CommonNavigationItem[];
    work: ResolvedWorkView[];
    ecosystem: EcosystemNavigationItem[];
    platform: PlatformNavigationItem[];
  };
  selectedView: ResolvedWorkView | null;
  fieldVisibility: ResolvedFieldVisibility[];
  contextLimits: ProjectionContextLimits;
  capabilities: string[];
  skills: ResolvedBindingDescriptor[];
  agents: ResolvedBindingDescriptor[];
  workflows: ResolvedBindingDescriptor[];
  pipelines: ResolvedBindingDescriptor[];
  interactionPolicy: ResolvedInteractionPolicy;
  /**
   * Composed Work group (Base Work + domain package − relocated − hidden),
   * see `work-packages.ts`. Always present on resolver output.
   */
  workMenu?: import("./work-packages").ResolvedWorkMenu;
}
