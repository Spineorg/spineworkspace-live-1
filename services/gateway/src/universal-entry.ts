/**
 * Universal entry model (Phase 1) — see docs/product/universal-entry-model.md.
 *
 *   Authentication gets you in. Membership decides where you belong. Role
 *   decides what you see and do. Connections enrich context. Work gives you
 *   something durable. Continuity lets you resume.
 *
 * Key rule: **no data is a valid state, not an error.** An authorized member
 * of a brand-new workspace gets 200 + an explicit `workbench_state`, never a
 * 403/404 caused by missing data. Real authorization denials stay 403.
 *
 * Everything here uses existing tables only (tenant_users, workspaces,
 * tenant_view_registry, spine_entities, entity_spine, source_links,
 * active_work_context, tenant_integrations). Customer Zero is never written.
 */

import type { ManualWorkCanonicalInput } from "./canonical-registration";
import {
  workbenchShellManifest,
  workbenchShellModuleIds,
  internalOnlyProjectionIds,
  type RequestedDomain,
} from "@spineworkspace/workbench-config";
import { SQL_PRINCIPAL_MATCH, SQL_TENANT_PRINCIPAL_MATCH } from "@spineworkspace/types";
import { allowedDomainsForRole } from "./domain-grants";


export interface EntryStatement {
  bind(...args: unknown[]): EntryStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
}
export interface EntryDb {
  prepare(sql: string): EntryStatement;
  batch?(statements: EntryStatement[]): Promise<unknown>;
}

// ── Workbench state ──────────────────────────────────────────────────────────

export type WorkbenchState =
  | "new_workspace"
  | "awaiting_source"
  | "unpopulated"
  | "partially_populated"
  | "active"
  | "stale"
  | "degraded"
  | "conflicted"
  | "inactive";

export interface WorkbenchCounts {
  entities: number;
  work: number;
  connections: number;
  degradedConnections: number;
}

const CONFIRMED_CONNECTION = new Set(["active", "connected"]);
const DEGRADED_CONNECTION = new Set(["error", "failed", "degraded", "expired", "auth_error"]);

/**
 * Phase 1 derivation from existing data. `stale`, `conflicted` and `inactive`
 * need freshness / conflict / lifecycle signals that are not modelled yet
 * (documented as Phase 2 gaps) and are never produced here.
 */
export function computeWorkbenchState(counts: WorkbenchCounts): WorkbenchState {
  if (counts.degradedConnections > 0) return "degraded";
  if (counts.entities === 0 && counts.work === 0 && counts.connections === 0) return "new_workspace";
  if (counts.connections > 0 && counts.entities === 0) return "awaiting_source";
  if (counts.entities === 0) return "unpopulated";
  if (counts.connections === 0) return "partially_populated";
  return "active";
}

export function nextActionsFor(state: WorkbenchState | null): string[] {
  switch (state) {
    case "new_workspace":
      return ["create_work", "connect_source", "import_data", "invite_team"];
    case "awaiting_source":
      return ["view_connections", "create_work"];
    case "unpopulated":
      return ["connect_source", "import_data", "create_work", "invite_team"];
    case "partially_populated":
      return ["connect_source", "create_work"];
    case "degraded":
      return ["reconnect_source"];
    default:
      return [];
  }
}

export async function loadWorkbenchCounts(db: EntryDb, tenantId: string): Promise<WorkbenchCounts> {
  const row = await db
    .prepare(
      `SELECT
         (SELECT count(*) FROM spine_entities WHERE tenant_id = ?1 AND entity_type != 'work') AS entities,
         (SELECT count(*) FROM spine_entities WHERE tenant_id = ?1 AND entity_type = 'work') AS work`
    )
    .bind(tenantId)
    .first<{ entities?: number; work?: number }>();
  let connections = 0;
  let degradedConnections = 0;
  try {
    const result = await db
      .prepare("SELECT status FROM tenant_integrations WHERE tenant_id = ?")
      .bind(tenantId)
      .all<{ status?: string | null }>();
    for (const r of result.results ?? []) {
      const status = String(r.status ?? "").toLowerCase();
      if (CONFIRMED_CONNECTION.has(status)) connections += 1;
      else if (DEGRADED_CONNECTION.has(status)) degradedConnections += 1;
    }
  } catch {
    // tenant_integrations absent on this store → zero connections
  }
  return {
    entities: Number(row?.entities ?? 0),
    work: Number(row?.work ?? 0),
    connections,
    degradedConnections,
  };
}

