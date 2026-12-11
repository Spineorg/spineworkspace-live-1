/**
 * WorkbenchProjection Mapper — SharedWorkbench (internal) → WorkbenchProjection (browser DTO).
 *
 * This is the projection mapper / redaction layer in the frozen contract
 * relationship:
 *
 *   internal model (SharedWorkbench / SharedWorkbenchProjection)
 *   → projection mapper / redaction layer  ← THIS FILE
 *   → WorkbenchProjection (browser-safe, versioned, user-facing)
 *   → browser
 *
 * The browser contract stays stable while internal composition evolves. The two
 * contracts do not evolve independently — the mapping tests in
 * workbench-projection-mapper.test.ts assert the deterministic derivation.
 *
 * The mapper applies three responsibilities:
 *   1. SHAPE — translate internal snake_case runtime fields into the
 *      browser-safe camelCase view-model contract.
 *   2. REDACT — strip internal-only fields (provider credentials, raw source
 *      ids, internal provenance internals) that must never reach the browser.
 *   3. RESOLVE — compute freshness/coverage status and the action lifecycle
 *      posture the user must be able to see.
 */

import type {
  WorkbenchProjection,
  KPIViewModel,
  SignalCard,
  WorkViewModel,
  EntityViewModel,
  EvidenceViewModel,
  ActionViewModel,
  ApprovalCard,
  TwinViewModel,
  NavigationItem,
  WorkbenchRoute,
  DomainCoverage,
  ContextFreshness,
  EntitySynthesisReadiness,
  ProjectionCoverageBlock,
} from "@spineworkspace/contracts";

import type { SharedWorkbench, Signal, AvailableAction, Proposal, SpineEntity } from "../types";
import {
  evaluateWorkbenchProjectionCoverage,
  projectionClaimIsSubstantiated,
} from "../evaluators/projection-coverage-evaluator";

// ─── Freshness / coverage resolution ────────────────────────────────────────

/**
 * Resolve overall context freshness from the readiness report + provenance.
 * The context header surfaces this so the user can see whether the information
 * is current, partial, restricted, or stale.
 */
function resolveFreshness(wb: SharedWorkbench): ContextFreshness {
  const state = wb.readiness?.overall_state;
  if (state === "live") return "current";
  if (state === "seeded") return "partial";
  if (state === "adding") return "partial";
  return "unknown";
}

/**
 * Resolve per-domain coverage/quality from the readiness buckets. Each bucket
 * reports a capability's coverage, completeness, freshness, and confidence —
 * these map onto the coverage/quality vocabulary the browser contract requires.
 */
function resolveCoverage(wb: SharedWorkbench): DomainCoverage[] {
  const buckets = wb.readiness?.buckets ?? [];
  return buckets.map((b) => ({
    domain: b.capability,
    coverage:
      b.state === "live"
        ? "met"
        : b.state === "seeded"
          ? "partially_met"
          : b.state === "adding"
            ? "partially_met"
            : "unmet",
    quality: b.freshness >= 0.8 ? "current" : b.freshness >= 0.5 ? "stale" : "incomplete",
    message: b.blockers && b.blockers.length > 0 ? b.blockers.join("; ") : undefined,
  }));
}

// ─── KPI mapping ────────────────────────────────────────────────────────────

function mapKpis(wb: SharedWorkbench): KPIViewModel[] {
  const kpis = wb.business_kpis ?? [];
  return kpis.map((k: any) => ({
    kpiId: k.kpi_id ?? k.id ?? "unknown",
    name: k.name ?? k.kpi_name ?? "KPI",
    value:
      typeof k.current_value === "number"
        ? k.current_value
        : typeof k.value === "number"
          ? k.value
          : "—",
    unit: k.unit,
    status: resolveKpiStatus(k),
    explanation: k.explanation ?? k.business_question,
    freshness: k.freshness as ContextFreshness | undefined,
    coverageOrLimitation: k.coverage_limitation ?? k.limitation ?? k.value_state,
    evidenceRef: k.evidence_ref ?? k.evidenceRef ?? k.provenance?.source_id,
  }));
}

