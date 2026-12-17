import { readRegistryBody } from "./registry-body";
import { isRegistrySemantic, isRegistryTool, isRegistryRoute } from "@spineworkspace/capability";
import {
  registryDeclarationEvidence,
  RegistryAuthorityError,
} from "./canonical-registry-authority";
/**
 * Integration Management MCP — control plane for connector/discovery lifecycle.
 *
 * Durable capability metadata is owned here and stored in Neon platform.*.
 * Provider credentials/tokens remain outside this service.
 */

import { neon } from "@neondatabase/serverless";
import type {
  CapabilityRouteDescriptor,
  SemanticCapability,
  ToolCapability,
} from "@spineworkspace/capability";
import { Hono } from "hono";
import { ConnectorManager } from "./connector-manager";
import { SyncJobManager } from "./sync-manager";
import { WebhookManager } from "./webhook-manager";
import { SchemaManager } from "./schema-manager";
import {
  NeonCapabilityRegistryStore,
  type CapabilityToolRegistration,
  type HostEnvironmentAsset,
} from "./capability-registry-store";

// ── Bindings ──
export interface Bindings {
  ENVIRONMENT?: string;
  /** Neon canonical control-plane metadata store. Infrastructure secret only.
   *  Secrets Store bindings resolve asynchronously — accept either the raw
   *  string (tests/plain secrets) or the SecretsStoreSecret handle. */
  DATABASE_URL?: string | { get(): Promise<string> };
  /** Optional D1 database for durable connector/sync/webhook/schema state across Worker restarts. */
  DB?: D1Database;
  INTEGRATION_DB?: D1Database;
}

// ── Managers ──
const connectorManager = new ConnectorManager();
const syncManager = new SyncJobManager(connectorManager);
const webhookManager = new WebhookManager();
const schemaManager = new SchemaManager();

async function persistIntegrationRecordToD1(
  env: Bindings | undefined,
  capability: string,
  args: Record<string, unknown>,
  result: unknown
): Promise<boolean> {
  const db = env?.DB ?? env?.INTEGRATION_DB;
  if (!db || !result || typeof result !== "object") return false;

  const isMutating =
    /^(connectors\.(install|configure|enable|disable)|sync\.(start|complete|cancel|retry)|webhooks\.(register|pause|resume)|schemas\.(register|normalize)|discovery\.(register|connect))$/.test(
      capability
    );
  if (!isMutating) return false;

  const rec = result as Record<string, unknown>;
  const recordKey =
    (typeof rec.id === "string" && rec.id) ||
    (typeof rec.integrationManagerId === "string" && rec.integrationManagerId) ||
    `${capability}_${Date.now()}`;
  const tenantId =
    (typeof rec.tenantId === "string" && rec.tenantId) ||
    (typeof args?.tenantId === "string" && args.tenantId) ||
    "default";
  const [recordType] = capability.split(".");
  const sanitizedPayload = { ...rec };
  if ("secret" in sanitizedPayload) {
    delete sanitizedPayload.secret;
  }

  try {
    await db
      .prepare(
        `INSERT INTO integration_state_records (record_key, record_type, tenant_id, payload_json, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(record_key) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`
      )
      .bind(
        recordKey,
        recordType,
        tenantId,
        JSON.stringify(sanitizedPayload),
        new Date().toISOString()
      )
      .run();
    return true;
  } catch {
    return false;
  }
}

async function capabilityRegistry(
  env?: Bindings
): Promise<NeonCapabilityRegistryStore | null> {
  if (!env?.DATABASE_URL) return null;
  const url =
    typeof env.DATABASE_URL === "string" ? env.DATABASE_URL : await env.DATABASE_URL.get();
  if (!url) return null;
  return new NeonCapabilityRegistryStore(neon(url));
}

async function hydrateIntegrationStateFromD1(
  env: Bindings | undefined,
  recordType: string,
  tenantId?: string
): Promise<number> {
  const db = env?.DB;
  if (!db) return 0;
  try {
    let query = `SELECT record_key, payload_json FROM integration_state_records WHERE record_type = ?1`;
    const params: unknown[] = [recordType];
    if (tenantId) {
      query += ` AND tenant_id = ?2`;
      params.push(tenantId);
    }
    const stmt = db.prepare(query);
    const rows = await (params.length > 1 ? stmt.bind(params[0], params[1]) : stmt.bind(params[0])).all();
    let count = 0;
    if (rows.results && Array.isArray(rows.results)) {
      for (const row of rows.results as Array<{
        record_key: string;
        payload_json: string;
      }>) {
        try {
          const payload = JSON.parse(row.payload_json);
          if (recordType === "webhooks") {
            webhookManager.hydrate(payload);
            count++;
          }
        } catch {}
      }
    }
    return count;
  } catch {
    return 0;
  }
}

