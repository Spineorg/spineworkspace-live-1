/**
 * Cognitive Brain Artifacts & Decision Memory Schema
 *
 * Implements the runtime cognitive contracts from:
 * - 003_signal_model.sql
 * - 004_canonical_artifacts.sql
 * - 011_signal_engine_rules.sql
 * - 012_operational_hardening.sql
 * - 017_action_runs.sql
 * - 025_layer2_cognitive_complete.sql
 * - 040_decision_memory.sql (Temporal Truth & Decision Replay)
 * - 041_trust_score_engine.sql (Source Trust Physics)
 * - 043_reality_drift_detection.sql (Model Beliefs & Divergence)
 */

// ─── 1. Ingested Events (Raw Telemetry SSOT) ────────────────────────────────

export interface CanonicalEvent<T = Record<string, unknown>> {
  id: string;
  tenant_id: string;
  event_type: string;
  source_system: string;
  payload: T;
  entity_type: string;
  entity_id: string;
  idempotency_key: string;
  correlation_id: string;
  created_at?: string;
}

// ─── 2. 3-Plane Evidence References ─────────────────────────────────────────

export type EvidencePlane = "structured" | "unstructured" | "chat";
export type EvidenceSourceType = "event" | "document" | "session_memory" | "telemetry" | "metric";

export interface CanonicalEvidenceRef {
  id: string;
  tenant_id: string;
  source_plane: EvidencePlane; // Plane A (structured) / Plane B (unstructured) / Plane C (chat)
  source_type: EvidenceSourceType;
  source_id: string;
  display_label: string;
  trust_level: number; // 0.0 to 1.0 (Source Trust Physics)
  metadata: Record<string, unknown>;
  is_missing_marker: boolean;
  created_at?: string;
}

// ─── 3. Canonical Signals (Synthesized Operational Metrics) ──────────────────

export type SignalBand = "good" | "warning" | "critical";

export interface CanonicalSignal {
  id: string;
  tenant_id: string;
  signal_key: string;
  entity_type: string;
  entity_id: string;
  metric_value: number;
  metric_unit: string;
  band: SignalBand;
  thresholds_used: {
    warning?: number;
    critical?: number;
    target?: number;
    operator?: ">=" | "<=" | ">" | "<" | "==";
  };
  deltas: {
    pct_change_30d?: number;
    pct_change_7d?: number;
    absolute_delta?: number;
  };
  inputs: Record<string, unknown>;
  evidence_ref_ids: string[];
  computed_at: string;
}

// ─── 4. Canonical Situations (Clustered Incidents / Opportunities) ───────────

export type SituationSeverity = "low" | "medium" | "high" | "critical";
export type SituationStatus = "open" | "investigating" | "action_proposed" | "resolved" | "ignored";

export interface CanonicalSituation {
  id: string;
  tenant_id: string;
  situation_key: string;
  signal_ids: string[];
  title: string;
  summary: string;
  severity: SituationSeverity;
  status: SituationStatus;
  why_it_matters: string;
  evidence_ref_ids: string[];
  evidence_summary: string;
  plane_status: {
    plane_a_structured: boolean;
    plane_b_unstructured: boolean;
    plane_c_chat: boolean;
  };
  tags: string[];
  created_at?: string;
  updated_at?: string;
}

// ─── 5. Action Proposals (AI Generated Next Steps) ──────────────────────────

export type AutonomyLevel = "manual" | "semi_auto" | "auto";

export interface CanonicalActionProposal {
  id: string;
  situation_id: string;
  proposal_rank: number;
  action_type: string; // e.g., "send_slack_alert", "trigger_webhook", "update_crm_stage"
  parameters: Record<string, unknown>;
  autonomy_level: AutonomyLevel;
  required_capabilities: string[];
  confidence_score: number; // 0.0 to 1.0
  confidence_reasoning: string;
  expected_outcome: string;
  evidence_ref_ids: string[];
  created_at?: string;
}

