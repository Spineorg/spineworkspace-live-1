/**
 * Gateway read of continuity runs.
 * The tenant is the one already resolved for the request. A client-supplied
 * tenant header or query is not forwarded.
 */

export interface ContinuityRunFetcher {
  fetch(request: Request): Promise<Response>;
}

export async function proxyContinuityRunRead(
  request: Request,
  env: { PIPELINE?: ContinuityRunFetcher },
  tenantId: string
): Promise<Response> {
  if (!tenantId) {
    return Response.json({ error: "tenant_required" }, { status: 401 });
  }
  if (!env.PIPELINE) {
    return Response.json({ error: "continuity_store_unavailable" }, { status: 503 });
  }
  const url = new URL(request.url);
  url.pathname = "/v1/continuity-runs";
  url.search = "";
  const headers = new Headers();
  headers.set("x-tenant-id", tenantId);
  headers.set("cf-worker", "spineworkspace-gateway");
  return env.PIPELINE.fetch(new Request(url.toString(), { method: "GET", headers }));
}
