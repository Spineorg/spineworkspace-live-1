/**
 * Canonical WorkbenchProjection — the compiled screen contract.
 *
 * ── Contract relationship (frozen) ──────────────────────────────────────────
 * `SharedWorkbenchProjection` (see ./index) is the internal runtime/composition
 * model. `WorkbenchProjection` is the versioned, browser-safe, user-facing API
 * contract.
 *
 * Every WorkbenchProjection must be deterministically derived from a
 * SharedWorkbenchProjection or equivalent canonical context bundle.
 * Pattern: internal model → public DTO (projection mapper / redaction layer).
 * The browser contract stays stable while internal composition evolves.
 * The two contracts do not evolve independently — see the projection mapper
 * and its mapping tests.
 * ───────────────────────────────────────────────────────────────────────────
 *
 * Every important Workbench screen renders from a canonical WorkbenchProjection,
 * not from multiple component-specific API calls or direct raw-table queries.
 *
 *   Spine → Context Compiler / Projection Engine → SharedWorkbenchProjection
 *         → projection mapper / redaction → WorkbenchProjection
 *         → shared app shell → role/work-aware components → human intent
 *         → governed action path
 *
 * The frontend receives a compiled representation of what the user is allowed
 * to understand and do. It does not independently assemble data from CRM,
 * support, finance, Slack, policy, tasks, actions, and permissions. The canonical
 * manual requires explicit context assembly and browser consumption of
 * projections rather than direct access to stores, provider APIs, connector
 * SDKs, or MCP servers.
 */

// ─── Route ─────────────────────────────────────────────────────────────────

/**
 * Route kinds the Workbench resolves. A subdomain (sales.spineworkspace.com)
 * is a route to a default Workbench projection — not a separate app, identity,
 * database, connector estate, Twin, or authorization domain.
 *
 *   sales.spineworkspace.com          → app.spineworkspace.com/work/sales
 *   account-success.spineworkspace.com → app.spineworkspace.com/work/account-success
 *   founder.spineworkspace.com        → app.spineworkspace.com/work/founder
 *
 * The subdomain determines the initial lens. Business Context, policy,
 * entitlement, and current Work determine what the user can actually see and do.
 */
export type WorkbenchRouteKind =
  | "home"
  | "my_work"
  | "account"
  | "project"
  | "queue"
  | "approval"
  | "knowledge"
  | "connected_ecosystem";

export interface WorkbenchRoute {
  kind: WorkbenchRouteKind;
  entityRef?: string;
  workRef?: string;
  viewId?: string;
}

// ─── Workspace ─────────────────────────────────────────────────────────────

export interface WorkbenchWorkspace {
  id: string;
  name: string;
  role: string;
  department?: string;
  industry?: string;
}

// ─── Context ───────────────────────────────────────────────────────────────

/**
 * Context freshness — how current the Business Context bundle is.
 * Surfaced in the context header so the user can see whether the information
 * is current, partial, restricted, or stale.
 */
export type ContextFreshness = "current" | "stale" | "partial" | "unknown";

/**
 * Per-domain coverage and quality. The Workbench surfaces which permitted
 * sources can supply the context this work needs — and which cannot.
 */
export interface DomainCoverage {
  domain: string;
  coverage: "met" | "partially_met" | "restricted" | "unmet" | "unresolved";
  quality: "current" | "stale" | "incomplete" | "conflicting" | "unknown";
  message?: string;
}

/**
 * When an entity lens (e.g. Account 360) may present a full synthesized story.
 * See ADR-2026-10-06-02 and docs/canonical/ENTITY-360-SYNTHESIS-MATURATION.md.
 */
export type EntityMaturationStage = "visibility" | "diagnosis" | "synthesis";

export interface EntitySynthesisBlocker {
  code: string;
  message: string;
  /** Same-origin remediation (connect, activate, open work item). */
  remediationHref?: string;
}

export interface EntitySynthesisReadiness {
  /** When false, UI must not render a complete Entity 360 narrative. */
  storyReady: boolean;
  stage: EntityMaturationStage;
  /** Optional 0..1 rollup of expected bindings/coverage for this entity lens. */
  bindingCoverage?: number;
  blockers: EntitySynthesisBlocker[];
}

/** Coverage-driven projection legitimacy (semantic context domains, not vendors). */
export type ProjectionEligibilityState = "UNAVAILABLE" | "PARTIAL" | "READY";

export interface ProjectionCoverageBlock {
  projectionId: string;
  eligibility: ProjectionEligibilityState;
  /** Honest UI label — must not be "Account 360" unless eligibility is READY. */
  displayLabel: string;
  requiredContextDomains: string[];
  supportingContextDomains: string[];
  satisfiedDomains: string[];
  missingRequiredDomains: string[];
  missingSupportingDomains: string[];
  coverage: number;
  confidence: number;
  reason: string;
  /** When false, comprehensive projection chrome must not render. */
  claimSubstantiated: boolean;
}

export interface WorkbenchContext {
  bundleId: string;
  generatedAt: string;
  contentHash: string;
  freshness: ContextFreshness;
  coverage: DomainCoverage[];
  /** Present on entity/account synthesis routes; omitted on list/today lenses. */
  entitySynthesis?: EntitySynthesisReadiness;
  /** Tenant context-domain coverage for this projection's evidence claim. */
  projectionCoverage?: ProjectionCoverageBlock;
}

// ─── View models ───────────────────────────────────────────────────────────

/**
 * A KPI is not a metric tile — it is an entry point into a decision and work
 * loop. Every KPI must support the full journey:
 *   status → why → evidence/source freshness → missing/restricted/stale context
 *   → related signal → related Work → owner → next step → action → verification.
 */
