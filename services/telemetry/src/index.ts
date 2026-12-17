/**
 * SpineWorkspace Telemetry Service
 *
 * Receives Cloudflare Worker tail logs and (temporarily) exposes a
 * service-secret-gated viewer. The viewer is a stopgap: the target state
 * (ADR-2026-10-08-03) is Cloudflare-native log querying, and this raw D1
 * reader is retired once retention and export requirements are confirmed.
 *
 * SECURITY: the fetch handler is fail-closed — every read requires
 * `x-service-secret` matching the configured SERVICE_SECRET. There is no
 * public log surface and no tenant-facing route; tenant observability goes
 * through authenticated, tenant-scoped Spine projections.
 */

export interface Env {
  LOGS_DB: D1Database;
  /** Shared service secret — required for any read. */
  SERVICE_SECRET?: string;
}

interface TailEvent {
  scriptName: string;
  event: any;
  eventTimestamp: number;
  logs: any[];
  exceptions: any[];
}

export default {
  // Tail Consumer: receives logs from other workers
  async tail(events: TailEvent[], env: Env, ctx: ExecutionContext) {
    if (!env.LOGS_DB) {
      console.warn("LOGS_DB binding missing, cannot store tail events.");
      return;
    }

    // Batch insert logs into D1
    const stmts = [];
    for (const tailEvent of events) {
      const script = tailEvent.scriptName;
      const timestamp = new Date(tailEvent.eventTimestamp).toISOString();
      const logsJson = JSON.stringify(tailEvent.logs || []);
      const exceptionsJson = JSON.stringify(tailEvent.exceptions || []);

      stmts.push(
        env.LOGS_DB.prepare(
          `INSERT INTO worker_logs (script_name, timestamp, logs, exceptions) VALUES (?, ?, ?, ?)`
        ).bind(script, timestamp, logsJson, exceptionsJson)
      );
    }

    if (stmts.length > 0) {
      await env.LOGS_DB.batch(stmts).catch((err) => {
        console.error("Failed to insert logs into D1:", err);
      });
    }
  },

  // Log Viewer: service-secret-gated only. Never public, never tenant-facing.
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return new Response("SpineWorkspace Telemetry API", { status: 200 });
    }

    const secret = request.headers.get("x-service-secret") || "";
    const expected = env.SERVICE_SECRET || "";
    if (!expected || !secret || secret !== expected) {
      return new Response(
        JSON.stringify({ error: "Unauthorized. Log reads require the service secret." }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.pathname === "/api/logs") {
      if (!env.LOGS_DB) {
        return new Response(JSON.stringify({ error: "LOGS_DB missing" }), { status: 500 });
      }

      const limit = Number(url.searchParams.get("limit")) || 100;
      const script = url.searchParams.get("script");

      let query = "SELECT * FROM worker_logs ORDER BY timestamp DESC LIMIT ?";
      let params: any[] = [limit];

      if (script) {
        query = "SELECT * FROM worker_logs WHERE script_name = ? ORDER BY timestamp DESC LIMIT ?";
        params = [script, limit];
      }

      const result = await env.LOGS_DB.prepare(query)
        .bind(...params)
        .all();

      return new Response(JSON.stringify(result.results), {
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response("Not found", { status: 404 });
  },
};