function resolveKpiStatus(k: any): KPIViewModel["status"] {
  if (k.evaluation_status) {
    switch (k.evaluation_status) {
      case "on_track":
      case "achieved":
        return "healthy";
      case "at_risk":
        return "at_risk";
      case "off_track":
      case "breached":
        return "critical";
      default:
        return "unknown";
    }
  }
  if (k.status) return k.status;
  if (typeof k.current_value === "number" && typeof k.target_value === "number") {
    const ratio = k.current_value / Math.max(k.target_value, 1);
    if (ratio >= 1) return "healthy";
    if (ratio >= 0.7) return "at_risk";
    return "critical";
  }
  return "unknown";
}

// ─── Signal mapping ─────────────────────────────────────────────────────────

function mapSignals(wb: SharedWorkbench): SignalCard[] {
  const signals = wb.signals ?? [];
  return signals.map((s: Signal) => {
    const meta = s.metadata ?? {};
    const work = meta.work as Record<string, any> | undefined;
    return {
      signalId: s.id,
      severity: s.severity,
      title: s.title,
      description: s.description,
      linkedKpi: meta.kpi_id ?? meta.kpiId,
      linkedWorkRef: meta.work_id ?? meta.workId ?? work?.work_id,
      status: s.read ? "acknowledged" : "new",
      generatedAt: s.timestamp,
      // Canonical KPI-condition fields — absent on legacy intelligence signals.
      lifecycle: meta.lifecycle,
      coverage: meta.coverage,
      quality: meta.quality,
      confidence: meta.confidence,
      sourceFreshness: meta.source_freshness,
      evidenceRefs: Array.isArray(meta.evidence)
        ? meta.evidence.map((e: unknown) =>
            e && typeof e === "object"
              ? [(e as Record<string, unknown>).source, (e as Record<string, unknown>).record_id]
                  .filter(Boolean)
                  .join(":")
              : String(e)
          )
        : undefined,
      validUntil: meta.valid_until,
      linkedWork: work
        ? {
            workId: work.work_id,
            title: work.title,
            status: work.status,
            priority: work.priority,
            ownerId: work.owner_id,
            nextAction: work.next_action,
            dueAt: work.due_at,
            chainState: work.chain_state,
            verificationState: work.verification_state,
            reconciliationState: work.reconciliation_state,
          }
        : undefined,
    };
  });
}

// ─── Work mapping ───────────────────────────────────────────────────────────

function mapWork(wb: SharedWorkbench): WorkViewModel[] {
  const tasks = wb.tasks ?? [];
  return tasks.map((t: SpineEntity) => ({
    workId: t.id,
    title: t.name ?? "Untitled work",
    owner: t.assignee ?? t.metadata?.owner ?? "Unassigned",
    status: t.status ?? "Open",
    lifecycle: t.metadata?.lifecycle,
    relatedSignalRef: t.metadata?.signal_id ?? t.metadata?.signalId,
    approvalState: resolveApprovalState(t),
    dueDate: t.due_date,
    evidenceRef: t.metadata?.evidence_ref ?? t.metadata?.evidenceRef,
  }));
}

function resolveApprovalState(t: SpineEntity): WorkViewModel["approvalState"] {
  const s = t.metadata?.approval_state ?? t.metadata?.approvalState;
  if (s === "pending") return "pending";
  if (s === "approved") return "approved";
  if (s === "rejected") return "rejected";
  return "none";
}

// ─── Entity mapping ─────────────────────────────────────────────────────────

