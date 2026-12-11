/**
 * Work & ContinuityRun Canonical Writer — G-20 Pipeline Integration
 *
 * Writes first-class Work, Decision, Commitment and ContinuityRun records
 * to the canonical Spine tables.
 *
 * Implements Canon 6.1 §8 (Work), §10 (Decision/Commitment), §19 (ContinuityRun).
 */

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CanonicalWorkRecord {
  work_id: string;
  tenant_id: string;
  workspace_id?: string;
  work_type: string;
  title: string;
  objective: string;
  status?: string;
  priority?: string;
  owner_id: string;
  initiator: string;
  human_participants?: string[];
  ai_participants?: string[];
  assigned_agent_ids?: string[];
  related_entity_ids?: string[];
  related_kpi_ids?: string[];
  context_contract?: Record<string, unknown>;
  authority_context?: string;
  evidence_refs?: string[];
  decision_refs?: string[];
  commitment_refs?: string[];
  dependency_ids?: string[];
  blocker_ids?: string[];
  handoff_state?: string;
  current_holder: string;
  previous_holder?: string;
  continuity_thread_id?: string;
  proposal_refs?: string[];
  execution_plan_refs?: string[];
  outcome_refs?: string[];
  verification_state?: string;
  reconciliation_state?: string;
  next_action?: string;
  due_at?: string;
  last_context_at?: string;
  metadata?: Record<string, unknown>;
}

export interface CanonicalDecisionRecord {
  decision_id: string;
  tenant_id: string;
  title: string;
  question: string;
  decision: string;
  rationale: string;
  alternatives?: string[];
  decided_by: string;
  authority_basis?: string;
  decided_at: string;
  effective_at?: string;
  affected_entity_ids?: string[];
  evidence_refs?: string[];
  work_id?: string;
  supersedes_decision_id?: string;
  status?: string;
  metadata?: Record<string, unknown>;
}

export interface CanonicalCommitmentRecord {
  commitment_id: string;
  tenant_id: string;
  statement: string;
  committed_by: string;
  committed_to: string;
  due_at: string;
  status?: string;
  related_entity_ids?: string[];
  source_interaction_id?: string;
  evidence_refs?: string[];
  owner_id: string;
  metadata?: Record<string, unknown>;
}

export interface CanonicalContinuityRun {
  run_id: string;
  tenant_id: string;
  work_id: string;
  current_stage?: string;
  status?: string;
  trace_id: string;
  correlation_id: string;
  causation_id?: string;
  intent_source: string;
  intent_description: string;
  context_snapshot_id?: string;
  context_assembled_at?: string;
  capability_id?: string;
  capability_version?: string;
  approval_id?: string;
  governance_decision?: string;
  governance_decided_at?: string;
  execution_id?: string;
  execution_started_at?: string;
  execution_completed_at?: string;
  execution_route?: string;
  outcome_event_id?: string;
  outcome_observed_at?: string;
  outcome_summary?: string;
  verification_id?: string;
  verification_state?: string;
  verified_at?: string;
  expected_vs_actual?: Record<string, unknown>;
  reconciliation_id?: string;
  reconciliation_state?: string;
  reconciled_at?: string;
  canonical_refresh_at?: string;
  projection_invalidated_at?: string;
  stage_history?: Array<{
    stage: string;
    entered_at: string;
    exited_at?: string;
    actor: string;
    outcome?: string;
    metadata?: Record<string, unknown>;
  }>;
  metadata?: Record<string, unknown>;
}

import {
  assertWorkRetryIntent,
  bumpWorkRetryAttempt,
  markWorkRetrySuperseded,
  type WorkRetryIntent,
  type WorkRetryRecordType,
  markWorkRetrySucceeded,
  persistWorkRetryIntent,
} from "./work-retry-outbox";

export interface WorkWriteResult {
  success: boolean;
  record_type: "work" | "decision" | "commitment" | "continuity_run";
  record_id: string;
  neon_written: boolean;
  /** True when a failed write left a durable retry intent (d1 configured). */
  retry_persisted?: boolean;
  error?: string;
  /** A newer canonical revision won; this payload was not confirmed. */
  superseded?: boolean;
}

