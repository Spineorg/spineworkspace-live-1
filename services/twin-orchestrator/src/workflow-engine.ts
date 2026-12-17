/**
 * Workflow Engine and Long-Running Task Orchestration
 *
 * Manages:
 * - Complex multi-step workflows
 * - Long-running tasks that survive restarts
 * - Step state and progress tracking
 * - Error handling and retry logic
 * - Parallel and sequential execution
 */

export type WorkflowStatus =
  | "pending"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";
export type StepStatus = "pending" | "running" | "completed" | "failed" | "skipped";
export type ExecutionStrategy = "sequential" | "parallel" | "conditional";

export interface WorkflowStep {
  id: string;
  name: string;
  description: string;
  action: string;
  parameters: Record<string, any>;
  timeout_ms: number;
  retry_policy?: {
    max_attempts: number;
    backoff_ms: number;
    backoff_multiplier: number;
  };
  error_handler?: {
    on_failure: "retry" | "skip" | "abort" | "goto_step";
    goto_step_id?: string;
  };
  status: StepStatus;
  attempts: number;
  result?: Record<string, any>;
  error?: string;
  started_at?: string;
  completed_at?: string;
  depends_on?: string[];
  output_mapping?: Record<string, string>;
}

export interface Workflow {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  version: string;
  steps: WorkflowStep[];
  status: WorkflowStatus;
  execution_strategy: ExecutionStrategy;
  max_parallel_steps: number;
  context: Record<string, any>;
  inputs: Record<string, any>;
  outputs?: Record<string, any>;
  started_at?: string;
  completed_at?: string;
  error?: string;
  metadata: Record<string, any>;
}

export interface WorkflowExecution {
  id: string;
  workflow_id: string;
  tenant_id: string;
  session_id?: string;
  status: WorkflowStatus;
  started_at: string;
  last_updated_at: string;
  completed_at?: string;
  step_states: Record<string, StepStatus>;
  step_results: Record<string, any>;
  error?: string;
  retry_count: number;
}

export interface WorkflowEngine {
  // Workflow management
  createWorkflow(workflow: Workflow, env: any): Promise<string>;
  getWorkflow(workflow_id: string, env: any): Promise<Workflow | null>;
  listWorkflows(tenant_id: string, env: any): Promise<Workflow[]>;

  // Execution management
  startWorkflow(
    workflow_id: string,
    tenant_id: string,
    inputs: Record<string, any>,
    session_id?: string,
    env?: any
  ): Promise<string>;
  pauseWorkflow(execution_id: string, env: any): Promise<void>;
  resumeWorkflow(execution_id: string, env: any): Promise<void>;
  cancelWorkflow(execution_id: string, env: any): Promise<void>;

  // Execution tracking
  getExecution(execution_id: string, env: any): Promise<WorkflowExecution | null>;
  getExecutionHistory(
    workflow_id: string,
    tenant_id: string,
    limit: number,
    env: any
  ): Promise<WorkflowExecution[]>;

  // Step execution
  executeStep(execution_id: string, step_id: string, env: any): Promise<any>;
  updateStepStatus(
    execution_id: string,
    step_id: string,
    status: StepStatus,
    result?: any,
    error?: string,
    env?: any
  ): Promise<void>;

  // Context management
  updateExecutionContext(
    execution_id: string,
    context: Record<string, any>,
    env: any
  ): Promise<void>;
  getExecutionContext(execution_id: string, env: any): Promise<Record<string, any>>;
}

/**
 * Initialize workflow schema in D1
 */
