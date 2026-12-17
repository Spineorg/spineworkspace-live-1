/**
 * HITL Orchestrator — Human-In-The-Loop coordination
 *
 * Maps to OODA Loop phases:
 * - Observe (Step 1): Capture human intent + context
 * - Orient (Step 2): AI generates proposal with reasoning
 * - Decide (Step 3-4): Human approves/rejects + learns
 * - Act (Step 5): Execute approved action
 * - Learn (Step 6): Capture results + feedback for evolution
 *
 * Flow: Human Request → AI Proposes → Human Approves → Execution → Learning
 *
 * This service orchestrates the complete HITL lifecycle:
 * 1. OBSERVE: Capture human intent from UI/API
 * 2. ORIENT: Send to Intelligence for AI proposal generation
 * 3. DECIDE: Return proposal to human for review
 * 4. DECIDE: Wait for human approval/rejection
 * 5. ACT: Execute approved action
 * 6. LEARN: Capture results + feedback for platform evolution
 */

import { nanoid } from "nanoid";
import type { Context } from "hono";

export interface HITLRequest {
  id: string;
  tenantId: string;
  userId: string;
  intent: string;
  context: Record<string, any>;
  metadata: {
    source: "ui" | "api" | "webhook" | "signal";
    timestamp: number;
    requestId: string;
  };
}

export interface AIProposal {
  id: string;
  hitlRequestId: string;
  reasoning: string;
  proposedAction: {
    type: string;
    parameters: Record<string, any>;
    expectedOutcome: string;
    riskLevel: "low" | "medium" | "high" | "critical";
  };
  alternatives?: Array<{
    action: string;
    rationale: string;
  }>;
  confidenceScore: number;
  generatedAt: number;
}

export interface HumanApproval {
  id: string;
  proposalId: string;
  userId: string;
  approved: boolean;
  feedback?: string;
  modifications?: Partial<AIProposal["proposedAction"]>;
  approvedAt: number;
}

export interface ExecutionResult {
  id: string;
  approvalId: string;
  status: "pending" | "running" | "success" | "failed";
  output?: Record<string, any>;
  error?: string;
  executedAt?: number;
}

export class HITLOrchestrator {
  private env: any;
  private db: any;

  constructor(env: any, db: any) {
    this.env = env;
    this.db = db;
  }

  /**
   * Step 1 (OBSERVE): Capture human intent + context
   *
   * This is the Observe phase of the OODA loop.
   * We capture what the human is asking and the context in which they're asking it.
   * The signal is now observed; next phase is orientation.
   */
  async captureIntent(c: Context, intent: string): Promise<HITLRequest> {
    const tenantId = c.get("x-tenant-id");
    const userId = c.get("user-id");
    const requestId = c.get("x-request-id");

    const request: HITLRequest = {
      id: nanoid(),
      tenantId,
      userId,
      intent,
      context: {
        workspace: c.get("workspace"),
        department: c.get("department"),
        entity: c.get("entity"),
      },
      metadata: {
        source: (c.req.header("x-intent-source") as any) || "api",
        timestamp: Date.now(),
        requestId,
      },
    };

    // Store in DB for audit trail
    await this.db.insertHITLRequest(request);

    return request;
  }

