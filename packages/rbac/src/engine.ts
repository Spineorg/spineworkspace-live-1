import type {
  Role,
  CreateRole,
  UpdateRole,
  AssignRole,
  UserWithRoles,
  PermissionCheck,
  PermissionCheckResult,
} from "./types";
import { DEFAULT_PERMISSIONS, ROLE_DESCRIPTIONS } from "./types";

// ============================================================================
// Permission Matching Logic
// ============================================================================

export function matchesPermission(userPermission: string, requiredPermission: string): boolean {
  if (userPermission === requiredPermission) return true;
  if (userPermission === "*:*") return true;

  const [userResource, userOperation] = userPermission.split(":");
  const [reqResource, reqOperation] = requiredPermission.split(":");

  if (userResource === reqResource && userOperation === "*") return true;
  if (userResource === "*" && userOperation === reqOperation) return true;

  return false;
}

export function hasPermission(userPermissions: string[], requiredPermission: string): boolean {
  return userPermissions.some((perm) => matchesPermission(perm, requiredPermission));
}

export function hasAllPermissions(
  userPermissions: string[],
  requiredPermissions: string[]
): boolean {
  return requiredPermissions.every((req) => hasPermission(userPermissions, req));
}

export function hasAnyPermission(
  userPermissions: string[],
  requiredPermissions: string[]
): boolean {
  return requiredPermissions.some((req) => hasPermission(userPermissions, req));
}

// ============================================================================
// Role CRUD Operations (D1)
// ============================================================================

export async function listRoles(db: D1Database | null, tenant_id?: string): Promise<Role[]> {
  if (!db) {
    return Object.keys(DEFAULT_PERMISSIONS).map((name) => ({
      id: `sys-role-${name.toLowerCase()}`,
      tenant_id: null,
      name,
      description: ROLE_DESCRIPTIONS[name as keyof typeof ROLE_DESCRIPTIONS] || null,
      permissions: [...DEFAULT_PERMISSIONS[name as keyof typeof DEFAULT_PERMISSIONS]],
      is_system_role: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })) as Role[];
  }

  let rows: any[];
  if (tenant_id) {
    const result = await db
      .prepare(
        `SELECT * FROM roles WHERE tenant_id = ? OR is_system_role = 1
         ORDER BY is_system_role DESC, name`
      )
      .bind(tenant_id)
      .all();
    rows = result.results;
  } else {
    const result = await db
      .prepare(`SELECT * FROM roles WHERE is_system_role = 1 ORDER BY name`)
      .all();
    rows = result.results;
  }

  return rows.map(rowToRole);
}

export async function getRole(db: D1Database | null, role_id: string): Promise<Role | null> {
  if (!db) return null;
  const row = await db.prepare(`SELECT * FROM roles WHERE id = ?`).bind(role_id).first();
  return row ? rowToRole(row) : null;
}

export async function getRoleByName(
  db: D1Database | null,
  name: string,
  tenant_id?: string
): Promise<Role | null> {
  if (!db) return null;

  let row: any;
  if (tenant_id) {
    row = await db
      .prepare(`SELECT * FROM roles WHERE name = ? AND (tenant_id = ? OR is_system_role = 1)`)
      .bind(name, tenant_id)
      .first();
  } else {
    row = await db
      .prepare(`SELECT * FROM roles WHERE name = ? AND is_system_role = 1`)
      .bind(name)
      .first();
  }

  return row ? rowToRole(row) : null;
}

export async function createRole(db: D1Database, role: CreateRole): Promise<Role> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO roles (id, tenant_id, name, description, permissions, is_system_role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      role.tenant_id || null,
      role.name,
      role.description || null,
      JSON.stringify(role.permissions),
      role.is_system_role ? 1 : 0,
      now,
      now
    )
    .run();

  return {
    id,
    tenant_id: role.tenant_id || null,
    name: role.name,
    description: role.description || null,
    permissions: [...role.permissions],
    is_system_role: role.is_system_role,
    created_at: now,
    updated_at: now,
  };
}

