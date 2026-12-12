/**
 * Connector Service - Compatibility Router
 *
 * Topology: Wave 1 decoupled.
 * - No in-process imports of loader/mcp-connector/store source.
 * - Routes are forwarded to sibling Workers via service bindings:
 *   env.LOADER, env.MCP, env.STORE.
 *
 * This preserves the existing public API surface:
 * - /api/v1/connector/*, /nango/webhook
 * - /tools, /invoke, /v1/mcp/*
 * - /files/*, /upload/*
 *
 * Cron trigger: every 5 minutes (loader polling via env.LOADER).
 */

import internalRoutes from "./routes/internal";
import capabilityRoutes from "./routes/capability";

export interface Env {
  [key: string]: unknown;
  DATABASE_URL?: string;
  FORTRESS_DATABASE_URL?: string;
  FORTRESS_DATABASE_AUTH_TOKEN?: string;
  PIPELINE_QUEUE: Queue;
  KNOWLEDGE_QUEUE: Queue;
  MCP_IDEMPOTENCY: KVNamespace;
  CONNECTOR_STATUS: KVNamespace;
  EDGE_DB: D1Database;
  FILES: R2Bucket;
  KNOWLEDGE: Fetcher;
  LOADER?: Fetcher;
  MCP?: Fetcher;
  STORE?: Fetcher;
  ENVIRONMENT?: string;
  SERVICE_SECRET?: string;
  MCP_CONNECTOR_API_KEY?: string;
  NANGO_SECRET_KEY?: string;
  NANGO_WEBHOOK_SECRET?: string;
  NANGO_BASE_URL?: string;
}

const CONNECTOR_INFO = {
  service: "connector",
  routes: [
    "/health",
    "/api/v1/connector/*",
    "/nango/webhook",
    "/tools",
    "/invoke",
    "/v1/mcp/*",
    "/files/*",
    "/upload/*",
  ],
};

function connectorInfo(env: Env) {
  return {
    ...CONNECTOR_INFO,
    // Binding presence describes configured capabilities, not downstream health.
    status: env.LOADER && env.MCP && env.STORE ? "ok" : "degraded",
    components: [
      ...(env.LOADER ? ["loader"] : []),
      ...(env.MCP ? ["mcp-connector"] : []),
      ...(env.STORE ? ["store"] : []),
    ],
    capabilities: { file_storage: env.STORE ? "configured" : "unavailable" },
    ts: Date.now(),
  };
}

