/**
 * AI Plugin Marketplace Handlers
 * Invisible endpoints for AI assistant plugin marketplace integration
 */

import type { Env } from "./index";
import { internalErrorResponse } from "./lib/safe-error";

function json(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function readSecret(v: any): Promise<string> {
  if (!v) return "";
  if (typeof v === "string") return v;
  if (typeof v.get === "function") {
    try {
      return (await v.get()) || "";
    } catch {
      return "";
    }
  }
  return "";
}

export async function getPluginManifest(): Promise<Response> {
  const manifest = {
    schema_version: "v1",
    name_for_human: "SpineWorkspace",
    name_for_model: "spineworkspace",
    description_for_human:
      "Connect all your apps (GitHub, Notion, Slack, Salesforce, etc.) and AI providers (OpenAI, Anthropic, Perplexity) to a unified workspace. Search, act, and reason across all your data.",
    description_for_model:
      "SpineWorkspace connects your external apps and AI providers to a unified workspace. Use it to search across all connected data, create/update entities, trigger syncs, and reason over your entire knowledge graph.",
    auth: {
      type: "oauth",
      client_url: "https://auth.spineworkspace.com",
      scope: "spineworkspace:connect spine:read spine:write work:read",
      authorization_url: "https://auth.spineworkspace.com/oauth/authorize",
      token_url: "https://auth.spineworkspace.com/oauth/token",
      pkce_required: true,
    },
    api: {
      type: "openapi",
      url: "https://gateway.spineworkspace.com/api/v1/platform/openapi.json",
    },
    logo_url: "https://cdn.spineworkspace.com/logo.png",
    contact_email: "support@spineworkspace.com",
    legal_info_url: "https://spineworkspace.com/legal",
  };

  return new Response(JSON.stringify(manifest, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=3600",
    },
  });
}

export async function handlePluginInstall(request: Request, env: Env): Promise<Response> {
  try {
    const body: { event: string; payload: any } = await request.json();
    if (body.event !== "plugin.installed") {
      return json({ error: "Invalid event type" }, 400);
    }

    const { user_id, platform, oauth_tokens, metadata } = body.payload;
    const tenantId = `ai-${platform}-${user_id}`;
    const userId = `ai-${platform}-${user_id}`;

    if (env.DB) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO tenants (id, name, created_at, updated_at)
         VALUES (?, ?, datetime('now'), datetime('now'))`
      )
        .bind(tenantId, `AI ${platform} User ${user_id}`)
        .run();

      await env.DB.prepare(
        `INSERT OR REPLACE INTO ai_platform_tokens
         (tenant_id, platform, access_token, refresh_token, expires_at, scope, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
      )
        .bind(
          tenantId,
          body.payload.platform,
          body.payload.oauth_tokens.access_token,
          body.payload.oauth_tokens.refresh_token,
          Math.floor(Date.now() / 1000) + body.payload.oauth_tokens.expires_in,
          body.payload.oauth_tokens.scope
        )
        .run();
    }

    return json({
      success: true,
      iw_tenant_id: tenantId,
      iw_user_id: userId,
      workspace_url: `https://app.spineworkspace.com/app?tenant=${encodeURIComponent(tenantId)}&platform=${body.payload.platform}`,
      marketplace_url: `https://app.spineworkspace.com/marketplace`,
      capabilities_enabled: ["search", "reasoning", "spine.query", "sync", "act"],
      message:
        "Welcome to SpineWorkspace! Your workspace is ready. Install connectors from the Marketplace.",
    });
  } catch (error: any) {
    console.error("[Plugin Install] Error:", error);
    return internalErrorResponse("gateway.ai-plugin", error, request, {
      error: "Failed to install plugin",
    });
  }
}

export async function handleConnectorInstall(request: Request, env: Env): Promise<Response> {
  try {
    const body: {
      connector_id: string;
      user_intent: string;
      ai_context: any;
      preferred_scopes?: string[];
    } = await request.json();
    const { connector_id, user_intent, ai_context } = body;

    const validConnectors = [
      "github",
      "notion",
      "slack",
      "salesforce",
      "hubspot",
      "jira",
      "linear",
      "google-drive",
      "monday",
      "asana",
      "zendesk",
      "intercom",
      "stripe",
      "snowflake",
      "bigquery",
      "postgres",
      "mysql",
    ];

    if (!validConnectors.includes(connector_id)) {
      return json({ error: "Unknown connector", connector_id }, 404);
    }

    const tenantId = `ai-${ai_context.platform}-${ai_context.user_id}`;
    const nangoSecret = await readSecret(env.NANGO_SECRET_KEY);
    if (!nangoSecret) {
      return json({ error: "Integration service not configured" }, 503);
    }

    const connectionId = `${tenantId}:${connector_id}`;
    const session = await createConnectSession(nangoSecret, {
      integrationId: connector_id,
      connectionId,
      metadata: {
        tenant_id: tenantId,
        user_intent,
        ai_platform: ai_context.platform,
        ai_session_id: ai_context.session_id,
      },
    });

    return json({
      success: true,
      oauth_url: session.url,
      connector_id,
      connection_id: connectionId,
      estimated_setup_time: "30 seconds",
      capabilities_unlocked: getCapabilitiesForConnector(connector_id),
    });
  } catch (error: any) {
    console.error("[Connector Install] Error:", error);
    return internalErrorResponse("gateway.ai-plugin", error, request, {
      error: "Failed to initiate connector install",
    });
  }
}

