/**
 * Governance Engine - Type Definitions
 * Defines approval chains, RBAC, audit, and compliance structures
 */

// ============================================================================
// ROLE DEFINITIONS
// ============================================================================

export type Role =
  | "admin" // Full access, can set policies
  | "exec" // Executive, can approve high-value actions
  | "manager" // Team manager, can approve team actions
  | "specialist" // Deep expertise, can execute in domain
  | "contributor" // Can propose, limited execution
  | "viewer"; // Read-only access

export type Department =
  | "sales"
  | "csm"
  | "finance"
  | "operations"
  | "engineering"
  | "marketing"
  | "hr"
  | "executive";

// ============================================================================
// APPROVAL CHAIN DEFINITIONS
// ============================================================================

export interface ApprovalPolicy {
  id: string;
  name: string;
  description: string;

  // What triggers this policy
  triggerCapability?: string; // Specific capability (e.g., "salesforce.deal_update")
  triggerDepartment?: Department; // Department (e.g., "sales")
  triggerThreshold?: {
    amount?: number; // Monetary threshold in cents
    impact?: "low" | "medium" | "high";
    riskScore?: number; // 0-100
  };

  // Who must approve
  approvalChain: ApprovalStep[]; // Ordered steps

  // Governance details
  requiredConfidence?: number; // AI confidence threshold (0-1)
  canAutoApprove?: boolean; // Skip approval if criteria met
  riskCriteria?: string[]; // Conditions that mark as risky

  // Enforcement
  enabled: boolean;
  priority: number; // Higher = evaluated first
  createdAt: number;
  updatedAt: number;
}

export interface ApprovalStep {
  id: string;
  stepNumber: number;

  // Who approves
  approverRole: Role[]; // One of these roles can approve
  approverDepartment?: Department; // Optional: specific department
  approverCount: number; // How many approvers needed

  // Timing
  timeoutMs: number; // Minutes to respond
  parallelApproval: boolean; // All at once vs sequential

  // Conditions
  condition?: string; // JS expression: "amount > 10000"
  skipCondition?: string; // Skip this step if true

  // Communication
  notificationChannels: ("email" | "slack" | "in_app")[];
  escalateAfterTimeout: boolean;
}

// ============================================================================
// APPROVAL REQUEST DEFINITIONS
// ============================================================================

export type ApprovalStatus =
  | "pending" // Awaiting first approval
  | "in_review" // Being reviewed
  | "approved" // All steps approved
  | "rejected" // Rejected by approver
  | "expired" // Timeout reached
  | "revoked"; // Cancelled by requester

export interface ApprovalRequest {
  id: string;

  // What's being approved
  capabilityId: string;
  capabilityName: string;
  workspaceId: string;
  tenantId: string;

  // Who requested
  requesterId: string;
  requesterRole: Role;
  requesterDepartment: Department;

  // Proposal details
  context: Record<string, any>; // Capability input context
  expectedOutput?: Record<string, any>;
  riskAssessment: {
    score: number; // 0-100
    factors: string[];
    aiConfidence: number; // 0-1
  };

  // Approval workflow
  policyId: string; // Which policy applies
  currentStepId: string;
  steps: ApprovalRequestStep[];

  // Status tracking
  status: ApprovalStatus;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  expiresAt: number;

  // Audit
  notes?: string;
  rejectReason?: string;
  auditTrail: AuditEntry[];
}

export interface ApprovalRequestStep {
  id: string;
  stepNumber: number;
  status: "pending" | "approved" | "rejected" | "expired";

  // Approvers assigned
  assignedApprovers: ApprovalDecision[];

  // Results
  approvedAt?: number;
  rejectedAt?: number;
  expiresAt: number;
}

export interface ApprovalDecision {
  approverId: string;
  approverRole: Role;
  approverDepartment: Department;
  approverName: string;

  status: "pending" | "approved" | "rejected" | "abstained";
  comment?: string;
  timestamp?: number;
}

// ============================================================================
// ACCESS CONTROL (RBAC / ABAC)
// ============================================================================

export interface RoleDefinition {
  role: Role;
  displayName: string;
  capabilities: {
    canPropose: boolean;
    canExecuteImmediate: boolean; // Can execute without approval
    canApprove: boolean;
    canSetPolicies: boolean;
    canAudit: boolean;
  };
  departmentSpecific: boolean;
}

export interface CapabilityPermission {
  capabilityId: string;
  allowedRoles: Role[];
  allowedDepartments?: Department[];
  requiresApproval: boolean;
  requiresConfidence?: number;
  riskThreshold?: number;
}

// ============================================================================
// AUDIT LOGGING
// ============================================================================

export type AuditEventType =
  | "capability_proposed"
  | "capability_approved"
  | "capability_rejected"
  | "capability_executed"
  | "capability_failed"
  | "approval_requested"
  | "approval_granted"
  | "approval_denied"
  | "policy_created"
  | "policy_updated"
  | "policy_deleted"
  | "access_granted"
  | "access_revoked"
  | "audit_log_generated";

export interface AuditEntry {
  id: string;
  eventType: AuditEventType;

  // Actor
  actor: {
    userId: string;
    role: Role;
    department: Department;
    email: string;
  };

  // What changed
  resource: {
    type: "capability" | "approval" | "policy" | "permission";
    id: string;
    name: string;
  };

  // Details
  action: string;
  details: Record<string, any>;

  // Result
  result: "success" | "failure" | "partial";
  errorMessage?: string;

  // Tracking
  timestamp: number;
  tenantId: string;
  workspaceId: string;

  // Compliance
  complianceRelevant: boolean; // GDPR/HIPAA/SOC2 relevant
  sensitivityLevel: "public" | "internal" | "confidential" | "restricted";
}

export interface AuditLog {
  id: string;
  tenantId: string;
  entries: AuditEntry[];
  generatedAt: number;
  generatedBy: string;
}

// ============================================================================
// COMPLIANCE & CONSENT
// ============================================================================

export interface CompliancePolicy {
  id: string;
  framework: "GDPR" | "HIPAA" | "SOC2" | "PCI" | "CUSTOM";
  description: string;

  // Requirements
  requiresAudit: boolean;
  requiresEncryption: boolean;
  dataRetentionDays: number;
  accessLogRetentionDays: number;

  // Governance
  requiresApprovalForDataAccess: boolean;
  requiresUserConsent: boolean;
  consentTemplates: ConsentTemplate[];
}

export interface ConsentTemplate {
  id: string;
  name: string;
  description: string;
  requiredFor: string[]; // Capabilities that need this
  expiresInDays: number;
  requiresSignature: boolean;
}

export interface UserConsent {
  id: string;
  userId: string;
  templateId: string;
  consentedAt: number;
  expiresAt: number;
  signatureUrl?: string;
}

// ============================================================================
// EXECUTION CONTEXT
// ============================================================================

export interface ExecutionContext {
  capabilityId: string;
  requesterId: string;
  requesterRole: Role;
  requesterDepartment: Department;

  approvalRequest?: ApprovalRequest;
  policyChainApplied?: ApprovalPolicy[];
  requiredConfidence: number;

  canExecuteImmediate: boolean;
  requiresApproval: boolean;
  riskScore: number;

  timestamp: number;
  tenantId: string;
  workspaceId: string;
}

export interface GovernanceDecision {
  canProceed: boolean;
  requiresApproval: boolean;
  approvalPolicyId?: string;
  approvalRequestId?: string;
  riskScore: number;
  riskFactors: string[];
  confidenceScore: number;
  reasoning: string;
}
