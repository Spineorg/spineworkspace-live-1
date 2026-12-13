/**
 * Spine MCP Gateway — The Single Public MCP Endpoint
 *
 * This is the canonical MCP trust boundary for the entire SpineWorkspace ecosystem.
 * One URL: https://mcp.spineworkspace.com/mcp
 *
 * Architecture:
 *   Spine MCP Gateway
 *     ├── Spine-native capabilities (business context)
 *     ├── Connector capabilities (internal adapters)
 *     └── A2A capabilities (agent-to-agent)
 *
 * Every request flows through:
 *   1. Authentication (One Auth / OAuth 2.1)
 *   2. Tenant resolution
 *   3. Account context
 *   4. Policy enforcement
 *   5. Capability routing
 *   6. Audit logging
 */

import type { SpineRequestContext } from "./request-context";
import { resolveRequestContext } from "./request-context";
import { routeCapability } from "./router";
import { discoverCapabilities } from "./discovery";
import { handleUpstreamProxy } from "../proxy/upstream";

export interface SpineGatewayEnv {
  // Auth (optional — not required for health/initialize)
  AUTH_SECRET?: string; // HMAC secret for service-signed HS256 JWTs
  JWKS_URL?: string; // JWKS endpoints for legacy user JWTs (Stack, Descope)
  NEON_AUTH_URL?: string; // Managed Neon Auth issuer (EdDSA/RS256)
  NEON_AUTH_BASE_URL?: string;
  DB?: D1Database; // Gateway's active tenant membership projection
  DESCOPE_PROJECT_ID?: string; // Legacy host access-key exchange
  DESCOPE_BASE_URL?: string;
  TENANT_OVERRIDES?: string; // Legacy host principal mappings
  OAUTH_CLIENT_ID?: string;
  OAUTH_CLIENT_SECRET?: string;

  // Spine
  DATABASE_URL?: string; // Neon Postgres
  EDGE_DB?: D1Database; // D1 edge cache
  SPINE_URL?: string; // Spine service URL

  // Storage (optional)
  FILES?: R2Bucket;
  MCP_CACHE?: KVNamespace;

  // Queues (optional)
  MCP_QUEUE?: Queue;
  PIPELINE_QUEUE?: Queue;

  // Service bindings (optional — deploy incrementally)
  SPINE?: { fetch: (req: Request) => Promise<Response> };
  CONNECTOR?: { fetch: (req: Request) => Promise<Response> };
  GATEWAY?: { fetch: (req: Request) => Promise<Response> };
  HERMES?: { fetch: (req: Request) => Promise<Response> };
  GOVERN?: { fetch: (req: Request) => Promise<Response> };
  KNOWLEDGE?: Fetcher;
  CONTINUITY?: Fetcher;
  TWIN?: Fetcher;
  SIGNALS?: Fetcher;
  WORKFLOW?: Fetcher;
  AGENT_REGISTRY?: Fetcher;
  CONTEXT_FETCH?: Fetcher;

  // Internal service-to-service assertions
  GATEWAY_CONNECTOR_AUTH_SECRET?: string;
  CONTEXT_FETCH_ASSERTION_SECRET?: string;

  // Vault workflow (Infisical + GitHub webhook)
  INFISICAL_TOKEN?: string;
  INFISICAL_PROJECT_ID?: string;
  INFISICAL_ENV?: string;
  GITHUB_TOKEN?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  VAULT_ADMIN_TOKEN?: string;

  // Fabric plane (Cloudflare primitives)
  AI?: Ai;
  VECTORIZE_INDEX?: VectorizeIndex;
  AI_SEARCH?: AutoRAG;
  AI_GATEWAY_ID?: string;

  // Environment
  ENVIRONMENT?: "production" | "staging" | "development";
}

/**
 * The canonical MCP endpoint handler.
 * All external MCP requests enter here.
 */