export interface KPIViewModel {
  kpiId: string;
  name: string;
  value: number | string;
  unit?: string;
  status: "healthy" | "at_risk" | "critical" | "unknown";
  /** Why the KPI is in this state. */
  explanation?: string;
  /** When the underlying data was last refreshed. */
  freshness?: ContextFreshness;
  /** Coverage or limitation (partial, restricted, degraded). */
  coverageOrLimitation?: string;
  /** Evidence behind the value. */
  evidenceRef?: string;
}

export interface SignalCard {
  signalId: string;
  severity: "critical" | "high" | "medium" | "low";
  title: string;
  description?: string;
  /** The KPI that generated the signal. */
  linkedKpi?: string;
  /** The Work item created from the signal (accountable, not just an alert). */
  linkedWorkRef?: string;
  status: "new" | "acknowledged" | "actioned" | "dismissed";
  generatedAt: string;

  // ── Canonical KPI condition detail (present on canonical signals) ──────
  /** Canonical signal lifecycle — never collapsed into Work status. */
  lifecycle?: string;
  /** Coverage of the evidence basis (met / partially_met / unmet / …). */
  coverage?: string;
  /** Quality of the evidence basis (current / stale / …). */
  quality?: string;
  confidence?: number;
  /** Per-domain/provider freshness of the evidence basis. */
  sourceFreshness?: Record<string, string>;
  /** Evidence references backing the condition. */
  evidenceRefs?: string[];
  /** When this evaluation's evidence basis expires. */
  validUntil?: string;
  /** The linked canonical Work, when one exists. */
  linkedWork?: {
    workId: string;
    title?: string;
    status?: string;
    priority?: string;
    ownerId?: string;
    nextAction?: string;
    dueAt?: string;
    chainState?: string;
    verificationState?: string;
    reconciliationState?: string;
  };
}

export interface WorkViewModel {
  workId: string;
  title: string;
  /** The accountable owner — every Work item must have one. */
  owner: string;
  status: string;
  lifecycle?: string;
  /** The related signal that prompted this Work. */
  relatedSignalRef?: string;
  /** Approval state if approval is required. */
  approvalState?: "none" | "pending" | "approved" | "rejected";
  dueDate?: string;
  evidenceRef?: string;
}

export interface EntityViewModel {
  entityId: string;
  entityType: string;
  displayName: string;
  fields?: Record<string, unknown>;
}

export interface EvidenceViewModel {
  evidenceId: string;
  /** The claim, KPI, or decision this evidence supports. */
  subjectRef?: string;
  source: string;
  type: "document" | "record" | "conversation" | "metric" | "event";
  title: string;
  summary?: string;
  /** When the evidence was captured or last verified. */
  observedAt?: string;
}

/**
 * Action lifecycle states — the user must be able to distinguish whether an
 * outcome is proposed, executing, acknowledged, verified, or unresolved.
 */
export type ActionLifecycleState =
  | "proposed"
  | "awaiting_approval"
  | "executing"
  | "provider_acknowledged"
  | "verified"
  | "unresolved";

export interface ActionViewModel {
  actionId: string;
  label: string;
  /** Whether the user is permitted to take this action. */
  permitted: boolean;
  /** If not permitted, why (restricted, requires approval, etc.). */
  restrictionReason?: string;
  lifecycleState: ActionLifecycleState;
  /** Whether this is a destructive action requiring confirmation. */
  destructive?: boolean;
  executionStatus?: string;
  verificationStatus?: string;
}

export interface ApprovalCard {
  approvalId: string;
  title: string;
  status: "pending" | "approved" | "rejected" | "expired";
  requiredAuthority: "user" | "manager" | "admin" | "human_approval";
  requestedAt: string;
  /** The Work or action awaiting this approval. */
  workRef?: string;
  actionRef?: string;
}

/**
 * Twin is contextual — it assists the current work, it is not a detached
 * global chatbot. Twin surfaces: what changed, why it matters, a prepared
 * next step, and a review/approval path.
 */
export interface TwinViewModel {
  /** What changed in the current context. */
  whatChanged?: string;
  /** Why it matters for the current work. */
  whyItMatters?: string;
  /** A prepared next step the user can review and approve. */
  preparedNextStep?: string;
  /** Prepared work the user can review. */
  preparedWorkRef?: string;
  /** Whether a recommendation is ready for review. */
  recommendationReady: boolean;
}

export interface NavigationItem {
  id: string;
  label: string;
  route: string;
  icon?: string;
  /** Stable top-level sections vs adaptive Work views. */
  kind: "stable" | "work";
  /** Whether the item requires elevated permission to see. */
  requiresPermission?: string;
}

// ─── Canonical WorkbenchProjection ─────────────────────────────────────────

/**
 * The canonical WorkbenchProjection. The Projection Engine compiles this from
 * the Business Context Spine; the frontend renders it as a coherent screen.
 *
 * The frontend must never independently assemble data from CRM, support,
 * finance, Slack, policy, tasks, actions, and permissions.
 */
export interface WorkbenchProjection {
  projectionVersion: "v1";

  workspace: WorkbenchWorkspace;
  route: WorkbenchRoute;
  context: WorkbenchContext;

  kpis: KPIViewModel[];
  signals: SignalCard[];
  work: WorkViewModel[];
  entities: EntityViewModel[];
  evidence: EvidenceViewModel[];
  actions: ActionViewModel[];
  approvals: ApprovalCard[];
  twin: TwinViewModel;
  navigation: NavigationItem[];
}
