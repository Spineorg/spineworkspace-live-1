/**
 * Continuity Service — Cloudflare D1 Memory Layer (DECISION 22)
 *
 * HTTP service (Cloudflare Worker) providing:
 * - Session event write (append-only)
 * - Session read (events + checkpoints)
 * - Session listing (by user, status, tags)
 * - Triage integration (promote to canonical layer)
 * - TTL cleanup (scheduled)
 *
 * Data store: Cloudflare D1 (reads) + Pipeline db-proxy (writes).
 * Edge cache: D1 for fast session lookups.
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import type {
  SessionEvent,
  SessionContainer,
  ContinuityCheckpoint,
  WriteEventRequest,
  WriteEventResponse,
  SessionListResult,
  SessionEventsResult,
  TriageDecision,
} from "./types";
export type {
  SessionEvent,
  SessionContainer,
  ContinuityCheckpoint,
  WriteEventRequest,
  WriteEventResponse,
  SessionListResult,
  SessionEventsResult,
  TriageDecision,
  EventType,
  SessionStatus,
  TriageOutcome,
} from "./types";

import {
  insert,
  update,
  select,
  selectOne,
  generateId,
  nowIso,
  type DbConfig,
} from "./supabase";
import {
  assembleContinuity,
  parseGroundingContextInput,
} from "./continuity-assembler";
import type { CurrentBusinessContext } from "@spineworkspace/spine-schema";
import { resolveMemoryReadAuthority } from "./memory-read-authority";

// ============================================================================
// Environment
// ============================================================================

interface Env {
  // DECISION 22: Cloudflare-only product plane. D1 for reads, Pipeline db-proxy for writes.
  DEFAULT_TTL_DAYS: string;
  MAX_EVENTS_PER_SESSION: string;
  CHECKPOINT_INTERVAL: string;
  KNOWLEDGE: Fetcher;
  TASKS_QUEUE?: Queue;
  MCP_CONNECTOR?: Fetcher;
  TRIAGE_BOT_API_KEY?: string;
  DB: D1Database;
  PIPELINE: Fetcher;
  /**
   * F-V16 repair: the private shared assertion the Gateway sets on internal
   * service-binding forwards. Identity headers (x-tenant-id / x-user-id) are
   * trustworthy ONLY when this secret is presented alongside `cf-worker` —
   * a public caller can forge both headers. Unset in an environment means the
   * service accepts ONLY binding traffic (cf-worker present, assertion
   * checked against the configured secret).
   */
  GATEWAY_CONNECTOR_AUTH_SECRET?: string;
  /** Optional Supermemory mirror for G50 stale org_memory grounding (ADR-2026-09-30-01). */
  SUPERMEMORY_API_KEY?: string;
  SUPERMEMORY_CONTAINER_TAG?: string;
}

function getConfig(env: Env) {
  return {
    defaultTtlDays: parseInt(env.DEFAULT_TTL_DAYS || "7"),
    maxEventsPerSession: parseInt(env.MAX_EVENTS_PER_SESSION || "1000"),
    checkpointInterval: parseInt(env.CHECKPOINT_INTERVAL || "50"),
  };
}

function sb(env: Env): DbConfig {
  return {
    DB: env.DB,
    PIPELINE: env.PIPELINE,
  };
}

// ============================================================================
// App Setup
// ============================================================================

const app = new Hono<{
  Bindings: Env;
  Variables: {
    requestId: string;
    tenantId?: string;
    actor?: { tenantId: string; userId?: string; role?: string };
  };
}>();
app.use("*", cors());

/**
 * F-V16 repair — principal verification at the continuity boundary.
 *
 * Identity headers (x-tenant-id / x-user-id) are resolved authority ONLY when
 * the request arrived over a Gateway service binding carrying the private
 * shared assertion (`x-iw-gateway-auth` === GATEWAY_CONNECTOR_AUTH_SECRET).
 * A public caller can forge both headers, so bare HTTP callers are rejected
 * with 401 before any tenant-scoped read executes (proven exploitable by the
 * Phase T cross-tenant memory read).
 *
 * Fail-closed: if the secret is not configured in the environment, the
 * assertion check cannot pass and ALL traffic is refused — a monitoring or
 * provenance gap must not become an authorization bypass.
 */
app.use("/v1/continuity/*", async (c, next) => {
  const assertion = c.req.header("x-iw-gateway-auth");
  const secret = c.env.GATEWAY_CONNECTOR_AUTH_SECRET;
  const isServiceBinding = c.req.header("cf-worker") !== undefined;
  const trusted = isServiceBinding && Boolean(secret) && assertion === secret;

  if (!trusted) {
    return c.json(
      {
        error: "unauthorized",
        message:
          "Continuity is an internal governed surface. Requests must arrive through the Gateway trust boundary.",
      },
      401
    );
  }

  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) {
    return c.json({ error: "x-tenant-id required" }, 400);
  }
  c.set("actor", {
    tenantId,
    userId: c.req.header("x-user-id") || undefined,
    role: c.req.header("x-user-role") || undefined,
  });
  await next();
});

