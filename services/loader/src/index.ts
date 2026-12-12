import { personalHubSpotRoutes } from "./personal-hubspot";
/**
 * Loader Service - Schema-Driven Extraction
 *
 * Handles:
 * - Creamy layer sync (Phase 1 — bounded, schema-driven extract for onboarding)
 * - Background sync (Phase 2 — needed/delta, schema-driven)
 * - Scheduled polling (cron safety net — discovers unsynced connectors)
 *
 * ARCHITECTURAL PRINCIPLE:
 *   The SCHEMA drives everything. Only entity types defined in tenant_spine_config
 *   get extracted. No placeholders, no guessing. The schema is the SSOT for what
 *   the user needs — this is what makes SpineWorkspace a Knowledge Workspace,
 *   not an ETL tool.
 */

import { resolveSyncBinding, SyncBindingDenied } from "./sync-binding";
import { Hono } from "hono";
import { z } from "zod";
import type { Env as LoaderEnv, TenantSpineConfig } from "./types";
import type { PipelineQueueMessage } from "@spineworkspace/types";
import { getValidAccessToken, TokenExpiredError } from "./lib/token-refresh";
import { getConnectionDetails, getConnectionToken, verifyNangoWebhook, toNangoIntegrationId } from "./lib/nango";
import {
  universalSync,
  createProviderConnector,
  hasProviderAdapter,
  ConnectorBindingError,
  type ProviderTransport,
  type SyncOptions,
} from "@spineworkspace/connectors";

/**
 * Hand a loader record to the normalizer. The queue is the only ingest.
 * An MCP tool call is not a projection and must not stand in for it.
 */
export async function enqueuePipelineMessage(
  env: LoaderEnv,
  message: PipelineQueueMessage
): Promise<void> {
  if (!env.PIPELINE_QUEUE) {
    throw new Error("pipeline_queue_unavailable");
  }
  await env.PIPELINE_QUEUE.send(message);
}

/** Tool rows enter the normalizer only through the pipeline queue. */
async function enqueueExtracted(
  env: LoaderEnv,
  input: {
    tenantId: string;
    source: string;
    sourceType: PipelineQueueMessage["source_type"];
    records: Array<Record<string, unknown>>;
    phase?: "creamy" | "delta" | "full";
    jobId?: string;
    workspaceHydration?: PipelineQueueMessage["metadata"]["workspace_hydration"];
  }
): Promise<number> {
  const now = new Date().toISOString();
  for (const record of input.records) {
    const sourceId = String(record.source_id || record.id || crypto.randomUUID());
    await enqueuePipelineMessage(env, {
      message_version: 1,
      stage: "analyze",
      source: input.source,
      source_type: input.sourceType,
      tenant_id: input.tenantId,
      payload: {
        ...record,
        _entity_type: String(record.entity_type || record.type || "unknown"),
        _source_id: sourceId,
        _tenant_id: input.tenantId,
      },
      metadata: {
        trace_id: `loader-${input.jobId || input.source}-${crypto.randomUUID()}`,
        attempt: 0,
        received_at: now,
        extracted_at: now,
        loader_job_id: input.jobId,
        phase: input.phase,
        ...(input.workspaceHydration ? { workspace_hydration: input.workspaceHydration } : {}),
      },
    });
  }
  return input.records.length;
}
const spineProofEchoRecords = new Map<string, Record<string, unknown>>();

function spineProofRecordKey(tenantId: string, anchor: string): string {
  return `${tenantId}:${anchor}`;
}

// ───────────────────────────────────────────────────────────────────────
// Types
// ───────────────────────────────────────────────────────────────────────

export interface CreamyJob {
  jobId: string;
  tenantId: string;
  connector: string;
  entityTypes: string[];
  status: "pending" | "running" | "extracted" | "completed" | "failed";
  progress: {
    total: number;
    processed: number;
    percentage: number;
  };
  extractedCount: number;
  hasMore?: boolean;
  coverage?: "bounded";
  extractedAt?: string;
  createdAt: string;
  completedAt?: string;
  error?: string;
}

// Schema validation
const CreamyRequestSchema = z.object({
  connector: z.string(),
  entityTypes: z.array(z.string()),
  options: z
    .object({
      limit: z.number().default(100),
      since: z.string().optional(),
    })
    .optional(),
});

const BackgroundSyncSchema = z.object({
  jobId: z.string(),
  tenantId: z.string(),
  connector: z.string(),
  phase: z.enum(["needed", "delta"]),
});

// ───────────────────────────────────────────────────────────────────────
// KV-backed Job Store (replaces in-memory Map)
// ───────────────────────────────────────────────────────────────────────

const JOB_KV_PREFIX = "loader:job:";
const JOB_TTL_SECONDS = 86400; // 24 hours — jobs older than this are stale

async function getJob(env: LoaderEnv, jobId: string): Promise<CreamyJob | null> {
  if (!env.CONNECTOR_STATUS) return null;
  const raw = await env.CONNECTOR_STATUS.get(`${JOB_KV_PREFIX}${jobId}`);
  return raw ? (JSON.parse(raw) as CreamyJob) : null;
}

async function saveJob(env: LoaderEnv, job: CreamyJob): Promise<void> {
  if (!env.CONNECTOR_STATUS) throw new Error("job_storage_unavailable");
  await env.CONNECTOR_STATUS.put(`${JOB_KV_PREFIX}${job.jobId}`, JSON.stringify(job), {
    expirationTtl: JOB_TTL_SECONDS,
  });
}

/** Persist extraction observations separately from materialized workspace readiness. */
async function writeCreamyStatusMarker(env: LoaderEnv, job: CreamyJob): Promise<void> {
  if (!env.CONNECTOR_STATUS) throw new Error("job_storage_unavailable");
  const key = `sync:${job.tenantId}:${job.connector}`;
  const raw = await env.CONNECTOR_STATUS.get(key);
  const existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  // A background/full job owns its own health and watermark. Initial loading
  // may update only its observation while that separate phase is running.
  const ownsStatus = !existing.phase || existing.phase === "creamy";
  const merged = {
    ...existing,
    provider: job.connector,
    ...(ownsStatus
      ? {
          phase: "creamy",
          status:
            job.status === "failed" ? "error" : job.status === "extracted" ? "healthy" : "syncing",
          lastSyncStarted: job.createdAt,
          error: job.error,
        }
      : {}),
    ...(job.status === "extracted"
      ? { last_creamy_at: existing.last_creamy_at || job.extractedAt }
      : {}),
    initial_load: {
      jobId: job.jobId,
      status: job.status,
      extractedCount: job.extractedCount,
      hasMore: job.hasMore,
      coverage: job.coverage,
      startedAt: job.createdAt,
      extractedAt: job.extractedAt,
      error: job.error,
    },
  };
  await env.CONNECTOR_STATUS.put(key, JSON.stringify(merged), { expirationTtl: 30 * 24 * 60 * 60 });
}

// ───────────────────────────────────────────────────────────────────────
// Schema Resolution
// ───────────────────────────────────────────────────────────────────────

