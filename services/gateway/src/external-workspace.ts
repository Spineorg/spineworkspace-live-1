import { SQL_ACTIVE_MEMBERSHIP_TENANT } from "./active-tenant";
/**
 * First-org onboarding for a principal with no verified membership yet.
 * The tenant id is derived from the authenticated principal, never from the
 * request body, and never from a default tenant constant.
 *
 * Provisioning atomically writes: tenants → tenant_spine_config → tenant_users
 * (owner) → workspaces (primary). Conflicts on the same owned record are idempotent;
 * unrelated uniqueness failures abort the batch. The owner membership is verified after the writes:
 * `INSERT OR IGNORE` silently skips a row that violates NOT NULL (live test D1
 * `tenant_users.name` is NOT NULL), which previously left an orphan tenant and
 * a user stuck in onboarding.
 *
 * Membership is many-to-many. `id` is the membership row; `principal_id` is the
 * person. First-org minting runs only when the principal has zero memberships.
 */

import { tenantMembershipRowId } from "@spineworkspace/types";

const SQL_PRINCIPAL_MATCH = "(principal_id = ? OR (id = ? AND COALESCE(principal_id, '') = ''))";

export const CUSTOMER_ZERO_TENANT_ID = "iw-customer-zero";

export interface WorkspaceStatement {
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<{ meta?: { changes?: number } }>;
}
export interface WorkspaceDb {
  prepare(sql: string): { bind(...args: unknown[]): WorkspaceStatement };
  batch?(statements: WorkspaceStatement[]): Promise<unknown[]>;
}

