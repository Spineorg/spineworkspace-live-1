/**
 * Governance Engine
 * Routes capability execution through approval chains, RBAC, and compliance
 */

import {
  ApprovalPolicy,
  ApprovalRequest,
  ExecutionContext,
  GovernanceDecision,
  Role,
  Department,
  AuditEntry,
  AuditEventType,
} from "./types";

export class GovernanceEngine {
  private policies: Map<string, ApprovalPolicy> = new Map();
  private approvalRequests: Map<string, ApprovalRequest> = new Map();
  private auditEntries: AuditEntry[] = [];

  /**
   * Initialize governance engine with policies
   */
  constructor(policies: ApprovalPolicy[] = []) {
    policies.forEach((p) => this.policies.set(p.id, p));
  }

  /**
   * Main decision point: Can a capability be executed?
   * Routes through RBAC → Policy matching → Risk assessment
   */
  async evaluateExecution(context: ExecutionContext): Promise<GovernanceDecision> {
    // 1. Check basic RBAC
    const rbacCheck = this.checkRBAC(context);
    if (!rbacCheck.canProceed) {
      return {
        canProceed: false,
        requiresApproval: false,
        riskScore: 0,
        riskFactors: ["Insufficient role permissions"],
        confidenceScore: 0,
        reasoning: `User role ${context.requesterRole} cannot execute this capability`,
      };
    }

    // 2. Apply matching policies
    const matchingPolicies = this.findMatchingPolicies(context);
    if (matchingPolicies.length === 0) {
      // No policies apply - execute immediately if RBAC allows
      return {
        canProceed: true,
        requiresApproval: false,
        riskScore: 0,
        riskFactors: [],
        confidenceScore: context.approvalRequest?.riskAssessment.aiConfidence || 0.8,
        reasoning: "No approval policies apply. RBAC check passed.",
      };
    }

    // 3. Evaluate against policies
    for (const policy of matchingPolicies) {
      if (policy.canAutoApprove) {
        // Check if auto-approval criteria met
        const autoApprove = this.checkAutoApproveCriteria(context, policy);
        if (autoApprove) {
          this.auditLog("approval_granted", context, {
            type: "auto",
            policyId: policy.id,
          });
          return {
            canProceed: true,
            requiresApproval: false,
            riskScore: context.approvalRequest?.riskAssessment.score || 20,
            riskFactors: [],
            confidenceScore: context.approvalRequest?.riskAssessment.aiConfidence || 0.9,
            reasoning: `Auto-approved under policy ${policy.name}`,
          };
        }
      }

      // Auto-approval didn't work - needs manual approval
      if (policy.enabled) {
        const approvalRequest = await this.createApprovalRequest(context, policy);
        return {
          canProceed: false,
          requiresApproval: true,
          approvalPolicyId: policy.id,
          approvalRequestId: approvalRequest.id,
          riskScore: approvalRequest.riskAssessment.score,
          riskFactors: approvalRequest.riskAssessment.factors,
          confidenceScore: approvalRequest.riskAssessment.aiConfidence,
          reasoning: `Requires approval under policy ${policy.name}`,
        };
      }
    }

    // Default: require approval if any policy matches
    return {
      canProceed: false,
      requiresApproval: true,
      riskScore: context.approvalRequest?.riskAssessment.score || 50,
      riskFactors: context.approvalRequest?.riskAssessment.factors || ["Policy match"],
      confidenceScore: context.approvalRequest?.riskAssessment.aiConfidence || 0.7,
      reasoning: "Matching policies require approval",
    };
  }

  /**
   * Check basic role-based access control
   */
  private checkRBAC(context: ExecutionContext): { canProceed: boolean; reason?: string } {
    const allowedRoles: Record<string, Role[]> = {
      "capability.write": ["admin", "exec", "manager", "specialist", "contributor"],
      "capability.delete": ["admin", "exec"],
      "capability.admin": ["admin"],
    };

    // For now, allow all authenticated users to propose capabilities
    // More specific RBAC happens in matching policies
    return { canProceed: true };
  }