  /**
   * Step 2 (ORIENT): Send to Intelligence for AI proposal generation
   *
   * This is the Orient phase of the OODA loop.
   * We assemble context (memory, knowledge, workspace state) and send to Intelligence.
   * Intelligence generates reasoning + proposal with alternatives and confidence scores.
   * The human now understands what the system thinks should happen.
   */
  async generateProposal(request: HITLRequest): Promise<AIProposal> {
    const intelligence = this.env.INTELLIGENCE;

    // Call Intelligence service via queue/RPC
    const response = await intelligence.fetch(
      new Request("https://intelligence.internal/propose", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-tenant-id": request.tenantId,
          "x-request-id": request.metadata.requestId,
        },
        body: JSON.stringify({
          hitlRequestId: request.id,
          intent: request.intent,
          context: request.context,
        }),
      })
    );

    const proposal = (await response.json()) as AIProposal;
    proposal.hitlRequestId = request.id;

    // Store proposal
    await this.db.insertProposal(proposal);

    return proposal;
  }

  /**
   * Step 3-4 (DECIDE): Wait for human approval/rejection
   *
   * This is the Decide phase of the OODA loop.
   * We wait for the human to approve, reject, or modify the proposal.
   * The human's decision determines whether execution happens (and how).
   * This is where human judgment enters the loop — the irreducible point of human agency.
   */
  async waitForApproval(
    proposalId: string,
    timeoutMs: number = 300000 // 5 minutes default
  ): Promise<HumanApproval | null> {
    const startTime = Date.now();

    while (Date.now() - startTime < timeoutMs) {
      const approval = await this.db.getApprovalForProposal(proposalId);

      if (approval) {
        return approval;
      }

      // Poll every 1 second
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    // Timeout - no approval received
    return null;
  }

  /**
   * Handle human approval submission (DECIDE phase continues)
   *
   * Captures the human's decision: approved/rejected/modified.
   * Also captures their reasoning (feedback) — this is critical for learning.
   */
  async submitApproval(
    proposalId: string,
    userId: string,
    approved: boolean,
    feedback?: string,
    modifications?: Partial<any>
  ): Promise<HumanApproval> {
    const approval: HumanApproval = {
      id: nanoid(),
      proposalId,
      userId,
      approved,
      feedback,
      modifications,
      approvedAt: Date.now(),
    };

    await this.db.insertApproval(approval);

    return approval;
  }

  /**
   * Step 5 (ACT): Execute approved action
   *
   * This is the Act phase of the OODA loop.
   * We execute the action the human approved (or modified).
   * Execution is deterministic once the decision is made.
   * Results become the next cycle's observations.
   */
  async executeApprovedAction(approval: HumanApproval): Promise<ExecutionResult> {
    // A rejection terminates the flow without touching the proposal record.
    if (!approval.approved) {
      return {
        id: nanoid(),
        approvalId: approval.id,
        status: "failed",
        error: "Proposal was rejected",
      };
    }

    const proposal = await this.db.getProposal(approval.proposalId);

    if (!proposal) {
      throw new Error(`Proposal ${approval.proposalId} not found`);
    }

    const executionResult: ExecutionResult = {
      id: nanoid(),
      approvalId: approval.id,
      status: "pending",
    };

    // Store execution record
    await this.db.insertExecution(executionResult);

    try {
      // Update status to running
      executionResult.status = "running";
      await this.db.updateExecution(executionResult.id, { status: "running" });

      // Execute the proposed action
      const action = approval.modifications || proposal.proposedAction;
      const output = await this.executeAction(action);

      // Update execution with results
      executionResult.status = "success";
      executionResult.output = output;
      executionResult.executedAt = Date.now();
      await this.db.updateExecution(executionResult.id, executionResult);
    } catch (error) {
      // Handle execution error; persisting the failure is best-effort so a
      // storage error cannot mask the failed result itself.
      executionResult.status = "failed";
      executionResult.error = String(error);
      executionResult.executedAt = Date.now();
      try {
        await this.db.updateExecution(executionResult.id, executionResult);
      } catch (persistError) {
        console.error("[hitl] Failed to persist execution failure:", persistError);
      }
    }

    return executionResult;
  }

  /**
   * Execute the actual action (route to appropriate service)
   */
  private async executeAction(action: any): Promise<Record<string, any>> {
    const { type, parameters } = action;

    // Route to appropriate service based on action type
    switch (type) {
      case "send_email":
        return this.executeEmailAction(parameters);
      case "create_task":
        return this.executeTaskAction(parameters);
      case "update_record":
        return this.executeUpdateAction(parameters);
      case "trigger_workflow":
        return this.executeTriggerAction(parameters);
      default:
        throw new Error(`Unknown action type: ${type}`);
    }
  }

  private async executeEmailAction(_params: any) {
    // Call email service
    return { emailId: nanoid(), sent: true };
  }

  private async executeTaskAction(_params: any) {
    // Call task service
    return { taskId: nanoid(), created: true };
  }

  private async executeUpdateAction(params: any) {
    // Call update service
    return { recordId: params.id, updated: true };
  }

  private async executeTriggerAction(params: any) {
    // Call workflow service
    return { workflowId: params.workflowId, triggered: true };
  }

  /**
   * Step 6 (LEARN): Capture results + feedback for platform evolution
   *
   * This is the Learning/Evolve phase (HOME model).
   * Each HITL cycle produces data:
   * - Human's intent + context (what we observed)
   * - AI's proposal + reasoning (how we oriented)
   * - Human's decision + feedback (what we decided)
   * - Execution results (what we acted on)
   *
   * This data feeds back into:
   * - Knowledge base (semantic learning)
   * - Memory systems (context modeling)
   * - Signals (pattern detection)
   * - Agent decision models (outcome-based learning)
   *
   * The loop is complete. The next request benefits from this learning.
   * The platform evolves as the user's needs change.
   */

  /**
   * Get complete HITL flow state
   */
  async getFlowState(requestId: string) {
    const request = await this.db.getHITLRequest(requestId);
    const proposal = await this.db.getProposalForRequest(requestId);
    const approval = proposal ? await this.db.getApprovalForProposal(proposal.id) : null;
    const execution = approval ? await this.db.getExecutionForApproval(approval.id) : null;

    return {
      request,
      proposal,
      approval,
      execution,
      stage: this.getStage(request, proposal, approval, execution),
    };
  }

  private getStage(request: any, proposal: any, approval: any, execution: any): string {
    if (!request) return "invalid";
    if (!proposal) return "generating-proposal";
    if (!approval) return "waiting-approval";
    if (!approval.approved) return "rejected";
    if (!execution) return "pending-execution";
    if (execution.status === "running") return "executing";
    if (execution.status === "success") return "completed";
    return "failed";
  }
}

