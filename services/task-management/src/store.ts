/**
 * Task Management MCP — D1-backed scheduled task store.
 *
 * Provides CRUD operations for the scheduled_tasks table and
 * append-only execution log in task_execution_log.
 *
 * ARCHITECTURAL PRINCIPLE:
 *   All task state changes go through Spine Fabric (via Pipeline).
 *   D1 is the edge cache, not the canonical store.
 *
 * Supports four execution models:
 *   - cron:       time-based schedule (Scheduler DO alarm)
 *   - interval:   fixed interval (Scheduler DO alarm)
 *   - event:      signal-based (Signal Engine subscription)
 *   - conditional: capability-gated (evaluate → run if truthy)
 *   - continuous: poll-based (Scheduler DO runs at fixed interval)
 */

import type {
  ScheduledTask,
  CreateTaskInput,
  UpdateTaskInput,
  TaskListOptions,
  TaskExecutionLogEntry,
  TemplateCategory,
} from "./types";
import { writeTaskViaPipeline, emitTaskEvent } from "./spine-fabric-integration";

// ─── Store ───────────────────────────────────────────────────────────────────

export class TaskStore {
  constructor(
    private db: D1Database,
    private pipeline?: Fetcher // MANDATORY for canonical writes
  ) {}

  // ── CRUD ───────────────────────────────────────────────────────────────────

  async create(input: CreateTaskInput): Promise<ScheduledTask> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    // MANDATORY: Route through Pipeline for canonical Spine write
    if (this.pipeline) {
      const spineTask = await writeTaskViaPipeline(this.pipeline, {
        tenant_id: input.tenantId,
        task_id: id,
        name: input.name,
        trigger_type: input.triggerType || "cron",
        schedule: input.schedule,
        event_pattern: input.eventPattern,
        capability: input.capability,
        input_json: JSON.stringify(input.input || {}),
        governance_policy: input.governancePolicy || "auto-approve",
        status: "idle",
        enabled: true,
      });

      console.log(`[TaskStore] Task written to Spine Fabric: ${spineTask.canonical_id}`);
    } else {
      console.warn("[TaskStore] Pipeline not available, using direct D1 write (deprecated)");
    }