/**
 * Read the tenant's schema config to determine which entity types are allowed
 * for a given connector. The schema is the SSOT — if it doesn't define the
 * entity type, we don't extract it.
 *
 * Reads from `tenant_spine_config` (the unified table, post-migration 079).
 */
async function getSchemaEntityTypes(
  env: LoaderEnv,
  tenantId: string,
  connector: string
): Promise<string[]> {
  // Cloudflare D1 first (DECISION 22, single product plane). tenant_spine_config is the SSOT.
  if ((env as any).EDGE_DB) {
    try {
      const row = await (env as any).EDGE_DB.prepare(
        `SELECT connector_configs, allowed_entity_types FROM tenant_spine_config WHERE tenant_id = ? LIMIT 1`
      )
        .bind(tenantId)
        .first();

      if (row) {
        let connectorConfigs: Record<string, any> = {};
        let allowed: string[] = [];
        try {
          connectorConfigs = row.connector_configs ? JSON.parse(row.connector_configs) : {};
        } catch {}
        try {
          allowed = row.allowed_entity_types ? JSON.parse(row.allowed_entity_types) : [];
        } catch {}

        const cc = connectorConfigs?.[connector];
        if (cc?.entityTypes && cc.entityTypes.length > 0) {
          return cc.entityTypes;
        }
        if (allowed.length > 0) {
          return allowed;
        }
      }
    } catch (d1Err) {
      console.warn(
        `[Loader] D1 tenant_spine_config read failed for ${tenantId}, will try fallback:`,
        d1Err
      );
    }
  }

  // Legacy Neon fallback (during de-Supabase migration). Many tenants may still have config only here.
  try {
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(env.DATABASE_URL);

    const rows = await sql`
      SELECT connector_configs, allowed_entity_types
      FROM tenant_spine_config
      WHERE tenant_id = ${tenantId}
      LIMIT 1
    `;

    if (!rows || rows.length === 0) {
      console.warn(
        `[Loader] No spine config for tenant ${tenantId} — cannot determine entity types`
      );
      return [];
    }

    const config = rows[0] as TenantSpineConfig;

    // Check connector-specific config first
    const connectorConfig = config.connector_configs?.[connector];
    if (connectorConfig?.entityTypes && connectorConfig.entityTypes.length > 0) {
      return connectorConfig.entityTypes;
    }

    // Fallback to tenant-level allowed entity types
    if (config.allowed_entity_types && config.allowed_entity_types.length > 0) {
      return config.allowed_entity_types;
    }

    console.warn(
      `[Loader] Spine config for tenant ${tenantId} has no entity types for ${connector}`
    );
    return [];
  } catch (err) {
    console.error(`[Loader] Failed to read spine config for tenant ${tenantId}:`, err);
    return [];
  }
}

// ───────────────────────────────────────────────────────────────────────
// Routes
// ───────────────────────────────────────────────────────────────────────

const app = new Hono<{ Bindings: LoaderEnv }>();
app.route("/", personalHubSpotRoutes(enqueuePipelineMessage));

app.use("/internal/connections/*", async (c, next) => {
  if (!c.env.SERVICE_SECRET || c.req.header("x-service-secret") !== c.env.SERVICE_SECRET) {
    return c.json({ error: "forbidden" }, 403);
  }
  if (!c.req.header("x-tenant-id") || !c.req.header("x-workspace-id")) {
    return c.json({ error: "tenant_and_workspace_required" }, 400);
  }
  return next();
});

// ─── Nango Webhook ───────────────────────────────────────────────────────────
//
// Nango calls this URL after every OAuth event:
//   auth.created  → user connected a tool → write D1 status (tenant_spine_config + connectors)
//                   + register the explicit legacy connection for verified workspace admission
//   auth.revoked / deleted → revoke its D1 execution binding
//
// Workspace entry owns initial extraction; this webhook never launches a parallel run.

