/**
 * Memory, Continuity & Reconciliation Schema
 *
 * Implements the database contracts from:
 * - 084_spine_memory_continuity_reconciliation.sql
 *
 * Covers the complete lifecycle:
 * - Memory Items, Candidates, and Promotions
 * - Continuity Runs, Checkpoints, and Episodes
 * - Reconciliation Runs and Drift Resolution
 */

// ─── 1. Memory Tier & Scopes ────────────────────────────────────────────────

export type MemoryTier = "L1_WORKING" | "L2_EPISODIC" | "L3_PROCEDURAL" | "L4_SEMANTIC";

export type MemoryVisibilityScope =
  | "INTERNAL_AGENT"
  | "INTERNAL_TEAM"
  | "TENANT_WIDE"
  | "CLIENT_VISIBLE";

export type MemoryPromotionStatus =
  | "PENDING_REVIEW"
  | "AUTO_PROMOTED"
  | "PROMOTED"
  | "REJECTED"
  | "EXPIRED";

export interface SpineMemoryItem {
  memory_id: string;
  tenant_id: string;
  tier: MemoryTier;
  scope: MemoryVisibilityScope;
  account_id?: string;
  topic: string;
  summary: string;
  raw_content?: string;
  embedding_vector?: number[];
  confidence_score: number; // 0.00 to 1.00
  source_event_ids: string[];
  evidence_hashes: string[];
  access_count: number;
  last_accessed_at?: string;
  expires_at?: string;
  created_at: string;
  updated_at: string;
}

export interface SpineMemoryCandidate {
  candidate_id: string;
  tenant_id: string;
  proposed_tier: MemoryTier;
  scope: MemoryVisibilityScope;
  topic: string;
  summary: string;
  reasoning: string;
  source_run_id: string;
  evidence_refs: string[];
  status: MemoryPromotionStatus;
  created_at: string;
}

export interface SpineMemoryPromotion {
  promotion_id: string;
  tenant_id: string;
  candidate_id: string;
  promoted_memory_id?: string;
  from_tier: MemoryTier;
  to_tier: MemoryTier;
  decision: "APPROVED" | "REJECTED" | "SUPERSEDED";
  decided_by: string; // agent_id or user_id
  decision_rationale?: string;
  promoted_at: string;
}

// ─── 2. Continuity Engine ───────────────────────────────────────────────────

export type ContinuityRunStatus =
  | "INITIALIZING"
  | "RUNNING"
  | "PAUSED"
  | "WAITING_HUMAN"
  | "COMPLETED"
  | "FAILED"
  | "RECONCILING";

export interface SpineContinuityRun {
  run_id: string;
  tenant_id: string;
  workbench_id: string;
  agent_id: string;
  goal_summary: string;
  status: ContinuityRunStatus;
  current_step_index: number;
  total_steps_planned: number;
  checkpoint_count: number;
  started_at: string;
  last_resumed_at?: string;
  completed_at?: string;
  metadata?: Record<string, unknown>;
}

export interface SpineContinuityCheckpoint {
  checkpoint_id: string;
  run_id: string;
  step_index: number;
  state_snapshot: Record<string, unknown>;
  state_hash: string; // SHA-256 of canonical state json
  working_memory_ids: string[];
  active_situation_id?: string;
  captured_at: string;
}

export interface SpineContinuityEpisode {
  episode_id: string;
  tenant_id: string;
  run_id: string;
  account_id?: string;
  title: string;
  narrative_summary: string;
  key_decisions: string[];
  unresolved_items: string[];
  started_at: string;
  ended_at: string;
}

// ─── 3. Reconciliation & Reality Alignment ──────────────────────────────────

export type MemoryReconciliationState =
  | "IN_SYNC"
  | "DRIFT_DETECTED"
  | "RECONCILING"
  | "RESOLVED"
  | "ESCALATED";

export type MemoryVerificationState = "UNVERIFIED" | "VERIFIED" | "DISPUTED" | "SUPERSEDED";

export interface SpineReconciliationRecord {
  reconciliation_id: string;
  tenant_id: string;
  entity_type: string; // "deal", "account", "ticket", "task"
  entity_id: string;
  spine_state_snapshot: Record<string, unknown>;
  operational_state_snapshot: Record<string, unknown>;
  discrepancy_fields: string[];
  state: MemoryReconciliationState;
  verification: MemoryVerificationState;
  resolution_strategy?: "SPINE_WINS" | "SOURCE_WINS" | "MERGE" | "HUMAN_ARBITRATION";
  resolved_at?: string;
  resolved_by?: string;
  created_at: string;
}