/** Exact principal identity is hashed; case, punctuation and long IDs stay distinct. */
export async function externalWorkspaceTenantId(userId: string): Promise<string> {
  if (!userId.trim()) throw new Error("onboarding_principal_required");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(userId));
  return `tenant-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Primary workspace id for a tenant. Deterministic so the provisioning write
 * is idempotent. Same rule for every tenant, including Customer Zero.
 */
export function externalPrimaryWorkspaceId(tenantId: string): string {
  return `ws-${tenantId}`;
}

export async function listPrincipalMemberships(
  db: WorkspaceDb,
  userId: string
): Promise<Array<{ tenantId: string; role: string }>> {
  const result = await db
    .prepare(
      `SELECT tenant_id, role FROM tenant_users
        WHERE ${SQL_PRINCIPAL_MATCH} AND status = 'active' AND ${SQL_ACTIVE_MEMBERSHIP_TENANT}`
    )
    .bind(userId, userId)
    .all<{ tenant_id?: string; role?: string }>();
  const seen = new Set<string>();
  const memberships: Array<{ tenantId: string; role: string }> = [];
  for (const row of result.results ?? []) {
    if (!row.tenant_id || seen.has(row.tenant_id)) continue;
    seen.add(row.tenant_id);
    memberships.push({ tenantId: row.tenant_id, role: row.role || "member" });
  }
  return memberships;
}

export async function findExternalWorkspace(
  db: WorkspaceDb,
  userId: string
): Promise<{ tenantId: string; role: string } | null> {
  const memberships = await listPrincipalMemberships(db, userId);
  if (memberships.length !== 1) return null;
  return memberships[0];
}

/**
 * Resolve the primary `workspaces` row for a tenant.
 */
export async function findTenantPrimaryWorkspaceId(
  db: WorkspaceDb,
  tenantId: string
): Promise<string | null> {
  if (!tenantId) return null;
  try {
    const row = await db
      .prepare("SELECT id FROM workspaces WHERE tenant_id = ? ORDER BY created_at ASC LIMIT 1")
      .bind(tenantId)
      .first<{ id?: string }>();
    return row?.id || null;
  } catch {
    return null;
  }
}

export async function ensurePrimaryWorkspace(
  db: WorkspaceDb,
  tenantId: string,
  now: string
): Promise<string> {
  const existing = await findTenantPrimaryWorkspaceId(db, tenantId);
  if (existing) return existing;
  const workspaceId = externalPrimaryWorkspaceId(tenantId);
  await db
    .prepare(
      `INSERT OR IGNORE INTO workspaces (id, tenant_id, name, type, settings, created_at, updated_at)
       VALUES (?, ?, 'Primary', 'production', ?, ?, ?)`
    )
    .bind(workspaceId, tenantId, JSON.stringify({ provisioned_by: "onboarding" }), now, now)
    .run();
  const confirmed = await findTenantPrimaryWorkspaceId(db, tenantId);
  if (!confirmed) throw new Error("onboarding_workspace_not_created");
  return confirmed;
}

export async function provisionExternalWorkspace(
  db: WorkspaceDb,
  input: { userId: string; email: string; name?: string }
): Promise<{ tenantId: string; workspaceId: string; created: boolean; role: string }> {
  const now = new Date().toISOString();
  const memberships = await listPrincipalMemberships(db, input.userId);
  if (memberships.length > 1) throw new Error("onboarding_membership_ambiguous");
  if (memberships.length === 1) {
    const { tenantId, role } = memberships[0];
    const workspaceId = await ensurePrimaryWorkspace(db, tenantId, now);
    return { tenantId, workspaceId, created: false, role };
  }
  const existingMembership = await db.prepare(`SELECT id FROM tenant_users WHERE ${SQL_PRINCIPAL_MATCH} LIMIT 1`).bind(input.userId, input.userId).first();
  if (existingMembership) throw new Error("onboarding_membership_inactive");
  if (!db.batch) throw new Error("onboarding_transaction_unavailable");
  const tenantId = await externalWorkspaceTenantId(input.userId);
  const workspaceId = externalPrimaryWorkspaceId(tenantId);
  const email = input.email || `${input.userId}@no-email.invalid`;
  const name = input.name || email.split("@")[0] || input.userId;
  const reserved = await db
    .prepare("SELECT metadata FROM tenants WHERE id = ?")
    .bind(tenantId)
    .first<{ metadata: string }>();
  if (reserved) {
    let owner: unknown;
    try {
      owner = JSON.parse(reserved.metadata).onboarding_principal_id;
    } catch {
      /* invalid reservation */
    }
    if (owner !== input.userId) throw new Error("onboarding_tenant_conflict");
  }
  const owned =
    "FROM tenants WHERE id = ? AND status = 'active' AND json_extract(metadata, '$.onboarding_principal_id') = ?";
  // D1 batch executes these writes transactionally. Every child write also checks
  // the durable reservation, including when another request won the insert race.
  await db.batch([
    db
      .prepare(
        `INSERT INTO tenants (id, name, slug, plan, status, metadata, created_at, updated_at)
      VALUES (?, ?, ?, 'free', 'active', ?, ?, ?) ON CONFLICT(id) DO NOTHING`
      )
      .bind(
        tenantId,
        name,
        tenantId,
        JSON.stringify({ onboarding_principal_id: input.userId }),
        now,
        now
      ),
    db
      .prepare(
        `INSERT INTO tenant_spine_config (tenant_id, domains, industry, schema_version, subscription_tier, created_at, updated_at)
      SELECT ?, '[]', 'unknown', '1', 'free', ?, ? ${owned} ON CONFLICT(tenant_id) DO NOTHING`
      )
      .bind(tenantId, now, now, tenantId, input.userId),
    db
      .prepare(
        `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, 'owner', 'active', ?, ? ${owned} ON CONFLICT(tenant_id, principal_id) DO NOTHING`
      )
      .bind(
        tenantMembershipRowId(tenantId, input.userId),
        tenantId,
        input.userId,
        email,
        name,
        now,
        now,
        tenantId,
        input.userId
      ),
    db
      .prepare(
        `INSERT INTO workspaces (id, tenant_id, name, type, settings, created_at, updated_at)
      SELECT ?, ?, 'Primary', 'production', ?, ?, ? ${owned}
      AND NOT EXISTS (SELECT 1 FROM workspaces WHERE tenant_id = ?)`
      )
      .bind(
        workspaceId,
        tenantId,
        JSON.stringify({ provisioned_by: "onboarding" }),
        now,
        now,
        tenantId,
        input.userId,
        tenantId
      ),
  ]);
  const membership = await db
    .prepare(
      `SELECT tenant_id, role FROM tenant_users WHERE tenant_id = ? AND ${SQL_PRINCIPAL_MATCH} AND status = 'active' AND ${SQL_ACTIVE_MEMBERSHIP_TENANT}`
    )
    .bind(tenantId, input.userId, input.userId)
    .first<{ tenant_id: string; role: string }>();
  if (membership?.tenant_id !== tenantId) throw new Error("onboarding_membership_not_created");
  const confirmedWorkspace = await findTenantPrimaryWorkspaceId(db, tenantId);
  if (!confirmedWorkspace) throw new Error("onboarding_workspace_not_created");
  // Older context readers use this alias. It is a compatibility field, not a grant.
  try {
    await db
      .prepare("UPDATE tenants SET tenant_id = ? WHERE id = ? AND tenant_id IS NULL")
      .bind(tenantId, tenantId)
      .run();
  } catch {
    /* optional legacy column */
  }
  return {
    tenantId,
    workspaceId: confirmedWorkspace,
    created: !reserved,
    role: membership.role || "member",
  };
}
