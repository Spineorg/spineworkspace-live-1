/**
 * Workflow Router - Routes capabilities to AI, Human, or System handlers
 * Based on context, confidence levels, role, and governance requirements
 */

import {
  Capability,
  ExecutionContext,
  ExecutionHandler,
  HandlerType,
} from "../capability-registry/types";

export interface RoutingDecision {
  handler: ExecutionHandler;
  confidence: number;
  reasoning: string;
  requiresApproval: boolean;
  escalationPath?: string;
}

export interface RoutingPolicy {
  aiConfidenceThreshold: number;
  requiresHumanApprovalForRoles: string[];
  escalationThreshold: number;
  maxRetries: number;
}

export const DEFAULT_ROUTING_POLICY: RoutingPolicy = {
  aiConfidenceThreshold: 0.75,
  requiresHumanApprovalForRoles: ["viewer", "analyst"],
  escalationThreshold: 0.5,
  maxRetries: 3,
};

export class WorkflowRouter {
  private policy: RoutingPolicy;

  constructor(policy: Partial<RoutingPolicy> = {}) {
    this.policy = { ...DEFAULT_ROUTING_POLICY, ...policy };
  }

  /**
   * Determines how a capability should be executed
   * Returns routing decision with handler type and confidence
   */
  async route(
    capability: Capability,
    context: ExecutionContext,
    aiConfidence: number
  ): Promise<RoutingDecision> {
    // Check governance requirements
    const governanceRequirement = this.getGovernanceRequirement(capability, context.userRole);

    // Check AI confidence vs threshold
    if (aiConfidence >= this.policy.aiConfidenceThreshold && !governanceRequirement) {
      return {
        handler: HandlerType.AI,
        confidence: aiConfidence,
        reasoning: `AI confidence (${aiConfidence.toFixed(2)}) meets threshold. Auto-executing capability.`,
        requiresApproval: false,
      };
    }

    // Medium confidence - route to human for review
    if (aiConfidence >= this.policy.escalationThreshold) {
      return {
        handler: HandlerType.HYBRID,
        confidence: aiConfidence,
        reasoning: `AI confidence (${aiConfidence.toFixed(2)}) requires human review. Showing recommendation.`,
        requiresApproval: true,
        escalationPath: this.getEscalationPath(context.userRole, capability.domain),
      };
    }

    // Low confidence - escalate to human
    return {
      handler: HandlerType.HUMAN,
      confidence: aiConfidence,
      reasoning: `AI confidence (${aiConfidence.toFixed(2)}) below escalation threshold. Routing to human.`,
      requiresApproval: true,
      escalationPath: this.getEscalationPath(context.userRole, capability.domain),
    };
  }

  /**
   * Determines if a capability requires human approval based on governance
   */
  private getGovernanceRequirement(capability: Capability, userRole: string): boolean {
    // High-risk domains always require approval
    if (["finance", "security", "legal"].includes(capability.domain)) {
      return true;
    }

    // Certain roles always require oversight
    if (this.policy.requiresHumanApprovalForRoles.includes(userRole)) {
      return true;
    }

    // Capabilities marked as requiring approval
    if (capability.requiresApproval) {
      return true;
    }

    return false;
  }

  /**
   * Determines escalation path based on role and domain
   */
  private getEscalationPath(userRole: string, domain: string): string {
    const escalationMap: Record<string, Record<string, string>> = {
      viewer: {
        revenue: "sales_manager",
        csm: "csm_manager",
        finance: "finance_manager",
      },
      analyst: {
        revenue: "sales_director",
        csm: "csm_director",
        finance: "controller",
      },
      manager: {
        revenue: "vp_sales",
        csm: "vp_csm",
        finance: "cfo",
      },
      director: {
        revenue: "ceo",
        csm: "ceo",
        finance: "ceo",
      },
    };

    return escalationMap[userRole]?.[domain] || "admin";
  }

  /**
   * Context-aware routing - same capability, different execution
   * Example: "Monitor Health" executes differently for CSM vs Manager
   */
  async routeContextAware(
    capability: Capability,
    context: ExecutionContext,
    aiConfidence: number
  ): Promise<RoutingDecision> {
    const baseDecision = await this.route(capability, context, aiConfidence);

    // For managers, push decisions to human review more often
    if (context.userRole === "manager") {
      if (baseDecision.handler === "ai") {
        baseDecision.handler = HandlerType.HYBRID;
        baseDecision.requiresApproval = true;
        baseDecision.reasoning = `Manager role: routing to hybrid handler for oversight.`;
      }
    }

    // For analysts, only trust high-confidence AI
    if (context.userRole === "analyst" && aiConfidence < 0.85) {
      baseDecision.handler = HandlerType.HUMAN;
      baseDecision.requiresApproval = true;
      baseDecision.reasoning = `Analyst role: requires high confidence. Current: ${aiConfidence.toFixed(
        2
      )}`;
    }

    return baseDecision;
  }

  /**
   * Load balancing for human assignments
   * Routes to least-loaded person in escalation path
   */
  async assignToHuman(
    escalationPath: string,
    teamMembers: Array<{ id: string; currentLoad: number }>,
    capability: Capability
  ): Promise<string> {
    const bestMatch = teamMembers.reduce((prev, current) =>
      current.currentLoad < prev.currentLoad ? current : prev
    );

    return bestMatch.id;
  }

  /**
   * Fallback logic - if AI execution fails, route to human
   */
  async handleExecutionFailure(
    error: Error,
    capability: Capability,
    context: ExecutionContext
  ): Promise<RoutingDecision> {
    return {
      handler: HandlerType.HUMAN,
      confidence: 0.0,
      reasoning: `AI execution failed: ${error.message}. Escalating to human.`,
      requiresApproval: true,
      escalationPath: this.getEscalationPath(context.userRole, capability.domain),
    };
  }
}