// Session containers are participant continuity, never tenant-wide shared memory.
// Explicit sharing needs a governed grant contract; an org role is not that grant.
app.use("/v1/continuity/*", async (c, next) => {
  const path = c.req.path;
  if (path === "/v1/continuity/events" || path === "/v1/continuity/search" ||
      path === "/v1/continuity/sessions" || path.startsWith("/v1/continuity/sessions/")) {
    const authority = resolveMemoryReadAuthority(c.get("actor"), {
      userId: c.req.query("user_id"), scopes: "personal",
    });
    if (!authority.ok) return c.json({ error: authority.error }, authority.status);
  }
  await next();
});

app.use("*", async (c, next) => {
  const requestId = c.req.header("x-request-id") || crypto.randomUUID();
  c.res.headers.set("x-correlation-id", requestId);
  c.set("requestId", requestId);
  await next();
});

// ============================================================================
// Health
// ============================================================================

app.get("/health", (c) => {
  return c.json({
    status: "ok",
    service: "continuity",
    store: "cloudflare-d1",
    version: "2.0.0",
  });
});

// ============================================================================
// POST /v1/continuity/events — Write Event (Core)
// ============================================================================

const WriteEventSchema = z.object({
  session_id: z.string().optional(),
  type: z.enum([
    "cognition.event",
    "entity.event",
    "governance.event",
    "workflow.event",
    "communication.event",
    "continuity.event",
    "system.event",
    "decision.event",
  ]),
  user_id: z.string().min(1),
  account_id: z.string().optional(),
  content: z.unknown(),
  source: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
  parent_event_id: z.string().optional(),
});

app.post("/v1/continuity/events", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const body = await c.req.json().catch(() => ({}));
  const parsed = WriteEventSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid event", details: parsed.error.flatten() }, 400);
  }

  const actor = c.get("actor")!;
  if (parsed.data.user_id !== actor.userId) {
    return c.json({ error: "MEMORY_PRINCIPAL_MISMATCH" }, 403);
  }
  const config = getConfig(c.env);
  const db = sb(c.env);
  const req = parsed.data as WriteEventRequest;
  const timestamp = nowIso();
  const sessionId = req.session_id || generateId("sess");
  const eventId = generateId("event:" + req.type.split(".")[0]);

  // 1. Fetch or create session container
  let session: SessionContainer | null = null;
  let isNewSession = false;

  if (req.session_id) {
    const { data, error } = await selectOne<SessionContainer>(db, "memory.session_containers", {
      id: req.session_id,
      tenant_id: tenantId,
    });
    if (error) return c.json({ error: "Session lookup failed" }, 503);
    if (data && data.user_id !== actor.userId) return c.json({ error: "Session not found" }, 404);
    if (data?.status === "closed") return c.json({ error: "Session is closed" }, 409);
    session = data;
  }
  if (req.parent_event_id) {
    const { data: parent, error } = await selectOne<SessionEvent>(db, "memory.session_events", {
      id: req.parent_event_id, tenant_id: tenantId, user_id: actor.userId, session_id: sessionId,
    });
    if (error) return c.json({ error: "Event lookup failed" }, 503);
    if (!parent) return c.json({ error: "Parent event not found" }, 404);
  }

  if (!session) {
    isNewSession = true;
    session = {
      id: sessionId,
      tenant_id: tenantId,
      user_id: req.user_id,
      account_id: req.account_id,
      started_at: timestamp,
      last_event_at: timestamp,
      event_count: 1,
      status: "active",
      tags: [],
      metadata: {},
      created_at: timestamp,
      updated_at: timestamp,
    };

    const { error } = await insert(
      db,
      "memory.session_containers",
      session as unknown as Record<string, unknown>
    );
    if (error) return c.json({ error: "Session create failed", message: error }, 500);
  } else {
    // Update existing session
    const { error } = await update(
      db,
      "memory.session_containers",
      { id: session.id, tenant_id: tenantId, user_id: actor.userId },
      {
        last_event_at: timestamp,
        event_count: session.event_count + 1,
        updated_at: timestamp,
      }
    );
    if (error) return c.json({ error: "Session update failed", message: error }, 500);
    session.last_event_at = timestamp;
    session.event_count += 1;
  }

  // 2. Build event row
  const event: SessionEvent = {
    id: eventId,
    tenant_id: tenantId,
    session_id: sessionId,
    user_id: req.user_id,
    account_id: req.account_id,
    event_type: req.type,
    source: req.source,
    content:
      typeof req.content === "object" && req.content !== null
        ? (req.content as Record<string, unknown>)
        : { value: req.content },
    metadata: req.metadata || {},
    lineage: req.parent_event_id
      ? { parent_event_id: req.parent_event_id, root_session_id: sessionId }
      : { root_session_id: sessionId },
    created_at: timestamp,
  };

  // 3. Persist event
  const { error: eventError } = await insert(
    db,
    "memory.session_events",
    event as unknown as Record<string, unknown>
  );
  if (eventError) return c.json({ error: "Event write failed", message: eventError }, 500);

  // 4. Checkpoint if threshold reached
  let checkpointCreated: string | undefined;
  if (!isNewSession && session.event_count % config.checkpointInterval === 0) {
    checkpointCreated = await createCheckpoint(db, c.env, session);
  }

  // 5. Auto-close session if max events reached
  if (session.event_count >= config.maxEventsPerSession) {
    await update(
      db,
      "memory.session_containers",
      { id: session.id, tenant_id: tenantId, user_id: actor.userId },
      {
        status: "closed",
        triage_status: "pending",
        updated_at: nowIso(),
      }
    );

    if (c.env.TASKS_QUEUE) {
      c.executionCtx.waitUntil(
        c.env.TASKS_QUEUE.send({
          type: "session_ready_for_triage",
          tenant_id: tenantId,
          session_id: sessionId,
          event_count: session.event_count,
        })
      );
    }
  }

  const response: WriteEventResponse = {
    event_id: eventId,
    session_id: sessionId,
    checkpoint_created: checkpointCreated,
  };

  return c.json({ success: true, data: response }, 201);
});

