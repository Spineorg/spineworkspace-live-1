/**
 * Agent Work Contract — Shared Governed Work Runtime
 *
 * Defines the structured work contract (SpineAgentWork) coordinating
 * Spine Twin and specialized background agents (Spine Schema Agent,
 * Adaptive Autotuner, Domain Specialist Agent, Triage Bot,
 * Context Assembly & Discovery Agent, Evaluation Agent, Hermes Runtime).
 *
 * Agents collaborate via structured work contracts and versioned artifacts,
 * not free-form chat. Spine Twin is the sole user-facing counterpart.
 */

export type AgentWorkInitiatorType = "human" | "agent" | "system";

export type AgentWorkStatus =
  | "pending"
  | "running"
  | "awaiting_approval"
  | "blocked"
  | "completed"
  | "failed"
  | "cancelled";

export type AgentTaskStatus =
  | "pending"
  | "running"
  | "awaiting_approval"
  | "approved"
  | "rejected"
  | "blocked"
  | "completed"
  | "retryable_failure"
  | "terminal_failure"
  | "cancelled";

export type HermesExecutionStatus =
  | "pending"
  | "submitted"
  | "running"
  | "provider_acknowledged"
  | "executed"
  | "failed"
  | "timed_out";

export type HermesReconciliationStatus =
  | "pending"
  | "observing"
  | "reconciled"
  | "reconciliation_failed"
  | "drift_detected";

export interface AgentTask {
  taskId: string;
  assignedAgentRole: string;
  objective: string;
  requiredCapabilities: string[];
  status: AgentTaskStatus;
  inputContextRefs: string[];
  outputArtifactRefs?: string[];
  receiptId?: string;
  error?: string;
  retryCount?: number;
  maxRetries?: number;
  startedAt?: string;
  completedAt?: string;
}

export type ArtifactProposalType =
  | "schema_proposal"
  | "mapping_proposal"
  | "document_revision"
  | "intervention_plan"
  | "risk_assessment"
  | "receipt_record";

export interface AgentArtifactProposal {
  artifactId: string;
  workId: string;
  producerAgentRole: string;
  artifactType: ArtifactProposalType;
  title: string;
  version: number;
  contentSummary: string;
  validationStatus: "unvalidated" | "validated_by_evaluator" | "rejected";
  promotionStatus: "staged" | "policy_approved" | "promoted" | "rejected";
  promotionPolicyRef?: string;
  promotionAuthorizedBy?: string;
  promotedToRegistry: boolean;
  createdAt: string;
}

export interface AgentExecutionReceiptReference {
  receiptId: string;
  actionRef: string;
  policyRef: string;
  workId: string;
  taskId: string;
  executedBy: "hermes_runtime";
  signingIdentity: string;
  payloadDigest: string;
  cryptographicSignature: string;
  previousReceiptId?: string;
  executionStatus: HermesExecutionStatus;
  reconciliationStatus: HermesReconciliationStatus;
  timestamp: string;
}

export interface AgentExecutionDenialEvidence {
  denialId: string;
  actionRef: string;
  policyRef: string;
  workId: string;
  taskId: string;
  rejectedBy: string;
  reason: string;
  timestamp: string;
}

export interface SpineAgentWork {
  workId: string;
  tenantId: string;
  workspaceId: string;
  workbenchId: string;
  initiatedBy: {
    type: AgentWorkInitiatorType;
    principalId: string;
  };
  coordinatorAgentId: string; // "spine_twin"
  goal: string;
  contextSnapshotRef: string;
  tasks: AgentTask[];
  artifacts: string[];
  evidenceRefs: string[];
  requiredCapabilities: string[];
  policyRef: string;
  status: AgentWorkStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}