// ── Tool dispatch ──
type ToolHandler = (args: unknown, env?: Bindings) => unknown | Promise<unknown>;

const toolMap: Record<string, ToolHandler> = {
  // Connector lifecycle
  "connectors.install": (args) => {
    const a = args as any;
    return connectorManager.install(a.provider, a.name, a.tenantId, a.config, a.capabilities);
  },
  "connectors.configure": (args) => {
    const a = args as any;
    return connectorManager.configure(a.connectorId, a.config);
  },
  "connectors.enable": (args) => {
    const a = args as any;
    return connectorManager.enable(a.connectorId);
  },
  "connectors.disable": (args) => {
    const a = args as any;
    return connectorManager.disable(a.connectorId);
  },
  "connectors.remove": (args) => {
    const a = args as any;
    return connectorManager.remove(a.connectorId);
  },
  "connectors.get": (args) => {
    const a = args as any;
    return connectorManager.get(a.connectorId);
  },
  "connectors.list": (args) => {
    const a = args as any;
    return connectorManager.list(a.tenantId, a.status, a.provider);
  },
  "connectors.providers": () => connectorManager.listProviders(),
  "connectors.stats": (args) => {
    const a = args as any;
    return connectorManager.stats(a.tenantId);
  },

  // Sync operations
  "sync.start": (args) => {
    const a = args as any;
    return syncManager.start(a.connectorId, a.type, a.tenantId);
  },
  "sync.complete": (args) => {
    const a = args as any;
    return syncManager.complete(a.syncJobId, a.recordsProcessed, a.recordsChanged, a.success);
  },
  "sync.cancel": (args) => {
    const a = args as any;
    return syncManager.cancel(a.syncJobId);
  },
  "sync.retry": (args) => {
    const a = args as any;
    return syncManager.retry(a.syncJobId);
  },
  "sync.list": (args) => {
    const a = args as any;
    return syncManager.list(a.tenantId, a.connectorId, a.status, a.limit);
  },
  "sync.latest": (args) => {
    const a = args as any;
    return syncManager.latest(a.connectorId);
  },
  "sync.stats": (args) => {
    const a = args as any;
    return syncManager.stats(a.connectorId);
  },

  // Webhook management
  "webhooks.register": (args) => {
    const a = args as any;
    return webhookManager.register(
      a.connectorId,
      a.provider,
      a.eventType,
      a.url,
      a.tenantId,
      a.secret
    );
  },
  "webhooks.pause": (args) => {
    const a = args as any;
    return webhookManager.pause(a.webhookId);
  },
  "webhooks.resume": (args) => {
    const a = args as any;
    return webhookManager.resume(a.webhookId);
  },
  "webhooks.remove": (args) => {
    const a = args as any;
    return webhookManager.remove(a.webhookId);
  },
  "webhooks.list": async (args, env) => {
    const a = args as any;
    await hydrateIntegrationStateFromD1(env, "webhooks", a.tenantId);
    return webhookManager.list(a.tenantId, a.connectorId, a.provider, a.eventType);
  },
  "webhooks.findByEvent": async (args, env) => {
    const a = args as any;
    await hydrateIntegrationStateFromD1(env, "webhooks", a.tenantId);
    return webhookManager.findByEvent(a.provider, a.eventType, a.tenantId);
  },
  "webhooks.stats": (args) => {
    const a = args as any;
    return webhookManager.stats(a.connectorId);
  },

  // Schema intelligence
  "schemas.register": (args) => {
    const a = args as any;
    return schemaManager.register(a.connectorId, a.entityType, a.rawSchema, a.tenantId);
  },
  "schemas.normalize": (args) => {
    const a = args as any;
    return schemaManager.normalize(a.schemaId);
  },
  "schemas.list": (args) => {
    const a = args as any;
    return schemaManager.list(a.tenantId, a.connectorId, a.entityType);
  },
  "schemas.latest": (args) => {
    const a = args as any;
    return schemaManager.latest(a.connectorId, a.entityType);
  },
  "schemas.entityTypes": (args) => {
    const a = args as any;
    return schemaManager.entityTypes(a.tenantId);
  },
  "schemas.diff": (args) => {
    const a = args as any;
    return schemaManager.diff(a.oldSchemaId, a.newSchemaId);
  },

  // Legacy host discovery cache. Remains compatibility-only; canonical
  // Capability Fabric metadata is persisted through /api/v1/capability-registry/*.
  "discovery.register": (args) => {
    const a = args as any;
    const tenantId = a.tenantId || "default";
    return connectorManager.registerDiscoveredTool({
      tenantId,
      toolId: a.toolId,
      platform: a.platform,
      config: a.config ?? {},
    });
  },
  "discovery.list": (args) => {
    const a = args as any;
    const tenantId = a.tenantId || "default";
    return connectorManager.listDiscoveredTools(tenantId, a.platform);
  },
  "discovery.get": (args) => {
    const a = args as any;
    return connectorManager.getDiscoveredTool(a.id);
  },
  "discovery.connect": (args) => {
    const a = args as any;
    return connectorManager.updateDiscoveredToolStatus(a.id, true);
  },
};

