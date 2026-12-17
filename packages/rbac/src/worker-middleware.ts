import { checkPermission } from "./engine";
import type { PermissionCheck } from "./types";

export interface WorkerEnv {
  DB: D1Database;
  [key: string]: any;
}

export interface UserContext {
  user_id: string;
  tenant_id: string;
  [key: string]: any;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function extractUserContext(request: Request): UserContext | null {
  const userId = request.headers.get("x-user-id");
  const tenantId = request.headers.get("x-tenant-id");

  if (!userId || !tenantId) return null;
  if (!UUID_RE.test(userId) || !UUID_RE.test(tenantId)) return null;

  return { user_id: userId, tenant_id: tenantId };
}

export async function requirePermission(
  request: Request,
  db: D1Database,
  permission: string
): Promise<{ allowed: boolean; reason?: string; user?: UserContext }> {
  const userContext = extractUserContext(request);

  if (!userContext) {
    return { allowed: false, reason: "User or tenant information missing from request headers" };
  }

  const check: PermissionCheck = {
    user_id: userContext.user_id,
    tenant_id: userContext.tenant_id,
    permission,
  };

  try {
    const result = await checkPermission(db, check);
    return { ...result, user: userContext };
  } catch (error) {
    console.error("Permission check error:", error);
    return { allowed: false, reason: "Permission check failed" };
  }
}

export function withPermission<Env extends WorkerEnv>(
  permission: string,
  handler: (request: Request, env: Env, user: UserContext) => Promise<Response>
) {
  return async (request: Request, env: Env): Promise<Response> => {
    const result = await requirePermission(request, env.DB, permission);

    if (!result.allowed) {
      return new Response(
        JSON.stringify({ error: "Forbidden", message: result.reason || "Permission denied" }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
    }

    return handler(request, env, result.user!);
  };
}

export function withAllPermissions<Env extends WorkerEnv>(
  permissions: string[],
  handler: (request: Request, env: Env, user: UserContext) => Promise<Response>
) {
  return async (request: Request, env: Env): Promise<Response> => {
    const userContext = extractUserContext(request);

    if (!userContext) {
      return new Response(
        JSON.stringify({ error: "Unauthorized", message: "User or tenant information missing" }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    }

    for (const permission of permissions) {
      const result = await requirePermission(request, env.DB, permission);
      if (!result.allowed) {
        return new Response(
          JSON.stringify({
            error: "Forbidden",
            message: result.reason || `Missing permission: ${permission}`,
          }),
          { status: 403, headers: { "Content-Type": "application/json" } }
        );
      }
    }

    return handler(request, env, userContext);
  };
}

export function withAnyPermission<Env extends WorkerEnv>(
  permissions: string[],
  handler: (request: Request, env: Env, user: UserContext) => Promise<Response>
) {
  return async (request: Request, env: Env): Promise<Response> => {
    const userContext = extractUserContext(request);

    if (!userContext) {
      return new Response(
        JSON.stringify({ error: "Unauthorized", message: "User or tenant information missing" }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    }

    let hasAny = false;
    for (const permission of permissions) {
      const result = await requirePermission(request, env.DB, permission);
      if (result.allowed) {
        hasAny = true;
        break;
      }
    }

    if (!hasAny) {
      return new Response(
        JSON.stringify({
          error: "Forbidden",
          message: `Missing any of required permissions: ${permissions.join(", ")}`,
        }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
    }

    return handler(request, env, userContext);
  };
}
