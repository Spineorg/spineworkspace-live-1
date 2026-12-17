/**
 * Provider Management MCP — main entry.
 *
 * Internal MCP server for managing provider apps, connections, and OAuth
 * flows. Not exposed to external AI; used by Hermes and the operational
 * control plane.
 *
 * Streamable HTTP transport. Tools are grouped by domain:
 *   provider.*    — list/health registered provider backends
 *   apps.*        — CRUD provider-registered applications
 *   connections.* — manage authorized OAuth connections
 *   oauth.*       — start/complete/poll OAuth flows
 */

import { Hono } from "hono";
import {
  registerProvider,
  getProvider,
  listProviders,
  registerProviderSchemas,
  getRegisteredSchemas,
} from "./providers/index";
import { createDescopeAdapter } from "./providers/descope";
import { handleAppsList, handleAppsGet, handleAppsCreate } from "./tools/apps";
import {
  handleConnList,
  handleConnGet,
  handleConnConnect,
  handleConnDelete,
  handleConnStatus,
} from "./tools/connections";
import { handleOAuthStart, handleOAuthCallback, handleOAuthStatus } from "./tools/oauth";
import { handleProvidersList, handleProviderHealth } from "./tools/providers";
import { handleConnInvoke, handleConnHealth } from "./tools/invoke";
import { handleSchemasList, handleSchemasGetProvider } from "./tools/schemas";

// ── Bindings ──
export interface Bindings {
  DESCOPE_PROJECT_ID?: string;
  DESCOPE_MANAGEMENT_KEY?: string | { get(): Promise<string> };
}

// ── Adapter tool dispatch ──
type ToolHandler = (adapter: any, args: unknown) => Promise<unknown>;

const toolMap: Record<string, ToolHandler> = {
  "providers.list": (_, _a) => handleProvidersList(listProviders()),
  "providers.health": (a) => handleProviderHealth(a),
  "apps.list": (a, args) => handleAppsList(a, args),
  "apps.get": (a, args) => handleAppsGet(a, args),
  "apps.create": (a, args) => handleAppsCreate(a, args),
  "connections.list": (a, args) => handleConnList(a, args),
  "connections.get": (a, args) => handleConnGet(a, args),
  "connections.connect": (a, args) => handleConnConnect(a, args),
  "connections.delete": (a, args) => handleConnDelete(a, args),
  "connections.status": (a, args) => handleConnStatus(a, args),
  "connections.invoke": (a, args) => handleConnInvoke(a, args),
  "connections.health": (a, args) => handleConnHealth(a, args),
  "oauth.start": (a, args) => handleOAuthStart(a, args),
  "oauth.callback": (a, args) => handleOAuthCallback(a, args),
  "oauth.status": (a, args) => handleOAuthStatus(a, args),
  "schemas.list": (_a, _args) => handleSchemasList(_a),
  "schemas.provider": (a, _args) => handleSchemasGetProvider(a),
};

// ── Build app ──
export function buildApp(env: Bindings) {
  const registered: Array<{ id: string; adapter: ReturnType<typeof createDescopeAdapter> }> = [];

  // Register Descope provider
  if (env.DESCOPE_PROJECT_ID) {
    const adapter = createDescopeAdapter(
      env.DESCOPE_PROJECT_ID,
      resolveKey(env.DESCOPE_MANAGEMENT_KEY)
    );
    registerProvider(adapter);
    registered.push({ id: "descope", adapter });
  }

  const app = new Hono<{ Bindings: Bindings }>();

  // Health
  app.get("/health", (c) => c.json({ ok: true }));

  // Register provider schemas for schema-first behavior
  for (const { id, adapter } of registered) {
    const schemaSource = adapter as unknown as {
      capabilities?: Array<{ id: string; name: string; version: string; summary: string }>;
      schemas?: Array<{
        entity: string;
        fields: Array<{ name: string; spineType: string; providerType: string; required: boolean }>;
      }>;
    };
    if (Array.isArray(schemaSource.schemas)) {
      registerProviderSchemas(
        id,
        schemaSource.schemas as Array<{
          entity: string;
          fields: Array<{
            name: string;
            spineType: string;
            providerType: string;
            required: boolean;
          }>;
        }>
      );
    }
  }

  const providerSchemaRegistry = getRegisteredSchemas();
  void providerSchemaRegistry.size;

  // Streamable HTTP MCP transport
  app.post("/mcp", async (c) => {
    const body = await c.req.json<{
      method: string;
      params?: { name: string; arguments?: unknown };
    }>();
    const { method, params } = body;

    if (method === "tools/list") {
      return c.json({
        tools: Object.keys(toolMap).map((name) => {
          const parts = name.split(".");
          return {
            name,
            description: `${parts[0]} management: ${parts[1]}`,
            inputSchema: { type: "object" },
          };
        }),
      });
    }

    if (method === "tools/call") {
      const toolName = params?.name ?? "";
      const handler = toolMap[toolName];
      if (!handler) {
        return c.json({ error: `Unknown tool: ${toolName}` }, 400);
      }
      const providerId = (params?.arguments as any)?.provider_id ?? "descope";
      try {
        const adapter = getProvider(providerId);
        const result = await handler(adapter, params?.arguments);
        return c.json({ result });
      } catch (e: any) {
        return c.json({ error: e.message }, 400);
      }
    }

    if (method === "resources/list") {
      return c.json({ resources: [] });
    }

    return c.json({ error: "Method not found" }, 404);
  });

  // MCP Pool invoke endpoint — receives capability routing from the Pool
  app.post("/invoke", async (c) => {
    const body = await c.req.json<{
      capability: string;
      args: Record<string, unknown>;
    }>();
    const { capability, args } = body;

    if (!capability) {
      return c.json({ error: "Missing 'capability'" }, 400);
    }

    const handler = toolMap[capability];
    if (!handler) {
      return c.json({ error: `Unknown capability: ${capability}` }, 400);
    }

    const providerId = (args?.provider_id as string) ?? "descope";
    try {
      const adapter = getProvider(providerId);
      const result = await handler(adapter, args);
      return c.json({ result });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  return app;
}

function resolveKey(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (raw && typeof (raw as any).get === "function") return "";
  return "";
}

export default {
  fetch(req: Request, env: Bindings) {
    return buildApp(env).fetch(req);
  },
};