// ── Build app ──
function buildApp(_env: Bindings) {
  const app = new Hono<{ Bindings: Bindings }>();
  app.onError((error, c) => {
    if (error instanceof RegistryAuthorityError)
      return c.json({ error: error.code }, error.status as 400 | 403 | 408 | 409 | 413 | 415 | 503);
    return c.json({ error: "registry_owner_unavailable" }, 503);
  });
  app.get("/api/v1/capability-registry/authority", async (c) =>
    c.json(await registryDeclarationEvidence())
  );

  app.get("/health", (c) =>
    c.json({
      ok: true,
      capability_registry: c.env.DATABASE_URL ? "durable" : "unavailable",
      environment: c.env.ENVIRONMENT || "production",
    })
  );

  // Durable Capability Fabric metadata authority ──────────────────────────

  app.get("/api/v1/capability-registry/semantic/:id", async (c) => {
    const registry = await capabilityRegistry(c.env);
    if (!registry) return c.json({ error: "capability_registry_unavailable" }, 503);
    const capability = await registry.getSemantic(c.req.param("id"));
    if (!capability) return c.json({ found: false, capability: null }, 404);
    return c.json({ found: true, capability });
  });

  app.get("/api/v1/capability-registry/tools", async (c) => {
    const registry = await capabilityRegistry(c.env);
    if (!registry) return c.json({ error: "capability_registry_unavailable" }, 503);
    const capabilityId = c.req.query("capabilityId") || undefined;
    const tools = await registry.listTools(capabilityId);
    return c.json({ tools, total: tools.length });
  });

  app.get("/api/v1/capability-registry/semantics", async (c) => {
    const registry = await capabilityRegistry(c.env);
    if (!registry) return c.json({ error: "capability_registry_unavailable" }, 503);
    const semantics = await registry.listSemantics();
    return c.json({ semantics, total: semantics.length });
  });

  app.get("/api/v1/capability-registry/routes", async (c) => {
    const registry = await capabilityRegistry(c.env);
    if (!registry) return c.json({ error: "capability_registry_unavailable" }, 503);
    const tenantId = c.req.header("x-tenant-id");
    const workspaceId = c.req.header("x-workspace-id");
    const capabilityId = c.req.query("capabilityId") || undefined;
    if (!tenantId || !workspaceId) {
      return c.json({ error: "missing x-tenant-id or x-workspace-id" }, 400);
    }
    const routes = await registry.listRoutes({
      tenantId,
      workspaceId,
      capabilityId,
    });
    return c.json({ routes, total: routes.length });
  });

  app.post("/api/v1/capability-registry/semantic", async (c) => {
    const registry = await capabilityRegistry(c.env);
    if (!registry) return c.json({ error: "capability_registry_unavailable" }, 503);
    const body = (await readRegistryBody(c.req.raw)) as {
      capability?: SemanticCapability;
      version?: string;
    } | null;
    if (!body?.capability || !isRegistrySemantic(body.capability)) {
      return c.json({ error: "invalid_semantic_capability" }, 400);
    }
    await registry.upsertSemantic(body.capability, body.version);
    return c.json({ persisted: true, id: body.capability.id }, 201);
  });

  app.post("/api/v1/capability-registry/tool", async (c) => {
    const registry = await capabilityRegistry(c.env);
    if (!registry) return c.json({ error: "capability_registry_unavailable" }, 503);
    const body = (await readRegistryBody(c.req.raw)) as {
      tool?: ToolCapability;
      registration?: CapabilityToolRegistration;
    } | null;
    if (!body?.tool || !isRegistryTool(body.tool) || !body.registration) {
      return c.json({ error: "invalid_tool_or_registration" }, 400);
    }
    await registry.upsertTool(body.tool, body.registration);
    return c.json({ persisted: true, id: body.tool.id }, 201);
  });

  app.post("/api/v1/capability-registry/route", async (c) => {
    const registry = await capabilityRegistry(c.env);
    if (!registry) return c.json({ error: "capability_registry_unavailable" }, 503);
    const tenantId = c.req.header("x-tenant-id");
    const workspaceId = c.req.header("x-workspace-id");
    const body = (await readRegistryBody(c.req.raw)) as {
      route?: CapabilityRouteDescriptor;
    } | null;
    if (!tenantId || !workspaceId || !body?.route || !isRegistryRoute(body.route)) {
      return c.json({ error: "invalid_capability_route" }, 400);
    }
    await registry.upsertRoute(body.route, tenantId, workspaceId);
    return c.json({ persisted: true, route_id: body.route.routeId }, 201);
  });

  app.get("/api/v1/capability-registry/bindings", async (c) => {
    const registry = await capabilityRegistry(c.env);
    if (!registry) return c.json({ error: "capability_registry_unavailable" }, 503);
    const tenantId = c.req.header("x-tenant-id");
    const workspaceId = c.req.header("x-workspace-id");
    const capabilityId = c.req.query("capabilityId") || undefined;
    if (!tenantId || !workspaceId) {
      return c.json({ error: "missing x-tenant-id or x-workspace-id" }, 400);
    }
    const bindings = await registry.listBindings({
      tenantId,
      workspaceId,
      capabilityId,
    });
    return c.json({ bindings, total: bindings.length });
  });

  // Host Connected Environment inventory — the versioned discovery record of
  // every asset a host exposes (MCP servers, agents, models, skills,
  // workflows, automations, schedules, tasks, plugins, native tools, connected
  // apps, runtimes, memory, resources). Capability-class granularity only —
  // tool schemas and credentials never land here. Route eligibility is a
  // separate binding; presence in inventory grants nothing.

  app.post("/api/v1/capability-registry/host-inventory", async (c) => {
    const registry = await capabilityRegistry(c.env);
    if (!registry) return c.json({ error: "capability_registry_unavailable" }, 503);
    const tenantId = c.req.header("x-tenant-id");
    const workspaceId = c.req.header("x-workspace-id");
    const body = (await readRegistryBody(c.req.raw)) as {
      asset?: HostEnvironmentAsset;
      assets?: HostEnvironmentAsset[];
    } | null;
    if (!tenantId || !workspaceId) {
      return c.json({ error: "missing x-tenant-id or x-workspace-id" }, 400);
    }
    const assets = body?.assets ?? (body?.asset ? [body.asset] : []);
    if (assets.length === 0 || !assets.every(isHostEnvironmentAsset)) {
      return c.json({ error: "invalid_host_environment_asset" }, 400);
    }
    for (const asset of assets) {
      await registry.upsertHostAsset(asset, tenantId, workspaceId);
    }
    return c.json({ persisted: true, count: assets.length }, 201);
  });

  app.get("/api/v1/capability-registry/host-inventory", async (c) => {
    const registry = await capabilityRegistry(c.env);
    if (!registry) return c.json({ error: "capability_registry_unavailable" }, 503);
    const tenantId = c.req.header("x-tenant-id");
    const workspaceId = c.req.header("x-workspace-id");
    if (!tenantId || !workspaceId) {
      return c.json({ error: "missing x-tenant-id or x-workspace-id" }, 400);
    }
    const assets = await registry.listHostAssets({
      tenantId,
      workspaceId,
      host: c.req.query("host") || undefined,
      assetKind: c.req.query("assetKind") || undefined,
    });
    return c.json({ assets, total: assets.length });
  });

  // Legacy Cascade Discovery compatibility ────────────────────────────────
  // Process-local records are explicitly non-authoritative. Callers that
  // want runtime resolution must normalize/register through the durable registry
  // endpoints above (and create the canonical ConnectionBinding through Spine).
  app.post("/api/v1/integrations/discover", async (c) => {
    const body = await c.req.json<{
      toolId: string;
      platform?: string;
      tenantId?: string;
      config?: Record<string, unknown>;
    }>();
    const tenantId = body.tenantId || c.req.header("x-tenant-id");
    if (!tenantId) {
      return c.json({ success: false, error: "Missing tenantId" }, 400);
    }

    const entry = connectorManager.registerDiscoveredTool({
      tenantId,
      toolId: body.toolId,
      platform: body.platform as any,
      config: body.config ?? {},
    });
    const persisted = await persistIntegrationRecordToD1(
      c.env,
      "discovery.register",
      { tenantId },
      entry
    );

    return c.json({
      success: true,
      authoritative: false,
      persistence: persisted ? "d1_durable" : "process_memory",
      tool: entry,
    });
  });

  app.get("/api/v1/integrations/tools", (c) => {
    const tenantId = c.req.query("tenantId") || c.req.header("x-tenant-id");
    const platform = c.req.query("platform");
    if (!tenantId) {
      return c.json({ success: false, error: "Missing tenantId" }, 400);
    }

    const tools = connectorManager.listDiscoveredTools(tenantId, platform as any);
    return c.json({
      success: true,
      authoritative: false,
      persistence: c.env?.DB || c.env?.INTEGRATION_DB ? "d1_durable" : "process_memory",
      tools,
      total: tools.length,
    });
  });

  app.get("/api/v1/integrations/tools/:id", (c) => {
    const tool = connectorManager.getDiscoveredTool(c.req.param("id"));
    if (!tool) return c.json({ success: false, error: "Tool not found" }, 404);
    return c.json({ success: true, authoritative: false, tool });
  });

  // MCP invoke ────────────────────────────────────────────────────────────
  app.post("/invoke", async (c) => {
    const body = await c.req.json<{
      capability: string;
      args: Record<string, unknown>;
    }>();
    const { capability, args } = body;

    if (!capability) return c.json({ error: "Missing 'capability'" }, 400);
    const handler = toolMap[capability];
    if (!handler) return c.json({ error: `Unknown capability: ${capability}` }, 400);

    try {
      const result = await handler(args, c.env);
      const persisted = await persistIntegrationRecordToD1(c.env, capability, args ?? {}, result);
      return c.json({
        result,
        persistence: persisted ? "d1_durable" : "process_memory",
      });
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  });

  // MCP manifest ──────────────────────────────────────────────────────────
  app.get("/manifest", (c) => {
    return c.json({
      name: "integration-management",
      version: "1.0.0",
      capabilities: Object.keys(toolMap).map((name) => {
        const [resource, action] = name.split(".");
        return { name, resource, action };
      }),
    });
  });

  return app;
}

// ── Guards ──
const HOST_ASSET_KINDS = new Set([
  "agent", "model", "skill", "workflow", "automation", "schedule", "task",
  "mcp_server", "plugin", "native_tool", "connected_app", "runtime",
  "sandbox", "browser", "memory", "resource",
]);
const HOST_LIFECYCLE = new Set(["discovered", "attached", "retired"]);
const HOST_AUTH = new Set(["unknown", "authenticated", "unauthorized", "expired", "revoked"]);
const HOST_HEALTH = new Set(["unknown", "healthy", "degraded", "unavailable"]);

function isHostEnvironmentAsset(value: unknown): value is HostEnvironmentAsset {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    typeof v.host === "string" &&
    typeof v.assetId === "string" &&
    HOST_ASSET_KINDS.has(v.assetKind as string) &&
    HOST_LIFECYCLE.has(v.lifecycleState as string) &&
    HOST_AUTH.has(v.authorizationState as string) &&
    HOST_HEALTH.has(v.healthState as string) &&
    Array.isArray(v.capabilityClasses)
  );
}

export default {
  fetch(req: Request, env: Bindings) {
    return buildApp(env).fetch(req, env);
  },
};
