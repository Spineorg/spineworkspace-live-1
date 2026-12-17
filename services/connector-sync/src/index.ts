/**
 * Universal Connector Sync Service
 *
 * Scheduled + on-demand sync for ALL connector providers.
 * SCHEMA-DRIVEN: Entity types are resolved from tenant_spine_config.
 * The schema is the SSOT — if it doesn't define the entity type, we don't sync it.
 *
 * Data Flow: Schema Config → Provider API → Pipeline Queue → 8-stage pipeline → Spine
 *
 * Routes:
 *   GET  /health                     — Health check
 *   POST /api/sync/:tenantId         — Trigger sync for a tenant/provider
 *   GET  /api/status/:tenantId       — Connector sync status
 *   GET  /api/status/:tenantId/:provider — Provider-specific status
 *   Cron: every 6 hours              — Sync all active connectors
 *   Queue: connector-sync            — Process sync jobs
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { FULL_SYNC_DELAY_HOURS, type SyncQueueMessage } from "@spineworkspace/types";

// ───────────────────────────────────────────────────────────────────────
// Sync Checkpoints — Durable cursor tracking in Cloudflare D1
// ───────────────────────────────────────────────────────────────────────

/**
 * Write a new sync checkpoint to the sync_checkpoints table (D1).
 * Non-blocking — failures are logged but don't interrupt the sync.
 * Returns the checkpoint ID for later updates.
 */
