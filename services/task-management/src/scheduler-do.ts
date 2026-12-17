/**
 * Task Management — Scheduler Durable Object.
 *
 * Responsibilities:
 *   1. Time-based: listens to alarm() for next_run_at ticks, marks tasks Running.
 *   2. Event-based: receives signals from Signal Engine via fetch("/enqueue").
 *   3. Retry: exponential/linear/fixed backoff on failure, delegates to MCP Pool.
 *   4. Dead Letter Queue: after maxRetries, routes failed tasks to DLQ.
 *
 * The Scheduler DO does NOT execute task capabilities itself — it forwards
 * through the MCP Pool (`/invoke`) to the Task Management MCP and the
 * actually-meaningful capability worker.
 */

import { DurableObject } from "cloudflare:workers";
import { TaskStore } from "./store";
import type { ScheduledTask, AlarmPayload } from "./types";
import { nextCronRun } from "./cron";
import {
  enqueueTaskAlarm,
  popDueTaskAlarms,
  requiresGovernedSchedulePreparation,
  resolveScheduledTaskWorkId,
} from "./scheduler-queue";

// =============================================================================
// ENV
// =============================================================================

interface Bindings {
  TASK_DB: D1Database;
  TASK_QUEUE: Queue;
  DLQ: Queue;
  MCP_POOL: Fetcher;
  GOVERN?: Fetcher;
  /**
   * Opt-in shared secret for the MCP Pool's bearer guard. When set, Pool-bound
   * fetches forward `Authorization: Bearer <key>`; when unset, no header is
   * sent. Provisioned via `wrangler secret put MCP_POOL_API_KEY`.
   */
  MCP_POOL_API_KEY?: string;
  TASK_SERVICE_PRINCIPAL_ID?: string;
  TASK_MANAGEMENT: Fetcher;
  ENVIRONMENT: string;
}

interface Env extends Bindings {
  SCHEDULER: DurableObjectNamespace<SchedulerDO>;
}

// =============================================================================
// SCHEDULER DO
// =============================================================================

