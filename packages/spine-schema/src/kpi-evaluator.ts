/**
 * Deterministic KPI evaluator core.
 *
 * Pure and versioned: given a KPI requirement, its declared inputs, and the
 * domain coverage/quality assessment, produce either a CanonicalKPISignal
 * draft or an explicit non-emission with the reason. The gate matrix runs
 * before any scoring — a KPI may be displayed with an incomplete/stale
 * label, but may not emit a high-confidence signal or decisive work unless
 * coverage and quality permit it.
 *
 * This module decides *whether* a signal should exist and *what it says*.
 * Persistence goes through Pipeline; lifecycle transitions happen only on
 * re-evaluated evidence, never on a user dismissing related work.
 */

import { computeKPIVariance, evaluateKPIStatus, type KPIStatus } from "./kpi.js";
import type {
  CanonicalKPISignal,
  ContextCoverageStatus,
  ContextDomainCoverage,
  ContextQualityStatus,
  KPIRequirement,
  SignalLifecycle,
} from "./kpi-requirements.js";

// ── Evaluation gate ─────────────────────────────────────────────────────────

export interface EvaluationGate {
  /** How the KPI may be displayed. */
  displayLabel:
    | "full"
    | "stale"
    | "partial"
    | "needs_permission"
    | "cannot_assess"
    | "unconfirmed"
    | "conflicting";
  /** Whether a business-risk signal may be emitted at all. */
  mayEmitSignal: boolean;
  /** What kind of work (if any) may be created from the evaluation. */
  mayCreateWork: "allowed" | "review_only" | "context_work_only" | "none";
  /** Hard ceiling on emitted confidence. */
  confidenceCap: number;
  reason: string;
}

/**
 * The coverage × quality decision matrix. Worst required domain drives the
 * gate — a single unmet required domain prevents full assessment.
 */
export function assessEvaluationGate(
  domains: ContextDomainCoverage[],
  requirement: KPIRequirement
): EvaluationGate {
  const required = new Set(requirement.requiredDomains);
  const relevant = domains.filter((d) => required.has(d.domain));
  const worst = relevant.reduce<ContextCoverageStatus>(
    (w, d) => (order.indexOf(d.coverage) > order.indexOf(w) ? d.coverage : w),
    "met"
  );
  const anyConflicting = relevant.some((d) => d.quality === "conflicting");
  const anyStale = relevant.some((d) => d.quality === "stale");
  const metCount = relevant.filter((d) => d.coverage === "met").length;
  const coverageFraction = relevant.length ? metCount / relevant.length : 0;
  const strict = requirement.freshnessPolicy === "strict";

  if (anyConflicting) {
    return {
      displayLabel: "conflicting",
      mayEmitSignal: false,
      mayCreateWork: "context_work_only",
      confidenceCap: 0,
      reason:
        "Sources disagree — flag uncertainty and reconcile rather than silently choosing a value.",
    };
  }
  switch (worst) {
    case "unresolved":
      return {
        displayLabel: "unconfirmed",
        mayEmitSignal: false,
        mayCreateWork: "none",
        confidenceCap: 0,
        reason: "Could not confirm required context — no inference from absence.",
      };
    case "unmet":
      return {
        displayLabel: "cannot_assess",
        mayEmitSignal: false,
        mayCreateWork: "context_work_only",
        confidenceCap: 0,
        reason: "Required context is missing — the KPI cannot be fully evaluated.",
      };
    case "restricted":
      return {
        displayLabel: "needs_permission",
        mayEmitSignal: false,
        mayCreateWork: "context_work_only",
        confidenceCap: 0,
        reason:
          "Required context exists but needs permission — no business-risk claim from unavailable data.",
      };
    case "partially_met":
      return {
        displayLabel: "partial",
        mayEmitSignal: !strict,
        mayCreateWork: "context_work_only",
        confidenceCap: 0.4,
        reason: "Only part of the required context is usable — warning-level assessment at most.",
      };
    case "met":
      if (coverageFraction < requirement.minimumCoverage) {
        return {
          displayLabel: "partial",
          mayEmitSignal: !strict,
          mayCreateWork: "context_work_only",
          confidenceCap: 0.4,
          reason: "Coverage below the KPI's minimum — partial assessment only.",
        };
      }
      if (anyStale) {
        return {
          displayLabel: "stale",
          mayEmitSignal: !strict,
          mayCreateWork: "review_only",
          confidenceCap: 0.6,
          reason:
            "Required context is covered but stale — mark the value stale; prefer refresh/review work.",
        };
      }
      return {
        displayLabel: "full",
        mayEmitSignal: true,
        mayCreateWork: "allowed",
        confidenceCap: 1,
        reason: "Required context is met and current.",
      };
  }
}