export async function handleMCPRequest(
  request: Request,
  env: SpineGatewayEnv,
  ctx?: ExecutionContext
): Promise<Response> {
  const startTime = Date.now();
  const url = new URL(request.url);
  const pathname = url.pathname;

  try {
    // Health check
    if (pathname === "/health") {
      return jsonResponse({
        status: "healthy",
        service: "spine-mcp-gateway",
        version: "2.0.0",
        timestamp: new Date().toISOString(),
      });
    }

    // MCP protocol endpoint — auth is resolved per-method inside
    // (initialize, ping, and notifications are allowed pre-auth)
    if (pathname === "/mcp" || pathname === "/mcp/") {
      return await handleMCPProtocol(request, env);
    }

    // All other endpoints require a resolved principal
    let context: SpineRequestContext;
    try {
      context = await resolveRequestContext(request, env);
    } catch {
      return authError();
    }

    // Discovery endpoint
    if (pathname === "/mcp/discover" || pathname === "/mcp/tools") {
      return await handleDiscovery(request, env, context);
    }

    // Neon Auth proves the person and D1 proves their tenant membership.
    // Neither grants permission to invoke tools or proxy an upstream server.
    // Add a separately verified capability grant before enabling those routes.
    if (context.authProvider === "neon-auth") {
      return httpError(403, "capability_grant_required", "Capability grant required");
    }

    // Legacy routes (backward compatibility during migration)
    if (pathname.startsWith("/mcp/connector/")) {
      return await handleConnectorRoute(request, env, context);
    }

    // Upstream MCP proxy — /mcp/{server-id} forwards to a remote MCP
    // server from the generated route table (registry-projected).
    if (pathname.startsWith("/mcp/")) {
      const serverId = pathname.slice(5).replace(/\/$/, "");
      if (serverId && !serverId.includes("/")) {
        return await handleUpstreamProxy(request, env, context, serverId, ctx);
      }
    }

    return httpError(404, "not_found", `Unknown endpoint: ${pathname}`);
  } catch (err) {
    const duration = Date.now() - startTime;
    console.error(`[MCP Gateway] Error: ${err} (${duration}ms)`);
    return httpError(500, "internal_error", String(err));
  }
}

/**
 * Handle MCP protocol requests (tools/list, tools/call, etc.)
 */
async function handleMCPProtocol(request: Request, env: SpineGatewayEnv): Promise<Response> {
  if (request.method !== "POST") {
    return httpError(405, "method_not_allowed", "MCP requires POST");
  }

  let body: {
    jsonrpc: "2.0";
    method: string;
    params?: Record<string, unknown>;
    id?: string | number;
  };
  try {
    body = await request.json();
  } catch {
    return rpcError(null, -32700, "Parse error: invalid JSON", 400);
  }

  // Validate JSON-RPC envelope
  if (body?.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return rpcError(body?.id ?? null, -32600, "Invalid JSON-RPC 2.0 request", 400);
  }

  const { method, params, id } = body;

  // Notifications expect no response body — acknowledge and return
  if (method.startsWith("notifications/")) {
    return new Response(null, { status: 202 });
  }

  // Handshake methods are allowed without a resolved principal so MCP
  // clients can complete the protocol handshake before authenticating.
  if (method === "initialize") {
    return mcpResponse(id, {
      protocolVersion: "2025-03-26",
      capabilities: {
        tools: { listChanged: true },
        resources: { subscribe: true },
      },
      serverInfo: {
        name: "spine-mcp-gateway",
        version: "2.0.0",
      },
    });
  }

  if (method === "ping") {
    return mcpResponse(id, {});
  }

  // All other methods require authentication
  let context: SpineRequestContext;
  try {
    context = await resolveRequestContext(request, env);
  } catch {
    return authError();
  }

  if (context.authProvider === "neon-auth" && method !== "tools/list") {
    return rpcError(id, -32003, "Capability grant required", 403);
  }

  switch (method) {
    case "tools/list":
      return mcpResponse(id, {
        tools: await discoverCapabilities(context, env),
      });

    case "tools/call":
      return await handleToolCall(params, context, env, id);

    case "resources/list":
      return mcpResponse(id, {
        resources: await listResources(context, env),
      });

    case "resources/read":
      return await handleResourceRead(params, context, env, id);

    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

/**
 * Handle tool execution — the core of the gateway.
 * Routes to Spine-native, connector, or A2A capabilities.
 */
async function handleToolCall(
  params: Record<string, unknown> | undefined,
  context: SpineRequestContext,
  env: SpineGatewayEnv,
  id: string | number | undefined
): Promise<Response> {
  const toolName = params?.name as string;
  const toolArgs = (params?.arguments ?? {}) as Record<string, unknown>;

  if (!toolName) {
    return rpcError(id, -32602, "Invalid params: missing tool name");
  }

  // Route the tool call through the capability router
  const result = await routeCapability(toolName, toolArgs, context, env);

  // Tool-level failures are protocol successes carrying isError, per MCP spec
  if (!result.success) {
    return mcpResponse(id, {
      content: [
        {
          type: "text",
          text: result.error ?? "Unknown error",
        },
      ],
      isError: true,
    });
  }

  return mcpResponse(id, {
    content: [
      {
        type: "text",
        text: JSON.stringify(result.data, null, 2),
      },
    ],
  });
}

/**
 * List available resources for this principal.
 */
async function listResources(
  context: SpineRequestContext,
  _env: SpineGatewayEnv
): Promise<Array<{ uri: string; name: string; mimeType: string }>> {
  const resources: Array<{ uri: string; name: string; mimeType: string }> = [];

  // Spine-native resources
  resources.push({
    uri: `spine://accounts/${context.accountId ?? "default"}`,
    name: "Account Context",
    mimeType: "application/json",
  });

  if (context.workId) {
    resources.push({
      uri: `spine://work/${context.workId}`,
      name: "Work Context",
      mimeType: "application/json",
    });
  }

  // Connected connector resources
  for (const connector of context.connectedConnectors) {
    resources.push({
      uri: `spine://connectors/${connector}`,
      name: `${connector} Data`,
      mimeType: "application/json",
    });
  }

  return resources;
}

/**
 * Handle resource read requests.
 */
async function handleResourceRead(
  params: Record<string, unknown> | undefined,
  context: SpineRequestContext,
  env: SpineGatewayEnv,
  id: string | number | undefined
): Promise<Response> {
  const uri = params?.uri as string;

  if (!uri) {
    return rpcError(id, -32602, "Invalid params: missing resource URI");
  }

  if (!env.SPINE) {
    return mcpResponse(id, {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify({ error: "Spine service not available" }),
        },
      ],
    });
  }

  // Route through Spine service
  const spineUrl = `${env.SPINE_URL ?? "http://spine"}/api/v1/spine/resource?uri=${encodeURIComponent(uri)}`;
  const response = await env.SPINE.fetch(
    new Request(spineUrl, {
      headers: {
        "x-tenant-id": context.tenantId,
        "x-user-id": context.userId,
        "x-account-id": context.accountId ?? "",
      },
    })
  );

  const data = await response.json();
  return mcpResponse(id, {
    contents: [
      {
        uri,
        mimeType: "application/json",
        text: JSON.stringify(data, null, 2),
      },
    ],
  });
}

