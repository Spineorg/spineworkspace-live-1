/**
 * Work completion on the Pipeline path (Promotion Law).
 *
 * A work record becomes `completed` and `verified_in_source_provider` only here, and only when
 * Hermes' reconciled outcome for that execution has already been promoted into a canonical
 * continuity run (`execution_route = 'hermes'`, `reconciliation_state = 'reconciled'`). The write
 * goes through WorkCanonicalWriter, so it takes a fresh revision and never overwrites a newer one.
 * Callers (the Workbench) submit evidence; they never mutate `spine.work_records` themselves.
 */
import type { NeonSqlFunction } from "./canonical-writer";
import { WorkCanonicalWriter, type CanonicalWorkRecord } from "./work-continuity-writer";

export interface WorkCompletionInput {
  tenantId: string;
  workId: string;
  executionId: string;
  outcomeRefs?: readonly string[];
}

export type WorkCompletionResult =
  | { status: "completed"; workId: string; runId: string }
  | { status: "already_completed"; workId: string; runId: string }
  | { status: "not_promoted" }
  | { status: "not_found" }
  | { status: "superseded" }
  | { status: "failed"; error: string };

const asArray = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "string") {
    try {
      return asArray(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return [];
};
const asObject = (value: unknown): Record<string, unknown> | undefined => {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      return asObject(JSON.parse(value));
    } catch {
      return undefined;
    }
  }
  return undefined;
};
const asText = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;
const asTime = (value: unknown): string | undefined =>
  value instanceof Date ? value.toISOString() : asText(value);

/** The stored row as the writer's record, so a rewrite changes only the completion fields. */
export function workRecordFromRow(row: Record<string, unknown>): CanonicalWorkRecord {
  return {
    work_id: String(row.work_id),
    tenant_id: String(row.tenant_id),
    workspace_id: asText(row.workspace_id),
    work_type: String(row.work_type ?? ""),
    title: String(row.title ?? ""),
    objective: String(row.objective ?? ""),
    status: asText(row.status),
    priority: asText(row.priority),
    owner_id: String(row.owner_id ?? ""),
    initiator: String(row.initiator ?? ""),
    human_participants: asArray(row.human_participants),
    ai_participants: asArray(row.ai_participants),
    assigned_agent_ids: asArray(row.assigned_agent_ids),
    related_entity_ids: asArray(row.related_entity_ids),
    related_kpi_ids: asArray(row.related_kpi_ids),
    context_contract: asObject(row.context_contract),
    authority_context: asText(row.authority_context),
    evidence_refs: asArray(row.evidence_refs),
    decision_refs: asArray(row.decision_refs),
    commitment_refs: asArray(row.commitment_refs),
    dependency_ids: asArray(row.dependency_ids),
    blocker_ids: asArray(row.blocker_ids),
    handoff_state: asText(row.handoff_state),
    current_holder: String(row.current_holder ?? ""),
    previous_holder: asText(row.previous_holder),
    continuity_thread_id: asText(row.continuity_thread_id),
    proposal_refs: asArray(row.proposal_refs),
    execution_plan_refs: asArray(row.execution_plan_refs),
    outcome_refs: asArray(row.outcome_refs),
    verification_state: asText(row.verification_state),
    reconciliation_state: asText(row.reconciliation_state),
    next_action: asText(row.next_action),
    due_at: asTime(row.due_at),
    last_context_at: asTime(row.last_context_at),
    metadata: asObject(row.metadata),
  };
}

export async function completeWorkFromPromotedOutcome(
  neonSql: NeonSqlFunction,
  d1: D1Database | undefined,
  input: WorkCompletionInput
): Promise<WorkCompletionResult> {
  const runs = await neonSql`
    SELECT run_id FROM spine.continuity_runs
    WHERE tenant_id = ${input.tenantId} AND work_id = ${input.workId}
      AND execution_id = ${input.executionId}
      AND execution_route = 'hermes' AND reconciliation_state = 'reconciled'
    ORDER BY updated_at DESC
    LIMIT 1
  `;
  const runId = runs[0]?.run_id;
  if (typeof runId !== "string" || !runId) return { status: "not_promoted" };

  const rows = await neonSql`
    SELECT * FROM spine.work_records
    WHERE tenant_id = ${input.tenantId} AND work_id = ${input.workId}
    LIMIT 1
  `;
  if (!rows[0]) return { status: "not_found" };
  const current = workRecordFromRow(rows[0]);
  const outcomeRefs = [...new Set([...(current.outcome_refs ?? []), ...(input.outcomeRefs ?? [])])];
  if (
    current.status === "completed" &&
    current.verification_state === "verified_in_source_provider" &&
    current.reconciliation_state === "reconciled" &&
    outcomeRefs.length === (current.outcome_refs ?? []).length
  ) {
    return { status: "already_completed", workId: input.workId, runId };
  }

  const result = await new WorkCanonicalWriter(neonSql, d1).write({
    ...current,
    status: "completed",
    verification_state: "verified_in_source_provider",
    reconciliation_state: "reconciled",
    outcome_refs: outcomeRefs,
    metadata: { ...(current.metadata ?? {}), completed_by_run_id: runId, completed_execution_id: input.executionId },
  });
  if (result.success) return { status: "completed", workId: input.workId, runId };
  if (result.superseded) return { status: "superseded" };
  return { status: "failed", error: result.error ?? "work_completion_unconfirmed" };
}