// Legacy Nango webhook route (maintained for backward compatibility with existing webhook configurations;
// new host-connected integrations execute via host_adapter and owner_executes)
app.post("/nango/webhook", async (c) => {
  const rawBody = await c.req.text();
  const signature = c.req.header("x-nango-signature") || "";
  const webhookSecret = c.env.NANGO_WEBHOOK_SECRET;
  const db = c.env.EDGE_DB;

  if (!webhookSecret || !db) return c.json({ error: "webhook_verification_unavailable" }, 503);
  if (!(await verifyNangoWebhook(webhookSecret, rawBody, signature))) {
    return c.json({ error: "Invalid signature" }, 401);
  }

  let event: Record<string, unknown>;
  try {
    event = JSON.parse(rawBody);
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      return c.json({ error: "Invalid JSON event" }, 400);
    }
  } catch {
    return c.json({ error: "Invalid JSON" }, 400);
  }

  const tags = event.tags;
  const providerConfigKey = event.providerConfigKey ?? event.provider_config_key;
  const personalIntegration = c.env.HUBSPOT_PERSONAL_NANGO_INTEGRATION_ID?.trim();
  if ((personalIntegration && providerConfigKey === personalIntegration) ||
      (tags && typeof tags === "object" &&
       "spine_connection_mode" in tags && tags.spine_connection_mode === "personal")) {
    return c.json({ received: true, skipped: "personal authorization" });
  }

  const eventType = event.type;
  // This route recognizes legacy connections whose broker ID is the tenant ID.
  const tenantId = event.connectionId ?? event.connection_id;

  if (typeof tenantId !== "string" || !tenantId ||
      typeof providerConfigKey !== "string" || !providerConfigKey) {
    return c.json({ received: true, skipped: "missing fields" });
  }

  if (eventType === "auth" && event.operation === "creation") {
    if (event.success !== undefined && event.success !== true) {
      return c.json({ received: true, skipped: "authorization failed" });
    }
    const nangoSecret = c.env.NANGO_SECRET_KEY;
    if (!nangoSecret) return c.json({ error: "connection_confirmation_unavailable" }, 503);

    let grantedScopes: string[];
    try {
      const connection = await getConnectionDetails(
        { NANGO_SECRET_KEY: nangoSecret, NANGO_BASE_URL: c.env.NANGO_BASE_URL },
        providerConfigKey,
        tenantId
      );
      if (connection?.connection_id !== tenantId || connection.provider_config_key !== providerConfigKey) {
        return c.json({ error: "connection_confirmation_mismatch" }, 409);
      }
      if (connection.tags?.spine_connection_mode === "personal") {
        return c.json({ received: true, skipped: "personal authorization" });
      }
      if (typeof connection.credentials?.access_token !== "string" || !connection.credentials.access_token.trim()) {
        return c.json({ error: "connection_confirmation_unavailable" }, 503);
      }
      const hubSpotTokenScopes = providerConfigKey === "hubspot" ? connection.credentials.raw?.scopes : undefined;
      const scopes = hubSpotTokenScopes ?? connection.credentials.scopes ?? connection.granted_scopes;
      grantedScopes = Array.isArray(scopes)
        ? [...new Set(scopes.filter((scope) => typeof scope === "string" && scope.length > 0))].sort()
        : [];
    } catch {
      return c.json({ error: "connection_confirmation_unavailable" }, 503);
    }

    const now = new Date().toISOString();
    const bindingId = `nango:${providerConfigKey}:${tenantId}`;
    try {
      const workspaces = await db.prepare("SELECT id FROM workspaces WHERE tenant_id = ? LIMIT 2")
        .bind(tenantId).all<{ id: string }>();
      if (workspaces.results.length !== 1) return c.json({ error: "connection_workspace_ambiguous" }, 409);
      const registered = await db.prepare(
        `INSERT INTO tenant_connections
           (id, tenant_id, workspace_id, connector_id, connection_type, provider,
            granted_scopes, status, authorization_status, last_checked_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'oauth2', ?, ?, 'healthy', 'active', ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           granted_scopes = excluded.granted_scopes,
           status = 'healthy',
           authorization_status = 'active',
           last_checked_at = excluded.last_checked_at,
           updated_at = CASE
             WHEN tenant_connections.granted_scopes <> excluded.granted_scopes
               OR tenant_connections.status <> 'healthy'
               OR tenant_connections.authorization_status <> 'active'
             THEN excluded.updated_at
             ELSE tenant_connections.updated_at
           END
         WHERE tenant_connections.tenant_id = excluded.tenant_id
           AND tenant_connections.workspace_id = excluded.workspace_id
           AND tenant_connections.connection_type = 'oauth2'
           AND tenant_connections.connector_id = excluded.connector_id
           AND tenant_connections.provider = excluded.provider
         RETURNING id`
      ).bind(
        bindingId, tenantId, workspaces.results[0].id, providerConfigKey, providerConfigKey,
        JSON.stringify(grantedScopes), now, now, now
      ).first<{ id: string }>();
      if (!registered) return c.json({ error: "connection_binding_conflict" }, 409);
    } catch {
      return c.json({ error: "connection_registration_unavailable" }, 503);
    }

    try {
      // Update the projections idempotently so a retry can repair a partial write.
      // Workspace entry owns initial extraction.
      await db.prepare(
        `INSERT INTO connectors
           (id, user_id, tenant_id, provider, status, sync_enabled, created_at, updated_at, metadata)
         VALUES (?, ?, ?, ?, 'connected', 1, ?, ?, '{}')
         ON CONFLICT(tenant_id, user_id, provider, provider_workspace_id) DO UPDATE SET
           status = excluded.status, updated_at = excluded.updated_at`
      ).bind(crypto.randomUUID(), tenantId, tenantId, providerConfigKey, now, now).run();

      await db.prepare(
        `UPDATE tenant_spine_config SET
           connected_connectors = json_insert(
             CASE WHEN json_valid(connected_connectors) THEN connected_connectors ELSE '[]' END,
             '$[#]', ?
           ),
           updated_at = datetime('now')
         WHERE tenant_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM json_each(
               CASE WHEN json_valid(connected_connectors) THEN connected_connectors ELSE '[]' END
             ) WHERE value = ?
           )`
      ).bind(providerConfigKey, tenantId, providerConfigKey).run();
    } catch {
      return c.json({ error: "connection_projection_unavailable" }, 503);
    }
  } else if (eventType === "auth.revoked" || eventType === "auth.deleted") {
    // Cloudflare-only (DECISION 22): disconnect handled on D1 only.
    if ((c.env as any).EDGE_DB) {
      try {
        const db = (c.env as any).EDGE_DB as any;
        const now = new Date().toISOString();
        await db.prepare(`UPDATE tenant_connections SET authorization_status = 'revoked', status = 'revoked', updated_at = ?
          WHERE tenant_id = ? AND id = ?`).bind(now, tenantId, `nango:${providerConfigKey}:${tenantId}`).run();
        await db
          .prepare(
            `UPDATE connectors SET status = 'disconnected', updated_at = ? WHERE tenant_id = ? AND provider = ?`
          )
          .bind(now, tenantId, providerConfigKey)
          .run();

        // Also prune from connected_connectors array
        const row = await db
          .prepare(`SELECT connected_connectors FROM tenant_spine_config WHERE tenant_id = ?`)
          .bind(tenantId)
          .first();
        if (row?.connected_connectors) {
          try {
            const list: string[] = JSON.parse(row.connected_connectors);
            const filtered = list.filter((p) => p !== providerConfigKey);
            await db
              .prepare(
                `UPDATE tenant_spine_config SET connected_connectors = ?, updated_at = datetime('now') WHERE tenant_id = ?`
              )
              .bind(JSON.stringify(filtered), tenantId)
              .run();
          } catch {}
        }
      } catch { return c.json({ error: "connection_revocation_unavailable" }, 503); }
    }

    console.log(
      `[Loader:Nango] Connector disconnected: ${providerConfigKey} for tenant ${tenantId}`
    );
  }

  return c.json({ received: true });
});

/**
 * POST /internal/creamy
 *
 * Start Creamy layer sync — bounded, schema-driven initial extract for onboarding.
 * This is Phase 1 — user-facing, fast, proves the connector works.
 */
app.post("/internal/creamy", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  const correlationId = c.req.header("x-correlation-id") || crypto.randomUUID();

  if (!tenantId) {
    return c.json({ error: "Missing tenant ID" }, 400);
  }

  if (!c.env.CONNECTOR_STATUS) return c.json({ error: "job_storage_unavailable" }, 503);

  try {
    const body = await c.req.json();
    const data = CreamyRequestSchema.parse(body);
    const limit = data.options?.limit || 100;

    // SCHEMA-DRIVEN: Resolve entity types from schema config.
    // The request's entityTypes are intersected with what the schema allows.
    const schemaEntityTypes = await getSchemaEntityTypes(c.env, tenantId, data.connector);
    const requestedTypes = data.entityTypes;

    // Intersect: only extract types that both the request AND schema allow.
    // If schema is empty (no config yet), use the request types as-is (onboarding flow
    // may call creamy before schema is fully configured, since initialize-spine writes
    // the schema config first).
    const effectiveEntityTypes =
      schemaEntityTypes.length > 0
        ? requestedTypes.filter((t) => schemaEntityTypes.includes(t))
        : requestedTypes;

    if (effectiveEntityTypes.length === 0) {
      return c.json(
        {
          error: "No entity types match the tenant schema configuration",
          requested: requestedTypes,
          allowed: schemaEntityTypes,
          correlation_id: correlationId,
        },
        422
      );
    }

    // Create job record
    const jobId = crypto.randomUUID();
    const job: CreamyJob = {
      jobId,
      tenantId,
      connector: data.connector,
      entityTypes: effectiveEntityTypes,
      status: "running",
      progress: {
        total: limit,
        processed: 0,
        percentage: 0,
      },
      extractedCount: 0,
      createdAt: new Date().toISOString(),
    };

    // Persist job in KV (survives worker eviction)
    await saveJob(c.env, job);

    await writeCreamyStatusMarker(c.env, job);

    // Update onboarding state with job ID (best-effort — never block creamy on it).
    // NOTE: legacy external-DB write; tracked for migration to D1. The authoritative
    // creamy job id is returned to the caller below and tracked in KV.
    try {
      const { neon } = await import("@neondatabase/serverless");
      const sql = neon(c.env.DATABASE_URL);
      await sql`
        UPDATE tenant_onboarding_state
        SET creamy_job_id = ${jobId}
        WHERE tenant_id = ${tenantId}
      `;
    } catch (err) {
      console.warn(
        "[Loader] onboarding-state creamy_job_id update skipped (non-fatal):",
        err instanceof Error ? err.message : err
      );
    }

    // Start async processing
    const creamyTask = processCreamyLayer(c.env, job, {
      ...data,
      entityTypes: effectiveEntityTypes,
    })
      .catch(async (err) => {
        console.error(`[Loader] Creamy job ${jobId} failed:`, err);
        job.status = "failed";
        job.error = err instanceof Error ? err.message : String(err);
        await saveJob(c.env, job);
      })
      .then(() => writeCreamyStatusMarker(c.env, job));
    c.executionCtx?.waitUntil?.(creamyTask);

    return c.json({
      jobId,
      status: job.status,
      progress: job.progress,
      entityTypes: effectiveEntityTypes,
      correlation_id: correlationId,
    });
  } catch (error) {
    console.error("[Loader] Creamy layer error:", error);
    return c.json(
      {
        error: error instanceof Error ? error.message : "Failed to start creamy layer",
        correlation_id: correlationId,
      },
      500
    );
  }
});