const order: ContextCoverageStatus[] = [
  "met",
  "partially_met",
  "restricted",
  "unmet",
  "unresolved",
];

// ── KPI evaluation ──────────────────────────────────────────────────────────

export interface KPIEvaluationInput {
  /** Observed field values keyed by required-input field name. */
  inputs: Record<string, number | string | undefined>;
  /** Prior evaluated value for variance, if known. */
  priorValue?: number;
  /** Per-domain coverage/quality from discovery/context assembly. */
  coverage: ContextDomainCoverage[];
  /** Evidence references backing the inputs. */
  evidenceRefs?: string[];
  /** Source freshness per provider/domain. */
  sourceFreshness?: Record<string, string>;
}

export interface KPIEvaluationResult {
  signal: CanonicalKPISignal | null;
  gate: EvaluationGate;
  value?: number;
  kpiStatus: KPIStatus | "unknown";
  confidence: number;
  missingRequiredInputs: string[];
  /**
   * When evaluation succeeded but the condition no longer holds, this tells
   * the caller to resolve the existing signal at dedupeKey. Resolution is
   * evidence-driven — a recovered KPI resolves the signal; completing related
   * work does not.
   */
  resolution?: { dedupeKey: string; lifecycle: SignalLifecycle; reason: string };
}

const DEFAULT_DEFINITION_VERSION = "1.0.0";

/**
 * Evaluate one KPI requirement for one entity. Deterministic: identical
 * inputs produce identical output including the dedupe key.
 */
export function evaluateKPI(params: {
  requirement: KPIRequirement;
  tenantId: string;
  entityRef: string;
  input: KPIEvaluationInput;
  kpiDefinitionVersion?: string;
  now?: Date;
  signalId?: string;
}): KPIEvaluationResult {
  const { requirement, tenantId, entityRef, input } = params;
  const now = params.now ?? new Date();
  const version = params.kpiDefinitionVersion ?? DEFAULT_DEFINITION_VERSION;

  const missingRequiredInputs = requirement.requiredInputs
    .filter((i) => i.required && input.inputs[i.field] === undefined)
    .map((i) => i.field);

  const gate = assessEvaluationGate(input.coverage, requirement);
  if (missingRequiredInputs.length > 0 && gate.mayEmitSignal) {
    gate.mayEmitSignal = false;
    gate.confidenceCap = 0.4;
    gate.reason = `Missing required inputs: ${missingRequiredInputs.join(", ")}.`;
  }

  const value = computeValue(requirement, input.inputs, now);
  const kpiStatus = computeStatus(requirement, value, input.inputs);
  const variance =
    typeof value === "number" && typeof input.priorValue === "number"
      ? computeKPIVariance(value, input.priorValue)
      : undefined;

  const baseConfidence =
    missingRequiredInputs.length === 0 && gate.confidenceCap === 1 ? 0.9 : gate.confidenceCap * 0.9;
  const confidence = Math.min(baseConfidence, gate.confidenceCap);

  const thresholdCrossed = kpiStatus === "at_risk" || kpiStatus === "breached";
  const materialChange = variance !== undefined && Math.abs(variance.variance_percent) >= 20;
  const shouldEmit =
    gate.mayEmitSignal &&
    ((thresholdCrossed && requirement.signalPolicy.emitOn.some((s) => s !== "material_change")) ||
      (materialChange && requirement.signalPolicy.emitOn.includes("material_change")));

  const dedupeKey = buildDedupeKey(tenantId, entityRef, requirement.kpiId, version);

  const signal: CanonicalKPISignal | null = shouldEmit
    ? {
        signalId: params.signalId ?? dedupeKey,
        tenantId,
        entityRef,
        kpiId: requirement.kpiId,
        kpiDefinitionVersion: version,
        status: toSignalStatus(kpiStatus),
        severity: toSeverity(kpiStatus, materialChange),
        observedValue: value,
        priorValue: input.priorValue,
        variance,
        coverage: worstCoverage(input.coverage, requirement),
        quality: worstQuality(input.coverage, requirement),
        confidence,
        explanation: buildExplanation(requirement, value, input.inputs, missingRequiredInputs, now),
        evidenceRefs: input.evidenceRefs ?? [],
        sourceFreshness: input.sourceFreshness ?? {},
        recommendedWork: requirement.signalPolicy.recommendedWorkTemplate
          ? {
              templateId: requirement.signalPolicy.recommendedWorkTemplate,
              objective: `${requirement.name}: ${entityRef}`,
            }
          : undefined,
        dedupeKey,
        lifecycle: "detected",
        evaluatedAt: now.toISOString(),
      }
    : null;

  // Evaluated on met+current evidence and the condition recovered → the
  // caller should resolve the existing signal. Gate-blocked or stale-quality
  // evaluations produce no resolution — inability to evaluate, or stale
  // evidence, is not proof of recovery.
  const resolution =
    !signal &&
    gate.displayLabel === "full" &&
    (kpiStatus === "achieved" || kpiStatus === "on_track")
      ? {
          dedupeKey,
          lifecycle: "resolved" as SignalLifecycle,
          reason: `Re-evaluated evidence: ${requirement.name} returned to ${kpiStatus}.`,
        }
      : undefined;

  return { signal, gate, value, kpiStatus, confidence, missingRequiredInputs, resolution };
}

