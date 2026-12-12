/**
 * ProjectionCanvas — SQL-canvas query boundary for the workbench.
 *
 * The workbench's Cloudflare binding calls `query()` over the service binding
 * (WorkerEntrypoint RPC), not REST. The descriptor it passes is a query: which
 * projection surface, which view, which selection. Session verification,
 * active membership resolution, authority resolution, and policy enforcement happen
 * inside this boundary before any SQL runs — the same resolution chain the
 * REST pipeline runs, exposed as a typed RPC instead of an HTTP hop.
 *
 * Governed writes (propose/approve/execute) are NOT here: they remain on the
 * REST boundary where governance middleware runs. This entrypoint is reads
 * only — projections (profile/compose/entity360/inbox/governance) and the
 * active-context fetch.
 */

import { WorkerEntrypoint } from "cloudflare:workers";

import type { Env } from "./index";
import {
  contextConfigPinFromEnv,
  deriveContextPermissions,
  routeContextFetchRequest,
} from "./context-fetch";
import { findTenantPrimaryWorkspaceId } from "./external-workspace";
import { resolveRequestAuthority, type AuthorityResult } from "./request-authority";
import {
  resolveAuthenticatedProjectionContext,
  routeProjectionRequest,
  type AuthenticatedProjectionContext,
} from "./projections";
import { contextEmptyStateResponse, resolveWorkbenchState } from "./universal-entry";
import { projectionAuthorityPorts } from "./index";

const CANVAS_INTERNAL_ORIGIN = "https://projection-canvas.internal";

/**
 * Query descriptor the workbench binding sends. `path` is the projection
 * sub-route ("/profile", "/compose/account-success", "/entity360/{id}",
 * "/inbox", "/governance/board") including its ?view=/?projection= params, so
 * every read surface the ProjectionEngine already serves is reachable through
 * the same query shape.
 */
export interface ProjectionCanvasQuery {
  op: "projections" | "context" | "canvas";
  /** Neon Auth session JWT — verified inside this boundary; never trusted. */
  bearerToken: string;
  /** Requested active tenant; the membership resolver must authorize it. */
  requestedTenantId?: string;
  /** Origin of the calling app (audience binding); required by the boundary. */
  requestOrigin?: string;
  correlationId?: string;
  /** op "projections": sub-path after /api/v1/projections, incl. ?query. */
  path?: string;
  /** op "context": the bounded selection/projection input object. */
  body?: unknown;
  /**
   * op "canvas": the consolidated governed read — one RPC answers the whole
   * workbench view (profile + composed payload + active context) inside a
   * single session/authority resolution, instead of the workbench
   * orchestrating three separate queries.
   */
  canvas?: {
    /** View path under the projection (e.g. "dashboard", "tickets"). */
    viewPath?: string;
    /** Authority-bound projection id when the route asserts one. */
    projectionId?: string;
    /**
     * Requested work scope — a hint, never a grant. The boundary verifies
     * team membership / organizational entitlement before the scoped
     * composition is returned; an unauthorized scope fails closed.
     */
    scope?: RequestedWorkScope;
  };
}

export type WorkScope = "personal" | "team" | "organization";

export interface RequestedWorkScope {
  scope: WorkScope;
  teamId?: string;
}

/** Server-resolved scope availability — the workbench renders tabs from this,
 *  never from client-side role guesses. */
export interface WorkScopeAccess {
  personal: true;
  /** Team ids this actor is a verified member of (empty = team unavailable). */
  teamIds: string[];
  /** Organization-wide visibility entitlement held by this actor. */
  organization: boolean;
}

const ORG_SCOPE_ROLES = new Set(["admin", "founder", "owner", "executive"]);

/** Pending governed action proposals → canvas `twinContext.recent_proposals`.
 *  Same rows `POST /v1/workbench/capability-plans/:id/approve` transitions
 *  pending→approved into Govern→Hermes — the rail never lists anything the
 *  governed approve path cannot decide. Fail-open to []: a missing table or
 *  read error yields no proposals, never fabricated ones. */