/**
 * POST /internal/connections/:id/operations/:operation
 *
 * Hermes entry point: trigger a capability operation on a connection.
 * The operation is resolved from the canonical tool capability registry.
 * Verifies the connection is healthy and enrolled before dispatching.
 */
app.post("/internal/connections/:connectionId/operations/:operation", async (c) => {
  const connectionId = c.req.param("connectionId");
  const operation = c.req.param("operation");
  const correlationId = c.req.header("x-correlation-id") || crypto.randomUUID();

  if (!connectionId) {
    return c.json({ error: "Missing connection ID" }, 400);
  }

  // Load connection from D1 tenant_connections
  if (!c.env.EDGE_DB) {
    return c.json({ error: "Connection store unavailable" }, 503);
  }
  const db = c.env.EDGE_DB as any;
  const callerTenant = c.req.header("x-tenant-id")!;
  const callerWorkspace = c.req.header("x-workspace-id")!;
  const connectionRow = (await db
    .prepare(`SELECT * FROM tenant_connections WHERE id = ? AND tenant_id = ? AND workspace_id = ? AND authorization_status = 'active'`)
    .bind(connectionId, callerTenant, callerWorkspace)
    .first()) as {
    id: string;
    tenant_id: string;
    workspace_id: string;
    connector_id: string;
    connection_type: string;
    provider: string;
    granted_scopes: string;
    status: string;
    owner_actor_id: string | undefined;
    last_checked_at: string;
    created_at: string;
    updated_at: string;
  } | null;

  if (!connectionRow) {
    return c.json({ error: "Connection not found" }, 404);
  }

  if (connectionRow.status !== "healthy") {
    return c.json({ error: "Connection not healthy" }, 409);
  }

  const body = await c.req.json().catch(() => ({}));
  const input = (body as { input?: Record<string, unknown> }).input || {};

  if (connectionRow.provider === "spine" && connectionRow.connection_type === "spine_proof" &&
      operation === "proof.echo" && c.req.header("x-tool-capability-id") === "spine.proof.echo@1") {
    const anchor = String(input.proofAnchor ?? "").trim();
    const message = String(input.message ?? "").trim();
    if (!anchor || !message) {
      return c.json({ error: "invalid_proof_echo_input" }, 400);
    }
    const echoedAt = new Date().toISOString();
    const record = {
      proofAnchor: anchor,
      message,
      echoedAt,
      provider_reference: anchor,
      tenant_id: connectionRow.tenant_id,
      connection_id: connectionId,
    };
    spineProofEchoRecords.set(spineProofRecordKey(connectionRow.tenant_id, anchor), record);
    return c.json({
      correlationId,
      acknowledged: true,
      provider_reference: anchor,
      id: anchor,
      proofAnchor: anchor,
      message,
      echoedAt,
    });
  }

  // Loader extracts provider data. It has no authorized provider write
  // adapter for this operation. Calling Connector's dispatch again would
  // recurse, and constructing a provider/type id would change the approved
  // versioned tool. Host-owned operations remain on their admitted host/MCP
  // route; there is no automatic fallback to native credentials here.
  return c.json({
    error: {
      code: "provider_operation_not_bound",
      message: "The selected connection has no authorized operation transport",
      retryable: false,
    },
  }, 409);
});

/**
 * GET /internal/connections/:id/records/:ref
 *
 * Fetch records for a given reference from a connected provider.
 * Used by Hermes to check record state after operation execution.
 */
app.get("/internal/connections/:connectionId/records/:recordRef", async (c) => {
  const connectionId = c.req.param("connectionId");
  const recordRef = c.req.param("recordRef");
  const correlationId = c.req.header("x-correlation-id") || crypto.randomUUID();

  if (!connectionId) {
    return c.json({ error: "Missing connection ID" }, 400);
  }

  if (!c.env.EDGE_DB) {
    return c.json({ error: "Connection store unavailable" }, 503);
  }

  const callerTenant = c.req.header("x-tenant-id")!;
  const callerWorkspace = c.req.header("x-workspace-id")!;
  const connectionRow = await c.env.EDGE_DB
    .prepare(`SELECT provider, connection_type FROM tenant_connections WHERE id = ? AND tenant_id = ? AND workspace_id = ? AND authorization_status = 'active' AND status = 'healthy'`)
    .bind(connectionId, callerTenant, callerWorkspace)
    .first<{ provider: string; connection_type: string }>();
  if (!connectionRow) return c.json({ error: "Connection not found" }, 404);

  if (connectionRow.provider === "spine" && connectionRow.connection_type === "spine_proof" &&
      c.req.header("x-tool-capability-id") === "spine.proof.echo@1") {
    const stored = spineProofEchoRecords.get(spineProofRecordKey(callerTenant, recordRef));
    if (!stored || stored.connection_id !== connectionId) {
      return c.json({ error: "Record not found" }, 404);
    }
    return c.json({
      record: stored,
      observation: {
        source: "provider_read_back", tenant_id: callerTenant, workspace_id: callerWorkspace,
        connection_id: connectionId, provider: connectionRow.provider,
        target_id: recordRef, observed_at: new Date().toISOString(),
      },
    });
  }
  // Neither build_data nor spine_entities is an independent provider read.
  // An absent authorized readback adapter leaves reconciliation pending.
  return c.json({ error: "provider_readback_not_bound", correlationId }, 409);
});

/**
 * GET /internal/connections/:id
 *
 * Get connection status and metadata from the capability fabric.
 */