function readMetaString(meta: Record<string, unknown>, key: string): string | undefined {
  const value = meta[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function mapEntities(wb: SharedWorkbench): EntityViewModel[] {
  const out: EntityViewModel[] = [];
  for (const [entityType, list] of Object.entries(wb.entities ?? {})) {
    for (const e of list) {
      const meta = (e.metadata ?? {}) as Record<string, unknown>;
      out.push({
        entityId: e.id,
        entityType,
        displayName: e.name ?? e.company_name ?? e.id,
        fields: {
          status: e.status,
          healthScore: e.health_score,
          arr: e.arr,
          industry: readMetaString(meta, "industry"),
          owner: readMetaString(meta, "owner") ?? e.assignee,
          daysToRenewal: meta.days_to_renewal ?? meta.daysToRenewal,
        },
      });
    }
  }
  return out;
}

// ─── Evidence mapping ───────────────────────────────────────────────────────

function mapEvidence(wb: SharedWorkbench): EvidenceViewModel[] {
  // Evidence comes from the KnowledgeContext topic summaries + learnings —
  // the derived intelligence layer, never canonical. Map to evidence refs.
  const topics = wb.knowledge?.topic_summaries ?? [];
  const learnings = wb.knowledge?.learnings ?? [];
  const out: EvidenceViewModel[] = [];
  for (const t of topics) {
    out.push({
      evidenceId: t.id,
      subjectRef: t.source_entities?.[0],
      source: "Spine Knowledge",
      type: "record",
      title: t.topic,
      summary: t.summary,
      observedAt: t.last_updated,
    });
  }
  for (const l of learnings) {
    out.push({
      evidenceId: l.id,
      source: "Learning",
      type: "event",
      title: (l as any).title ?? l.id,
      summary: (l as any).summary,
      observedAt: (l as any).created_at,
    });
  }
  return out;
}

// ─── Action mapping ─────────────────────────────────────────────────────────

function mapActions(wb: SharedWorkbench): ActionViewModel[] {
  const actions = wb.actions ?? [];
  return actions.map((a: AvailableAction) => ({
    actionId: a.id,
    label: a.label,
    permitted: resolveActionPermitted(a, wb),
    restrictionReason: resolveRestrictionReason(a, wb),
    lifecycleState: "proposed",
    destructive: a.metadata?.destructive === true,
    executionStatus: a.metadata?.execution_status,
    verificationStatus: a.metadata?.verification_status,
  }));
}

function resolveActionPermitted(a: AvailableAction, wb: SharedWorkbench): boolean {
  // An action is permitted if its capability is resolved and the user is
  // authorized. Approval-gated actions are still permitted but flagged.
  const cap = (wb.capabilities ?? []).find((c) => c.id === a.capability_id);
  if (!cap) return false;
  return cap.status === "available" || cap.status === "active" || cap.status === "configured";
}

function resolveRestrictionReason(a: AvailableAction, wb: SharedWorkbench): string | undefined {
  const cap = (wb.capabilities ?? []).find((c) => c.id === a.capability_id);
  if (!cap) return "No authorized capability available for this action.";
  if (cap.status === "degraded") return "Capability is degraded — source may be stale.";
  if (cap.status === "unavailable") return "Capability is unavailable.";
  return undefined;
}

// ─── Approval mapping ───────────────────────────────────────────────────────

function mapApprovals(wb: SharedWorkbench): ApprovalCard[] {
  const proposals = wb.twinContext?.recent_proposals ?? [];
  return proposals.map((p: Proposal) => ({
    approvalId: p.id,
    title: p.title,
    status: p.status,
    requiredAuthority:
      (p.metadata?.required_authority as ApprovalCard["requiredAuthority"]) ?? "human_approval",
    requestedAt: p.created_at,
    workRef: p.metadata?.work_id ?? p.metadata?.workId,
    actionRef: p.metadata?.action_id ?? p.metadata?.actionId,
  }));
}

// ─── Twin mapping ───────────────────────────────────────────────────────────

function mapTwin(wb: SharedWorkbench): TwinViewModel {
  const proposals = wb.twinContext?.recent_proposals ?? [];
  const pending = proposals.filter((p) => p.status === "pending");
  const latestSignal = (wb.signals ?? [])[0];
  return {
    whatChanged: latestSignal?.title,
    whyItMatters: latestSignal?.description,
    preparedNextStep: pending[0]?.description,
    preparedWorkRef: pending[0]?.metadata?.work_id ?? pending[0]?.metadata?.workId,
    recommendationReady: pending.length > 0,
  };
}

// ─── Navigation mapping ─────────────────────────────────────────────────────

function mapNavigation(wb: SharedWorkbench): NavigationItem[] {
  const nav = wb.profile?.navigation;
  if (!nav) return [];
  const items: NavigationItem[] = [];
  for (const c of nav.common ?? []) {
    items.push({
      id: c.id,
      label: c.label,
      route: c.href,
      kind: "stable",
      requiresPermission: c.requiredPermission,
    });
  }
  for (const w of nav.work ?? []) {
    items.push({ id: w.id, label: w.label, route: w.path, kind: "work" });
  }
  for (const e of nav.ecosystem ?? []) {
    items.push({
      id: e.id,
      label: e.label,
      route: e.href,
      kind: "stable",
      requiresPermission: e.requiredPermission,
    });
  }
  for (const p of nav.platform ?? []) {
    items.push({
      id: p.id,
      label: p.label,
      route: p.href,
      kind: "stable",
      requiresPermission: p.requiredPermission,
    });
  }
  return items;
}

// ─── Route / workspace resolution ───────────────────────────────────────────

function resolveRoute(
  _wb: SharedWorkbench,
  opts?: { entityRef?: string; workRef?: string; viewId?: string }
): WorkbenchRoute {
  return {
    kind: opts?.entityRef ? "account" : "my_work",
    entityRef: opts?.entityRef,
    workRef: opts?.workRef,
    viewId: opts?.viewId,
  };
}

// ─── Public API ─────────────────────────────────────────────────────────────

export interface MapWorkbenchProjectionOptions {
  route?: { entityRef?: string; workRef?: string; viewId?: string };
}

function mapProjectionCoverage(
  wb: SharedWorkbench,
  viewId: string | undefined
): ProjectionCoverageBlock | undefined {
  const projectionId = viewId ?? (wb.profile?.selectedView as { id?: string } | null)?.id ?? "account-360";
  const evaluation = evaluateWorkbenchProjectionCoverage({
    projectionId,
    capabilities: wb.capabilities ?? [],
  });
  if (!evaluation) return undefined;
  return {
    projectionId: evaluation.contract.projectionId,
    eligibility: evaluation.eligibility,
    displayLabel: evaluation.displayLabel,
    requiredContextDomains: evaluation.contract.requiredContextDomains,
    supportingContextDomains: evaluation.contract.supportingContextDomains,
    satisfiedDomains: evaluation.satisfiedDomains,
    missingRequiredDomains: evaluation.missingRequiredDomains,
    missingSupportingDomains: evaluation.missingSupportingDomains,
    coverage: evaluation.coverage,
    confidence: evaluation.confidence,
    reason: evaluation.reason,
    claimSubstantiated: projectionClaimIsSubstantiated(evaluation),
  };
}

function entitySynthesisFromCoverage(
  coverage: ProjectionCoverageBlock | undefined,
  existing?: EntitySynthesisReadiness
): EntitySynthesisReadiness | undefined {
  if (!coverage) return existing;
  const blockers =
    existing?.blockers ??
    coverage.missingRequiredDomains.map((domain) => ({
      code: `context_domain_missing:${domain}`,
      message: `Required context domain not substantiated: ${domain}`,
      remediationHref: "/platform/connected-ecosystem",
    }));
  return {
    storyReady: coverage.claimSubstantiated,
    stage: coverage.claimSubstantiated ? "synthesis" : coverage.eligibility === "PARTIAL" ? "diagnosis" : "visibility",
    bindingCoverage: coverage.coverage,
    blockers: coverage.claimSubstantiated ? (existing?.blockers ?? []) : blockers,
  };
}

/**
 * Derive a browser-safe WorkbenchProjection from a canonical SharedWorkbench.
 * This is the deterministic derivation the contract relationship requires.
 */
export function mapToWorkbenchProjection(
  wb: SharedWorkbench,
  opts?: MapWorkbenchProjectionOptions
): WorkbenchProjection {
  const projectionCoverage = mapProjectionCoverage(wb, opts?.route?.viewId);
  const entitySynthesis = entitySynthesisFromCoverage(projectionCoverage, undefined);
  return {
    projectionVersion: "v1",
    workspace: {
      id: wb.workspace_id,
      name: wb.workspace_id,
      role: wb.user?.role ?? "member",
      department: wb.department,
      industry: wb.profile?.dimensions?.industryId ?? undefined,
    },
    route: resolveRoute(wb, opts?.route),
    context: {
      bundleId: wb.provenance?.projection_version ?? "unknown",
      generatedAt: wb.composed_at,
      contentHash: wb.provenance?.projection_version ?? "",
      freshness: resolveFreshness(wb),
      coverage: resolveCoverage(wb),
      projectionCoverage,
      entitySynthesis,
    },
    kpis: mapKpis(wb),
    signals: mapSignals(wb),
    work: mapWork(wb),
    entities: mapEntities(wb),
    evidence: mapEvidence(wb),
    actions: mapActions(wb),
    approvals: mapApprovals(wb),
    twin: mapTwin(wb),
    navigation: mapNavigation(wb),
  };
}