export async function resolveWorkbenchState(
  db: EntryDb | undefined,
  tenantId: string | null
): Promise<{ state: WorkbenchState | null; counts: WorkbenchCounts | null }> {
  if (!db || !tenantId) return { state: null, counts: null };
  try {
    const counts = await loadWorkbenchCounts(db, tenantId);
    return { state: computeWorkbenchState(counts), counts };
  } catch {
    return { state: null, counts: null };
  }
}

// ── Base Workbench ───────────────────────────────────────────────────────────

/**
 * v2 (2026-10-06): the Base Workbench is the canonical grouped shell from
 * `@spineworkspace/workbench-config` (Home · My Work · Communications ·
 * Personal · Work · Platform · Administration) with Work showing Base Work.
 * v1 was a flat list of 11 module ids.
 */
export const BASE_WORKBENCH_VERSION = "base-workbench.v2";
/** Present for every workspace, even with zero integrations: `<group>.<item>` ids from the canonical shell. */
export const BASE_WORKBENCH_MODULES: readonly string[] = workbenchShellModuleIds();

/** Base Workbench descriptor returned by `GET /api/v1/entry` (grouped shell + legacy flat modules). */
export function baseWorkbenchDescriptor(provisioned: boolean) {
  const shell = workbenchShellManifest();
  return {
    version: BASE_WORKBENCH_VERSION,
    shell_version: shell.version,
    groups: shell.groups,
    modules: [...BASE_WORKBENCH_MODULES],
    provisioned,
  };
}

/** Compact marker persisted on `workspaces.settings.base_workbench`. */
export function baseWorkbenchMarker(now: string) {
  const shell = workbenchShellManifest();
  return {
    version: BASE_WORKBENCH_VERSION,
    shell_version: shell.version,
    groups: shell.groups.map((group) => ({ id: group.id, items: group.items.map((item) => item.id) })),
    modules: [...BASE_WORKBENCH_MODULES],
    provisioned_at: now,
  };
}

/** View-registry contract for the Base Workbench "My Work" view (Work anchors). */
export const BASE_MY_WORK_VIEW = {
  view_id: "my-work",
  view_version: 1,
  package_id: "base-workbench",
  department_key: "base",
  view_name: "My Work",
  ui_pattern: "list",
  root_entity_type: "work",
  route_template: "/workspace/my-work",
  accepted_anchor_types: ["work", "task"],
  data_contract: { allowedRoles: ["owner", "admin", "member"] },
  projection_query: {
    rowPolicy: {
      mode: "workspace_and_principal",
      workspaceField: "workspaceId",
      principalField: "ownerUserId",
      principalRestrictedRoles: ["member"],
    },
  },
  fetch_plan: { relations: { depth: 1, types: ["account", "contact", "ticket", "goal", "kpi"], maximumNodes: 25 } },
  field_projection: {
    allowed: [
      "entityId",
      "canonicalType",
      "displayLabel",
      "lifecycleState",
      "attributes.objective",
      "attributes.dueDate",
      "attributes.ownerUserId",
      "attributes.source",
    ],
    sections: ["externalIdentities", "provenance", "evidence", "knownRelationships", "unresolvedLinks", "uncertainties"],
    sensitive: [],
  },
} as const;

/**
 * Idempotently provision the Base Workbench for a tenant workspace: the
 * "my-work" view-registry contract so Work can be created and assembled
 * before any connector, plus a marker on the workspace settings.
 * Best effort — never throws (onboarding must not fail on it).
 */