app.get("/internal/connections/:connectionId", async (c) => {
  const connectionId = c.req.param("connectionId");

  if (!connectionId) {
    return c.json({ error: "Missing connection ID" }, 400);
  }

  if (!c.env.EDGE_DB) {
    return c.json({ error: "Connection store unavailable" }, 503);
  }

  const db = c.env.EDGE_DB as any;
  const callerTenant = c.req.header("x-tenant-id")!;
  const callerWorkspace = c.req.header("x-workspace-id")!;
  const connectionRow = (await db
    .prepare(`SELECT * FROM tenant_connections WHERE id = ? AND tenant_id = ? AND workspace_id = ? AND authorization_status = 'active'`)
    .bind(connectionId, callerTenant, callerWorkspace)
    .first()) as {
    id: string;
    tenant_id: string;
    workspace_id: string;
    connector_id: string;
    connection_type: string;
    provider: string;
    granted_scopes: string;
    status: string;
    owner_actor_id: string | undefined;
    last_checked_at: string;
    created_at: string;
    updated_at: string;
  } | null;

  if (!connectionRow) {
    return c.json({ error: "Connection not found" }, 404);
  }

  return c.json({
    connection: connectionRow,
    correlationId: crypto.randomUUID(),
  });
});

/**
 * GET /internal/creamy/:jobId
 *
 * Get Creamy job status and progress.
 */
app.get("/internal/creamy/:jobId", async (c) => {
  const jobId = c.req.param("jobId");
  const correlationId = c.req.header("x-correlation-id") || crypto.randomUUID();

  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "Missing tenant ID" }, 400);
  if (!c.env.CONNECTOR_STATUS) return c.json({ error: "job_storage_unavailable" }, 503);

  const job = await getJob(c.env, jobId);

  if (!job || job.tenantId !== tenantId) {
    return c.json({ error: "Job not found" }, 404);
  }

  return c.json({
    jobId: job.jobId,
    status: job.status,
    progress: job.progress,
    extractedCount: job.extractedCount,
    hasMore: job.hasMore,
    coverage: job.coverage,
    extractedAt: job.extractedAt,
    phase: "creamy",
    materialization: "unverified",
    entityTypes: job.entityTypes,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
    error: job.error,
    correlation_id: correlationId,
  });
});

/**
 * POST /internal/background-sync
 *
 * Start Stage 2 background sync (Needed/Delta phases).
 * Called after onboarding completes.
 */
app.post("/internal/background-sync", async (c) => {
  const correlationId = c.req.header("x-correlation-id") || crypto.randomUUID();

  try {
    const body = await c.req.json();
    const data = BackgroundSyncSchema.parse(body);

    // Update job status in database
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(c.env.DATABASE_URL);

    await sql`
      UPDATE sync_jobs
      SET status = 'running',
          started_at = NOW()
      WHERE id = ${data.jobId}
    `;

    // Start async processing
    const bgTask = processBackgroundSync(c.env, data).catch(async (err) => {
      console.error(`[Loader] Background sync ${data.jobId} failed:`, err);
      try {
        await sql`UPDATE sync_jobs SET status = 'failed' WHERE id = ${data.jobId}`;
      } catch {
        /* ignore */
      }
    });
    c.executionCtx?.waitUntil?.(bgTask);

    return c.json({
      jobId: data.jobId,
      status: "running",
      correlation_id: correlationId,
    });
  } catch (error) {
    console.error("[Loader] Background sync error:", error);
    return c.json(
      {
        error: error instanceof Error ? error.message : "Failed to start background sync",
        correlation_id: correlationId,
      },
      500
    );
  }
});

/**
 * POST /api/v1/connector/sync/:provider/:entityType
 *
 * On-demand provider sync entry — the surface connector-sync calls for
 * per-entity fetches. Resolves the tenant connection (token + metadata),
 * instantiates the registered provider adapter via createProviderConnector,
 * runs universalSync scoped to the entity type, and enqueues accepted
 * records on PIPELINE_QUEUE. Returns { synced, queued, next_cursor }.
 * Spine Fabric is written by the normalizer, not this handler.
 */
/**
 * POST /api/v1/host-ingestion
 *
 * Retired legacy HMAC ingress. Host observations use the authenticated MCP
 * surface and governed Flow C review; a shared signature is not provider proof.
 */
app.post("/api/v1/host-ingestion", (c) => c.json({
  error: "host_ingestion_surface_retired", tool: "store_in_spine",
  message: "Use authenticated Spine Network observation delivery and governed review.",
}, 410));

app.post("/api/v1/connector/sync/:provider/:entityType", async (c) => {
  const correlationId = c.req.header("x-correlation-id") || crypto.randomUUID();
  const provider = c.req.param("provider");
  const entityType = c.req.param("entityType");
  const tenantId = c.req.header("x-tenant-id");

  if (!tenantId) {
    return c.json({ error: "x-tenant-id required", correlation_id: correlationId }, 400);
  }

  try {
    const body = (await c.req.json().catch(() => ({}))) as {
      phase?: string;
      connection_id?: string;
      workspace_id?: string;
      since?: string;
      cursor?: string;
      limit?: number;
    };

    let accessToken: string | null = null;
    let metadata: Record<string, unknown> = {};
    let transport: ProviderTransport | undefined;
    let workspaceHydration: PipelineQueueMessage["metadata"]["workspace_hydration"];
    if (body.connection_id) {
      try {
        const bound = await resolveSyncBinding(c.env, { tenantId, provider,
          connectionId: body.connection_id, workspaceId: body.workspace_id || "" });
        accessToken = bound.accessToken;
        metadata = bound.metadata;
        transport = bound.transport;
        if (entityType === "account" && c.env.SERVICE_SECRET &&
            c.req.header("x-service-secret") === c.env.SERVICE_SECRET) {
          workspaceHydration = bound.workspaceHydration;
        }
      } catch (error) {
        return error instanceof SyncBindingDenied
          ? c.json({ error: "sync_binding_denied", reason: error.message }, 403)
          : c.json({ error: "sync_binding_unavailable" }, 503);
      }
    } else {
    // Resolve connection: token (Nango → legacy) + metadata row.

    const nangoKey = c.env.NANGO_SECRET_KEY;
    if (nangoKey) {
      try {
        accessToken = await getConnectionToken(
          { NANGO_SECRET_KEY: nangoKey, NANGO_BASE_URL: c.env.NANGO_BASE_URL },
          toNangoIntegrationId(provider),
          tenantId
        );
      } catch {
        /* fall through to legacy */
      }
    }
    if (!accessToken && c.env.EDGE_DB) {
      try {
        accessToken = await getValidAccessToken(
          {
            EDGE_DB: c.env.EDGE_DB,
            TOKEN_ENCRYPTION_KEY: c.env.TOKEN_ENCRYPTION_KEY,
            CONNECTOR_STATUS: c.env.CONNECTOR_STATUS,
          },
          tenantId,
          provider
        );
      } catch {
        /* api_key-style providers carry credentials in metadata */
      }
    }

    metadata = await getConnectionMetadata(c.env, tenantId, provider);
    }
    let connectorInstance: Record<string, any>;
    try {
      connectorInstance = buildConnectorInstance(provider, accessToken, metadata, transport);
    } catch (err) {
      const reason =
        err instanceof ConnectorBindingError ? err.message : `connector init failed: ${err}`;
      return c.json({ error: reason, correlation_id: correlationId }, 422);
    }

    const syncResult = await universalSync(provider, connectorInstance, {
      phase: body.phase === "creamy" ? "creamy" : undefined,
      entityType,
      since: body.since,
      cursor: body.cursor,
      limit: body.limit,
    });

    // Queue is the only ingest. The normalizer writes Spine Fabric
    // (Neon fortress + Cloudflare operational). This handler does not.
    let queued = 0;
    if (syncResult.entities.length > 0) {
      try {
        queued = await enqueueExtracted(c.env, {
          tenantId,
          source: provider,
          sourceType: "connector_sync",
          workspaceHydration,
          phase:
            body.phase === "creamy" || body.phase === "delta" || body.phase === "full"
              ? body.phase
              : undefined,
          records: syncResult.entities.map((e) => ({
            entity_type: e.entity_type,
            name: e.name,
            source: e.source,
            source_id: e.source_id,
            data: e.data,
          })),
        });
      } catch (ingestErr) {
        const message =
          ingestErr instanceof Error ? ingestErr.message : "pipeline_queue_unavailable";
        console.error(`[Loader] queue ingest failed for ${provider}:`, ingestErr);
        return c.json({ error: message, correlation_id: correlationId }, 503);
      }
    }

    return c.json({
      synced: queued,
      queued,
      next_cursor: syncResult.next_cursor,
      coverage: syncResult.coverage,
      correlation_id: correlationId,
    });
  } catch (error) {
    console.error(`[Loader] connector/sync ${provider}/${entityType} failed:`, error);
    return c.json(
      {
        error: error instanceof Error ? error.message : "sync failed",
        correlation_id: correlationId,
      },
      500
    );
  }
});

