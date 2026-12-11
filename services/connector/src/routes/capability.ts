/**
 * Governed provider capability surface.
 *
 * Hermes calls exactly two routes here, and neither accepts a provider name, a
 * URL or an operation from the caller. The tool capability id is looked up in
 * the durable canonical registry, the connection is verified against the tenant,
 * and the operation comes from the registry entry — so a caller cannot widen
 * what it is allowed to do by renaming its request.
 *
 * Credentials never leave this service.
 */

import { Hono } from "hono";
import { z } from "zod";

import { PERSONAL_HUBSPOT_UPDATE_TOOL, type ObservedEffect, type ToolCapability } from "@spineworkspace/capability";
import {
  getDurableTool,
  listDurableTools,
  ToolRegistryUnavailableError,
} from "../durable-tool-registry";

interface CapabilityEnv {
  EDGE_DB?: D1Database;
  LOADER?: Fetcher;
  INTEGRATION_MANAGEMENT?: Fetcher;
  SERVICE_SECRET?: string;
  ENVIRONMENT?: string;
}

const app = new Hono<{ Bindings: CapabilityEnv }>();

const DispatchSchema = z
  .object({
    tool_capability_id: z.string().min(1).max(200),
    connection_id: z.string().min(1).max(240),
    idempotency_key: z.string().min(1).max(240),
    input: z.record(z.string(), z.unknown()),
    execution_plan_id: z.string().min(1).max(240),
  })
  .strict();

/**
 * Connection registration.
 *
 * A connector definition is not a connection: one definition serves many
 * tenant-scoped connections. This records the non-secret binding state that
 * capability resolution and Governance need. Credentials are never accepted
 * here and never stored here.
 */
const RegisterConnectionSchema = z
  .object({
    connection_id: z.string().min(1).max(240),
    workspace_id: z.string().min(1).max(240),
    connector_id: z.string().min(1).max(240),
    connection_type: z.string().min(1).max(120),
    provider: z.string().min(1).max(120),
    granted_scopes: z.array(z.string().max(400)).max(100).default([]),
    status: z
      .enum(["healthy", "degraded", "expired", "revoked", "unavailable"])
      .default("unavailable"),
    owner_actor_id: z.string().max(240).optional(),
  })
  .strict();

const RevokeConnectionSchema = z
  .object({
    connection_id: z.string().max(240).optional(),
    provider: z.string().max(120).optional(),
  })
  .strict()
  .refine((value) => Boolean(value.connection_id || value.provider), {
    message: "connection_id or provider is required",
  });

const ObserveSchema = z
  .object({
    tool_capability_id: z.string().min(1).max(200),
    connection_id: z.string().min(1).max(240),
    provider_reference: z.string().max(240).optional(),
    idempotency_key: z.string().min(1).max(240),
    expected_effects: z.array(z.record(z.string(), z.unknown())).max(25).default([]),
  })
  .strict();

interface ConnectionRow {
  id: string;
  tenant_id: string;
  workspace_id: string;
  connection_type: string;
  provider: string;
  status: string;
  granted_scopes: string;
  authorization_status: string;
}

/**
 * Whether an error is a D1/SQLite "no such column" failure — the only case for
 * which the revoke path may fall back to a status-only update (an environment
 * that has not run migration 014's additive authorization_status column). Any
 * other error must propagate rather than silently degrade the revoke.
 */
function isMissingColumnError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? "");
  return /no such column|has no column|unknown column|no column named/i.test(message);
}

function unauthorized(env: CapabilityEnv, headers: Headers): boolean {
  if (!env.SERVICE_SECRET) return true;
  return headers.get("x-service-secret") !== env.SERVICE_SECRET;
}

async function loadConnection(
  env: CapabilityEnv,
  tenantId: string,
  connectionId: string
): Promise<ConnectionRow | null> {
  if (!env.EDGE_DB) return null;
  const row = await env.EDGE_DB.prepare(
    `SELECT id, tenant_id, workspace_id, connection_type, provider, status, granted_scopes, authorization_status
       FROM tenant_connections
      WHERE id = ? AND tenant_id = ?`
  )
    .bind(connectionId, tenantId)
    .first<ConnectionRow>();
  return row ?? null;
}

function registryUnavailable(
  c: { json: (body: unknown, status?: number) => Response },
  error: unknown
) {
  const status = error instanceof ToolRegistryUnavailableError ? error.status : 503;
  return c.json(
    {
      error: {
        code: "capability_registry_unavailable",
        message: "Durable capability metadata is unavailable",
        upstream_status: status,
        retryable: true,
      },
    },
    503
  );
}

