/**
 * Workbench Visual Contract — testable UX invariants for SpineWorkspace surfaces.
 *
 * This is NOT a design mockup. It is a set of UX invariants that codify the
 * SpineWorkspace product doctrine into machine-checkable rules. A vision model
 * validates the visual experience; component and E2E tests validate whether the
 * required elements and behaviors actually exist.
 *
 * Doctrine (Founder Canon): the Human Workbench is the main daily product surface.
 * It assembles relevant fields, relationships, knowledge, evidence, work,
 * approvals, and Twin context — it is NOT a dashboard, a database UI, a connector
 * catalog, or a chatbot with integrations.
 *
 * The contract is structured to mirror the page anatomy:
 *   Context header → KPI/pulse strip → Main work surface + Twin rail → Action bar
 *
 * Every Workbench screen must satisfy these invariants. Screens that cannot
 * participate in the core loop (Business Context → KPI/signal → Work → evidence →
 * next action → verified outcome) are admin pages, analytics views, or unnecessary
 * surface area and must NOT be presented as Workbench surfaces.
 */

/**
 * The stable left navigation grammar. This must be identical for every user;
 * only the Work zone adapts. Platform machinery stays hidden from ordinary users.
 */
export interface VisualShellContract {
  /** The left navigation is stable and human-readable across all roles. */
  leftNavigation: "stable";
  /** The current Business Context (scope, owner, filter) is visible in the header. */
  currentContextVisible: true;
  /** Global search is reachable from the shell. */
  globalSearchAvailable: boolean;
  /**
   * Twin placement. Must be contextual (right rail or panel tied to the current
   * work), never a detached global chatbot sidebar.
   */
  twinPlacement: "contextual_right_rail" | "contextual_panel";
}

/**
 * Attention invariants — can a user identify what matters within five seconds?
 */
export interface VisualAttentionContract {
  /** The primary signal/KPI needing attention is visible above the fold. */
  primarySignalVisibleAboveFold: boolean;
  /** Critical status uses both text and icon (not color alone). */
  criticalStatusUsesTextAndIcon: boolean;
  /** The next action is discoverable without hunting. */
  nextActionDiscoverable: boolean;
}

/**
 * KPI invariants — KPIs must explain their status, freshness, confidence,
 * and limitations, not just show a number.
 */
export interface VisualKpiContract {
  /** Each KPI shows a status (healthy/at-risk/critical). */
  statusVisible: boolean;
  /** An explanation of why the KPI is in this state is reachable (drill-down). */
  explanationReachable: boolean;
  /** Freshness (when the data was last updated) is visible. */
  freshnessVisible: boolean;
  /** Coverage or data limitation (partial, restricted, degraded) is visible. */
  coverageOrLimitationVisible: boolean;
  /** The evidence behind the KPI value is reachable. */
  evidenceReachable: boolean;
}

/**
 * Work invariants — Work must show an owner, status, evidence, and next step.
 * Signals lead to accountable Work, not just alerts.
 */
export interface VisualWorkContract {
  /** The owner of the work item is visible. */
  ownerVisible: boolean;
  /** The lifecycle/status of the work item is visible. */
  lifecycleVisible: boolean;
  /** If approval is required, the approval state is visible. */
  approvalStateVisible: boolean;
  /** The related signal that prompted the work is visible or reachable. */
  relatedSignalVisible: boolean;
}

/**
 * Action invariants — important actions must make approval, execution, and
 * verification states clear. Available, restricted, and destructive actions
 * must be visually distinct.
 */
export interface VisualActionContract {
  /** Allowed actions are visually distinguished from restricted ones. */
  allowedActionsDistinguishedFromRestricted: boolean;
  /** Destructive actions require explicit confirmation. */
  destructiveActionRequiresConfirmation: boolean;
  /** Execution status (proposed/executing/acknowledged/verified/unresolved) is visible. */
  executionStatusVisible: boolean;
  /** Verification status (was the outcome verified?) is visible. */
  verificationStatusVisible: boolean;
}

/**
 * Data-state invariants — every Workbench surface must render these states
 * distinctly and understandably. A screen that only looks right with full data
 * is not release-ready.
 */
export interface VisualStateContract {
  loading: true;
  empty: true;
  restricted: true;
  stale: true;
  degraded: true;
  error: true;
  verified: true;
}

/**
 * The complete Workbench Visual Contract. Alongside `SharedWorkbenchProjection`,
 * this defines the testable UX invariants every Workbench surface must satisfy.
 */
