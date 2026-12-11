/**
 * First-Class Work & Human-AI Coordination Contract
 *
 * Implements Canon 6.1 §8 (Work as the Human-AI Coordination Object),
 * Canon 6.1 §10 (Decision and Commitment Continuity), and resolves Gap G-20:
 * "Formal Work identity and ContinuityRun execution chain are missing".
 *
 * Governing rule:
 * "No participating worker begins meaningful work without a Spine-derived
 * authorized context and Work identity."
 */

export type WorkStatus =
  | "draft"
  | "ready"
  | "in_progress"
  | "waiting_approval"
  | "waiting_input"
  | "blocked"
  | "completed"
  | "verified"
  | "cancelled";

export type WorkPriority = "urgent" | "high" | "medium" | "low";

export type HandoffState =
  | "human_holding"
  | "delegated_to_twin"
  | "delegated_to_agent"
  | "agent_proposing"
  | "human_reviewing"
  | "reconciled"
  | "completed";

export type VerificationState =
  | "unverified"
  | "pending_verification"
  | "verified_passed"
  | "verified_failed";

export type ReconciliationState = "not_required" | "pending" | "reconciled" | "exception";

/**
 * Authority tier of a Work record: proposals stay context until governed,
 * executed, verified, and reconciled.
 */
export type WorkAuthorityLevel =
  | "proposal"
  | "governed"
  | "executed"
  | "verified"
  | "reconciled";

/**
 * Context Contract boundary attached to Work (Canon 6.1 §8)
 */
export interface WorkContextContract {
  tenant_id: string;
  workspace_id: string;
  work_id: string;
  role: string;
  department: string;
  entities_in_scope: Array<{ entity_type: string; entity_id: string }>;
  kpis_in_scope: string[];
  signals_in_scope: string[];
  allowed_capabilities: string[];
  authority_boundary: string;
  sensitivity_level: "public" | "internal" | "confidential" | "restricted";
  freshness_requirement_seconds?: number;
  snapshot_timestamp: string;
}

/**
 * Canon 6.1 §8 First-Class Work Contract (32 canonical fields)
 */
export interface Work {
  /** Durable Work identity (UUID) */
  work_id: string;
  /** Tenant boundary */
  tenant_id: string;
  /** Work categorization (e.g. "renewal_intervention", "deal_review", "incident_remediation") */
  work_type: string;
  /** Title of the coordination unit */
  title: string;
  /** Concrete business objective */
  objective: string;
  /** Current execution status */
  status: WorkStatus;
  /** Operational priority */
  priority: WorkPriority;
  /** Accountable human owner ID */
  owner_id: string;
  /** Initiator principal ID (human or system) */
  initiator: string;
  /** Human participants in this work */
  human_participants: string[];
  /** AI participants (e.g. "Twin", "CS_Specialist_Agent") */
  ai_participants: string[];
  /** Dedicated agent instance IDs assigned */
  assigned_agent_ids: string[];
  /** Related canonical entity references (e.g. ["Account:acc_123", "Opportunity:opp_456"]) */
  related_entity_ids: string[];
  /** Related KPI IDs driving this work */
  related_kpi_ids: string[];
  /** Authorized Spine context contract */
  context_contract: WorkContextContract;
  /** Authority scope describing permitted capability execution bounds */
  authority_context: string;
  /** Structured authority tier; the free-text boundary above stays for detail. */
  authority_level?: WorkAuthorityLevel;
  /** Evidentiary records attached to this work */
  evidence_refs: string[];
  /** Governed decisions recorded during execution */
  decision_refs: string[];
  /** Commitments made or tracked within this work */
  commitment_refs: string[];
  /** Prerequisite work IDs */
  dependency_ids: string[];
  /** Active blocker work or signal IDs */
  blocker_ids: string[];
  /** Recommended next concrete action */
  next_action?: string;
  /** Work completion due timestamp (ISO-8601) */
  due_at?: string;
  /** Human-AI handoff state machine position */
  handoff_state: HandoffState;
  /** Current holder of execution responsibility */
  current_holder: string;
  /** Previous holder prior to last handoff */
  previous_holder?: string;
  /** Continuity session thread ID */
  continuity_thread_id?: string;
  /** Governed proposals produced */
  proposal_refs: string[];
  /** Hermes execution plan references */
  execution_plan_refs: string[];
  /** Re-ingested outcome event references */
  outcome_refs: string[];
  /** Post-execution verification state */
  verification_state: VerificationState;
  /** Canonical state reconciliation state */
  reconciliation_state: ReconciliationState;
  /** Timestamp when context snapshot was last refreshed (ISO-8601) */
  last_context_at: string;
  /** Timestamp of last update (ISO-8601) */
  updated_at: string;
}