type NeonSqlFunction = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => PromiseLike<Record<string, unknown>[]>;

async function resolveIntent(
  d1: D1Database | undefined,
  type: WorkRetryRecordType,
  id: string,
  tenant: string,
  payload: unknown,
  replay?: WorkRetryIntent,
  operation: "write" | "append_stage" = "write"
): Promise<WorkRetryIntent | null> {
  if (replay) {
    assertWorkRetryIntent(replay, type, id, tenant, operation);
    return replay;
  }
  return d1 ? persistWorkRetryIntent(d1, type, id, tenant, payload, operation) : null;
}

async function confirmWrite(
  rows: Record<string, unknown>[],
  intent: WorkRetryIntent | null,
  d1: D1Database | undefined,
  type: WorkRetryRecordType,
  id: string
): Promise<WorkWriteResult> {
  const row = rows[0];
  if (!row) throw new Error(`canonical readback failed: ${type} ${id} absent after write`);
  const revision = Number(row.write_revision);
  const expected = intent?.revision ?? 0;
  if (Number.isSafeInteger(revision) && revision > expected) {
    if (d1 && intent) await markWorkRetrySuperseded(d1, intent.id);
    return {
      success: false,
      record_type: type,
      record_id: id,
      neon_written: false,
      superseded: true,
      error: "canonical_write_superseded",
    };
  }
  if (revision !== expected || (row.write_intent_id ?? null) !== (intent?.id ?? null)) {
    throw new Error(`canonical readback failed: ${type} ${id} revision not confirmed`);
  }
  if (d1 && intent) await markWorkRetrySucceeded(d1, intent.id);
  return { success: true, record_type: type, record_id: id, neon_written: true };
}

// ─── Work Canonical Writer ──────────────────────────────────────────────────

export class WorkCanonicalWriter {
  constructor(
    private readonly neonSql: NeonSqlFunction,
    private readonly d1?: D1Database
  ) {}

  async write(work: CanonicalWorkRecord, replay?: WorkRetryIntent): Promise<WorkWriteResult> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    // Durable retry intent — persisted BEFORE the Neon attempt so a crash
    // mid-write still leaves the record recoverable (see work-retry-outbox).
    const intent = await resolveIntent(this.d1, "work", work.work_id, work.tenant_id, work, replay);