function computeValue(
  requirement: KPIRequirement,
  inputs: Record<string, number | string | undefined>,
  now: Date
): number | undefined {
  const num = (f: string) => {
    const v = inputs[f];
    return typeof v === "number" ? v : undefined;
  };
  switch (requirement.kpiId) {
    case "acct.renewal_timing": {
      const date = inputs["renewal_date"];
      if (typeof date !== "string") return undefined;
      const t = Date.parse(date);
      if (Number.isNaN(t)) return undefined;
      return Math.round((t - now.getTime()) / (24 * 60 * 60 * 1000));
    }
    case "acct.usage_trend": {
      const current = num("usage_history");
      const baseline = num("account_baseline");
      if (current === undefined || baseline === undefined || baseline === 0) return undefined;
      return ((current - baseline) / baseline) * 100;
    }
    case "acct.escalation_exposure":
      return num("open_cases");
    case "acct.payment_risk":
      return num("overdue_balance") ?? num("overdue_days");
    case "acct.commitment_completion":
      return num("commitments");
    default:
      return num("value");
  }
}

function computeStatus(
  requirement: KPIRequirement,
  value: number | undefined,
  inputs: Record<string, number | string | undefined>
): KPIStatus | "unknown" {
  if (value === undefined) return "unknown";
  const t = requirement.evaluationPolicy.threshold || {};
  switch (requirement.kpiId) {
    case "acct.renewal_timing":
      // Fewer days remaining = worse; a plan mitigates.
      if (inputs["renewal_plan_exists"] === "true" || inputs["renewal_plan_exists"] === "1") {
        return value <= (t.days_to_renewal ?? 90) ? "on_track" : "achieved";
      }
      return evaluateKPIStatus({
        value,
        target: t.days_to_renewal ?? 90,
        direction: "higher_is_better",
      });
    case "acct.usage_trend":
      // Value is % change vs baseline; negative is decline.
      return value <= -(t.decline_percent ?? 20) ? "breached" : value < 0 ? "at_risk" : "on_track";
    case "acct.escalation_exposure":
      return value >= (t.critical_open_cases ?? 1) ? "breached" : "achieved";
    case "acct.payment_risk":
      return value >= (t.overdue_days ?? 30) ? "breached" : value > 0 ? "at_risk" : "achieved";
    case "acct.commitment_completion":
      return value >= (t.overdue_commitments ?? 1) ? "breached" : "achieved";
    default:
      return "unknown";
  }
}

function toSignalStatus(status: KPIStatus | "unknown"): CanonicalKPISignal["status"] {
  switch (status) {
    case "achieved":
    case "on_track":
      return "healthy";
    case "at_risk":
      return "at_risk";
    case "breached":
      return "critical";
    default:
      return "unknown";
  }
}