export async function ensureBaseWorkbench(
  db: Pick<EntryDb, "prepare">,
  tenantId: string,
  workspaceId: string | null,
  now = new Date().toISOString()
): Promise<{ provisioned: boolean }> {
  if (!tenantId) return { provisioned: false };
  const v = BASE_MY_WORK_VIEW;
  let provisioned = false;
  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO tenant_view_registry (
           tenant_id, view_id, view_version, package_id, department_key, view_name, ui_pattern,
           root_entity_type, route_template, accepted_anchor_types_json, data_contract_json,
           projection_query_json, fetch_plan_json, field_projection_json, action_projection_json,
           memory_policy_json, evidence_policy_json, cache_policy_json, freshness_policy_json,
           status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, '{}', ?, 'active', ?, ?)`
      )
      .bind(
        tenantId,
        v.view_id,
        v.view_version,
        v.package_id,
        v.department_key,
        v.view_name,
        v.ui_pattern,
        v.root_entity_type,
        v.route_template,
        JSON.stringify(v.accepted_anchor_types),
        JSON.stringify(v.data_contract),
        JSON.stringify(v.projection_query),
        JSON.stringify(v.fetch_plan),
        JSON.stringify(v.field_projection),
        JSON.stringify({ scopes: ["tenant", "workspace"], promotion: "governed" }),
        JSON.stringify({ requireSourceLinks: false }),
        JSON.stringify({ liveWithinMinutes: 15, recentWithinHours: 24 }),
        now,
        now
      )
      .run();
    provisioned = true;
  } catch (err) {
    console.error("[base-workbench] view registry provisioning failed:", err);
  }
  if (workspaceId) {
    try {
      await db
        .prepare(
          // Write the marker once, and upgrade an older marker (v1 flat
          // modules) in place, keeping its original provisioned_at.
          `UPDATE workspaces
              SET settings = json_set(
                    coalesce(settings, '{}'),
                    '$.base_workbench', json(?),
                    '$.base_workbench.provisioned_at',
                    coalesce(json_extract(coalesce(settings, '{}'), '$.base_workbench.provisioned_at'), ?)
                  )
            WHERE id = ? AND tenant_id = ?
              AND (json_extract(coalesce(settings, '{}'), '$.base_workbench') IS NULL
                   OR coalesce(json_extract(coalesce(settings, '{}'), '$.base_workbench.version'), '') <> ?)`
        )
        .bind(JSON.stringify(baseWorkbenchMarker(now)), now, workspaceId, tenantId, BASE_WORKBENCH_VERSION)
        .run();
    } catch {
      // settings column shape differs on this store — registry row is what matters
    }
  }
  return { provisioned };
}

export async function isBaseWorkbenchProvisioned(db: EntryDb, tenantId: string): Promise<boolean> {
  try {
    const row = await db
      .prepare(
        "SELECT 1 AS ok FROM tenant_view_registry WHERE tenant_id = ? AND view_id = ? AND status = 'active' LIMIT 1"
      )
      .bind(tenantId, BASE_MY_WORK_VIEW.view_id)
      .first<{ ok?: number }>();
    return Boolean(row?.ok);
  } catch {
    return false;
  }
}

// ── Context Assembly empty state ─────────────────────────────────────────────

/**
 * context-fetch codes that mean "nothing to assemble yet" for an already
 * authorized member. ENTITY_NOT_ACCESSIBLE is deliberately identical for
 * "does not exist" and "not in your workspace", so translating it does not
 * leak existence. Every 403 (PROJECTION_FORBIDDEN, CONTEXT_FORBIDDEN,
 * TENANT_MISMATCH, CONTEXT_SCOPE_FORBIDDEN, …) passes through unchanged.
 */
const CONTEXT_EMPTY_CODES: Record<string, string> = {
  PROJECTION_NOT_FOUND: "view_not_provisioned",
  ENTITY_NOT_ACCESSIBLE: "no_context_for_selection",
};

export async function contextEmptyStateResponse(
  upstream: Response,
  resolveState: () => Promise<WorkbenchState | null>
): Promise<Response> {
  if (upstream.status !== 404) return upstream;
  // Read once and rebuild: in Workers a clone-read body disturbs the original.
  const text = await upstream.text();
  const passThrough = () => new Response(text, { status: upstream.status, headers: upstream.headers });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return passThrough();
  }
  const code = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  const reason = typeof code === "string" ? CONTEXT_EMPTY_CODES[code] : undefined;
  if (!reason) return passThrough();
  const state = (await resolveState().catch(() => null)) ?? "unpopulated";
  return new Response(
    JSON.stringify({
      state,
      workbench_state: state,
      empty: true,
      reason,
      contextId: null,
      entity: null,
      relatedEntities: [],
      evidence: [],
      next_actions: [...new Set([...nextActionsFor(state), "create_work"])],
    }),
    { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }
  );
}

// ── Manual Work (no connector required) ──────────────────────────────────────

export interface WorkActor {
  tenantId: string;
  principalId: string;
  role: string;
  workspaceId: string | null;
}

const WORK_WRITE_ROLES = new Set(["owner", "admin"]);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

interface WorkRow {
  id: string;
  name: string;
  status: string;
  metadata: string | null;
  created_at: string;
  updated_at: string;
}

function toWorkItem(row: WorkRow) {
  let meta: Record<string, unknown> = {};
  try {
    meta = row.metadata ? (JSON.parse(row.metadata) as Record<string, unknown>) : {};
  } catch {
    meta = {};
  }
  return {
    id: row.id,
    title: row.name,
    status: row.status,
    objective: (meta.objective as string) ?? null,
    due_date: (meta.due_date as string) ?? null,
    owner_id: (meta.owner_user_id as string) ?? null,
    workspace_id: (meta.workspaceId as string) ?? null,
    source: (meta.source as string) ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** GET/POST /api/v1/work — My Work list + manual Work creation. */
/**
 * Canonical persistence hook for a created manual Work. The D1 write above is
 * the edge projection; the canonical Neon write runs after it and never fails
 * the request (its state is reported on the response).
 */
export type ManualWorkCanonicalPersist = (work: ManualWorkCanonicalInput) => Promise<unknown>;

export async function routeManualWorkRequest(
  request: Request,
  db: EntryDb | undefined,
  actor: WorkActor,
  persistCanonical?: ManualWorkCanonicalPersist
): Promise<Response> {
  if (!db) return jsonResponse({ error: "WORK_STORE_UNAVAILABLE" }, 503);
  if (request.method === "GET") return listWork(request, db, actor);
  if (request.method === "POST") return createWork(request, db, actor, persistCanonical);
  return jsonResponse({ error: "METHOD_NOT_ALLOWED" }, 405);
}

async function listWork(request: Request, db: EntryDb, actor: WorkActor): Promise<Response> {
  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") === "all" && WORK_WRITE_ROLES.has(actor.role) ? "all" : "mine";
  const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || "50") || 50));
  const sql =
    scope === "mine"
      ? `SELECT id, name, status, metadata, created_at, updated_at FROM spine_entities
          WHERE tenant_id = ? AND entity_type = 'work' AND json_extract(metadata, '$.owner_user_id') = ?
          ORDER BY updated_at DESC LIMIT ?`
      : `SELECT id, name, status, metadata, created_at, updated_at FROM spine_entities
          WHERE tenant_id = ? AND entity_type = 'work' ORDER BY updated_at DESC LIMIT ?`;
  const stmt = db.prepare(sql);
  const result = await (scope === "mine"
    ? stmt.bind(actor.tenantId, actor.principalId, limit)
    : stmt.bind(actor.tenantId, limit)
  ).all<WorkRow>();
  const items = (result.results ?? []).map(toWorkItem);
  const { state } = await resolveWorkbenchState(db, actor.tenantId);
  return jsonResponse({
    scope,
    items,
    total: items.length,
    workbench_state: state,
    ...(items.length === 0 ? { empty: true, next_actions: ["create_work", ...nextActionsFor(state)] } : {}),
  });
}

async function createWork(
  request: Request,
  db: EntryDb,
  actor: WorkActor,
  persistCanonical?: ManualWorkCanonicalPersist
): Promise<Response> {
  if (!WORK_WRITE_ROLES.has(actor.role)) return jsonResponse({ error: "WORK_WRITE_FORBIDDEN" }, 403);
  if (!actor.workspaceId) {
    // e.g. Customer Zero, whose canonical workspace id is an open Gate 4
    // decision — never invent one.
    return jsonResponse({ error: "WORKSPACE_UNRESOLVED" }, 409);
  }
  let input: Record<string, unknown>;
  try {
    const parsed = (await request.json()) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not object");
    input = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "INVALID_REQUEST" }, 400);
  }
  const title = cleanText(input.title, 200);
  if (!title) return jsonResponse({ error: "TITLE_REQUIRED" }, 400);
  const objective = cleanText(input.objective, 2000);
  const note = cleanText(input.note, 4000);
  const dueDate = cleanText(input.due_date, 10);
  if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return jsonResponse({ error: "INVALID_DUE_DATE" }, 400);
  let ownerId = actor.principalId;
  const requestedOwner = cleanText(input.owner_id, 128);
  if (requestedOwner && requestedOwner !== actor.principalId) {
    const member = await db
      .prepare(
        `SELECT COALESCE(principal_id, id) AS principal_id FROM tenant_users
          WHERE ${SQL_TENANT_PRINCIPAL_MATCH} AND status = 'active' LIMIT 1`
      )
      .bind(actor.tenantId, requestedOwner, requestedOwner)
      .first<{ principal_id?: string }>();
    // Same response whether the user does not exist or is in another tenant.
    if (!member?.principal_id) return jsonResponse({ error: "OWNER_NOT_A_MEMBER" }, 400);
    ownerId = member.principal_id;
  }

  const now = new Date().toISOString();
  const workId = `work-${crypto.randomUUID()}`;
  const meta = {
    objective,
    due_date: dueDate,
    owner_user_id: ownerId,
    created_by: actor.principalId,
    workspaceId: actor.workspaceId,
    source: "manual",
  };
  const entityStmt = db
    .prepare(
      `/* EDGE_PROJECTION_WRITE */ INSERT INTO spine_entities (id, tenant_id, entity_type, name, status, metadata, data, source_tool, source, source_id, created_at, updated_at)
       VALUES (?, ?, 'work', ?, 'active', ?, ?, 'manual', 'manual', ?, ?, ?)`
    )
    .bind(workId, actor.tenantId, title, JSON.stringify(meta), JSON.stringify(meta), workId, now, now);
  const spineStmt = db
    .prepare(
      `INSERT INTO entity_spine (entity_spine_id, tenant_id, canonical_type, canonical_key, display_label, lifecycle_state,
         owner_user_id, primary_workspace_id, attributes_json, classifications_json, source_summary_json, created_at, updated_at, deleted_at)
       VALUES (?, ?, 'work', ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, NULL)`
    )
    .bind(
      workId,
      actor.tenantId,
      `manual:${workId}`,
      title,
      ownerId,
      actor.workspaceId,
      JSON.stringify({ workspaceId: actor.workspaceId, ownerUserId: ownerId, objective, dueDate, source: "manual" }),
      JSON.stringify(["manual"]),
      JSON.stringify({ sources: ["manual"] }),
      now,
      now
    );
  try {
    if (db.batch) await db.batch([entityStmt, spineStmt]);
    else {
      await entityStmt.run();
      await spineStmt.run();
    }
  } catch (err) {
    console.error("[work] manual Work insert failed:", err);
    return jsonResponse({ error: "WORK_CREATE_FAILED" }, 500);
  }

  let noteLinked = false;
  if (note) {
    try {
      await db
        .prepare(
          `INSERT INTO source_links (source_link_id, tenant_id, entity_spine_id, source_type, source_layer, source_ref,
             source_timestamp_ref, link_reason, relevance_confidence, linked_by, linked_by_user_id, is_primary,
             display_label, preview_text, source_metadata_json, created_at)
           VALUES (?, ?, ?, 'manual_note', 'user', ?, ?, 'manual note context', 1, 'user', ?, 1, ?, ?, ?, ?)`
        )
        .bind(
          `src-${workId}-note`,
          actor.tenantId,
          workId,
          `manual://${actor.tenantId}/${workId}/note`,
          now,
          actor.principalId,
          `${title} — note`,
          note.slice(0, 500),
          JSON.stringify({ source: "manual", note }),
          now
        )
        .run();
      noteLinked = true;
    } catch (err) {
      console.error("[work] note link failed:", err);
    }
  }

  // Continuity: a principal without a live active Work context resumes into
  // this Work. An existing live context (e.g. the demo owner's focus) wins.
  let continuitySet = false;
  if (ownerId === actor.principalId) {
    try {
      const expires = new Date(Date.now() + 30 * 86_400_000).toISOString();
      await db
        .prepare(
          `INSERT INTO active_work_context (tenant_id, user_id, context_id, role, department, route, view_id, context_type,
             entity_type, entity_id, work_id, event_type, event_id, occurred_at, correlation_id, metadata, updated_at, expires_at)
           VALUES (?, ?, ?, ?, 'base', '/workspace/my-work', 'my-work', 'active_work', 'work', NULL, ?, 'work_created', ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenant_id, user_id) DO UPDATE SET
             context_id = excluded.context_id, route = excluded.route, view_id = excluded.view_id,
             context_type = excluded.context_type, entity_type = excluded.entity_type, entity_id = excluded.entity_id,
             work_id = excluded.work_id, event_type = excluded.event_type, event_id = excluded.event_id,
             occurred_at = excluded.occurred_at, correlation_id = excluded.correlation_id, metadata = excluded.metadata,
             updated_at = excluded.updated_at, expires_at = excluded.expires_at
           WHERE active_work_context.expires_at <= excluded.occurred_at
              OR (active_work_context.work_id IS NULL AND active_work_context.entity_id IS NULL)`
        )
        .bind(
          actor.tenantId,
          actor.principalId,
          `ctx-${workId}`,
          actor.role,
          workId,
          `evt-${workId}`,
          now,
          `corr-${workId}`,
          JSON.stringify({ source: "manual_work" }),
          now,
          expires
        )
        .run();
      continuitySet = true;
    } catch (err) {
      console.error("[work] continuity update failed:", err);
    }
  }

  let canonical: unknown = undefined;
  if (persistCanonical) {
    try {
      canonical = await persistCanonical({
        workId,
        tenantId: actor.tenantId,
        workspaceId: actor.workspaceId,
        title,
        objective,
        dueDate,
        ownerId,
        createdBy: actor.principalId,
        status: "active",
        createdAt: now,
      });
    } catch (err) {
      canonical = { state: "pending", reason: err instanceof Error ? err.message : String(err) };
    }
  }

  return jsonResponse(
    {
      work: toWorkItem({ id: workId, name: title, status: "active", metadata: JSON.stringify(meta), created_at: now, updated_at: now }),
      note_linked: noteLinked,
      continuity_set: continuitySet,
      ...(canonical !== undefined ? { canonical } : {}),
      context: { projection: { projectionId: "base", viewId: BASE_MY_WORK_VIEW.view_id }, selection: { entityId: workId, entityType: "work" } },
    },
    201
  );
}

