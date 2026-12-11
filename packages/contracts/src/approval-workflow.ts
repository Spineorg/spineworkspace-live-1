/** Version 1: safe, workspace-bound projection of durable Governance authority. */
export interface ApprovalDecisionRecord {
  id: string;
  decision: "approve" | "reject";
  decided_by: string;
  decided_at: string;
  reason: string;
}

export interface ApprovalOutcome {
  scope: { tenantId: string; workspaceId: string };
  execution_plan_id: string;
  governance_decision_id: string;
  plan_hash: string;
  work_id?: string;
  decision: ApprovalDecisionRecord | null;
  history: ApprovalDecisionRecord[];
  execution: {
    id: string;
    claimed_at: string;
    refusal?: { tenantId: string; workspaceId: string; executionId: string; executionPlanId: string; governanceDecisionId: string; planHash: string; id: string; reason: string; refusedAt: string; providerDispatched: false; requiresNewPlan: true };
    receipt: {
      id: string;
      state: string;
      reconciled_at: string;
      expected_effect_count: number;
      matched_effect_count: number;
      independent_readback_count: number;
      verified: boolean;
    } | null;
  } | null;
  complete: boolean;
}

export interface ApprovalWorkResumption {
  scope: { tenantId: string; workspaceId: string; actorId: string };
  planId: string;
  planHash: string;
  work: { id: string; title: string; state: string };
  outcome: ApprovalOutcome;
  continuity: { state: "ready" | "pending"; runId: string | null };
}

export function parseApprovalWorkResumption(value: unknown, expected: {
  tenantId: string; workspaceId: string; actorId: string; planId: string; planHash?: string; workId?: string;
}): ApprovalWorkResumption | null {
  const body = record(value);
  const scope = record(body?.scope);
  const work = record(body?.work);
  const continuity = record(body?.continuity);
  const outcome = parseApprovalOutcome(body?.outcome, expected);
  if (!body || !outcome || !scope || scope.tenantId !== expected.tenantId || scope.workspaceId !== expected.workspaceId || scope.actorId !== expected.actorId ||
    body.planId !== expected.planId || body.planHash !== outcome.plan_hash || !work || !text(work.id) || work.id !== outcome.work_id ||
    (expected.workId !== undefined && work.id !== expected.workId) || typeof work.title !== "string" || work.title.length > 1_000 || !text(work.state) ||
    !continuity || !(continuity.state === "ready" ? outcome.complete && text(continuity.runId, 240) : continuity.state === "pending" && continuity.runId === null)) return null;
  return { scope: { tenantId: expected.tenantId, workspaceId: expected.workspaceId, actorId: expected.actorId }, planId: expected.planId, planHash: outcome.plan_hash,
    work: { id: work.id, title: work.title, state: work.state }, outcome,
    continuity: { state: continuity.state as "ready" | "pending", runId: typeof continuity.runId === "string" ? continuity.runId : null } };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}
function text(value: unknown, max = 1_000): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}
function date(value: unknown): value is string {
  return text(value) && Number.isFinite(Date.parse(value));
}
function decision(value: unknown): ApprovalDecisionRecord | null {
  const row = record(value);
  if (!row || !text(row.id) || !["approve", "reject"].includes(String(row.decision)) ||
    !text(row.decided_by) || !date(row.decided_at) || typeof row.reason !== "string" || row.reason.length > 4_000) return null;
  return { id: row.id, decision: row.decision as "approve" | "reject", decided_by: row.decided_by,
    decided_at: row.decided_at, reason: row.reason };
}

