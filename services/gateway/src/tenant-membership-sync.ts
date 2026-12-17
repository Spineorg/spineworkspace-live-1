import { SQL_ACTIVE_MEMBERSHIP_TENANT } from "./active-tenant";
/**
 * Runtime membership projection for any verified tenant.
 *
 * Identity (Descope tenants claim) is the membership authority.
 * D1 `tenants` / `tenant_users` is a projection, not a YAML tenant list.
 * Customer Zero is not a special case — same path as every other tenant.
 *
 * Existing memberships retain their durable role, lifecycle and preferences;
 * a session claim cannot replace that authority or rebind it by email.
 * Persistence is many-to-many: one principal, many tenants, independent roles.
 * Fail closed when a required projection write does not land.
 */

import {
  SQL_TENANT_PRINCIPAL_MATCH,
  tenantMembershipRowId,
} from "@spineworkspace/types";

export interface MembershipSyncDb {
  prepare(sql: string): {
    bind(...args: unknown[]): {
      run(): Promise<{ meta?: { changes?: number } }>;
      first<T = Record<string, unknown>>(): Promise<T | null>;
    };
  };
}

export type MembershipSyncResult =
  | {
      ok: true;
      skipped: true;
    }
  | {
      ok: true;
      skipped?: false;
      tenantId: string;
      principalId: string;
      membershipId: string;
      role: "owner" | "admin" | "member";
    }
  | {
      ok: false;
      code: "MEMBERSHIP_SYNC_FAILED" | "MEMBERSHIP_INACTIVE" | "MEMBERSHIP_PRINCIPAL_MISMATCH";
      message: string;
    };

function roleFromClaims(roles?: readonly string[]): "owner" | "admin" | "member" {
  if (roles?.some((r) => r === "owner" || r === "org:owner")) return "owner";
  if (roles?.some((r) => r === "admin" || r === "org:admin")) return "admin";
  return "member";
}

/**
 * Ensure the verified membership exists in the edge store.
 * Does not grant a tenant. Does not invent Customer Zero.
 * Returns an explicit result; callers must not continue as if the
 * projection succeeded when `ok` is false.
 */
export async function ensureVerifiedTenantMembership(
  env: { DB?: MembershipSyncDb },
  input: {
    tenantId?: string | null;
    principalId: string;
    email?: string;
    roles?: readonly string[];
  }
): Promise<MembershipSyncResult> {
  const tenantId = input.tenantId?.trim();
  const principalId = input.principalId?.trim();
  if (!tenantId || !principalId) return { ok: true, skipped: true };
  if (!env.DB) {
    return { ok: false, code: "MEMBERSHIP_SYNC_FAILED", message: "membership_store_unavailable" };
  }

  const now = new Date().toISOString();
  const email = input.email?.trim() || `${principalId}@no-email.invalid`;
  const displayName = email.split("@")[0] || principalId;
  const role = roleFromClaims(input.roles);
  const metadata = JSON.stringify({ membership_source: "verified_identity" });
  const membershipId = tenantMembershipRowId(tenantId, principalId);

  try {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO tenants (id, name, slug, plan, status, settings, metadata, created_at, updated_at)
       VALUES (?, ?, ?, 'free', 'active', '{}', '{}', ?, ?)`
    )
      .bind(tenantId, tenantId, tenantId, now, now)
      .run();

    const tenant = await env.DB.prepare("SELECT status FROM tenants WHERE id = ?").bind(tenantId).first<{ status: string }>();
    if (tenant?.status !== "active") return { ok: false, code: "MEMBERSHIP_INACTIVE", message: "tenant_inactive" };

    const byPrincipal = await env.DB.prepare(
      `SELECT id, principal_id, status FROM tenant_users WHERE ${SQL_TENANT_PRINCIPAL_MATCH}`
    )
      .bind(tenantId, principalId, principalId)
      .first<{ id?: string; principal_id?: string | null; status?: string }>();

    if (byPrincipal?.id) {
      if (byPrincipal.principal_id && byPrincipal.principal_id !== principalId) {
        return { ok: false, code: "MEMBERSHIP_PRINCIPAL_MISMATCH", message: "membership_principal_mismatch" };
      }
      if (byPrincipal.status !== "active") return { ok: false, code: "MEMBERSHIP_INACTIVE", message: "membership_inactive" };
      // Merge on the current SQL value so a concurrent work-profile update is
      // preserved. Role and status belong to the durable membership lifecycle.
      await env.DB.prepare(
        `UPDATE tenant_users
            SET principal_id = ?, email = ?,
                metadata = json_set(
                  CASE WHEN json_valid(metadata)
                    THEN CASE WHEN json_type(metadata) = 'object' THEN metadata ELSE '{}' END
                    ELSE '{}' END,
                  '$.membership_source', 'verified_identity'),
                updated_at = ?
          WHERE id = ? AND tenant_id = ? AND status = 'active' AND ${SQL_ACTIVE_MEMBERSHIP_TENANT}
            AND (principal_id = ? OR principal_id IS NULL)`
      )
        .bind(principalId, email, now, byPrincipal.id, tenantId, principalId)
        .run();
    } else {
      // The strict predicate must not turn a legacy row-id collision into a
      // new grant. Preserve the explicit mismatch denial before any INSERT.
      const collision = await env.DB.prepare(
        `SELECT principal_id FROM tenant_users
          WHERE tenant_id = ? AND id = ? AND principal_id IS NOT NULL
            AND principal_id <> '' AND principal_id <> ?`
      )
        .bind(tenantId, principalId, principalId)
        .first<{ principal_id?: string }>();
      if (collision?.principal_id) {
        return { ok: false, code: "MEMBERSHIP_PRINCIPAL_MISMATCH", message: "membership_principal_mismatch" };
      }

      const byEmail = await env.DB.prepare(
        `SELECT id FROM tenant_users WHERE tenant_id = ? AND lower(email) = lower(?)`
      )
        .bind(tenantId, email)
        .first<{ id?: string }>();

      if (byEmail?.id) {
        // Email is mutable contact data, not a principal-linking credential.
        return { ok: false, code: "MEMBERSHIP_PRINCIPAL_MISMATCH", message: "membership_principal_mismatch" };
      } else {
        await env.DB.prepare(
          `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, 'active', ?, ?, ? WHERE EXISTS (SELECT 1 FROM tenants WHERE id = ? AND status = 'active')`
        )
          .bind(membershipId, tenantId, principalId, email, displayName, role, metadata, now, now, tenantId)
          .run();
      }
    }

    const persisted = await env.DB.prepare(
      `SELECT id, role FROM tenant_users WHERE ${SQL_TENANT_PRINCIPAL_MATCH} AND status = 'active' AND ${SQL_ACTIVE_MEMBERSHIP_TENANT}`
    )
      .bind(tenantId, principalId, principalId)
      .first<{ id?: string; role?: string }>();

    if (!persisted?.id) {
      return { ok: false, code: "MEMBERSHIP_SYNC_FAILED", message: "membership_row_missing_after_write" };
    }

    return {
      ok: true,
      tenantId,
      principalId,
      membershipId: persisted.id,
      role: (persisted.role as "owner" | "admin" | "member") || role,
    };
  } catch (err) {
    console.error("[tenant-membership-sync] failed:", err, { tenantId });
    return {
      ok: false,
      code: "MEMBERSHIP_SYNC_FAILED",
      message: err instanceof Error ? err.message : "membership_write_failed",
    };
  }
}