// ── Entry decision ───────────────────────────────────────────────────────────

export interface EntryInput {
  principalId: string;
  email: string;
  identityKind: "human" | "host";
  hostAdapter: string | null;
  activeTenantId: string | null;
  activeWorkspaceId: string | null;
  role: string | null;
  /** Durable active membership metadata; never a client role hint. */
  membershipMetadata?: unknown;
  /** Requested domain (host/header/param). A request only — never authority. */
  requestedDomain?: RequestedDomain | null;
  /** Active tenant is an internal-company tenant (configured, never inferred). */
  internalCompany?: boolean;
}

/**
 * Domain fields on the entry response. `allowed_domains` comes from One Access
 * membership/role alone; the requested domain never widens it.
 */
export function entryDomainFields(
  input: Pick<EntryInput, "activeTenantId" | "role" | "membershipMetadata" | "requestedDomain" | "internalCompany">
) {
  const internalCompany = Boolean(input.activeTenantId && input.internalCompany);
  const allowed = input.activeTenantId
    ? allowedDomainsForRole(input.role, input.membershipMetadata).filter((id) => internalCompany || !INTERNAL_ONLY.has(id))
    : [];
  const requested = input.requestedDomain?.domain ?? null;
  const internalOnly = Boolean(input.requestedDomain?.internalOnly);
  return {
    requested_domain: requested,
    requested_domain_class: input.requestedDomain?.domainClass ?? null,
    requested_domain_permitted:
      requested === null ? null : allowed.includes(requested) && (!internalOnly || internalCompany),
    allowed_domains: allowed,
  };
}