export async function updateRole(
  db: D1Database,
  role_id: string,
  updates: UpdateRole
): Promise<Role | null> {
  const existing = await getRole(db, role_id);
  if (!existing || existing.is_system_role) return null;

  const now = new Date().toISOString();
  const name = updates.name ?? existing.name;
  const description = updates.description ?? existing.description;
  const permissions = updates.permissions ?? existing.permissions;

  await db
    .prepare(
      `UPDATE roles SET name = ?, description = ?, permissions = ?, updated_at = ?
       WHERE id = ? AND is_system_role = 0`
    )
    .bind(name, description, JSON.stringify(permissions), now, role_id)
    .run();

  return { ...existing, name, description, permissions: [...permissions], updated_at: now };
}

export async function deleteRole(db: D1Database, role_id: string): Promise<boolean> {
  const assigned = await db
    .prepare(`SELECT COUNT(*) as cnt FROM user_role_assignments WHERE role_id = ?`)
    .bind(role_id)
    .first<{ cnt: number }>();

  if (assigned && assigned.cnt > 0) {
    throw new Error("Cannot delete role that is assigned to users");
  }

  const result = await db
    .prepare(`DELETE FROM roles WHERE id = ? AND is_system_role = 0`)
    .bind(role_id)
    .run();

  return (result.meta?.changes ?? 0) > 0;
}

// ============================================================================
// User Role Assignments (D1)
// ============================================================================

export async function getUserWithRoles(
  db: D1Database | null,
  user_id?: string,
  tenant_id?: string
): Promise<UserWithRoles | null> {
  if (!user_id || !tenant_id) {
    return {
      user_id: user_id || "unknown",
      tenant_id: tenant_id || "unknown",
      roles: [],
      permissions: [],
    };
  }

  if (!db) {
    // No DB — resolve from the simple role column on tenant_users (JWT-level role)
    return { user_id, tenant_id, roles: [], permissions: [] };
  }

  const rows = await db
    .prepare(
      `SELECT r.* FROM roles r
       INNER JOIN user_role_assignments ura ON ura.role_id = r.id
       WHERE ura.user_id = ? AND ura.tenant_id = ?`
    )
    .bind(user_id, tenant_id)
    .all();

  const roles = rows.results.map(rowToRole);

  // If no explicit assignments, fall back to the role column on tenant_users
  if (roles.length === 0) {
    const userRow = await db
      .prepare(
        `SELECT role FROM tenant_users WHERE tenant_id = ? AND (principal_id = ? OR id = ?)`
      )
      .bind(tenant_id, user_id, user_id)
      .first<{ role: string }>();

    if (userRow?.role) {
      const defaultPerms = DEFAULT_PERMISSIONS[userRow.role as keyof typeof DEFAULT_PERMISSIONS];
      if (defaultPerms) {
        return {
          user_id,
          tenant_id,
          roles: [
            {
              id: `sys-role-${userRow.role.toLowerCase()}`,
              tenant_id: null,
              name: userRow.role,
              description: null,
              permissions: [...defaultPerms],
              is_system_role: true,
            },
          ],
          permissions: [...defaultPerms],
        };
      }
    }
    return { user_id, tenant_id, roles: [], permissions: [] };
  }

  const permissionSet = new Set<string>();
  for (const role of roles) {
    for (const permission of role.permissions) {
      permissionSet.add(permission);
    }
  }

  return { user_id, tenant_id, roles, permissions: Array.from(permissionSet) };
}

export async function assignRole(
  db: D1Database,
  assignment: AssignRole,
  tenant_id: string
): Promise<void> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT OR IGNORE INTO user_role_assignments (id, user_id, tenant_id, role_id, assigned_by, assigned_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      assignment.user_id,
      tenant_id,
      assignment.role_id,
      assignment.assigned_by || null,
      new Date().toISOString()
    )
    .run();
}