// ───────────────────────────────────────────────────────────────────────
// Creamy Layer Processing (Phase 1)
// ───────────────────────────────────────────────────────────────────────

/**
 * Process Creamy layer — Phase 1 schema-driven extraction.
 * Only extracts entity types the schema defines. No placeholders.
 */
export async function processCreamyLayer(
  env: LoaderEnv,
  job: CreamyJob,
  request: z.infer<typeof CreamyRequestSchema>
): Promise<void> {
  const { connector, entityTypes } = request;
  const limit = request.options?.limit || 100;

  console.log(
    `[Loader] Starting Creamy layer for ${connector}, job ${job.jobId}, ` +
      `entity types: [${entityTypes.join(", ")}], limit: ${limit}`
  );

  // --- Token Resolution (Nango-first, fallback to legacy) ---
  let accessToken: string | null = null;
  const nangoKey = (env as any).NANGO_SECRET_KEY as string | undefined;

  if (nangoKey) {
    // Primary path: Nango manages token lifecycle (auto-refresh included)
    try {
      accessToken = await getConnectionToken(
        {
          NANGO_SECRET_KEY: nangoKey,
          NANGO_BASE_URL: (env as any).NANGO_BASE_URL as string | undefined,
        },
        toNangoIntegrationId(connector),
        job.tenantId
      );
      console.log(`[Loader] Nango token obtained for ${connector} (tenant ${job.tenantId})`);
    } catch (err) {
      console.warn(
        `[Loader] Nango token failed for ${connector}, falling back to legacy:`,
        (err as Error).message
      );
    }
  }

  // Legacy fallback: reads from the D1 connectors token store (DECISION 22)
  if (!accessToken) {
    try {
      accessToken = await getValidAccessToken(
        {
          EDGE_DB: (env as any).EDGE_DB,
          TOKEN_ENCRYPTION_KEY: (env as any).TOKEN_ENCRYPTION_KEY,
          CONNECTOR_STATUS: env.CONNECTOR_STATUS,
        },
        job.tenantId,
        connector
      );
      console.log(`[Loader] Legacy token obtained for ${connector} (tenant ${job.tenantId})`);
    } catch (err) {
      if (err instanceof TokenExpiredError) {
        console.error(
          `[Loader] Token refresh failed for ${connector} — user must re-authenticate:`,
          (err as Error).message
        );
        job.status = "failed";
        job.error = "Token expired — user must re-authenticate";
        await saveJob(env, job);
        return;
      }
      console.warn(`[Loader] Token resolution skipped for ${connector}:`, (err as Error).message);
    }
  }

  // Build connector instance for sync adapter — concrete adapter class for
  // catalog providers, legacy method surface for github/google-style providers.
  // ConnectorBindingError fails the job honestly (never a credential-less stub).
  let connectorInstance: Record<string, any>;
  try {
    const metadata = await getConnectionMetadata(env, job.tenantId, connector);
    connectorInstance = buildConnectorInstance(connector, accessToken, metadata);
  } catch (err) {
    const reason =
      err instanceof ConnectorBindingError ? err.message : `connector init failed: ${err}`;
    console.error(`[Loader] ${reason}`);
    job.status = "failed";
    job.error = reason;
    await saveJob(env, job);
    return;
  }

  const syncOpts: SyncOptions = {
    phase: "creamy",
    limit,
    since: request.options?.since,
  };

  let extracted: Array<Record<string, any>> = [];

  try {
    const syncResult = await universalSync(connector, connectorInstance, syncOpts);
    job.coverage = syncResult.coverage;
    job.hasMore = syncResult.next_cursor
      ? true
      : syncResult.coverage === "bounded"
        ? undefined
        : false;

    if (syncResult.entities.length > 0) {
      // The adapter decides what this tool emits. A department schema list
      // does not drop rows before the normalizer.
      extracted = syncResult.entities.map((e) => ({
        id: e.source_id,
        entity_type: e.entity_type,
        type: e.entity_type,
        name: e.name,
        source: e.source,
        source_id: e.source_id,
        data: e.data,
      }));
      console.log(
        `[Loader] Sync returned ${syncResult.entities.length} records from ${connector}. Queuing all of them.`
      );
    } else {
      // No data from provider — this is legitimate (empty account, new setup).
      // Do NOT generate placeholder records. The workspace shows "no data yet."
      console.log(
        `[Loader] No data returned from ${connector} for tenant ${job.tenantId}. ` +
          `This is normal for new or empty accounts.`
      );
    }
  } catch (syncErr) {
    console.error(`[Loader] Sync adapter error for ${connector}:`, syncErr);
    job.status = "failed";
    job.error = syncErr instanceof Error ? syncErr.message : String(syncErr);
    await saveJob(env, job);
    return;
  }

  // Update progress
  job.progress.processed = extracted.length;
  job.extractedCount = extracted.length;
  await saveJob(env, job);

  // Hand extracted rows to the normalizer. Spine Fabric is written there.
  if (extracted.length > 0) {
    try {
      const queued = await enqueueExtracted(env, {
        tenantId: job.tenantId,
        source: connector,
        sourceType: "loader_creamy",
        phase: "creamy",
        jobId: job.jobId,
        records: extracted,
      });
      console.log(`[Loader] Queued ${queued} records for the normalizer`);
    } catch (queueErr) {
      job.status = "failed";
      job.error = queueErr instanceof Error ? queueErr.message : "pipeline_queue_unavailable";
      await saveJob(env, job);
      console.error(`[Loader] Queue ingest failed for job ${job.jobId}:`, job.error);
      return;
    }
  }

  // Queue acknowledgement is extraction completion, not a Spine commit.
  // Only Pipeline's successful materialization may stamp read-cache anchors.
  job.status = "extracted";
  job.progress.percentage = 100;
  job.extractedAt = new Date().toISOString();
  await saveJob(env, job);
  console.log(`[Loader] Initial extraction queued for ${job.jobId}: ${extracted.length} records`);
}