function toSeverity(
  status: KPIStatus | "unknown",
  materialChange: boolean
): CanonicalKPISignal["severity"] {
  if (status === "breached") return "critical";
  if (status === "at_risk") return materialChange ? "high" : "medium";
  return "low";
}

function worstCoverage(
  domains: ContextDomainCoverage[],
  requirement: KPIRequirement
): ContextCoverageStatus {
  const required = new Set(requirement.requiredDomains);
  return domains
    .filter((d) => required.has(d.domain))
    .reduce<ContextCoverageStatus>(
      (w, d) => (order.indexOf(d.coverage) > order.indexOf(w) ? d.coverage : w),
      "met"
    );
}

function worstQuality(
  domains: ContextDomainCoverage[],
  requirement: KPIRequirement
): ContextQualityStatus {
  const qOrder: ContextQualityStatus[] = [
    "current",
    "low_confidence",
    "incomplete",
    "stale",
    "conflicting",
    "unknown",
  ];
  const required = new Set(requirement.requiredDomains);
  return domains
    .filter((d) => required.has(d.domain))
    .reduce<ContextQualityStatus>(
      (w, d) => (qOrder.indexOf(d.quality) > qOrder.indexOf(w) ? d.quality : w),
      "current"
    );
}

function buildExplanation(
  requirement: KPIRequirement,
  value: number | undefined,
  inputs: Record<string, number | string | undefined>,
  missing: string[],
  now: Date
): string {
  const parts: string[] = [];
  switch (requirement.kpiId) {
    case "acct.renewal_timing":
      if (value !== undefined)
        parts.push(`Renewal is in ${value} days${value < 0 ? " (overdue)" : ""}.`);
      if (!inputs["renewal_plan_exists"] || inputs["renewal_plan_exists"] === "false")
        parts.push("No active renewal review plan is recorded.");
      break;
    case "acct.usage_trend":
      if (value !== undefined)
        parts.push(`Usage changed ${value.toFixed(0)}% over the baseline period.`);
      break;
    case "acct.escalation_exposure":
      if (value !== undefined) parts.push(`${value} open case(s) meet the escalation threshold.`);
      break;
    case "acct.payment_risk":
      if (value !== undefined) parts.push(`Payment exposure is at ${value}.`);
      break;
    case "acct.commitment_completion":
      if (value !== undefined) parts.push(`${value} customer commitment(s) are overdue.`);
      break;
    default:
      if (value !== undefined) parts.push(`Observed value: ${value}.`);
  }
  if (missing.length) parts.push(`Missing: ${missing.join(", ")}.`);
  return parts.join(" ") || `${requirement.name} evaluated at ${now.toISOString()}.`;
}

/**
 * Deterministic idempotency key: same tenant + entity + KPI + definition
 * version → same key. The signal row tracks the *condition*; its status and
 * lifecycle move via re-evaluation, so state is deliberately NOT part of the
 * key — escalation updates the existing signal rather than creating a new
 * one. Pipeline upserts ON CONFLICT (signal_id), and signalId defaults to
 * this key, making re-evaluation idempotent by construction.
 */
export function buildDedupeKey(
  tenantId: string,
  entityRef: string,
  kpiId: string,
  definitionVersion: string
): string {
  return `${tenantId}:${entityRef}:${kpiId}:${definitionVersion}`;
}

// ── Lifecycle transitions ───────────────────────────────────────────────────

/**
 * Advance a signal's lifecycle based on re-evaluated evidence. The critical
 * invariant: resolution requires the KPI condition to recover, evidence to
 * expire, or source invalidation — a user completing related Work does not
 * close the signal.
 */
export function nextSignalLifecycle(
  current: SignalLifecycle,
  evaluation: {
    conditionHolds: boolean;
    evidenceFresh: boolean;
    sourceValid: boolean;
    workAcknowledged?: boolean;
    workInProgress?: boolean;
    humanSuppressed?: boolean;
  }
): SignalLifecycle {
  if (!evaluation.sourceValid) return "invalidated";
  if (!evaluation.evidenceFresh) return "expired";
  if (!evaluation.conditionHolds) return "resolved";
  if (evaluation.humanSuppressed) return "suppressed";
  if (evaluation.workInProgress) return "in_progress";
  if (evaluation.workAcknowledged) return "acknowledged";
  return current === "detected" ? "active" : current;
}