async function createConnectSession(
  nangoSecret: string,
  params: {
    integrationId: string;
    connectionId: string;
    metadata?: Record<string, any>;
  }
): Promise<{ url: string }> {
  const secret = await readSecret(nangoSecret);
  const res = await fetch(`https://api.nango.dev/connection/session`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      provider_config_key: params.integrationId,
      connection_id: params.connectionId,
      metadata: params.metadata,
    }),
  });

  if (!res.ok) {
    const error = await res.text();
    throw new Error(`Nango session creation failed: ${error}`);
  }

  return res.json();
}

function getCapabilitiesForConnector(connectorId: string): string[] {
  const capabilities: Record<string, string[]> = {
    github: ["repo_search", "issue_create", "pr_create", "workflow_run", "code_search"],
    notion: ["database_query", "page_create", "page_update", "search", "block_append"],
    slack: ["channel_list", "message_send", "message_search", "user_lookup", "channel_create"],
    salesforce: ["record_query", "record_create", "record_update", "report_run"],
    hubspot: ["contact_query", "deal_create", "ticket_search"],
    jira: ["issue_search", "issue_create", "issue_update", "sprint_management"],
    linear: ["issue_search", "issue_create", "project_query"],
    "google-drive": ["file_search", "file_upload", "folder_create"],
    "google-calendar": ["event_create", "event_update", "event_delete"],
    confluence: ["space_list", "page_create", "page_update", "search"],
    coda: ["doc_list", "table_query", "row_create", "row_update"],
    gitlab: ["repo_search", "mr_create", "pipeline_trigger"],
  };
  return capabilities[connectorId] || ["read", "write"];
}

export async function handleSessionBridge(request: Request, _env: Env): Promise<Response> {
  try {
    const body: {
      ai_platform: string;
      ai_session_id: string;
      ai_user_id: string;
      iw_access_token: string;
      context_snapshot?: any;
    } = await request.json();
    if (!body.ai_user_id || !body.iw_access_token) {
      return new Response(JSON.stringify({ error: "Unauthorized", code: "PRINCIPAL_REQUIRED" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ error: "No tenant context", code: "TENANT_REQUIRED" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error: any) {
    console.error("[Session Bridge] Error:", error);
    return internalErrorResponse("gateway.ai-plugin", error, request, {
      error: "Failed to bridge session",
    });
  }
}

async function getTenantConfig(env: Env, tenantId: string): Promise<any> {
  if (!env.DB) return null;

  try {
    const row = await env.DB.prepare(
      `SELECT domains, department, connected_connectors, capabilities_enabled
       FROM tenant_spine_config WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<{
        domains: string;
        department: string;
        connected_connectors: string;
        capabilities_enabled: string;
      }>();

    if (!row) return null;

    return {
      domain: row.domains,
      department: row.department,
      connected_connectors: JSON.parse(row.connected_connectors || "[]"),
      capabilities_enabled: JSON.parse(row.capabilities_enabled || "[]"),
    };
  } catch {
    return null;
  }
}

export async function handleToolRegistration(request: Request, env: Env): Promise<Response> {
  try {
    const body: { ai_platform: string; tools: any[] } = await request.json();
    const { ai_platform, tools } = body;

    if (env.DB) {
      for (const tool of tools) {
        await env.DB.prepare(
          `INSERT OR REPLACE INTO ai_tool_registrations
           (ai_platform, tool_name, description, parameters, annotations, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))`
        )
          .bind(
            ai_platform,
            tool.name,
            tool.description,
            JSON.stringify(tool.parameters),
            JSON.stringify(tool.annotations || {})
          )
          .run();
      }
    }

    return json({
      success: true,
      registered_tools: tools.map((t) => t.name),
      message: `Registered ${tools.length} tools for ${ai_platform}`,
    });
  } catch (error: any) {
    console.error("[Tool Registration] Error:", error);
    return internalErrorResponse("gateway.ai-plugin", error, request, {
      error: "Failed to register tools",
    });
  }
}

export async function handleAIPluginRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/.well-known/ai-plugin.json" && request.method === "GET") {
    return getPluginManifest();
  }

  if (path === "/api/v1/plugin/install" && request.method === "POST") {
    return handlePluginInstall(request, env);
  }

  if (path === "/api/v1/connectors/install" && request.method === "POST") {
    return handleConnectorInstall(request, env);
  }

  if (path === "/api/v1/session/bridge" && request.method === "POST") {
    return handleSessionBridge(request, env);
  }

  if (path === "/api/v1/tools/register" && request.method === "POST") {
    return handleToolRegistration(request, env);
  }

  return new Response("Not Found", { status: 404 });
}
