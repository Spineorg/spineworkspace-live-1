// Backend_capability_API

import { Hono, type Context } from "hono";
import { jwtVerify } from "jose";
import type { Env } from "./types";

// ============================================================================
// Types
// ============================================================================

interface AuthUser {
  userId: string;
  tenantId: string;
  email: string;
  roleId?: string;
}

interface Capability {
  id: string;
  name: string;
  description: string | null;
  scope: string;
  category: string | null;
  created_at: string;
  updated_at: string;
}

interface CapabilityTokenRow {
  id: string;
  tenant_id: string;
  name: string;
  hash: string;
  capabilities: string;
  created_at: string;
  expires_at: string | null;
}

// ============================================================================
// Router
// ============================================================================

const capabilityApp = new Hono<{ Bindings: Env }>();

// ============================================================================
// Schema bootstrap (idempotent; runs once per isolate)
// ============================================================================

let schemaEnsured = false;

async function ensureCapabilitiesSchema(db: D1Database): Promise<void> {
  if (schemaEnsured) return;
  schemaEnsured = true;

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS capabilities (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT,
        scope TEXT DEFAULT 'tenant',
        category TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS capability_tokens (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        name TEXT NOT NULL,
        hash TEXT NOT NULL,
        capabilities TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT
      )`
    )
    .run();

  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_capability_tokens_tenant ON capability_tokens(tenant_id)`
    )
    .run();

  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_capability_tokens_expires ON capability_tokens(expires_at)`
    )
    .run();
}

// ============================================================================
// Auth helpers (jose)
// ============================================================================

function getJWTSecret(c: Context<{ Bindings: Env }>): Uint8Array {
  return new TextEncoder().encode(c.env.JWT_SECRET || "dev-secret");
}

async function resolveAuth(c: Context<{ Bindings: Env }>): Promise<AuthUser | null> {
  const auth = c.req.header("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) return null;

  try {
    const secret = getJWTSecret(c);
    const { payload } = await jwtVerify(token, secret, { clockTolerance: 60 });
    if (
      typeof payload.userId === "string" &&
      typeof payload.tenantId === "string" &&
      typeof payload.email === "string"
    ) {
      return {
        userId: payload.userId,
        tenantId: payload.tenantId,
        email: payload.email,
        roleId: typeof payload.roleId === "string" ? payload.roleId : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function requireAuth(c: Context<{ Bindings: Env }>): Promise<AuthUser> {
  const user = await resolveAuth(c);
  if (!user) {
    throw new Error("UNAUTHORIZED");
  }
  return user;
}

// ============================================================================
// Middleware
// ============================================================================

capabilityApp.use("*", async (c, next) => {
  await ensureCapabilitiesSchema(c.env.DB);
  await next();
});

capabilityApp.use("/api/capabilities", async (c, next) => {
  try {
    const user = await requireAuth(c);
    c.set("user" as unknown as string, user);
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") {
      return c.json({ error: "Unauthorized" }, 401);
    }
    throw err;
  }
  await next();
});

capabilityApp.use("/api/roles", async (c, next) => {
  try {
    const user = await requireAuth(c);
    c.set("user" as unknown as string, user);
  } catch (err) {
    if ((err as Error).message === "UNAUTHORIZED") {
      return c.json({ error: "Unauthorized" }, 401);
    }
    throw err;
  }
  await next();
});

// ============================================================================
// Capability Registry
// ============================================================================

// List capabilities
// GET /api/capabilities
// Query params: ?scope=&category=
capabilityApp.get("/api/capabilities", async (c) => {
  const user = c.get("user" as unknown as string) as AuthUser;
  const scope = c.req.query("scope");
  const category = c.req.query("category");

  let query = "SELECT * FROM capabilities WHERE 1=1";
  const params: string[] = [];

  if (scope) {
    query += " AND scope = ?";
    params.push(scope);
  }
  if (category) {
    query += " AND category = ?";
    params.push(category);
  }

  query += " ORDER BY name ASC LIMIT 100";

  const result = await c.env.DB.prepare(query)
    .bind(...params)
    .all();
  const rows: Capability[] = (result.results || []).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    description: (r.description as string | null) ?? null,
    scope: (r.scope as string) ?? "tenant",
    category: (r.category as string | null) ?? null,
    created_at: r.created_at as string,
    updated_at: r.updated_at as string,
  }));

  return c.json({ data: rows, tenant_id: user.tenantId });
});

// Create capability
// POST /api/capabilities
// Body: { name: string, description?: string, scope?: string, category?: string }
capabilityApp.post("/api/capabilities", async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>;
  const name = body.name;
  const description = body.description;
  const scope = typeof body.scope === "string" ? body.scope : "tenant";
  const category = body.category;

  if (!name || typeof name !== "string") {
    return c.json({ error: "name is required" }, 400);
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  try {
    await c.env.DB.prepare(
      `INSERT INTO capabilities (id, name, description, scope, category, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        name,
        typeof description === "string" ? description : null,
        scope,
        typeof category === "string" ? category : null,
        now,
        now
      )
      .run();

    return c.json(
      {
        id,
        name,
        description: description ?? null,
        scope,
        category: category ?? null,
        created_at: now,
        updated_at: now,
      },
      201
    );
  } catch (err: unknown) {
    const msg = (err as Error).message || "";
    if (msg.includes("UNIQUE constraint failed")) {
      return c.json({ error: "Capability name already exists" }, 409);
    }
    throw err;
  }
});

