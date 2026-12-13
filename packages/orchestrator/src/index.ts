/**
 * @spineworkspace/orchestrator — Execution Engine
 *
 * Manages capability execution across agents, connectors, and MCP tools.
 * Tenant-scoped: each tenant gets own execution context.
 *
 * Data flow: Neon (canonical) → D1 (cache/binding) → Orchestrator → Execution
 */

import type { CapabilityRequest, CapabilityResponse, RoutingContext } from "@spineworkspace/adk";

// ─── Types ─────────────────────────────────────────────────────────────────

export interface ExecutionPlan {
  id: string;
  tenant_id: string;
  user_id: string;
  capability: string;
  steps: ExecutionStep[];
  status: "pending" | "running" | "awaiting_approval" | "completed" | "failed" | "cancelled";
  created_at: string;
  completed_at?: string;
  audit_trail: AuditEntry[];
}

export interface ExecutionStep {
  id: string;
  type:
    | "connector_call"
    | "agent_invoke"
    | "mcp_tool"
    | "spine_read"
    | "spine_write"
    | "approval_gate";
  target: string;
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  started_at?: string;
  completed_at?: string;
  error?: string;
}

export interface AuditEntry {
  timestamp: string;
  actor: string;
  action: string;
  target: string;
  result: "success" | "failure" | "denied";
  metadata?: Record<string, unknown>;
}

export interface GovernancePolicy {
  capability: string;
  risk: "low" | "medium" | "high" | "critical";
  approval_required: boolean;
  approvers?: string[];
  audit_required: boolean;
  timeout_ms?: number;
}

export interface OrchestratorConfig {
  tenant_id: string;
  max_concurrent_executions: number;
  default_timeout_ms: number;
  governance_policies: GovernancePolicy[];
}

// ─── Orchestrator ──────────────────────────────────────────────────────────

export class Orchestrator {
  private config: OrchestratorConfig;
  private executions: Map<string, ExecutionPlan> = new Map();

  constructor(config: OrchestratorConfig) {
    this.config = config;
  }

  /**
   * Resolve a capability request into an execution plan.
   */
  async resolve(request: CapabilityRequest, context: RoutingContext): Promise<ExecutionPlan> {
    const plan: ExecutionPlan = {
      id: crypto.randomUUID(),
      tenant_id: this.config.tenant_id,
      user_id: context.user_id,
      capability: request.capability,
      steps: [],
      status: "pending",
      created_at: new Date().toISOString(),
      audit_trail: [],
    };

    // Check governance policy
    const policy = this.config.governance_policies.find((p) => p.capability === request.capability);
    if (policy?.approval_required) {
      plan.steps.push({
        id: crypto.randomUUID(),
        type: "approval_gate",
        target: `governance:${policy.capability}`,
        input: { policy, request },
        status: "pending",
      });
    }

    // Add execution steps based on capability routing
    plan.steps.push({
      id: crypto.randomUUID(),
      type: "connector_call",
      target: request.capability,
      input: request.params || {},
      status: "pending",
    });

    this.executions.set(plan.id, plan);
    return plan;
  }

  /**
   * Execute a plan.
   */
  async execute(planId: string): Promise<ExecutionPlan> {
    const plan = this.executions.get(planId);
    if (!plan) throw new Error(`Plan not found: ${planId}`);

    plan.status = "running";
    plan.audit_trail.push({
      timestamp: new Date().toISOString(),
      actor: plan.user_id,
      action: "execute",
      target: plan.capability,
      result: "success",
    });

    for (const step of plan.steps) {
      if (step.type === "approval_gate") {
        if (step.status !== "completed") {
          step.status = "pending";
          plan.status = "awaiting_approval";
          plan.audit_trail.push({
            timestamp: new Date().toISOString(),
            actor: plan.user_id,
            action: "approval_required",
            target: step.target,
            result: "denied",
            metadata: { blocked_step_id: step.id },
          });
          return plan;
        }

        continue;
      }

      step.status = "running";
      step.started_at = new Date().toISOString();

      try {
        // Execute step (actual implementation connects to connectors/agents)
        step.status = "completed";
        step.completed_at = new Date().toISOString();
        step.output = { success: true };
      } catch (error) {
        step.status = "failed";
        step.error = error instanceof Error ? error.message : "Unknown error";
        plan.status = "failed";
        break;
      }
    }

    if (plan.status === "running") {
      plan.status = "completed";
      plan.completed_at = new Date().toISOString();
    }

    return plan;
  }

  /**
   * Approve a gated step.
   */
  async approve(planId: string, stepId: string, approver: string): Promise<void> {
    const plan = this.executions.get(planId);
    if (!plan) throw new Error(`Plan not found: ${planId}`);

    const step = plan.steps.find((s) => s.id === stepId);
    if (!step || step.type !== "approval_gate") throw new Error(`Invalid step: ${stepId}`);

    step.status = "completed";
    step.completed_at = new Date().toISOString();
    step.output = { approved_by: approver };

    if (
      plan.status === "awaiting_approval" &&
      plan.steps.every((s) => s.type !== "approval_gate" || s.status === "completed")
    ) {
      plan.status = "pending";
    }

    plan.audit_trail.push({
      timestamp: new Date().toISOString(),
      actor: approver,
      action: "approve",
      target: step.target,
      result: "success",
    });
  }

  /**
   * Get execution status.
   */
  getExecution(planId: string): ExecutionPlan | undefined {
    return this.executions.get(planId);
  }

  /**
   * List executions for a tenant.
   */
  listExecutions(tenantId: string): ExecutionPlan[] {
    return Array.from(this.executions.values()).filter((e) => e.tenant_id === tenantId);
  }
}

// ─── Factory ───────────────────────────────────────────────────────────────

export function createOrchestrator(config: OrchestratorConfig): Orchestrator {
  return new Orchestrator(config);
}

export default Orchestrator;