    try {
      await this.neonSql`
        INSERT INTO spine.work_records (
          id, work_id, tenant_id, workspace_id,
          work_type, title, objective,
          status, priority,
          owner_id, initiator,
          human_participants, ai_participants, assigned_agent_ids,
          related_entity_ids, related_kpi_ids,
          context_contract, authority_context,
          evidence_refs, decision_refs, commitment_refs,
          dependency_ids, blocker_ids,
          handoff_state, current_holder, previous_holder, continuity_thread_id,
          proposal_refs, execution_plan_refs, outcome_refs,
          verification_state, reconciliation_state,
          next_action, due_at, last_context_at,
          created_at, updated_at, metadata, write_revision, write_intent_id
        ) VALUES (
          ${id}, ${work.work_id}, ${work.tenant_id}, ${work.workspace_id ?? null},
          ${work.work_type}, ${work.title}, ${work.objective},
          ${work.status ?? "draft"}, ${work.priority ?? "medium"},
          ${work.owner_id}, ${work.initiator},
          ${JSON.stringify(work.human_participants ?? [])},
          ${JSON.stringify(work.ai_participants ?? [])},
          ${JSON.stringify(work.assigned_agent_ids ?? [])},
          ${JSON.stringify(work.related_entity_ids ?? [])},
          ${JSON.stringify(work.related_kpi_ids ?? [])},
          ${work.context_contract ? JSON.stringify(work.context_contract) : null},
          ${work.authority_context ?? null},
          ${JSON.stringify(work.evidence_refs ?? [])},
          ${JSON.stringify(work.decision_refs ?? [])},
          ${JSON.stringify(work.commitment_refs ?? [])},
          ${JSON.stringify(work.dependency_ids ?? [])},
          ${JSON.stringify(work.blocker_ids ?? [])},
          ${work.handoff_state ?? "human_holding"}, ${work.current_holder},
          ${work.previous_holder ?? null}, ${work.continuity_thread_id ?? null},
          ${JSON.stringify(work.proposal_refs ?? [])},
          ${JSON.stringify(work.execution_plan_refs ?? [])},
          ${JSON.stringify(work.outcome_refs ?? [])},
          ${work.verification_state ?? "unverified"},
          ${work.reconciliation_state ?? "not_required"},
          ${work.next_action ?? null}, ${work.due_at ?? null}, ${work.last_context_at ?? null},
          ${now}, ${now}, ${JSON.stringify(work.metadata ?? {})}, ${intent?.revision ?? 0}, ${intent?.id ?? null}
        )
        ON CONFLICT (work_id) DO UPDATE SET
          workspace_id = EXCLUDED.workspace_id,
          title = EXCLUDED.title,
          objective = EXCLUDED.objective,
          status = EXCLUDED.status,
          priority = EXCLUDED.priority,
          owner_id = EXCLUDED.owner_id,
          current_holder = EXCLUDED.current_holder,
          previous_holder = EXCLUDED.previous_holder,
          handoff_state = EXCLUDED.handoff_state,
          related_kpi_ids = EXCLUDED.related_kpi_ids,
          context_contract = EXCLUDED.context_contract,
          continuity_thread_id = EXCLUDED.continuity_thread_id,
          last_context_at = EXCLUDED.last_context_at,
          verification_state = EXCLUDED.verification_state,
          reconciliation_state = EXCLUDED.reconciliation_state,
          outcome_refs = EXCLUDED.outcome_refs,
          next_action = EXCLUDED.next_action,
          evidence_refs = EXCLUDED.evidence_refs,
          metadata = EXCLUDED.metadata,
          updated_at = EXCLUDED.updated_at,
          write_revision = EXCLUDED.write_revision,
          write_intent_id = EXCLUDED.write_intent_id
        WHERE spine.work_records.tenant_id = EXCLUDED.tenant_id
          AND (spine.work_records.write_revision < EXCLUDED.write_revision
            OR (spine.work_records.write_revision = 0 AND EXCLUDED.write_revision = 0))
      `;

      const readback = await this.neonSql`
        SELECT work_id, write_revision, write_intent_id FROM spine.work_records
        WHERE work_id = ${work.work_id} AND tenant_id = ${work.tenant_id} LIMIT 1
      `;
      return await confirmWrite(readback, intent, this.d1, "work", work.work_id);
    } catch (err: any) {
      if (this.d1 && intent) await bumpWorkRetryAttempt(this.d1, intent.id, err.message);
      return {
        success: false,
        record_type: "work",
        record_id: work.work_id,
        neon_written: false,
        retry_persisted: Boolean(this.d1 && intent),
        error: err.message,
      };
    }
  }
}

// ─── Decision Canonical Writer ──────────────────────────────────────────────

export class DecisionCanonicalWriter {
  constructor(
    private readonly neonSql: NeonSqlFunction,
    private readonly d1?: D1Database
  ) {}

  async write(
    decision: CanonicalDecisionRecord,
    replay?: WorkRetryIntent
  ): Promise<WorkWriteResult> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const intent = await resolveIntent(
      this.d1,
      "decision",
      decision.decision_id,
      decision.tenant_id,
      decision,
      replay
    );