export interface WorkbenchVisualContract {
  shell: VisualShellContract;
  attention: VisualAttentionContract;
  kpi: VisualKpiContract;
  work: VisualWorkContract;
  action: VisualActionContract;
  states: VisualStateContract;
}

/**
 * The 10 SpineWorkspace doctrine questions a vision reviewer must answer for
 * every main Workbench screen. These turn product doctrine into measurable UI
 * review criteria.
 */
export const WORKBENCH_DOCTRINE_QUESTIONS = [
  "Can a user identify what needs attention within five seconds?",
  "Can they see why it matters?",
  "Can they see whether the information is current, partial, restricted, or stale?",
  "Can they find the evidence behind the recommendation?",
  "Can they identify the owner and current Work?",
  "Can they understand what action is available or awaiting approval?",
  "Can they tell whether an outcome is proposed, executing, acknowledged, verified, or unresolved?",
  "Does Twin feel integrated into the work — or like a generic chat sidebar?",
  "Does the screen feel like an operational work surface, not a dashboard?",
  "Is the left navigation stable while the central content adapts to the current work?",
] as const;

/**
 * Doctrine checks returned by a vision reviewer. Each is pass | partial | fail.
 * These map to the 10 questions above and the contract sections.
 */
export type DoctrineCheckResult = "pass" | "partial" | "fail";

export interface VisionDoctrineChecks {
  spineDriven: DoctrineCheckResult;
  kpiExplainsWhy: DoctrineCheckResult;
  evidenceVisible: DoctrineCheckResult;
  freshnessVisible: DoctrineCheckResult;
  humanControlVisible: DoctrineCheckResult;
  agentMachineryHidden: DoctrineCheckResult;
}

/**
 * Structured output a vision reviewer must return. Vague feedback like
 * "looks good, maybe improve spacing" is rejected. The reviewer must identify
 * the region, the user impact, and a practical remedy.
 */
export interface VisionReviewResult {
  screen: string;
  overallScore: number; // 0–100; below 70 is a blocking release gate failure
  blockingIssues: VisionIssue[];
  highPriorityIssues: VisionIssue[];
  quickWins: VisionIssue[];
  doctrineChecks: VisionDoctrineChecks;
  /** Exact UI regions affected, e.g. ["KPI strip", "Twin panel"]. */
  affectedRegions: string[];
  /** Concrete recommended changes. */
  recommendedChanges: string[];
}

export interface VisionIssue {
  severity: "high" | "medium" | "low";
  area: string;
  problem: string;
  whyItMatters: string;
  recommendedFix: string;
}

/**
 * The canonical Account screenshot matrix states. Each state is a fixture
 * configuration that must be rendered, screenshotted, and vision-reviewed
 * before an Account Workbench surface is released.
 */
export const ACCOUNT_SCREENSHOT_STATES = [
  "account-healthy",
  "account-at-risk",
  "account-partial-context",
  "account-stale-context",
  "account-restricted-finance",
  "account-source-degraded",
  "account-awaiting-approval",
  "account-executing-action",
  "account-provider-acknowledged",
  "account-verified-outcome",
  "account-indeterminate-outcome",
] as const;

export type AccountScreenshotState = (typeof ACCOUNT_SCREENSHOT_STATES)[number];

/**
 * The canonical breakpoints at which screenshots must be captured.
 * Vision models are more accurate with focused, high-resolution screenshots
 * than with crowded full-page images.
 */
export const SCREENSHOT_BREAKPOINTS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "laptop", width: 1280, height: 800 },
  { name: "tablet", width: 1024, height: 768 },
  { name: "mobile", width: 390, height: 844 },
] as const;

/**
 * The regions of each Workbench screen that must be captured and reviewed
 * individually. Cropping important regions and pairing screenshots with
 * explicit review prompts improves vision-model reliability.
 */
export const SCREENSHOT_REGIONS = [
  "full-page",
  "kpi-strip",
  "signal-work-section",
  "twin-panel",
  "approval-modal-drawer",
  "evidence-drill-down",
  "action-outcome-timeline",
] as const;

export type ScreenshotRegion = (typeof SCREENSHOT_REGIONS)[number];

/**
 * The surfaces that must pass the visual quality loop before release.
 */
export const WORKBENCH_SURFACES_REQUIRING_VISUAL_QA = [
  "home",
  "my-work",
  "account-360",
  "account-health",
  "kpi-detail",
  "signal-drill-down",
  "work-queue",
  "approval-review",
  "twin-recommendation-panel",
  "connected-ecosystem-status",
  ...ACCOUNT_SCREENSHOT_STATES,
] as const;
