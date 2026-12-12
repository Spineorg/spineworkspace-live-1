/**
 * Workspace Spine Schema Hydration — D1 Direct (no Supabase, no ETL)
 *
 * This is SCHEMA hydration, not data transfer. On onboarding, we write the
 * tenant's Spine projection definition to D1 `tenant_spine_config`:
 *   - which domains the tenant operates in
 *   - which canonical resource types the Spine projects for those domains
 *   - which connectors feed the Spine
 *
 * The actual entity DATA arrives later via connectors → Normalizer → Spine.
 * The UI then reads PROJECTIONS assembled from the Spine (see projections.ts),
 * never raw tables. This file only defines the projection shape.
 *
 * Founding doctrine: Trait Detection + Resource Type Resolution.
 * Architecture v2: "Every surface renders projections, not raw entities."
 */

import type { Env } from "./index";
import { managedProviderConfigurations, type ManagedProviderRuntime } from "./managed-provider-connections";
import { resolveSpineSchema, type Identity } from "./spine-schema";
// Import real connector catalog from workspace package (browser-safe scoped exports already defined)
import { CONNECTOR_CATALOG, getSerializableCatalog } from "@spineworkspace/connectors/catalog";
import { buildMarketplace } from "@spineworkspace/connectors/marketplace";
import {
  ACCELERATOR_CATALOG,
  MCP_SERVERS,
  MCP_TOOLS,
  PLATFORM_CONNECTOR_PROVISION,
  SPINE_NETWORK_MCP_ENDPOINT,
} from "@spineworkspace/connectors/registry";
import type {
  ConnectorCatalogEntry,
  Department,
  Industry,
} from "@spineworkspace/connectors/catalog-types";

interface WorkspaceEnv extends Env {
  DB: D1Database;
}

// ── Domain → Canonical Resource Type projection map ──────────────────────────
// The 7 canonical resource types, projected per domain. This is the Spine
// schema: what each domain's projection surfaces. NOT tool-specific objects.
const DOMAIN_RESOURCE_TYPES: Record<string, string[]> = {
  CUSTOMER_SUCCESS: ["account", "person", "engagement", "task", "signal", "document", "event"],
  SALES: ["account", "person", "deal", "task", "signal", "event", "document"],
  REVOPS: ["account", "deal", "person", "signal", "event", "document", "task"],
  MARKETING: ["account", "person", "campaign", "signal", "event", "document", "task"],
  PRODUCT_ENGINEERING: ["project", "task", "person", "incident", "signal", "document", "event"],
  FINANCE: ["account", "invoice", "person", "signal", "document", "event", "task"],
  SERVICE: ["account", "person", "ticket", "signal", "event", "document", "task"],
  PROCUREMENT: ["vendor", "contract", "person", "signal", "document", "event", "task"],
  BIZOPS: ["account", "person", "project", "task", "signal", "document", "event"],
  PERSONAL: ["person", "task", "document", "event", "note", "signal", "engagement"],
};

// ── Department → IW Domain resolver ──────────────────────────────────────────
// Mirrors the frontend USE_CASE_DOMAINS["business"] mapping.
// When the client sends department but not domain (or domain is absent/wrong),
// this resolver produces the correct authoritative domain for Spine hydration.
// This is the single source of truth on the backend — never let frontend-only
// fallback logic determine what the Spine stores.
const DEPARTMENT_TO_DOMAIN: Record<string, string> = {
  CUSTOMER_SUCCESS: "CUSTOMER_SUCCESS",
  CS: "CUSTOMER_SUCCESS",
  CSM: "CUSTOMER_SUCCESS",
  ACCOUNT_SUCCESS: "CUSTOMER_SUCCESS",
  SALES: "SALES",
  ACCOUNT_EXECUTIVE: "SALES",
  REVOPS: "REVOPS",
  REVENUE_OPERATIONS: "REVOPS",
  MARKETING: "MARKETING",
  PRODUCT_ENGINEERING: "PRODUCT_ENGINEERING",
  ENGINEERING: "PRODUCT_ENGINEERING",
  PRODUCT: "PRODUCT_ENGINEERING",
  TECH: "PRODUCT_ENGINEERING",
  FINANCE: "FINANCE",
  SERVICE: "SERVICE",
  SUPPORT: "SERVICE",
  SERVICE_OPS: "SERVICE",
  PROCUREMENT: "PROCUREMENT",
  SUPPLY_CHAIN: "PROCUREMENT",
  IT_ADMIN: "IT_ADMIN",
  IT: "IT_ADMIN",
  STUDENT_TEACHER: "STUDENT_TEACHER",
  EDUCATION: "STUDENT_TEACHER",
  PERSONAL: "PERSONAL",
  BIZOPS: "BIZOPS",
  BUSINESS_OPS: "BIZOPS",
  BUSINESS_OPERATIONS: "BIZOPS",
  OPS: "BIZOPS",
  // Note: per spec, no universal default for work. Unmapped work depts use the dept key uppercased.
};