    try {
      await this.neonSql`
        INSERT INTO spine.decision_records (
          id, decision_id, tenant_id,
          title, question, decision, rationale, alternatives,
          decided_by, authority_basis, decided_at, effective_at,
          affected_entity_ids, evidence_refs, work_id,
          supersedes_decision_id, status,
          created_at, updated_at, metadata, write_revision, write_intent_id
        ) VALUES (
          ${id}, ${decision.decision_id}, ${decision.tenant_id},
          ${decision.title}, ${decision.question}, ${decision.decision}, ${decision.rationale},
          ${JSON.stringify(decision.alternatives ?? [])},
          ${decision.decided_by}, ${decision.authority_basis ?? null},
          ${decision.decided_at}, ${decision.effective_at ?? null},
          ${JSON.stringify(decision.affected_entity_ids ?? [])},
          ${JSON.stringify(decision.evidence_refs ?? [])},
          ${decision.work_id ?? null},
          ${decision.supersedes_decision_id ?? null},
          ${decision.status ?? "active"},
          ${now}, ${now}, ${JSON.stringify(decision.metadata ?? {})}, ${intent?.revision ?? 0}, ${intent?.id ?? null}
        )
        ON CONFLICT (decision_id) DO UPDATE SET
          title = EXCLUDED.title,
          question = EXCLUDED.question,
          decision = EXCLUDED.decision,
          rationale = EXCLUDED.rationale,
          decided_by = EXCLUDED.decided_by,
          authority_basis = EXCLUDED.authority_basis,
          decided_at = EXCLUDED.decided_at,
          work_id = COALESCE(EXCLUDED.work_id, spine.decision_records.work_id),
          status = EXCLUDED.status,
          metadata = EXCLUDED.metadata,
          updated_at = EXCLUDED.updated_at,
          write_revision = EXCLUDED.write_revision,
          write_intent_id = EXCLUDED.write_intent_id
        WHERE spine.decision_records.tenant_id = EXCLUDED.tenant_id
          AND (spine.decision_records.write_revision < EXCLUDED.write_revision
            OR (spine.decision_records.write_revision = 0 AND EXCLUDED.write_revision = 0))
      `;

      const readback = await this.neonSql`
        SELECT decision_id, write_revision, write_intent_id FROM spine.decision_records
        WHERE decision_id = ${decision.decision_id} AND tenant_id = ${decision.tenant_id} LIMIT 1
      `;
      return await confirmWrite(readback, intent, this.d1, "decision", decision.decision_id);
    } catch (err: any) {
      if (this.d1 && intent) await bumpWorkRetryAttempt(this.d1, intent.id, err.message);
      return {
        success: false,
        record_type: "decision",
        record_id: decision.decision_id,
        neon_written: false,
        retry_persisted: Boolean(this.d1 && intent),
        error: err.message,
      };
    }
  }
}

// ─── Commitment Canonical Writer ────────────────────────────────────────────

export class CommitmentCanonicalWriter {
  constructor(
    private readonly neonSql: NeonSqlFunction,
    private readonly d1?: D1Database
  ) {}

  async write(
    commitment: CanonicalCommitmentRecord,
    replay?: WorkRetryIntent
  ): Promise<WorkWriteResult> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const intent = await resolveIntent(
      this.d1,
      "commitment",
      commitment.commitment_id,
      commitment.tenant_id,
      commitment,
      replay
    );

    try {
      await this.neonSql`
        INSERT INTO spine.commitment_records (
          id, commitment_id, tenant_id,
          statement, committed_by, committed_to, due_at, status,
          related_entity_ids, source_interaction_id, evidence_refs, owner_id,
          verification_state,
          created_at, updated_at, metadata, write_revision, write_intent_id
        ) VALUES (
          ${id}, ${commitment.commitment_id}, ${commitment.tenant_id},
          ${commitment.statement}, ${commitment.committed_by}, ${commitment.committed_to},
          ${commitment.due_at}, ${commitment.status ?? "pending"},
          ${JSON.stringify(commitment.related_entity_ids ?? [])},
          ${commitment.source_interaction_id ?? null},
          ${JSON.stringify(commitment.evidence_refs ?? [])},
          ${commitment.owner_id}, ${"unverified"},
          ${now}, ${now}, ${JSON.stringify(commitment.metadata ?? {})}, ${intent?.revision ?? 0}, ${intent?.id ?? null}
        )
        ON CONFLICT (commitment_id) DO UPDATE SET
          status = EXCLUDED.status,
          fulfillment_at = CASE WHEN EXCLUDED.status = 'fulfilled' THEN now() ELSE NULL END,
          updated_at = EXCLUDED.updated_at,
          write_revision = EXCLUDED.write_revision,
          write_intent_id = EXCLUDED.write_intent_id
        WHERE spine.commitment_records.tenant_id = EXCLUDED.tenant_id
          AND (spine.commitment_records.write_revision < EXCLUDED.write_revision
            OR (spine.commitment_records.write_revision = 0 AND EXCLUDED.write_revision = 0))
      `;

      const readback = await this.neonSql`
        SELECT commitment_id, write_revision, write_intent_id FROM spine.commitment_records
        WHERE commitment_id = ${commitment.commitment_id} AND tenant_id = ${commitment.tenant_id} LIMIT 1
      `;
      return await confirmWrite(readback, intent, this.d1, "commitment", commitment.commitment_id);
    } catch (err: any) {
      if (this.d1 && intent) await bumpWorkRetryAttempt(this.d1, intent.id, err.message);
      return {
        success: false,
        record_type: "commitment",
        record_id: commitment.commitment_id,
        neon_written: false,
        retry_persisted: Boolean(this.d1 && intent),
        error: err.message,
      };
    }
  }
}

