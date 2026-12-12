import { WorkflowEntrypoint, WorkflowStep, WorkflowEvent } from "cloudflare:workers";
import { createWorkflowEngineFromStep } from "@spineworkspace/cloudflare-adapters";
import { IntelligenceEnv } from "../agents/types";
import { TriageAgent } from "../agents/specialized/triage";

type TriageParams = {
  taskId: string;
  payload: string;
  tenantId: string;
  userId: string;
};

export class TriageWorkflow extends WorkflowEntrypoint<IntelligenceEnv, TriageParams> {
  async run(event: WorkflowEvent<TriageParams>, step: WorkflowStep) {
    const { taskId, payload, tenantId, userId } = event.payload;
    if (!tenantId?.trim() || !userId?.trim()) {
      throw new Error("TENANT_REQUIRED and PRINCIPAL_REQUIRED — triage must bind both");
    }

    // Step 1: Initialize the Cognitive Triage Agent
    const triageAgent = new TriageAgent(this.env);

    // Step 2: Execute Cognitive Evaluation durably
    const evaluationResult: any = await step.do("execute-triage", async () => {
      const workflow = createWorkflowEngineFromStep(step);
      const res = await triageAgent.execute(
        {
          taskId,
          objective: payload,
          tenantId,
          userId,
          priority: "high",
          context: {
            tenantId,
            correlationId: taskId,
          },
        },
        workflow
      );
      return res as any; // Cast to bypass Serializable strictness
    });

    // Step 3: Handle Routing based on Agent's Governance Decision
    if (evaluationResult.output.status === "pending_approval") {
      // Route to Human-In-The-Loop DLQ
      await step.do("route-to-human-approval", async () => {
        if (this.env.OPS_DLQ_QUEUE) {
          await this.env.OPS_DLQ_QUEUE.send({
            type: "triage_approval_required",
            taskId,
            tenantId,
            payload,
            evaluation: evaluationResult.output.evaluation,
            reasoning: evaluationResult.reasoning,
          });
        }
      });
    }

    // Triage NEVER writes canonical organizational memory directly.
    // Canonical doctrine: "Triage classifies. Governance decides. The Pipeline promotes."
    // All triage output is candidate/staging only. The governed promotion path
    // (services/pipeline/src/memory-promoter.ts) is the sole canonical writer.
    //
    // If the agent returns "approved" (legacy path — should not happen after patching),
    // treat it as staging_for_review. The only terminal states from triage are
    // "pending_approval" and "rejected".
    //
    // NO direct writes to R2, Pipeline, D1, or Vectorize from this workflow.
    // NO auto-approval of organizational memory.

    return {
      success: true,
      status: evaluationResult.output.status,
      governance: evaluationResult.output.evaluation.governance,
    };
  }
}