async function writeSyncCheckpoint(
  env: Bindings,
  params: {
    tenantId: string;
    provider: string;
    entityType: string;
    phase: string;
    jobId: string;
    cursor?: string;
  }
): Promise<string | null> {
  if (!env.DB) return null;

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await env.DB.prepare(
      `INSERT INTO sync_checkpoints
         (id, tenant_id, provider, entity_type, phase, cursor_value,
          records_processed, records_written, records_quarantined, job_id,
          started_at, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, 'in_progress', ?, ?)`
    )
      .bind(
        id,
        params.tenantId,
        params.provider,
        params.entityType,
        params.phase,
        params.cursor || null,
        params.jobId,
        now,
        now,
        now
      )
      .run();
    return id;
  } catch (err) {
    console.warn(
      `[ConnectorSync] Checkpoint write failed (non-fatal):`,
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

function safeParseJson(value: string | null, fallback: unknown): unknown {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/**
 * Update an existing sync checkpoint with progress or completion.
 * Non-blocking — failures are logged but don't interrupt the sync.
 */
async function updateSyncCheckpoint(
  env: Bindings,
  checkpointId: string,
  updates: {
    records_processed?: number;
    records_written?: number;
    cursor_value?: string | null;
    status?: "in_progress" | "completed" | "failed" | "partial";
    error?: string;
    completed_at?: string;
  }
): Promise<void> {
  if (!env.DB) return;

  // Known, fixed column names (no user input) — safe to interpolate into SET.
  const allowedKeys = [
    "status",
    "cursor_value",
    "records_processed",
    "records_written",
    "error",
    "completed_at",
  ];
  const cols: string[] = [];
  const binds: unknown[] = [];
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue;
    if (allowedKeys.includes(key)) {
      cols.push(`${key} = ?`);
      binds.push(value);
    }
  }
  cols.push("updated_at = ?");
  binds.push(new Date().toISOString());

  try {
    await env.DB.prepare(`UPDATE sync_checkpoints SET ${cols.join(", ")} WHERE id = ?`)
      .bind(...binds, checkpointId)
      .run();
  } catch (err) {
    console.warn(
      `[ConnectorSync] Checkpoint update failed (non-fatal):`,
      err instanceof Error ? err.message : err
    );
  }
}

type Bindings = {
  SYNC_QUEUE: Queue;
  CONNECTOR_STATUS: KVNamespace;
  CONNECTOR: Fetcher;
  ENVIRONMENT: string;
  FULL_SYNC_DELAY_HOURS?: string;
  // D1 (spine-cache) — schema-driven sync reads tenant_spine_config and writes
  // sync_checkpoints to the SAME D1 the gateway writes (Cloudflare-only, DECISION 22).
  DB: D1Database;
  // Durable Object that runs the Full/Delta scheduler on a self-rescheduling alarm
  // (replaces the account-wide cron — aligns with the per-tenant Continuity model).
  SYNC_SCHEDULER?: DurableObjectNamespace;
  /** Guards the operator surface (checkpoint inspection and replay). */
  SERVICE_SECRET?: string;
};

type ProviderType =
  | "hubspot"
  | "salesforce"
  | "stripe"
  | "quickbooks"
  | "chargebee"
  | "github"
  | "google-analytics"
  | "mixpanel"
  | "linear"
  | "jira"
  | "pipedrive"
  | "freshsales"
  | "close"
  | "gmail"
  | "outlook"
  | "intercom"
  | "slack"
  | "notion"
  | "zendesk"
  | "tableau"
  | "google-drive"
  | "google-calendar"
  // CS/Support connectors
  | "zoho-crm"
  | "freshdesk"
  | "front"
  | "helpscout"
  | "kustomer"
  | "whatsapp-business";

type SyncPhase = "creamy" | "full";

/**
 * Build a SyncQueueMessage conforming to the versioned contract.
 * All SYNC_QUEUE.send() calls must use this builder.
 */
function buildSyncMessage(params: {
  tenantId: string;
  provider: ProviderType;
  entityTypes: string[];
  phase?: SyncPhase;
  since?: string;
  cursor?: string;
  limit?: number;
  jobId?: string;
  connectionId?: string;
  workspaceId?: string;
  attempt?: number;
}): SyncQueueMessage {
  return {
    message_version: 1,
    message_id: crypto.randomUUID(),
    tenant_id: params.tenantId,
    provider: params.provider,
    connector_instance_id: `${params.provider}-${params.tenantId}`,
    connection_id: params.connectionId,
    workspace_id: params.workspaceId,
    entity_types: params.entityTypes,
    phase: params.phase || "delta",
    since: params.since,
    cursor: params.cursor,
    limit: params.limit,
    job_id: params.jobId || crypto.randomUUID(),
    attempt: params.attempt || 0,
    enqueued_at: new Date().toISOString(),
    trace_id: `sync-${params.tenantId}-${crypto.randomUUID()}`,
  };
}

interface ConnectorStatus {
  connectionId?: string;
  workspaceId?: string;
  provider: ProviderType;
  status: "healthy" | "syncing" | "error" | "not_configured" | "needs_reauth";
  lastSyncStarted?: string;
  lastSyncCompleted?: string;
  lastSuccessfulSyncStarted?: string;
  activeExtractedCount?: number;
  initial_load?: { status: string };
  syncCoverage?: "bounded";
  last_creamy_at?: string;
  last_full_sync_at?: string;
  entitiesSynced?: number;
  error?: string;
  nextSyncDue?: string;
  entity_cursors?: Record<string, string>;
  last_full_entity?: string;
  last_full_entity_cursor?: string;
  phase?: SyncQueueMessage["phase"];
  lastSyncHeartbeat?: string;
  active_job?: SyncQueueMessage;
  lastCompletedJobId?: string;
}

const DEFAULT_FULL_SYNC_DELAY_HOURS = FULL_SYNC_DELAY_HOURS;

/**
 * KV TTL for connector status entries.
 * Set to 30 days — entries must persist between 6-hour cron runs.
 * Previous value of 24h caused connectors to "disappear" from the cron's radar.
 */
const STATUS_KV_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

function normalizeSyncPhase(value?: string): SyncPhase | undefined {
  if (!value) return undefined;
  const normalized = value.toLowerCase();
  if (normalized === "creamy") return "creamy";
  if (normalized === "full" || normalized === "needed") return "full";
  return undefined;
}

function getFullSyncDelayMs(env: Bindings): number {
  const hours = Number(env.FULL_SYNC_DELAY_HOURS ?? DEFAULT_FULL_SYNC_DELAY_HOURS);
  const safeHours = Number.isFinite(hours) && hours >= 0 ? hours : DEFAULT_FULL_SYNC_DELAY_HOURS;
  return safeHours * 60 * 60 * 1000;
}

/**
 * PROVIDER_ENTITY_MAP — the objects each adapter actually emits.
 * A department schema that never lists those objects does not skip the tool.
 * The loader still queues every row the adapter returns.
 */
const PROVIDER_ENTITY_MAP: Record<ProviderType, string[]> = {
  hubspot: ["contact", "account", "deal"],
  salesforce: ["contact", "account", "opportunity", "renewal"],
  stripe: ["account", "subscription", "invoice"],
  quickbooks: ["account", "invoice"],
  chargebee: ["account", "subscription", "invoice"],
  github: ["repository", "task", "pull_request", "activity"],
  "google-analytics": ["interaction_event"],
  mixpanel: ["interaction_event"],
  linear: ["ticket"],
  jira: ["ticket"],
  pipedrive: ["contact", "account", "deal"],
  freshsales: ["contact", "account", "deal"],
  close: ["contact", "account", "deal"],
  gmail: ["email"],
  outlook: ["email"],
  "google-calendar": ["event"],
  intercom: ["contact"],
  slack: ["audience"],
  notion: ["file"],
  zendesk: ["ticket"],
  tableau: ["platform_health_metric", "value_stream"],
  "google-drive": ["file"],
  "zoho-crm": ["account", "contact", "deal", "lead"],
  freshdesk: ["ticket", "contact", "account"],
  front: ["ticket", "interaction_event"],
  helpscout: ["ticket", "contact"],
  kustomer: ["ticket", "contact", "engagement"],
  "whatsapp-business": ["interaction_event", "contact"],
};

// ───────────────────────────────────────────────────────────────────────
// Schema-Driven Entity Resolution
// ───────────────────────────────────────────────────────────────────────

/**
 * Resolve entity types for a tenant+provider by reading tenant_spine_config.
 * Returns the intersection of what the schema allows and what the provider can supply.
 *
 * If no spine config exists (or no DB access), falls back to PROVIDER_ENTITY_MAP.
 * This fallback ensures the service works even before schema is configured,
 * but the schema is the authoritative source once configured.
 */
async function resolveSchemaEntityTypes(
  env: Bindings,
  tenantId: string,
  provider: ProviderType
): Promise<string[]> {
  const providerCapabilities = PROVIDER_ENTITY_MAP[provider] || [];

  if (!env.DB) {
    // No D1 binding — configuration error. Cloudflare-only: never fall back to a
    // non-CF store. Use provider capabilities so a sync can still run degraded.
    console.error(
      `[ConnectorSync] CONFIG ERROR: D1 (DB) binding missing — using provider capability map for ${provider}`
    );
    return providerCapabilities;
  }

  try {
    const row = await env.DB.prepare(
      `SELECT connector_configs, allowed_entity_types
         FROM tenant_spine_config WHERE tenant_id = ? LIMIT 1`
    )
      .bind(tenantId)
      .first<{ connector_configs: string | null; allowed_entity_types: string | null }>();

    if (!row) {
      // No spine config yet — fall back to provider capabilities
      return providerCapabilities;
    }

    // D1 stores these columns as JSON strings (written by the gateway).
    const connectorConfigs = safeParseJson(row.connector_configs, {}) as Record<
      string,
      { entityTypes?: string[]; flowType?: string; enabled?: boolean }
    >;
    const allowedEntityTypes = safeParseJson(row.allowed_entity_types, []) as string[];

    // Check connector-specific config first
    const connectorConfig = connectorConfigs[provider];
    const requested =
      connectorConfig?.entityTypes && connectorConfig.entityTypes.length > 0
        ? connectorConfig.entityTypes
        : allowedEntityTypes;
    if (requested.length > 0) {
      const listed = requested.filter((t: string) => providerCapabilities.includes(t));
      // Department lists often never name a tool's objects. An empty
      // intersection must not skip the tool. The adapter still runs.
      return listed.length > 0 ? listed : providerCapabilities;
    }

    // Schema exists but has no entity types configured
    return providerCapabilities;
  } catch (err) {
    console.error(`[ConnectorSync] Failed to read spine config for tenant ${tenantId}:`, err);
    // On error, fall back to provider capabilities
    return providerCapabilities;
  }
}

// ───────────────────────────────────────────────────────────────────────
// Routes
// ───────────────────────────────────────────────────────────────────────

const app = new Hono<{ Bindings: Bindings }>();

app.use("*", cors());

app.get("/health", (c) => {
  return c.json({
    status: "ok",
    service: "connector-sync",
    schema_driven: true,
    supported_providers: Object.keys(PROVIDER_ENTITY_MAP),
    timestamp: new Date().toISOString(),
  });
});

/**
 * Arm the scheduler Durable Object (idempotent). Call once after deploy; the DO
 * then self-reschedules hourly via its alarm. Replaces the account-wide cron.
 */
app.post("/scheduler/arm", async (c) => {
  if (!c.env.SYNC_SCHEDULER) {
    return c.json({ error: "SYNC_SCHEDULER binding not configured" }, 500);
  }
  const id = c.env.SYNC_SCHEDULER.idFromName("global");
  const stub = c.env.SYNC_SCHEDULER.get(id);
  const res = await stub.fetch("https://do/arm", { method: "POST" });
  return c.json({ armed: res.ok });
});

/**
 * POST /api/sync/:tenantId
 * Trigger sync for a specific tenant/provider.
 * Entity types are resolved from schema config (intersected with provider capabilities).
 */
app.post("/api/sync/:tenantId", async (c) => {
  const tenantId = c.req.param("tenantId");

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }

  const provider = (body.provider || "hubspot") as ProviderType;
  const phase = normalizeSyncPhase(body.phase);
  const fullSync = body.fullSync || phase === "full";
  const cursor = body.cursor as string | undefined;
  const limit = body.limit as number | undefined;

  if (!PROVIDER_ENTITY_MAP[provider]) {
    return c.json({ error: `Unsupported provider: ${provider}` }, 400);
  }

  // Schema-driven entity resolution:
  // 1. If caller provides explicit entities, use those (they should be pre-filtered by schema)
  // 2. Otherwise, resolve from tenant_spine_config
  const entities =
    body.entities && body.entities.length > 0
      ? body.entities
      : await resolveSchemaEntityTypes(c.env, tenantId, provider);

  if (body.initialAdmissionKey !== undefined) {
    if (!/^[a-f0-9]{64}$/.test(body.initialAdmissionKey) || typeof body.connectionId !== "string" ||
        !body.connectionId || !body.workspaceId || phase !== "creamy" || !entities.length) return c.json({ error: "initial_sync_invalid" }, 400);
    if (!c.env.SYNC_SCHEDULER) return c.json({ error: "initial_sync_admission_unavailable" }, 503);
    return c.env.SYNC_SCHEDULER.get(c.env.SYNC_SCHEDULER.idFromName("global")).fetch(new Request("https://scheduler/initial", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenantId, provider, entities, key: body.initialAdmissionKey, connectionId: body.connectionId, workspaceId: body.workspaceId, limit: 100 }),
    }));
  }

  const status = await getStatus(c.env.CONNECTOR_STATUS, tenantId, provider);
  if (status?.active_job) {
    return c.json({ message: "Sync already in progress", jobId: status.active_job.job_id }, 202);
  }
  // Use the beginning of the last successful run so changes made while paging
  // are included next time. Legacy states without a watermark replay safely.
  const since = phase || fullSync ? undefined : status?.lastSuccessfulSyncStarted;

  const syncMsg = buildSyncMessage({
    tenantId,
    provider,
    entityTypes: entities,
    phase: phase || (fullSync ? "full" : undefined),
    since,
    cursor,
    limit,
  });

  try {
    await enqueueNewRun(c.env, syncMsg);
  } catch {
    return c.json({ error: "sync_queue_unavailable", jobId: syncMsg.job_id }, 503);
  }

  return c.json({
    message: "Sync job queued",
    tenantId,
    provider,
    entities,
    phase: syncMsg.phase,
    since,
    fullSync,
    jobId: syncMsg.job_id,
  });
});

