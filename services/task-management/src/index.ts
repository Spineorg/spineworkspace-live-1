/**
 * Task Management MCP — Worker Entry Point.
 *
 * Internal MCP server for managing scheduled tasks across the platform.
 * Registered as a pre-wired MCP in the MCP Pool.
 *
 * Capabilities exposed: tasks.*
 *   tasks.create           — Create a new scheduled task
 *   tasks.schedule         — Set schedule on an existing task
 *   tasks.watch            — Register an event-based watch task
 *   tasks.get              — Get task by ID
 *   tasks.list             — List tasks with filters
 *   tasks.update           — Update task fields
 *   tasks.delete           — Delete a task
 *   tasks.pause            — Pause a running/enabled task
 *   tasks.resume           — Resume a paused task
 *   tasks.run              — Trigger immediate execution
 *   tasks.runNow           — Trigger immediate execution (alias for tasks.run)
 *   tasks.history          — Get execution history for a task
 *   tasks.createFromTemplate — Create a task from a predefined template
 *   tasks.listTemplates    — List available task templates
 *   tasks.getDue           — (Scheduler internal) Get tasks due for execution
 *   tasks.markCompleted    — (Scheduler internal) Mark task run completed
 *   tasks.markFailed       — (Scheduler internal) Mark task run failed
 *
 * Execution Model:
 *   The Scheduler DO (Phase 1) polls tasks.getDue and invokes through
 *   the MCP Pool. The Task Management MCP is the registry — it creates,
 *   tracks, and reports on tasks but does not execute them.
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { TaskStore } from "./store";
import { getHandler, listCapabilities } from "./handlers";
import type { HandlerContext } from "./types";

export { SchedulerDO } from "./scheduler-do";

// ─── Bindings ────────────────────────────────────────────────────────────────

export interface Bindings {
  TASK_DB: D1Database;
}

// ─── Build app ───────────────────────────────────────────────────────────────

export function buildApp(bindings: Bindings) {
  const store = new TaskStore(bindings.TASK_DB);
  const app = new Hono<{ Bindings: Bindings }>();

  app.use("*", cors());

  // ── Health ──────────────────────────────────────────────────────────────

  app.get("/health", (c) => c.json({ ok: true, service: "task-management" }));

  // ── Root ────────────────────────────────────────────────────────────────

  app.get("/", (c) =>
    c.json({
      service: "task-management-mcp",
      version: "1.0.0",
      description: "Task Registry — Hermes task management capability provider",
      capabilities: listCapabilities(),
    })
  );

  // ── MCP Pool invoke endpoint ────────────────────────────────────────────
  //
  // Receives capability routing from the MCP Pool.
  // Contract: POST { capability, args, context }
  // Context provides tenantId, userId, correlationId for scoping.

  app.post("/invoke", async (c) => {
    const body = await c.req.json<{
      capability: string;
      args: Record<string, unknown>;
      context?: HandlerContext;
    }>();

    const { capability, args, context } = body;

    if (!capability) {
      return c.json({ error: "Missing 'capability'" }, 400);
    }

    const handler = getHandler(capability);
    if (!handler) {
      return c.json({ error: `Unknown capability: ${capability}` }, 400);
    }

    try {
      const tenantId = (context?.tenantId || "").trim();
      const userId = (context?.userId || "").trim();
      if (!tenantId) {
        return c.json({ error: "No tenant context", code: "TENANT_REQUIRED" }, 403);
      }
      if (!userId) {
        return c.json({ error: "Unauthorized", code: "PRINCIPAL_REQUIRED" }, 401);
      }
      const ctx: HandlerContext = {
        tenantId,
        userId,
        correlationId: context?.correlationId,
      };

      const result = await handler(store, args, ctx);

      if (!result.success) {
        return c.json({ error: (result as { success: false; error: string }).error }, 400);
      }

      return c.json({ result: result.data });
    } catch (err: any) {
      console.error(`[task-management] Handler error (${capability}):`, err);
      return c.json({ error: err.message || "Internal error" }, 500);
    }
  });

  // ── Streamable HTTP MCP transport ───────────────────────────────────────
  // Supports MCP protocol for direct AI tool calling (not Pool-based).

  app.post("/mcp", async (c) => {
    const body = await c.req.json<{
      method: string;
      params?: { name: string; arguments?: unknown };
    }>();
    const { method, params } = body;

    if (method === "tools/list") {
      return c.json({
        tools: listCapabilities().map((name) => ({
          name,
          description: `Task Management: ${name.replace("tasks.", "")}`,
          inputSchema: { type: "object" },
        })),
      });
    }

    if (method === "tools/call") {
      const toolName = params?.name ?? "";
      const handler = getHandler(toolName);
      if (!handler) {
        return c.json({ error: `Unknown tool: ${toolName}` }, 400);
      }
      try {
        const tenantId = String(c.req.header("x-tenant-id") ?? "").trim();
        const userId = String(c.req.header("x-user-id") ?? "").trim();
        if (!tenantId || !userId) {
          return c.json(
            { error: "TENANT_REQUIRED and PRINCIPAL_REQUIRED — machine jobs must bind both" },
            401
          );
        }
        const ctx: HandlerContext = {
          tenantId,
          userId,
        };
        const result = await handler(
          store,
          (params?.arguments as Record<string, unknown>) || {},
          ctx
        );
        if (!result.success) {
          return c.json({ error: (result as { success: false; error: string }).error }, 400);
        }
        return c.json({ result: result.data });
      } catch (err: any) {
        return c.json({ error: err.message }, 400);
      }
    }

    return c.json({ error: "Method not found" }, 404);
  });

  return app;
}

// ─── Default export ──────────────────────────────────────────────────────────

export default {
  fetch(req: Request, env: Bindings) {
    return buildApp(env).fetch(req);
  },
};
