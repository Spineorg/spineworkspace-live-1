/**
 * Projection state routes — internal only.
 *
 * These routes are the projection plane's write and read surface for
 * invalidation and freshness. They are never reachable from a browser: every
 * request must carry the service assertion, and an unconfigured assertion
 * secret fails closed rather than opening the surface.
 *
 * Nothing here writes canonical truth. The only writer of truth is the
 * canonical write boundary in services/spine.
 */

import {
  ProjectionInvalidationCoordinator,
  evaluateQueuedExecutionEligibility,
  type ProjectionDescriptor,
  type QueuedExecutionCandidate,
} from "@spineworkspace/projection-engine";
import type {
  ProjectionInvalidationEvent,
  ProjectionLineage,
} from "@spineworkspace/projection-contracts";

import {
  D1ProjectionStateStore,
  ProjectionStateStoreUnavailableError,
} from "./projection-state-store";

export const PROJECTION_ASSERTION_HEADER = "x-iw-projection-assertion";

export interface ProjectionRouteEnv {
  DB?: D1Database;
  PROJECTION_ASSERTION_SECRET?: string | { get(): Promise<string> };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fail(code: string, message: string, status: number): Response {
  return json({ success: false, error: code, message }, status);
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

async function resolveSecret(raw: unknown): Promise<string> {
  if (typeof raw === "string") return raw;
  if (raw && typeof (raw as { get?: unknown }).get === "function") {
    return (raw as { get(): Promise<string> }).get();
  }
  return "";
}

async function authorize(request: Request, env: ProjectionRouteEnv): Promise<Response | null> {
  const secret = await resolveSecret(env.PROJECTION_ASSERTION_SECRET);
  if (!secret) {
    return fail(
      "projection_assertion_not_configured",
      "PROJECTION_ASSERTION_SECRET is not bound; the projection state surface is closed",
      503
    );
  }
  const presented = request.headers.get(PROJECTION_ASSERTION_HEADER) ?? "";
  if (!presented || !constantTimeEqual(presented, secret)) {
    return fail(
      "projection_assertion_invalid",
      "a valid service assertion is required for projection state operations",
      401
    );
  }
  return null;
}

function coordinatorFor(env: ProjectionRouteEnv): ProjectionInvalidationCoordinator | Response {
  if (!env.DB) {
    return fail(
      "projection_state_store_unavailable",
      "no D1 binding is configured for projection state",
      503
    );
  }
  return new ProjectionInvalidationCoordinator(new D1ProjectionStateStore(env.DB));
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function parseDescriptor(body: unknown): ProjectionDescriptor | string {
  if (!body || typeof body !== "object") return "request body must be an object";
  const input = body as Record<string, unknown>;
  if (typeof input.projectionId !== "string" || !input.projectionId) {
    return "projectionId is required";
  }
  if (typeof input.tenantId !== "string" || !input.tenantId) return "tenantId is required";
  if (input.workspaceId !== null && input.workspaceId !== undefined && typeof input.workspaceId !== "string") {
    return "workspaceId must be a string or null";
  }
  if (input.entityIds !== undefined && !isStringArray(input.entityIds)) {
    return "entityIds must be an array of strings";
  }
  if (input.entityTypes !== undefined && !isStringArray(input.entityTypes)) {
    return "entityTypes must be an array of strings";
  }
  if (input.ttlMs !== null && input.ttlMs !== undefined && typeof input.ttlMs !== "number") {
    return "ttlMs must be a number or null";
  }
  return {
    projectionId: input.projectionId,
    tenantId: input.tenantId,
    workspaceId: (input.workspaceId as string | null | undefined) ?? null,
    entityIds: (input.entityIds as string[] | undefined) ?? [],
    entityTypes: (input.entityTypes as string[] | undefined) ?? [],
    ttlMs: (input.ttlMs as number | null | undefined) ?? null,
  };
}

function parseInvalidationEvent(body: unknown): ProjectionInvalidationEvent | string {
  if (!body || typeof body !== "object") return "request body must be an object";
  const input = body as Record<string, unknown>;
  if (typeof input.tenantId !== "string" || !input.tenantId) return "tenantId is required";
  if (typeof input.cause !== "string" || !input.cause) return "cause is required";
  if (typeof input.traceId !== "string" || !input.traceId) return "traceId is required";
  return {
    eventId:
      typeof input.eventId === "string" && input.eventId
        ? input.eventId
        : `inv_${crypto.randomUUID()}`,
    tenantId: input.tenantId,
    cause: input.cause as ProjectionInvalidationEvent["cause"],
    occurredAt:
      typeof input.occurredAt === "string" && input.occurredAt
        ? input.occurredAt
        : new Date().toISOString(),
    traceId: input.traceId,
    ...(typeof input.workspaceId === "string" ? { workspaceId: input.workspaceId } : {}),
    ...(typeof input.entityType === "string" ? { entityType: input.entityType } : {}),
    ...(typeof input.entityId === "string" ? { entityId: input.entityId } : {}),
    ...(typeof input.canonicalId === "string" ? { canonicalId: input.canonicalId } : {}),
    ...(typeof input.entityVersion === "number" ? { entityVersion: input.entityVersion } : {}),
    ...(typeof input.mappingVersionId === "string"
      ? { mappingVersionId: input.mappingVersionId }
      : {}),
    ...(input.lineage && typeof input.lineage === "object"
      ? { lineage: input.lineage as ProjectionLineage }
      : {}),
  };
}

function parseCandidates(body: unknown): QueuedExecutionCandidate[] | string {
  if (!body || typeof body !== "object") return "request body must be an object";
  const input = body as Record<string, unknown>;
  if (!Array.isArray(input.candidates)) return "candidates must be an array";
  const candidates: QueuedExecutionCandidate[] = [];
  for (const entry of input.candidates) {
    if (!entry || typeof entry !== "object") return "each candidate must be an object";
    const candidate = entry as Record<string, unknown>;
    if (typeof candidate.executionId !== "string" || !candidate.executionId) {
      return "candidate.executionId is required";
    }
    if (typeof candidate.tenantId !== "string" || !candidate.tenantId) {
      return "candidate.tenantId is required";
    }
    if (!isStringArray(candidate.projectionIds)) {
      return "candidate.projectionIds must be an array of strings";
    }
    candidates.push({
      executionId: candidate.executionId,
      tenantId: candidate.tenantId,
      workspaceId:
        typeof candidate.workspaceId === "string" ? candidate.workspaceId : null,
      entityIds: isStringArray(candidate.entityIds) ? candidate.entityIds : [],
      projectionIds: candidate.projectionIds,
      planHash: typeof candidate.planHash === "string" ? candidate.planHash : "",
      queuedAt: typeof candidate.queuedAt === "string" ? candidate.queuedAt : "",
    });
  }
  return candidates;
}

/**
 * Handle a projection state request. Returns null when the path is not one of
 * this module's routes, so the caller can fall through to its own routing.
 */
export async function routeProjectionState(
  request: Request,
  env: ProjectionRouteEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  const isStatePath =
    path === "/v1/projections/register" ||
    path === "/v1/projections/invalidate" ||
    path === "/v1/projections/stale" ||
    path === "/v1/projections/execution-eligibility" ||
    /^\/v1\/projections\/[^/]+\/(freshness|refresh)$/.test(path);
  if (!isStatePath) return null;

  const denied = await authorize(request, env);
  if (denied) return denied;

  const coordinator = coordinatorFor(env);
  if (coordinator instanceof Response) return coordinator;

  try {
    if (path === "/v1/projections/register" && request.method === "POST") {
      const descriptor = parseDescriptor(await request.json().catch(() => null));
      if (typeof descriptor === "string") return fail("invalid_request", descriptor, 400);
      const record = await coordinator.register(descriptor);
      return json({ success: true, projection: record });
    }

    if (path === "/v1/projections/invalidate" && request.method === "POST") {
      const event = parseInvalidationEvent(await request.json().catch(() => null));
      if (typeof event === "string") return fail("invalid_request", event, 400);
      const outcome = await coordinator.invalidate(event);
      return json({ success: true, invalidation: outcome });
    }

    if (path === "/v1/projections/stale" && request.method === "GET") {
      const tenantId = url.searchParams.get("tenantId");
      if (!tenantId) return fail("invalid_request", "tenantId query parameter is required", 400);
      const stale = await coordinator.listStale(tenantId);
      return json({ success: true, tenantId, stale, count: stale.length });
    }

    if (path === "/v1/projections/execution-eligibility" && request.method === "POST") {
      const candidates = parseCandidates(await request.json().catch(() => null));
      if (typeof candidates === "string") return fail("invalid_request", candidates, 400);
      const decisions = await evaluateQueuedExecutionEligibility(coordinator, candidates);
      return json({ success: true, decisions });
    }

    const match = /^\/v1\/projections\/([^/]+)\/(freshness|refresh)$/.exec(path);
    if (match) {
      const projectionId = decodeURIComponent(match[1]);
      const action = match[2];

      if (action === "freshness" && request.method === "GET") {
        const freshness = await coordinator.freshness(projectionId);
        return json({ success: true, projectionId, freshness });
      }

      if (action === "refresh" && request.method === "POST") {
        const body = (await request.json().catch(() => null)) as
          | { composedAt?: unknown; lineage?: unknown }
          | null;
        if (!body || typeof body.composedAt !== "string" || !body.composedAt) {
          return fail("invalid_request", "composedAt is required", 400);
        }
        const record = await coordinator.markRefreshed(projectionId, {
          composedAt: body.composedAt,
          lineage:
            body.lineage && typeof body.lineage === "object"
              ? (body.lineage as ProjectionLineage)
              : null,
        });
        if (!record) {
          return fail(
            "projection_not_registered",
            `projection ${projectionId} is not registered; register it before recording a refresh`,
            404
          );
        }
        const freshness = await coordinator.freshness(projectionId);
        return json({ success: true, projectionId, freshness });
      }
    }

    return fail("method_not_allowed", `${request.method} is not supported on ${path}`, 405);
  } catch (error) {
    if (error instanceof ProjectionStateStoreUnavailableError) {
      return fail("projection_state_store_unavailable", error.message, 503);
    }
    return fail(
      "projection_state_failed",
      error instanceof Error ? error.message : String(error),
      500
    );
  }
}
