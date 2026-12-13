/** Authenticated HTTP counterparts of private Web Worker bindings. */
import { z } from "zod";
import type { Env } from "./index";
import { findTenantPrimaryWorkspaceId } from "./external-workspace";
import { queryProjectionCanvas } from "./projection-canvas";
import { resolveRequestAuthority } from "./request-authority";

const CANVAS_PATH = "/api/v1/workspace/canvas";
const MEMORY_PREFIX = "/api/v1/workspace/memory-review/";
const MAX_BODY_BYTES = 64 * 1024;
const optionalText = z.string().min(1).max(2048).optional();
const canvasSchema = z.object({
  op: z.enum(["projections", "context", "canvas"]),
  path: z.string().max(2048).startsWith("/").optional(),
  body: z.unknown().optional(),
  canvas: z.object({
    viewPath: optionalText,
    projectionId: optionalText,
    scope: z.object({
      scope: z.enum(["personal", "team", "organization"]),
      teamId: optionalText,
    }).optional(),
  }).optional(),
});
const decisionSchema = z.object({
  memory_id: z.string().min(1).max(200),
  decision: z.enum(["approve", "reject"]),
  reason: z.string().max(4000).optional(),
  content_hash: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
});

function json(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}
class RequestError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

/** Count actual bytes, including chunked bodies, before parsing bounded JSON. */
async function readJson(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json")
    throw new RequestError(415, "json_required");
  if (!request.body) throw new RequestError(400, "invalid_request");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RequestError(413, "request_too_large");
      }
      chunks.push(value);
    }
    const buffer = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(buffer));
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, "invalid_request");
  } finally { reader.releaseLock(); }
}

function authorization(request: Request): string | null {
  const match = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
}

/** An explicit invalid Origin cannot be replaced by a friendlier hint. */
function appOrigin(request: Request, env: Env): string | null {
  const value = request.headers.get("origin") ?? request.headers.get("x-request-origin");
  if (!value) return null;
  try {
    const parsed = new URL(value);
    const local = env.ENVIRONMENT !== "production" && ["localhost", "127.0.0.1"].includes(parsed.hostname);
    return parsed.origin === value && !parsed.username && !parsed.password &&
      (parsed.protocol === "https:" || (local && parsed.protocol === "http:")) ? value : null;
  } catch { return null; }
}

/** Null means this is not one of the two explicitly supported HTTP surfaces. */
export async function routeWorkspaceHttp(request: Request, env: Env, ctx: ExecutionContext): Promise<Response | null> {
  const url = new URL(request.url);
  const canvas = url.pathname === CANVAS_PATH;
  const memory = url.pathname.startsWith(MEMORY_PREFIX);
  if (!canvas && !memory) return null;
  const operation = memory ? url.pathname.slice(MEMORY_PREFIX.length) : "";
  if (memory && !["pending", "approved", "decision"].includes(operation))
    return json({ error: "workspace_route_not_found" }, 404);
  const method = canvas || operation === "decision" ? "POST" : "GET";
  if (request.method !== method) return json({ error: "method_not_allowed" }, 405, { allow: method });

  // Cookie presence, CF Access, service secrets and internal headers are not
  // credentials for these public endpoints. Only the verified user bearer is.
  const bearer = authorization(request);
  if (!bearer) return json({ error: "authentication_required" }, 401);
  const tenantHint = request.headers.get("x-tenant-id")?.trim();
  if (tenantHint && tenantHint.length > 200) return json({ error: "invalid_tenant_selection" }, 400);
  try {
    if (canvas) {
      const origin = appOrigin(request, env);
      if (!origin) return json({ error: "canvas_origin_required" }, 403);
      const parsed = canvasSchema.safeParse(await readJson(request));
      if (!parsed.success) return json({ error: "invalid_canvas_query" }, 400);
      // Whitelisted payload cannot override any credential or authority field.
      const result = await queryProjectionCanvas({
        ...parsed.data,
        bearerToken: bearer,
        requestedTenantId: tenantHint,
        requestOrigin: origin,
        correlationId: request.headers.get("x-correlation-id") ?? undefined,
      }, env, ctx);
      return json(result, result.status);
    }

    // Reconstruct the request so no alternate credential/trust header reaches
    // authority resolution. Membership and role come from the existing store.
    const authority = await resolveRequestAuthority(new Request(request.url, {
      headers: { authorization: `Bearer ${bearer}`, ...(tenantHint ? { "x-tenant-id": tenantHint } : {}) },
    }), env);
    if (!authority.ok) return json({ error: authority.code }, authority.status);
    if (!authority.tenantId) return json({ error: "tenant_selection_required" }, 403);
    // Match the existing Web resolveCapabilityActor boundary: no review surface
    // is available without a real workspace owned by the selected membership.
    const workspace = await findTenantPrimaryWorkspaceId(env.DB, authority.tenantId);
    if (!workspace) return json({ error: "workspace_unresolved" }, 403);
    if (!env.PIPELINE_MEMORY_REVIEW) return json({ error: "memory_review_unavailable" }, 503);

    let body: string | undefined;
    if (operation === "decision") {
      const parsed = decisionSchema.safeParse(await readJson(request));
      if (!parsed.success) return json({ error: "invalid_memory_decision" }, 400);
      body = JSON.stringify({ ...parsed.data, reviewer_id: authority.userId });
    }
    const target = new URL(`https://pipeline.internal/v1/memory/promotion/${operation}`);
    if (operation === "approved") {
      for (const key of ["entity_id", "limit"]) {
        const value = url.searchParams.get(key);
        if (value !== null) target.searchParams.set(key, value);
      }
    }
    const upstream = await env.PIPELINE_MEMORY_REVIEW.fetch(new Request(target, {
      method,
      headers: { "x-tenant-id": authority.tenantId, "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(12000),
    }));
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.code }, error.status);
    return json({ error: canvas ? "canvas_unavailable" : "memory_review_unavailable" }, 503);
  }
}