  /**
   * Find policies that match this execution context
   */
  private findMatchingPolicies(context: ExecutionContext): ApprovalPolicy[] {
    return Array.from(this.policies.values())
      .filter((p) => p.enabled)
      .filter((p) => {
        // Match by capability
        if (p.triggerCapability && !context.capabilityId.includes(p.triggerCapability)) {
          return false;
        }
        // Match by department
        if (p.triggerDepartment && p.triggerDepartment !== context.requesterDepartment) {
          return false;
        }
        // Match by threshold
        if (p.triggerThreshold?.amount && context.approvalRequest?.context?.amount) {
          if (context.approvalRequest.context.amount < p.triggerThreshold.amount) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => b.priority - a.priority);
  }

  /**
   * Check if auto-approval criteria are met
   */
  private checkAutoApproveCriteria(context: ExecutionContext, policy: ApprovalPolicy): boolean {
    if (!policy.requiredConfidence) return false;

    const aiConfidence = context.approvalRequest?.riskAssessment.aiConfidence || 0;
    return aiConfidence >= policy.requiredConfidence;
  }

  /**
   * Create an approval request that routes through the chain
   */
  private async createApprovalRequest(
    context: ExecutionContext,
    policy: ApprovalPolicy
  ): Promise<ApprovalRequest> {
    const approvalRequest: ApprovalRequest = {
      id: `apr_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      capabilityId: context.capabilityId,
      capabilityName: "", // Would be filled from registry
      workspaceId: context.workspaceId,
      tenantId: context.tenantId,
      requesterId: context.requesterId,
      requesterRole: context.requesterRole,
      requesterDepartment: context.requesterDepartment,
      context: context.approvalRequest?.context || {},
      riskAssessment: context.approvalRequest?.riskAssessment || {
        score: 50,
        factors: [],
        aiConfidence: 0.7,
      },
      policyId: policy.id,
      currentStepId: policy.approvalChain[0]?.id || "",
      steps: policy.approvalChain.map((step, idx) => ({
        id: step.id,
        stepNumber: idx,
        status: "pending" as const,
        assignedApprovers: [],
        expiresAt: Date.now() + step.timeoutMs,
      })),
      status: "pending",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000, // 7 days
      auditTrail: [],
    };

    this.approvalRequests.set(approvalRequest.id, approvalRequest);

    this.auditLog("approval_requested", context, {
      approvalRequestId: approvalRequest.id,
      policyId: policy.id,
    });

    return approvalRequest;
  }

  /**
   * Approve a pending approval request
   */
  async approveRequest(requestId: string, approverId: string, comment?: string): Promise<boolean> {
    const request = this.approvalRequests.get(requestId);
    if (!request) return false;

    // Mark current step as approved
    const currentStep = request.steps.find((s) => s.stepNumber === request.steps.length - 1);
    if (currentStep) {
      currentStep.status = "approved";
      currentStep.approvedAt = Date.now();
    }

    request.status = "approved";
    request.updatedAt = Date.now();
    request.completedAt = Date.now();

    this.auditLog(
      "approval_granted",
      {
        tenantId: request.tenantId,
        workspaceId: request.workspaceId,
        requesterRole: request.requesterRole,
        requesterDepartment: request.requesterDepartment,
        capabilityId: request.capabilityId,
        requesterId: request.requesterId,
      } as ExecutionContext,
      {
        approvalRequestId: requestId,
        approverId,
        comment,
      }
    );

    return true;
  }

  /**
   * Reject an approval request
   */
  async rejectRequest(requestId: string, approverId: string, reason: string): Promise<boolean> {
    const request = this.approvalRequests.get(requestId);
    if (!request) return false;

    request.status = "rejected";
    request.rejectReason = reason;
    request.updatedAt = Date.now();
    request.completedAt = Date.now();

    this.auditLog(
      "approval_denied",
      {
        tenantId: request.tenantId,
        workspaceId: request.workspaceId,
        requesterRole: request.requesterRole,
        requesterDepartment: request.requesterDepartment,
        capabilityId: request.capabilityId,
        requesterId: request.requesterId,
      } as ExecutionContext,
      {
        approvalRequestId: requestId,
        approverId,
        reason,
      }
    );

    return true;
  }

  /**
   * Get audit trail
   */
  getAuditTrail(filters?: { tenantId?: string; eventType?: AuditEventType }): AuditEntry[] {
    return this.auditEntries.filter((entry) => {
      if (filters?.tenantId && entry.tenantId !== filters.tenantId) return false;
      if (filters?.eventType && entry.eventType !== filters.eventType) return false;
      return true;
    });
  }

  /**
   * Audit logging helper
   */
  private auditLog(
    eventType: AuditEventType,
    context: ExecutionContext,
    details: Record<string, any>
  ): void {
    const entry: AuditEntry = {
      id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      eventType,
      actor: {
        userId: context.requesterId,
        role: context.requesterRole,
        department: context.requesterDepartment,
        email: "user@company.com", // Would be fetched from user service
      },
      resource: {
        type: "capability",
        id: context.capabilityId,
        name: "Capability", // Would be filled from registry
      },
      action: eventType,
      details,
      result: "success",
      timestamp: Date.now(),
      tenantId: context.tenantId,
      workspaceId: context.workspaceId,
      complianceRelevant: true,
      sensitivityLevel: "internal",
    };

    this.auditEntries.push(entry);
  }

  /**
   * Add or update a governance policy
   */
  addPolicy(policy: ApprovalPolicy): void {
    policy.updatedAt = Date.now();
    this.policies.set(policy.id, policy);
  }

  /**
   * Get all policies
   */
  getPolicies(): ApprovalPolicy[] {
    return Array.from(this.policies.values());
  }

  /**
   * Get an approval request
   */
  getApprovalRequest(requestId: string): ApprovalRequest | undefined {
    return this.approvalRequests.get(requestId);
  }

  /**
   * List pending approvals for a user
   */
  getPendingApprovalsForUser(userId: string, department: Department): ApprovalRequest[] {
    return Array.from(this.approvalRequests.values()).filter(
      (req) =>
        req.status === "pending" ||
        (req.status === "in_review" && req.requesterDepartment === department)
    );
  }
}