// ============================================================================
// GET /v1/continuity/sessions — List Sessions
// ============================================================================

app.get("/v1/continuity/sessions", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const db = sb(c.env);
  const userId = c.get("actor")!.userId!;
  const accountId = c.req.query("account_id");
  const status = c.req.query("status");
  const since = c.req.query("since");
  const until = c.req.query("until");
  const limit = Math.min(parseInt(c.req.query("limit") || "20"), 100);
  const offset = parseInt(c.req.query("offset") || "0");

  const params: Record<string, string | undefined> = {
    tenant_id: `eq.${tenantId}`,
    order: "last_event_at.desc",
    limit: String(limit),
    offset: String(offset),
  };

  if (userId) params.user_id = `eq.${userId}`;
  if (accountId) params.account_id = `eq.${accountId}`;
  if (status) params.status = `eq.${status}`;
  if (since) params.last_event_at = `gte.${since}`;
  if (until) params.last_event_at = `lte.${until}`;

  const { data, error, count } = await select<SessionContainer>(
    db,
    "memory.session_containers",
    params,
    { count: "exact" }
  );

  if (error) return c.json({ error: "Query failed", message: error }, 500);

  const response: SessionListResult = {
    sessions: data || [],
    total: count || 0,
    limit,
    offset,
  };

  return c.json({ success: true, data: response });
});

// ============================================================================
// GET /v1/continuity/sessions/:id — Read Session + Events
// ============================================================================

app.get("/v1/continuity/sessions/:id", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const sessionId = c.req.param("id");
  const db = sb(c.env);

  // 1. Get session container
  const { data: session, error: sessionError } = await selectOne<SessionContainer>(
    db,
    "memory.session_containers",
    { id: sessionId, tenant_id: tenantId, user_id: c.get("actor")!.userId }
  );

  if (sessionError) return c.json({ error: "Session lookup failed" }, 503);
  if (!session) return c.json({ error: "Session not found" }, 404);

  // 2. Get events ordered by created_at
  const { data: events, error: eventsError } = await select<SessionEvent>(db, "memory.session_events", {
    session_id: `eq.${sessionId}`,
    tenant_id: `eq.${tenantId}`,
    user_id: `eq.${c.get("actor")!.userId}`,
    order: "created_at.desc",
    limit: "500",
  });

  // 3. Get latest checkpoint
  const { data: checkpoints, error: checkpointsError } = await select<ContinuityCheckpoint>(
    db,
    "memory.continuity_checkpoints",
    {
      session_id: `eq.${sessionId}`,
      tenant_id: `eq.${tenantId}`,
      user_id: `eq.${c.get("actor")!.userId}`,
      order: "checkpoint_at.desc",
      limit: "1",
    }
  );

  if (eventsError || checkpointsError) return c.json({ error: "Session context unavailable" }, 503);

  const result: SessionEventsResult = {
    session,
    events: events || [],
    checkpoints: checkpoints || [],
    event_count: events?.length || 0,
  };

  return c.json({ success: true, data: result });
});

// ============================================================================
// POST /v1/continuity/sessions/:id/resume — Resume Session
// ============================================================================

