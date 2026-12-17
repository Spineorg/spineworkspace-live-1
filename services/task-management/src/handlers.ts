/**
 * Task Management MCP — Capability handlers.
 *
 * Dispatches `tasks.*` capability invocations to the appropriate
 * store methods. Each handler receives parsed args and returns a result.
 *
 * Capabilities:
 *   User-facing:  create, get, list, update, delete, pause, resume, runNow, history
 *   Templates:    createFromTemplate, listTemplates
 *   Internal:     getDue, markCompleted, markFailed, dlq
 */

import { z } from "zod";
import { TaskStore } from "./store";
import { getTemplate, listTemplates as getTemplates } from "./templates";
import type { HandlerContext } from "./types";

// ─── Handler signature ───────────────────────────────────────────────────────

type HandlerResult = { success: true; data: unknown } | { success: false; error: string };

type CapabilityHandler = (
  store: TaskStore,
  args: Record<string, unknown>,
  ctx: HandlerContext
) => Promise<HandlerResult>;

// ─── Schema validation ───────────────────────────────────────────────────────

const CreateSchema = z.object({
  name: z.string().min(1),
  tenantId: z.string().min(1),
  workspaceId: z.string().optional(),
  ownerId: z.string().min(1),
  triggerType: z
    .enum(["cron", "interval", "event", "conditional", "continuous"])
    .optional()
    .default("cron"),
  schedule: z.string().optional(),
  eventPattern: z.string().optional(),
  eventFilter: z.any().optional(),
  conditionJson: z.any().optional(),
  pollIntervalSeconds: z.number().int().min(1).optional(),
  capability: z.string().min(1),
  input: z.record(z.string(), z.unknown()).optional().prefault({}),
  governancePolicy: z.string().optional().default("auto-approve"),
  retryPolicy: z
    .object({
      maxRetries: z.number().int().min(0).optional().default(3),
      backoff: z.enum(["exponential", "linear", "fixed"]).optional().default("exponential"),
      initialDelayMs: z.number().int().min(0).optional().default(5000),
      maxDelayMs: z.number().int().optional(),
    })
    .optional()
    .prefault({}),
  timeoutSeconds: z.number().int().min(1).optional().default(300),
  templateId: z.string().optional(),
  category: z.string().optional(),
});

const WatchSchema = CreateSchema.omit({ triggerType: true, schedule: true }).extend({
  eventPattern: z.string().min(1),
});

const UpdateSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  workspaceId: z.string().nullable().optional(),
  ownerId: z.string().optional(),
  triggerType: z.enum(["cron", "interval", "event", "conditional", "continuous"]).optional(),
  schedule: z.string().nullable().optional(),
  eventPattern: z.string().nullable().optional(),
  eventFilter: z.any().nullable().optional(),
  conditionJson: z.any().nullable().optional(),
  pollIntervalSeconds: z.number().int().nullable().optional(),
  capability: z.string().optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  governancePolicy: z.string().optional(),
  retryPolicy: z
    .object({
      maxRetries: z.number().int().min(0),
      backoff: z.enum(["exponential", "linear", "fixed"]),
      initialDelayMs: z.number().int().min(0),
      maxDelayMs: z.number().int().optional(),
    })
    .optional(),
  timeoutSeconds: z.number().int().min(1).optional(),
  category: z.string().optional(),
});