const INTERNAL_ONLY: ReadonlySet<string> = new Set(internalOnlyProjectionIds());

export type ActivationLoader = (
  tenantId: string
) => Promise<{ activated: boolean; manifest_version: string | null }>;

type ActiveContinuityRow = {
  work_id?: string | null;
  entity_id?: string | null;
  route?: string | null;
  updated_at?: string | null;
};

/** Resolve live Work context for entry/continuity (principal first, then email-bound membership id). */
async function loadActiveContinuityContext(
  db: EntryDb,
  tenantId: string,
  principalId: string,
  email: string
): Promise<ActiveContinuityRow | null> {
  const expiresAfter = new Date().toISOString();
  const loadForUser = (userId: string) =>
    db
      .prepare(
        `SELECT work_id, entity_id, route, updated_at FROM active_work_context
            WHERE tenant_id = ? AND user_id = ? AND expires_at > ? LIMIT 1`
      )
      .bind(tenantId, userId, expiresAfter)
      .first<ActiveContinuityRow>();

  let row = await loadForUser(principalId);
  if (row) return row;

  if (!email) return null;
  try {
    const member = await db
      .prepare(
        `SELECT COALESCE(principal_id, id) AS principal_id FROM tenant_users
            WHERE tenant_id = ? AND lower(email) = lower(?) AND status = 'active' LIMIT 1`
      )
      .bind(tenantId, email)
      .first<{ principal_id?: string }>();
    const membershipPrincipal = member?.principal_id?.trim();
    if (membershipPrincipal && membershipPrincipal !== principalId) {
      row = await loadForUser(membershipPrincipal);
    }
  } catch {
    return null;
  }
  return row ?? null;
}