/**
 * Re-check the binding on this side of the boundary. Hermes already verified
 * it, but the connector must not take that on trust.
 */
function bindingProblem(
  tool: ToolCapability | undefined,
  connection: ConnectionRow | null
): { code: string; message: string } | null {
  if (!tool) {
    return { code: "unknown_tool_capability", message: "Tool capability is not registered" };
  }
  if (!tool.enabled) {
    return { code: "tool_capability_disabled", message: "Tool capability is disabled" };
  }
  if (!connection) {
    return { code: "connection_not_found", message: "Connection not found for this tenant" };
  }
  if (connection.status !== "healthy") {
    return {
      code: `connection_${connection.status}`,
      message: `Connection is ${connection.status}`,
    };
  }
  if (connection.authorization_status !== "active") {
    return { code: "connection_authorization_inactive", message: "Connection authorization is not active" };
  }
  if (connection.provider !== tool.provider || connection.connection_type !== tool.connectionType) {
    return {
      code: "connection_provider_mismatch",
      message: "Connection does not back this tool capability",
    };
  }
  let granted: string[] = [];
  try {
    const parsed: unknown = JSON.parse(connection.granted_scopes || "[]");
    if (Array.isArray(parsed)) granted = parsed.filter((s): s is string => typeof s === "string");
  } catch {
    granted = [];
  }
  if (!tool.scopes.every((scope) => granted.includes(scope))) {
    return {
      code: "insufficient_connection_scopes",
      message: "Connection does not grant the scopes this tool capability requires",
    };
  }
  return null;
}

app.post("/internal/capability/connections", async (c) => {
  if (unauthorized(c.env, c.req.raw.headers)) return c.json({ error: "forbidden" }, 403);

  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);
  if (!c.env.EDGE_DB) return c.json({ error: "connection_store_unavailable" }, 503);

  const parsed = RegisterConnectionSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "invalid_connection", details: parsed.error.flatten() }, 400);
  }
  const body = parsed.data;

  // A connection is only useful if some durable tool capability can bind to it.
  // Recording one that nothing can use would be a silent dead end.
  let tools: readonly ToolCapability[];
  try {
    tools = await listDurableTools(c.env);
  } catch (error) {
    return registryUnavailable(c, error);
  }
  const bindable = tools.some(
    (tool) => tool.provider === body.provider && tool.connectionType === body.connection_type
  );
  if (!bindable) {
    return c.json(
      {
        error: "no_bindable_tool_capability",
        message: `No registered tool capability binds provider "${body.provider}" over connection type "${body.connection_type}"`,
      },
      409
    );
  }

  const existingHealthy = await c.env.EDGE_DB.prepare(
    `SELECT id, status FROM tenant_connections
      WHERE tenant_id = ? AND lower(provider) = lower(?) AND connection_type = ?
      ORDER BY updated_at DESC LIMIT 1`
  )
    .bind(tenantId, body.provider, body.connection_type)
    .first<{ id: string; status: string }>();
  if (existingHealthy && existingHealthy.status === "healthy") {
    return c.json(
      {
        error: "connection_ecosystem_reuse",
        connection_id: existingHealthy.id,
        message:
          "A healthy connection already exists for this provider. Bind capabilities to the existing connection via continuity / ADK — do not register a duplicate.",
      },
      409
    );
  }

  const now = new Date().toISOString();
  await c.env.EDGE_DB.prepare(
    `INSERT INTO tenant_connections
       (id, tenant_id, workspace_id, connector_id, connection_type, provider,
        granted_scopes, status, owner_actor_id, last_checked_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       workspace_id = excluded.workspace_id,
       connector_id = excluded.connector_id,
       connection_type = excluded.connection_type,
       provider = excluded.provider,
       granted_scopes = excluded.granted_scopes,
       status = excluded.status,
       owner_actor_id = excluded.owner_actor_id,
       last_checked_at = excluded.last_checked_at,
       updated_at = excluded.updated_at`
  )
    .bind(
      body.connection_id,
      tenantId,
      body.workspace_id,
      body.connector_id,
      body.connection_type,
      body.provider,
      JSON.stringify(body.granted_scopes),
      body.status,
      body.owner_actor_id ?? null,
      now,
      now,
      now
    )
    .run();

  return c.json({ registered: true, connection_id: body.connection_id, status: body.status }, 201);
});