/**
 * HTTP routes for HITL orchestrator
 */
export function createHITLRoutes() {
  return {
    /**
     * POST /hitl/request
     * Capture human intent
     */
    "POST /hitl/request": async (c: Context, orchestrator: HITLOrchestrator) => {
      const { intent } = await c.req.json();
      const request = await orchestrator.captureIntent(c, intent);

      // Generate proposal asynchronously
      orchestrator.generateProposal(request).catch((err) => {
        console.error("[HITL] Proposal generation failed:", err);
      });

      return c.json({
        requestId: request.id,
        status: "intent-captured",
        message: "AI is generating proposal...",
      });
    },

    /**
     * GET /hitl/request/:id/state
     * Get current flow state
     */
    "GET /hitl/request/:id/state": async (c: Context, orchestrator: HITLOrchestrator) => {
      const state = await orchestrator.getFlowState(
        String(String(c.req.param("id") || "") || "") || ""
      );
      return c.json(state);
    },

    /**
     * POST /hitl/approval/:proposalId
     * Submit human approval/rejection
     */
    "POST /hitl/approval/:proposalId": async (c: Context, orchestrator: HITLOrchestrator) => {
      const { approved, feedback, modifications } = await c.req.json();
      const userId = c.get("user-id");

      const approval = await orchestrator.submitApproval(
        String(String(c.req.param("proposalId") || "") || "") || "",
        userId,
        approved,
        feedback,
        modifications
      );

      if (approved) {
        // Execute asynchronously
        orchestrator.executeApprovedAction(approval).catch((err) => {
          console.error("[HITL] Execution failed:", err);
        });
      }

      return c.json({
        approvalId: approval.id,
        status: approved ? "approved-executing" : "rejected",
        message: approved ? "Action is executing..." : "Action was rejected",
      });
    },
  };
}