/**
 * Handle legacy connector routes during migration.
 */
async function handleConnectorRoute(
  request: Request,
  env: SpineGatewayEnv,
  context: SpineRequestContext
): Promise<Response> {
  const url = new URL(request.url);
  const connectorPath = url.pathname.replace("/mcp/connector/", "");

  if (!env.CONNECTOR) {
    return httpError(503, "service_unavailable", "Connector service not deployed yet");
  }

  // Forward to connector service
  const connectorUrl = `${env.SPINE_URL ?? "http://spine"}/api/v1/connector/${connectorPath}`;
  return env.CONNECTOR.fetch(
    new Request(connectorUrl, {
      method: request.method,
      headers: request.headers,
      body: request.body,
    })
  );
}

/**
 * Handle discovery endpoint.
 */
async function handleDiscovery(
  _request: Request,
  env: SpineGatewayEnv,
  context: SpineRequestContext
): Promise<Response> {
  const capabilities = await discoverCapabilities(context, env);
  return jsonResponse({
    capabilities,
    principal: {
      userId: context.userId,
      tenantId: context.tenantId,
      accountId: context.accountId,
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function mcpResponse(id: string | number | undefined, result: unknown): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      result,
      id: id ?? null,
    }),
    {
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
}

function rpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
  httpStatus = 200
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code, message },
      id: id ?? null,
    }),
    {
      status: httpStatus,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
}

function httpError(status: number, type: string, message: string): Response {
  return new Response(
    JSON.stringify({
      error: { type, message },
    }),
    {
      status,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
}

// Per MCP auth spec, 401 responses must carry WWW-Authenticate so clients
// can discover the authorization server.
function authError(): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Authentication required" },
      id: null,
    }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "WWW-Authenticate": 'Bearer realm="mcp.spineworkspace.com"',
      },
    }
  );
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