app.post("/v1/continuity/sessions/:id/resume", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const sessionId = c.req.param("id");
  const db = sb(c.env);

  const { data: session, error: sessionError } = await selectOne<SessionContainer>(
    db,
    "memory.session_containers",
    { id: sessionId, tenant_id: tenantId, user_id: c.get("actor")!.userId }
  );

  if (sessionError) return c.json({ error: "Session lookup failed" }, 503);
  if (!session) return c.json({ error: "Session not found" }, 404);

  if (session.status === "closed") {
    return c.json({ error: "Session is closed, create a new one" }, 409);
  }

  // Update status to active
  const { error: resumeError } = await update(
    db,
    "memory.session_containers",
    { id: sessionId, tenant_id: tenantId, user_id: c.get("actor")!.userId },
    {
      status: "active",
      last_event_at: nowIso(),
      updated_at: nowIso(),
    }
  );

  if (resumeError) return c.json({ error: "Session resume failed" }, 503);
  session.status = "active";

  // Get latest checkpoint
  const { data: checkpoints, error: checkpointsError } = await select<ContinuityCheckpoint>(
    db,
    "memory.continuity_checkpoints",
    {
      session_id: `eq.${sessionId}`,
      tenant_id: `eq.${tenantId}`,
      user_id: `eq.${c.get("actor")!.userId}`,
      order: "checkpoint_at.desc",
      limit: "1",
    }
  );

  const checkpoint = checkpoints?.[0];

  // Get recent events
  const { data: events, error: eventsError } = await select<SessionEvent>(db, "memory.session_events", {
    session_id: `eq.${sessionId}`,
    tenant_id: `eq.${tenantId}`,
    user_id: `eq.${c.get("actor")!.userId}`,
    order: "created_at.desc",
    limit: "100",
  });

  if (eventsError || checkpointsError) return c.json({ error: "Session context unavailable" }, 503);

  return c.json({
    success: true,
    data: {
      session,
      checkpoint: checkpoint
        ? {
            id: checkpoint.id,
            at: checkpoint.checkpoint_at,
            compressed_state: checkpoint.compressed_state,
          }
        : null,
      recent_events: (events || []).map((e) => ({
        id: e.id,
        type: e.event_type,
        timestamp: e.created_at,
        source: e.source,
        content: e.content,
      })),
      event_count: events?.length || 0,
    },
  });
});

// ============================================================================
// POST /v1/continuity/sessions/:id/close — Close Session
// ============================================================================

app.post("/v1/continuity/sessions/:id/close", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const sessionId = c.req.param("id");
  const db = sb(c.env);

  const { data: session, error: sessionError } = await selectOne<SessionContainer>(
    db,
    "memory.session_containers",
    { id: sessionId, tenant_id: tenantId, user_id: c.get("actor")!.userId }
  );

  if (sessionError) return c.json({ error: "Session lookup failed" }, 503);
  if (!session) return c.json({ error: "Session not found" }, 404);

  const { error: closeError } = await update(
    db,
    "memory.session_containers",
    { id: sessionId, tenant_id: tenantId, user_id: c.get("actor")!.userId },
    {
      status: "closed",
      triage_status: "pending",
      last_event_at: nowIso(),
      updated_at: nowIso(),
    }
  );

  if (closeError) return c.json({ error: "Session close failed" }, 503);

  if (c.env.TASKS_QUEUE) {
    c.executionCtx.waitUntil(
      c.env.TASKS_QUEUE.send({
        type: "session_ready_for_triage",
        tenant_id: tenantId,
        session_id: sessionId,
        event_count: session.event_count,
      })
    );
  }

  return c.json({ success: true, data: { session_id: sessionId, status: "closed" } });
});

// ============================================================================
// POST /v1/continuity/sessions/:id/triage — Triage Decision
// ============================================================================

const TriageDecisionSchema = z.object({
  outcome: z.enum([
    "retain_ephemeral",
    "summarize",
    "promote_to_knowledge",
    "attach_artifact",
    "update_doctrine",
    "generate_projection",
    "archive",
  ]),
  reason: z.string().optional(),
  approved_by: z.string().optional(),
  promoted_entities: z.array(z.object({ type: z.string(), id: z.string() })).optional(),
});

app.post("/v1/continuity/sessions/:id/triage", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const sessionId = c.req.param("id");
  const body = await c.req.json().catch(() => ({}));
  const parsed = TriageDecisionSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid triage decision", details: parsed.error.flatten() }, 400);
  }

  if (parsed.data.approved_by && parsed.data.approved_by !== c.get("actor")!.userId) {
    return c.json({ error: "MEMORY_PRINCIPAL_MISMATCH" }, 403);
  }
  if (parsed.data.outcome === "promote_to_knowledge" || parsed.data.outcome === "update_doctrine") {
    return c.json({ error: "GOVERNED_PROMOTION_REQUIRED" }, 403);
  }
  const db = sb(c.env);

  const { data: session, error: sessionError } = await selectOne<SessionContainer>(
    db,
    "memory.session_containers",
    { id: sessionId, tenant_id: tenantId, user_id: c.get("actor")!.userId }
  );

  if (sessionError) return c.json({ error: "Session lookup failed" }, 503);
  if (!session) return c.json({ error: "Session not found" }, 404);

  const decision: TriageDecision = {
    session_id: sessionId,
    outcome: parsed.data.outcome,
    reason: parsed.data.reason,
    approved_by: parsed.data.approved_by,
    promoted_entities: parsed.data.promoted_entities,
  };

  // Update session with triage outcome
  const { error: triageError } = await update(
    db,
    "memory.session_containers",
    { id: sessionId, tenant_id: tenantId, user_id: c.get("actor")!.userId },
    {
      triage_status: "rejected",
      triage_outcome: parsed.data.outcome,
      updated_at: nowIso(),
    }
  );

  if (triageError) return c.json({ error: "Session triage failed" }, 503);

  return c.json({ success: true, data: decision });
});

// ============================================================================
// POST /v1/continuity/search — Search Events by Content
// ============================================================================