    // Also write to D1 as edge cache
    await this.db
      .prepare(
        `INSERT INTO scheduled_tasks (
          id, name, tenant_id, workspace_id, owner_id,
          trigger_type, schedule, event_pattern, event_filter,
          condition_json, poll_interval_seconds, template_id, category,
          capability, input_json, governance_policy,
          retry_policy_json, timeout_seconds,
          enabled, status,
          total_runs, total_errors,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        input.name,
        input.tenantId,
        input.workspaceId || null,
        input.ownerId,
        input.triggerType || "cron",
        input.schedule || null,
        input.eventPattern || null,
        input.eventFilter ? JSON.stringify(input.eventFilter) : null,
        input.conditionJson ? JSON.stringify(input.conditionJson) : null,
        input.pollIntervalSeconds || null,
        input.templateId || null,
        input.category || null,
        input.capability,
        JSON.stringify(input.input || {}),
        input.governancePolicy || "auto-approve",
        JSON.stringify(
          input.retryPolicy || { maxRetries: 3, backoff: "exponential", initialDelayMs: 5000 }
        ),
        input.timeoutSeconds || 300,
        1,
        "idle",
        0,
        0,
        now,
        now
      )
      .run();

    return TaskStore.rowToTask({
      id,
      name: input.name,
      tenant_id: input.tenantId,
      workspace_id: input.workspaceId || null,
      owner_id: input.ownerId,
      trigger_type: input.triggerType || "cron",
      schedule: input.schedule || null,
      event_pattern: input.eventPattern || null,
      event_filter: input.eventFilter ? JSON.stringify(input.eventFilter) : null,
      condition_json: input.conditionJson ? JSON.stringify(input.conditionJson) : null,
      poll_interval_seconds: input.pollIntervalSeconds || null,
      template_id: input.templateId || null,
      category: input.category || null,
      capability: input.capability,
      input_json: JSON.stringify(input.input || {}),
      governance_policy: input.governancePolicy || "auto-approve",
      retry_policy_json: JSON.stringify(
        input.retryPolicy || { maxRetries: 3, backoff: "exponential", initialDelayMs: 5000 }
      ),
      timeout_seconds: input.timeoutSeconds || 300,
      enabled: 1,
      status: "idle",
      total_runs: 0,
      total_errors: 0,
      created_at: now,
      updated_at: now,
    });
  }

  async get(id: string): Promise<ScheduledTask | null> {
    const row = await this.db
      .prepare("SELECT * FROM scheduled_tasks WHERE id = ?")
      .bind(id)
      .first();
    return row ? TaskStore.rowToTask(row) : null;
  }

  async list(options: TaskListOptions): Promise<{ tasks: ScheduledTask[]; total: number }> {
    const {
      tenantId,
      triggerType,
      enabled,
      status,
      capability,
      ownerId,
      templateId,
      limit = 50,
      offset = 0,
    } = options;

    let category = options.category;

    const conditions: string[] = [];
    const params: unknown[] = [];

    conditions.push("tenant_id = ?");
    params.push(tenantId);

    if (triggerType !== undefined) {
      conditions.push("trigger_type = ?");
      params.push(triggerType);
    }
    if (enabled !== undefined) {
      conditions.push("enabled = ?");
      params.push(enabled ? 1 : 0);
    }
    if (status !== undefined) {
      conditions.push("status = ?");
      params.push(status);
    }
    if (capability !== undefined) {
      conditions.push("capability = ?");
      params.push(capability);
    }
    if (ownerId !== undefined) {
      conditions.push("owner_id = ?");
      params.push(ownerId);
    }
    if (templateId !== undefined) {
      conditions.push("template_id = ?");
      params.push(templateId);
    }
    if (category !== undefined) {
      conditions.push("category = ?");
      params.push(category);
    }

    const where = conditions.join(" AND ");

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) as count FROM scheduled_tasks WHERE ${where}`)
      .bind(...params)
      .first<{ count: number }>();

    const rows = await this.db
      .prepare(
        `SELECT * FROM scheduled_tasks WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`
      )
      .bind(...params, limit, offset)
      .all();