// ───────────────────────────────────────────────────────────────────────
// Background Sync Processing (Phase 2 — Needed/Delta)
// ───────────────────────────────────────────────────────────────────────

/**
 * Process background sync — Stage 2 (Needed/Delta).
 * Schema-driven: reads tenant_spine_config to determine entity types.
 */
async function processBackgroundSync(
  env: LoaderEnv,
  data: z.infer<typeof BackgroundSyncSchema>
): Promise<void> {
  const { jobId, tenantId, connector, phase } = data;

  console.log(`[Loader] Starting background sync ${phase} for ${connector}, job ${jobId}`);

  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(env.DATABASE_URL);

  // Schema-driven: resolve entity types from schema config
  const entityTypes = await getSchemaEntityTypes(env, tenantId, connector);
  if (entityTypes.length === 0) {
    console.log(
      `[Loader] No schema entity list for ${connector} (tenant ${tenantId}). The adapter extract still enters the normalizer.`
    );
  }

  // Update progress
  await sql`
    UPDATE sync_jobs
    SET progress = ${JSON.stringify({ phase, percentage: 0 })}
    WHERE id = ${jobId}
  `;

  // Retrieve token (Nango-first, legacy fallback)
  let accessToken: string | null = null;
  const nangoKeyBg = (env as any).NANGO_SECRET_KEY as string | undefined;

  if (nangoKeyBg) {
    try {
      accessToken = await getConnectionToken(
        {
          NANGO_SECRET_KEY: nangoKeyBg,
          NANGO_BASE_URL: (env as any).NANGO_BASE_URL as string | undefined,
        },
        toNangoIntegrationId(connector),
        tenantId
      );
    } catch {
      // fall through to legacy
    }
  }

  if (!accessToken) {
    try {
      accessToken = await getValidAccessToken(
        {
          EDGE_DB: (env as any).EDGE_DB,
          TOKEN_ENCRYPTION_KEY: (env as any).TOKEN_ENCRYPTION_KEY,
          CONNECTOR_STATUS: env.CONNECTOR_STATUS,
        },
        tenantId,
        connector
      );
    } catch {
      // Non-fatal for api_key providers
    }
  }

  let connectorInstance: Record<string, any>;
  try {
    const metadata = await getConnectionMetadata(env, tenantId, connector);
    connectorInstance = buildConnectorInstance(connector, accessToken, metadata);
  } catch (err) {
    const reason =
      err instanceof ConnectorBindingError ? err.message : `connector init failed: ${err}`;
    console.error(`[Loader] ${reason}`);
    await sql`
      UPDATE sync_jobs
      SET status = 'failed',
          completed_at = NOW(),
          progress = ${JSON.stringify({ phase, percentage: 0, error: reason })}
      WHERE id = ${jobId}
    `;
    return;
  }

  const syncOpts: SyncOptions = {
    phase: phase as "needed" | "delta",
    since: phase === "delta" ? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() : undefined,
  };

  let records: Array<Record<string, any>> = [];
  try {
    const syncResult = await universalSync(connector, connectorInstance, syncOpts);
    records = syncResult.entities.map((e) => ({
      id: e.source_id,
      entity_type: e.entity_type,
      name: e.name,
      source: e.source,
      source_id: e.source_id,
      data: e.data,
    }));
    console.log(
      `[Loader] Background sync ${phase} returned ${syncResult.entities.length} records from ${connector}. Queuing all of them.`
    );
  } catch (syncErr) {
    console.error(`[Loader] Background sync adapter error for ${connector}:`, syncErr);
  }

  if (records.length > 0) {
    const normalizedPhase: "creamy" | "delta" | "full" =
      phase === "needed" ? "full" : phase === "delta" ? "delta" : "full";
    const sourceType: PipelineQueueMessage["source_type"] =
      normalizedPhase === "delta" ? "loader_delta" : "loader_full";
    try {
      const queued = await enqueueExtracted(env, {
        tenantId,
        source: connector,
        sourceType,
        phase: normalizedPhase,
        jobId,
        records,
      });
      console.log(`[Loader] Queued ${queued} records from background sync`);
    } catch (queueErr) {
      const reason = queueErr instanceof Error ? queueErr.message : "pipeline_queue_unavailable";
      console.error(`[Loader] Background queue ingest failed for ${connector}:`, reason);
      await sql`
        UPDATE sync_jobs
        SET status = 'failed',
            completed_at = NOW(),
            progress = ${JSON.stringify({ phase, percentage: 0, error: reason })}
        WHERE id = ${jobId}
      `;
      return;
    }
  }

  // Mark complete
  await sql`
    UPDATE sync_jobs
    SET status = 'completed',
        completed_at = NOW(),
        progress = ${JSON.stringify({ phase, percentage: 100 })}
    WHERE id = ${jobId}
  `;

  console.log(
    `[Loader] Background sync ${phase} complete for job ${jobId}: ${records.length} records`
  );
}

// ───────────────────────────────────────────────────────────────────────
// Scheduled Handler (Cron — Safety Net)
// ───────────────────────────────────────────────────────────────────────

/**
 * Cron handler (every 5 minutes via Connector worker).
 *
 * Safety net: discovers connectors that were connected via OAuth but never
 * had their creamy sync triggered (e.g., if the initial trigger failed).
 *
 * Flow:
 * 1. Query `connectors` table for all active connectors
 * 2. For each, check CONNECTOR_STATUS KV for existing sync entry
 * 3. If no entry → trigger creamy sync via CONNECTOR_SYNC service binding
 *
 * This does NOT replace the 6-hour delta sync in connector-sync.
 * This is a fast check to catch newly connected connectors.
 */
