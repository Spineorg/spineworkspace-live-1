/**
 * @spineworkspace/service-projection
 * Projection assembly runtime worker service.
 */

import type { ContextFrame } from "@spineworkspace/context";
import { DOMAIN_WORKBENCH_MAP, type WorkbenchDomain } from "@spineworkspace/workbenches";

import { buildContextBundle, type ContextBundleRequest } from "./context-bundle";
import { routeProjectionState } from "./invalidation-routes";

export interface Env {
  ENVIRONMENT?: string;
  SERVICE_NAME?: string;
  DB?: D1Database;
  /** Internal service assertion for the projection state surface. */
  PROJECTION_ASSERTION_SECRET?: string | { get(): Promise<string> };
}

export function assembleProjection(frame: ContextFrame) {
  const domainSpec = DOMAIN_WORKBENCH_MAP[frame.domain as WorkbenchDomain];
  return {
    frame,
    title: domainSpec?.title ?? `${frame.domain} Workbench`,
    domain: frame.domain,
    spec: domainSpec ?? null,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Invalidation / freshness / queued-execution eligibility. Internal only —
    // the module fails closed when the service assertion is not configured.
    const stateResponse = await routeProjectionState(request, env);
    if (stateResponse) return stateResponse;

    // Health check
    if (url.pathname === "/health" || url.pathname === "/") {
      return new Response(
        JSON.stringify({
          status: "healthy",
          service: env.SERVICE_NAME ?? "projection",
          environment: env.ENVIRONMENT ?? "production",
          domains: Object.keys(DOMAIN_WORKBENCH_MAP),
          timestamp: new Date().toISOString(),
        }),
        {
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    // List domains
    if (url.pathname === "/domains" && request.method === "GET") {
      return new Response(
        JSON.stringify({
          domains: Object.keys(DOMAIN_WORKBENCH_MAP).map((key) => ({
            key,
            title: DOMAIN_WORKBENCH_MAP[key as WorkbenchDomain]?.title,
          })),
        }),
        {
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    // Authoritative Context Bundle assembly (shared across Platform, Agentic Home, MCP, Workbench)
    if (url.pathname === "/context-bundle" && request.method === "POST") {
      try {
        const body = (await request.json()) as Partial<ContextBundleRequest>;
        if (!body?.tenantId || !body?.workspaceId || !body?.domain) {
          return new Response(
            JSON.stringify({
              error: "tenantId, workspaceId, and domain are required to assemble a Context Bundle",
            }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          );
        }
        const bundle = buildContextBundle({
          tenantId: body.tenantId,
          workspaceId: body.workspaceId,
          domain: body.domain,
          actorId: body.actorId,
          workId: body.workId,
          sourceVersion: body.sourceVersion,
          freshnessSlaSeconds: body.freshnessSlaSeconds,
          entities: body.entities,
          dependencies: body.dependencies,
        });
        return new Response(JSON.stringify({ ok: true, bundle }), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          },
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return new Response(
          JSON.stringify({ error: "Failed to assemble Context Bundle", details: message }),
          { status: 500, headers: { "Content-Type": "application/json" } }
        );
      }
    }

    // Assemble projection
    if (url.pathname === "/assemble" && request.method === "POST") {
      try {
        const body = (await request.json()) as { frame: ContextFrame };
        if (!body || !body.frame) {
          return new Response(
            JSON.stringify({ error: "Missing frame in request body" }),
            { status: 400, headers: { "Content-Type": "application/json" } }
          );
        }
        const projection = assembleProjection(body.frame);
        return new Response(
          JSON.stringify({ success: true, projection }),
          { headers: { "Content-Type": "application/json" } }
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return new Response(
          JSON.stringify({ error: "Failed to assemble projection", details: message }),
          { status: 500, headers: { "Content-Type": "application/json" } }
        );
      }
    }

    // Direct domain projection resolver
    const match = url.pathname.match(/^\/domain\/([a-zA-Z0-9_-]+)/);
    if (match && request.method === "GET") {
      const domainKey = match[1] as WorkbenchDomain;
      const domainSpec = DOMAIN_WORKBENCH_MAP[domainKey];
      if (!domainSpec) {
        return new Response(
          JSON.stringify({ error: `Domain not found: ${domainKey}` }),
          { status: 404, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({ domain: domainKey, spec: domainSpec }),
        { headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ error: "Not Found", path: url.pathname }),
      { status: 404, headers: { "Content-Type": "application/json" } }
    );
  },
};