app.get("/v1/continuity/assemble", async (c) => {
  const authority = resolveMemoryReadAuthority(c.get("actor"), {
    userId: c.req.query("user_id"),
    role: c.req.query("role"),
    scopes: c.req.query("scopes"),
  });
  if (!authority.ok) return c.json({ error: authority.error }, authority.status);
  const { tenantId, userId, scopes } = authority;
  const limit = c.req.query("limit") ? parseInt(c.req.query("limit") as string, 10) : undefined;
  const entityId = c.req.query("entity_id") || undefined;
  const accountId = c.req.query("account_id") || undefined;
  const groundingParam = c.req.query("grounding_context");
  let groundingContext: CurrentBusinessContext | undefined;
  if (groundingParam) {
    try {
      groundingContext = parseGroundingContextInput(JSON.parse(groundingParam));
    } catch {
      return c.json({ error: "grounding_context must be valid JSON" }, 400);
    }
  }

  const { createSupermemoryGroundingMirror } = await import("./supermemory-grounding-bridge.js");
  const supermemoryMirror = createSupermemoryGroundingMirror(c.env);

  const bundle = await assembleContinuity(
    c.env.DB,
    {
      tenantId,
      userId,
      scopes,
      allowTenantRoleFallback: false,
      limit,
      entityId,
      accountId,
      groundingContext,
    },
    supermemoryMirror ? { mirrorGroundingToSupermemory: supermemoryMirror } : undefined
  );
  return c.json(bundle);
});

app.get("/v1/continuity/historical-recall", async (c) => {
  const authority = resolveMemoryReadAuthority(c.get("actor"), {
    userId: c.req.query("user_id"),
    role: c.req.query("role"),
    scopes: c.req.query("scopes"),
  }, "historical");
  if (!authority.ok) return c.json({ error: authority.error }, authority.status);
  const { tenantId, userId } = authority;

  const query = c.req.query("q")?.trim();
  if (!query) return c.json({ error: "q query parameter required" }, 400);

  const limit = c.req.query("limit") ? parseInt(c.req.query("limit") as string, 10) : undefined;

  const { recallHistoricalContext } = await import("./supermemory-recall.js");
  const result = await recallHistoricalContext(c.env, tenantId, query, userId);
  if (limit !== undefined && !Number.isNaN(limit) && result.hits.length > limit) {
    result.hits = result.hits.slice(0, limit);
  }
  return c.json(result);
});


// Delegated canonical-store reads for surfaces that must not issue raw SQL
// (GATE-06): MCP/AI-runtime surfaces call this one route through the
// CONTINUITY service binding; the continuity service owns the D1 reads.
// Every query remains tenant-scoped by the required x-tenant-id header.
const ENTITY_READ_ORDER = new Set(["updated_at desc", "updated_at asc", "created_at desc"]);

