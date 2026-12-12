import { assembleContinuity } from "./continuity-assembler";
import { resolveMemoryReadAuthority } from "./memory-read-authority";

export interface MemoryReadEnv {
  DB?: D1Database;
}

/** Private service-binding capability: fixed read route, no session writes. */
export async function handleMemoryRead(request: Request, env: MemoryReadEnv): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" || url.pathname !== "/v1/continuity/assemble")
    return Response.json({ error: "memory_read_route_not_found" }, { status: 404 });
  const tenantId = request.headers.get("x-tenant-id")?.trim();
  const userId = request.headers.get("x-user-id")?.trim();
  if (!tenantId || !userId)
    return Response.json({ error: "memory_principal_required" }, { status: 401 });
  const authority = resolveMemoryReadAuthority(
    { tenantId, userId },
    {
      userId: url.searchParams.get("user_id") ?? undefined,
      role: url.searchParams.get("role") ?? undefined,
      scopes: url.searchParams.get("scopes") ?? undefined,
    }
  );
  if (!authority.ok) return Response.json({ error: authority.error }, { status: authority.status });
  if (!env.DB) return Response.json({ error: "memory_storage_unavailable" }, { status: 503 });
  const limit = Number(url.searchParams.get("limit") ?? "25");
  if (!Number.isInteger(limit) || limit < 1 || limit > 200)
    return Response.json({ error: "invalid_memory_limit" }, { status: 400 });
  try {
    const assembly = await assembleContinuity(
      env.DB,
      {
        tenantId: authority.tenantId,
        userId: authority.userId,
        scopes: authority.scopes,
        allowTenantRoleFallback: false,
        limit,
      },
      { readOnly: true }
    );
    return Response.json(assembly);
  } catch {
    return Response.json({ error: "memory_read_unavailable" }, { status: 503 });
  }
}
