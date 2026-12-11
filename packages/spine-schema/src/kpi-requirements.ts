/**
 * Canonical KPI requirement and KPI-signal contracts.
 *
 * Business Context is the core Spine. KPIs are first-class Business Context —
 * they define how objectives connect to operational reality. Signals are
 * emitted only from evaluated KPI/context conditions with evidence, freshness,
 * coverage, and confidence. Discovery does not decide what matters; Business
 * Context and KPIs decide what information is needed, and discovery
 * determines which permitted sources can supply it.
 *
 * This file is the declarative layer between "a KPI exists in the catalog"
 * and "a runtime can evaluate it honestly": each KPI requirement names the
 * context domains, inputs, freshness policy, and signal policy its
 * evaluation depends on — so a score computed on incomplete evidence is
 * marked incomplete rather than presented as business truth.
 */

// ── Context domains ─────────────────────────────────────────────────────────

/**
 * The Account-centered business-context domains a connected source can
 * contribute to. Must match the discovery-layer `ContextDomain` in
 * `services/iw-agent-runtime` — kept structurally identical so coverage
 * assessments compose directly into KPI evaluation.
 */
export type ContextDomain =
  | "commercial"
  | "relationship"
  | "product"
  | "support"
  | "finance"
  | "delivery"
  | "evidence"
  | "work";

// ── Coverage vs. quality ────────────────────────────────────────────────────

/**
 * Whether a domain's inputs exist from permitted sources — independent of
 * whether those inputs are good enough to trust.
 */
export type ContextCoverageStatus = "met" | "partially_met" | "unmet" | "restricted" | "unresolved";

/**
 * Whether the available inputs are usable for a KPI decision. A domain can
 * be technically covered yet unsuitable: stale, incomplete, conflicting,
 * low-confidence, or unverifiable.
 */
export type ContextQualityStatus =
  | "current"
  | "stale"
  | "incomplete"
  | "conflicting"
  | "low_confidence"
  | "unknown";

export interface SourceReference {
  provider: string;
  /** Opaque governed reference — never a credential or reusable handle. */
  connectionRef: string;
  /** Why the source is gated, when it is. */
  gateReason?: string;
}

export interface ContextDomainCoverage {
  domain: ContextDomain;
  coverage: ContextCoverageStatus;
  quality: ContextQualityStatus;
  metBy: SourceReference[];
  partiallyMetBy: SourceReference[];
  /** Specific inputs the KPI requires that no source currently supplies. */
  missingInputs?: string[];
  /** Oldest source observation feeding this domain, ISO timestamp. */
  sourceFreshness?: string;
  evidenceRefs?: string[];
  /** User-facing implication, e.g. "Usage-related renewal measures may be incomplete." */
  implication?: string;
}

// ── KPI requirements (declarative) ──────────────────────────────────────────

export interface KPIRequiredInput {
  field: string;
  domain: ContextDomain;
  required: boolean;
  /** Maximum acceptable source age, e.g. "30d", "72h". */
  maxAge?: string;
}

export interface KPIRequirement {
  kpiId: string;
  name: string;

  requiredDomains: ContextDomain[];
  requiredInputs: KPIRequiredInput[];

  /** Minimum fraction of required domains that must be met (0–1). */
  minimumCoverage: number;
  freshnessPolicy: "strict" | "warn" | "best_effort";

  evaluationPolicy: {
    threshold?: Record<string, number>;
    varianceWindow?: string;
    confidenceFloor?: number;
  };

  signalPolicy: {
    emitOn: Array<"at_risk" | "critical" | "material_change">;
    recommendedWorkTemplate?: string;
  };
}

// ── Signal lifecycle ────────────────────────────────────────────────────────

/**
 * Explicit lifecycle so a risk does not remain permanently open after
 * conditions recover — and cannot be closed by a click. A signal resolves by
 * re-evaluated evidence, not by a user marking related work complete.
 */
export type SignalLifecycle =
  | "detected"
  | "active"
  | "acknowledged"
  | "in_progress"
  | "suppressed"
  | "resolved"
  | "expired"
  | "invalidated";

/**
 * The signal a KPI evaluation emits. The most important fields are not the
 * score — they are why the signal exists, what evidence supports it, how
 * current that evidence is, what is missing, how confident the assessment
 * is, who owns the next work, and what outcome would resolve it.
 */
export interface CanonicalKPISignal {
  signalId: string;
  tenantId: string;
  entityRef: string;
  workRef?: string;

  kpiId: string;
  kpiDefinitionVersion: string;

  status: "healthy" | "watch" | "at_risk" | "critical" | "unknown";
  severity: "low" | "medium" | "high" | "critical";

  observedValue?: unknown;
  priorValue?: unknown;
  variance?: unknown;

  coverage: ContextCoverageStatus;
  quality: ContextQualityStatus;
  confidence: number;

  explanation: string;
  evidenceRefs: string[];
  sourceFreshness: Record<string, string>;

  recommendedWork?: {
    templateId: string;
    objective: string;
    suggestedOwner?: string;
    suggestedDueAt?: string;
  };

