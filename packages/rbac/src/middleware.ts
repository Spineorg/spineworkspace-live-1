import { checkPermission } from "./engine";
import type { PermissionCheck } from "./types";

export function createPermissionMiddleware(db: D1Database) {
  return async function requirePermission(
    user_id: string,
    tenant_id: string,
    permission: string,
    resource_id?: string
  ): Promise<{ allowed: boolean; reason?: string }> {
    const check: PermissionCheck = {
      user_id,
      tenant_id,
      permission,
      resource_id,
    };

    const result = await checkPermission(db, check);

    if (!result.allowed) {
      throw new Error(result.reason || "Permission denied");
    }

    return result;
  };
}