/**
 * Canon 6.1 §10 Decision Contract
 */
export interface Decision {
  decision_id: string;
  title: string;
  question: string;
  decision: string;
  rationale: string;
  alternatives: string[];
  decided_by: string;
  authority_basis: string;
  decided_at: string;
  effective_at: string;
  affected_entity_ids: string[];
  evidence_refs: string[];
  work_id: string;
  supersedes_decision_id?: string;
  status: "active" | "superseded" | "revoked";
}

/**
 * Canon 6.1 §10 Commitment Contract
 */
export type ContinuityRunStage =
  | "intent"
  | "context_assembly"
  | "capability_selection"
  | "governance"
  | "execution"
  | "outcome"
  | "verification"
  | "reconciliation"
  | "canonical_refresh";

export type ContinuityRunStatus = "in_progress" | "completed" | "failed" | "cancelled";

/**
 * Canon 6.1 §19 ContinuityRun — end-to-end execution trace.
 *
 * Joins intent → context → capability selection → governance → execution
 * → outcome → verification → reconciliation → canonical-state refresh.
 * Every stage appends a timestamped entry so the full chain is observable.
 */
export interface ContinuityRun {
  /** Unique run ID */
  run_id: string;
  /** Tenant boundary */
  tenant_id: string;
  /** The Work this run belongs to */
  work_id: string;
  /** Current stage in the chain */
  current_stage: ContinuityRunStage;
  /** Overall run status */
  status: ContinuityRunStatus;
  /** Trace ID for distributed tracing */
  trace_id: string;
  /** Correlation ID linking related events */
  correlation_id: string;
  /** Causation ID for event chaining */
  causation_id?: string;

  /** Intent that started this run */
  intent_source: string;
  intent_description: string;

  /** Context snapshot used */
  context_snapshot_id?: string;
  context_assembled_at?: string;

  /** Capability selected for execution */
  capability_id?: string;
  capability_version?: string;

  /** Governance decision */
  approval_id?: string;
  governance_decision?: "allow" | "deny" | "require_approval" | "delegate_bounded";
  governance_decided_at?: string;

  /** Execution */
  execution_id?: string;
  execution_started_at?: string;
  execution_completed_at?: string;
  execution_route?: string; // e.g. "hermes", "direct", "agent"

  /** Outcome */
  outcome_event_id?: string;
  outcome_observed_at?: string;
  outcome_summary?: string;

  /** Verification */
  verification_id?: string;
  verification_state?: VerificationState;
  verified_at?: string;
  expected_vs_actual?: Record<string, unknown>;

  /** Reconciliation */
  reconciliation_id?: string;
  reconciliation_state?: ReconciliationState;
  reconciled_at?: string;

  /** Canonical state refresh */
  canonical_refresh_at?: string;
  projection_invalidated_at?: string;

  /** Timeline of stage transitions */
  stage_history: Array<{
    stage: ContinuityRunStage;
    entered_at: string;
    exited_at?: string;
    actor: string;
    outcome?: string;
    metadata?: Record<string, unknown>;
  }>;

  /** Temporal */
  started_at: string;
  completed_at?: string;
  created_at: string;
  updated_at: string;
}

export interface Commitment {
  commitment_id: string;
  statement: string;
  committed_by: string;
  committed_to: string;
  due_at: string;
  status: "pending" | "fulfilled" | "breached" | "waived";
  related_entity_ids: string[];
  source_interaction_id?: string;
  evidence_refs: string[];
  owner_id: string;
  fulfillment_at?: string;
  verification_state: VerificationState;
}