app.post("/internal/capability/connections/revoke", async (c) => {
  if (unauthorized(c.env, c.req.raw.headers)) return c.json({ error: "forbidden" }, 403);

  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);
  const db = c.env.EDGE_DB;
  if (!db) return c.json({ error: "connection_store_unavailable" }, 503);

  const parsed = RevokeConnectionSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "invalid_revocation", details: parsed.error.flatten() }, 400);
  }

  const now = new Date().toISOString();
  const byId = Boolean(parsed.data.connection_id);
  const key = parsed.data.connection_id ?? parsed.data.provider;
  const column = byId ? "id" : "provider";

  // Binding-level revocation (09 §5 step 9 / §8 rule 9): revoke at the BINDING
  // level by ALSO setting the authorization axis so revoked bindings stop being
  // resolvable. Backward-compatible: if the additive authorization_status column
  // is absent in this environment, fall back to the operational status update so
  // the request never hard-fails.
  const revokeWith = async (withAuthorization: boolean) => {
    const setClause = withAuthorization
      ? "status = 'revoked', authorization_status = 'revoked', updated_at = ?"
      : "status = 'revoked', updated_at = ?";
    await db
      .prepare(
        `UPDATE tenant_connections SET ${setClause}
          WHERE tenant_id = ? AND ${column} = ?`
      )
      .bind(now, tenantId, key)
      .run();
  };

  try {
    await revokeWith(true);
  } catch (err) {
    // The status-only fallback exists ONLY for an environment that has not run
    // migration 014 (the additive authorization_status column). Narrow the
    // fallback to that missing-column signal so an unrelated D1 failure is not
    // silently downgraded to a partial (status-only) revoke reported as success.
    if (!isMissingColumnError(err)) throw err;
    await revokeWith(false);
  }
  return c.json({ revoked: true });
});