/** Rebuild the public DTO: tokens and extra owner response fields never pass through. */
export function parseApprovalOutcome(value: unknown, expected: {
  tenantId: string; workspaceId: string; planId: string; planHash?: string;
}): ApprovalOutcome | null {
  const body = record(value);
  const scope = record(body?.scope);
  if (!body || scope?.tenantId !== expected.tenantId || scope.workspaceId !== expected.workspaceId ||
    body.execution_plan_id !== expected.planId || !/^xpl_[\w-]{1,150}$/.test(expected.planId) ||
    !text(body.governance_decision_id) || typeof body.plan_hash !== "string" || !/^[a-f0-9]{64}$/.test(body.plan_hash) ||
    (expected.planHash && body.plan_hash !== expected.planHash) ||
    (body.work_id !== undefined && !text(body.work_id)) ||
    !Array.isArray(body.history) || body.history.length > 2 || typeof body.complete !== "boolean") return null;
  const history: ApprovalDecisionRecord[] = [];
  for (const row of body.history) {
    const parsed = decision(row);
    if (!parsed || history.some((prior) => prior.decision === parsed.decision || prior.id === parsed.id)) return null;
    history.push(parsed);
  }
  const latest = body.decision === null ? null : decision(body.decision);
  if (body.decision !== null && !latest) return null;
  if (JSON.stringify(latest) !== JSON.stringify(history.at(-1) ?? null)) return null;
  if (history.length === 2 && history[1].decision !== "reject") return null;
  let execution: ApprovalOutcome["execution"] = null;
  if (body.execution !== null) {
    const row = record(body.execution);
    if (!row || !text(row.id) || !date(row.claimed_at) || latest?.decision === "reject") return null;
    let receipt: NonNullable<ApprovalOutcome["execution"]>["receipt"] = null;
    if (row.receipt !== null) {
      const r = record(row.receipt);
      if (!r || !text(r.id) || !text(r.state) ||
        !["dispatched", "provider_acknowledged", "reconciling", "reconciled", "partially_reconciled", "reconciliation_failed", "promoted"].includes(r.state) ||
        !date(r.reconciled_at) || Date.parse(r.reconciled_at) < Date.parse(row.claimed_at) || typeof r.verified !== "boolean" ||
        ![r.expected_effect_count, r.matched_effect_count, r.independent_readback_count].every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100)) return null;
      const expectedCount = r.expected_effect_count as number;
      const matched = r.matched_effect_count as number;
      const independent = r.independent_readback_count as number;
      if (independent > matched || matched > expectedCount ||
        (r.verified && (!(r.state === "reconciled" || r.state === "promoted") || !expectedCount || independent !== expectedCount))) return null;
      receipt = { id: r.id, state: r.state, reconciled_at: r.reconciled_at, expected_effect_count: expectedCount,
        matched_effect_count: matched, independent_readback_count: independent, verified: r.verified };
    }
    let refusal: NonNullable<ApprovalOutcome["execution"]>["refusal"];
    if (row.refusal != null) {
      const r = record(row.refusal);
      if (!r || receipt || !text(r.id) || r.id !== `ref_${row.id}` || r.executionId !== row.id || r.tenantId !== expected.tenantId ||
        r.workspaceId !== expected.workspaceId || r.executionPlanId !== expected.planId || r.planHash !== body.plan_hash ||
        r.governanceDecisionId !== body.governance_decision_id || !date(r.refusedAt) || Date.parse(r.refusedAt) < Date.parse(row.claimed_at) ||
        !["execution_authority_revoked", "execution_authority_unavailable", "decision_expired", "approval_token_rejected", "tool_capability_mismatch"].includes(String(r.reason)) ||
        r.providerDispatched !== false || r.requiresNewPlan !== true) return null;
      refusal = { tenantId: expected.tenantId, workspaceId: expected.workspaceId, executionId: row.id, executionPlanId: expected.planId, governanceDecisionId: body.governance_decision_id, planHash: body.plan_hash, id: r.id, reason: String(r.reason), refusedAt: r.refusedAt, providerDispatched: false, requiresNewPlan: true };
    }
    execution = { id: row.id, claimed_at: row.claimed_at, receipt, ...(refusal ? { refusal } : {}) };
  }
  if (body.complete !== (execution?.receipt?.verified === true)) return null;
  return { scope: { tenantId: expected.tenantId, workspaceId: expected.workspaceId }, execution_plan_id: expected.planId,
    governance_decision_id: body.governance_decision_id, plan_hash: body.plan_hash,
    ...(typeof body.work_id === "string" ? { work_id: body.work_id } : {}), decision: latest, history, execution, complete: body.complete };
}

export type ReviewJson = string | number | boolean | null | ReviewJson[] | { [key: string]: ReviewJson };