function createForwardRequest(url: string, request: Request): Request {
  return new Request(url, {
    method: request.method,
    headers: request.headers,
    body: request.method !== "GET" && request.method !== "HEAD" ? request.body : undefined,
    ...({ duplex: "half" } as object),
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === "/" || pathname === "/health") {
      return new Response(JSON.stringify(connectorInfo(env)), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (pathname === "/api/v1/connector" && request.method === "GET") {
      return new Response(JSON.stringify(connectorInfo(env)), {
        headers: { "Content-Type": "application/json" },
      });
    }

    // Governed provider capability surface. Hermes reaches the provider only
    // through here, and only with a tool capability id the registry knows.
    if (pathname.startsWith("/internal/capability/")) {
      return capabilityRoutes.fetch(request, env as any, ctx);
    }

    if (pathname.startsWith("/internal/personal-hubspot/")) {
      if (!env.SERVICE_SECRET || request.headers.get("x-service-secret") !== env.SERVICE_SECRET) {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      if (request.method !== "POST" ||
          !/^\/internal\/personal-hubspot\/(?:grants(?:\/[a-f0-9-]{36}\/(?:intake|revoke))?|adoptions\/(?:adopt|status))$/.test(pathname)) {
        return Response.json({ error: "not_found" }, { status: 404 });
      }
      if (!env.LOADER) return Response.json({ error: "loader_unavailable" }, { status: 503 });
      return env.LOADER.fetch(createForwardRequest(`https://loader${pathname}`, request));
    }

    if (pathname.startsWith("/internal/")) {
      return internalRoutes.fetch(request, env as any, ctx);
    }

    if (
      pathname === "/api/v1/connector/nango/session" ||
      pathname === "/api/v1/connector/nango/disconnect"
    ) {
      const internalUrl = new URL(request.url);
      internalUrl.pathname = pathname.replace("/api/v1/connector", "/internal");
      const internalReq = createForwardRequest(internalUrl.toString(), request);
      return internalRoutes.fetch(internalReq, env as any, ctx);
    }

    if (pathname === "/api/v1/loader" || pathname.startsWith("/api/v1/loader/")) {
      if (!env.LOADER) {
        return new Response(JSON.stringify({ error: "LOADER not bound" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
      const loaderPath = pathname.replace(/^\/api\/v1\/loader/, "/internal") || "/internal";
      try {
        if (decodeURIComponent(loaderPath).startsWith("/internal/personal-hubspot")) {
          return Response.json({ error: "not_found" }, { status: 404 });
        }
      } catch {
        return Response.json({ error: "invalid_loader_path" }, { status: 400 });
      }
      const loaderUrl = new URL(`http://loader${loaderPath}`);
      return env.LOADER.fetch(createForwardRequest(loaderUrl.toString(), request));
    }

    const mcpPath = pathname.startsWith("/api/v1/connector/")
      ? pathname.slice("/api/v1/connector".length) || "/"
      : pathname;

    const isMcpRoute =
      mcpPath === "/config/mcp-server" ||
      mcpPath.startsWith("/config/") ||
      mcpPath === "/mcp" ||
      mcpPath.startsWith("/mcp/") ||
      mcpPath === "/tools" ||
      mcpPath.startsWith("/tools/") ||
      mcpPath === "/sessions" ||
      mcpPath.startsWith("/sessions/") ||
      mcpPath === "/invoke" ||
      mcpPath.startsWith("/invoke") ||
      mcpPath.startsWith("/v1/mcp/");

    if (isMcpRoute) {
      if (!env.MCP) {
        return new Response(JSON.stringify({ error: "MCP not bound" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
      const mcpUrl = new URL(mcpPath, "http://mcp-connector").toString();
      return env.MCP.fetch(createForwardRequest(mcpUrl, request));
    }

    if (
      pathname === "/files" ||
      pathname.startsWith("/files/") ||
      pathname === "/upload" ||
      pathname.startsWith("/upload/")
    ) {
      if (!env.STORE) {
        return new Response(
          JSON.stringify({
            error: "File storage is unavailable",
            code: "STORE_UNAVAILABLE",
          }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        );
      }
      return env.STORE.fetch(createForwardRequest(request.url, request));
    }

    if (
      (pathname === "/api/v1/connector/execute" || mcpPath === "/execute") &&
      request.method === "POST"
    ) {
      // Legacy free-form provider execution. It names a tool and an operation
      // directly, so it bypasses capability resolution and Governance. It is
      // restricted to trusted service callers pending migration to
      // /internal/capability/dispatch, and is unreachable from the public edge.
      if (!env.SERVICE_SECRET || request.headers.get("x-service-secret") !== env.SERVICE_SECRET) {
        return new Response(
          JSON.stringify({
            error: "ungoverned_execution_surface",
            message:
              "Direct provider execution is not available. Resolve a capability, obtain a governance decision, and execute through Hermes.",
          }),
          { status: 403, headers: { "Content-Type": "application/json" } }
        );
      }

      try {
        const body = (await request.json()) as {
          tool: string;
          operation: string;
          parameters: Record<string, any>;
          tenant_id: string;
        };
        const tenantId = request.headers.get("x-tenant-id") || body.tenant_id;

        if (!env.LOADER) {
          return new Response(JSON.stringify({ error: "LOADER not bound for execute" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }

        const execUrl = new URL(
          `/api/v1/connector/sync/${body.tool}/${body.operation}`,
          request.url
        ).toString();
        const execReq = new Request(execUrl, {
          method: "POST",
          headers: request.headers,
          body: JSON.stringify({ ...body.parameters, tenant_id: tenantId }),
        });
        const result = await env.LOADER.fetch(execReq);
        const resultData = await result.json().catch(() => ({ status: "executed" }));

        if (env.PIPELINE_QUEUE) {
          const traceId = request.headers.get("x-correlation-id") || crypto.randomUUID();
          await env.PIPELINE_QUEUE.send({
            stage: "analyze",
            tenant_id: tenantId,
            source: body.tool,
            source_type: "action",
            payload: {
              ...body.parameters,
              _operation: body.operation,
              _execution_result: resultData,
            },
            metadata: {
              trace_id: traceId,
              attempt: 0,
              received_at: new Date().toISOString(),
            },
          });
        }

        return new Response(
          JSON.stringify({
            status: "executed",
            tool: body.tool,
            operation: body.operation,
            result: resultData,
          }),
          { headers: { "Content-Type": "application/json" } }
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Execution failed";
        return new Response(JSON.stringify({ error: "Execution failed", message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    if (pathname === "/nango/webhook" && request.method === "POST") {
      if (!env.LOADER) {
        return new Response(JSON.stringify({ error: "LOADER not bound for webhook" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
      return env.LOADER.fetch(createForwardRequest(request.url, request));
    }

    // Default: loader handles webhooks, connectors, OAuth, manual uploads
    if (!env.LOADER) {
      return new Response(JSON.stringify({ error: "LOADER not bound", path: pathname }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
    return env.LOADER.fetch(createForwardRequest(request.url, request));
  },

  async scheduled(event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
    if (!env.LOADER) {
      console.warn("[Connector] Skipping scheduled job: LOADER binding missing");
      return;
    }

    const baseUrl = `http://loader${
      new URL(event.cron || "").pathname.replace(/^\/api\/v1\/loader/, "/internal") || "/internal"
    }`;
    await env.LOADER.fetch(createForwardRequest(baseUrl, new Request(baseUrl)));
  },
};
