import { parseApprovalOutcome, type ApprovalOutcome } from "./approval-workflow";
// Bundle only the dependency-free Fabric vocabulary, not its private runtime.
import { isGovernanceDecisionOutcome, type GovernanceDecisionOutcome } from "@spineworkspace/types/governance-outcomes";

export const GOVERNANCE_CONSOLE_VIEWS = ["activity", "executions", "audit", "traces", "observability", "policies"] as const;
export type GovernanceConsoleView = typeof GOVERNANCE_CONSOLE_VIEWS[number];
export const isGovernanceConsoleView = (value: unknown): value is GovernanceConsoleView => GOVERNANCE_CONSOLE_VIEWS.some(view => view === value);
export interface GovernanceConsoleRow {
  planId: string; capabilityId: string; risk: string; requestedAt: string; correlationId: string;
  policyDecision: GovernanceDecisionOutcome; policySnapshotId: string; outcome: ApprovalOutcome;
}
export interface GovernanceConsolePolicy {
  source: "default" | "persisted"; id: string; version: string; hash: string;
  approvalRiskThreshold: string; approvalReversibilities: string[]; blockedRiskThreshold?: string;
  blockedCapabilityIds: string[]; approverRoles: string[]; decisionTtlSeconds: number; evidenceRequirements: string[];
}
export interface GovernancePolicyChange {
  id: string; policyId: string; previousPolicyId: string; version: string; changedBy: string; changedAt: string; reason: string;
}
export interface GovernanceConsoleEvidence {
  version: "governance-console.v1";
  scope: { tenantId: string; workspaceId: string; principalId: string };
  view: GovernanceConsoleView; asOf: string; rows: GovernanceConsoleRow[]; truncated: boolean;
  policy?: GovernanceConsolePolicy; policyChanges?: GovernancePolicyChange[];
  counts: { sampleSize: number; policyBlocked: number; awaitingReview: number; approved: number; rejected: number;
    claimed: number; receipts: number; unreceiptedClaims: number; independentlyVerified: number };
}
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const text = (value: unknown, max = 240): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
const instant = (value: unknown): value is string => text(value) && Number.isFinite(Date.parse(value));
const strings = (value: unknown, limit = 100): value is string[] => Array.isArray(value) && value.length <= limit && value.every(item => text(item));
export function governanceConsoleCounts(rows: GovernanceConsoleRow[]): GovernanceConsoleEvidence["counts"] {
  return { sampleSize: rows.length,
    policyBlocked: rows.filter(row => row.policyDecision === "blocked").length,
    awaitingReview: rows.filter(row => row.policyDecision === "approval_required" && !row.outcome.decision && !row.outcome.execution).length,
    approved: rows.filter(row => row.outcome.decision?.decision === "approve").length,
    rejected: rows.filter(row => row.outcome.decision?.decision === "reject").length,
    claimed: rows.filter(row => row.outcome.execution !== null).length,
    receipts: rows.filter(row => row.outcome.execution?.receipt).length,
    unreceiptedClaims: rows.filter(row => row.outcome.execution && !row.outcome.execution.receipt).length,
    independentlyVerified: rows.filter(row => row.outcome.complete).length };
}
/** Reconstruct only bounded public evidence and check counts against actual rows. */
export function parseGovernanceConsoleEvidence(value: unknown, expected: GovernanceConsoleEvidence["scope"], expectedView?: GovernanceConsoleView): GovernanceConsoleEvidence | null {
  const body = object(value), scope = object(body?.scope);
  if (!body || body.version !== "governance-console.v1" || !scope || scope.tenantId !== expected.tenantId ||
    scope.workspaceId !== expected.workspaceId || scope.principalId !== expected.principalId ||
    !isGovernanceConsoleView(body.view) || (expectedView && body.view !== expectedView) || !instant(body.asOf) ||
    !Array.isArray(body.rows) || body.rows.length > 50 || typeof body.truncated !== "boolean") return null;
  const rows: GovernanceConsoleRow[] = [];
  for (const candidate of body.rows) {
    const row = object(candidate);
    if (!row || !text(row.planId) || rows.some(existing => existing.planId === row.planId) || !text(row.capabilityId) ||
      !text(row.correlationId) || !["low", "medium", "high", "critical"].includes(String(row.risk)) ||
      !instant(row.requestedAt) || !isGovernanceDecisionOutcome(row.policyDecision) || !text(row.policySnapshotId)) return null;
    const outcome = parseApprovalOutcome(row.outcome, { ...expected, planId: row.planId });
    if (!outcome) return null;
    rows.push({ planId: row.planId, capabilityId: row.capabilityId, risk: row.risk as string, requestedAt: row.requestedAt,
      correlationId: row.correlationId, policyDecision: row.policyDecision, policySnapshotId: row.policySnapshotId, outcome });
  }
  const counts = governanceConsoleCounts(rows), supplied = object(body.counts);
  if (!supplied || Object.entries(counts).some(([key, count]) => supplied[key] !== count)) return null;
  let policy: GovernanceConsolePolicy | undefined;
  let policyChanges: GovernancePolicyChange[] | undefined;
  if (body.view === "policies") {
    const p = object(body.policy);
    if (rows.length || !p || !["default", "persisted"].includes(String(p.source)) || !text(p.id) || !text(p.version) ||
      typeof p.hash !== "string" || !/^[a-f0-9]{64}$/.test(p.hash) ||
      !["low", "medium", "high", "critical"].includes(String(p.approvalRiskThreshold)) ||
      (p.blockedRiskThreshold !== undefined && !["low", "medium", "high", "critical"].includes(String(p.blockedRiskThreshold))) ||
      !strings(p.approvalReversibilities) || !strings(p.blockedCapabilityIds) || !strings(p.approverRoles) || !strings(p.evidenceRequirements) ||
      typeof p.decisionTtlSeconds !== "number" || !Number.isSafeInteger(p.decisionTtlSeconds) || p.decisionTtlSeconds < 1 ||
      !Array.isArray(body.policyChanges) || body.policyChanges.length > 50) return null;
    policy = { source: p.source as GovernanceConsolePolicy["source"], id: p.id, version: p.version, hash: p.hash,
      approvalRiskThreshold: p.approvalRiskThreshold as string, approvalReversibilities: [...p.approvalReversibilities],
      ...(typeof p.blockedRiskThreshold === "string" ? { blockedRiskThreshold: p.blockedRiskThreshold } : {}),
      blockedCapabilityIds: [...p.blockedCapabilityIds], approverRoles: [...p.approverRoles], decisionTtlSeconds: p.decisionTtlSeconds, evidenceRequirements: [...p.evidenceRequirements] };
    policyChanges = [];
    for (const candidate of body.policyChanges) {
      const change = object(candidate);
      if (!change || !text(change.id) || !text(change.policyId) || !text(change.previousPolicyId) || !text(change.version) ||
        !text(change.changedBy) || !instant(change.changedAt) || !text(change.reason, 2000) || policyChanges.some(row => row.id === change.id)) return null;
      policyChanges.push({ id: change.id, policyId: change.policyId, previousPolicyId: change.previousPolicyId, version: change.version,
        changedBy: change.changedBy, changedAt: change.changedAt, reason: change.reason });
    }
  } else if (body.policy !== undefined || body.policyChanges !== undefined) return null;
  return { version: "governance-console.v1", scope: { ...expected }, view: body.view, asOf: body.asOf, rows, truncated: body.truncated,
    ...(policy ? { policy, policyChanges } : {}), counts };
}
