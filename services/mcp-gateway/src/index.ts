/**
 * Spine MCP Gateway — Main Entry Point
 *
 * Single public endpoint: https://mcp.spineworkspace.com/mcp
 *
 * Architecture:
 *   Spine MCP Gateway
 *     ├── Spine-native capabilities (business context)
 *     ├── Connector capabilities (internal adapters)
 *     └── A2A capabilities (agent-to-agent)
 *
 * Migration: Existing handlers are preserved as connector adapters.
 * They are NOT exposed directly. The gateway routes to them.
 */

import { handleMCPRequest } from "./gateway/server";
import type { SpineGatewayEnv } from "./gateway/server";
import { resolveRequestContext } from "./gateway/request-context";
import { apiRouteToTool, dispatchTool } from "./tools/dispatch";
import { loggingMiddleware } from "./middleware/logging";
import { rateLimitMiddleware } from "./middleware/rate-limit";
import { errorHandler } from "./middleware/error-handler";
import { handleVaultRequest } from "./vault";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version, x-tenant-id, x-organization-id, x-client-id, x-account-id, x-work-id",
  "Access-Control-Max-Age": "86400",
};

export default {
  async fetch(request: Request, env: SpineGatewayEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // ─── CORS preflight ───
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // ─── Health check (always available) ───
    if (pathname === "/health" || pathname === "/") {
      return new Response(
        JSON.stringify({
          status: "healthy",
          service: "spine-mcp-gateway",
          version: "2.0.0",
          endpoint: "https://mcp.spineworkspace.com/mcp",
          capabilities: {
            spine: "Business context, KPIs, signals, decisions, relationships",
            connectors: "Connected source systems",
            a2a: "Agent-to-agent delegation",
            governance: "Proposal approval/rejection",
          },
          timestamp: new Date().toISOString(),
        }),
        {
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    try {
      loggingMiddleware(request);

      // Rate limiting when the KV cache is bound
      if (env.MCP_CACHE) {
        await rateLimitMiddleware(request, { MCP_CACHE: env.MCP_CACHE });
      }

      // ─── Vault workflow + GitHub webhook (own auth; runs pre-JWT) ───
      if (pathname.startsWith("/vault/") || pathname === "/webhooks/github") {
        return await handleVaultRequest(request, env, ctx, pathname);
      }

      // ─── MCP protocol endpoint ───
      if (pathname === "/mcp" || pathname.startsWith("/mcp/")) {
        return await handleMCPRequest(request, env, ctx);
      }

      // ─── /api/* REST compatibility surface ───
      // The existing iw-mcppool agent bridge calls these paths; they resolve
      // to the same dispatched tools as the MCP surface.
      if (pathname.startsWith("/api/")) {
        let principal;
        try {
          principal = await resolveRequestContext(request, env);
        } catch {
          return new Response(JSON.stringify({ error: "authentication_required" }), {
            status: 401,
            headers: {
              "Content-Type": "application/json",
              "WWW-Authenticate": 'Bearer realm="mcp.spineworkspace.com"',
              ...CORS_HEADERS,
            },
          });
        }

        // A Neon session and active tenant membership do not authorize a tool
        // call. REST compatibility must obey the same invocation boundary as MCP.
        if (principal.authProvider === "neon-auth") {
          return new Response(JSON.stringify({ error: "capability_grant_required" }), {
            status: 403,
            headers: { "Content-Type": "application/json", ...CORS_HEADERS },
          });
        }

        const route = apiRouteToTool(request.method, pathname);
        if (!route) {
          return new Response(JSON.stringify({ error: "not_found", path: pathname }), {
            status: 404,
            headers: { "Content-Type": "application/json", ...CORS_HEADERS },
          });
        }

        let args: Record<string, unknown> = {};
        if (request.method === "POST" || request.method === "PUT") {
          args = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        } else {
          url.searchParams.forEach((v, k) => (args[k] = v));
        }
        if (route.pathId) args.article_id = route.pathId;

        const result = await dispatchTool(route.tool, args, principal, env);
        return new Response(JSON.stringify(result, null, 2), {
          status: result.error ? 502 : 200,
          headers: { "Content-Type": "application/json", ...CORS_HEADERS },
        });
      }

      // ─── Legacy routes (backward compatibility during migration) ───
      // These will be deprecated once all clients migrate to /mcp
      if (
        pathname.startsWith("/claude/") ||
        pathname.startsWith("/openai/") ||
        pathname.startsWith("/github/") ||
        pathname.startsWith("/slack/") ||
        pathname.startsWith("/postgres/") ||
        pathname.startsWith("/brave-search/") ||
        pathname.startsWith("/playwright/") ||
        pathname.startsWith("/sentry/") ||
        pathname.startsWith("/grafana/") ||
        pathname === "/registry"
      ) {
        console.warn(`[MCP Gateway] Legacy route accessed: ${pathname}. Migrate to /mcp`);

        // Forward to the gateway's connector namespace with legacy path context
        const mcpRequest = new Request(`${url.origin}/mcp/connector${pathname}`, {
          method: request.method,
          headers: request.headers,
          body: request.body,
        });

        return await handleMCPRequest(mcpRequest, env, ctx);
      }

      // ─── 404 ───
      return new Response(
        JSON.stringify({
          error: "not_found",
          message: "Use https://mcp.spineworkspace.com/mcp for MCP protocol",
          documentation: "https://docs.spineworkspace.com/mcp",
        }),
        {
          status: 404,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
          },
        }
      );
    } catch (err) {
      return errorHandler(err instanceof Error ? err : new Error(String(err)), request);
    }
  },

  /**
   * Queue handler for async MCP processing.
   */
  async queue(
    batch: MessageBatch<{ id: string; type: string; payload: unknown }>,
    env: SpineGatewayEnv
  ): Promise<void> {
    for (const message of batch.messages) {
      console.log(`[MCP Gateway] Processing queue message: ${message.body.id}`);
      // Process async MCP requests (e.g., long-running tool calls)
    }
  },
};