// Get capability
// GET /api/capabilities/:id
capabilityApp.get("/api/capabilities/:id", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare("SELECT * FROM capabilities WHERE id = ?").bind(id).first();

  if (!row) {
    return c.json({ error: "Not found" }, 404);
  }

  const capability: Capability = {
    id: row.id as string,
    name: row.name as string,
    description: (row.description as string | null) ?? null,
    scope: (row.scope as string) ?? "tenant",
    category: (row.category as string | null) ?? null,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  };

  return c.json(capability);
});

// Update capability
// PUT /api/capabilities/:id
// Body: partial Capability fields
capabilityApp.put("/api/capabilities/:id", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json()) as Record<string, unknown>;

  const existing = await c.env.DB.prepare("SELECT id FROM capabilities WHERE id = ?")
    .bind(id)
    .first();

  if (!existing) {
    return c.json({ error: "Not found" }, 404);
  }

  const updates: string[] = [];
  const values: unknown[] = [];

  if (body.name !== undefined) {
    updates.push("name = ?");
    values.push(body.name);
  }
  if (body.description !== undefined) {
    updates.push("description = ?");
    values.push(body.description);
  }
  if (body.scope !== undefined) {
    updates.push("scope = ?");
    values.push(body.scope);
  }
  if (body.category !== undefined) {
    updates.push("category = ?");
    values.push(body.category);
  }

  if (updates.length === 0) {
    return c.json({ error: "No fields to update" }, 400);
  }

  const now = new Date().toISOString();
  updates.push("updated_at = ?");
  values.push(now);
  values.push(id);

  await c.env.DB.prepare(`UPDATE capabilities SET ${updates.join(", ")} WHERE id = ?`)
    .bind(...values)
    .run();

  return c.json({ id, updated: true, updated_at: now });
});

// Delete capability
// DELETE /api/capabilities/:id
capabilityApp.delete("/api/capabilities/:id", async (c) => {
  const id = c.req.param("id");
  const result = await c.env.DB.prepare("DELETE FROM capabilities WHERE id = ?").bind(id).run();

  if (result.meta.changes === 0) {
    return c.json({ error: "Not found" }, 404);
  }

  return c.json({ success: true, deleted: id });
});

// ============================================================================
// Capability Check
// ============================================================================

// Check if the authenticated user has a specific capability
// POST /api/capabilities/check
// Body: { capability: string }
capabilityApp.post("/api/capabilities/check", async (c) => {
  const user = c.get("user" as unknown as string) as AuthUser;
  const body = (await c.req.json()) as Record<string, unknown>;
  const capability = body.capability;

  if (!capability || typeof capability !== "string") {
    return c.json({ error: "capability is required" }, 400);
  }

  // Resolve user role
  const rbacUser = await c.env.DB.prepare(
    "SELECT role_id FROM rbac_users WHERE user_id = ? AND tenant_id = ?"
  )
    .bind(user.userId, user.tenantId)
    .first();

  if (!rbacUser) {
    return c.json({ granted: false, reason: "No role assigned" });
  }

  const role = await c.env.DB.prepare(
    "SELECT capabilities FROM rbac_roles WHERE role_id = ? AND tenant_id = ?"
  )
    .bind(rbacUser.role_id as string, user.tenantId)
    .first();

  if (!role) {
    return c.json({ granted: false, reason: "Role not found" });
  }

  const caps: string[] = role.capabilities ? JSON.parse(role.capabilities as string) : [];
  const granted = caps.includes(capability) || caps.includes("admin:manage") || caps.includes("*");

  return c.json({
    granted,
    capability,
    user_id: user.userId,
    tenant_id: user.tenantId,
  });
});

// ============================================================================
// Role Capability Management
// ============================================================================

// Get role capabilities
// GET /api/roles/:roleId/capabilities
capabilityApp.get("/api/roles/:roleId/capabilities", async (c) => {
  const user = c.get("user" as unknown as string) as AuthUser;
  const roleId = c.req.param("roleId");

  const role = await c.env.DB.prepare(
    "SELECT role_id, name, capabilities FROM rbac_roles WHERE role_id = ? AND tenant_id = ?"
  )
    .bind(roleId, user.tenantId)
    .first();

  if (!role) {
    return c.json({ error: "Role not found" }, 404);
  }

  const caps: string[] = role.capabilities ? JSON.parse(role.capabilities as string) : [];

  return c.json({
    role_id: role.role_id as string,
    name: role.name as string | null,
    capabilities: caps,
  });
});