export async function buildEntryDecision(
  db: EntryDb | undefined,
  input: EntryInput,
  loadActivation?: ActivationLoader
) {
  const memberships: Array<{ tenant_id: string; role: string; status: string; matched_by: "principal" | "email" }> = [];
  if (db) {
    try {
      const result = await db
        .prepare(
          `SELECT tenant_id, role, status, id, principal_id FROM tenant_users
            WHERE ${SQL_PRINCIPAL_MATCH} OR (? <> '' AND lower(email) = lower(?))`
        )
        .bind(input.principalId, input.principalId, input.email, input.email)
        .all<{ tenant_id: string; role: string; status: string; id: string; principal_id?: string }>();
      const seen = new Set<string>();
      for (const row of result.results ?? []) {
        if (!row.tenant_id || seen.has(row.tenant_id)) continue;
        seen.add(row.tenant_id);
        memberships.push({
          tenant_id: row.tenant_id,
          role: row.role,
          status: row.status,
          matched_by:
            row.principal_id === input.principalId || row.id === input.principalId ? "principal" : "email",
        });
      }
    } catch {
      // membership store unavailable → decision still derives from active tenant
    }
  }

  const identity = {
    principal_id: input.principalId,
    email: input.email || null,
    kind: input.identityKind,
    host_adapter: input.hostAdapter,
  };

  if (!input.activeTenantId) {
    return {
      identity,
      memberships,
      active_tenant: null,
      active_workspace: null,
      role: null,
      ...entryDomainFields(input),
      connections_count: 0,
      activation_state: null,
      decision: "onboard" as const,
      workbench_state: null,
      base_workbench: baseWorkbenchDescriptor(false),
      continuity: null,
      next_actions: ["onboard"],
      onboard: { method: "POST", path: "/api/v1/onboarding/workspace" },
    };
  }

  const tenantId = input.activeTenantId;
  const { state, counts } = await resolveWorkbenchState(db, tenantId);
  let continuity: { active_work_id: string | null; active_entity_id: string | null; route: string | null; updated_at: string | null } | null =
    null;
  let activation: { activated: boolean; manifest_version: string | null } = { activated: false, manifest_version: null };
  if (db) {
    try {
      const row = await loadActiveContinuityContext(db, tenantId, input.principalId, input.email);
      if (row) {
        continuity = {
          active_work_id: row.work_id ?? null,
          active_entity_id: row.entity_id ?? null,
          route: row.route ?? null,
          updated_at: row.updated_at ?? null,
        };
      }
    } catch {
      continuity = null;
    }
  }
  if (loadActivation) {
    try {
      activation = await loadActivation(tenantId);
    } catch {
      // activation plane unavailable → reported as not activated
    }
  }
  const baseProvisioned = db && tenantId ? await isBaseWorkbenchProvisioned(db, tenantId) : false;

  return {
    identity,
    memberships,
    active_tenant: tenantId,
    active_workspace: input.activeWorkspaceId,
    role: input.role,
    ...entryDomainFields(input),
    connections_count: counts?.connections ?? 0,
    activation_state: activation,
    decision: "resume" as const,
    workbench_state: state,
    base_workbench: baseWorkbenchDescriptor(baseProvisioned),
    continuity,
    next_actions: nextActionsFor(state),
  };
}
