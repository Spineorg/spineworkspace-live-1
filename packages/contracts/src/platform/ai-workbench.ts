/**
 * AI Workbench Contract — First-Class AI Operating Surface (L3)
 *
 * File renamed from twin-workbench.ts on 2026-11-03 (ADR-2026-08-31-01: AI Workbench
 * supersedes the earlier name). Exported identifiers are unchanged.
 *
 * Defines the operational workspace where Spine Twin operates as an active AI counterpart
 * and primary orchestrator rather than a chat sidebar.
 * Coordinates specialized agents (Spine Schema Agent, Adaptive Autotuner, Domain Specialist,
 * Triage Bot, Context Assembly & Discovery Agent, Hermes Runtime) under governed business context.
 */

export type TwinAgentRole =
  | "spine_twin" // The primary AI counterpart & orchestrator (single point of human interaction)
  | "spine_schema_agent" // Field mappings, bridge keys, schema validation
  | "adaptive_autotuner" // Execution path routing, latency & policy optimization
  | "domain_specialist_agent" // Domain-specific analysis, drafting, synthesis
  | "triage_bot" // Signal priority ranking, alert triage
  | "context_assembly_agent" // ActiveContextBundle assembly, RAG embeddings
  | "discovery_agent" // Permitted source discovery across host estate
  | "hermes_runtime"; // Governed execution & cryptographic receipts

export interface TwinSpecializedAgent {
  id: string;
  name: string;
  role: TwinAgentRole;
  status: "idle" | "running" | "waiting_approval" | "completed" | "error";
  currentTask?: string;
  governanceBoundary: string;
  lastActive: string;
}

export interface TwinGoal {
  id: string;
  title: string;
  description: string;
  owner: string; // e.g. "Human Authority (Delegated to Twin)"
  targetEntityRef?: string; // e.g. "account:acme_corp"
  status: "active" | "in_progress" | "blocked" | "achieved";
  priority: "p0" | "p1" | "p2";
  startedAt: string;
}

export type TwinPlanStepStatus =
  | "pending"
  | "running"
  | "awaiting_approval"
  | "approved"
  | "rejected"
  | "blocked"
  | "completed"
  | "failed"
  | "retryable_failure"
  | "terminal_failure"
  | "cancelled";

export interface TwinPlanStep {
  stepNumber: number;
  id: string;
  title: string;
  assignedAgent: TwinAgentRole;
  status: TwinPlanStepStatus;
  actionRef?: string;
  policyRef?: string;
  receiptId?: string;
  denialEvidenceId?: string;
  executionStatus?: "pending" | "submitted" | "running" | "provider_acknowledged" | "executed" | "failed" | "timed_out";
  reconciliationStatus?: "pending" | "observing" | "reconciled" | "reconciliation_failed" | "drift_detected";
  outputSummary?: string;
}

export interface TwinExecutionPlan {
  planId: string;
  goalId: string;
  steps: TwinPlanStep[];
  currentStepIndex: number;
  requiresHumanApproval: boolean;
  approvalPolicyRef?: string;
}

export interface TwinBusinessContextItem {
  id: string;
  category: "account" | "risk" | "document" | "signal" | "kpi";
  title: string;
  detail: string;
  source: string;
  authorityRef: string;
}

export interface TwinBusinessContextBundle {
  focalEntity: string;
  tenantId: string;
  items: TwinBusinessContextItem[];
  assembledAt: string;
}

export type WorkbenchSurface = "workbench" | "canvas" | "twin" | "library";

/**
 * @deprecated Use WorkbenchSurface instead.
 */
export type WorkbenchPresentationMode = WorkbenchSurface | "graph";

export interface AuthorizedWorkbenchContext {
  principalId: string;
  tenantId: string;
  workspaceId: string;
  primaryDomainId: string;
  domainAccessMode: "single_domain" | "all_domains";
  allowedDomainIds: string[];
  allowedCapabilities: string[];
  permissionsRef: string;
}

export type TwinWorkPanelTab = "plan" | "context" | "agents" | "memory";

export interface TwinWorkbenchState {
  tenantId: string;
  userId: string;
  activeGoal: TwinGoal;
  contextBundle: TwinBusinessContextBundle;
  executionPlan: TwinExecutionPlan;
  activeAgents: TwinSpecializedAgent[];
  activeSessionId: string;
  status: "idle" | "reasoning" | "coordinating" | "awaiting_human_approval" | "executing";
  activeWorkId?: string;
  surface?: WorkbenchSurface;
  mode?: WorkbenchPresentationMode;
}