app.get("/v1/continuity/entity-read", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);
  const op = c.req.query("op") ?? "list";
  const limit = Math.min(Number(c.req.query("limit")) || 20, 200);
  const db = c.env.DB;

  try {
    if (op === "list") {
      const entityType = c.req.query("entity_type");
      if (!entityType) return c.json({ error: "entity_type required" }, 400);
      let sql = "SELECT id, name, status, data, created_at, updated_at FROM spine_entities WHERE tenant_id = ? AND entity_type = ?";
      const params: unknown[] = [tenantId, entityType];
      const statuses = c.req.query("statuses");
      if (statuses) {
        const list = statuses.split(",").map((s) => s.trim()).filter(Boolean);
        if (list.length > 0) {
          sql += ` AND status IN (${list.map(() => "?").join(",")})`;
          params.push(...list);
        }
      }
      const sourceId = c.req.query("source_id");
      if (sourceId) {
        sql += " AND source_id = ?";
        params.push(sourceId);
      }
      const order = (c.req.query("order") ?? "updated_at desc").toLowerCase();
      if (!ENTITY_READ_ORDER.has(order)) return c.json({ error: "order not allowed" }, 400);
      sql += ` ORDER BY ${order} LIMIT ?`;
      params.push(limit);
      const res = await db.prepare(sql).bind(...params).all();
      return c.json({ rows: res.results ?? [] });
    }

    if (op === "detail") {
      const entityId = c.req.query("entity_id");
      if (!entityId) return c.json({ error: "entity_id required" }, 400);
      const entity = await db.prepare(
        "SELECT * FROM spine_entities WHERE tenant_id = ? AND id = ?"
      ).bind(tenantId, entityId).first();
      const [linksOut, linksIn, rels] = await Promise.all([
        db.prepare("SELECT * FROM spine_entity_links WHERE tenant_id = ? AND from_entity_id = ?").bind(tenantId, entityId).all().catch(() => ({ results: [] })),
        db.prepare("SELECT * FROM spine_entity_links WHERE tenant_id = ? AND to_entity_id = ?").bind(tenantId, entityId).all().catch(() => ({ results: [] })),
        db.prepare("SELECT * FROM entity_relationships WHERE tenant_id = ? AND (from_entity_id = ? OR to_entity_id = ?)").bind(tenantId, entityId, entityId).all().catch(() => ({ results: [] })),
      ]);
      return c.json({ entity: entity ?? null, links_out: linksOut.results ?? [], links_in: linksIn.results ?? [], relationships: rels.results ?? [] });
    }

    if (op === "impact") {
      const entityId = c.req.query("entity_id");
      if (!entityId) return c.json({ error: "entity_id required" }, 400);
      const subject = await db.prepare(
        "SELECT id, entity_type, name, status, data, updated_at FROM spine_entities WHERE tenant_id = ? AND id = ?"
      ).bind(tenantId, entityId).first();
      const affected = await db.prepare(
        `SELECT DISTINCT e.id, e.entity_type, e.name, e.status, l.relationship_type
           FROM spine_entity_links l JOIN spine_entities e
             ON e.id = (CASE WHEN l.from_entity_id = ? THEN l.to_entity_id ELSE l.from_entity_id END)
           WHERE l.tenant_id = ? AND (l.from_entity_id = ? OR l.to_entity_id = ?)`
      ).bind(entityId, tenantId, entityId, entityId).all().catch(() => ({ results: [] }));
      const signalRows = await db.prepare(
        "SELECT id, signal_type, payload, created_at FROM signals WHERE tenant_id = ? AND source_entity_id = ? ORDER BY created_at DESC LIMIT 20"
      ).bind(tenantId, entityId).all().catch(() => ({ results: [] }));
      return c.json({ subject: subject ?? null, affected: affected.results ?? [], signal_rows: signalRows.results ?? [] });
    }

    if (op === "recency") {
      const authority = resolveMemoryReadAuthority(c.get("actor"), {
        userId: c.req.query("user_id"), scopes: "personal",
      });
      if (!authority.ok) return c.json({ error: authority.error }, authority.status);
      const userId = authority.userId;
      const since = c.req.query("since") ?? "";
      const [currentCtx, checkpoint, changesRes, mattersRes] = await Promise.all([
        userId
          ? db.prepare("SELECT * FROM active_work_context WHERE tenant_id = ? AND user_id = ?").bind(tenantId, userId).first().catch(() => null)
          : Promise.resolve(null),
        userId
          ? db.prepare("SELECT * FROM continuity_checkpoints WHERE tenant_id = ? AND user_id = ? ORDER BY checkpoint_at DESC LIMIT 1").bind(tenantId, userId).first().catch(() => null)
          : Promise.resolve(null),
        db.prepare("SELECT id, entity_type, name, status, updated_at, created_at, data FROM spine_entities WHERE tenant_id = ? AND updated_at > ? ORDER BY updated_at DESC LIMIT ?").bind(tenantId, since, limit).all().catch(() => ({ results: [] })),
        db.prepare(`SELECT id, entity_type, name, status, updated_at, data FROM spine_entities
             WHERE tenant_id = ? AND (entity_type = 'signal' OR entity_type = 'goal' OR entity_type = 'kpi'
               OR (entity_type = 'work' AND status IN ('blocked','attention_required')))
             ORDER BY updated_at DESC LIMIT ?`).bind(tenantId, limit).all().catch(() => ({ results: [] })),
      ]);
      return c.json({
        current_context: currentCtx ?? null,
        checkpoint: checkpoint ?? null,
        changes: changesRes.results ?? [],
        matters: mattersRes.results ?? [],
      });
    }

    if (op === "window") {
      const since = c.req.query("since") ?? "";
      const [signalsRes, changesRes] = await Promise.all([
        db.prepare("SELECT id, signal_type, source_entity_id, payload, created_at FROM signals WHERE tenant_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT ?").bind(tenantId, since, limit).all().catch(() => ({ results: [] })),
        db.prepare(`SELECT id, entity_type, name, status, updated_at FROM spine_entities
             WHERE tenant_id = ? AND updated_at > ? AND entity_type IN ('kpi','goal','work','signal')
             ORDER BY updated_at DESC LIMIT ?`).bind(tenantId, since, limit).all().catch(() => ({ results: [] })),
      ]);
      return c.json({ signal_rows: signalsRes.results ?? [], changes: changesRes.results ?? [] });
    }

    return c.json({ error: "unknown op" }, 400);
  } catch (err) {
    return c.json({ error: "entity-read failed", detail: String(err) }, 500);
  }
});

app.post("/v1/continuity/search", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const body = await c.req.json().catch(() => ({}));
  const {
    q,
    type,
    user_id,
    limit = 20,
  } = body as {
    q?: string;
    type?: string;
    user_id?: string;
    limit?: number;
  };

  if (typeof q !== "string" || !q.trim()) return c.json({ error: "Query 'q' required" }, 400);
  const actor = c.get("actor")!;
  if (user_id !== undefined && user_id !== actor.userId) {
    return c.json({ error: "MEMORY_PRINCIPAL_MISMATCH" }, 403);
  }
  const boundedLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
  try {
    // instr treats %, _ and SQL punctuation as literal text. The join also
    // excludes legacy events incorrectly attributed to another owner's session.
    const result = await c.env.DB.prepare(`
      SELECT e.id, e.event_type, e.session_id, e.created_at, e.source, e.user_id, e.content
      FROM session_events e JOIN session_containers s
        ON s.id = e.session_id AND s.tenant_id = e.tenant_id AND s.user_id = e.user_id
      WHERE e.tenant_id = ? AND e.user_id = ? AND instr(lower(e.content), lower(?)) > 0
        AND (? IS NULL OR e.event_type = ?)
      ORDER BY e.created_at DESC LIMIT ?
    `).bind(tenantId, actor.userId, q, type ?? null, type ?? null, boundedLimit).all<SessionEvent>();
    const results = (result.results ?? []).map((row) => ({
      ...row, content: typeof row.content === "string" ? JSON.parse(row.content) : row.content,
    }));
    return c.json({ success: true, data: { query: q, results, count: results.length } });
  } catch {
    return c.json({ error: "Session search unavailable" }, 503);
  }
});

