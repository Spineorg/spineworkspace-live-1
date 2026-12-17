/**
 * Governance Integration with Capability Executor
 */
import { GovernanceEngine, ExecutionContext, GovernanceDecision } from "../governance-engine";
import { ApprovalQueue } from "../governance-engine/approval-queue";

export interface ExecutionWithGovernance {
  canExecute: boolean;
  requiresApproval: boolean;
  approvalRequestId?: string;
  governanceDecision: GovernanceDecision;
}

export class GovernanceIntegratedExecutor {
  constructor(
    private governanceEngine: GovernanceEngine,
    private approvalQueue: ApprovalQueue
  ) {}

  async checkGovernance(context: ExecutionContext): Promise<ExecutionWithGovernance> {
    const decision = await this.governanceEngine.evaluateExecution(context);
    return {
      canExecute: decision.canProceed,
      requiresApproval: decision.requiresApproval,
      approvalRequestId: decision.approvalRequestId,
      governanceDecision: decision,
    };
  }

  async executeWithGovernance(
    context: ExecutionContext,
    handler: (ctx: ExecutionContext) => Promise<any>
  ): Promise<{ success: boolean; result?: any; error?: string }> {
    const govCheck = await this.checkGovernance(context);
    if (!govCheck.canExecute) {
      return { success: false, error: govCheck.governanceDecision.reasoning };
    }
    try {
      const result = await handler(context);
      return { success: true, result };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "Failed" };
    }
  }

  getGovernanceEngine() {
    return this.governanceEngine;
  }

  getApprovalQueue() {
    return this.approvalQueue;
  }
}