    return {
      tasks: (rows.results || []).map((r: any) => TaskStore.rowToTask(r)),
      total: countRow?.count || 0,
    };
  }

  async update(id: string, input: UpdateTaskInput): Promise<ScheduledTask | null> {
    const existing = await this.get(id);
    if (!existing) return null;

    const sets: string[] = [];
    const params: unknown[] = [];

    const fields: [string, keyof UpdateTaskInput][] = [
      ["name", "name"],
      ["workspace_id", "workspaceId"],
      ["owner_id", "ownerId"],
      ["trigger_type", "triggerType"],
      ["schedule", "schedule"],
      ["event_pattern", "eventPattern"],
      ["category", "category"],
      ["capability", "capability"],
      ["governance_policy", "governancePolicy"],
      ["timeout_seconds", "timeoutSeconds"],
      ["enabled", "enabled"],
      ["status", "status"],
    ];

    for (const [col, key] of fields) {
      if (input[key as keyof UpdateTaskInput] !== undefined) {
        sets.push(`${col} = ?`);
        params.push(input[key as keyof UpdateTaskInput]);
      }
    }

    if (input.input !== undefined) {
      sets.push("input_json = ?");
      params.push(JSON.stringify(input.input));
    }

    if (input.eventFilter !== undefined) {
      sets.push("event_filter = ?");
      params.push(input.eventFilter ? JSON.stringify(input.eventFilter) : null);
    }

    if (input.retryPolicy !== undefined) {
      sets.push("retry_policy_json = ?");
      params.push(JSON.stringify(input.retryPolicy));
    }

    if (sets.length === 0) return existing;

    sets.push("updated_at = ?");
    params.push(new Date().toISOString());
    params.push(id);

    await this.db
      .prepare(`UPDATE scheduled_tasks SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...params)
      .run();

    return this.get(id);
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.db.prepare("DELETE FROM scheduled_tasks WHERE id = ?").bind(id).run();
    return (result.meta?.changes ?? 0) > 0;
  }

  // ── Lifecycle transitions ─────────────────────────────────────────────────

  async pause(id: string): Promise<ScheduledTask | null> {
    await this.db
      .prepare(
        "UPDATE scheduled_tasks SET enabled = 0, status = 'paused', updated_at = ? WHERE id = ?"
      )
      .bind(new Date().toISOString(), id)
      .run();
    return this.get(id);
  }

  async resume(id: string): Promise<ScheduledTask | null> {
    await this.db
      .prepare(
        "UPDATE scheduled_tasks SET enabled = 1, status = 'idle', updated_at = ? WHERE id = ?"
      )
      .bind(new Date().toISOString(), id)
      .run();
    return this.get(id);
  }

  // ── Runtime state mutators ────────────────────────────────────────────────
  // MANDATORY: All lifecycle transitions emit events to Spine Fabric

  async markRunning(id: string, tenantId: string): Promise<void> {
    const now = new Date().toISOString();

    // Update D1 (edge cache)
    await this.db
      .prepare(
        "UPDATE scheduled_tasks SET status = 'running', last_run_at = ?, total_runs = total_runs + 1, updated_at = ? WHERE id = ?"
      )
      .bind(now, now, id)
      .run();

    // Emit event to Spine Fabric
    if (this.pipeline) {
      try {
        await emitTaskEvent(this.pipeline, {
          tenant_id: tenantId,
          task_id: id,
          event_type: "work_started",
          status: "running",
          started_at: now,
        });
        console.log(`[TaskStore] Emitted work_started event to Spine: ${id}`);
      } catch (err: any) {
        console.error(`[TaskStore] Failed to emit event to Spine: ${err.message}`);
      }
    }
  }

  async markCompleted(id: string, tenantId: string): Promise<void> {
    const now = new Date().toISOString();

    // Update D1 (edge cache)
    await this.db
      .prepare(
        "UPDATE scheduled_tasks SET status = 'idle', last_run_status = 'success', updated_at = ? WHERE id = ?"
      )
      .bind(now, id)
      .run();

    // Emit event to Spine Fabric
    if (this.pipeline) {
      try {
        await emitTaskEvent(this.pipeline, {
          tenant_id: tenantId,
          task_id: id,
          event_type: "work_completed",
          status: "idle",
          completed_at: now,
        });
        console.log(`[TaskStore] Emitted work_completed event to Spine: ${id}`);
      } catch (err: any) {
        console.error(`[TaskStore] Failed to emit event to Spine: ${err.message}`);
      }
    }
  }

  async markFailed(id: string, tenantId: string, error: string): Promise<void> {
    const now = new Date().toISOString();

    // Update D1 (edge cache)
    await this.db
      .prepare(
        "UPDATE scheduled_tasks SET status = 'failed', last_run_status = 'failed', total_errors = total_errors + 1, last_error = ?, updated_at = ? WHERE id = ?"
      )
      .bind(error, now, id)
      .run();

    // Emit event to Spine Fabric
    if (this.pipeline) {
      try {
        await emitTaskEvent(this.pipeline, {
          tenant_id: tenantId,
          task_id: id,
          event_type: "work_failed",
          status: "failed",
          error_message: error,
        });
        console.log(`[TaskStore] Emitted work_failed event to Spine: ${id}`);
      } catch (err: any) {
        console.error(`[TaskStore] Failed to emit event to Spine: ${err.message}`);
      }
    }
  }

  async setNextRun(id: string, nextRunAt: string | null): Promise<void> {
    await this.db
      .prepare("UPDATE scheduled_tasks SET next_run_at = ?, updated_at = ? WHERE id = ?")
      .bind(nextRunAt, new Date().toISOString(), id)
      .run();
  }

  async retry(id: string): Promise<ScheduledTask | null> {
    const existing = await this.get(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE scheduled_tasks
         SET status = 'idle', enabled = 1, last_run_status = NULL, last_error = NULL,
             updated_at = ?
         WHERE id = ?`
      )
      .bind(now, id)
      .run();
    return this.get(id);
  }

  async cancel(id: string): Promise<ScheduledTask | null> {
    const existing = await this.get(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE scheduled_tasks
         SET status = 'paused', enabled = 0, last_run_status = NULL,
             updated_at = ?
         WHERE id = ?`
      )
      .bind(now, id)
      .run();
    return this.get(id);
  }

  async setDeadLetterReason(id: string, reason: string): Promise<void> {
    await this.db
      .prepare("UPDATE scheduled_tasks SET dead_letter_reason = ?, updated_at = ? WHERE id = ?")
      .bind(reason, new Date().toISOString(), id)
      .run();
  }

  // ── Execution log ─────────────────────────────────────────────────────────

  async logExecution(entry: Omit<TaskExecutionLogEntry, "id" | "createdAt">): Promise<void> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await this.db
      .prepare(
        `INSERT INTO task_execution_log (
          id, task_id, tenant_id, status, trigger,
          input_snapshot, result_snapshot,
          started_at, completed_at, duration_ms,
          error_message, retry_attempt, correlation_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        entry.taskId,
        entry.tenantId,
        entry.status,
        entry.trigger,
        entry.inputSnapshot !== undefined ? JSON.stringify(entry.inputSnapshot) : null,
        entry.resultSnapshot !== undefined ? JSON.stringify(entry.resultSnapshot) : null,
        entry.startedAt,
        entry.completedAt || null,
        entry.durationMs || null,
        entry.errorMessage || null,
        entry.retryAttempt || 0,
        entry.correlationId || null,
        now
      )
      .run();
  }

  async getExecutionHistory(
    taskId: string,
    options: { limit?: number; offset?: number } = {}
  ): Promise<{ entries: TaskExecutionLogEntry[]; total: number }> {
    const { limit = 50, offset = 0 } = options;

    const countRow = await this.db
      .prepare("SELECT COUNT(*) as count FROM task_execution_log WHERE task_id = ?")
      .bind(taskId)
      .first<{ count: number }>();

    const rows = await this.db
      .prepare(
        "SELECT * FROM task_execution_log WHERE task_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?"
      )
      .bind(taskId, limit, offset)
      .all();

    return {
      entries: (rows.results || []).map((r: any) => this.rowToLogEntry(r)),
      total: countRow?.count || 0,
    };
  }

  async getExecutionLogs(
    taskId: string,
    options: { status?: string; trigger?: string; limit?: number; offset?: number } = {}
  ): Promise<{ entries: TaskExecutionLogEntry[]; total: number }> {
    const { status, trigger, limit = 50, offset = 0 } = options;

    const conditions: string[] = ["task_id = ?"];
    const params: unknown[] = [taskId];
    if (status) {
      conditions.push("status = ?");
      params.push(status);
    }
    if (trigger) {
      conditions.push("trigger = ?");
      params.push(trigger);
    }
    const where = conditions.join(" AND ");

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) as count FROM task_execution_log WHERE ${where}`)
      .bind(...params)
      .first<{ count: number }>();

    const rows = await this.db
      .prepare(
        `SELECT * FROM task_execution_log WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`
      )
      .bind(...params, limit, offset)
      .all();

    return {
      entries: (rows.results || []).map((r: any) => this.rowToLogEntry(r)),
      total: countRow?.count || 0,
    };
  }

  // ── Scheduler helpers ─────────────────────────────────────────────────────

  /** Get all enabled tasks due for execution (next_run_at <= now or null). */
  async getDueTasks(limit: number = 50): Promise<ScheduledTask[]> {
    const now = new Date().toISOString();
    const rows = await this.db
      .prepare(
        `SELECT * FROM scheduled_tasks
         WHERE enabled = 1
           AND status = 'idle'
           AND trigger_type IN ('cron', 'interval', 'continuous', 'conditional')
           AND (next_run_at IS NULL OR next_run_at <= ?)
         ORDER BY next_run_at ASC
         LIMIT ?`
      )
      .bind(now, limit)
      .all();

    return (rows.results || []).map((r: any) => TaskStore.rowToTask(r));
  }

  async getDeadLetterTasks(
    options: { tenantId?: string; limit?: number; offset?: number } = {}
  ): Promise<ScheduledTask[]> {
    const { tenantId, limit = 50, offset = 0 } = options;
    const conditions: string[] = ["status = 'paused'", "last_run_status = 'failed'"];
    const params: unknown[] = [];

    if (tenantId) {
      conditions.push("tenant_id = ?");
      params.push(tenantId);
    }

    const where = conditions.join(" AND ");
    const rows = await this.db
      .prepare(
        `SELECT * FROM scheduled_tasks WHERE ${where} ORDER BY updated_at DESC LIMIT ? OFFSET ?`
      )
      .bind(...params, limit, offset)
      .all();

    return (rows.results || []).map((r: any) => TaskStore.rowToTask(r));
  }

  async countDeadLetterTasks(tenantId?: string): Promise<number> {
    const conditions: string[] = ["status = 'paused'", "last_run_status = 'failed'"];
    const params: unknown[] = [];

    if (tenantId) {
      conditions.push("tenant_id = ?");
      params.push(tenantId);
    }

    const where = conditions.join(" AND ");
    const row = await this.db
      .prepare(`SELECT COUNT(*) as count FROM scheduled_tasks WHERE ${where}`)
      .bind(...params)
      .first<{ count: number }>();

    return row?.count || 0;
  }

  // ── Row mapping ───────────────────────────────────────────────────────────

  static rowToTask(row: any): ScheduledTask {
    return {
      id: row.id as string,
      name: row.name as string,
      tenantId: row.tenant_id as string,
      workspaceId: row.workspace_id as string | null,
      ownerId: row.owner_id as string,
      triggerType: row.trigger_type as "cron" | "interval" | "event" | "conditional" | "continuous",
      schedule: row.schedule as string | null,
      eventPattern: row.event_pattern as string | null,
      eventFilter: row.event_filter ? JSON.parse(row.event_filter) : null,
      conditionJson: row.condition_json ? JSON.parse(row.condition_json) : null,
      pollIntervalSeconds: row.poll_interval_seconds as number | null,
      templateId: row.template_id as string | null,
      category: row.category as TemplateCategory | null,
      capability: row.capability as string,
      input: JSON.parse(row.input_json as string),
      governancePolicy: row.governance_policy as string,
      retryPolicy: JSON.parse(row.retry_policy_json as string),
      timeoutSeconds: row.timeout_seconds as number,
      enabled: row.enabled === 1,
      status: row.status as "idle" | "running" | "failed" | "paused",
      lastRunAt: row.last_run_at as string | null,
      nextRunAt: row.next_run_at as string | null,
      lastRunStatus: row.last_run_status as "success" | "failed" | "timeout" | null,
      totalRuns: row.total_runs as number,
      totalErrors: row.total_errors as number,
      lastError: row.last_error as string | null,
      deadLetterReason: row.dead_letter_reason as string | null,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    };
  }

  private rowToLogEntry(row: any): TaskExecutionLogEntry {
    return {
      id: row.id as string,
      taskId: row.task_id as string,
      tenantId: row.tenant_id as string,
      status: row.status as string,
      trigger: row.trigger as string,
      inputSnapshot: row.input_snapshot ? JSON.parse(row.input_snapshot) : null,
      resultSnapshot: row.result_snapshot ? JSON.parse(row.result_snapshot) : null,
      startedAt: row.started_at as string,
      completedAt: row.completed_at as string | null,
      durationMs: row.duration_ms as number | null,
      errorMessage: row.error_message as string | null,
      retryAttempt: row.retry_attempt as number,
      correlationId: row.correlation_id as string | null,
      createdAt: row.created_at as string,
    };
  }
}
