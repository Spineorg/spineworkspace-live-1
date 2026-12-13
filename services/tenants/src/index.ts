/**
 * Tenants Service
 *
 * Multi-tenant context resolution, tenant CRUD, invitation system,
 * SSO configuration, and tenant management API for SpineWorkspace.
 *
 * Storage: D1 (spineworkspace-spine-cache) for tenants, tenant_users, workspaces.
 * New credentials remain with the managed connection owner; legacy reads are scoped.
 */

import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { resolveTenantContext, getPlanLimits, getTenantBySlug, normalizeTenantPlan } from "./context";
import type { Env } from "./context";
import type { Plan, WorkspaceType } from "./types";
import { correlationIdFrom, resolveAuthority, writeMembershipAudit } from "./authority";
import { handleInvitationEntry } from "./invitation-entry";
import { handleMembershipRecovery } from "./membership-recovery";
import { handleAccessGrants } from "./access-grants";
import { handleApiKeyManagement, handleApiKeyRead } from "./api-keys";
import { registryReviews } from "./registry-review";
import { handleDomainRoles } from "./domain-roles";
import { decideContinuityAccess } from "./continuity-access";
import { effectiveConsentScopes, isConsentEffective } from "./consent";
import { workspaceConfiguration } from "./workspace-configuration";
import { controlConsole } from "./control-console";
import { legacyConnectors } from "./legacy-connectors";
import { readBoundedTenantBody, resolveBoundTenantAuthority } from "./tenant-route-authority";
import type { ContinuityAccessRequest } from "@spineworkspace/types";

const app = new Hono<{ Bindings: Env }>();

/** Hex SHA-256, for evidence that must identify a secret without storing it. */
async function sha256Hex(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Roles that may change tenant membership. Resolved from the membership row. */
const MEMBERSHIP_ADMIN_ROLES = new Set(["owner", "admin"]);

async function authorizeTenantRoute(
  c: Context<{ Bindings: Env }>,
  tenantId: string,
  write = false,
): Promise<Response | null> {
  c.header("Cache-Control", "private, no-store");
  const authority = await resolveBoundTenantAuthority(c.req.raw, c.env, tenantId);
  if (!authority.ok) {
    return c.json({ error: authority.code, message: authority.message }, authority.status);
  }
  if (write && !MEMBERSHIP_ADMIN_ROLES.has(authority.role.toLowerCase())) {
    return c.json({ error: "admin_membership_required", message: "Shared tenant settings require owner or admin membership" }, 403);
  }
  return null;
}

async function tenantObjectBody(request: Request): Promise<
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: string; status: 400 | 413 }
> {
  try {
    const text = await readBoundedTenantBody(request);
    if (text === null) return { ok: false, error: "Request exceeds 16 KiB", status: 413 };
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, error: "A JSON object is required", status: 400 };
    }
    return { ok: true, value: value as Record<string, unknown> };
  } catch {
    return { ok: false, error: "Invalid JSON", status: 400 };
  }
}

// Tenant settings and metadata may contain provider/SSO credentials. Neither
// is part of the member-readable tenant identity response, including on PATCH.
const TENANT_PUBLIC_COLUMNS = "id, name, slug, plan, status, created_at, updated_at";

async function verifiedTenantPlan(env: Env, tenantId: string): Promise<Plan | null> {
  const row = await env.DB.prepare("SELECT plan FROM tenants WHERE id = ?")
    .bind(tenantId).first<{ plan: string }>();
  if (!row) return null;
  return normalizeTenantPlan(row.plan);
}

function publicSsoConfiguration(value: unknown): Record<string, string | boolean> {
  const source = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  const result: Record<string, string | boolean> = { enabled: source.enabled === true };
  for (const key of ["provider", "domain", "client_id", "issuer_url", "metadata_url", "configured_at"]) {
    if (typeof source[key] === "string") result[key] = source[key];
  }
  if (typeof source.enforce === "boolean") result.enforce = source.enforce;
  if (typeof source.client_secret === "string" && source.client_secret) result.client_secret = "********";
  return result;
}

/** Consent decisions this service records. */
const CONSENT_DECISIONS = new Set(["granted", "denied", "revoked"]);

// CORS middleware
app.use("*", cors());

app.route("/v1/tenants/:tenantId/workspaces/:workspaceId/configuration", workspaceConfiguration);
app.route("/internal/control-console", controlConsole);
app.route("/internal/registry-reviews", registryReviews);
app.all("/internal/domain-roles", (c) => handleDomainRoles(c.req.raw, c.env));
app.all("/internal/domain-roles/:memberId", (c) => handleDomainRoles(c.req.raw, c.env));
app.all("/internal/api-keys", (c) => handleApiKeyManagement(c.req.raw, c.env));
app.all("/internal/api-keys/*", (c) => handleApiKeyManagement(c.req.raw, c.env));
app.all("/internal/key-access/*", (c) => handleApiKeyRead(c.req.raw, c.env));
app.all("/internal/access-grants", (c) => handleAccessGrants(c.req.raw, c.env));
app.all("/internal/access-grants/*", (c) => handleAccessGrants(c.req.raw, c.env));
app.route("/v1/connectors", legacyConnectors);