  /** Dedup key — re-evaluating the same state must not duplicate work. */
  dedupeKey: string;
  /** Current lifecycle state. Resolves only on re-evaluated evidence. */
  lifecycle: SignalLifecycle;
  evaluatedAt: string;
  validUntil?: string;
}

// ── First account KPI set ───────────────────────────────────────────────────

/**
 * The Account-centered first slice. Each KPI declares the context it needs
 * before a runtime may emit an attention signal; an evaluation on unmet
 * coverage must report `coverage: "unmet"` and low confidence rather than
 * fabricate a score.
 */
export const ACCOUNT_KPI_REQUIREMENTS: KPIRequirement[] = [
  {
    kpiId: "acct.renewal_timing",
    name: "Renewal timing",
    requiredDomains: ["commercial", "work"],
    requiredInputs: [
      { field: "renewal_date", domain: "commercial", required: true, maxAge: "30d" },
      { field: "contract_value", domain: "commercial", required: true },
      { field: "account_owner", domain: "commercial", required: true },
      { field: "renewal_plan_exists", domain: "work", required: false },
    ],
    minimumCoverage: 1.0,
    freshnessPolicy: "strict",
    evaluationPolicy: { threshold: { days_to_renewal: 90 }, confidenceFloor: 0.7 },
    signalPolicy: {
      emitOn: ["at_risk"],
      recommendedWorkTemplate: "prepare_renewal_review",
    },
  },
  {
    kpiId: "acct.usage_trend",
    name: "Product usage trend",
    requiredDomains: ["product"],
    requiredInputs: [
      { field: "usage_history", domain: "product", required: true, maxAge: "14d" },
      { field: "account_baseline", domain: "product", required: true, maxAge: "90d" },
    ],
    minimumCoverage: 1.0,
    freshnessPolicy: "strict",
    evaluationPolicy: {
      varianceWindow: "30d",
      threshold: { decline_percent: 20 },
      confidenceFloor: 0.7,
    },
    signalPolicy: {
      emitOn: ["material_change", "at_risk"],
      recommendedWorkTemplate: "investigate_adoption_risk",
    },
  },
  {
    kpiId: "acct.escalation_exposure",
    name: "Open escalation exposure",
    requiredDomains: ["support"],
    requiredInputs: [
      { field: "open_cases", domain: "support", required: true, maxAge: "24h" },
      { field: "case_severity", domain: "support", required: true },
      { field: "case_age", domain: "support", required: true },
    ],
    minimumCoverage: 1.0,
    freshnessPolicy: "strict",
    evaluationPolicy: { threshold: { critical_open_cases: 1, max_case_age_days: 7 } },
    signalPolicy: {
      emitOn: ["at_risk", "critical"],
      recommendedWorkTemplate: "assign_escalation_owner",
    },
  },
  {
    kpiId: "acct.payment_risk",
    name: "Payment risk",
    requiredDomains: ["finance"],
    requiredInputs: [
      { field: "invoice_status", domain: "finance", required: true, maxAge: "7d" },
      { field: "overdue_balance", domain: "finance", required: true },
    ],
    minimumCoverage: 1.0,
    freshnessPolicy: "warn",
    evaluationPolicy: { threshold: { overdue_days: 30 } },
    signalPolicy: {
      emitOn: ["at_risk"],
      recommendedWorkTemplate: "prepare_payment_followup",
    },
  },
  {
    kpiId: "acct.commitment_completion",
    name: "Commitment completion",
    requiredDomains: ["work", "relationship"],
    requiredInputs: [
      { field: "commitments", domain: "work", required: true, maxAge: "48h" },
      { field: "commitment_due_dates", domain: "work", required: true },
      { field: "commitment_status", domain: "work", required: true },
    ],
    minimumCoverage: 1.0,
    freshnessPolicy: "warn",
    evaluationPolicy: { threshold: { overdue_commitments: 1 } },
    signalPolicy: {
      emitOn: ["at_risk"],
      recommendedWorkTemplate: "refresh_commitment_followup",
    },
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// KPI evaluation trigger contract
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Bounded, idempotent trigger for KPI evaluation.
 *
 * Evaluation is event-driven, never a blanket "score everything" job: a small
 * durable payload identifies which entities changed and which context domains
 * moved, and the evaluator resolves only the affected KPIs from the declared
 * requirements. A page view may request a projection refresh, but it must not
 * create write load or race ingestion — UI opens are not triggers.
 */
export interface KPIEvaluationRequested {
  eventId: string;
  tenantId: string;

  trigger:
    | "sync_completed" // new/changed source facts may alter a KPI
    | "freshness_check" // renewal/overdue conditions change with time
    | "reconciliation_completed"; // a verified action may resolve or worsen a condition

  entityRefs: string[];
  changedContextDomains?: ContextDomain[];
  changedFields?: string[];

  correlationId: string;
  occurredAt: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Signal → Work link contract
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The durable link between a canonical Signal and the Work that answers it.
 *
 * One active link per (signalId, workTemplateId / policy scope) — repeated
 * evaluations update or relate to the existing Work, they do not spawn a task
 * per evaluation.
 *
 * Work status never controls signal status. Work may complete while the KPI
 * condition persists; a signal may resolve while its related Work is still
 * open. They are linked, never collapsed.
 */
export interface SignalWorkLink {
  signalId: string;
  tenantId: string;

  workId: string;
  workTemplateId?: string;

  relationship:
    | "created_from_signal"
    | "recommended_by_signal"
    | "addresses_signal"
    | "verification_for_signal";

  status: "active" | "resolved" | "superseded";

  linkedAt: string;
  linkedBy: "system" | "human" | "agent";
}

/**
 * What the Work layer should do for a signal in its current lifecycle state.
 */
export type SignalWorkAction =
  | "create_work" // new critical signal → high-priority Work + owner notification
  | "propose_work" // new at-risk signal → proposed Work / recommended next step
  | "update_work" // existing active signal with linked Work → refresh evidence/priority/due date
  | "escalate_work" // signal escalated → update priority + add escalation evidence
  | "review_closure" // signal resolved → mark related Work "condition resolved — review closure" (never auto-close)
  | "flag_basis_refresh" // signal stale/unresolved → keep Work open, mark its basis needs refresh/repair
  | "none";

export interface SignalWorkDecision {
  action: SignalWorkAction;
  /** Why this action was chosen — carried into Work evidence. */
  reason: string;
  /** Suggested priority for created/updated Work. */
  suggestedPriority?: "low" | "medium" | "high" | "critical";
  /** True when a human owner should be notified. */
  notifyOwner?: boolean;
}

/**
 * Deterministic signal → Work policy. `recommended_work` on a signal is never
 * automatic Work creation — the decision is derived from the signal's status,
 * severity, lifecycle transition, and whether an active Work link already
 * exists.
 *
 *   new critical signal               → create_work (high priority, notify owner)
 *   new at-risk / watch signal        → propose_work
 *   existing active signal + Work     → update_work (evidence/priority refresh)
 *   signal escalated in severity      → escalate_work
 *   signal resolved                   → review_closure (Work stays open for review)
 *   signal stale / evidence unresolved→ flag_basis_refresh (Work stays open)
 *   anything else                     → none
 */
export function decideSignalWorkAction(input: {
  signalStatus: "healthy" | "watch" | "at_risk" | "critical" | "unknown";
  severity: "low" | "medium" | "high" | "critical";
  lifecycle: SignalLifecycle;
  /** A lifecycle transition observed by this evaluation, when any. */
  transition?: "new" | "escalated" | "de_escalated" | "resolved" | "unchanged";
  /** True when an active SignalWorkLink already exists for this signal. */
  hasActiveWorkLink?: boolean;
}): SignalWorkDecision {
  const { signalStatus, severity, lifecycle, transition, hasActiveWorkLink } = input;

  // Resolved condition → related Work is flagged for human review closure.
  // Work is never auto-closed: completion is a human/governance decision.
  if (lifecycle === "resolved" || transition === "resolved") {
    return {
      action: hasActiveWorkLink ? "review_closure" : "none",
      reason: "Signal resolved by re-evaluated evidence; related Work flagged for closure review",
    };
  }

  // Stale / expired / invalidated basis → keep Work open, mark for refresh.
  if (lifecycle === "expired" || lifecycle === "invalidated") {
    return {
      action: hasActiveWorkLink ? "flag_basis_refresh" : "none",
      reason: `Signal ${lifecycle}: evidence basis can no longer support the assessment; related Work needs basis refresh`,
    };
  }

  // Escalation → update linked Work priority and record escalation evidence.
  if (transition === "escalated") {
    return {
      action: hasActiveWorkLink ? "escalate_work" : "create_work",
      reason: "Signal severity escalated; linked Work priority updated with escalation evidence",
      suggestedPriority: severity === "critical" ? "critical" : "high",
      notifyOwner: true,
    };
  }

  // New condition → severity-driven creation vs proposal.
  if (
    transition === "new" ||
    (!hasActiveWorkLink && (signalStatus === "critical" || signalStatus === "at_risk"))
  ) {
    if (signalStatus === "critical" || severity === "critical") {
      return {
        action: "create_work",
        reason: "New critical signal; accountable Work created and owner notified",
        suggestedPriority: "critical",
        notifyOwner: true,
      };
    }
    if (severity === "high") {
      return {
        action: "create_work",
        reason: "New high-severity signal; accountable Work created",
        suggestedPriority: "high",
        notifyOwner: true,
      };
    }
    return {
      action: "propose_work",
      reason: "New signal below creation threshold; proposed as a recommended next step",
      suggestedPriority: "medium",
    };
  }

  // Persisting condition with linked Work → refresh evidence/priority, no new Work.
  if (hasActiveWorkLink) {
    return {
      action: "update_work",
      reason: "Active signal with linked Work; evidence and priority refreshed — no duplicate Work",
    };
  }

  return { action: "none", reason: "No Work action warranted for this signal state" };
}
