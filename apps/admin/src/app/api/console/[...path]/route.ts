/**
 * The operator API.
 *
 * One entry point, default-deny. Authority is resolved before the path is even
 * matched, so an unauthenticated caller cannot enumerate which console paths
 * exist: every unauthenticated request gets the same 401 regardless of path.
 *
 * A customer administrator reaching this route resolves to no operator grant
 * and receives 403 — the route is not protected by a menu, a layout or a
 * client-side check.
 */

import { denialResponse, requireScope, resolveOperator } from "@spineworkspace/operator-auth/authority";
import {
  createSupportSession,
  revokeSupportSession,
  type SupportAccessScope,
} from "@spineworkspace/operator-auth/support-access";
import { loadIncidentTrace } from "@/lib/surfaces/incident-trace";
import { SURFACE_BY_ID } from "@/lib/surfaces/registry";
import {
  buildAdminMonitorRuntimeSnapshot,
  PLATFORM_RUNTIME_CONTRACT_VERSION,
  SPINE_MARKETPLACE_REPO_URL,
} from "@/lib/estate/monitor-runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ path?: string[] }>;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function authorizationHeader(request: Request): string | undefined {
  const value = request.headers.get("authorization");
  return value && value.trim() ? value : undefined;
}

async function handleGet(request: Request, segments: string[]): Promise<Response> {
  const resolution = await resolveOperator(request);
  if (!resolution.ok) return denialResponse(resolution);

  const { actor, support } = resolution;
  const authorization = authorizationHeader(request);

  // ── Session ───────────────────────────────────────────────────────────────
  if (segments.length === 1 && segments[0] === "session") {
    return json({
      ok: true,
      actor: {
        userId: actor.userId,
        email: actor.email ?? null,
        name: actor.name ?? null,
        role: actor.role,
        scopes: actor.scopes,
        method: actor.method,
        issuer: actor.issuer,
      },
      support,
    });
  }

  // ── Runtime & Monitor Sync ────────────────────────────────────────────────
  if (segments.length === 1 && segments[0] === "runtime") {
    const denial = requireScope(resolution, "estate:read");
    if (denial) return denialResponse(denial);
    return json(await buildAdminMonitorRuntimeSnapshot());
  }

  // ── Incident trace ────────────────────────────────────────────────────────
  if (segments.length === 2 && segments[0] === "incidents") {
    const denial = requireScope(resolution, "estate:read");
    if (denial) return denialResponse(denial);
    const trace = await loadIncidentTrace(segments[1]);
    return json({ ok: true, trace });
  }

  // ── Surface ───────────────────────────────────────────────────────────────
  const surfaceId = segments.join("/");
  const surface = SURFACE_BY_ID.get(surfaceId);
  if (!surface) {
    return json({ ok: false, code: "NOT_FOUND", message: "No such console surface." }, 404);
  }

  const denial = requireScope(resolution, surface.scope);
  if (denial) return denialResponse(denial);

  const payload = await surface.load({ actor, support, authorization });
  return json({ ok: true, surface: payload });
}

async function handlePost(request: Request, segments: string[]): Promise<Response> {
  const resolution = await resolveOperator(request);
  if (!resolution.ok) return denialResponse(resolution);

  if (segments.length === 1 && segments[0] === "support-access") {
    const denial = requireScope(resolution, "support:grant");
    if (denial) return denialResponse(denial);

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return json({ ok: false, code: "INVALID_BODY", message: "A JSON body is required." }, 400);
    }

    const tenantId = typeof body.tenantId === "string" ? body.tenantId : "";
    const reason = typeof body.reason === "string" ? body.reason : "";
    const scope: SupportAccessScope = body.scope === "content" ? "content" : "metadata";
    const ttlMinutes = typeof body.ttlMinutes === "number" ? body.ttlMinutes : 30;

    // Content access is a separate authority from the ability to open a grant.
    if (scope === "content") {
      const contentDenial = requireScope(resolution, "support:content");
      if (contentDenial) {
        return json(
          {
            ok: false,
            code: "CONTENT_SCOPE_REQUIRED",
            message:
              "A content-scoped support grant requires the support:content scope. Metadata access is available without it.",
          },
          403
        );
      }
    }

    const result = await createSupportSession({
      operatorUserId: resolution.actor.userId,
      operatorRole: resolution.actor.role,
      tenantId,
      reason,
      scope,
      grantedBy: resolution.actor.userId,
      ttlMinutes,
    });

    if (!result.ok) {
      return json({ ok: false, code: result.code, message: result.detail }, result.code === "invalid" ? 400 : 503);
    }
    return json({ ok: true, session: result.session }, 201);
  }

  return json({ ok: false, code: "NOT_FOUND", message: "No such console action." }, 404);
}

async function handleDelete(request: Request, segments: string[]): Promise<Response> {
  const resolution = await resolveOperator(request);
  if (!resolution.ok) return denialResponse(resolution);

  if (segments.length === 2 && segments[0] === "support-access") {
    const denial = requireScope(resolution, "support:grant");
    if (denial) return denialResponse(denial);
    const result = await revokeSupportSession(segments[1], resolution.actor.userId);
    if (!result.ok) {
      return json({ ok: false, code: "REVOKE_FAILED", message: result.detail }, 400);
    }
    return json({ ok: true });
  }

  return json({ ok: false, code: "NOT_FOUND", message: "No such console action." }, 404);
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const { path } = await context.params;
  return handleGet(request, path ?? []);
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  const { path } = await context.params;
  return handlePost(request, path ?? []);
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  const { path } = await context.params;
  return handleDelete(request, path ?? []);
}