const ListSchema = z.object({
  tenantId: z.string().min(1),
  triggerType: z.string().optional(),
  enabled: z.boolean().optional(),
  status: z.string().optional(),
  capability: z.string().optional(),
  ownerId: z.string().optional(),
  templateId: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

const IdSchema = z.object({
  id: z.string().min(1),
});

const HistorySchema = z.object({
  id: z.string().min(1),
  limit: z.number().int().min(1).max(200).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

const LogsSchema = z.object({
  taskId: z.string().min(1),
  status: z.string().optional(),
  trigger: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

const MetricsSchema = z.object({
  taskId: z.string().min(1),
});

const DLQSchema = z.object({
  tenantId: z.string().min(1),
  limit: z.number().int().min(1).max(200).optional().default(50),
  offset: z.number().int().min(0).optional().default(0),
});

const RunNowSchema = z.object({
  id: z.string().min(1),
  correlationId: z.string().optional(),
});

const ScheduleSchema = z.object({
  id: z.string().min(1),
  schedule: z.string().min(1),
  triggerType: z.enum(["cron", "interval"]).optional().default("cron"),
});

const CreateFromTemplateSchema = z.object({
  templateId: z.string().min(1),
  tenantId: z.string().min(1),
  workspaceId: z.string().optional(),
  ownerId: z.string().min(1),
  overrides: z.record(z.string(), z.unknown()).optional().prefault({}),
});

const ListTemplatesSchema = z.object({
  category: z.string().optional(),
});

// ─── Handler implementations ────────────────────────────────────────────────

const handlers: Record<string, CapabilityHandler> = {
  // ── CRUD ────────────────────────────────────────────────────────────────

  async "tasks.create"(store, args, _ctx) {
    const parsed = CreateSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.create(parsed.data);
    return { success: true, data: task };
  },

  async "tasks.watch"(store, args, _ctx) {
    const parsed = WatchSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.create({ ...parsed.data, triggerType: "event" });
    return { success: true, data: task };
  },

  async "tasks.get"(store, args, _ctx) {
    const parsed = IdSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.get(parsed.data.id);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    return { success: true, data: task };
  },

  async "tasks.list"(store, args, _ctx) {
    const parsed = ListSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const result = await store.list(parsed.data);
    return { success: true, data: result };
  },

  async "tasks.update"(store, args, _ctx) {
    const parsed = UpdateSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const { id, ...fields } = parsed.data;
    const task = await store.update(id, fields);
    if (!task) {
      return { success: false, error: `Task "${id}" not found` };
    }
    return { success: true, data: task };
  },

  async "tasks.schedule"(store, args, _ctx) {
    const parsed = ScheduleSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.get(parsed.data.id);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    const updated = await store.update(parsed.data.id, {
      schedule: parsed.data.schedule,
      triggerType: parsed.data.triggerType,
      enabled: true,
      status: "idle",
    });
    return { success: true, data: updated };
  },

  async "tasks.delete"(store, args, _ctx) {
    const parsed = IdSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const deleted = await store.delete(parsed.data.id);
    if (!deleted) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    return { success: true, data: { deleted: true } };
  },

  // ── Lifecycle ───────────────────────────────────────────────────────────

  async "tasks.pause"(store, args, _ctx) {
    const parsed = IdSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.pause(parsed.data.id);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    return { success: true, data: task };
  },

  async "tasks.resume"(store, args, _ctx) {
    const parsed = IdSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.resume(parsed.data.id);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    return { success: true, data: task };
  },

  // ── Execution ───────────────────────────────────────────────────────────

  async "tasks.run"(store, args, _ctx) {
    const parsed = RunNowSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.get(parsed.data.id);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    await store.markRunning(parsed.data.id, task.tenantId);
    await store.logExecution({
      taskId: parsed.data.id,
      tenantId: task.tenantId,
      status: "running",
      trigger: "manual",
      inputSnapshot: task.input,
      resultSnapshot: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
      durationMs: null,
      errorMessage: null,
      retryAttempt: 0,
      correlationId: parsed.data.correlationId || null,
    });
    return { success: true, data: { taskId: parsed.data.id, status: "queued" } };
  },

  async "tasks.runNow"(store, args, _ctx) {
    const parsed = RunNowSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.get(parsed.data.id);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    await store.markRunning(parsed.data.id, task.tenantId);
    await store.logExecution({
      taskId: parsed.data.id,
      tenantId: task.tenantId,
      status: "running",
      trigger: "manual",
      inputSnapshot: task.input,
      resultSnapshot: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
      durationMs: null,
      errorMessage: null,
      retryAttempt: 0,
      correlationId: parsed.data.correlationId || null,
    });
    return { success: true, data: { taskId: parsed.data.id, status: "queued" } };
  },

  // ── History ─────────────────────────────────────────────────────────────

  async "tasks.history"(store, args, _ctx) {
    const parsed = HistorySchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const result = await store.getExecutionHistory(parsed.data.id, {
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
    return { success: true, data: result };
  },

  // ── Templates ───────────────────────────────────────────────────────────

  async "tasks.createFromTemplate"(store, args, _ctx) {
    const parsed = CreateFromTemplateSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }

    const template = getTemplate(parsed.data.templateId);
    if (!template) {
      return { success: false, error: `Template "${parsed.data.templateId}" not found` };
    }

    // Merge template defaults with caller overrides
    const overrides = parsed.data.overrides as Record<string, unknown>;
    const input = { ...template.input, ...((overrides.input as Record<string, unknown>) || {}) };
    const task = await store.create({
      name: (overrides.name as string) || template.name,
      tenantId: parsed.data.tenantId,
      workspaceId: (overrides.workspaceId as string) || parsed.data.workspaceId,
      ownerId: parsed.data.ownerId,
      triggerType: (overrides.triggerType as any) || template.triggerType,
      schedule: (overrides.schedule as string) || template.schedule || undefined,
      eventPattern: (overrides.eventPattern as string) || template.eventPattern || undefined,
      conditionJson: overrides.conditionJson || template.conditionJson || undefined,
      capability: template.capability,
      input,
      governancePolicy: (overrides.governancePolicy as string) || template.governancePolicy,
      retryPolicy: (overrides.retryPolicy as any) || template.retryPolicy,
      timeoutSeconds: (overrides.timeoutSeconds as number) || template.timeoutSeconds,
      templateId: template.id,
    });

    return { success: true, data: task };
  },

  async "tasks.listTemplates"(_store, args, _ctx) {
    const parsed = ListTemplatesSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const templates = getTemplates(parsed.data.category);
    return { success: true, data: { templates } };
  },

  // ── Scheduler support (internal) ────────────────────────────────────────

  async "tasks.getDue"(store, _args, _ctx) {
    const tasks = await store.getDueTasks();
    return { success: true, data: { tasks } };
  },

  async "tasks.markCompleted"(store, args, _ctx) {
    const parsed = IdSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.get(parsed.data.id);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    await store.markCompleted(parsed.data.id, task.tenantId);
    return { success: true, data: { completed: true } };
  },

  async "tasks.markFailed"(store, args, _ctx) {
    const parsed = z.object({ id: z.string().min(1), error: z.string() }).safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.get(parsed.data.id);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    await store.markFailed(parsed.data.id, task.tenantId, parsed.data.error);
    return { success: true, data: { failed: true } };
  },

  async "tasks.retry"(store, args, _ctx) {
    const parsed = IdSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.retry(parsed.data.id);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    return { success: true, data: task };
  },

  async "tasks.dlq"(store, args, _ctx) {
    const parsed = DLQSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const { tenantId, limit, offset } = parsed.data;
    const entries = await store.getDeadLetterTasks({ tenantId, limit, offset });
    const total = await store.countDeadLetterTasks(tenantId);
    return {
      success: true,
      data: {
        entries,
        total,
      },
    };
  },

  async "tasks.cancel"(store, args, _ctx) {
    const parsed = IdSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.cancel(parsed.data.id);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.id}" not found` };
    }
    return { success: true, data: task };
  },

  async "tasks.logs"(store, args, _ctx) {
    const parsed = LogsSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const { taskId, status, trigger, limit, offset } = parsed.data;
    const result = await store.getExecutionLogs(taskId, {
      status,
      trigger,
      limit,
      offset,
    });
    return { success: true, data: result };
  },

  async "tasks.metrics"(store, args, _ctx) {
    const parsed = MetricsSchema.safeParse(args);
    if (!parsed.success) {
      return { success: false, error: `Validation error: ${parsed.error.message}` };
    }
    const task = await store.get(parsed.data.taskId);
    if (!task) {
      return { success: false, error: `Task "${parsed.data.taskId}" not found` };
    }
    const historyResult = await store.getExecutionHistory(parsed.data.taskId, {
      limit: 100,
      offset: 0,
    });
    const entries = historyResult.entries;
    const totalRuns = entries.length;
    const successRuns = entries.filter((e) => e.status === "completed").length;
    const failedRuns = entries.filter((e) => e.status === "failed").length;
    const timeoutRuns = entries.filter((e) => e.status === "timeout").length;
    const avgDuration =
      entries.filter((e) => e.durationMs != null).reduce((s, e) => s + (e.durationMs || 0), 0) /
        Math.max(1, entries.filter((e) => e.durationMs != null).length) || 0;
    const errorRate = totalRuns > 0 ? failedRuns / totalRuns : 0;
    const lastRun = entries[0] || null;

    return {
      success: true,
      data: {
        taskId: task.id,
        name: task.name,
        totalRuns,
        successRuns,
        failedRuns,
        timeoutRuns,
        errorRate,
        avgDurationMs: Math.round(avgDuration),
        lastRunStatus: task.lastRunStatus,
        lastRunAt: task.lastRunAt,
        nextRunAt: task.nextRunAt,
        lastError: task.lastError,
        recentErrorRate: lastRun ? (lastRun.durationMs && lastRun.status === "failed" ? 1 : 0) : 0,
      },
    };
  },
};

// ─── Dispatch ────────────────────────────────────────────────────────────────

export function getHandler(capability: string): CapabilityHandler | undefined {
  return handlers[capability];
}

export function listCapabilities(): string[] {
  return Object.keys(handlers).sort();
}