// Grant capabilities to a role
// POST /api/roles/:roleId/capabilities
// Body: { capabilities: string[] }
capabilityApp.post("/api/roles/:roleId/capabilities", async (c) => {
  const user = c.get("user" as unknown as string) as AuthUser;
  const roleId = c.req.param("roleId");
  const body = (await c.req.json()) as Record<string, unknown>;
  const capsInput = body.capabilities;

  if (!Array.isArray(capsInput) || !capsInput.every((c) => typeof c === "string")) {
    return c.json({ error: "capabilities must be an array of strings" }, 400);
  }

  const role = await c.env.DB.prepare(
    "SELECT role_id, capabilities FROM rbac_roles WHERE role_id = ? AND tenant_id = ?"
  )
    .bind(roleId, user.tenantId)
    .first();

  if (!role) {
    return c.json({ error: "Role not found" }, 404);
  }

  const existingCaps: string[] = role.capabilities ? JSON.parse(role.capabilities as string) : [];
  const toAdd = capsInput as string[];
  const merged = Array.from(new Set([...existingCaps, ...toAdd]));

  await c.env.DB.prepare(
    "UPDATE rbac_roles SET capabilities = ? WHERE role_id = ? AND tenant_id = ?"
  )
    .bind(JSON.stringify(merged), roleId, user.tenantId)
    .run();

  return c.json({ role_id: roleId, capabilities: merged });
});

// Revoke a capability from a role
// DELETE /api/roles/:roleId/capabilities/:capName
capabilityApp.delete("/api/roles/:roleId/capabilities/:capName", async (c) => {
  const user = c.get("user" as unknown as string) as AuthUser;
  const roleId = c.req.param("roleId");
  const capName = c.req.param("capName");

  const role = await c.env.DB.prepare(
    "SELECT role_id, capabilities FROM rbac_roles WHERE role_id = ? AND tenant_id = ?"
  )
    .bind(roleId, user.tenantId)
    .first();

  if (!role) {
    return c.json({ error: "Role not found" }, 404);
  }

  const existingCaps: string[] = role.capabilities ? JSON.parse(role.capabilities as string) : [];
  const filtered = existingCaps.filter((c) => c !== capName);

  if (filtered.length === existingCaps.length) {
    return c.json({ error: "Capability not found on role" }, 404);
  }

  await c.env.DB.prepare(
    "UPDATE rbac_roles SET capabilities = ? WHERE role_id = ? AND tenant_id = ?"
  )
    .bind(JSON.stringify(filtered), roleId, user.tenantId)
    .run();

  return c.json({ role_id: roleId, capabilities: filtered });
});

// ============================================================================
// Capability Tokens (bcryptjs hashed)
// ============================================================================

// Create a capability token
// POST /api/capabilities/tokens
// Body: { name: string, capabilities: string[], expires_in_days?: number }
capabilityApp.post("/api/capabilities/tokens", async (c) => {
  const user = c.get("user" as unknown as string) as AuthUser;
  const body = (await c.req.json()) as Record<string, unknown>;
  const name = body.name;
  const capsInput = body.capabilities;
  const expiresInDays = typeof body.expires_in_days === "number" ? body.expires_in_days : 30;

  if (!name || typeof name !== "string") {
    return c.json({ error: "name is required" }, 400);
  }
  if (!Array.isArray(capsInput) || !capsInput.every((c) => typeof c === "string")) {
    return c.json({ error: "capabilities must be an array of strings" }, 400);
  }

  const id = crypto.randomUUID();
  const plainToken = crypto.randomUUID();
  const hash = await bcryptjs.hash(plainToken, 10);
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000).toISOString();

  await c.env.DB.prepare(
    `INSERT INTO capability_tokens (id, tenant_id, name, hash, capabilities, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, user.tenantId, name, hash, JSON.stringify(capsInput), now, expiresAt)
    .run();

  return c.json(
    {
      id,
      name,
      token: plainToken, // shown once
      capabilities: capsInput,
      expires_at: expiresAt,
    },
    201
  );
});

// Verify a capability token against a required capability
// POST /api/capabilities/tokens/verify
// Body: { token: string, capability: string }
capabilityApp.post("/api/capabilities/tokens/verify", async (c) => {
  const body = (await c.req.json()) as Record<string, unknown>;
  const token = body.token;
  const capability = body.capability;

  if (!token || typeof token !== "string") {
    return c.json({ error: "token is required" }, 400);
  }
  if (!capability || typeof capability !== "string") {
    return c.json({ error: "capability is required" }, 400);
  }

  const now = new Date().toISOString();
  const allTokens = await c.env.DB.prepare("SELECT * FROM capability_tokens WHERE expires_at > ?")
    .bind(now)
    .all();

  const rows = (allTokens.results || []) as Record<string, unknown>[];

  for (const row of rows) {
    const hash = row.hash as string;
    const match = await bcryptjs.compare(token, hash);
    if (match) {
      const caps: string[] = row.capabilities ? JSON.parse(row.capabilities as string) : [];
      const granted = caps.includes(capability) || caps.includes("*");
      return c.json({
        granted,
        capability,
        token_id: row.id as string,
        tenant_id: row.tenant_id as string,
      });
    }
  }

  return c.json({ granted: false, reason: "Invalid or expired token" });
});

// ============================================================================
// Exports
// ============================================================================

export { capabilityApp, ensureCapabilitiesSchema };
export default capabilityApp;