// Get sync status for all providers of a tenant
app.get("/api/status/:tenantId", async (c) => {
  const tenantId = c.req.param("tenantId");
  const statuses: Record<string, ConnectorStatus> = {};

  for (const provider of Object.keys(PROVIDER_ENTITY_MAP) as ProviderType[]) {
    const raw = await c.env.CONNECTOR_STATUS.get(`sync:${tenantId}:${provider}`);
    if (raw) {
      statuses[provider] = JSON.parse(raw);
    }
  }

  return c.json({ tenantId, connectors: statuses });
});

// Get status for a specific provider
app.get("/api/status/:tenantId/:provider", async (c) => {
  const tenantId = c.req.param("tenantId");
  const provider = c.req.param("provider") as ProviderType;
  const raw = await c.env.CONNECTOR_STATUS.get(`sync:${tenantId}:${provider}`);

  if (!raw) {
    return c.json({
      provider,
      status: "not_configured",
      message: `${provider} connector not configured for this tenant`,
    });
  }

  return c.json(JSON.parse(raw));
});

// ───────────────────────────────────────────────────────────────────────
// Checkpoints and replay
//
// A checkpoint records how far a source was consumed. Replay re-drives the sync
// from that cursor, so a failed or partial run can be resumed without re-reading
// the whole source. Both routes are operator-only.
// ───────────────────────────────────────────────────────────────────────