// Health check
app.get("/health", (c) => {
  return c.json({ status: "ok", service: "tenants", version: "2.0", storage: "d1" });
});

// ============================================================================
// TENANT CONTEXT RESOLUTION
// ============================================================================

/**
 * GET /context
 * Get tenant context for current request
 */
app.get("/context", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const authority = await resolveBoundTenantAuthority(c.req.raw, c.env, c.req.header("x-tenant-id"));
  if (!authority.ok) return c.json({ error: authority.code, message: authority.message }, authority.status);
  try {
    // Workspace headers are selection hints too. Require an actual workspace
    // owned by the verified tenant; never return the legacy "default" sentinel.
    const requestedWorkspace = c.req.header("x-workspace-id");
    const workspace = requestedWorkspace
      ? await c.env.DB.prepare("SELECT id FROM workspaces WHERE tenant_id = ? AND id = ?")
        .bind(authority.tenantId, requestedWorkspace).first<{ id: string }>()
      : await c.env.DB.prepare("SELECT id FROM workspaces WHERE tenant_id = ? ORDER BY created_at, id LIMIT 1")
        .bind(authority.tenantId).first<{ id: string }>();
    if (!workspace) return c.json({ error: "workspace_not_available" }, 403);
    const scoped = new Request(c.req.url, { headers: {
      "x-tenant-id": authority.tenantId, "x-workspace-id": workspace.id,
    } });
    const context = await resolveTenantContext(scoped, c.env);
    return c.json({
      tenantId: authority.tenantId, workspaceId: workspace.id,
      plan: context.plan, limits: context.limits,
      features: Array.isArray(context.features) ? context.features.filter((value) => typeof value === "string") : [],
    });
  } catch {
    return c.json({ error: "tenant_context_unavailable" }, 503);
  }
});

/**
 * GET /resolve/:slug
 * Resolve tenant ID from slug (for subdomain routing)
 */