/** Never approve a truncated/redacted input. Unsafe or oversized inputs require their originating workflow. */
export function reviewableActionInput(value: unknown): ReviewJson | undefined {
  let entries = 0;
  function visit(input: unknown, depth: number): ReviewJson | undefined {
    if (++entries > 500 || depth > 8) return undefined;
    if (input === null) return null;
    if (typeof input === "boolean") return input;
    if (typeof input === "number") return Number.isFinite(input) ? input : undefined;
    if (typeof input === "string") return input.length <= 8_000 &&
      !/(?:\bBearer\s+[\w.-]{12,}|-----BEGIN [\w ]*PRIVATE KEY-----)/i.test(input) ? input : undefined;
    if (!input || typeof input !== "object") return undefined;
    const output: ReviewJson[] | { [key: string]: ReviewJson } = Array.isArray(input) ? [] : {};
    for (const [key, item] of Object.entries(input)) {
      if (key.length > 120 || /(?:password|passwd|secret|token|credential|authorization|cookie|private.?key|api.?key|__proto__|constructor|prototype)/i.test(key)) return undefined;
      const result = visit(item, depth + 1);
      if (result === undefined) return undefined;
      if (Array.isArray(output)) output.push(result);
      else output[key] = result;
    }
    return output;
  }
  const result = visit(value, 0);
  return result !== undefined && JSON.stringify(result).length <= 24_000 ? result : undefined;
}

/** Version 1: the workspace approval queue served at `GET /api/v1/govern/approvals` (newest first, at most 50 rows). */
export const APPROVAL_QUEUE_LIMIT = 50;

/** The Workbench work item a personal HubSpot approval continues; only its grant owner reviews it. */
export interface ApprovalQueueWorkReference {
  grantId: string;
  planId: string;
  workId: string;
}

export type ApprovalQueueEntry = { issuedAt: string; expiresAt: string } & (
  | { kind: "workspace"; capabilityId: string; planId: string; risk: string }
  | { kind: "personal_hubspot"; work?: ApprovalQueueWorkReference }
);

/** What a host reports after reading the queue. `unbound`: the host has no Gateway to ask. */
export type ApprovalQueueResult =
  | { state: "ready"; approvals: ApprovalQueueEntry[]; truncated: boolean }
  | { state: "denied" | "unbound" | "unavailable" };

/** A refused or failed Gateway reply: 401 and 403 mean this session may not read the queue. `null` for success. */
export function approvalQueueStateForStatus(status: number): "denied" | "unavailable" | null {
  if (status === 401 || status === 403) return "denied";
  return status >= 200 && status < 300 ? null : "unavailable";
}

/** Rebuild one queue row; extra fields never pass through. A personal row keeps its work only when every reference is valid. */
export function parseApprovalQueueEntry(value: unknown): ApprovalQueueEntry | null {
  const row = record(value);
  if (!row || typeof row.issuedAt !== "string" || !Number.isFinite(Date.parse(row.issuedAt)) ||
    typeof row.expiresAt !== "string" || !Number.isFinite(Date.parse(row.expiresAt))) return null;
  const { issuedAt, expiresAt } = row;
  if (row.kind === "personal_hubspot") {
    const work = record(row.work);
    if (typeof work?.grantId === "string" && /^[a-f0-9-]{36}$/.test(work.grantId) &&
      typeof work.planId === "string" && /^xpl_[\w-]{1,150}$/.test(work.planId) &&
      typeof work.workId === "string" && work.workId.trim() && work.workId.length <= 240) {
      return { kind: row.kind, issuedAt, expiresAt, work: { grantId: work.grantId, planId: work.planId, workId: work.workId } };
    }
    return { kind: row.kind, issuedAt, expiresAt };
  }
  // The same plan ID the Gateway's review route accepts: a row the host cannot link to is malformed, not hidden.
  if (row.kind !== "workspace" || typeof row.planId !== "string" || !/^xpl_[\w-]{1,150}$/.test(row.planId) ||
    typeof row.capabilityId !== "string" || !row.capabilityId.trim() || row.capabilityId.length > 240 ||
    typeof row.risk !== "string" || !row.risk.trim() || row.risk.length > 40) return null;
  return { kind: row.kind, issuedAt, expiresAt, capabilityId: row.capabilityId, planId: row.planId, risk: row.risk };
}

/** The whole reply, bound to the workspace that asked. One malformed row rejects the reply rather than hiding a plan. */
export function parseApprovalQueue(value: unknown, expected: { tenantId: string; workspaceId: string }):
  { approvals: ApprovalQueueEntry[]; truncated: boolean } | null {
  const body = record(value);
  const scope = record(body?.scope);
  if (!body || scope?.tenantId !== expected.tenantId || scope.workspaceId !== expected.workspaceId ||
    !Array.isArray(body.approvals) || body.approvals.length > APPROVAL_QUEUE_LIMIT || typeof body.truncated !== "boolean") return null;
  const approvals: ApprovalQueueEntry[] = [];
  for (const value of body.approvals) {
    const row = parseApprovalQueueEntry(value);
    if (!row) return null;
    approvals.push(row);
  }
  return { approvals, truncated: body.truncated };
}