export async function revokeRole(db: D1Database, user_id: string, role_id: string): Promise<void> {
  await db
    .prepare(`DELETE FROM user_role_assignments WHERE user_id = ? AND role_id = ?`)
    .bind(user_id, role_id)
    .run();
}

export async function getUsersByRole(
  db: D1Database,
  role_id: string,
  tenant_id: string
): Promise<string[]> {
  const rows = await db
    .prepare(`SELECT user_id FROM user_role_assignments WHERE role_id = ? AND tenant_id = ?`)
    .bind(role_id, tenant_id)
    .all();

  return rows.results.map((r: any) => r.user_id);
}

// ============================================================================
// Permission Checks (D1)
// ============================================================================

export async function checkPermission(
  db: D1Database | null,
  check: PermissionCheck
): Promise<PermissionCheckResult> {
  const userWithRoles = await getUserWithRoles(db, check.user_id, check.tenant_id);

  if (!userWithRoles) {
    return { allowed: false, reason: "User not found or not part of tenant" };
  }

  if (userWithRoles.permissions.length === 0 && userWithRoles.roles.length === 0) {
    return { allowed: false, reason: "User has no roles assigned" };
  }

  const allowed = hasPermission(userWithRoles.permissions, check.permission);

  if (allowed) {
    const matchedRole = userWithRoles.roles.find((role) =>
      hasPermission(role.permissions, check.permission)
    );
    return { allowed: true, matched_role: matchedRole?.name };
  }

  return { allowed: false, reason: `Missing required permission: ${check.permission}` };
}

export async function checkAllPermissions(
  db: D1Database | null,
  user_id: string,
  tenant_id: string,
  permissions: string[]
): Promise<PermissionCheckResult> {
  const userWithRoles = await getUserWithRoles(db, user_id, tenant_id);
  if (!userWithRoles) return { allowed: false, reason: "User not found" };

  const allowed = hasAllPermissions(userWithRoles.permissions, permissions);
  if (!allowed) {
    const missing = permissions.filter((perm) => !hasPermission(userWithRoles.permissions, perm));
    return { allowed: false, reason: `Missing required permissions: ${missing.join(", ")}` };
  }

  return { allowed: true };
}

export async function checkAnyPermission(
  db: D1Database | null,
  user_id: string,
  tenant_id: string,
  permissions: string[]
): Promise<PermissionCheckResult> {
  const userWithRoles = await getUserWithRoles(db, user_id, tenant_id);
  if (!userWithRoles) return { allowed: false, reason: "User not found" };

  const allowed = hasAnyPermission(userWithRoles.permissions, permissions);
  if (!allowed) {
    return {
      allowed: false,
      reason: `Missing any of required permissions: ${permissions.join(", ")}`,
    };
  }

  return { allowed: true };
}

// ============================================================================
// Seeding (D1)
// ============================================================================

export async function seedDefaultRoles(db: D1Database): Promise<void> {
  for (const [roleName, permissions] of Object.entries(DEFAULT_PERMISSIONS)) {
    const description = ROLE_DESCRIPTIONS[roleName as keyof typeof ROLE_DESCRIPTIONS];
    const id = `sys-role-${roleName.toLowerCase()}`;

    await db
      .prepare(
        `INSERT OR REPLACE INTO roles (id, tenant_id, name, description, permissions, is_system_role, created_at, updated_at)
         VALUES (?, NULL, ?, ?, ?, 1, datetime('now'), datetime('now'))`
      )
      .bind(id, roleName, description, JSON.stringify(permissions))
      .run();
  }
}

// ============================================================================
// Helpers
// ============================================================================

function rowToRole(row: any): Role {
  let permissions: string[] = [];
  try {
    permissions =
      typeof row.permissions === "string" ? JSON.parse(row.permissions) : row.permissions || [];
  } catch {
    permissions = [];
  }

  return {
    id: row.id,
    tenant_id: row.tenant_id || null,
    name: row.name,
    description: row.description || null,
    permissions,
    is_system_role: Boolean(row.is_system_role),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