// ============================================================================
// DELETE /v1/continuity/sessions/:id — Purge Session (GDPR)
// ============================================================================

app.delete("/v1/continuity/sessions/:id", async (c) => {
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);

  const sessionId = c.req.param("id");
  const db = sb(c.env);

  const userId = c.get("actor")!.userId!;
  const { data: session, error } = await selectOne<SessionContainer>(db, "memory.session_containers", {
    id: sessionId, tenant_id: tenantId, user_id: userId,
  });
  if (error) return c.json({ error: "Session lookup failed" }, 503);
  if (!session) return c.json({ error: "Session not found" }, 404);

  try {
    // D1 batch is transactional. Keep the owned container until dependents
    // are deleted; failures must not leave a partial purge reported as success.
    await c.env.DB.batch([
      ...["session_events", "continuity_checkpoints"].map((table) =>
        c.env.DB.prepare(`DELETE FROM ${table} WHERE tenant_id = ? AND session_id = ?
          AND EXISTS (SELECT 1 FROM session_containers WHERE id = ? AND tenant_id = ? AND user_id = ?)`)
          .bind(tenantId, sessionId, sessionId, tenantId, userId)),
      c.env.DB.prepare("DELETE FROM session_containers WHERE id = ? AND tenant_id = ? AND user_id = ?")
        .bind(sessionId, tenantId, userId),
    ]);
  } catch {
    return c.json({ error: "Session purge failed" }, 503);
  }
  return c.json({ success: true, data: { session_id: sessionId, deleted_scope: "local_session" } });
});

// ============================================================================
// Scheduled: L0.5 Operating Layer Cron Triggers
// ============================================================================

export async function handleScheduled(event: ScheduledEvent, env: Env): Promise<void> {
  const cron = event.cron;
  console.log(`[Continuity Scheduled] Triggered: ${cron}`);

  // 7am Morning Brief
  if (cron === "0 7 * * *") {
    await handleMorningBrief(env);
    return;
  }

  // Midnight Reindex + Backup
  if (cron === "0 0 * * *") {
    await handleDailyBackup(env);
    return;
  }

  // 6-hour TTL Cleanup
  if (cron === "0 */6 * * *") {
    await handleTTLCleanup(env);
    return;
  }

  console.warn(`[Continuity Scheduled] Unknown cron pattern: ${cron}`);
}

async function handleMorningBrief(env: Env): Promise<void> {
  console.log("[Continuity MorningBrief] Starting 7am brief generation");

  try {
    // TODO: Wire to MorningBriefWorkflow when ready
    // For now: trigger brief generation via Knowledge service
    if (env.KNOWLEDGE) {
      await env.KNOWLEDGE.fetch(
        new Request("http://knowledge/v1/brief/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "morning",
            timestamp: new Date().toISOString(),
          }),
        })
      );
      console.log("[Continuity MorningBrief] Triggered brief generation");
    }
  } catch (err: any) {
    console.error("[Continuity MorningBrief] Failed:", err.message);
  }
}

async function handleDailyBackup(env: Env): Promise<void> {
  console.log("[Continuity Backup] Starting daily reindex + backup");

  try {
    const db = sb(env);

    // 1. Count sessions for stats
    const { data: stats } = await select<{ count: number }>(db, "memory.session_containers", {
      select: "count(*)",
    });

    console.log(`[Continuity Backup] Total sessions: ${stats?.[0]?.count || 0}`);

    // TODO: Replace with AI Search when available (PRIORITY 4)
    // For now: basic backup complete message
    console.log("[Continuity Backup] D1 → R2 export pending AI Search migration");
  } catch (err: any) {
    console.error("[Continuity Backup] Failed:", err.message);
  }
}

