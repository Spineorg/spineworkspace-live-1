/**
 * Hermes — SSE Execution Stream
 *
 * Provides Server-Sent Events for real-time execution status updates.
 * Uses Durable Objects for connection durability and broadcast.
 *
 * Routes:
 *   GET /stream/:taskId  → SSE stream of execution events
 */

import type { StreamEvent, StreamSubscriber, ExecutionTask } from "./types";

export interface StreamEnv {
  STREAM_HUB: DurableObjectNamespace;
  EXECUTION_META?: KVNamespace;
}

/** Scope comes from an owned Govern execution plan, never a public header alone. */
export interface ExecutionStreamScope {
  tenantId: string;
  workspaceId: string;
  executionId: string;
}

function scopeKey(scope: ExecutionStreamScope): string {
  const values = [scope.tenantId, scope.workspaceId, scope.executionId];
  if (
    values.some((value) => typeof value !== "string" || !value.trim() || value !== value.trim())
  ) {
    throw new Error("Execution stream scope is required");
  }
  return values.map(encodeURIComponent).join(":");
}

function streamRequest(scope: ExecutionStreamScope, broadcast = false): string {
  return `http://internal/stream/${encodeURIComponent(scope.executionId)}${broadcast ? "/broadcast" : ""}`;
}

function scopeHeaders(scope: ExecutionStreamScope): Record<string, string> {
  return { "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId };
}

// ─── SSE Response Builder ───────────────────────────────────────────────────

export async function createSSEResponse(
  scope: ExecutionStreamScope,
  env: StreamEnv
): Promise<Response> {
  const id = env.STREAM_HUB.idFromName(`stream:${scopeKey(scope)}`);
  return env.STREAM_HUB.get(id).fetch(
    new Request(streamRequest(scope), {
      headers: { Accept: "text/event-stream", ...scopeHeaders(scope) },
    })
  );
}

// ─── StreamHub Durable Object ───────────────────────────────────────────────

export class StreamHubDO {
  private state: DurableObjectState;
  private env: StreamEnv;
  private subscribers: Map<string, StreamSubscriber> = new Map();
  private heartbeatInterval?: ReturnType<typeof setInterval>;

  constructor(state: DurableObjectState, env: StreamEnv) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    let scope: ExecutionStreamScope;
    try {
      scope = {
        tenantId: request.headers.get("x-tenant-id") ?? "",
        workspaceId: request.headers.get("x-workspace-id") ?? "",
        executionId: decodeURIComponent(parts[1] ?? ""),
      };
      // This private DO only accepts its own immutable tenant/workspace/task
      // scope, including if an internal caller accidentally selects a wrong DO.
      const expectedId = this.env.STREAM_HUB.idFromName(`stream:${scopeKey(scope)}`);
      if (expectedId.toString() !== this.state.id.toString()) {
        return Response.json({ error: "stream_scope_mismatch" }, { status: 403 });
      }
    } catch {
      return Response.json({ error: "execution_stream_scope_required" }, { status: 400 });
    }
    if (parts[0] !== "stream") return new Response("Not found", { status: 404 });

    if (request.method === "GET" && parts.length === 3 && parts[2] === "count") {
      return Response.json({ taskId: scope.executionId, subscribers: this.subscribers.size });
    }
    if (request.method === "GET" && parts.length === 2) {
      return this.handleSubscribe(scope);
    }
    if (request.method === "POST" && parts.length === 3 && parts[2] === "broadcast") {
      const event = (await request.json().catch(() => null)) as StreamEvent | null;
      if (
        !event ||
        event.taskId !== scope.executionId ||
        !["status", "log", "outcome", "error", "heartbeat"].includes(event.event)
      ) {
        return Response.json({ error: "invalid_stream_event" }, { status: 400 });
      }
      await this.broadcast(scope, event);
      return Response.json({ ok: true });
    }

    return new Response("Not found", { status: 404 });
  }

  private async handleSubscribe(scope: ExecutionStreamScope): Promise<Response> {
    const taskId = scope.executionId;
    const encoder = new TextEncoder();
    const { readable, writable } = new TransformStream<string, Uint8Array>({
      transform(chunk, controller) {
        controller.enqueue(encoder.encode(chunk));
      },
    });

    const writer = writable.getWriter();
    const subscriberId = crypto.randomUUID();

    const subscriber: StreamSubscriber = {
      id: subscriberId,
      writable: writer,
      connectedAt: Date.now(),
    };

    this.subscribers.set(subscriberId, subscriber);

    // Start heartbeat if not already running
    if (!this.heartbeatInterval) {
      this.heartbeatInterval = setInterval(() => this.sendHeartbeats(), 30000);
    }

    // Return the readable before writing: awaiting backpressure here deadlocks
    // connection setup because the client cannot read a response not yet returned.
    this.state.waitUntil(
      (async () => {
        await this.sendRaw(subscriber, ":ok\n\n");
        const initialStatus = await this.getCachedStatus(scope);
        if (initialStatus) {
          await this.sendToSubscriber(subscriber, {
            event: "status",
            taskId,
            timestamp: new Date().toISOString(),
            data: initialStatus,
          });
        }
      })()
    );

    // Clean up on disconnect
    this.state.waitUntil(
      (async () => {
        try {
          await writer.closed;
        } catch {
          // Client disconnected
        } finally {
          this.subscribers.delete(subscriberId);
          if (this.subscribers.size === 0 && this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
            this.heartbeatInterval = undefined;
          }
        }
      })()
    );

    return new Response(readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Task-Id": taskId,
      },
    });
  }

  private async broadcast(scope: ExecutionStreamScope, event: StreamEvent): Promise<void> {
    const message = formatSSE(event);
    const promises: Promise<void>[] = [];

    for (const subscriber of this.subscribers.values()) {
      promises.push(this.sendRaw(subscriber, message));
    }

    await Promise.all(promises);

    // Cache latest status in KV for new subscribers
    if (event.event === "status" || event.event === "outcome") {
      await this.cacheStatus(scope, event.data);
    }
  }

  private async sendToSubscriber(subscriber: StreamSubscriber, event: StreamEvent): Promise<void> {
    await this.sendRaw(subscriber, formatSSE(event));
  }

  private async sendRaw(subscriber: StreamSubscriber, message: string): Promise<void> {
    try {
      await subscriber.writable.write(message);
    } catch {
      // Writer closed, will be cleaned up
      this.subscribers.delete(subscriber.id);
    }
  }

  private sendHeartbeats(): void {
    const heartbeat: StreamEvent = {
      event: "heartbeat",
      taskId: "",
      timestamp: new Date().toISOString(),
      data: { ts: Date.now() },
    };

    for (const subscriber of this.subscribers.values()) {
      this.sendRaw(subscriber, formatSSE(heartbeat)).catch(() => {
        /* ignore */
      });
    }
  }

  private async getCachedStatus(scope: ExecutionStreamScope): Promise<unknown | null> {
    if (!this.env.EXECUTION_META) return null;
    try {
      const raw = await this.env.EXECUTION_META.get(`stream-status:${scopeKey(scope)}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  private async cacheStatus(scope: ExecutionStreamScope, data: unknown): Promise<void> {
    if (!this.env.EXECUTION_META) return;
    await this.env.EXECUTION_META.put(`stream-status:${scopeKey(scope)}`, JSON.stringify(data), {
      expirationTtl: 3600,
    });
  }
}

// ─── External Broadcast Helper ──────────────────────────────────────────────

export async function broadcastEvent(
  scope: ExecutionStreamScope,
  event: StreamEvent,
  env: StreamEnv
): Promise<void> {
  const key = scopeKey(scope);
  if (event.taskId !== scope.executionId) throw new Error("Stream event execution scope mismatch");
  const id = env.STREAM_HUB.idFromName(`stream:${key}`);
  const response = await env.STREAM_HUB.get(id).fetch(
    new Request(streamRequest(scope, true), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...scopeHeaders(scope) },
      body: JSON.stringify(event),
    })
  );
  if (!response.ok) throw new Error("Execution stream rejected the event");
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatSSE(event: StreamEvent): string {
  const lines: string[] = [];
  lines.push(`event: ${event.event}`);
  lines.push(`id: ${event.taskId}-${Date.now()}`);
  lines.push(`data: ${JSON.stringify(event.data)}`);
  if (event.timestamp) {
    lines.push(`data: ${JSON.stringify({ _timestamp: event.timestamp })}`);
  }
  lines.push("");
  lines.push("");
  return lines.join("\n");
}

/**
 * Emit a status update for a task.
 * Used by the executor to push real-time updates.
 */
export async function emitStatus(task: ExecutionTask, env: StreamEnv): Promise<void> {
  await broadcastEvent(
    { tenantId: task.tenantId, workspaceId: task.workspaceId, executionId: task.taskId },
    {
      event: "status",
      taskId: task.taskId,
      timestamp: new Date().toISOString(),
      data: {
        taskId: task.taskId,
        actionId: task.actionId,
        status: task.status,
        backend: task.backend,
        updatedAt: task.updatedAt,
      },
    },
    env
  );
}

export async function emitOutcome(task: ExecutionTask, env: StreamEnv): Promise<void> {
  await broadcastEvent(
    { tenantId: task.tenantId, workspaceId: task.workspaceId, executionId: task.taskId },
    {
      event: "outcome",
      taskId: task.taskId,
      timestamp: new Date().toISOString(),
      data: {
        taskId: task.taskId,
        status: task.status,
        success: task.outcome?.success ?? false,
        data: task.outcome?.data,
        error: task.error,
        lineage: task.lineage.trace,
      },
    },
    env
  );
}

export async function emitLog(
  scope: ExecutionStreamScope,
  message: string,
  level: "info" | "warn" | "error",
  env: StreamEnv
): Promise<void> {
  await broadcastEvent(
    scope,
    {
      event: "log",
      taskId: scope.executionId,
      timestamp: new Date().toISOString(),
      data: { level, message },
    },
    env
  );
}