function requireServiceSecret(c: {
  env: Bindings;
  req: { header(name: string): string | undefined };
  json: (body: unknown, status?: number) => Response;
}): Response | null {
  const expected = c.env.SERVICE_SECRET;
  if (!expected) {
    return c.json(
      {
        status: "not_configured",
        reason_detail: "SERVICE_SECRET is not configured; the operator surface is closed.",
      },
      503
    );
  }
  if (c.req.header("x-service-secret") !== expected) {
    return c.json({ status: "rejected", reason_code: "unauthorized_source" }, 401);
  }
  return null;
}

interface CheckpointRow {
  id: string;
  tenant_id: string;
  provider: string;
  entity_type: string;
  phase: string;
  cursor_value: string | null;
  records_processed: number;
  records_written: number;
  records_quarantined: number;
  job_id: string | null;
  started_at: string | null;
  status: string;
  error: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

app.get("/api/checkpoints/:tenantId/:provider", async (c) => {
  const denied = requireServiceSecret(c);
  if (denied) return denied;
  if (!c.env.DB) {
    return c.json({ status: "unknown", reason_code: "store_unavailable" }, 503);
  }

  const rows = await c.env.DB.prepare(
    `SELECT * FROM sync_checkpoints
     WHERE tenant_id = ? AND provider = ?
     ORDER BY created_at DESC LIMIT ?`
  )
    .bind(c.req.param("tenantId"), c.req.param("provider"), Number(c.req.query("limit") ?? 20))
    .all<CheckpointRow>();

  return c.json({ count: rows.results?.length ?? 0, checkpoints: rows.results ?? [] });
});

app.post("/api/replay/:tenantId", async (c) => {
  const denied = requireServiceSecret(c);
  if (denied) return denied;
  if (!c.env.DB) {
    return c.json({ status: "unknown", reason_code: "store_unavailable" }, 503);
  }

  const tenantId = c.req.param("tenantId");
  const body = (await c.req.json().catch(() => ({}))) as {
    provider?: string;
    checkpoint_id?: string;
  };

  if (!body.provider) {
    return c.json({ status: "rejected", reason_detail: "provider is required" }, 400);
  }
  if (!PROVIDER_ENTITY_MAP[body.provider as ProviderType]) {
    return c.json({ status: "rejected", reason_detail: `Unsupported provider: ${body.provider}` }, 400);
  }

  const checkpoint = body.checkpoint_id
    ? await c.env.DB.prepare(`SELECT * FROM sync_checkpoints WHERE id = ? AND tenant_id = ? LIMIT 1`)
        .bind(body.checkpoint_id, tenantId)
        .first<CheckpointRow>()
    : await c.env.DB.prepare(
        `SELECT * FROM sync_checkpoints
         WHERE tenant_id = ? AND provider = ?
         ORDER BY created_at DESC LIMIT 1`
      )
        .bind(tenantId, body.provider)
        .first<CheckpointRow>();

  if (!checkpoint) {
    return c.json(
      {
        status: "replay_window_empty",
        reason_detail: "No checkpoint recorded for this tenant and provider.",
      },
      404
    );
  }

  const status = await getStatus(c.env.CONNECTOR_STATUS, tenantId, body.provider as ProviderType);
  if (status?.active_job) {
    return c.json(
      {
        status: "rejected",
        reason_detail: "A sync is already in progress for this provider.",
        jobId: status.active_job.job_id,
      },
      409
    );
  }

  const replayJob = buildSyncMessage({
    tenantId,
    provider: body.provider as ProviderType,
    entityTypes: [checkpoint.entity_type],
    phase: normalizeSyncPhase(checkpoint.phase),
    cursor: checkpoint.cursor_value ?? undefined,
    connectionId: status?.connectionId,
    workspaceId: status?.workspaceId,
  });

  try {
    await enqueueNewRun(c.env, replayJob);
  } catch {
    return c.json({ status: "unknown", reason_code: "handoff_unconfirmed" }, 503);
  }

  return c.json({
    status: "replayed",
    tenantId,
    provider: body.provider,
    checkpoint_id: checkpoint.id,
    entity_type: checkpoint.entity_type,
    phase: replayJob.phase,
    cursor: replayJob.cursor ?? null,
    jobId: replayJob.job_id,
  });
});

// ───────────────────────────────────────────────────────────────────────
// Queue consumer — processes sync jobs for any provider
// ───────────────────────────────────────────────────────────────────────

function completedJobKey(job: SyncQueueMessage): string {
  return `sync-completed:${job.tenant_id}:${job.provider}:${job.job_id}`;
}

function samePage(a: SyncQueueMessage, b: SyncQueueMessage): boolean {
  return a.cursor === b.cursor && JSON.stringify(a.entity_types) === JSON.stringify(b.entity_types);
}

async function enqueueNewRun(env: Bindings, job: SyncQueueMessage): Promise<void> {
  const now = new Date().toISOString();
  // Persist the recoverable envelope before delivery; a fast consumer must not
  // have its completed status overwritten by the producer.
  await updateStatus(env.CONNECTOR_STATUS, job.tenant_id, job.provider as ProviderType, {
    provider: job.provider as ProviderType,
    status: "syncing",
    phase: job.phase,
    active_job: job,
    connectionId: job.connection_id,
    workspaceId: job.workspace_id,
    activeExtractedCount: 0,
    syncCoverage: undefined,
    lastSyncStarted: now,
    lastSyncHeartbeat: now,
    error: undefined,
  });
  await env.SYNC_QUEUE.send(job);
}

async function applyFinalStatus(
  env: Bindings,
  job: SyncQueueMessage,
  serialized: string
): Promise<void> {
  const outcome = JSON.parse(serialized) as ConnectorStatus;
  await updateStatus(env.CONNECTOR_STATUS, job.tenant_id, job.provider as ProviderType, {
    ...outcome,
    active_job: undefined,
    activeExtractedCount: undefined,
    entity_cursors: {},
    last_full_entity: undefined,
    last_full_entity_cursor: undefined,
    error: outcome.error,
  });
}

async function authorizedSyncConnection(env: Bindings, job: SyncQueueMessage): Promise<boolean> {
  if (!env.DB || !job.workspace_id || job.connection_id !== `nango:${job.provider}:${job.tenant_id}`) return false;
  const rows = await env.DB.prepare(`SELECT id, connector_id, connection_type, status, authorization_status, workspace_id
    FROM tenant_connections WHERE tenant_id = ? AND provider = ? AND authorization_status = 'active'
    AND status IN ('healthy', 'connected', 'active', 'authorized')`).bind(job.tenant_id, job.provider)
    .all<{ id: string; connector_id: string; connection_type: string; workspace_id: string }>();
  return rows.results?.length === 1 && rows.results[0].id === job.connection_id &&
    rows.results[0].workspace_id === job.workspace_id && rows.results[0].connection_type === "oauth2" && !/^(host:|managed:)/.test(rows.results[0].connector_id);
}

async function processSyncJob(job: SyncQueueMessage, env: Bindings): Promise<void> {
  const tenantId = job.tenant_id;
  const provider = job.provider as ProviderType;
  const existing = await getStatus(env.CONNECTOR_STATUS, tenantId, provider);
  const completion = await env.CONNECTOR_STATUS.get(completedJobKey(job));
  if (completion) {
    // Recover a crash between the completion marker and the status write, but
    // never overwrite a subsequent run when an old delivery arrives late.
    if (existing?.active_job?.job_id === job.job_id) {
      await applyFinalStatus(env, job, completion);
    }
    return;
  }
  if (existing?.lastCompletedJobId === job.job_id) return;
  if (existing?.active_job) {
    if (existing.active_job.job_id !== job.job_id) throw new Error("sync_run_busy");
    if (!samePage(existing.active_job, job)) {
      await env.SYNC_QUEUE.send(existing.active_job);
      return;
    }
  }
  if (job.connection_id && !(await authorizedSyncConnection(env, job))) {
    await updateStatus(env.CONNECTOR_STATUS, tenantId, provider, {
      provider, status: "needs_reauth", active_job: undefined, error: "connection_authorization_required",
    });
    return;
  }
  const entities = job.entity_types?.length
    ? job.entity_types
    : await resolveSchemaEntityTypes(env, tenantId, provider);
  if (!entities.length) throw new Error("sync_entity_types_unavailable");
  const phase = job.phase || "delta";
  const isFullSync = phase === "full";
  const continuing = existing?.active_job?.job_id === job.job_id;
  const started = (continuing && existing.lastSyncStarted) || new Date().toISOString();
  const previousCount = continuing ? existing.activeExtractedCount || 0 : 0;
  await updateStatus(env.CONNECTOR_STATUS, tenantId, provider, {
    provider,
    status: "syncing",
    phase,
    active_job: job,
    activeExtractedCount: previousCount,
    connectionId: job.connection_id,
    workspaceId: job.workspace_id,
    lastSyncStarted: started,
    lastSyncHeartbeat: new Date().toISOString(),
    error: undefined,
  });
  // One source page per delivery bounds each unit of background work and makes
  // both page and entity boundaries resumable.
  const entityType = entities[0];
  const checkpointId = await writeSyncCheckpoint(env, {
    tenantId,
    provider,
    entityType,
    phase,
    jobId: job.job_id,
    cursor: job.cursor,
  });
  try {
    const response = await env.CONNECTOR.fetch(
      new Request(`http://connector/api/v1/connector/sync/${provider}/${entityType}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-tenant-id": tenantId,
          ...(env.SERVICE_SECRET ? { "x-service-secret": env.SERVICE_SECRET } : {}),
        },
        body: JSON.stringify({
          phase,
          connection_id: job.connection_id,
          workspace_id: job.workspace_id,
          since: job.since,
          full_sync: isFullSync,
          cursor: job.cursor,
          limit: job.limit,
        }),
      })
    );
    if (!response.ok) {
      if (checkpointId)
        await updateSyncCheckpoint(env, checkpointId, {
          status: "failed",
          error: `HTTP ${response.status}`,
        });
      if (response.status === 401 || response.status === 403) {
        await updateStatus(env.CONNECTOR_STATUS, tenantId, provider, {
          provider,
          status: "needs_reauth",
          active_job: undefined,
          activeExtractedCount: undefined,
          error: "Authentication expired or revoked",
          lastSyncHeartbeat: new Date().toISOString(),
        });
        return;
      }
      throw new Error(`sync_upstream_${response.status}`);
    }
    const result = (await response.json()) as {
      synced?: number;
      entities?: unknown[];
      next_cursor?: string;
      coverage?: "bounded";
    };
    const extracted =
      typeof result.synced === "number" ? result.synced : result.entities?.length || 0;
    const totalExtracted = previousCount + extracted;
    if (result.coverage === "bounded" && phase !== "creamy") {
      // Keep the usable sample, but stop this unsupported traversal. Retrying
      // the same bounded adapter cannot establish full source coverage.
      const incomplete: ConnectorStatus = {
        provider,
        status: "error",
        phase,
        syncCoverage: "bounded",
        error: "Source adapter supports an initial sample; complete sync is unavailable",
        entitiesSynced: totalExtracted,
        active_job: undefined,
        activeExtractedCount: undefined,
        lastSyncHeartbeat: new Date().toISOString(),
        entity_cursors: {},
        last_full_entity: undefined,
        last_full_entity_cursor: undefined,
      };
      if (checkpointId)
        await updateSyncCheckpoint(env, checkpointId, {
          status: "partial",
          records_processed: extracted,
          error: "source_coverage_bounded",
        });
      await env.CONNECTOR_STATUS.put(completedJobKey(job), JSON.stringify(incomplete), {
        expirationTtl: STATUS_KV_TTL_SECONDS,
      });
      await updateStatus(env.CONNECTOR_STATUS, tenantId, provider, incomplete);
      return;
    }
    const nextCursor = result.next_cursor;
    if (nextCursor && nextCursor === job.cursor) throw new Error("sync_cursor_did_not_advance");
    // Queued extraction is not evidence of canonical writes.
    if (checkpointId)
      await updateSyncCheckpoint(env, checkpointId, {
        records_processed: extracted,
        cursor_value: nextCursor || null,
        status: nextCursor ? "partial" : "completed",
        ...(!nextCursor ? { completed_at: new Date().toISOString() } : {}),
      });
    const remainingEntities = nextCursor && phase !== "creamy" ? entities : entities.slice(1);
    if (remainingEntities.length) {
      const continuation: SyncQueueMessage = {
        ...job,
        entity_types: remainingEntities,
        cursor: nextCursor && phase !== "creamy" ? nextCursor : undefined,
        message_id: crypto.randomUUID(),
        enqueued_at: new Date().toISOString(),
      };
      await updateStatus(env.CONNECTOR_STATUS, tenantId, provider, {
        provider,
        status: "syncing",
        phase,
        active_job: continuation,
        activeExtractedCount: totalExtracted,
        lastSyncHeartbeat: new Date().toISOString(),
        entitiesSynced: totalExtracted,
        entity_cursors: continuation.cursor ? { [entityType]: continuation.cursor } : {},
        last_full_entity: isFullSync ? remainingEntities[0] : undefined,
        last_full_entity_cursor: isFullSync ? continuation.cursor : undefined,
      });
      try {
        await env.SYNC_QUEUE.send(continuation);
      } catch {
        throw new Error("sync_continuation_delivery_failed");
      }
      return;
    }
    const now = new Date().toISOString();
    const completed: ConnectorStatus = {
      provider,
      status: "healthy",
      phase,
      lastSyncCompleted: now,
      lastSyncHeartbeat: now,
      ...(phase === "creamy" ? { last_creamy_at: now } : { lastSuccessfulSyncStarted: started }),
      ...(isFullSync ? { last_full_sync_at: now } : {}),
      entitiesSynced: totalExtracted,
      nextSyncDue: new Date(
        Date.now() + (phase === "creamy" ? getFullSyncDelayMs(env) : 6 * 60 * 60 * 1000)
      ).toISOString(),
      active_job: undefined,
      activeExtractedCount: undefined,
      lastCompletedJobId: job.job_id,
      syncCoverage: undefined,
      entity_cursors: {},
      last_full_entity: undefined,
      last_full_entity_cursor: undefined,
      error: undefined,
    };
    await env.CONNECTOR_STATUS.put(completedJobKey(job), JSON.stringify(completed), {
      expirationTtl: STATUS_KV_TTL_SECONDS,
    });
    await updateStatus(env.CONNECTOR_STATUS, tenantId, provider, completed);
  } catch (error) {
    if (checkpointId)
      await updateSyncCheckpoint(env, checkpointId, {
        status: "failed",
        error: error instanceof Error ? error.message : "sync_failed",
      });
    throw error;
  }
}

// ───────────────────────────────────────────────────────────────────────
// Scheduled handler — sync all active connectors (every 6 hours)
// ───────────────────────────────────────────────────────────────────────

async function handleScheduled(env: Bindings): Promise<void> {
  console.log("[ConnectorSync] Cron triggered — syncing all active connectors");
  const fullSyncDelayMs = getFullSyncDelayMs(env);

  // List all connector status keys to find active tenants/providers
  const list = await env.CONNECTOR_STATUS.list({ prefix: "sync:" });

  for (const key of list.keys) {
    const raw = await env.CONNECTOR_STATUS.get(key.name);
    if (!raw) continue;

    const status: ConnectorStatus = JSON.parse(raw);
    if (status.status === "needs_reauth" || status.status === "not_configured") continue;

    // Extract tenantId and provider from key: "sync:{tenantId}:{provider}"
    const parts = key.name.split(":");
    if (parts.length < 3) continue;

    const tenantId = parts[1];
    const provider = parts[2] as ProviderType;

    if (status.active_job) {
      const heartbeat = Date.parse(status.lastSyncHeartbeat || status.lastSyncStarted || "");
      if (Number.isFinite(heartbeat) && Date.now() - heartbeat < 30 * 60 * 1000) continue;
      await updateStatus(env.CONNECTOR_STATUS, tenantId, provider, {
        provider,
        status: "syncing",
        lastSyncHeartbeat: new Date().toISOString(),
      });
      await env.SYNC_QUEUE.send(status.active_job);
      continue;
    }
    if (status.syncCoverage === "bounded") continue;
    if (
      !status.last_full_sync_at &&
      status.initial_load &&
      status.initial_load.status !== "extracted"
    )
      continue;
    const due = Date.parse(status.nextSyncDue || "");
    if (Number.isFinite(due) && due > Date.now()) continue;

    // Schema-driven: resolve entity types from schema config
    const entities = await resolveSchemaEntityTypes(env, tenantId, provider);
    if (entities.length === 0) {
      console.log(
        `[ConnectorSync] Skipping ${provider} for tenant ${tenantId} — no schema-defined entity types`
      );
      continue;
    }

    const creamyAt = status.last_creamy_at ? Date.parse(status.last_creamy_at) : Number.NaN;
    const awaitingFullSync = Number.isFinite(creamyAt) && !status.last_full_sync_at;
    if (awaitingFullSync && Date.now() - creamyAt < fullSyncDelayMs) continue;

    if (awaitingFullSync) {
      const syncMsg = buildSyncMessage({
        tenantId,
        provider,
        entityTypes: entities,
        phase: "full",
        connectionId: status.connectionId,
      workspaceId: status.workspaceId,
      });

      await enqueueNewRun(env, syncMsg);
      console.log(`[ConnectorSync] Queued delayed full sync: ${provider} for tenant ${tenantId}`);
      continue;
    }

    const since = status.lastSuccessfulSyncStarted;

    const syncMsg = buildSyncMessage({
      tenantId,
      provider,
      entityTypes: entities,
      since,
      connectionId: status.connectionId,
      workspaceId: status.workspaceId,
    });

    await enqueueNewRun(env, syncMsg);
    console.log(`[ConnectorSync] Queued delta sync: ${provider} for tenant ${tenantId}`);
  }
}

// ───────────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────────

async function updateStatus(
  kv: KVNamespace,
  tenantId: string,
  provider: ProviderType,
  status: ConnectorStatus
): Promise<void> {
  const existing = await getStatus(kv, tenantId, provider);
  const merged = { ...(existing || {}), ...status } as ConnectorStatus;

  if (merged.entity_cursors && Object.keys(merged.entity_cursors).length === 0) {
    delete merged.entity_cursors;
  }
  if (!merged.last_full_entity) {
    delete merged.last_full_entity;
  }
  if (!merged.last_full_entity_cursor) {
    delete merged.last_full_entity_cursor;
  }

  await kv.put(`sync:${tenantId}:${provider}`, JSON.stringify(merged), {
    expirationTtl: STATUS_KV_TTL_SECONDS,
  });
}

async function getStatus(
  kv: KVNamespace,
  tenantId: string,
  provider: ProviderType
): Promise<ConnectorStatus | null> {
  const raw = await kv.get(`sync:${tenantId}:${provider}`);
  return raw ? (JSON.parse(raw) as ConnectorStatus) : null;
}

// ───────────────────────────────────────────────────────────────────────
// Export
// ───────────────────────────────────────────────────────────────────────

/**
 * Clean up sync checkpoints older than 90 days.
 * Fires alongside the scheduled sync trigger.
 */
async function cleanupOldCheckpoints(env: Bindings): Promise<void> {
  if (!env.DB) return;

  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);
  const cutoffIso = cutoff.toISOString();

  try {
    await env.DB.prepare(`DELETE FROM sync_checkpoints WHERE created_at < ?`).bind(cutoffIso).run();
    console.log(`[ConnectorSync] Cleaned checkpoints older than ${cutoffIso}`);
  } catch (err) {
    console.error("[ConnectorSync] Checkpoint cleanup error:", err);
  }
}

export default {
  fetch: app.fetch,

  async scheduled(event: ScheduledEvent, env: Bindings): Promise<void> {
    await handleScheduled(env);
    await cleanupOldCheckpoints(env);
  },
  async queue(batch: MessageBatch<SyncQueueMessage>, env: Bindings): Promise<void> {
    for (const message of batch.messages) {
      try {
        await processSyncJob(message.body, env);
        message.ack();
      } catch (error: any) {
        console.error(`[ConnectorSync] Job failed:`, error.message);
        const job = message.body;
        const latest = await getStatus(
          env.CONNECTOR_STATUS,
          job.tenant_id,
          job.provider as ProviderType
        );
        const completion = await env.CONNECTOR_STATUS.get(completedJobKey(job));
        if (completion) {
          if (latest?.active_job?.job_id === job.job_id)
            await applyFinalStatus(env, job, completion);
          message.ack();
          continue;
        }
        if (!latest?.active_job || latest.active_job.job_id === job.job_id) {
          await updateStatus(env.CONNECTOR_STATUS, job.tenant_id, job.provider as ProviderType, {
            provider: job.provider as ProviderType,
            status: "error",
            error: error.message,
          });
        }
        // A persisted continuation survives a failed send. Retry that envelope,
        // rather than acknowledging an older page without delivering its successor.
        if (latest?.active_job?.job_id === job.job_id && !samePage(latest.active_job, job)) {
          try {
            await env.SYNC_QUEUE.send(latest.active_job);
            message.ack();
            continue;
          } catch {
            /* broker retry remains pending */
          }
        }
        message.retry();
      }
    }
  },
};

// ───────────────────────────────────────────────────────────────────────
// Sync Scheduler Durable Object — self-rescheduling Full/Delta scheduler.
// Replaces the account-wide cron (which hit a trigger-slot limit). Aligns with
// the per-tenant Continuity model: a DO alarm, not a scarce global cron slot.
// Initial admission arms recovery automatically; manual arming remains available.
// Pending deliveries retry each minute; normal background sweeps run hourly.
// ───────────────────────────────────────────────────────────────────────
const SCHEDULER_INTERVAL_MS = 60 * 60 * 1000; // hourly

interface InitialRun { job: SyncQueueMessage; delivery: "pending" | "sent" | "done" | "blocked"; }
export class SyncSchedulerDO {
  private mutex: Promise<unknown> = Promise.resolve();
  constructor(private state: DurableObjectState, private env: Bindings) {}
  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const operation = this.mutex.then(fn);
    this.mutex = operation.catch(() => undefined);
    return operation;
  }
  private async armSoon() {
    const due = Date.now() + 60_000;
    const existing = await this.state.storage.getAlarm();
    if (existing === null || existing > due) await this.state.storage.setAlarm(due);
  }
  private async deliver(key: string, saved: InitialRun) {
    const status = await getStatus(this.env.CONNECTOR_STATUS, saved.job.tenant_id, saved.job.provider as ProviderType);
    if (await this.env.CONNECTOR_STATUS.get(completedJobKey(saved.job)) || status?.lastCompletedJobId === saved.job.job_id) {
      saved.delivery = "done";
    } else if (!(await authorizedSyncConnection(this.env, saved.job))) {
      saved.delivery = "blocked";
    } else if (status?.active_job && status.active_job.job_id !== saved.job.job_id) {
      return; // Never replace another run or its cursor.
    } else {
      // Recovery sends the persisted continuation; it never resets accumulated progress.
      await this.env.SYNC_QUEUE.send(status?.active_job || saved.job);
      saved.delivery = "sent";
    }
    await this.state.storage.put(`initial:${key}`, saved);
    await this.state.storage.delete(`initial-pending:${key}`);
  }
  async fetch(request: Request): Promise<Response> {
    return this.serialized(async () => {
      if (new URL(request.url).pathname !== "/initial") {
        await this.armSoon(); return Response.json({ armed: true });
      }
      const body = await request.json() as { tenantId: string; provider: ProviderType; entities: string[]; key: string; connectionId: string; workspaceId: string; limit: number };
      if (!body.tenantId || !PROVIDER_ENTITY_MAP[body.provider] || !/^[a-f0-9]{64}$/.test(body.key) ||
          !body.connectionId || !body.workspaceId || !Array.isArray(body.entities) || !body.entities.length) return Response.json({ error: "initial_sync_invalid" }, { status: 400 });
      const key = `${body.tenantId}:${body.provider}:${body.key}`;
      let saved = await this.state.storage.get<InitialRun>(`initial:${key}`);
      const firstDelivery = !saved;
      if (!saved) {
        const status = await getStatus(this.env.CONNECTOR_STATUS, body.tenantId, body.provider);
        if (status?.active_job) return Response.json({ state: "busy", jobId: status.active_job.job_id }, { status: 202 });
        const job = buildSyncMessage({ tenantId: body.tenantId, provider: body.provider, entityTypes: body.entities,
          phase: "creamy", connectionId: body.connectionId, workspaceId: body.workspaceId, limit: 100 });
        if (!(await authorizedSyncConnection(this.env, job))) return Response.json({ error: "connection_authorization_required" }, { status: 403 });
        saved = { job, delivery: "pending" };
        await this.state.storage.transaction(async txn => {
          await txn.put(`initial:${key}`, saved!);
          await txn.put(`initial-pending:${key}`, true);
        });
      }
      if (saved.delivery === "pending") {
        await this.armSoon();
        try {
          // Initial status is persisted before send so the consumer/recovery owns progress.
          const status = await getStatus(this.env.CONNECTOR_STATUS, saved.job.tenant_id, saved.job.provider as ProviderType);
          if (firstDelivery && !status?.active_job && !(await this.env.CONNECTOR_STATUS.get(completedJobKey(saved.job))) && status?.lastCompletedJobId !== saved.job.job_id) {
            await enqueueNewRun(this.env, saved.job);
            saved.delivery = "sent";
            await this.state.storage.put(`initial:${key}`, saved);
            await this.state.storage.delete(`initial-pending:${key}`);
          } else await this.deliver(key, saved);
        } catch { return Response.json({ state: "pending", jobId: saved.job.job_id }, { status: 202 }); }
      }
      if (saved.delivery === "sent") {
        const status = await getStatus(this.env.CONNECTOR_STATUS, saved.job.tenant_id, saved.job.provider as ProviderType);
        const completed = Boolean(await this.env.CONNECTOR_STATUS.get(completedJobKey(saved.job)))
          || status?.lastCompletedJobId === saved.job.job_id;
        if (completed) {
          saved.delivery = "done";
          await this.state.storage.put(`initial:${key}`, saved);
        } else if (!status) {
          // KV status expires after 30 days while the admission remains. Rebuild it.
          saved.delivery = "pending";
          await this.state.storage.put(`initial-pending:${key}`, true);
          try {
            await this.deliver(key, saved);
          } catch {
            return Response.json({ state: "pending", jobId: saved.job.job_id }, { status: 202 });
          }
        }
      }
      return Response.json({ state: saved.delivery, jobId: saved.job.job_id, phase: "creamy" }, { status: saved.delivery === "blocked" ? 409 : 200 });
    });
  }
  async alarm(): Promise<void> {
    return this.serialized(async () => {
      let pending = false;
      try {
        const keys = await this.state.storage.list({ prefix: "initial-pending:", limit: 100 });
        for (const name of keys.keys()) {
          const key = name.slice("initial-pending:".length);
          const saved = await this.state.storage.get<InitialRun>(`initial:${key}`);
          if (saved) { try { await this.deliver(key, saved); } catch { pending = true; } }
          else await this.state.storage.delete(name);
        }
        pending ||= (await this.state.storage.list({ prefix: "initial-pending:", limit: 1 })).size > 0;
        await handleScheduled(this.env);
        await cleanupOldCheckpoints(this.env);
      } catch (err) { pending = true; console.error("[SyncSchedulerDO] sweep failed", err); }
      await this.state.storage.setAlarm(Date.now() + (pending ? 60_000 : SCHEDULER_INTERVAL_MS));
    });
  }
}