// ─── ContinuityRun Canonical Writer ─────────────────────────────────────────

export class ContinuityRunCanonicalWriter {
  constructor(
    private readonly neonSql: NeonSqlFunction,
    private readonly d1?: D1Database
  ) {}

  async write(run: CanonicalContinuityRun, replay?: WorkRetryIntent): Promise<WorkWriteResult> {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const intent = await resolveIntent(
      this.d1,
      "continuity_run",
      run.run_id,
      run.tenant_id,
      run,
      replay
    );

    try {
      await this.neonSql`
        INSERT INTO spine.continuity_runs (
          id, run_id, tenant_id, work_id,
          current_stage, status,
          trace_id, correlation_id, causation_id,
          intent_source, intent_description,
          context_snapshot_id, context_assembled_at,
          capability_id, capability_version,
          approval_id, governance_decision, governance_decided_at,
          execution_id, execution_started_at, execution_completed_at, execution_route,
          outcome_event_id, outcome_observed_at, outcome_summary,
          verification_id, verification_state, verified_at, expected_vs_actual,
          reconciliation_id, reconciliation_state, reconciled_at,
          canonical_refresh_at, projection_invalidated_at,
          stage_history,
          started_at, created_at, updated_at, metadata, write_revision, write_intent_id
        ) VALUES (
          ${id}, ${run.run_id}, ${run.tenant_id}, ${run.work_id},
          ${run.current_stage ?? "intent"}, ${run.status ?? "in_progress"},
          ${run.trace_id}, ${run.correlation_id}, ${run.causation_id ?? null},
          ${run.intent_source}, ${run.intent_description},
          ${run.context_snapshot_id ?? null}, ${run.context_assembled_at ?? null},
          ${run.capability_id ?? null}, ${run.capability_version ?? null},
          ${run.approval_id ?? null}, ${run.governance_decision ?? null}, ${run.governance_decided_at ?? null},
          ${run.execution_id ?? null}, ${run.execution_started_at ?? null}, ${run.execution_completed_at ?? null},
          ${run.execution_route ?? null},
          ${run.outcome_event_id ?? null}, ${run.outcome_observed_at ?? null}, ${run.outcome_summary ?? null},
          ${run.verification_id ?? null}, ${run.verification_state ?? "unverified"}, ${run.verified_at ?? null},
          ${run.expected_vs_actual ? JSON.stringify(run.expected_vs_actual) : null},
          ${run.reconciliation_id ?? null}, ${run.reconciliation_state ?? "not_required"}, ${run.reconciled_at ?? null},
          ${run.canonical_refresh_at ?? null}, ${run.projection_invalidated_at ?? null},
          ${JSON.stringify(run.stage_history ?? [])},
          ${now}, ${now}, ${now}, ${JSON.stringify(run.metadata ?? {})}, ${intent?.revision ?? 0}, ${intent?.id ?? null}
        )
        ON CONFLICT (run_id) DO UPDATE SET
          current_stage = EXCLUDED.current_stage,
          status = EXCLUDED.status,
          execution_id = EXCLUDED.execution_id,
          execution_started_at = EXCLUDED.execution_started_at,
          execution_completed_at = EXCLUDED.execution_completed_at,
          outcome_event_id = EXCLUDED.outcome_event_id,
          outcome_observed_at = EXCLUDED.outcome_observed_at,
          verification_state = EXCLUDED.verification_state,
          reconciliation_state = EXCLUDED.reconciliation_state,
          canonical_refresh_at = EXCLUDED.canonical_refresh_at,
          stage_history = EXCLUDED.stage_history,
          updated_at = EXCLUDED.updated_at,
          write_revision = EXCLUDED.write_revision,
          write_intent_id = EXCLUDED.write_intent_id
        WHERE spine.continuity_runs.tenant_id = EXCLUDED.tenant_id
          AND (spine.continuity_runs.write_revision < EXCLUDED.write_revision
            OR (spine.continuity_runs.write_revision = 0 AND EXCLUDED.write_revision = 0))
      `;

      const readback = await this.neonSql`
        SELECT run_id, write_revision, write_intent_id FROM spine.continuity_runs
        WHERE run_id = ${run.run_id} AND tenant_id = ${run.tenant_id} LIMIT 1
      `;
      return await confirmWrite(readback, intent, this.d1, "continuity_run", run.run_id);
    } catch (err: any) {
      if (this.d1 && intent) await bumpWorkRetryAttempt(this.d1, intent.id, err.message);
      return {
        success: false,
        record_type: "continuity_run",
        record_id: run.run_id,
        neon_written: false,
        retry_persisted: Boolean(this.d1 && intent),
        error: err.message,
      };
    }
  }