app.post("/internal/capability/dispatch", async (c) => {
  if (unauthorized(c.env, c.req.raw.headers)) return c.json({ error: "forbidden" }, 403);

  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const workspaceId = c.req.header("x-workspace-id");
  if (!workspaceId) return c.json({ error: "x-workspace-id required" }, 400);

  const parsed = DispatchSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json(
      { error: { code: "invalid_dispatch", message: "Invalid dispatch payload" } },
      400
    );
  }

  let tool: ToolCapability | undefined;
  try {
    tool = await getDurableTool(c.env, parsed.data.tool_capability_id);
  } catch (error) {
    return registryUnavailable(c, error);
  }
  const connection = await loadConnection(c.env, tenantId, parsed.data.connection_id);
  const problem = connection && connection.workspace_id !== workspaceId
    ? { code: "connection_workspace_mismatch", message: "Connection is not in this workspace" }
    : bindingProblem(tool, connection);
  if (problem || !tool || !connection) {
    return c.json(
      { error: problem ?? { code: "binding_unavailable", message: "Binding unavailable" } },
      409
    );
  }

  if (!c.env.LOADER) {
    return c.json(
      {
        error: {
          code: "provider_transport_unavailable",
          message: "No provider transport is bound; nothing was dispatched",
          retryable: true,
        },
      },
      503
    );
  }

  // The operation is rehydrated by exact versioned tool id from the durable
  // registry, never accepted from the caller and never re-selected here.
  const personal = tool.id === PERSONAL_HUBSPOT_UPDATE_TOOL;
  const connectionPath = encodeURIComponent(connection.id);
  const dispatchPath = personal
    ? `/internal/personal-hubspot/grants/${connectionPath}/update`
    : `/internal/connections/${connectionPath}/operations/${encodeURIComponent(tool.operation)}`;
  const res = await c.env.LOADER.fetch(
    new Request(
      `https://loader${dispatchPath}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-service-secret": c.env.SERVICE_SECRET!,
          "x-tool-capability-id": tool.id,
          "x-actor-id": c.req.header("x-actor-id") ?? "",
          "x-tenant-id": tenantId,
          "x-workspace-id": connection.workspace_id,
          "x-idempotency-key": parsed.data.idempotency_key,
          "x-correlation-id": c.req.header("x-correlation-id") ?? crypto.randomUUID(),
        },
        body: JSON.stringify(personal ? parsed.data.input : {
          provider: tool.provider,
          operation: tool.operation,
          input: parsed.data.input,
          idempotency_key: parsed.data.idempotency_key,
          execution_plan_id: parsed.data.execution_plan_id,
        }),
      }
    )
  ).catch(() => null);

  if (!res) {
    return c.json(
      {
        error: {
          code: "provider_transport_failed",
          message: "Provider transport did not respond",
          retryable: true,
        },
      },
      502
    );
  }

  const body = (await res.json().catch(() => ({}))) as {
    provider_reference?: string;
    id?: string;
    error?: { code?: string; message?: string };
  };

  if (!res.ok) {
    return c.json(
      {
        error: {
          code: body.error?.code ?? "provider_rejected",
          message: body.error?.message ?? `Provider transport returned ${res.status}`,
          retryable: res.status >= 500,
        },
      },
      res.status >= 500 ? 502 : 409
    );
  }

  // A transport acknowledgement is never permission to invent a provider id
  // or project a claimed sent message into the canonical entity store.
  const providerRef = body.provider_reference ?? body.id;

  return c.json({
    acknowledged: (body as { acknowledged?: unknown }).acknowledged === true,
    provider_reference: providerRef,
    raw: (providerRef ? { ...body, provider_reference: providerRef, id: providerRef } : body) as Record<string, unknown>,
  });
});

app.post("/internal/capability/observe", async (c) => {
  if (unauthorized(c.env, c.req.raw.headers)) return c.json({ error: "forbidden" }, 403);

  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const workspaceId = c.req.header("x-workspace-id");
  if (!workspaceId) return c.json({ error: "x-workspace-id required" }, 400);

  const parsed = ObserveSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: { code: "invalid_observe", message: "Invalid observe payload" } }, 400);
  }

  let tool: ToolCapability | undefined;
  try {
    tool = await getDurableTool(c.env, parsed.data.tool_capability_id);
  } catch (error) {
    return registryUnavailable(c, error);
  }
  const connection = await loadConnection(c.env, tenantId, parsed.data.connection_id);
  if (
    bindingProblem(tool, connection) || !tool || !connection ||
    connection.workspace_id !== workspaceId || !parsed.data.provider_reference
  ) {
    // Nothing observed. Reconciliation then refuses to report completion —
    // an unobservable execution is never treated as a successful one.
    return c.json({ observed_effects: [] });
  }

  if (!c.env.LOADER) return c.json({ observed_effects: [] });
  const requestedAt = Date.now();
  const personal = tool.id === PERSONAL_HUBSPOT_UPDATE_TOOL;
  const connectionPath = encodeURIComponent(connection.id);
  const observePath = personal
    ? `/internal/personal-hubspot/grants/${connectionPath}/observe`
    : `/internal/connections/${connectionPath}/records/${encodeURIComponent(parsed.data.provider_reference)}`;
  const res = await c.env.LOADER.fetch(
    new Request(
      `https://loader${observePath}`,
      {
        method: personal ? "POST" : "GET",
        headers: {
          ...(personal ? { "x-provider-reference": parsed.data.provider_reference } : {}),
          "x-service-secret": c.env.SERVICE_SECRET!,
          "x-tool-capability-id": tool.id,
          "x-actor-id": c.req.header("x-actor-id") ?? "",
          "x-tenant-id": tenantId,
          "x-workspace-id": connection.workspace_id,
          "x-correlation-id": c.req.header("x-correlation-id") ?? crypto.randomUUID(),
        },
      }
    )
  ).catch(() => null);
  if (!res?.ok) return c.json({ observed_effects: [] });
  const body = await res.json().catch(() => null) as {
    record?: Record<string, unknown>;
    observation?: {
      source?: string; tenant_id?: string; workspace_id?: string;
      connection_id?: string; provider?: string; target_id?: string; observed_at?: string;
    };
  } | null;
  const observation = body?.observation;
  const observedAt = observation?.observed_at ? Date.parse(observation.observed_at) : NaN;
  if (
    !body?.record || typeof body.record !== "object" || Array.isArray(body.record) ||
    observation?.source !== "provider_read_back" ||
    observation.tenant_id !== tenantId || observation.workspace_id !== workspaceId ||
    observation.connection_id !== connection.id || observation.provider !== tool.provider ||
    observation.target_id !== parsed.data.provider_reference ||
    !Number.isFinite(observedAt) || observedAt < requestedAt || observedAt > Date.now()
  ) return c.json({ observed_effects: [] });
  const record = body.record;

  // The signature comes from the same exact durable tool version as dispatch,
  // so reconciliation compares like with like.
  const observed: ObservedEffect = {
    kind: tool.effectSignature.kind,
    operation: tool.effectSignature.operation,
    targetType: tool.effectSignature.targetType,
    targetId: parsed.data.provider_reference,
    observedAt: observation.observed_at!,
    source: "provider_read_back",
    attributes: record,
  };

  return c.json({ observed_effects: [observed] });
});

export default app;