export async function initializeWorkflowSchema(env: any): Promise<void> {
  const db = env.D1;

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      version TEXT NOT NULL,
      steps TEXT NOT NULL DEFAULT '[]',
      execution_strategy TEXT CHECK(execution_strategy IN ('sequential', 'parallel', 'conditional')) DEFAULT 'sequential',
      max_parallel_steps INTEGER DEFAULT 1,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      INDEX idx_tenant (tenant_id),
      INDEX idx_name (name)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS workflow_executions (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      session_id TEXT,
      status TEXT CHECK(status IN ('pending', 'running', 'paused', 'completed', 'failed', 'cancelled')) DEFAULT 'pending',
      started_at TEXT NOT NULL,
      last_updated_at TEXT NOT NULL,
      completed_at TEXT,
      step_states TEXT NOT NULL DEFAULT '{}',
      step_results TEXT NOT NULL DEFAULT '{}',
      error TEXT,
      retry_count INTEGER DEFAULT 0,
      FOREIGN KEY (workflow_id) REFERENCES workflows(id),
      INDEX idx_workflow (workflow_id),
      INDEX idx_tenant_exec (tenant_id),
      INDEX idx_session (session_id),
      INDEX idx_status (status)
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS execution_context (
      execution_id TEXT PRIMARY KEY,
      context_data TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (execution_id) REFERENCES workflow_executions(id)
    )
  `
    )
    .run();
}

/**
 * Create workflow engine implementation
 */
export function createWorkflowEngine(): WorkflowEngine {
  return {
    async createWorkflow(workflow: Workflow, env: any): Promise<string> {
      await env.D1.prepare(
        `
        INSERT INTO workflows
        (id, tenant_id, name, description, version, steps, execution_strategy, max_parallel_steps, metadata, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(
          workflow.id,
          workflow.tenant_id,
          workflow.name,
          workflow.description,
          workflow.version,
          JSON.stringify(workflow.steps),
          workflow.execution_strategy,
          workflow.max_parallel_steps,
          JSON.stringify(workflow.metadata),
          new Date().toISOString(),
          new Date().toISOString()
        )
        .run();

      return workflow.id;
    },

    async getWorkflow(workflow_id: string, env: any): Promise<Workflow | null> {
      const result = await env.D1.prepare(
        `
        SELECT * FROM workflows WHERE id = ?
      `
      )
        .bind(workflow_id)
        .first();

      if (!result) return null;

      return {
        id: result.id,
        tenant_id: result.tenant_id,
        name: result.name,
        description: result.description,
        version: result.version,
        steps: JSON.parse(result.steps),
        status: "pending",
        execution_strategy: result.execution_strategy,
        max_parallel_steps: result.max_parallel_steps,
        context: {},
        inputs: {},
        metadata: JSON.parse(result.metadata),
      };
    },

    async listWorkflows(tenant_id: string, env: any): Promise<Workflow[]> {
      const results = await env.D1.prepare(
        `
        SELECT * FROM workflows WHERE tenant_id = ?
        ORDER BY updated_at DESC
      `
      )
        .bind(tenant_id)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        tenant_id: row.tenant_id,
        name: row.name,
        description: row.description,
        version: row.version,
        steps: JSON.parse(row.steps),
        status: "pending",
        execution_strategy: row.execution_strategy,
        max_parallel_steps: row.max_parallel_steps,
        context: {},
        inputs: {},
        metadata: JSON.parse(row.metadata),
      }));
    },

    async startWorkflow(
      workflow_id: string,
      tenant_id: string,
      inputs: Record<string, any>,
      session_id?: string,
      env?: any
    ): Promise<string> {
      const execution_id = crypto.randomUUID();
      const now = new Date().toISOString();

      await env.D1.prepare(
        `
        INSERT INTO workflow_executions
        (id, workflow_id, tenant_id, session_id, status, started_at, last_updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `
      )
        .bind(execution_id, workflow_id, tenant_id, session_id || null, "running", now, now)
        .run();

      // Initialize context
      await env.D1.prepare(
        `
        INSERT INTO execution_context (execution_id, context_data, updated_at)
        VALUES (?, ?, ?)
      `
      )
        .bind(execution_id, JSON.stringify(inputs), now)
        .run();

      return execution_id;
    },

    async pauseWorkflow(execution_id: string, env: any): Promise<void> {
      await env.D1.prepare(
        `
        UPDATE workflow_executions SET status = ?, last_updated_at = ? WHERE id = ?
      `
      )
        .bind("paused", new Date().toISOString(), execution_id)
        .run();
    },

    async resumeWorkflow(execution_id: string, env: any): Promise<void> {
      await env.D1.prepare(
        `
        UPDATE workflow_executions SET status = ?, last_updated_at = ? WHERE id = ?
      `
      )
        .bind("running", new Date().toISOString(), execution_id)
        .run();
    },

    async cancelWorkflow(execution_id: string, env: any): Promise<void> {
      await env.D1.prepare(
        `
        UPDATE workflow_executions SET status = ?, last_updated_at = ?, completed_at = ? WHERE id = ?
      `
      )
        .bind("cancelled", new Date().toISOString(), new Date().toISOString(), execution_id)
        .run();
    },

    async getExecution(execution_id: string, env: any): Promise<WorkflowExecution | null> {
      const result = await env.D1.prepare(
        `
        SELECT * FROM workflow_executions WHERE id = ?
      `
      )
        .bind(execution_id)
        .first();

      if (!result) return null;

      return {
        id: result.id,
        workflow_id: result.workflow_id,
        tenant_id: result.tenant_id,
        session_id: result.session_id,
        status: result.status,
        started_at: result.started_at,
        last_updated_at: result.last_updated_at,
        completed_at: result.completed_at,
        step_states: JSON.parse(result.step_states),
        step_results: JSON.parse(result.step_results),
        error: result.error,
        retry_count: result.retry_count,
      };
    },

    async getExecutionHistory(
      workflow_id: string,
      tenant_id: string,
      limit: number,
      env: any
    ): Promise<WorkflowExecution[]> {
      const results = await env.D1.prepare(
        `
        SELECT * FROM workflow_executions
        WHERE workflow_id = ? AND tenant_id = ?
        ORDER BY started_at DESC
        LIMIT ?
      `
      )
        .bind(workflow_id, tenant_id, limit)
        .all();

      return (results.results || []).map((row: any) => ({
        id: row.id,
        workflow_id: row.workflow_id,
        tenant_id: row.tenant_id,
        session_id: row.session_id,
        status: row.status,
        started_at: row.started_at,
        last_updated_at: row.last_updated_at,
        completed_at: row.completed_at,
        step_states: JSON.parse(row.step_states),
        step_results: JSON.parse(row.step_results),
        error: row.error,
        retry_count: row.retry_count,
      }));
    },

    async executeStep(execution_id: string, step_id: string, env: any): Promise<any> {
      const execution = await this.getExecution(execution_id, env);
      if (!execution) throw new Error("Execution not found");

      // Mark step as running
      await this.updateStepStatus(execution_id, step_id, "running", undefined, undefined, env);

      return { execution_id, step_id, status: "started" };
    },

    async updateStepStatus(
      execution_id: string,
      step_id: string,
      status: StepStatus,
      result?: any,
      error?: string,
      env?: any
    ): Promise<void> {
      const execution = await this.getExecution(execution_id, env);
      if (!execution) return;

      const stepStates = { ...execution.step_states, [step_id]: status };
      const stepResults = { ...execution.step_results };

      if (result) {
        stepResults[step_id] = result;
      }

      let execStatus = execution.status;
      if (status === "failed" && execution.status === "running") {
        execStatus = "failed";
      }

      await env.D1.prepare(
        `
        UPDATE workflow_executions
        SET step_states = ?, step_results = ?, status = ?, error = ?, last_updated_at = ?
        WHERE id = ?
      `
      )
        .bind(
          JSON.stringify(stepStates),
          JSON.stringify(stepResults),
          execStatus,
          error || null,
          new Date().toISOString(),
          execution_id
        )
        .run();
    },

    async updateExecutionContext(
      execution_id: string,
      context: Record<string, any>,
      env: any
    ): Promise<void> {
      await env.D1.prepare(
        `
        UPDATE execution_context SET context_data = ?, updated_at = ?
        WHERE execution_id = ?
      `
      )
        .bind(JSON.stringify(context), new Date().toISOString(), execution_id)
        .run();
    },

    async getExecutionContext(execution_id: string, env: any): Promise<Record<string, any>> {
      const result = await env.D1.prepare(
        `
        SELECT context_data FROM execution_context WHERE execution_id = ?
      `
      )
        .bind(execution_id)
        .first();

      return result ? JSON.parse(result.context_data) : {};
    },
  };
}