  /** Append a transition once, sharing the same fence as full run snapshots. */
  async appendStage(
    tenantId: string,
    runId: string,
    stage: string,
    actor: string,
    outcome?: string,
    metadata?: Record<string, unknown>,
    scope?: { workId?: string }
  ): Promise<boolean> {
    if (!tenantId) return false;
    const result = await this.writeStage({
      tenant_id: tenantId,
      run_id: runId,
      stage,
      actor,
      outcome,
      metadata,
      work_id: scope?.workId,
      entered_at: new Date().toISOString(),
    });
    return result.success;
  }

  /** Internal retry seam: replay carries the original immutable timestamp/revision. */
  async writeStage(
    transition: CanonicalStageTransition,
    replay?: WorkRetryIntent
  ): Promise<WorkWriteResult> {
    const intent = await resolveIntent(
      this.d1,
      "continuity_run",
      transition.run_id,
      transition.tenant_id,
      transition,
      replay,
      "append_stage"
    );
    const revision = intent?.revision ?? 0;
    const entry = JSON.stringify([
      {
        stage: transition.stage,
        entered_at: transition.entered_at,
        actor: transition.actor,
        outcome: transition.outcome,
        metadata: transition.metadata,
      },
    ]);
    try {
      await this.neonSql`
        UPDATE spine.continuity_runs
        SET current_stage = ${transition.stage},
            stage_history = COALESCE(stage_history, '[]'::jsonb) || ${entry}::jsonb,
            updated_at = ${transition.entered_at},
            write_revision = ${revision}, write_intent_id = ${intent?.id ?? null}
        WHERE run_id = ${transition.run_id} AND tenant_id = ${transition.tenant_id}
          AND (${transition.work_id ?? null}::text IS NULL OR work_id = ${transition.work_id ?? null})
          AND (write_revision < ${revision} OR (write_revision = 0 AND ${revision} = 0))
      `;
      const readback = await this.neonSql`
        SELECT run_id, write_revision, write_intent_id FROM spine.continuity_runs
        WHERE run_id = ${transition.run_id} AND tenant_id = ${transition.tenant_id}
          AND (${transition.work_id ?? null}::text IS NULL OR work_id = ${transition.work_id ?? null})
        LIMIT 1
      `;
      return await confirmWrite(readback, intent, this.d1, "continuity_run", transition.run_id);
    } catch (err: any) {
      if (this.d1 && intent) await bumpWorkRetryAttempt(this.d1, intent.id, err.message);
      return {
        success: false,
        record_type: "continuity_run",
        record_id: transition.run_id,
        neon_written: false,
        retry_persisted: Boolean(this.d1 && intent),
        error: err.message,
      };
    }
  }
}

export interface CanonicalStageTransition {
  tenant_id: string;
  run_id: string;
  work_id?: string;
  stage: string;
  actor: string;
  entered_at: string;
  outcome?: string;
  metadata?: Record<string, unknown>;
}