// ─── 6. Agent Decisions (Human-in-the-Loop & Governed AI Approvals) ──────────

export type DecisionStatus = "approved" | "rejected" | "modified";
export type DecisionSource = "human" | "agent";
export type ActExecutionStatus = "pending" | "dispatched" | "executed" | "failed";

export interface CanonicalAgentDecision {
  id: string;
  situation_id: string;
  action_proposal_id: string;
  decision_status: DecisionStatus;
  decision_source: DecisionSource;
  decided_by: string; // user_id or agent_id
  decided_at: string;
  reason?: string;
  act_execution_status: ActExecutionStatus;
  act_execution_details?: Record<string, unknown>;
}

// ─── 7. Action Runs (Execution & Telemetry Logging) ─────────────────────────

export type ActionRunStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

export interface CanonicalActionRun {
  action_id: string;
  decision_id: string;
  tenant_id: string;
  status: ActionRunStatus;
  started_at: string;
  completed_at?: string;
  result?: Record<string, unknown>;
  error_details?: string;
  retry_count: number;
  idempotency_key: string;
  correlation_id: string;
}

// ─── 8. Playbooks (Codified Standard Operating Procedures) ───────────────────

export interface CanonicalPlaybook {
  id: string;
  situation_key: string;
  title: string;
  recommended_action_type: string;
  guidance_markdown: string;
  parameters_template: Record<string, unknown>;
  created_at?: string;
}

// ─── 9. Decision Memory (Constitution Clauses 1 & 4) ────────────────────────

export type DecisionType = "strategic" | "operational" | "tactical" | "reactive" | "preventive";

export interface CanonicalDecisionMemory {
  id: string;
  tenant_id: string;
  decision_type: DecisionType;
  decision_domain: string; // e.g., "renewal", "churn", "expansion", "support"
  decision_title: string;
  decision_summary?: string;
  entity_type: string;
  entity_id: string;
  evidence_snapshot: Record<string, unknown>;
  evidence_hash: string; // SHA256 of snapshot for integrity and replay (Clause 4)
  evidence_timestamp: string; // Time index (Clause 1)
  signals_present: string[];
  situations_active: string[];
  total_signal_strength: number; // 0.0 to 1.0
  expected_outcome?: string;
  actual_outcome?: string;
  human_in_loop: boolean;
  approved_by?: string;
  reasoning_chain?: string[];
  feedback_score?: number; // -1 to 1 for calibration
  created_at?: string;
  updated_at?: string;
}

// ─── 10. Model Beliefs & Reality Drift Detection (Clause 1 & 3) ─────────────

export type BelievedType = "point" | "range" | "categorical" | "probability";
export type EvidenceQuality = "strong" | "moderate" | "weak" | "inferred";
export type DriftSeverity = "negligible" | "low" | "medium" | "high" | "critical";

export interface CanonicalModelBelief {
  id: string;
  tenant_id: string;
  entity_type: string;
  entity_id: string;
  attribute_name: string;
  believed_value: unknown;
  believed_type: BelievedType;
  confidence: number; // 0.0 to 1.0
  evidence_quality: EvidenceQuality;
  source_type: string;
  source_id?: string;
  source_reliability: number;
  valid_from: string;
  valid_to?: string;
}

export interface CanonicalRealityDivergenceEvent {
  id: string;
  belief_id: string;
  observed_value: unknown;
  divergence_magnitude: number; // 0.0 to 1.0
  drift_severity: DriftSeverity;
  recalibration_action?: string;
  detected_at: string;
}

// ─── 11. Bridge Fusions (3-Plane Fusion Engine) ─────────────────────────────

export interface CanonicalBridgeFusion {
  id: string;
  tenant_id: string;
  entity_type: string;
  entity_id: string;
  spine_sources: string[]; // Plane A references
  context_sources: string[]; // Plane B references
  knowledge_sources: string[]; // Plane C references
  fused_insight: string;
  confidence_score: number;
  created_at: string;
}