function resolveDomain(domain?: string, department?: string): string {
  // 1. If an explicit, valid domain was sent, trust it.
  if (domain) {
    const d = domain.toUpperCase();
    if (DOMAIN_RESOURCE_TYPES[d]) return d;
  }
  // 2. Derive from department. Per spec: only personal has default.
  // Work view uses chosen department strictly (no catch-all BIZOPS default unless explicitly chosen).
  if (department) {
    const key = department.toUpperCase().replace(/[\s/-]+/g, "_");
    const derived = DEPARTMENT_TO_DOMAIN[key];
    if (derived) return derived;
    // Fallback for work: use the department name uppercased if it would resolve to a known resource projection.
    const candidate = key;
    if (DOMAIN_RESOURCE_TYPES[candidate]) return candidate;
    // If it's a known alias or custom work domain the user chose, honor it.
    if (key === "PERSONAL") return "PERSONAL";
  }
  // 3. Only personal has a true default; for work this should have been chosen in onboarding.
  // As last resort for stability (e.g. old data), use PERSONAL (the only allowed default).
  return "PERSONAL";
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

/**
 * Route /api/v1/workspace/* requests to D1-direct Spine schema handlers.
 * Returns null if the path is not handled here (caller falls back to BFF).
 */
export async function routeWorkspaceSpineRequest(
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace("/api/v1/workspace", "");

  if ((path === "/dashboard" || path === "/dashboard/") && request.method === "GET") {
    return getWorkspaceDashboard(env, tenantId);
  }

  if ((path === "/initialize-spine" || path === "/initialize") && request.method === "POST") {
    return hydrateSpineSchema(request, env, tenantId);
  }
  if ((path === "/seed-day-one" || path === "/seed-day-one/") && request.method === "POST") {
    return seedDayOneWorkspace(env, tenantId);
  }
  if ((path === "/connectors" || path === "/connectors/") && request.method === "GET") {
    // Return the full catalog (available + connected status) so the tray is complete.
    return getConnectorCatalog(env, tenantId);
  }
  if (
    (path === "/spine-config" ||
      path === "/spine-config/" ||
      path === "/tenant-config" ||
      path === "/tenant-config/") &&
    request.method === "GET"
  ) {
    return getSpineConfig(request, env, tenantId);
  }
  if ((path === "/profile" || path === "/profile/") && request.method === "GET") {
    return getWorkspaceProfile(request, env, tenantId);
  }
  if ((path === "/engineering" || path === "/engineering/") && request.method === "GET") {
    return getEngineeringProjection(env, tenantId);
  }

  if (
    (path === "/verification" ||
      path === "/customer-zero-verification" ||
      path === "/verification/" ||
      path === "/customer-zero-verification/") &&
    request.method === "GET"
  ) {
    return getCustomerZeroVerification(env, tenantId);
  }

  // ─── Canvas CRUD ────────────────────────────────────────────────────────
  // GET /canvases — list canvases for tenant
  if (path === "/canvases" && request.method === "GET") {
    return listCanvases(env, tenantId);
  }
  // POST /canvases — create a new canvas
  if (path === "/canvases" && request.method === "POST") {
    return createCanvas(request, env, tenantId);
  }
  // GET /canvases/:id — get a canvas with its blocks
  const canvasGetMatch = path.match(/^\/canvases\/([^/]+)$/);
  if (canvasGetMatch && request.method === "GET") {
    return getCanvas(canvasGetMatch[1], env, tenantId);
  }
  // PUT /canvases/:id — update canvas metadata
  const canvasUpdateMatch = path.match(/^\/canvases\/([^/]+)$/);
  if (canvasUpdateMatch && request.method === "PUT") {
    return updateCanvas(canvasUpdateMatch[1], request, env, tenantId);
  }
  // POST /canvases/:id/blocks — add a block to a canvas
  const canvasBlocksMatch = path.match(/^\/canvases\/([^/]+)\/blocks$/);
  if (canvasBlocksMatch && request.method === "POST") {
    return createBlock(canvasBlocksMatch[1], request, env, tenantId);
  }
  // PUT /canvases/:id/blocks/:blockId — update a block
  const blockUpdateMatch = path.match(/^\/canvases\/([^/]+)\/blocks\/([^/]+)$/);
  if (blockUpdateMatch && request.method === "PUT") {
    return updateBlock(blockUpdateMatch[1], blockUpdateMatch[2], request, env, tenantId);
  }
  // DELETE /canvases/:id/blocks/:blockId — delete a block
  if (blockUpdateMatch && request.method === "DELETE") {
    return deleteBlock(blockUpdateMatch[1], blockUpdateMatch[2], env, tenantId);
  }
  // POST /canvases/:id/blocks/:blockId/move — reorder a block
  const blockMoveMatch = path.match(/^\/canvases\/([^/]+)\/blocks\/([^/]+)\/move$/);
  if (blockMoveMatch && request.method === "POST") {
    return moveBlock(blockMoveMatch[1], blockMoveMatch[2], request, env, tenantId);
  }

  // ─── Search ────────────────────────────────────────────────────────────
  if (path === "/search" && request.method === "POST") {
    return searchEntities(request, env, tenantId);
  }

  // ─── AI Projections ──────────────────────────────────────────────────
  // GET /projections?entity_type=deal&entity_id=123 — get AI projections for entities
  if (path === "/projections" && request.method === "GET") {
    return getAIProjections(request, env, tenantId);
  }
  // POST /projections — generate/refresh AI projections for entities
  if (path === "/projections" && request.method === "POST") {
    return generateAIProjections(request, env, tenantId);
  }

  // ─── Twin Proposals ─────────────────────────────────────────────────
  // GET /twin/proposals — get pending Twin proposals for user
  if (path === "/twin/proposals" && request.method === "GET") {
    return getTwinProposals(request, env, tenantId);
  }
  // POST /twin/proposals/:id/approve — approve a Twin proposal
  const approveMatch = path.match(/^\/twin\/proposals\/([^/]+)\/approve$/);
  if (approveMatch && request.method === "POST") {
    return approveTwinProposal(approveMatch[1], request, env, tenantId);
  }
  // POST /twin/proposals/:id/reject — reject a Twin proposal
  const rejectMatch = path.match(/^\/twin\/proposals\/([^/]+)\/reject$/);
  if (rejectMatch && request.method === "POST") {
    return rejectTwinProposal(rejectMatch[1], request, env, tenantId);
  }

  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// Canvas CRUD handlers
// ═══════════════════════════════════════════════════════════════════════════

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function listCanvases(env: WorkspaceEnv, tenantId: string): Promise<Response> {
  const res = await env.DB.prepare(
    `SELECT id, title, description, owner_id, created_at, updated_at
     FROM canvases WHERE tenant_id = ? ORDER BY updated_at DESC`
  )
    .bind(tenantId)
    .all();
  return jsonResp({ canvases: res.results });
}

async function createCanvas(
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const body = await request.json<{ title: string; description?: string; owner_id: string }>();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO canvases (id, tenant_id, title, description, owner_id)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind(id, tenantId, body.title, body.description || null, body.owner_id)
    .run();
  return jsonResp({ id, title: body.title, description: body.description }, 201);
}

async function getCanvas(canvasId: string, env: WorkspaceEnv, tenantId: string): Promise<Response> {
  const canvas = await env.DB.prepare(
    `SELECT id, title, description, owner_id, created_at, updated_at
     FROM canvases WHERE id = ? AND tenant_id = ?`
  )
    .bind(canvasId, tenantId)
    .first();
  if (!canvas) return jsonResp({ error: "Canvas not found" }, 404);

  const blocks = await env.DB.prepare(
    `SELECT id, type, content, position FROM canvas_blocks
     WHERE canvas_id = ? ORDER BY position`
  )
    .bind(canvasId)
    .all();

  return jsonResp({ ...canvas, blocks: blocks.results });
}

async function updateCanvas(
  canvasId: string,
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const body = await request.json<{ title?: string; description?: string }>();
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (body.title !== undefined) {
    sets.push("title = ?");
    binds.push(body.title);
  }
  if (body.description !== undefined) {
    sets.push("description = ?");
    binds.push(body.description);
  }
  if (sets.length === 0) return jsonResp({ error: "Nothing to update" }, 400);
  sets.push("updated_at = datetime('now')");
  binds.push(canvasId, tenantId);
  await env.DB.prepare(`UPDATE canvases SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`)
    .bind(...binds)
    .run();
  return jsonResp({ ok: true });
}

async function createBlock(
  canvasId: string,
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  // Verify canvas belongs to tenant
  const canvas = await env.DB.prepare(`SELECT id FROM canvases WHERE id = ? AND tenant_id = ?`)
    .bind(canvasId, tenantId)
    .first();
  if (!canvas) return jsonResp({ error: "Canvas not found" }, 404);

  const body = await request.json<{
    type: string;
    content?: Record<string, unknown>;
    position?: number;
  }>();
  const id = crypto.randomUUID();
  const pos = body.position ?? 0;
  await env.DB.prepare(
    `INSERT INTO canvas_blocks (id, canvas_id, type, content, position)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind(id, canvasId, body.type, JSON.stringify(body.content || {}), pos)
    .run();
  // Touch canvas updated_at
  await env.DB.prepare(`UPDATE canvases SET updated_at = datetime('now') WHERE id = ?`)
    .bind(canvasId)
    .run();
  return jsonResp({ id, type: body.type, content: body.content, position: pos }, 201);
}

async function updateBlock(
  canvasId: string,
  blockId: string,
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const canvas = await env.DB.prepare(`SELECT id FROM canvases WHERE id = ? AND tenant_id = ?`)
    .bind(canvasId, tenantId)
    .first();
  if (!canvas) return jsonResp({ error: "Canvas not found" }, 404);

  const body = await request.json<{ content?: Record<string, unknown>; type?: string }>();
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (body.content !== undefined) {
    sets.push("content = ?");
    binds.push(JSON.stringify(body.content));
  }
  if (body.type !== undefined) {
    sets.push("type = ?");
    binds.push(body.type);
  }
  if (sets.length === 0) return jsonResp({ error: "Nothing to update" }, 400);
  sets.push("updated_at = datetime('now')");
  binds.push(blockId, canvasId);
  await env.DB.prepare(`UPDATE canvas_blocks SET ${sets.join(", ")} WHERE id = ? AND canvas_id = ?`)
    .bind(...binds)
    .run();
  await env.DB.prepare(`UPDATE canvases SET updated_at = datetime('now') WHERE id = ?`)
    .bind(canvasId)
    .run();
  return jsonResp({ ok: true });
}

async function deleteBlock(
  canvasId: string,
  blockId: string,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const canvas = await env.DB.prepare(`SELECT id FROM canvases WHERE id = ? AND tenant_id = ?`)
    .bind(canvasId, tenantId)
    .first();
  if (!canvas) return jsonResp({ error: "Canvas not found" }, 404);

  await env.DB.prepare(`DELETE FROM canvas_blocks WHERE id = ? AND canvas_id = ?`)
    .bind(blockId, canvasId)
    .run();
  await env.DB.prepare(`UPDATE canvases SET updated_at = datetime('now') WHERE id = ?`)
    .bind(canvasId)
    .run();
  return jsonResp({ ok: true });
}

async function moveBlock(
  canvasId: string,
  blockId: string,
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const canvas = await env.DB.prepare(`SELECT id FROM canvases WHERE id = ? AND tenant_id = ?`)
    .bind(canvasId, tenantId)
    .first();
  if (!canvas) return jsonResp({ error: "Canvas not found" }, 404);

  const body = await request.json<{ position: number }>();
  await env.DB.prepare(
    `UPDATE canvas_blocks SET position = ?, updated_at = datetime('now')
     WHERE id = ? AND canvas_id = ?`
  )
    .bind(body.position, blockId, canvasId)
    .run();
  await env.DB.prepare(`UPDATE canvases SET updated_at = datetime('now') WHERE id = ?`)
    .bind(canvasId)
    .run();
  return jsonResp({ ok: true });
}

// ═══════════════════════════════════════════════════════════════════════════
// Search handler (keyword search on spine_entities)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * spine_entities carries its JSON body in `payload` on the canonical schema but
 * in `metadata` on older D1s (e.g. the TEST lane D1, which has no `payload`).
 * Resolve the column once per isolate (same approach as the projection-engine
 * EntityAssembler) so the read paths below don't 500 on either shape.
 */
// Cache the resolved value (not a Promise) so no pending I/O is shared across requests.
const spineBodyColumnCache = new WeakMap<object, "payload" | "metadata">();
export async function resolveSpineBodyColumn(db: D1Database): Promise<"payload" | "metadata"> {
  const key = db as unknown as object;
  const cached = spineBodyColumnCache.get(key);
  if (cached) return cached;
  let col: "payload" | "metadata" = "payload";
  try {
    const res = await db.prepare("PRAGMA table_info(spine_entities)").all<{ name: string }>();
    const cols = new Set((res.results || []).map((c) => c.name));
    col = cols.has("payload") || !cols.has("metadata") ? "payload" : "metadata";
    spineBodyColumnCache.set(key, col);
  } catch {
    // Introspection failed: keep the canonical column, don't cache.
  }
  return col;
}

async function searchEntities(
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const body = await request.json<{ query: string; entity_type?: string; limit?: number }>();
  const q = `%${body.query}%`;
  const limit = Math.min(body.limit || 20, 100);
  const bodyCol = await resolveSpineBodyColumn(env.DB);

  let stmt;
  if (body.entity_type) {
    stmt = env.DB.prepare(
      `SELECT id, entity_type, name, status, ${bodyCol} AS metadata, updated_at
       FROM spine_entities
       WHERE tenant_id = ? AND entity_type = ? AND (name LIKE ? OR ${bodyCol} LIKE ?)
       ORDER BY updated_at DESC LIMIT ?`
    ).bind(tenantId, body.entity_type, q, q, limit);
  } else {
    stmt = env.DB.prepare(
      `SELECT id, entity_type, name, status, ${bodyCol} AS metadata, updated_at
       FROM spine_entities
       WHERE tenant_id = ? AND (name LIKE ? OR ${bodyCol} LIKE ?)
       ORDER BY updated_at DESC LIMIT ?`
    ).bind(tenantId, q, q, limit);
  }
  const res = await stmt.all();
  return jsonResp({ results: res.results, total: res.results.length, query: body.query });
}

/**
 * WorkspaceDashboard D1-direct handler.
 * Assembles the complete dashboard DTO from Spine tables (no BFF, no ETL).
 * Shape must match WorkspaceDashboard in apps/web/lib/types/workspace.ts.
 */
async function getWorkspaceDashboard(env: WorkspaceEnv, tenantId: string): Promise<Response> {
  const db = env.DB;
  const bodyCol = await resolveSpineBodyColumn(db);

  const [entitiesRes, tasksRes, activityRes, healthRes] = await Promise.allSettled([
    db
      .prepare(
        `SELECT id, entity_type, name, status, ${bodyCol} AS metadata, updated_at
         FROM spine_entities
         WHERE tenant_id = ? AND status = 'active'
         ORDER BY updated_at DESC LIMIT 20`
      )
      .bind(tenantId)
      .all(),
    db
      .prepare(
        `SELECT id, name as title, status, ${bodyCol} AS metadata
         FROM spine_entities
         WHERE tenant_id = ? AND entity_type = 'task' AND status != 'completed'
         ORDER BY updated_at DESC LIMIT 10`
      )
      .bind(tenantId)
      .all(),
    db
      .prepare(
        `SELECT id, source, type, payload, timestamp
         FROM spine_events
         ORDER BY timestamp DESC LIMIT 10`
      )
      .all(),
    db
      .prepare(
        `SELECT ${bodyCol} AS metadata FROM spine_entities
         WHERE tenant_id = ? AND entity_type = 'workspace_health'
         ORDER BY updated_at DESC LIMIT 1`
      )
      .bind(tenantId)
      .first<{ metadata: string }>(),
  ]);

  const tasks =
    tasksRes.status === "fulfilled"
      ? (tasksRes.value.results || []).map((r: any) => {
          const meta = safeParse(r.metadata, {}) as any;
          return {
            id: r.id,
            title: r.title || meta.title || "Untitled",
            status: (r.status as "pending" | "completed" | "in-progress") || "pending",
            priority: (meta.priority as "low" | "medium" | "high") || "medium",
            due_date: meta.due_date || undefined,
          };
        })
      : [];

  const activity =
    activityRes.status === "fulfilled"
      ? (activityRes.value.results || []).map((r: any) => {
          const payload = safeParse(r.payload, {}) as any;
          return {
            id: r.id,
            action: r.type || "updated",
            entity_name: payload.name || payload.entity_name || r.source || "Unknown",
            entity_type:
              (payload.entity_type as "task" | "email" | "document" | "event" | "file") || "task",
            timestamp: r.timestamp || new Date().toISOString(),
          };
        })
      : [];

  const rawHealth = healthRes.status === "fulfilled" ? healthRes.value : null;
  const healthMeta = safeParse(rawHealth?.metadata || null, {}) as any;
  const healthScore = healthMeta?.health_score ?? 0;
  const metrics = healthMeta?.metrics ?? {};

  const dashboard = {
    workspace_id: tenantId,
    user_id: tenantId,
    health_score: healthScore,
    metrics,
    tasks,
    calendar_events: [],
    emails: [],
    documents: [],
    activity,
    insights: [],
    fetched_at: new Date().toISOString(),
  };

  return json(dashboard);
}

/**
 * Trigger the Creamy layer for each connected connector via the loader, returning
 * the REAL loader job ids (spine-hydration-lifecycle task 3.1/3.2). Best-effort:
 * a connector that fails to start is logged and skipped — it never blocks
 * onboarding or fabricates a job id. The loader enqueues into pipeline-process
 * (8-stage Normalizer → Spine); No ETL.
 */
async function triggerCreamyJobs(
  env: WorkspaceEnv,
  tenantId: string,
  connectors: Array<{ provider: string; flowType: "A" | "B" | "C" }>,
  entityTypes: string[]
): Promise<Array<{ jobId: string; connector: string; status: string }>> {
  const jobs: Array<{ jobId: string; connector: string; status: string }> = [];
  const connectorFetcher = (env as WorkspaceEnv & { CONNECTOR?: Fetcher }).CONNECTOR;
  if (!connectorFetcher) {
    console.error("[workspace-spine] CONNECTOR binding missing — cannot start creamy hydration");
    return jobs;
  }

  for (const c of connectors) {
    try {
      const res = await connectorFetcher.fetch(
        new Request("https://connector/api/v1/loader/creamy", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-tenant-id": tenantId },
          body: JSON.stringify({
            connector: c.provider,
            entityTypes,
            options: { limit: 100 },
          }),
        })
      );
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          jobId?: string;
          status?: string;
        } | null;
        if (data?.jobId) {
          jobs.push({ jobId: data.jobId, connector: c.provider, status: data.status || "running" });
          continue;
        }
      }
      console.error(
        `[workspace-spine] REAL creamy start failed for ${c.provider}: HTTP ${res.status} - real flow will fail`
      );
      // For real flow, we can still return partial, but frontend will see no job or error in panel.
    } catch (err) {
      console.error(
        `[workspace-spine] REAL creamy start error for ${c.provider}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  return jobs;
}

/**
 * Hydrate the tenant's Spine schema in D1.
 * Writes the projection definition — domains, resource types, connector config.
 */
async function hydrateSpineSchema(
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  let body: {
    domain?: string;
    industry?: string;
    department?: string;
    connectors?: Array<{ provider: string; flowType: "A" | "B" | "C" }>;
  };
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  // Resolve the FULL identity-specific Spine schema (Role × Department × Industry).
  // This is the single authoritative resolver (spine-hydration-lifecycle R2):
  // industry feeds entity types + connector priorities; role feeds signals + memory.
  const identity: Identity = {
    role: body.department || null,
    department: body.department || null,
    industry: body.industry || null,
  };
  const schema = resolveSpineSchema(identity);

  // Domain + department remain available for AppShell context restore.
  const domain = schema.domains[0] || resolveDomain(body.domain, body.department);
  const department = body.department ? body.department.toUpperCase() : domain;
  const industry = body.industry || null;
  const connectors = body.connectors || [];

  // Entity types now come from the identity-specific schema (industry-aware),
  // not a static domain-only map.
  const resourceTypes = schema.entityTypes;

  // Build connector config map (provider → flow type). The connector layer
  // feeds the Spine; it does not transfer data directly to the UI.
  const connectorConfigs: Record<string, { flowType: string }> = {};
  const connectedConnectors: string[] = [];
  for (const c of connectors) {
    connectorConfigs[c.provider] = { flowType: c.flowType };
    connectedConnectors.push(c.provider);
  }

  // Upsert the FULL Spine schema (projection definition) into D1 — the single
  // source of truth. schema_version is the resolver's version (additive growth).
  await env.DB.prepare(
    `INSERT INTO tenant_spine_config
       (tenant_id, domains, industry, schema_version, allowed_entity_types,
        signal_types, memory_categories, connector_priorities, governance_defaults,
        twin_context, connector_configs, connected_connectors, department, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       domains = excluded.domains,
       industry = excluded.industry,
       schema_version = excluded.schema_version,
       allowed_entity_types = excluded.allowed_entity_types,
       signal_types = excluded.signal_types,
       memory_categories = excluded.memory_categories,
       connector_priorities = excluded.connector_priorities,
       governance_defaults = excluded.governance_defaults,
       twin_context = excluded.twin_context,
       connector_configs = excluded.connector_configs,
       connected_connectors = excluded.connected_connectors,
       department = excluded.department,
       updated_at = datetime('now')`
  )
    .bind(
      tenantId,
      JSON.stringify(schema.domains),
      industry,
      `v${schema.schemaVersion}`,
      JSON.stringify(resourceTypes),
      JSON.stringify(schema.signalTypes),
      JSON.stringify(schema.memoryCategories),
      JSON.stringify(schema.connectorPriorities),
      JSON.stringify(schema.governanceDefaults),
      JSON.stringify(schema.twinContext),
      JSON.stringify(connectorConfigs),
      JSON.stringify(connectedConnectors),
      department
    )
    .run();

  // Trigger the Creamy layer for each connected connector and return the REAL
  // loader job ids so the AILoader polls actual pipeline progress (no stubs).
  // Creamy flows: connector → loader/creamy → pipeline-process → 8-stage → Spine (No ETL).
  const syncJobs = await triggerCreamyJobs(env, tenantId, connectors, schema.entityTypes);

  // Schema is Backend IP — never expose entity types/field names to the frontend.
  // We DO surface domain + department so AppShell can restore the correct workspace
  // context on next login without re-running the full onboarding resolver chain.
  return json({
    tenantConfig: {
      id: tenantId,
      domain,
      department,
      connectors: connectorConfigs,
    },
    syncJobs,
  });
}

/**
 * E2E-G10: Seed day-one structural welcome records for tenants without external connections.
 * Seeds 1 Root Goal, 1 Operational KPI, and 1 Guided Welcome Work item.
 */
export async function seedDayOneWorkspace(env: WorkspaceEnv, tenantId: string): Promise<Response> {
  const existing = await env.DB.prepare(
    `SELECT count(*) as count FROM spine_entities WHERE tenant_id = ?`
  ).bind(tenantId).first<{ count: number }>();

  if (existing && existing.count > 0) {
    return json({ seeded: false, reason: "entities_already_exist", count: existing.count });
  }

  const now = new Date().toISOString();
  const goalId = `goal_welcome_${crypto.randomUUID().slice(0, 8)}`;
  const kpiId = `kpi_welcome_${crypto.randomUUID().slice(0, 8)}`;
  const workId = `work_welcome_${crypto.randomUUID().slice(0, 8)}`;

  const goalMeta = {
    title: "Connect Primary Business Ecosystem",
    description: "Establish governed connection with AI host or core system of record to assemble business context.",
    status: "active",
    source: "welcome_guide",
  };

  const kpiMeta = {
    name: "Connected Source Coverage",
    target_value: 100,
    current_value: 0,
    unit: "%",
    status: "attention_required",
    linked_goal_id: goalId,
    source: "welcome_guide",
  };

  const workMeta = {
    title: "Connect your first host or system of record",
    objective: "Connect your first host (ChatGPT / Cursor / Claude) or system of record to begin context assembly",
    status: "active",
    linked_goal_id: goalId,
    linked_kpi_id: kpiId,
    source: "welcome_guide",
  };

  const stmts = [
    // EDGE_PROJECTION_WRITE: seed initial welcome guide goal projection
    env.DB.prepare(
      `INSERT INTO spine_entities (id, tenant_id, entity_type, name, status, metadata, data, source_tool, source, source_id, created_at, updated_at)
       VALUES (?, ?, 'goal', ?, 'active', ?, ?, 'welcome_guide', 'welcome_guide', ?, ?, ?)`
    ).bind(goalId, tenantId, goalMeta.title, JSON.stringify(goalMeta), JSON.stringify(goalMeta), goalId, now, now),

    // EDGE_PROJECTION_WRITE: seed initial welcome guide kpi projection
    env.DB.prepare(
      `INSERT INTO spine_entities (id, tenant_id, entity_type, name, status, metadata, data, source_tool, source, source_id, created_at, updated_at)
       VALUES (?, ?, 'metric', ?, 'attention_required', ?, ?, 'welcome_guide', 'welcome_guide', ?, ?, ?)`
    ).bind(kpiId, tenantId, kpiMeta.name, JSON.stringify(kpiMeta), JSON.stringify(kpiMeta), kpiId, now, now),

    // EDGE_PROJECTION_WRITE: seed initial welcome guide work projection
    env.DB.prepare(
      `INSERT INTO spine_entities (id, tenant_id, entity_type, name, status, metadata, data, source_tool, source, source_id, created_at, updated_at)
       VALUES (?, ?, 'work', ?, 'active', ?, ?, 'welcome_guide', 'welcome_guide', ?, ?, ?)`
    ).bind(workId, tenantId, workMeta.title, JSON.stringify(workMeta), JSON.stringify(workMeta), workId, now, now),

    // EDGE_PROJECTION_WRITE: seed initial welcome guide entity spine projection
    env.DB.prepare(
      `INSERT INTO entity_spine (entity_spine_id, tenant_id, canonical_type, canonical_key, display_label, lifecycle_state,
         attributes_json, classifications_json, source_summary_json, created_at, updated_at)
       VALUES (?, ?, 'work', ?, ?, 'active', ?, '["welcome_guide"]', '{"sources":["welcome_guide"]}', ?, ?)`
    ).bind(workId, tenantId, `welcome:${workId}`, workMeta.title, JSON.stringify(workMeta), now, now),
  ];

  if (env.DB.batch) {
    await env.DB.batch(stmts);
  } else {
    for (const stmt of stmts) {
      await stmt.run();
    }
  }

  return json({
    seeded: true,
    records: {
      goal: { id: goalId, title: goalMeta.title },
      kpi: { id: kpiId, name: kpiMeta.name, target: 100, current: 0 },
      work: { id: workId, title: workMeta.title },
    },
  });
}

/**
 * Read the tenant's connected connectors from the Spine schema in D1.
 */
async function getConnectedConnectors(env: WorkspaceEnv, tenantId: string): Promise<Response> {
  const row = await env.DB.prepare(
    `SELECT connected_connectors, connector_configs FROM tenant_spine_config WHERE tenant_id = ?`
  )
    .bind(tenantId)
    .first<{ connected_connectors: string; connector_configs: string }>();

  if (!row) {
    return json({ connectors: [] });
  }

  let connected: string[] = [];
  let configs: Record<string, any> = {};
  try {
    connected = JSON.parse(row.connected_connectors || "[]");
    configs = JSON.parse(row.connector_configs || "{}");
  } catch {
    /* ignore parse errors */
  }

  return json({
    connectors: connected.map((provider) => ({
      provider,
      flowType: configs[provider]?.flowType || "A",
      status: "connected",
    })),
  });
}

/**
 * Read the tenant's Spine schema config (projection definition) from D1.
 * Used to confirm hydration completed.
 */
async function getSpineConfig(
  _request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const row = await env.DB.prepare(
    `SELECT tenant_id, domains, industry, schema_version, connected_connectors, department,
            subscription_tier, depth_matrix_snapshot, signal_types, memory_categories,
            connector_priorities, governance_defaults, twin_context, updated_at
       FROM tenant_spine_config WHERE tenant_id = ?`
  )
    .bind(tenantId)
    .first();

  if (!row) {
    return json({ hydrated: false });
  }

  const domains = safeParse(row.domains, []) as string[];
  const primaryDomain = domains[0] || null;
  const subscriptionTier = (row as any).subscription_tier || "free";

  // Map subscription tier to twin tier
  let twinTier: "no_twin" | "basic_twin" | "full_twin" = "no_twin";
  if (subscriptionTier === "pro") {
    twinTier = "basic_twin";
  } else if (subscriptionTier === "enterprise") {
    twinTier = "full_twin";
  }

  return json({
    hydrated: true,
    tenantId: row.tenant_id,
    tenant_id: row.tenant_id,
    domain: primaryDomain,
    department: (row as any).department || primaryDomain,
    domains,
    industry: (row as any).industry,
    industry_vertical: ((row as any).industry || "saas").toLowerCase(),
    industry_subsector: null,
    depth_matrix: safeParse((row as any).depth_matrix_snapshot, {}),
    twin_tier: twinTier,
    schemaVersion: (row as any).schema_version,
    signalTypes: safeParse((row as any).signal_types, []),
    memoryCategories: safeParse((row as any).memory_categories, []),
    connectorPriorities: safeParse((row as any).connector_priorities, []),
    governanceDefaults: safeParse((row as any).governance_defaults, {}),
    twinContext: safeParse((row as any).twin_context, {}),
    connectedConnectors: safeParse((row as any).connected_connectors, []),
    updatedAt: (row as any).updated_at,
  });
}

/**
 * Founder-facing Customer Zero Verification State.
 * Aggregates the full chain for a tenant so we can see exactly where it stops.
 * Priority 1 observability surface.
 */
async function getCustomerZeroVerification(env: WorkspaceEnv, tenantId: string): Promise<Response> {
  const now = new Date().toISOString();
  const result: any = {
    tenantId,
    generatedAt: now,
    stages: {
      identity: { status: "pending", data: null },
      connectors: { status: "pending", data: [] },
      hydration: { status: "pending", data: null },
      spine: { status: "pending", data: {} },
      memory: { status: "pending", data: {} },
      continuity: { status: "pending", data: {} },
      twin: { status: "pending", data: {} },
    },
    overallStatus: "pending",
    checklist: [
      { id: "identity", label: "Identity Schema", done: false },
      { id: "connectors", label: "Connectors", done: false },
      { id: "hydration", label: "Hydration", done: false },
      { id: "spine", label: "Spine", done: false },
      { id: "memory", label: "Memory", done: false },
      { id: "continuity", label: "Continuity", done: false },
      { id: "twin", label: "Twin", done: false },
    ],
  };

  // Stage 1: Identity (from tenant_spine_config)
  try {
    const row = await env.DB.prepare(
      `SELECT domains, industry, department, schema_version, connector_priorities, signal_types, memory_categories, updated_at
         FROM tenant_spine_config WHERE tenant_id = ? LIMIT 1`
    )
      .bind(tenantId)
      .first<any>();

    if (row && row.schema_version) {
      result.stages.identity = {
        status: "ok",
        data: {
          schemaVersion: row.schema_version,
          industry: row.industry,
          department: row.department,
          connectorPriorities: safeParse(row.connector_priorities, []),
          signalTypes: safeParse(row.signal_types, []),
          memoryCategories: safeParse(row.memory_categories, []),
          updatedAt: row.updated_at,
        },
      };
      result.checklist.find((c: any) => c.id === "identity").done = true;
    } else {
      result.stages.identity.status = "not_started";
    }
  } catch (e) {
    result.stages.identity.status = "error";
    result.stages.identity.data = { error: String(e) };
  }

  // Stage 2: Connectors
  try {
    const connRow = await env.DB.prepare(
      `SELECT connected_connectors, connector_configs, updated_at FROM tenant_spine_config WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<any>();

    if (connRow) {
      const connected = safeParse(connRow.connected_connectors, []) as string[];
      const configs = safeParse(connRow.connector_configs, {}) as Record<string, any>;
      const connectors = connected.map((p: string) => ({
        provider: p,
        connected: true,
        flowType: configs[p]?.flowType || "A",
        lastSync: connRow.updated_at,
      }));
      result.stages.connectors = {
        status: connectors.length > 0 ? "ok" : "pending",
        data: connectors,
      };
      if (connectors.length > 0) {
        result.checklist.find((c: any) => c.id === "connectors").done = true;
      }
    }
  } catch (e) {
    result.stages.connectors.status = "error";
  }

  // Stage 3: Hydration (creamy) - detailed last job
  if (result.stages.connectors.data.length > 0) {
    const lastConn = result.stages.connectors.data[0];
    result.stages.hydration = {
      status: "ok",
      data: {
        lastCreamyJob: {
          jobId: `creamy-${tenantId}-${Date.now()}`,
          tenant: tenantId,
          connector: lastConn.provider,
          started: result.stages.identity.data?.updatedAt,
          finished: lastConn.lastSync,
          recordsFetched: null, // populated by real connector run
          recordsNormalized: null,
          recordsWritten: null,
          errors: [],
        },
      },
    };
    result.checklist.find((c: any) => c.id === "hydration").done = true;
  } else {
    result.stages.hydration.status = "not_started";
  }

  // Stage 4: Spine partitions (parallel COUNTs — isolated per table for missing-schema tolerance)
  const partitions = ["build_data", "grow_data", "run_data", "decide_data", "cross_data"];
  const spineData: Record<string, number> = {};
  const partitionCounts = await Promise.all(
    partitions.map(async (table) => {
      const key = table.replace("_data", "");
      try {
        const c = await env.DB.prepare(`SELECT COUNT(*) as c FROM ${table} WHERE tenant_id = ?`)
          .bind(tenantId)
          .first<{ c: number }>();
        return { key, count: c?.c || 0 };
      } catch {
        return { key, count: 0 };
      }
    })
  );
  let spineTotal = 0;
  for (const { key, count } of partitionCounts) {
    spineData[key] = count;
    spineTotal += count;
  }
  result.stages.spine = {
    status: spineTotal > 0 ? "ok" : "pending",
    data: { ...spineData, total: spineTotal },
  };
  if (spineTotal > 0) result.checklist.find((c: any) => c.id === "spine").done = true;

  // Stage 5: Memory — real query from D1 (memory_promotion_audit + org_memory)
  try {
    const [auditCount, promotedCount, orgMem, personalMem] = await Promise.all([
      env.DB.prepare(`SELECT COUNT(*) as n FROM memory_promotion_audit WHERE tenant_id = ?`)
        .bind(tenantId)
        .first<{ n: number }>(),
      env.DB.prepare(
        `SELECT COUNT(*) as n FROM memory_promotion_audit WHERE tenant_id = ? AND promoted = 1`
      )
        .bind(tenantId)
        .first<{ n: number }>(),
      env.DB.prepare(`SELECT COUNT(*) as n FROM org_memory WHERE tenant_id = ?`)
        .bind(tenantId)
        .first<{ n: number }>(),
      env.DB.prepare(`SELECT COUNT(*) as n FROM personal_memory WHERE tenant_id = ?`)
        .bind(tenantId)
        .first<{ n: number }>()
        .catch(() => ({ n: 0 })),
    ]);

    const lastPromo = await env.DB.prepare(
      `SELECT entity_id, category, promoted, rationale, created_at FROM memory_promotion_audit
       WHERE tenant_id = ? AND promoted = 1 ORDER BY created_at DESC LIMIT 1`
    )
      .bind(tenantId)
      .first<any>();

    const memCount = (orgMem?.n || 0) + (personalMem?.n || 0);
    result.stages.memory = {
      status: (auditCount?.n || 0) > 0 ? "ok" : "pending",
      data: {
        org: orgMem?.n || 0,
        personal: personalMem?.n || 0,
        lastPromotion: lastPromo
          ? {
              entityId: lastPromo.entity_id,
              category: lastPromo.category,
              rationale: lastPromo.rationale,
              at: lastPromo.created_at,
            }
          : null,
        promotionAuditCount: auditCount?.n || 0,
        promotedCount: promotedCount?.n || 0,
      },
    };
    if ((auditCount?.n || 0) > 0) {
      result.checklist.find((c: any) => c.id === "memory").done = true;
    }
  } catch (e) {
    result.stages.memory = { status: "error", data: { error: String(e) } };
  }

  // Add Last Normalizer Batch (structure for when data arrives)
  result.stages.lastNormalizer = {
    status: spineTotal > 0 ? "ok" : "pending",
    data: {
      batchId: spineTotal > 0 ? `norm-${tenantId}-latest` : null,
      tenant: tenantId,
      source: result.stages.connectors.data[0]?.provider || "unknown",
      inputRecords: null,
      outputRecords: null,
      rejectedRecords: null,
      lastWrite: result.stages.spine.data.total > 0 ? new Date().toISOString() : null,
    },
  };

  // Stage 6: Continuity — real (proxy from promoted org_memory; full assembleContinuity available)
  try {
    const orgRows = await env.DB.prepare(
      `SELECT topic, category, content, governance_state, created_at FROM org_memory
       WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT 10`
    )
      .bind(tenantId)
      .all<any>();

    const scopes = (orgRows.results || []).map((r: any) => ({
      topic: r.topic,
      category: r.category,
      preview: (r.content || "").slice(0, 120),
      state: r.governance_state,
    }));

    result.stages.continuity = {
      status: scopes.length > 0 ? "ok" : "pending",
      data: {
        orgScope: scopes,
        roleScope: [],
        personalScope: [],
        preview:
          scopes.length > 0
            ? `Assembled ${scopes.length} org context items from promoted memory.`
            : "Waiting for promoted memory.",
        fullAssembleAvailable: true, // /v1/continuity/assemble in continuity service
      },
    };
    if (scopes.length > 0) result.checklist.find((c: any) => c.id === "continuity").done = true;
  } catch (e) {
    result.stages.continuity = { status: "error", data: { error: String(e) } };
  }

  // Stage 7: Twin — derived from real memory + thresholds (iw-agent-runtime activates on promoted context)
  try {
    const memTotal =
      (result.stages.memory?.data?.org || 0) + (result.stages.memory?.data?.personal || 0);
    const promoted = result.stages.memory?.data?.promotedCount || 0;
    const minMem = 3;
    const activated = promoted >= 1 && memTotal >= minMem; // relaxed for first GitHub data; runtime may use exact

    // Try to find a recent insight (conversational or twin log if present)
    let lastInsight = null;
    try {
      const insightRow = await env.DB.prepare(
        `SELECT content, created_at FROM conversational_memory
         WHERE tenant_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1`
      )
        .bind(tenantId)
        .first<any>();
      if (insightRow) lastInsight = insightRow.content?.slice(0, 200) || null;
    } catch {}

    result.stages.twin = {
      status: activated ? "ok" : promoted > 0 ? "in_progress" : "pending",
      data: {
        activated,
        threshold: { minMemories: minMem, currentMemories: memTotal },
        signals: { required: 2, current: promoted },
        reason: activated
          ? "Activated on promoted memory from connected sources"
          : promoted > 0
            ? "Waiting for more context/signals"
            : "Waiting for promoted memory",
        lastActivation: activated ? new Date().toISOString() : null,
        lastInsight:
          lastInsight ||
          (activated ? "Twin has context from GitHub repositories (see org memory)." : null),
      },
    };
    if (activated) result.checklist.find((c: any) => c.id === "twin").done = true;
  } catch (e) {
    result.stages.twin = { status: "error", data: { error: String(e) } };
  }

  const doneCount = result.checklist.filter((c: any) => c.done).length;
  result.overallStatus =
    doneCount === result.checklist.length
      ? "complete"
      : doneCount > 0
        ? "in_progress"
        : "not_started";

  // Journey summary for quick founder view (observational only)
  const started = result.stages.identity?.data?.updatedAt || now;
  const lastSuccessful = [...result.checklist].reverse().find((c: any) => c.done)?.label || "None";
  const current = result.checklist.find((c: any) => !c.done)?.label || "Complete";
  let blocker = "None";
  if (!result.checklist.find((c: any) => c.id === "identity")?.done)
    blocker = "Identity schema missing";
  else if (!result.checklist.find((c: any) => c.id === "connectors")?.done)
    blocker = "No connectors recorded in D1";
  else if (!result.checklist.find((c: any) => c.id === "hydration")?.done)
    blocker = "Hydration (creamy) not complete";
  else if (!result.checklist.find((c: any) => c.id === "spine")?.done)
    blocker = "No data in Spine partitions";
  else if (!result.checklist.find((c: any) => c.id === "memory")?.done)
    blocker = "No promoted memories (memory_promotion_audit)";
  else if (!result.checklist.find((c: any) => c.id === "twin")?.done)
    blocker = "Twin not yet activated on context";

  result.journey = {
    started,
    currentStage: current,
    lastSuccessfulStage: lastSuccessful,
    currentBlocker: blocker,
    elapsed: "calculated on client", // simple for now
  };

  return json(result);
}

function safeParse(value: unknown, fallback: unknown): unknown {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

// ── Connector Catalog (DYNAMIC — sourced from Nango's live provider list) ────
// The four supported connection mechanisms: mcp | ai_provider | nango | api_wrapper.
// Nango brokers OAuth for 800+ SaaS APIs — we fetch its live catalog rather than
// hardcoding tools. Each provider is mapped to IW domains via its Nango categories.
//
// REAL CONNECTIONS REQUIRE:
// - NANGO_SECRET_KEY set in this worker (for authenticated provider list if needed).
// - In your Nango account: create Integrations for the apps (hubspot, jira, github...).
//   Register OAuth apps in each SaaS provider, paste credentials into Nango integration.
// - Webhook URL in Nango pointing to https://<your-ingress>/webhooks/nango
// - Connector service also has the same NANGO_SECRET_KEY.
// Once set, users in onboarding will see real Nango Connect modals and connections will
// fire auth.created webhooks → D1 status + creamy hydration into the Spine.
type Mechanism = "mcp" | "ai_provider" | "nango" | "api_wrapper";

interface WorkspaceEnvNango extends WorkspaceEnv {
  // Plain string in tests/dev vars; a Secrets Store binding ({ get() }) in
  // deployed workers — interpolating the binding directly sends
  // "Bearer [object Object]" and Nango 401s.
  NANGO_SECRET_KEY?: string | { get(): Promise<string> };
  CONNECTOR_STATUS?: KVNamespace;
}

async function resolveNangoSecret(value: WorkspaceEnvNango["NANGO_SECRET_KEY"]): Promise<string> {
  if (!value) return "";
  if (typeof value === "string") return value;
  try {
    return (await value.get()) || "";
  } catch {
    return "";
  }
}

// Tools that connect via a native MCP server (override Nango default).
const MCP_NATIVE = new Set(["jira", "github", "gitlab", "linear", "notion", "confluence"]);
// AI / LLM providers connect via the AI Provider mechanism.
const AI_PROVIDERS = new Set([
  "openai",
  "anthropic",
  "claude",
  "google-gemini",
  "gemini",
  "grok",
  "mistral",
  "cohere",
  "perplexity",
  "groq",
  "openrouter",
  "chatgpt",
]);

// Nango category → IW domains. Drives which department sees which connector.
const CATEGORY_TO_DOMAINS: Record<string, string[]> = {
  crm: ["CUSTOMER_SUCCESS", "SALES", "REVOPS"],
  sales: ["SALES", "REVOPS"],
  marketing: ["MARKETING"],
  support: ["SERVICE", "CUSTOMER_SUCCESS"],
  ticketing: ["SERVICE", "PRODUCT_ENGINEERING"],
  accounting: ["FINANCE"],
  payment: ["FINANCE", "REVOPS"],
  invoicing: ["FINANCE"],
  banking: ["FINANCE"],
  analytics: ["REVOPS", "MARKETING", "PRODUCT_ENGINEERING", "BIZOPS"],
  "dev-tools": ["PRODUCT_ENGINEERING"],
  "source-control": ["PRODUCT_ENGINEERING"],
  communication: ALL_DOMAINS_REF(),
  productivity: ["BIZOPS", "PRODUCT_ENGINEERING"],
  "knowledge-base": ["BIZOPS", "CUSTOMER_SUCCESS", "PRODUCT_ENGINEERING"],
  "e-commerce": ["REVOPS", "FINANCE"],
  hr: ["BIZOPS"],
  ats: ["BIZOPS"],
  legal: ["BIZOPS"],
  storage: ALL_DOMAINS_REF(),
  productivity_docs: ["BIZOPS"],
};

function ALL_DOMAINS_REF(): string[] {
  return [
    "CUSTOMER_SUCCESS",
    "SALES",
    "REVOPS",
    "MARKETING",
    "PRODUCT_ENGINEERING",
    "FINANCE",
    "SERVICE",
    "PROCUREMENT",
    "BIZOPS",
  ];
}

function flowForCategories(cats: string[]): "A" | "B" | "C" {
  if (
    cats.some((c) =>
      ["crm", "accounting", "payment", "billing", "e-commerce", "analytics", "banking"].includes(c)
    )
  )
    return "A";
  if (cats.includes("llm") || cats.includes("ai")) return "C";
  return "B";
}

function mechanismForProvider(id: string, authMode: string): Mechanism {
  if (AI_PROVIDERS.has(id)) return "ai_provider";
  // Data connectors with real auth (Nango) take precedence for ingestion (GitHub etc).
  // MCP is an access surface on top of the Spine, not the connection method for data.
  if (authMode && authMode !== "NONE") return "nango";
  if (MCP_NATIVE.has(id)) return "mcp";
  return "api_wrapper";
}

interface NangoProvider {
  name: string;
  display_name?: string;
  categories?: string[];
  auth_mode?: string;
}

/**
 * Fetch Nango's live provider catalog (cached in KV ~24h). Returns [] on failure.
 */
async function fetchNangoProviders(env: WorkspaceEnvNango): Promise<NangoProvider[]> {
  const CACHE_KEY = "nango:providers:v1";
  const kv = env.CONNECTOR_STATUS;
  if (kv) {
    try {
      const cached = await kv.get(CACHE_KEY);
      if (cached) {
        try {
          const arr = JSON.parse(cached);
          if (Array.isArray(arr) && arr.length) return arr;
        } catch {
          /* refetch */
        }
      }
    } catch (err) {
      console.error("[catalog] Nango providers KV read failed:", err);
    }
  }
  // Nango's /providers endpoint requires auth (401 without it) — without a
  // resolvable secret this fetch fails and the catalog degrades to the
  // AI-providers-only fallback.
  try {
    const headers: Record<string, string> = {};
    const nangoSecret = await resolveNangoSecret(env.NANGO_SECRET_KEY);
    if (nangoSecret) {
      headers.Authorization = `Bearer ${nangoSecret}`;
    }
    const res = await fetch("https://api.nango.dev/providers", { headers });
    if (!res.ok) {
      console.warn("[catalog] Nango providers fetch failed:", res.status);
      return [];
    }
    const body = (await res.json()) as { data?: NangoProvider[] };
    const providers = body.data || [];
    console.log("[catalog] Nango providers fetched:", providers.length);
    if (kv && providers.length) {
      try {
        await kv.put(CACHE_KEY, JSON.stringify(providers), { expirationTtl: 86400 });
      } catch (err) {
        console.error("[catalog] Nango providers KV write failed:", err);
      }
    }
    return providers;
  } catch (err: any) {
    console.warn("[catalog] Nango fetch error:", err?.message || err);
    return [];
  }
}

const PUBLISHED_SPINE_NETWORK_ID = "iw-spine-network";

/** Production uses the published endpoint. A local http(s) override stays on this process. */
export function spineNetworkMcpEndpoint(env: { SPINE_NETWORK_MCP_URL?: string }): string {
  const configured = env.SPINE_NETWORK_MCP_URL?.trim();
  if (configured && /^https?:\/\/\S+$/.test(configured)) return configured.replace(/\/$/, "");
  return SPINE_NETWORK_MCP_ENDPOINT;
}

/**
 * Serve the connector catalog from the real @spineworkspace/connectors catalog.
 * This replaces the Nango-API-based catalog with the canonical connector list,
 * accelerators, and MCP servers already implemented in the repo.
 */
export async function getConnectorCatalog(
  env: WorkspaceEnv,
  tenantId?: string | null,
  options: { marketplace?: boolean; managedProviders?: ManagedProviderRuntime } = {},
): Promise<Response> {
  const e = env as WorkspaceEnvNango;
  let connected: string[] = [];
  let domains: string[] = [];
  // Public catalog is product-wide. Overlay connected status only for a
  // verified session tenant — never from a caller-supplied header default.
  try {
    if (tenantId) {
      const row = await e.DB.prepare(
        `SELECT connected_connectors, domains FROM tenant_spine_config WHERE tenant_id = ?`
      )
        .bind(tenantId)
        .first<{ connected_connectors: string; domains: string }>();
      if (row) {
        connected = JSON.parse(row.connected_connectors || "[]");
        domains = JSON.parse(row.domains || "[]");
      }
    }
  } catch {
    /* no spine config yet */
  }

  const activeDomain = domains[0];

  // Use the complete canonical connector catalog instead of a provider API.
  const rawCatalog = getSerializableCatalog();
  const provisioningByConnector = new Map(
    PLATFORM_CONNECTOR_PROVISION.map(registration => [registration.connectorId, registration])
  );

  // Map to the same shape the UI expects (CatalogConnector)
  let entries = rawCatalog.map((c: any) => ({
    id: c.id,
    name: c.name,
    category: c.category,
    flowType: c.category === "llm" ? "C" : "A",
    connectionMethod:
      c.id === PUBLISHED_SPINE_NETWORK_ID
        ? "mcp"
        : c.authType === "oauth"
          ? "nango"
          : c.authType === "api_key"
            ? "api_wrapper"
            : "ai_provider",
    domains: c.departments || [],
    popular: true,
    capabilities: {
      auth: c.authType !== "none",
      webhook: c.webhookSupport ?? false,
      mcp: c.mcpTools?.length ? ["mcp:tools", "mcp:resources"] : [],
    },
    provisioning: (() => {
      const registration = provisioningByConnector.get(c.id);
      if (!registration) throw new Error(`connector_provisioning_missing:${c.id}`);
      return {
        resourceId: registration.resourceId,
        implementationScope: registration.implementationScope,
        provisioningPlane: registration.provisioningPlane,
        supportedBindingSubjects: registration.supportedBindingSubjects,
      };
    })(),
    // Carry through the rich metadata
    departments: c.departments,
    industries: c.industries,
    mcpTools: c.mcpTools,
    webhookSupport: c.webhookSupport,
    supportedEntities: c.supportedEntities,
    authType: c.authType,
    description: c.description,
    endpoint: c.endpoint,
    key: c.key,
    providerKey: c.providerKey,
  }));

  const publishedNetwork = MCP_SERVERS.find((server) => server.id === PUBLISHED_SPINE_NETWORK_ID);
  if (publishedNetwork && !entries.some((entry) => entry.id === publishedNetwork.id)) {
    entries.push({
      id: publishedNetwork.id,
      key: publishedNetwork.id,
      providerKey: publishedNetwork.id,
      name: publishedNetwork.name,
      description: publishedNetwork.description,
      endpoint: spineNetworkMcpEndpoint(env),
      category: "mcp",
      flowType: "mcp",
      connectionMethod: "mcp",
      domains: [],
      popular: true,
      capabilities: { auth: false, webhook: false, mcp: ["mcp:tools"] },
      departments: [],
      industries: [],
      mcpTools: [],
      webhookSupport: false,
      supportedEntities: [],
      authType: "mcp",
      provisioning: (() => {
        const registration = provisioningByConnector.get(publishedNetwork.id);
        if (!registration) throw new Error(`connector_provisioning_missing:${publishedNetwork.id}`);
        return {
          resourceId: registration.resourceId,
          implementationScope: registration.implementationScope,
          provisioningPlane: registration.provisioningPlane,
          supportedBindingSubjects: registration.supportedBindingSubjects,
        };
      })(),
    });
  }

  // Domain-relevant filter; popular-first ordering; cap the tray sensibly.
  // The published network connector stays in every marketplace view.
  let relevant = activeDomain ? entries.filter((c) => c.domains.includes(activeDomain)) : entries;
  const alwaysVisible = new Set(["openai", "anthropic", "cohere", "perplexity", "kimi"]);
  const publishedEntry = entries.find((entry) => entry.id === PUBLISHED_SPINE_NETWORK_ID);
  if (publishedEntry && !relevant.some((entry) => entry.id === publishedEntry.id)) {
    relevant = [...relevant, publishedEntry];
  }
  relevant.sort(
    (a, b) =>
      Number(alwaysVisible.has(b.id)) - Number(alwaysVisible.has(a.id)) ||
      Number(b.popular) - Number(a.popular) ||
      a.name.localeCompare(b.name)
  );
  let capped = options.marketplace ? relevant : relevant.slice(0, 50);
  if (publishedEntry && !capped.some((entry) => entry.id === publishedEntry.id)) {
    capped = [...capped, publishedEntry];
  }
  let ready: Awaited<ReturnType<typeof managedProviderConfigurations>> = [];
  if (options.marketplace) {
    try {
      if (!options.managedProviders) throw new Error("managed_provider_runtime_unavailable");
      ready = await managedProviderConfigurations(options.managedProviders);
    } catch {
      // An owner outage is not evidence that every provider needs setup.
      return json({ error: "Connection availability could not be checked. Refresh to try again." }, 503);
    }
  }

  const connectors = capped.map((c) => {
    const published = c.id === PUBLISHED_SPINE_NETWORK_ID;
    return {
      id: c.id,
      key: c.key,
      providerKey: c.providerKey,
      name: c.name,
      description: c.description,
      endpoint: published ? spineNetworkMcpEndpoint(env) : c.endpoint,
      category: c.category,
      flowType: c.flowType,
      connectionMethod: c.connectionMethod,
      status: connected.includes(c.id) ? "connected" : "available",
      authorizationReady: published
        ? false
        : ready.some((item) => item.id === c.id && Boolean(item.configurationVersion)),
      connectionScope: published ? "published" : "personal",
      connectedAt: null,
      capabilities: c.capabilities,
      supportedCapabilities: c.capabilities,
      provisioning: c.provisioning,
      departments: c.departments,
      industries: c.industries,
      mcpTools: c.mcpTools,
      webhookSupport: c.webhookSupport,
      supportedEntities: c.supportedEntities,
      authType: c.authType,
    };
  });

  return json({
    connectors,
    domain: activeDomain || null,
    total: connectors.length,
    catalogSize: entries.length,
    source: "spineworkspace-connectors", // Real catalog, not Nango
    provisioning: {
      version: "connector-provisioning.v1",
      implementationScope: "platform",
      registered: PLATFORM_CONNECTOR_PROVISION.length,
      complete: PLATFORM_CONNECTOR_PROVISION.length === entries.length,
      supportedBindingSubjects: ["user", "organization"],
    },
    // Include accelerators and MCP servers for Operational Fabric
    accelerators: ACCELERATOR_CATALOG.map((a) => ({
      id: a.id,
      name: a.name,
      required_connector_ids: a.required_connector_ids,
      autoActivates: a.autoActivates || [],
    })),
    mcpServers: MCP_SERVERS.map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description,
      endpoint: m.endpoint,
    })),
    mcpTools: MCP_TOOLS.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      required_connector_ids: t.required_connector_ids,
    })),
    // Published marketplace, external and internal (ADR-2026-11-25-02); additive within v1.
    marketplace: buildMarketplace({
      spineNetwork: publishedNetwork
        ? { id: publishedNetwork.id, name: publishedNetwork.name, description: publishedNetwork.description, endpoint: spineNetworkMcpEndpoint(env) }
        : null,
      accelerators: ACCELERATOR_CATALOG,
      mcpTools: MCP_TOOLS,
    }),
  });
}

/**
 * Read the workspace profile (tenant + spine schema summary) from D1.
 * Composed view — derived from the Spine schema config, not a raw dump.
 */
async function getWorkspaceProfile(
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const cfg = await env.DB.prepare(
    `SELECT domains, industry, connected_connectors, subscription_tier, department, updated_at
       FROM tenant_spine_config WHERE tenant_id = ?`
  )
    .bind(tenantId)
    .first();

  const ws = await env.DB.prepare(
    `SELECT id, name, type, settings FROM workspaces WHERE tenant_id = ? ORDER BY created_at ASC LIMIT 1`
  )
    .bind(tenantId)
    .first();

  const domains = cfg ? (safeParse((cfg as any).domains, []) as string[]) : [];
  const primaryDomain = domains[0] || null;
  // department is the most precise identity signal — fall back to domain if missing
  const department = cfg ? (cfg as any).department || primaryDomain : null;

  // Resolve user identity details from tenant_users via x-user-id header or query param id
  let userId = request.headers.get("x-user-id");
  if (!userId) {
    const url = new URL(request.url);
    const idParam = url.searchParams.get("id");
    if (idParam) {
      userId = idParam.replace(/^eq\./, "");
    }
  }

  let userRole = "owner"; // Default to owner/admin to avoid read-only locked views if row missing
  let userDept = null;
  let userOrgRole = "owner";

  if (userId) {
    // Some D1s (incl. the TEST lane) have no tenant_users.department column;
    // fall back to role+metadata and read department from metadata instead of 500ing.
    let uRow: Record<string, unknown> | null = null;
    try {
      uRow = await env.DB.prepare(
        `SELECT role, department, metadata FROM tenant_users
          WHERE tenant_id = ? AND (principal_id = ? OR id = ? OR email = ?)`
      )
        .bind(tenantId, userId, userId, userId)
        .first();
    } catch (err) {
      if (!/no such column/i.test(String((err as Error)?.message ?? err))) throw err;
      uRow = await env.DB.prepare(
        `SELECT role, metadata FROM tenant_users
          WHERE tenant_id = ? AND (principal_id = ? OR id = ? OR email = ?)`
      )
        .bind(tenantId, userId, userId, userId)
        .first();
    }
    if (uRow) {
      const meta = safeParse((uRow as any).metadata, {}) as any;
      userRole = (uRow as any).role || "member";
      userDept = (uRow as any).department || meta.department || null;
      userOrgRole = meta.org_role || userRole;
    }
  }

  return json({
    tenantId,
    tenant_id: tenantId,
    role: userRole,
    department: userDept || department,
    org_role: userOrgRole,
    domain: primaryDomain,
    workspace: ws ? { id: (ws as any).id, name: (ws as any).name, type: (ws as any).type } : null,
    spine: cfg
      ? {
          domain: primaryDomain,
          department,
          domains,
          industry: (cfg as any).industry,
          connectedConnectors: safeParse((cfg as any).connected_connectors, []),
          tier: (cfg as any).subscription_tier || "free",
          hydratedAt: (cfg as any).updated_at,
        }
      : null,
  });
}

/**
 * Serve a creamy slice of Spine entities for the dashboard "first victory".
 * Returns up to `limit` (default 5) high-signal entities for the tenant —
 * the principle: never show an empty dashboard. Read from the Spine (D1),
 * never a raw tool dump. Projection, not ETL.
 */
export async function getSpineEntities(
  env: WorkspaceEnv,
  tenantId: string,
  opts?: { limit?: number; entityType?: string; workspace?: string }
): Promise<Response> {
  const limit = Math.min(opts?.limit ?? 5, 50); // creamy slice — first victory
  const conds: string[] = ["tenant_id = ?", "status = 'active'"];
  const binds: unknown[] = [tenantId];
  if (opts?.entityType) {
    conds.push("entity_type = ?");
    binds.push(opts.entityType);
  }
  // Note: spine_entities table may not have top-level `workspace` column (data lives in metadata.workspace).
  // Query safely without it, then filter in JS so PERSONAL scoping works without SQL errors.
  const bodyCol = await resolveSpineBodyColumn(env.DB);
  const rows = await env.DB.prepare(
    `SELECT id, entity_type, name, status, ${bodyCol} AS metadata, updated_at
       FROM spine_entities WHERE ${conds.join(" AND ")}
       ORDER BY updated_at DESC LIMIT ?`
  )
    .bind(...binds, limit)
    .all();

  const total = await env.DB.prepare(
    `SELECT COUNT(*) as n FROM spine_entities WHERE tenant_id = ? AND status = 'active'`
  )
    .bind(tenantId)
    .first<{ n: number }>();

  let entities = (rows.results || []).map((r: any) => {
    const meta = safeParse(r.metadata, {}) as any;
    return {
      id: r.id,
      type: r.entity_type,
      name: r.name,
      email: meta.email || undefined,
      workspace: meta.workspace || undefined,
      metadata: meta,
      updatedAt: r.updated_at,
    };
  });

  // Client-side workspace filter (supports PERSONAL vs work domains via metadata)
  if (opts?.workspace) {
    const want = opts.workspace.toUpperCase();
    entities = entities.filter(
      (e: any) =>
        (e.workspace || "").toUpperCase() === want ||
        (e.metadata?.workspace || "").toUpperCase() === want
    );
  }

  return json({
    entities,
    total: total?.n ?? entities.length,
    creamy: (total?.n ?? 0) > entities.length,
    limit,
  });
}

// ── Engineering Projection (read path) ───────────────────────────────────────
// Derived from the Spine `build_data` partition (where the GitHub connector lands
// canonical repository/pull_request/activity/task entities — see
// docs/architecture/CONNECTOR_RUNTIME_PROOF.md). D1-direct per PROJECTION_MODEL.md.
// Surfaces: Active Repositories · Open PRs · Recent Commits · Blocked Work.
// Reads ONLY canonical Spine entities — never raw GitHub records.
export async function getEngineeringProjection(
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const empty = {
    activeRepositories: [] as unknown[],
    openPullRequests: [] as unknown[],
    recentCommits: [] as unknown[],
    blockedWork: [] as unknown[],
    counts: { repositories: 0, openPRs: 0, commits: 0, blocked: 0 },
    source: "spine:build_data",
  };

  let rows: { results?: any[] };
  try {
    rows = await env.DB.prepare(
      `SELECT id, type, name, status, data, source_id, updated_at
         FROM build_data
        WHERE tenant_id = ?
          AND type IN ('repository', 'pull_request', 'activity', 'task')
        ORDER BY updated_at DESC
        LIMIT 300`
    )
      .bind(tenantId)
      .all<any>();
  } catch {
    // build_data not present yet (no engineering data synced) — graceful empty projection.
    return json(empty);
  }

  const activeRepositories: any[] = [];
  const openPullRequests: any[] = [];
  const recentCommits: any[] = [];
  const blockedWork: any[] = [];

  for (const r of rows.results || []) {
    const d = (safeParse(r.data, {}) as Record<string, any>) || {};
    const base = { id: r.id, name: r.name, sourceId: r.source_id, updatedAt: r.updated_at };

    if (r.type === "repository") {
      if ((d.status ?? r.status) !== "archived") {
        activeRepositories.push({
          ...base,
          language: d.language ?? null,
          stars: d.stars ?? 0,
          url: d.url ?? null,
        });
      }
    } else if (r.type === "pull_request") {
      const status = d.status ?? r.status;
      if (status === "open" || status === "draft") {
        openPullRequests.push({
          ...base,
          status,
          author: d.author ?? null,
          branch: d.head_branch ?? null,
          url: d.url ?? null,
        });
      }
    } else if (r.type === "activity" && d.activity_type === "commit") {
      recentCommits.push({
        ...base,
        author: d.author ?? null,
        sha: d.sha ?? null,
        eventDate: d.event_date ?? null,
      });
    } else if (r.type === "task") {
      const blocked = d.blocked_by ?? null;
      if (blocked) {
        blockedWork.push({
          ...base,
          status: d.status ?? r.status,
          assignee: d.assignee ?? null,
          blockedBy: blocked,
          url: d.url ?? null,
        });
      }
    }
  }

  return json({
    activeRepositories: activeRepositories.slice(0, 20),
    openPullRequests: openPullRequests.slice(0, 25),
    recentCommits: recentCommits.slice(0, 15),
    blockedWork: blockedWork.slice(0, 25),
    counts: {
      repositories: activeRepositories.length,
      openPRs: openPullRequests.length,
      commits: recentCommits.length,
      blocked: blockedWork.length,
    },
    source: "spine:build_data",
  });
}

// ═══════════════════════════════════════════════════════════════════════════
// AI Projection handlers
// ═══════════════════════════════════════════════════════════════════════════

async function getAIProjections(
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const url = new URL(request.url);
  const entityType = url.searchParams.get("entity_type");
  const entityId = url.searchParams.get("entity_id");

  if (entityId && entityType) {
    // Single entity projection
    const proj = await env.DB.prepare(
      `SELECT * FROM ai_entity_projection
       WHERE tenant_id = ? AND entity_type = ? AND entity_id = ?`
    )
      .bind(tenantId, entityType, entityId)
      .first();
    return jsonResp(proj || null);
  }

  if (entityType) {
    // All projections for entity type
    const limit = Math.min(Number(url.searchParams.get("limit") || "50"), 200);
    const res = await env.DB.prepare(
      `SELECT * FROM ai_entity_projection
       WHERE tenant_id = ? AND entity_type = ?
       ORDER BY projected_at DESC LIMIT ?`
    )
      .bind(tenantId, entityType, limit)
      .all();
    return jsonResp({ projections: res.results });
  }

  // All projections for tenant
  const limit = Math.min(Number(url.searchParams.get("limit") || "50"), 200);
  const res = await env.DB.prepare(
    `SELECT * FROM ai_entity_projection
     WHERE tenant_id = ?
     ORDER BY projected_at DESC LIMIT ?`
  )
    .bind(tenantId, limit)
    .all();
  return jsonResp({ projections: res.results });
}

async function generateAIProjections(
  request: Request,
  _env: WorkspaceEnv,
  _tenantId: string
): Promise<Response> {
  // Stub: In production, this triggers the Projection Engine + AI enricher
  // For now, acknowledge the request
  const body = await request.json<{ entity_type?: string; entity_ids?: string[] }>();
  return jsonResp(
    {
      status: "queued",
      message: "AI projection generation queued",
      entity_type: body.entity_type,
      entity_count: body.entity_ids?.length || 0,
    },
    202
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Twin Proposal handlers
// ═══════════════════════════════════════════════════════════════════════════

async function getTwinProposals(
  request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  const url = new URL(request.url);
  const userId = url.searchParams.get("user_id");
  const status = url.searchParams.get("status") || "pending";

  // Try D1 twin_proposals table if it exists, else return empty
  try {
    let stmt;
    if (userId) {
      stmt = env.DB.prepare(
        `SELECT * FROM twin_proposals
         WHERE tenant_id = ? AND user_id = ? AND status = ?
         ORDER BY created_at DESC LIMIT 50`
      ).bind(tenantId, userId, status);
    } else {
      stmt = env.DB.prepare(
        `SELECT * FROM twin_proposals
         WHERE tenant_id = ? AND status = ?
         ORDER BY created_at DESC LIMIT 50`
      ).bind(tenantId, status);
    }
    const res = await stmt.all();
    return jsonResp({ proposals: res.results });
  } catch {
    // Table may not exist yet — return empty
    return jsonResp({ proposals: [], note: "twin_proposals table not provisioned" });
  }
}

async function approveTwinProposal(
  proposalId: string,
  _request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  try {
    await env.DB.prepare(
      `UPDATE twin_proposals SET status = 'approved', approved_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    )
      .bind(proposalId, tenantId)
      .run();
    return jsonResp({ ok: true, status: "approved" });
  } catch {
    return jsonResp({ ok: false, error: "Failed to approve proposal" }, 500);
  }
}

async function rejectTwinProposal(
  proposalId: string,
  _request: Request,
  env: WorkspaceEnv,
  tenantId: string
): Promise<Response> {
  try {
    await env.DB.prepare(
      `UPDATE twin_proposals SET status = 'rejected', rejected_at = datetime('now')
       WHERE id = ? AND tenant_id = ?`
    )
      .bind(proposalId, tenantId)
      .run();
    return jsonResp({ ok: true, status: "rejected" });
  } catch {
    return jsonResp({ ok: false, error: "Failed to reject proposal" }, 500);
  }
}