app.get("/resolve/:slug", async (c) => {
  const slug = c.req.param("slug");

  try {
    const tenantId = await getTenantBySlug(slug, c.env);

    if (!tenantId) {
      return c.json({ error: "Tenant not found" }, 404);
    }

    return c.json({ tenant_id: tenantId, slug });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * GET /limits/:plan
 * Get plan limits for a specific plan
 */
app.get("/limits/:plan", (c) => {
  const plan = c.req.param("plan") as Plan;
  const validPlans = ["personal", "team", "org", "enterprise"];

  if (!validPlans.includes(plan)) {
    return c.json({ error: "Invalid plan" }, 400);
  }

  const limits = getPlanLimits(plan);
  return c.json({ plan, limits });
});

// ============================================================================
// TENANT CRUD (D1)
// ============================================================================

/** Legacy creation cannot bind a supplied email to the authenticated principal. */
app.post("/v1/tenants", (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({
    error: "tenant_creation_unsupported",
    message: "Use the authenticated Gateway workspace provisioning endpoint to create or enter your workspace.",
    endpoint: "/api/v1/onboarding/workspace",
  }, 410);
});

/**
 * GET /v1/tenants/:tenantId
 * Get tenant identity details; credentials and arbitrary configuration stay private.
 */
app.get("/v1/tenants/:tenantId", async (c) => {
  const tenantId = c.req.param("tenantId");
  const denied = await authorizeTenantRoute(c, tenantId);
  if (denied) return denied;

  try {
    const tenant = await c.env.DB.prepare(`SELECT ${TENANT_PUBLIC_COLUMNS} FROM tenants WHERE id = ?`)
      .bind(tenantId)
      .first();

    if (!tenant) {
      return c.json({ error: "Tenant not found" }, 404);
    }

    return c.json({ tenant });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * PATCH /v1/tenants/:tenantId
 * Update tenant settings (self-service)
 */
app.patch("/v1/tenants/:tenantId", async (c) => {
  const tenantId = c.req.param("tenantId");
  const denied = await authorizeTenantRoute(c, tenantId, true);
  if (denied) return denied;
  const parsed = await tenantObjectBody(c.req.raw);
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  const body = parsed.value;

  const allowedFields = ["name", "settings", "metadata"];
  const setClauses: string[] = [];
  const values: unknown[] = [];

  for (const [key, value] of Object.entries(body)) {
    if (allowedFields.includes(key)) {
      if (key === "name" && (typeof value !== "string" || !value.trim())) {
        return c.json({ error: "name must be a nonempty string" }, 400);
      }
      if ((key === "settings" || key === "metadata") &&
          (!value || typeof value !== "object" || Array.isArray(value))) {
        return c.json({ error: `${key} must be an object` }, 400);
      }
      setClauses.push(`${key} = ?`);
      values.push(key === "settings" || key === "metadata" ? JSON.stringify(value) : value);
    }
  }

  if (setClauses.length === 0) {
    return c.json({ error: "No valid fields to update" }, 400);
  }

  setClauses.push(`updated_at = ?`);
  values.push(new Date().toISOString());
  values.push(tenantId);

  try {
    const result = await c.env.DB.prepare(`UPDATE tenants SET ${setClauses.join(", ")} WHERE id = ?`)
      .bind(...values)
      .run();

    const updated = await c.env.DB.prepare(`SELECT ${TENANT_PUBLIC_COLUMNS} FROM tenants WHERE id = ?`)
      .bind(tenantId)
      .first();

    if (!updated || result.meta.changes === 0) return c.json({ error: "Tenant not found" }, 404);
    if (result.meta.changes !== 1) return c.json({ error: "tenant_update_unverified" }, 503);

    return c.json({ success: true, tenant: updated });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

// ============================================================================
// WORKSPACE MANAGEMENT (D1)
// ============================================================================

/**
 * GET /v1/tenants/:tenantId/workspaces
 * List workspaces for a tenant
 */
app.get("/v1/tenants/:tenantId/workspaces", async (c) => {
  const tenantId = c.req.param("tenantId");
  const denied = await authorizeTenantRoute(c, tenantId);
  if (denied) return denied;

  try {
    const { results } = await c.env.DB.prepare(
      `SELECT * FROM workspaces WHERE tenant_id = ? ORDER BY created_at DESC`
    )
      .bind(tenantId)
      .all();

    return c.json({ workspaces: results });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * GET /v1/tenants/:tenantId/onboarding
 * Read the tenant's durable onboarding state (canon: server-side, tenant-scoped,
 * resumable). Stored in tenants.metadata.onboarding — governance domain, not Spine.
 */
app.get("/v1/tenants/:tenantId/onboarding", async (c) => {
  const tenantId = c.req.param("tenantId");
  const denied = await authorizeTenantRoute(c, tenantId);
  if (denied) return denied;

  try {
    const tenant = await c.env.DB.prepare(`SELECT metadata FROM tenants WHERE id = ?`)
      .bind(tenantId)
      .first<{ metadata: string | null }>();

    if (!tenant) return c.json({ error: "Tenant not found" }, 404);

    let onboarding: unknown = null;
    if (tenant.metadata) {
      try {
        const parsed = JSON.parse(tenant.metadata);
        onboarding = parsed.onboarding ?? null;
      } catch {
        onboarding = null;
      }
    }

    return c.json({ tenantId, onboarding });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * PUT /v1/tenants/:tenantId/onboarding
 * Persist onboarding progress: { steps: {...}, completed: boolean, profile: {...} }.
 * The step model is owned by the client flow (lib/onboarding); the service only
 * validates the envelope and stores it durably.
 */
app.put("/v1/tenants/:tenantId/onboarding", async (c) => {
  const tenantId = c.req.param("tenantId");
  const denied = await authorizeTenantRoute(c, tenantId, true);
  if (denied) return denied;
  const parsed = await tenantObjectBody(c.req.raw);
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  const body = parsed.value;

  const { steps, completed = false, profile } = body ?? {};
  if (typeof steps !== "object" || steps === null || Array.isArray(steps)) {
    return c.json({ error: "steps object is required" }, 400);
  }
  if (typeof completed !== "boolean") {
    return c.json({ error: "completed must be a boolean" }, 400);
  }

  const now = new Date().toISOString();

  try {
    const tenant = await c.env.DB.prepare(`SELECT metadata FROM tenants WHERE id = ?`)
      .bind(tenantId)
      .first<{ metadata: string | null }>();

    if (!tenant) return c.json({ error: "Tenant not found" }, 404);

    let metadata: Record<string, unknown> = {};
    if (tenant.metadata) {
      try {
        metadata = JSON.parse(tenant.metadata);
      } catch {
        metadata = {};
      }
    }

    metadata.onboarding = {
      steps,
      completed,
      ...(profile ? { profile } : {}),
      updatedAt: now,
    };

    await c.env.DB.prepare(`UPDATE tenants SET metadata = ?, updated_at = ? WHERE id = ?`)
      .bind(JSON.stringify(metadata), now, tenantId)
      .run();

    return c.json({ success: true, tenantId, onboarding: metadata.onboarding });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * POST /v1/tenants/:tenantId/workspaces
 * Create a new workspace
 */
app.post("/v1/tenants/:tenantId/workspaces", async (c) => {
  const tenantId = c.req.param("tenantId");
  const denied = await authorizeTenantRoute(c, tenantId, true);
  if (denied) return denied;
  const parsed = await tenantObjectBody(c.req.raw);
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  const body = parsed.value;

  const { name, type = "production" as WorkspaceType, settings = {} } = body;

  if (typeof name !== "string" || !name.trim()) {
    return c.json({ error: "name is required" }, 400);
  }
  if (!["production", "staging", "development"].includes(String(type)) ||
      !settings || typeof settings !== "object" || Array.isArray(settings)) {
    return c.json({ error: "Invalid workspace type or settings" }, 400);
  }

  try {
    const workspaceId = crypto.randomUUID();
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      `INSERT INTO workspaces (id, tenant_id, name, type, settings, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(workspaceId, tenantId, name, type, JSON.stringify(settings), now, now)
      .run();

    return c.json(
      {
        success: true,
        workspace: { id: workspaceId, tenant_id: tenantId, name, type, settings },
      },
      201
    );
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * DELETE /v1/tenants/:tenantId/workspaces/:workspaceId
 * Delete a workspace
 */
app.delete("/v1/tenants/:tenantId/workspaces/:workspaceId", async (c) => {
  const tenantId = c.req.param("tenantId");
  const workspaceId = c.req.param("workspaceId");
  const denied = await authorizeTenantRoute(c, tenantId, true);
  if (denied) return denied;

  try {
    const workspace = await c.env.DB.prepare(
      "SELECT id FROM workspaces WHERE id = ? AND tenant_id = ?"
    ).bind(workspaceId, tenantId).first();
    if (!workspace) return c.json({ error: "Workspace not found" }, 404);

    // Check the tenant count in the write itself. Two requests may both have
    // observed two workspaces, but the second write must preserve the survivor.
    const result = await c.env.DB.prepare(
      `DELETE FROM workspaces WHERE id = ? AND tenant_id = ?
       AND (SELECT COUNT(*) FROM workspaces WHERE tenant_id = ?) > 1`
    )
      .bind(workspaceId, tenantId, tenantId)
      .run();
    if (result.meta.changes === 0) {
      const remaining = await c.env.DB.prepare(
        "SELECT id FROM workspaces WHERE id = ? AND tenant_id = ?"
      ).bind(workspaceId, tenantId).first();
      return remaining
        ? c.json({ error: "Cannot delete the only workspace" }, 400)
        : c.json({ error: "Workspace not found" }, 404);
    }
    if (result.meta.changes !== 1) return c.json({ error: "workspace_deletion_unverified" }, 503);

    return c.json({ success: true, deleted: true });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

// ============================================================================
// USER INVITATION SYSTEM (D1)
// ============================================================================

/**
 * GET /v1/tenants/:tenantId/users
 * List users for a tenant
 */
app.get("/v1/tenants/:tenantId/users", async (c) => {
  const tenantId = c.req.param("tenantId");
  // The route tenant is a request. Authority comes from the verified
  // credential plus an active membership row for that tenant.
  const authority = await resolveAuthority(c.req.raw, c.env, { requestedTenantId: tenantId });
  if (!authority.ok) {
    return c.json({ error: authority.code, message: authority.message }, authority.status);
  }

  try {
    const { results } = await c.env.DB.prepare(
      // Shape-tolerant read: tenant_users may carry the tenants-service shape
      // (with avatar_url) or the gateway-auth shape (without it) depending on
      // which membership migration rebuilt the shared D1 database.
      `SELECT * FROM tenant_users WHERE tenant_id = ? ORDER BY created_at DESC`
    )
      .bind(tenantId)
      .all();

    // Parse metadata JSON for each user and keep the response contract stable
    // across both membership shapes.
    const users = results.map((u: any) => ({
      avatar_url: null,
      ...u,
      metadata: u.metadata ? JSON.parse(u.metadata) : {},
    }));

    return c.json({ users });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * POST /v1/tenants/:tenantId/invitations
 * Invite a new user to the tenant
 */
app.post("/v1/tenants/:tenantId/invitations", async (c) => {
  const tenantId = c.req.param("tenantId");
  const authority = await resolveAuthority(c.req.raw, c.env, { requestedTenantId: tenantId });
  if (!authority.ok) {
    return c.json({ error: authority.code, message: authority.message }, authority.status);
  }
  if (!MEMBERSHIP_ADMIN_ROLES.has(authority.role)) {
    return c.json(
      { error: "insufficient_role", message: "Only an owner or admin may invite members" },
      403
    );
  }

  const body = await c.req.json();
  const { email, role = "member", name } = body;

  if (!email) {
    return c.json({ error: "email is required" }, 400);
  }

  // tenant_users.name is NOT NULL — an invitation without a display name
  // derives one from the email local-part instead of writing NULL.
  const displayName =
    (typeof name === "string" && name.trim()) || email.split("@")[0] || "member";

  try {
    // Check plan limits
    const context = await resolveTenantContext(c.req.raw, c.env);
    const countRow = await c.env.DB.prepare(
      `SELECT COUNT(*) as total FROM tenant_users WHERE tenant_id = ?`
    )
      .bind(tenantId)
      .first<{ total: number }>();

    if ((countRow?.total ?? 0) >= context.limits.users) {
      return c.json(
        {
          error: "User limit reached for your plan",
          limit: context.limits.users,
          upgrade_url: "/upgrade",
        },
        403
      );
    }

    // Check if user already exists
    const existing = await c.env.DB.prepare(
      `SELECT id FROM tenant_users WHERE tenant_id = ? AND email = ?`
    )
      .bind(tenantId, email)
      .first();

    if (existing) {
      return c.json({ error: "User already exists in this tenant" }, 409);
    }

    // Create invitation token
    const invitationToken = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    const userId = crypto.randomUUID();
    const membershipId = `mem:${tenantId}:${userId}`;
    const now = new Date().toISOString();
    const metadata = JSON.stringify({
      invitation_token: invitationToken,
      invitation_expires_at: expiresAt.toISOString(),
    });

    // The invited membership and its audit record are one unit: both rows are written in one
    // batch (the audit only when the membership row was written), then read back together.
    // The audit carries a hash of the token, never the token itself.
    const auditId = `aud_${crypto.randomUUID()}`;
    const tokenHash = await sha256Hex(invitationToken);
    const writes = await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'invited', ?, ?, ?)`
      ).bind(membershipId, tenantId, userId, email, displayName, role, metadata, now, now),
      c.env.DB.prepare(
        `INSERT INTO membership_audit
           (id, tenant_id, principal_id, actor_id, action, subject_id, decision, reason,
            policy_version, correlation_id, evidence_json, created_at)
         SELECT ?, ?, ?, ?, 'invitation.created', ?, 'allowed', NULL, ?, ?, ?, ? WHERE changes() = 1`
      ).bind(
        auditId,
        tenantId,
        authority.principalId,
        authority.principalId,
        membershipId,
        authority.policyVersion,
        correlationIdFrom(c.req.raw),
        JSON.stringify({
          email: String(email).trim().toLowerCase(),
          role,
          expiresAt: expiresAt.toISOString(),
          tokenHash,
        }),
        now
      ),
    ]);
    const written =
      writes.length === 2 &&
      writes.every((write) => write.success === true) &&
      writes[0].meta.changes === 1 &&
      writes[1].meta.changes === 1;
    const confirmed =
      written &&
      (await c.env.DB.prepare(
        `SELECT u.id FROM tenant_users u JOIN membership_audit a
           ON a.subject_id = u.id AND a.tenant_id = u.tenant_id
         WHERE u.id = ? AND u.tenant_id = ? AND u.status = 'invited'
           AND a.id = ? AND a.action = 'invitation.created' AND a.actor_id = ?`
      )
        .bind(membershipId, tenantId, auditId, authority.principalId)
        .first());
    if (!confirmed) {
      return c.json(
        {
          error: "invitation_unconfirmed",
          message: "The invitation could not be confirmed. Check the member list before retrying.",
        },
        503
      );
    }

    return c.json(
      {
        success: true,
        invitation: {
          id: userId,
          email,
          role,
          status: "invited",
          expires_at: expiresAt.toISOString(),
          token: invitationToken,
        },
      },
      201
    );
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * POST /v1/invitations/accept
 *
 * The invitation token identifies the invitation; it is not authority. The
 * accepting identity must be verified, and its verified email must match the
 * invited address. Accepting rebinds the membership row's principal_id to the
 * verified principal — the invited row starts with a placeholder id — and
 * writes an audit row for both the allowed and the denied outcome.
 */
app.all("/v1/invitations/accept", (c) => handleInvitationEntry(c.req.raw, c.env));
app.all("/v1/invitations/preview", (c) => handleInvitationEntry(c.req.raw, c.env));

/**
 * POST /v1/recovery/memberships
 *
 * One-time recovery for tenants whose owners can no longer sign in. Authorized by an approval
 * signed offline (MEMBERSHIP_RECOVERY_PUBLIC_KEY; unset: 404) and the caller's own verified
 * One Auth credential. Creates invited memberships only; activation is the ordinary accept.
 */
app.all("/v1/recovery/memberships", (c) => handleMembershipRecovery(c.req.raw, c.env));

/**
 * GET /v1/memberships
 *
 * Resolve the effective actor for the caller. The browser never supplies the
 * tenant, role or policy version — they are derived from the verified
 * credential and the membership projection. A caller with several memberships
 * and no explicit selection gets `tenant_selection_required`, never a default.
 */
app.get("/v1/memberships", async (c) => {
  const requested = c.req.query("tenant_id");
  const authority = await resolveAuthority(c.req.raw, c.env, {
    requestedTenantId: requested ?? null,
  });
  if (!authority.ok) {
    return c.json({ error: authority.code, message: authority.message }, authority.status);
  }
  return c.json({
    principalId: authority.principalId,
    tenantId: authority.tenantId,
    membershipId: authority.membershipId,
    role: authority.role,
    email: authority.email,
    policyVersion: authority.policyVersion,
    credentialExpiresAt: authority.credentialExpiresAt,
    memberships: authority.memberships,
  });
});

/**
 * POST /v1/consent
 *
 * Record a host-consent decision for the verified principal. Consent is
 * evidence: a new row is appended and the previous decision is never
 * rewritten, so revocation is a new record rather than an edit.
 */
app.post("/v1/consent", async (c) => {
  const authority = await resolveAuthority(c.req.raw, c.env, {});
  if (!authority.ok) {
    return c.json({ error: authority.code, message: authority.message }, authority.status);
  }

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const clientId = typeof body?.clientId === "string" ? body.clientId.trim() : "";
  const decision = typeof body?.decision === "string" ? body.decision.trim() : "";
  const scopes = Array.isArray(body?.scopes)
    ? (body.scopes as unknown[]).filter(
        (scope): scope is string => typeof scope === "string" && scope.trim().length > 0
      )
    : [];

  if (!clientId) return c.json({ error: "client_id_required" }, 400);
  if (!CONSENT_DECISIONS.has(decision)) return c.json({ error: "invalid_decision" }, 400);
  if (scopes.length === 0) return c.json({ error: "scopes_required" }, 400);

  const host = typeof body?.host === "string" ? body.host.trim() || null : null;
  const redirectUri =
    typeof body?.redirectUri === "string" ? body.redirectUri.trim() || null : null;
  const expiresAt = typeof body?.expiresAt === "string" ? body.expiresAt : null;
  const correlationId = correlationIdFrom(c.req.raw);
  const id = `con_${crypto.randomUUID()}`;
  const createdAt = new Date().toISOString();

  if (expiresAt !== null && Number.isNaN(Date.parse(expiresAt))) {
    return c.json({ error: "invalid_expires_at" }, 400);
  }
  const revokedAt = decision === "revoked" ? createdAt : null;

  try {
    await c.env.DB.prepare(
      `INSERT INTO host_consent_records
         (id, tenant_id, principal_id, client_id, host, scopes_json, decision,
          policy_version, redirect_uri, expires_at, revoked_at, correlation_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        authority.tenantId,
        authority.principalId,
        clientId,
        host,
        JSON.stringify(scopes),
        decision,
        authority.policyVersion,
        redirectUri,
        expiresAt,
        revokedAt,
        correlationId,
        createdAt
      )
      .run();

    if (decision === "revoked") {
      await c.env.DB.prepare(
        `UPDATE host_consent_records
            SET revoked_at = ?
          WHERE tenant_id = ? AND principal_id = ? AND client_id = ?
            AND decision = 'granted' AND revoked_at IS NULL`
      )
        .bind(createdAt, authority.tenantId, authority.principalId, clientId)
        .run();
    }

    const auditId = await writeMembershipAudit(c.env.DB, {
      tenantId: authority.tenantId,
      principalId: authority.principalId,
      actorId: authority.principalId,
      action: decision === "revoked" ? "consent.revoked" : "consent.recorded",
      subjectId: clientId,
      decision: decision === "granted" ? "allowed" : "denied",
      reason: decision,
      policyVersion: authority.policyVersion,
      correlationId,
      evidence: { clientId, host, scopes, redirectUri },
    });

    return c.json(
      {
        ok: true,
        consent: {
          id,
          tenantId: authority.tenantId,
          principalId: authority.principalId,
          clientId,
          host,
          scopes,
          decision,
          policyVersion: authority.policyVersion,
          redirectUri,
          expiresAt,
          revokedAt,
          correlationId,
          createdAt,
        },
        auditId,
      },
      201
    );
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * GET /v1/consent
 * Consent history for the verified principal, newest decision first.
 */
app.get("/v1/consent", async (c) => {
  const authority = await resolveAuthority(c.req.raw, c.env, {});
  if (!authority.ok) {
    return c.json({ error: authority.code, message: authority.message }, authority.status);
  }

  try {
    const { results } = await c.env.DB.prepare(
      `SELECT id, tenant_id, principal_id, client_id, host, scopes_json, decision,
              policy_version, redirect_uri, expires_at, revoked_at, correlation_id, created_at
         FROM host_consent_records
        WHERE tenant_id = ? AND principal_id = ?
        ORDER BY created_at DESC,rowid DESC`
    )
      .bind(authority.tenantId, authority.principalId)
      .all<Record<string, string | null>>();

    const now = new Date();
    const newestPerClient = new Set<string>();
    const records = (results ?? []).map((row) => {
      const client = row.client_id ?? "";
      const isNewest = !newestPerClient.has(client);
      newestPerClient.add(client);
      return {
        id: row.id,
        tenantId: row.tenant_id,
        principalId: row.principal_id,
        clientId: row.client_id,
        host: row.host,
        scopes: row.scopes_json ? (JSON.parse(row.scopes_json) as string[]) : [],
        decision: row.decision,
        policyVersion: row.policy_version,
        redirectUri: row.redirect_uri,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at ?? null,
        effective: isNewest && isConsentEffective(row as never, now),
        correlationId: row.correlation_id,
        createdAt: row.created_at,
      };
    });

    return c.json({ records });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

/**
 * POST /v1/continuity/decide
 *
 * Decide whether the verified actor may touch one continuity scope (org, human
 * or ai). The tenant, principal and credential kind come from the server-side
 * authority, never from the body. The response uses Govern's vocabulary and
 * `indeterminate` fails closed. Every decision is audited, including denials.
 */
app.post("/v1/continuity/decide", async (c) => {
  const authority = await resolveAuthority(c.req.raw, c.env, {});
  if (!authority.ok) {
    return c.json({ error: authority.code, message: authority.message }, authority.status);
  }

  const body = (await c.req.json().catch(() => null)) as Partial<ContinuityAccessRequest> | null;
  if (!body || typeof body !== "object") {
    return c.json({ error: "invalid_body" }, 400);
  }

  let consentScopes: Set<string>;
  try {
    const { results } = await c.env.DB.prepare(
      `SELECT client_id, scopes_json, decision, expires_at, revoked_at
         FROM host_consent_records
        WHERE tenant_id = ? AND principal_id = ?
        ORDER BY created_at DESC,rowid DESC`
    )
      .bind(authority.tenantId, authority.principalId)
      .all<Record<string, string | null>>();
    consentScopes = effectiveConsentScopes((results ?? []) as never);
  } catch {
    // Consent facts are unreadable: decide with none, so nothing is granted by them.
    consentScopes = new Set();
  }

  const decision = decideContinuityAccess(authority, body as ContinuityAccessRequest, consentScopes);

  try {
    await writeMembershipAudit(c.env.DB, {
      tenantId: authority.tenantId,
      principalId: authority.principalId,
      actorId: authority.principalId,
      action: "continuity.decided",
      subjectId: `${decision.scope}:${decision.operation}`,
      decision: decision.outcome === "allowed" ? "allowed" : "denied",
      reason: `${decision.outcome}: ${decision.reason}`,
      policyVersion: authority.policyVersion,
      correlationId: correlationIdFrom(c.req.raw),
      evidence: { scope: decision.scope, operation: decision.operation, outcome: decision.outcome },
    });
  } catch {
    // An unauditable decision is not a decision: fail closed.
    return c.json(
      { ...decision, outcome: "indeterminate", reason: "Decision could not be audited" },
      503
    );
  }

  return c.json(decision, decision.outcome === "allowed" ? 200 : 403);
});

/**
 * DELETE /v1/tenants/:tenantId/users/:userId
 * Remove a user from the tenant
 */
app.delete("/v1/tenants/:tenantId/users/:userId", async (c) => {
  const tenantId = c.req.param("tenantId");
  const userId = c.req.param("userId");
  const authority = await resolveAuthority(c.req.raw, c.env, { requestedTenantId: tenantId });
  if (!authority.ok) {
    return c.json({ error: authority.code, message: authority.message }, authority.status);
  }
  if (!MEMBERSHIP_ADMIN_ROLES.has(authority.role)) {
    return c.json(
      { error: "insufficient_role", message: "Only an owner or admin may remove members" },
      403
    );
  }

  if (authority.principalId === userId) {
    return c.json({ error: "Cannot remove yourself" }, 400);
  }

  try {
    const user = await c.env.DB.prepare(
      `SELECT role FROM tenant_users WHERE tenant_id = ? AND (principal_id = ? OR id = ?)`
    )
      .bind(tenantId, userId, userId)
      .first<{ role: string }>();

    if (!user) {
      return c.json({ error: "User not found" }, 404);
    }

    if (user.role === "owner") {
      return c.json({ error: "Cannot remove the tenant owner" }, 400);
    }

    await c.env.DB.prepare(
      `DELETE FROM tenant_users WHERE tenant_id = ? AND (principal_id = ? OR id = ?)`
    )
      .bind(tenantId, userId, userId)
      .run();

    await writeMembershipAudit(c.env.DB, {
      tenantId,
      principalId: userId,
      actorId: authority.principalId,
      action: "membership.removed",
      subjectId: userId,
      decision: "allowed",
      reason: null,
      policyVersion: authority.policyVersion,
      correlationId: correlationIdFrom(c.req.raw),
      evidence: { removedRole: user.role },
    });

    return c.json({ success: true, deleted: true });
  } catch (error: any) {
    return c.json({ error: error.message }, 500);
  }
});

// ============================================================================
// SSO CONFIGURATION (D1 — stored in tenants.settings JSON)
// ============================================================================

/**
 * GET /v1/tenants/:tenantId/sso
 * Get SSO configuration for a tenant
 */
app.get("/v1/tenants/:tenantId/sso", async (c) => {
  const tenantId = c.req.param("tenantId");
  const denied = await authorizeTenantRoute(c, tenantId, true);
  if (denied) return denied;

  try {
    const row = await c.env.DB.prepare(`SELECT settings FROM tenants WHERE id = ?`)
      .bind(tenantId)
      .first<{ settings: string }>();

    if (!row) {
      return c.json({ error: "Tenant not found" }, 404);
    }

    const settings = row.settings ? JSON.parse(row.settings) : {};
    return c.json({ sso: publicSsoConfiguration(settings.sso) });
  } catch {
    return c.json({ error: "tenant_settings_unavailable" }, 503);
  }
});

/**
 * PUT /v1/tenants/:tenantId/sso
 * Configure SSO for a tenant (enterprise feature)
 */
app.put("/v1/tenants/:tenantId/sso", async (c) => {
  const tenantId = c.req.param("tenantId");
  const denied = await authorizeTenantRoute(c, tenantId, true);
  if (denied) return denied;
  const parsed = await tenantObjectBody(c.req.raw);
  if (!parsed.ok) return c.json({ error: parsed.error }, parsed.status);
  const body = parsed.value;

  // Check if plan supports SSO
  try {
    const plan = await verifiedTenantPlan(c.env, tenantId);
    if (!plan) return c.json({ error: "Tenant not found" }, 404);
    if (plan !== "enterprise" && plan !== "org") {
      return c.json(
        {
          error: "SSO is available on Org and Enterprise plans",
          upgrade_url: "/upgrade",
        },
        403
      );
    }
  } catch {
    return c.json({ error: "tenant_plan_unavailable" }, 503);
  }

  const {
    enabled = false,
    provider,
    domain,
    client_id,
    client_secret,
    issuer_url,
    metadata_url,
    enforce = false,
  } = body;

  if (typeof enabled !== "boolean" || typeof enforce !== "boolean" ||
      [provider, domain, client_id, client_secret, issuer_url, metadata_url]
        .some((value) => value !== undefined && typeof value !== "string")) {
    return c.json({ error: "Invalid SSO configuration" }, 400);
  }

  const ssoConfig = {
    enabled,
    provider,
    domain,
    client_id,
    client_secret,
    issuer_url,
    metadata_url,
    enforce,
    configured_at: new Date().toISOString(),
  };

  try {
    // Read current settings, merge SSO in
    const row = await c.env.DB.prepare(`SELECT settings FROM tenants WHERE id = ?`)
      .bind(tenantId)
      .first<{ settings: string }>();

    if (!row) return c.json({ error: "Tenant not found" }, 404);
    const settings = row.settings ? JSON.parse(row.settings) : {};
    settings.sso = ssoConfig;

    const now = new Date().toISOString();
    const result = await c.env.DB.prepare(`UPDATE tenants SET settings = ?, updated_at = ? WHERE id = ?`)
      .bind(JSON.stringify(settings), now, tenantId)
      .run();

    if (result.meta.changes === 0) return c.json({ error: "Tenant not found" }, 404);
    if (result.meta.changes !== 1) return c.json({ error: "sso_update_unverified" }, 503);
    const observed = await c.env.DB.prepare("SELECT settings FROM tenants WHERE id = ?")
      .bind(tenantId).first<{ settings: string }>();
    if (!observed) return c.json({ error: "Tenant not found" }, 404);
    const observedSso: unknown = JSON.parse(observed.settings).sso;
    if (JSON.stringify(observedSso) !== JSON.stringify(ssoConfig)) {
      return c.json({ error: "sso_configuration_changed" }, 409);
    }
    // Report the independently observed configuration, masking credentials.
    const responseConfig = publicSsoConfiguration(observedSso);
    return c.json({ success: true, sso: responseConfig });
  } catch {
    return c.json({ error: "tenant_settings_unavailable" }, 503);
  }
});

// ============================================================================
// USAGE & LIMITS (D1)
// ============================================================================

/**
 * GET /v1/tenants/:tenantId/usage
 * Get usage metrics for a tenant
 */
app.get("/v1/tenants/:tenantId/usage", async (c) => {
  const tenantId = c.req.param("tenantId");
  const denied = await authorizeTenantRoute(c, tenantId);
  if (denied) return denied;

  try {
    const plan = await verifiedTenantPlan(c.env, tenantId);
    if (!plan) return c.json({ error: "Tenant not found" }, 404);
    const limits = getPlanLimits(plan);

    const userCount = await c.env.DB.prepare(
      `SELECT COUNT(*) as total FROM tenant_users WHERE tenant_id = ? AND status = 'active'`
    )
      .bind(tenantId)
      .first<{ total: number }>();

    const users = userCount?.total ?? 0;

    return c.json({
      plan: plan,
      limits: limits,
      usage: {
        users: {
          current: users,
          limit: limits.users,
          percentage: Math.round((users / limits.users) * 100),
        },
      },
    });
  } catch {
    return c.json({ error: "tenant_settings_unavailable" }, 503);
  }
});

// ============================================================================
// MIDDLEWARE EXPORT (for Gateway)
// ============================================================================

/**
 * Middleware to resolve tenant context
 * Used by the Gateway service for request routing
 */
export async function tenantMiddleware(request: Request, env: Env): Promise<Response | null> {
  try {
    const context = await resolveTenantContext(request, env);

    const newHeaders = new Headers(request.headers);
    newHeaders.set("x-tenant-id", context.tenantId);
    newHeaders.set("x-workspace-id", context.workspaceId);
    newHeaders.set("x-tenant-plan", context.plan);
    newHeaders.set("x-tenant-features", context.features.join(","));

    return null; // Continue to next handler
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export default app;