async function handleTTLCleanup(env: Env): Promise<void> {
  const config = getConfig(env);
  const db = sb(env);
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - config.defaultTtlDays);
  const cutoffIso = cutoffDate.toISOString();

  console.log(`[Continuity Cleanup] Starting. Cutoff: ${cutoffIso}`);

  // Find expired sessions
  const { data: expiredSessions } = await select<SessionContainer>(
    db,
    "memory.session_containers",
    {
      last_event_at: `lt.${cutoffIso}`,
      status: "eq.closed",
      limit: "100",
    }
  );

  if (!expiredSessions || expiredSessions.length === 0) {
    console.log("[Continuity Cleanup] No expired sessions found.");
    return;
  }

  let totalDeleted = 0;

  for (const session of expiredSessions) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM session_events WHERE session_id = ? AND tenant_id = ? AND EXISTS (SELECT 1 FROM session_containers WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'closed' AND last_event_at < ?)")
        .bind(session.id, session.tenant_id, session.id, session.tenant_id, session.user_id, cutoffIso),
      env.DB.prepare("DELETE FROM continuity_checkpoints WHERE session_id = ? AND tenant_id = ? AND EXISTS (SELECT 1 FROM session_containers WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'closed' AND last_event_at < ?)")
        .bind(session.id, session.tenant_id, session.id, session.tenant_id, session.user_id, cutoffIso),
      env.DB.prepare("DELETE FROM session_containers WHERE id = ? AND tenant_id = ? AND user_id = ? AND status = 'closed' AND last_event_at < ?")
        .bind(session.id, session.tenant_id, session.user_id, cutoffIso),
    ]);
    totalDeleted++;
    console.log(`[Continuity Cleanup] Purged session ${session.id}`);
  }

  console.log(`[Continuity Cleanup] Done. Purged ${totalDeleted} sessions.`);
}

// ============================================================================
// Internal Helpers
// ============================================================================

async function createCheckpoint(
  db: DbConfig,
  env: Env,
  session: SessionContainer
): Promise<string> {
  const checkpointId = `checkpoint:${session.id}:${Date.now()}`;
  const timestamp = nowIso();

  // Get first and last events for range
  const { data: firstEvents } = await select<SessionEvent>(db, "memory.session_events", {
    session_id: `eq.${session.id}`,
    tenant_id: `eq.${session.tenant_id}`,
    order: "created_at.asc",
    limit: "1",
    select: "id",
  });

  const { data: lastEvents } = await select<SessionEvent>(db, "memory.session_events", {
    session_id: `eq.${session.id}`,
    tenant_id: `eq.${session.tenant_id}`,
    order: "created_at.desc",
    limit: "1",
    select: "id",
  });

  const checkpoint = {
    id: checkpointId,
    tenant_id: session.tenant_id,
    session_id: session.id,
    user_id: session.user_id,
    checkpoint_at: timestamp,
    event_range: {
      from: firstEvents?.[0]?.id || session.id,
      to: lastEvents?.[0]?.id || session.id,
    },
    compressed_state: JSON.stringify({
      event_count: session.event_count,
      summary: session.summary,
      tags: session.tags,
      last_event_at: session.last_event_at,
    }),
  };

  await insert(db, "memory.continuity_checkpoints", checkpoint);
  return checkpointId;
}

// ============================================================================
// Queue Handler: continuity-triage
// ============================================================================

export async function queue(
  batch: MessageBatch<{
    type: string;
    tenant_id: string;
    session_id: string;
    event_count?: number;
  }>,
  env: Env
): Promise<void> {
  console.log(`[Continuity Queue] Processing ${batch.messages.length} messages`);

  for (const message of batch.messages) {
    try {
      const { type, tenant_id, session_id, event_count } = message.body;

      if (type === "session_ready_for_triage") {
        await handleTriageRequest(env, tenant_id, session_id, event_count);
        message.ack();
      } else {
        console.warn(`[Continuity Queue] Unknown message type: ${type}`);
        message.ack(); // Ack unknown types to prevent retry
      }
    } catch (err: any) {
      console.error(`[Continuity Queue] Message processing failed:`, err.message);
      message.retry();
    }
  }
}

async function handleTriageRequest(
  env: Env,
  tenantId: string,
  sessionId: string,
  eventCount?: number
): Promise<void> {
  console.log(`[Continuity Triage] Processing session ${sessionId} (${eventCount} events)`);

  try {
    const db = sb(env);

    // Fetch session
    const { data: session } = await selectOne<SessionContainer>(db, "memory.session_containers", {
      id: sessionId,
      tenant_id: tenantId,
    });

    if (!session) {
      console.error(`[Continuity Triage] Session ${sessionId} not found`);
      return;
    }

    // Fetch events
    const { data: events } = await select<SessionEvent>(db, "memory.session_events", {
      session_id: `eq.${sessionId}`,
      tenant_id: `eq.${tenantId}`,
      order: "created_at.asc",
      limit: "1000",
    });

    if (!events || events.length === 0) {
      console.warn(`[Continuity Triage] No events found for session ${sessionId}`);
      return;
    }

    // Event volume is not governance approval. Triage may request review,
    // but private session content must not become shared Knowledge here.
    const { error } = await update(db, "memory.session_containers", {
      id: sessionId, tenant_id: tenantId,
    }, { triage_status: "in_review", updated_at: nowIso() });
    if (error) throw new Error("Session triage update failed");
  } catch (err: any) {
    console.error(`[Continuity Triage] Failed for session ${sessionId}:`, err.message);
    throw err; // Retry on failure
  }
}

// Wire both the HTTP app and the continuity-triage queue consumer into the worker.
// (Previously only `app` was exported, so the queue() handler below was never invoked —
// the continuity-triage queue had 0 consumers and messages dangled.)
export default { fetch: app.fetch, queue };

// Export scheduled handler for Cloudflare Workers cron triggers
export { handleScheduled as scheduled };