async function handleScheduled(env: LoaderEnv): Promise<void> {
  console.log("[Loader] Cron triggered — checking for unsynced connectors");

  if (!env.CONNECTOR_STATUS || !env.CONNECTOR_SYNC) {
    console.warn("[Loader] Missing CONNECTOR_STATUS or CONNECTOR_SYNC binding — skipping cron");
    return;
  }

  try {
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(env.DATABASE_URL);

    // Query connectors table for active connectors.
    // Schema A (production): status = 'connected', has both tenant_id and user_id.
    // We only care about tenant-level — one sync per tenant+provider pair.
    const activeConnectors = await sql`
      SELECT DISTINCT tenant_id, provider
      FROM connectors
      WHERE status = 'connected'
        AND tenant_id IS NOT NULL
        AND sync_enabled = true
    `;

    if (!activeConnectors || activeConnectors.length === 0) {
      console.log("[Loader] No active connectors found");
      return;
    }

    let triggeredCount = 0;

    for (const row of activeConnectors) {
      const tenantId = row.tenant_id;
      const provider = row.provider;

      // Check if this connector already has a status entry (means it's been synced)
      const existingStatus = await env.CONNECTOR_STATUS.get(`sync:${tenantId}:${provider}`);
      if (existingStatus) {
        // Already known to connector-sync — skip
        continue;
      }

      // No status entry — this connector was connected but never synced.
      // Read schema to determine entity types before triggering.
      const schemaEntityTypes = await getSchemaEntityTypes(env, tenantId, provider);
      if (schemaEntityTypes.length === 0) {
        console.log(
          `[Loader] No schema entity list for ${provider} (tenant ${tenantId}). Triggering the adapter extract anyway.`
        );
      }

      // Trigger creamy sync via CONNECTOR_SYNC
      try {
        const response = await env.CONNECTOR_SYNC.fetch(
          new Request(`http://connector-sync/api/sync/${tenantId}`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-tenant-id": tenantId,
            },
            body: JSON.stringify({
              provider,
              phase: "creamy",
              ...(schemaEntityTypes.length > 0 ? { entities: schemaEntityTypes } : {}),
            }),
          })
        );

        if (response.ok) {
          triggeredCount++;
          console.log(`[Loader] Triggered creamy sync for ${provider} (tenant ${tenantId})`);
        } else {
          const errText = await response.text().catch(() => "Unknown");
          console.error(
            `[Loader] Failed to trigger sync for ${provider} (tenant ${tenantId}): ${response.status} ${errText}`
          );
        }
      } catch (err) {
        console.error(`[Loader] Error triggering sync for ${provider} (tenant ${tenantId}):`, err);
      }
    }

    if (triggeredCount > 0) {
      console.log(`[Loader] Cron complete — triggered ${triggeredCount} new creamy syncs`);
    } else {
      console.log("[Loader] Cron complete — all connectors already synced");
    }
  } catch (err) {
    console.error("[Loader] Cron error:", err);
  }
}

// ───────────────────────────────────────────────────────────────────────
// Connector Instance Builder
// ───────────────────────────────────────────────────────────────────────

/**
 * Resolve provider-specific connection metadata (instance_url, subdomain,
 * domain, api_key, …) from the tenant's connectors row. Non-fatal — a
 * missing row yields {} and metadata-required adapters fail closed via
 * ConnectorBindingError at construction time.
 */
async function getConnectionMetadata(
  env: LoaderEnv,
  tenantId: string,
  provider: string
): Promise<Record<string, unknown>> {
  const db = env.EDGE_DB;
  if (!db) return {};
  try {
    const row = await db
      .prepare(
        `SELECT metadata FROM connectors
         WHERE tenant_id = ? AND provider = ? AND status = 'connected'
         LIMIT 1`
      )
      .bind(tenantId, provider)
      .first<{ metadata?: unknown }>();
    const m = row?.metadata;
    if (typeof m === "string") return JSON.parse(m);
    return (m as Record<string, unknown>) ?? {};
  } catch {
    return {};
  }
}

/**
 * Build a connector instance object for the universal sync adapter.
 * Provides authenticated API methods for various providers.
 */
function buildConnectorInstance(
  provider: string,
  accessToken: string | null,
  metadata: Record<string, unknown> = {},
  transport?: ProviderTransport
): Record<string, any> {
  // A broker transport works only through a registered adapter's HTTP client.
  // Never fall back to the method surfaces below, which would call the provider
  // without a credential.
  if (transport) {
    const adapter = hasProviderAdapter(provider)
      ? createProviderConnector(provider, { metadata, transport })
      : null;
    if (!adapter) throw new ConnectorBindingError(provider, ["transport-capable adapter"]);
    return adapter as unknown as Record<string, any>;
  }

  // Registered catalog adapters: construct the concrete provider class from
  // the connection binding. Throws ConnectorBindingError on missing material —
  // callers mark the job failed rather than sync against a credential-less stub.
  if (hasProviderAdapter(provider)) {
    const adapter = createProviderConnector(provider, { accessToken, metadata });
    if (adapter) return adapter as unknown as Record<string, any>;
  }

  const base: Record<string, any> = {
    accessToken,
    config: { accessToken },
    // Other provider methods are handled via optional chaining in sync adapters
  };

  // syncGitHub constructs the real client from this token. Do not supply
  // no-argument aliases that silently swallow provider errors or call missing methods.
  if (provider === "github" && accessToken) return base;

  // Google Sheets methods (existing)
  base.listSpreadsheets = accessToken
    ? async (params: any) => {
        const url = new URL("https://www.googleapis.com/drive/v3/files");
        url.searchParams.set("q", "mimeType = 'application/vnd.google-apps.spreadsheet'");
        url.searchParams.set("pageSize", String(params?.pageSize || 50));
        if (params?.pageToken) url.searchParams.set("pageToken", params.pageToken);
        url.searchParams.set("orderBy", "modifiedTime desc");
        url.searchParams.set(
          "fields",
          "nextPageToken,files(id,name,createdTime,modifiedTime,owners,webViewLink,shared)"
        );
        url.searchParams.set("supportsAllDrives", "true");
        url.searchParams.set("includeItemsFromAllDrives", "true");
        const resp = await fetch(url.toString(), {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!resp.ok) throw new Error(`Drive API ${resp.status}: ${await resp.text()}`);
        const data: any = await resp.json();
        return { files: data.files || [], nextPageToken: data.nextPageToken };
      }
    : undefined;
  base.getSpreadsheet = accessToken
    ? async (spreadsheetId: string) => {
        const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}`);
        url.searchParams.set("fields", "spreadsheetId,properties,sheets.properties,spreadsheetUrl");
        const resp = await fetch(url.toString(), {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!resp.ok) throw new Error(`Sheets API ${resp.status}: ${await resp.text()}`);
        return resp.json();
      }
    : undefined;
  // Google Drive methods
  base.getFiles = accessToken
    ? async (params: any) => {
        const url = new URL("https://www.googleapis.com/drive/v3/files");
        url.searchParams.set("pageSize", String(params?.pageSize || 100));
        url.searchParams.set(
          "fields",
          "nextPageToken,files(id,name,mimeType,createdTime,modifiedTime,size,webViewLink,shared,owners)"
        );
        url.searchParams.set("supportsAllDrives", "true");
        url.searchParams.set("includeItemsFromAllDrives", "true");
        const resp = await fetch(url.toString(), {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!resp.ok) throw new Error(`Drive API ${resp.status}: ${await resp.text()}`);
        return resp.json();
      }
    : undefined;

  return base;
}

// ───────────────────────────────────────────────────────────────────────
// Worker Export
// ───────────────────────────────────────────────────────────────────────

const worker = {
  async fetch(request: Request, env: LoaderEnv, ctx?: ExecutionContext): Promise<Response> {
    return await app.fetch(request, env, ctx);
  },

  async scheduled(_event: ScheduledEvent, env: LoaderEnv, _ctx: ExecutionContext): Promise<void> {
    await handleScheduled(env);
  },
};

export default worker;