async function pendingGovernedProposals(
  env: Env,
  tenantId: string
): Promise<Record<string, unknown>[]> {
  if (!env.DB) return [];
  const res = await env.DB.prepare(
    `SELECT id, action_type, parameters, priority, status, created_at
       FROM action_proposals
      WHERE tenant_id = ? AND status = 'pending'
      ORDER BY created_at DESC LIMIT 10`
  )
    .bind(tenantId)
    .all<{
      id: string;
      action_type: string | null;
      parameters: string | null;
      priority: string | null;
      status: string;
      created_at: string | null;
    }>()
    .catch(() => null);
  if (!res) return [];
  return res.results.map((row) => {
    // parameters = StoredCapabilityPlan JSON: {execution:{capabilityId,
    // activeContext:{entityId,entityType,...}, request, preparedBy, expiresAt},
    // signature}. action_type = `workbench.capability.{capabilityId}`.
    let execution: Record<string, unknown> = {};
    try {
      const stored = row.parameters ? (JSON.parse(row.parameters) as Record<string, unknown>) : {};
      execution = isRecord(stored.execution) ? stored.execution : {};
    } catch {
      execution = {};
    }
    const capabilityId =
      typeof execution.capabilityId === "string"
        ? execution.capabilityId
        : (row.action_type ?? "").replace(/^workbench\.capability\./, "");
    const activeCtx = isRecord(execution.activeContext) ? execution.activeContext : {};
    const title = capabilityId
      ? capabilityId.replace(/[_.-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
      : "Prepared action";
    return {
      id: row.id,
      type: row.action_type ?? "action",
      title: title.length > 90 ? `${title.slice(0, 90)}…` : title,
      description: row.action_type ?? "",
      status: "pending",
      created_by: typeof execution.preparedBy === "string" ? execution.preparedBy : "twin",
      created_at: row.created_at ?? "",
      expires_at: typeof execution.expiresAt === "string" ? execution.expiresAt : "",
      owner: { kind: "selection", id: typeof activeCtx.entityId === "string" ? activeCtx.entityId : "" },
      entity_id: typeof activeCtx.entityId === "string" ? activeCtx.entityId : "",
      entity_type: typeof activeCtx.entityType === "string" ? activeCtx.entityType : "",
      capability_id: capabilityId,
      action_id: row.id,
      metadata: { action_type: row.action_type ?? "", governed: true, priority: row.priority ?? "" },
    };
  });
}

export function mergePendingProposals(
  body: unknown,
  proposals: Record<string, unknown>[]
): unknown {
  if (!isRecord(body) || !isRecord(body.workbench) || proposals.length === 0) return body;
  const wb = body.workbench;
  const twinContext = isRecord(wb.twinContext) ? wb.twinContext : {};
  return {
    ...body,
    workbench: {
      ...wb,
      twinContext: { ...twinContext, recent_proposals: proposals },
    },
  };
}

/** Team ids from the verified membership row's metadata (`team_id` or `team_ids`). */
export function membershipTeamIds(metadata: unknown): string[] {
  if (!isRecord(metadata)) return [];
  const single = typeof metadata.team_id === "string" ? metadata.team_id : null;
  const list = Array.isArray(metadata.team_ids)
    ? (metadata.team_ids as unknown[]).filter((t): t is string => typeof t === "string")
    : [];
  return [...new Set([...(single ? [single] : []), ...list])];
}

export function scopeFilter(
  entity: { metadata?: Record<string, unknown>; assignee?: string },
  scope: RequestedWorkScope,
  principalId: string
): boolean {
  const meta = entity.metadata ?? {};
  const ownerId = typeof meta.owner_id === "string" ? meta.owner_id : undefined;
  const teamId = typeof meta.team_id === "string" ? meta.team_id : undefined;
  const visibility = typeof meta.visibility === "string" ? meta.visibility : undefined;
  if (scope.scope === "personal") {
    return ownerId === principalId || entity.assignee === principalId ||
      (visibility === "private" && ownerId === principalId);
  }
  if (scope.scope === "team") {
    return teamId === scope.teamId || (visibility === "team" && teamId === scope.teamId);
  }
  // organization: widest permitted context — private records stay restricted.
  return !(visibility === "private" && ownerId !== principalId);
}

export function applyWorkScope(
  body: unknown,
  scope: RequestedWorkScope,
  principalId: string
): unknown {
  if (!isRecord(body) || !isRecord(body.workbench)) return body;
  const wb = body.workbench;
  const filterList = <T extends { metadata?: Record<string, unknown>; assignee?: string }>(
    list: unknown
  ): T[] => (Array.isArray(list) ? (list as T[]).filter((item) => scopeFilter(item, scope, principalId)) : []);
  const entities: Record<string, unknown> = {};
  if (isRecord(wb.entities)) {
    for (const [type, list] of Object.entries(wb.entities)) {
      entities[type] = filterList(list);
    }
  }
  const twinContext = isRecord(wb.twinContext)
    ? { ...wb.twinContext, entities: filterList(wb.twinContext.entities) }
    : wb.twinContext;
  return {
    ...body,
    workbench: {
      ...wb,
      entities,
      tasks: filterList(wb.tasks),
      signals: filterList(wb.signals),
      twinContext,
    },
  };
}

export interface ProjectionCanvasResult {
  status: number;
  body: unknown;
}

/**
 * Governed navigation counts, resolved inside the same tenant/actor/workspace
 * authority scope as the canvas itself — never a separate public endpoint.
 * Definitions are explicit: pendingApprovals = Twin proposals still awaiting a
 * human decision; unreadNotifications = signals not yet acknowledged
 * (read === false); openWork = work entities not in a closed lifecycle state.
 */
export interface WorkbenchNavigationSummary {
  pendingApprovals: number;
  unreadNotifications: number;
  openWork: number;
  asOf: string;
}

const CLOSED_WORK_STATES = new Set([
  "done",
  "completed",
  "closed",
  "cancelled",
  "canceled",
  "resolved",
]);

export function navigationSummaryFromWorkbench(wb: Record<string, unknown> | null): WorkbenchNavigationSummary | null {
  if (!wb) return null;
  const twinContext = isRecord(wb.twinContext) ? wb.twinContext : null;
  const proposals = Array.isArray(twinContext?.recent_proposals)
    ? (twinContext.recent_proposals as Array<{ status?: string }>)
    : [];
  const entities = isRecord(wb.entities) ? wb.entities : {};
  const workEntities =
    (Array.isArray(entities.work) ? entities.work : null) ??
    (Array.isArray(entities.work_item) ? entities.work_item : null) ??
    (Array.isArray(wb.tasks) ? wb.tasks : []);
  const signals = Array.isArray(wb.signals) ? (wb.signals as Array<{ read?: boolean }>) : [];
  return {
    pendingApprovals: proposals.filter((p) => p?.status === "pending").length,
    unreadNotifications: signals.filter((s) => s && s.read !== true).length,
    openWork: (workEntities as Array<{ status?: string }>).filter(
      (w) => !CLOSED_WORK_STATES.has(String(w?.status ?? "open").toLowerCase())
    ).length,
    asOf: typeof wb.composed_at === "string" ? wb.composed_at : new Date().toISOString(),
  };
}

function result(status: number, body: unknown): ProjectionCanvasResult {
  return { status, body };
}

async function jsonResult(response: Response): Promise<ProjectionCanvasResult> {
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

interface CanvasSession {
  tenantId: string;
  principalId: string;
  workspaceId: string;
  role: string;
}

/**
 * Loose view of the profile envelope — enough to drive compose/context
 * without re-declaring the full workbench contract inside the boundary.
 * The workbench still runs its own strict parsers on the returned blocks.
 */
interface CanvasProfileShape {
  status?: string;
  projectionId?: string;
  selectedView?: { id?: string; path?: string; entity?: string } | null;
  dimensions?: { activeEntityId?: string | null } | null;
}

function unwrapProfile(envelope: unknown): CanvasProfileShape | null {
  const candidate =
    isRecord(envelope) && "profile" in envelope ? envelope.profile : envelope;
  return isRecord(candidate) ? (candidate as CanvasProfileShape) : null;
}

class ProjectionCanvasService {
  constructor(private readonly env: Env, private readonly ctx: ExecutionContext) {}
  /**
   * Verify the session and resolve the tenant-scoped read context, mirroring
   * the fetch pipeline: identity → verified membership → workspace scope.
   * Fail-closed at every step.
   */
  private async resolveCanvasSession(bearerToken: string, requestedTenantId?: string): Promise<CanvasSession | null> {
    const env = this.env;
    // Neon identifies the person; active membership supplies the tenant and
    // role. A tenant claim is not required and this read never creates a grant.
    let authority: AuthorityResult;
    try {
      authority = await resolveRequestAuthority(
        new Request(`${CANVAS_INTERNAL_ORIGIN}/session`, {
          headers: {
            authorization: `Bearer ${bearerToken}`,
            ...(requestedTenantId ? { "x-tenant-id": requestedTenantId } : {}),
          },
        }),
        env
      );
    } catch {
      return null;
    }
    if (!authority.ok || !authority.tenantId) return null;

    const workspaceId = env.DB
      ? await findTenantPrimaryWorkspaceId(env.DB, authority.tenantId).catch(() => null)
      : null;
    if (!workspaceId) return null;

    return {
      tenantId: authority.tenantId,
      principalId: authority.userId,
      workspaceId,
      role: authority.role,
    };
  }

  /**
   * Workbench read query. Reads only — the caller passes a descriptor, this
   * boundary resolves identity/authority, then the ProjectionEngine's SQL
   * readers answer it. Never a free-text SQL string: the canvas vocabulary is
   * the query contract.
   */
  async query(input: ProjectionCanvasQuery): Promise<ProjectionCanvasResult> {
    if (!input || typeof input.bearerToken !== "string" || !input.bearerToken) {
      return result(401, { error: "CANVAS_SESSION_REQUIRED" });
    }
    const env = this.env;
    const tStart = Date.now();
    const session = await this.resolveCanvasSession(input.bearerToken, input.requestedTenantId);
    if (!session) {
      return result(403, { error: "CANVAS_SESSION_DENIED" });
    }
    const sessionMs = Date.now() - tStart;
    // Audience binding is mandatory on this boundary: without a caller origin
    // the shared resolver would skip the hostname comparison, so an empty
    // origin is a denial, not a pass.
    if (typeof input.requestOrigin !== "string" || !input.requestOrigin) {
      return result(403, { error: "CANVAS_AUDIENCE_REQUIRED" });
    }
    const requestOrigin = input.requestOrigin;
    const headers = new Headers({ "content-type": "application/json" });
    if (input.correlationId) headers.set("x-correlation-id", input.correlationId);

    if (input.op === "projections" || input.op === "canvas") {
      const tAuthority = Date.now();
      const resolution = await resolveAuthenticatedProjectionContext(
        {
          tenantId: session.tenantId,
          workspaceId: session.workspaceId,
          principalId: session.principalId,
        },
        requestOrigin,
        projectionAuthorityPorts(env, requestOrigin, this.ctx)
      );
      const authorityMs = Date.now() - tAuthority;
      if (resolution.status !== "ok") {
        return result(
          resolution.status === "forbidden" ? 403 : 503,
          {
            error:
              resolution.status === "forbidden"
                ? "PROJECTION_AUDIENCE_MISMATCH"
                : "PROJECTION_AUTHORITY_UNAVAILABLE",
          }
        );
      }

      if (input.op === "canvas") {
        return this.queryCanvas(input, session, resolution.context, headers, {
          sessionMs,
          authorityMs,
          startedAt: tStart,
          correlationId: input.correlationId,
        });
      }

      const path = typeof input.path === "string" && input.path.startsWith("/") ? input.path : "/profile";
      const request = new Request(`${CANVAS_INTERNAL_ORIGIN}/api/v1/projections${path}`, {
        method: "GET",
        headers,
      });
      return jsonResult(await routeProjectionRequest(request, env, resolution.context));
    }

    if (input.op === "context") {
      return jsonResult(await this.fetchActiveContext(input.body ?? {}, session, headers));
    }

    return result(400, { error: "CANVAS_QUERY_UNKNOWN_OP" });
  }

  /**
   * Context fetch inside the canvas boundary — same sanitization, assertion
   * signing, and empty-state enrichment as op "context".
   */
  private async fetchActiveContext(
    body: unknown,
    session: CanvasSession,
    headers: Headers
  ): Promise<Response> {
    const env = this.env;
    const assertionSecret =
      typeof env.CONTEXT_FETCH_ASSERTION_SECRET === "object"
        ? await env.CONTEXT_FETCH_ASSERTION_SECRET.get()
        : env.CONTEXT_FETCH_ASSERTION_SECRET;
    const request = new Request(`${CANVAS_INTERNAL_ORIGIN}/api/v1/context:fetch`, {
      method: "POST",
      headers,
      body: JSON.stringify(body ?? {}),
    });
    const response = await routeContextFetchRequest(
      request,
      env.CONTEXT_FETCH,
      {
        tenantId: session.tenantId,
        principalId: session.principalId,
        sessionId: `one-access:${session.principalId}`,
        workspaceId: session.workspaceId,
        roles: [session.role],
        permissions: deriveContextPermissions(session.role),
      },
      assertionSecret,
      contextConfigPinFromEnv(env),
      env.DB
    );
    return contextEmptyStateResponse(response, async () =>
      (await resolveWorkbenchState(env.DB, session.tenantId)).state
    );
  }

  /**
   * Consolidated canvas read: one RPC resolves session + authority once, then
   * runs the full governed read — profile resolution → composed view payload →
   * active-context fetch — inside that single authority scope and returns the
   * authorized canvas blocks together. The workbench still validates the
   * returned profile/payload against the route's asserted projection.
   *
   * Mirrors the workbench loader's sequencing: when no projection is asserted
   * and the resolved profile is unconfigured, the Personal projection is the
   * entry surface.
   */
  private async queryCanvas(
    input: ProjectionCanvasQuery,
    session: CanvasSession,
    context: AuthenticatedProjectionContext,
    headers: Headers,
    base: { sessionMs: number; authorityMs: number; startedAt: number; correlationId?: string }
  ): Promise<ProjectionCanvasResult> {
    const env = this.env;
    const spec = isRecord(input.canvas) ? input.canvas : {};
    const requestedViewPath =
      typeof spec.viewPath === "string" && spec.viewPath ? spec.viewPath : undefined;
    const requestedProjectionId =
      typeof spec.projectionId === "string" && spec.projectionId
        ? spec.projectionId
        : undefined;
    const requestedScope =
      isRecord(spec.scope) &&
      (spec.scope.scope === "personal" || spec.scope.scope === "team" || spec.scope.scope === "organization")
        ? {
            scope: spec.scope.scope as WorkScope,
            teamId: typeof spec.scope.teamId === "string" ? spec.scope.teamId : undefined,
          }
        : ({ scope: "personal" } as RequestedWorkScope);

    // Scope authorization — resolved against the verified membership row, never
    // the client hint: team requires recorded membership on that team; org
    // requires an explicit visibility entitlement. Fail closed.
    const membershipRow = env.DB
      ? await env.DB.prepare(
          "SELECT metadata, role FROM tenant_users WHERE tenant_id = ? AND principal_id = ? AND status = 'active' LIMIT 1"
        )
          .bind(session.tenantId, session.principalId)
          .first<{ metadata?: string; role?: string }>()
          .catch(() => null)
      : null;
    let membershipMeta: unknown = null;
    try {
      membershipMeta = membershipRow?.metadata ? JSON.parse(membershipRow.metadata) : null;
    } catch {
      membershipMeta = null;
    }
    const memberRole = membershipRow?.role ?? session.role;
    const teamIds = membershipTeamIds(membershipMeta);
    const organization =
      ORG_SCOPE_ROLES.has(String(memberRole).toLowerCase()) ||
      (isRecord(membershipMeta) && membershipMeta.org_visibility === true);
    const scopeAccess: WorkScopeAccess = { personal: true, teamIds, organization };

    const scopePermitted =
      requestedScope.scope === "personal" ||
      (requestedScope.scope === "team" &&
        typeof requestedScope.teamId === "string" &&
        teamIds.includes(requestedScope.teamId)) ||
      (requestedScope.scope === "organization" && organization);
    if (!scopePermitted) {
      return result(403, { error: "WORK_SCOPE_DENIED", scopeAccess });
    }

    const projectionGet = async (path: string): Promise<ProjectionCanvasResult> =>
      jsonResult(
        await routeProjectionRequest(
          new Request(`${CANVAS_INTERNAL_ORIGIN}/api/v1/projections${path}`, {
            method: "GET",
            headers,
          }),
          env,
          context
        )
      );

    const attempt = async (
      viewPath: string | undefined,
      projectionId: string | undefined
    ): Promise<ProjectionCanvasResult> => {
      const profileQuery = new URLSearchParams();
      if (viewPath) profileQuery.set("view", viewPath);
      if (projectionId) profileQuery.set("projection", projectionId);
      const profileSuffix = profileQuery.size ? `?${profileQuery}` : "";
      const tProfile = Date.now();
      const profileResult = await projectionGet(`/profile${profileSuffix}`);
      const profileMs = Date.now() - tProfile;
      if (profileResult.status !== 200) return profileResult;

      const profile = unwrapProfile(profileResult.body);
      const view = profile?.selectedView ?? null;
      if (
        !profile ||
        profile.status !== "configured" ||
        !profile.projectionId ||
        !view?.path
      ) {
        return result(200, {
          profile: profileResult.body,
          payload: null,
          activeContext: null,
          activeContextState: "not_requested",
        });
      }

      const composeQuery = new URLSearchParams({ view: view.path });
      if (projectionId) composeQuery.set("projection", projectionId);
      const composePromise = projectionGet(
        `/compose/${encodeURIComponent(profile.projectionId)}?${composeQuery}`
      );

      const activeEntityId = profile.dimensions?.activeEntityId ?? null;
      const contextPromise = activeEntityId
        ? this.fetchActiveContext(
            {
              projection: { projectionId: profile.projectionId, viewId: view.id },
              selection: { entityId: activeEntityId, entityType: view.entity },
              requestedScopes: ["entity", "evidence", "capabilities"],
              relationshipDepth: 1,
              returnState: {
                route: `/workspace/work/${profile.projectionId}/${view.path}`,
                projectionId: profile.projectionId,
                selectionId: activeEntityId,
                ownerId: activeEntityId,
              },
            },
            session,
            headers
          )
        : Promise.resolve(null);

      const tCompose = Date.now();
      const [composeResult, contextResponse] = await Promise.all([
        composePromise,
        contextPromise,
      ]);
      const composeMs = Date.now() - tCompose;
      if (composeResult.status !== 200) return composeResult;

      let activeContext: unknown = null;
      let activeContextState: "available" | "not_requested" | "unavailable" =
        "not_requested";
      if (contextResponse) {
        activeContextState = contextResponse.ok ? "available" : "unavailable";
        activeContext = contextResponse.ok
          ? await contextResponse.json().catch(() => null)
          : null;
      }

      const timings = {
        sessionMs: base.sessionMs,
        authorityMs: base.authorityMs,
        profileMs,
        composeMs,
        totalMs: Date.now() - base.startedAt,
      };
      console.log(
        JSON.stringify({
          tag: "canvas_rpc",
          op: "canvas",
          correlationId: base.correlationId ?? null,
          tenantId: session.tenantId,
          projectionId: profile.projectionId ?? null,
          timings,
        })
      );
      const withProposals = mergePendingProposals(
        composeResult.body,
        await pendingGovernedProposals(env, session.tenantId)
      );
      const scopedPayload =
        requestedScope.scope === "personal"
          ? withProposals
          : applyWorkScope(withProposals, requestedScope, session.principalId);
      const navigationSummary = navigationSummaryFromWorkbench(
        isRecord(scopedPayload) && isRecord(scopedPayload.workbench)
          ? (scopedPayload.workbench as Record<string, unknown>)
          : null
      );
      return result(200, {
        profile: profileResult.body,
        payload: scopedPayload,
        activeContext,
        activeContextState,
        navigationSummary,
        activeScope: requestedScope.scope,
        activeTeamId: requestedScope.scope === "team" ? requestedScope.teamId : undefined,
        scopeAccess,
        meta: { transport: "canvas-rpc", timings, correlationId: base.correlationId ?? null },
      });
    };

    const primary = await attempt(requestedViewPath, requestedProjectionId);
    // My Work entry: no asserted projection and an unconfigured profile lands
    // on the Personal projection — same fallback the loader applies.
    if (!requestedProjectionId && primary.status === 200) {
      const body = primary.body;
      if (isRecord(body) && body.payload === null) {
        const profile = unwrapProfile(body.profile);
        if (!profile || profile.status !== "configured") {
          return attempt("dashboard", "personal");
        }
      }
    }
    return primary;
  }
}

/** Shared verified read boundary for both Worker RPC and authenticated HTTP. */
export function queryProjectionCanvas(
  input: ProjectionCanvasQuery,
  env: Env,
  ctx: ExecutionContext
): Promise<ProjectionCanvasResult> {
  return new ProjectionCanvasService(env, ctx).query(input);
}

/** Existing Cloudflare RPC contract remains unchanged. */
export class ProjectionCanvas extends WorkerEntrypoint<Env> {
  query(input: ProjectionCanvasQuery): Promise<ProjectionCanvasResult> {
    return queryProjectionCanvas(input, this.env, this.ctx);
  }
}