export class SchedulerDO extends DurableObject<Env, {}> {
  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env);
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────

  /**
   * Alarm fires when one or more previously scheduled tasks are due.
   * Uses a durable ordered queue ("alarm:queue") so concurrent schedules never
   * overwrite each other's alarms, while maintaining backwards compatibility
   * with legacy single-item "alarm:payload" entries.
   */
  async alarm({ retryCount = 0 }: { retryCount?: number } = {}): Promise<void> {
    const storedQueue = (await this.ctx.storage.get<AlarmPayload[]>("alarm:queue")) ?? [];
    const legacyPayload = await this.ctx.storage.get<AlarmPayload>("alarm:payload");
    const mergedQueue =
      legacyPayload && !storedQueue.some((item) => item.taskId === legacyPayload.taskId)
        ? [...storedQueue, legacyPayload]
        : storedQueue;

    if (mergedQueue.length === 0) {
      console.warn("[SchedulerDO] Alarm fired without queued tasks — clearing alarm");
      return;
    }

    const { due, remaining, nextAlarmMs } = popDueTaskAlarms(mergedQueue, Date.now());
    await this.ctx.storage.put("alarm:queue", remaining);
    if (remaining.length > 0) {
      await this.ctx.storage.put("alarm:payload", remaining[0]);
      if (nextAlarmMs !== null) {
        this.stateAlarm(Math.max(1, nextAlarmMs));
      }
    } else {
      await this.ctx.storage.delete("alarm:payload");
    }

    for (const payload of due) {
      const effectiveRetry = payload.retryCount ?? retryCount;
      console.log(`[SchedulerDO] Alarm fired task=${payload.taskId} retry=${effectiveRetry}`);

      const task = await this.getTask(payload.taskId);
      if (!task) {
        console.warn(`[SchedulerDO] Task not found: ${payload.taskId}`);
        continue;
      }

      if (!task.enabled || task.status === "paused") {
        console.log(`[SchedulerDO] Task ${task.id} disabled/paused, skipping`);
        continue;
      }

      await this.dispatchTask(task, effectiveRetry);
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    switch (url.pathname) {
      case "/enqueue":
        return this.handleEnqueue(request);
      case "/health":
        return new Response(JSON.stringify({ status: "ok", doId: this.ctx.id }), {
          headers: { "Content-Type": "application/json" },
        });
      default:
        return new Response("Not Found", { status: 404 });
    }
  }

  // ── Event-based / manual enqueue ─────────────────────────────────────────

  private async handleEnqueue(request: Request): Promise<Response> {
    try {
      const body = await request.json<{ taskId: string; trigger?: string; payload?: unknown }>();
      const { taskId, trigger = "event", payload } = body;

      if (!taskId) {
        return new Response(JSON.stringify({ error: "Missing taskId" }), { status: 400 });
      }

      const task = await this.getTask(taskId);
      if (!task) {
        return new Response(JSON.stringify({ error: "Task not found" }), { status: 404 });
      }

      if (!task.enabled) {
        return new Response(JSON.stringify({ error: "Task disabled" }), { status: 409 });
      }

      const correlationId = crypto.randomUUID();
      await this.markTaskRunning(task.id);
      await this.logExecution(task, trigger, 0, correlationId, payload);

      // Fire-and-forget dispatch
      this.dispatchTask(task, 0).catch((e) =>
        console.error(`[SchedulerDO] Enqueue dispatch error (${taskId}):`, e)
      );

      return new Response(JSON.stringify({ queued: true, taskId, correlationId }), {
        headers: { "Content-Type": "application/json" },
      });
    } catch (error: any) {
      return new Response(JSON.stringify({ error: error.message }), { status: 500 });
    }
  }

  // ── Core dispatch ────────────────────────────────────────────────────────

  private async dispatchTask(task: ScheduledTask, retryCount: number): Promise<void> {
    const correlationId = crypto.randomUUID();

    await this.markTaskRunning(task.id);
    await this.logExecution(task, "scheduled", retryCount, correlationId);

    try {
      // ── Conditional evaluation ───────────────────────────────────────────
      if (task.triggerType === "conditional" && task.conditionJson) {
        const satisfied = this.evaluateCondition(task.conditionJson, task);
        if (!satisfied) {
          console.log(`[SchedulerDO] Task ${task.id} condition not met, skipping`);
          await this.markTaskCompleted(task.id);
          await this.logExecution(task, "skipped", retryCount, correlationId);
          await this.scheduleNext(task);
          return;
        }
      }

      const result = await this.invokeCapability(task, correlationId);

      await this.markTaskCompleted(task.id);
      await this.logExecution(task, "completed", retryCount, correlationId, result);
      await this.scheduleNext(task);
      await this.dispatchNotification(task, "success");
      console.log(`[SchedulerDO] Task ${task.id} completed successfully`);
    } catch (error: any) {
      const errorMsg = error?.message || "Unknown execution error";
      const maxRetries = task.retryPolicy?.maxRetries ?? 3;

      if (retryCount < maxRetries) {
        const delayMs = this.calculateBackoff(retryCount, task.retryPolicy);
        const scheduledAt = new Date(Date.now() + delayMs).toISOString();
        console.warn(
          `[SchedulerDO] Task ${task.id} failed, retry ${retryCount + 1}/${maxRetries} in ${delayMs}ms: ${errorMsg}`
        );

        await this.enqueueAlarmEntry({
          taskId: task.id,
          scheduledAt,
          retryCount: retryCount + 1,
        });

        await this.markTaskFailed(task.id, `Retry ${retryCount + 1} scheduled: ${errorMsg}`);

        await this.logExecution(task, "failed", retryCount, correlationId, null, errorMsg);
        await this.dispatchNotification(task, "retry", errorMsg);
      } else {
        console.error(`[SchedulerDO] Task ${task.id} exhausted retries: ${errorMsg}`);
        await this.markTaskFailed(task.id, `Max retries exceeded: ${errorMsg}`);
        await this.logExecution(task, "failed", retryCount, correlationId, null, errorMsg);
        await this.routeToDLQ(task, errorMsg);
        await this.dispatchNotification(task, "failed", errorMsg);
      }
    }
  }

  // ── Capability invocation ────────────────────────────────────────────────

  private async invokeCapability(task: ScheduledTask, correlationId: string): Promise<unknown> {
    const workId = resolveScheduledTaskWorkId(task, correlationId);

    // Runtime Invariants 9, 10 & 11: Consequential or approval-gated scheduled
    // capabilities must prepare through Govern with a durable work_id first.
    if (requiresGovernedSchedulePreparation(task) && this.env.GOVERN) {
      const governResp = await this.env.GOVERN.fetch(
        new Request("https://govern.internal/v1/capability/prepare", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenant_id: task.tenantId,
            workspace_id: task.workspaceId ?? "default",
            work_id: workId,
            capability_key: task.capability,
            actor: {
              actor_id: task.ownerId,
              actor_type: "automation",
            },
            payload: {
              ...task.input,
              taskId: task.id,
              correlationId,
              workId,
            },
          }),
        })
      );

      if (governResp.ok) {
        const decision = (await governResp.json()) as {
          approval_state?: string;
          proposal_id?: string;
          decision?: string;
        };
        if (
          decision.approval_state === "approval_required" ||
          decision.decision === "deny" ||
          task.governancePolicy === "require_approval"
        ) {
          return {
            status: decision.decision === "deny" ? "denied_by_governance" : "awaiting_approval",
            workId,
            proposalId: decision.proposal_id ?? `prop_${correlationId.slice(0, 8)}`,
            capability: task.capability,
          };
        }
      }
    }

    // Opt-in: forward the Pool bearer secret only when this worker has it
    // provisioned; the Pool's guard is dormant without its own copy.
    const poolAuth = this.env.MCP_POOL_API_KEY ? `Bearer ${this.env.MCP_POOL_API_KEY}` : undefined;
    const invoke = async (url: string, auth?: string) => {
      const resp = await fetch(url, {
        method: "POST",
        headers: auth
          ? { "Content-Type": "application/json", Authorization: auth }
          : { "Content-Type": "application/json" },
        body: JSON.stringify({
          capability: task.capability,
          args: {
            ...task.input,
            taskId: task.id,
            workId,
            work_id: workId,
            correlationId,
          },
          context: {
            tenantId: task.tenantId,
            userId: task.ownerId,
            workId,
            correlationId,
          },
        }),
        signal: AbortSignal.timeout(task.timeoutSeconds * 1000),
      });

      if (!resp.ok) {
        throw new Error(`Capability invocation HTTP ${resp.status}: ${await resp.text()}`);
      }

      const result = (await resp.json()) as { result?: unknown; error?: string };
      if (result.error) throw new Error(result.error);
      return result.result;
    };

    // Try task-management directly, then MCP pool fallback
    try {
      return await invoke("http://task-management/invoke");
    } catch (e) {
      if (this.env.MCP_POOL) {
        try {
          return await invoke("http://mcp-pool/invoke", poolAuth);
        } catch (e2) {
          throw e2;
        }
      }
      throw e;
    }
  }

  // ── Scheduling ───────────────────────────────────────────────────────────

  private async enqueueAlarmEntry(entry: AlarmPayload): Promise<void> {
    const existingQueue = (await this.ctx.storage.get<AlarmPayload[]>("alarm:queue")) ?? [];
    const { queue, nextAlarmMs } = enqueueTaskAlarm(existingQueue, entry);
    await this.ctx.storage.put("alarm:queue", queue);
    if (queue.length > 0) {
      await this.ctx.storage.put("alarm:payload", queue[0]);
    }
    if (nextAlarmMs !== null) {
      this.stateAlarm(Math.max(Date.now() + 1, nextAlarmMs));
    }
  }

  private async scheduleNext(task: ScheduledTask): Promise<void> {
    if (!task.enabled) return;

    let nextRunAt: string | null = null;

    if (task.triggerType === "cron" && task.schedule) {
      nextRunAt = this.computeNextCronRun(task.schedule).toISOString();
    } else if (task.triggerType === "conditional" && task.schedule) {
      nextRunAt = this.computeNextCronRun(task.schedule).toISOString();
    } else if (task.triggerType === "continuous" && task.pollIntervalSeconds) {
      nextRunAt = new Date(Date.now() + task.pollIntervalSeconds * 1000).toISOString();
    } else if (task.triggerType === "interval" && task.schedule?.startsWith("every ")) {
      const match = task.schedule.match(/every\s+(\d+)(m|h)/);
      if (match) {
        const ms =
          match[2] === "h" ? parseInt(match[1]) * 60 * 60 * 1000 : parseInt(match[1]) * 60 * 1000;
        nextRunAt = new Date(Date.now() + ms).toISOString();
      }
    }

    if (nextRunAt) {
      await this.updateNextRun(task.id, nextRunAt);
      await this.enqueueAlarmEntry({
        taskId: task.id,
        scheduledAt: nextRunAt,
        retryCount: 0,
      });

      console.log(`[SchedulerDO] Task ${task.id} next run at ${nextRunAt}`);
    }
  }

  private stateAlarm(ms: number, _opts?: { retryCount?: number }): void {
    // retryCount is stored in DO storage (alarm:queue), not in setAlarm options
    const setPromise = this.ctx.storage.setAlarm(ms);
    this.ctx.waitUntil(setPromise);
  }

  // ── DLQ ──────────────────────────────────────────────────────────────────

  private async routeToDLQ(task: ScheduledTask, error: string): Promise<void> {
    console.error(`[SchedulerDO] Task ${task.id} sent to DLQ: ${error}`);
    try {
      await this.env.DLQ.send({
        taskId: task.id,
        tenantId: task.tenantId,
        capability: task.capability,
        input: task.input,
        error,
        timestamp: new Date().toISOString(),
      });
      await this.env.TASK_DB.prepare(
        "UPDATE scheduled_tasks SET dead_letter_reason = ?, updated_at = ? WHERE id = ?"
      )
        .bind(error, new Date().toISOString(), task.id)
        .run();
      await this.markTaskCancelled(task.id);
    } catch (err) {
      console.error(`[SchedulerDO] DLQ send failed for ${task.id}:`, err);
    }
  }

  // ── Data access ──────────────────────────────────────────────────────────

  private async getTask(id: string): Promise<ScheduledTask | null> {
    const row = await this.env.TASK_DB.prepare("SELECT * FROM scheduled_tasks WHERE id = ?")
      .bind(id)
      .first<any>();
    if (!row) return null;
    return TaskStore.rowToTask(row);
  }

  private async markTaskRunning(id: string): Promise<void> {
    const now = new Date().toISOString();
    await this.env.TASK_DB.prepare(
      `UPDATE scheduled_tasks SET status = 'running', last_run_at = ?, total_runs = total_runs + 1, updated_at = ? WHERE id = ?`
    )
      .bind(now, now, id)
      .run();
  }

  private async markTaskCompleted(id: string): Promise<void> {
    await this.env.TASK_DB.prepare(
      `UPDATE scheduled_tasks SET status = 'idle', last_run_status = 'success', updated_at = ? WHERE id = ?`
    )
      .bind(new Date().toISOString(), id)
      .run();
  }

  private async markTaskFailed(id: string, error: string): Promise<void> {
    const now = new Date().toISOString();
    await this.env.TASK_DB.prepare(
      `UPDATE scheduled_tasks SET status = 'failed', last_run_status = 'failed', total_errors = total_errors + 1, last_error = ?, updated_at = ? WHERE id = ?`
    )
      .bind(error, now, id)
      .run();
  }

  private async markTaskCancelled(id: string): Promise<void> {
    const now = new Date().toISOString();
    await this.env.TASK_DB.prepare(
      `UPDATE scheduled_tasks SET status = 'paused', enabled = 0, updated_at = ? WHERE id = ?`
    )
      .bind(now, id)
      .run();
  }

  private async updateNextRun(id: string, nextRunAt: string): Promise<void> {
    await this.env.TASK_DB.prepare(
      "UPDATE scheduled_tasks SET next_run_at = ?, updated_at = ? WHERE id = ?"
    )
      .bind(nextRunAt, new Date().toISOString(), id)
      .run();
  }

  private async logExecution(
    task: ScheduledTask,
    status: string,
    retryAttempt: number,
    correlationId: string,
    resultSnapshot?: unknown,
    errorMessage?: string
  ): Promise<void> {
    const id = crypto.randomUUID();
    await this.env.TASK_DB.prepare(
      `INSERT INTO task_execution_log (id, task_id, tenant_id, status, trigger, input_snapshot, result_snapshot, started_at, completed_at, duration_ms, error_message, retry_attempt, correlation_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        task.id,
        task.tenantId,
        status,
        retryAttempt === 0 && status === "scheduled" ? "scheduled" : "manual",
        JSON.stringify(task.input),
        resultSnapshot !== undefined ? JSON.stringify(resultSnapshot) : null,
        new Date().toISOString(),
        status === "scheduled" ? null : new Date().toISOString(),
        status === "scheduled" ? null : 0,
        errorMessage || null,
        retryAttempt,
        correlationId,
        new Date().toISOString()
      )
      .run();
  }

  // ── Utilities ────────────────────────────────────────────────────────────

  private calculateBackoff(
    retryCount: number,
    retryPolicy?: { backoff?: string; initialDelayMs?: number; maxDelayMs?: number }
  ): number {
    const backoff = retryPolicy?.backoff || "exponential";
    const initialDelayMs = retryPolicy?.initialDelayMs || 5000;
    const maxDelayMs = retryPolicy?.maxDelayMs || 60000;

    let delay: number;
    if (backoff === "exponential") {
      delay = initialDelayMs * Math.pow(2, retryCount);
    } else if (backoff === "linear") {
      delay = initialDelayMs * (retryCount + 1);
    } else {
      delay = initialDelayMs;
    }

    return Math.min(delay, maxDelayMs);
  }

  private computeNextCronRun(cronExpr: string): Date {
    return nextCronRun(cronExpr, new Date());
  }

  // ── Condition evaluation ─────────────────────────────────────────────────

  private evaluateCondition(conditionJson: unknown, task: ScheduledTask): boolean {
    if (typeof conditionJson !== "object" || !conditionJson || Array.isArray(conditionJson)) {
      return false;
    }
    const cond = conditionJson as Record<string, unknown>;
    const metric = cond.metric as string;
    const operator = cond.operator as string;
    const threshold = cond.threshold as number;

    const value = this.getNestedValue(task.input, metric);
    if (value === undefined) return false;

    switch (operator) {
      case "gt":
        return (value as number) > threshold;
      case "lt":
        return (value as number) < threshold;
      case "gte":
        return (value as number) >= threshold;
      case "lte":
        return (value as number) <= threshold;
      case "eq":
        return value === threshold;
      default:
        return false;
    }
  }

  private getNestedValue(obj: Record<string, unknown>, path: string): unknown {
    return path
      .split(".")
      .reduce((o: unknown, k: string) => (o as Record<string, unknown>)?.[k], obj);
  }

  // ── Notification dispatch ────────────────────────────────────────────────

  private async dispatchNotification(
    task: ScheduledTask,
    status: string,
    error?: string
  ): Promise<void> {
    if (!this.env.MCP_POOL) return;
    const principalId = (this.env.TASK_SERVICE_PRINCIPAL_ID ?? "").trim();
    if (!principalId || !task.tenantId) {
      console.warn(`[SchedulerDO] skip notify for ${task.id}: bound principal and tenant are required`);
      return;
    }
    try {
      // Opt-in Pool bearer forwarding, same as invokeCapability.
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (this.env.MCP_POOL_API_KEY) {
        headers["Authorization"] = `Bearer ${this.env.MCP_POOL_API_KEY}`;
      }
      await fetch("http://mcp-pool/invoke", {
        method: "POST",
        headers,
        body: JSON.stringify({
          capability: "notifications.dispatch",
          args: {
            taskId: task.id,
            taskName: task.name,
            status,
            error,
            tenantId: task.tenantId,
          },
          context: { tenantId: task.tenantId, userId: principalId },
        }),
        signal: AbortSignal.timeout(5000),
      });
    } catch (e) {
      console.warn(`[SchedulerDO] Notification dispatch failed for ${task.id}:`, e);
    }
  }
}
