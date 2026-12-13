/**
 * Backend_auth_API — Authentication & Identity Layer
 * No middleware — inline JWT verification for simplicity and reliability.
 */

import { Hono } from "hono";
import type { Context } from "hono";
import { SignJWT, jwtVerify } from "jose";

interface Env {
  DB: D1Database;
  JWT_SECRET: string;
}

interface JWTPayload {
  sub: string;
  tenant_id: string;
  role: string;
  email: string;
  name: string;
}

const app = new Hono<{ Bindings: Env }>();

/* ─── Helpers ─── */

async function hashPassword(plain: string, salt: string): Promise<string> {
  const pepper = "iw-pepper-v1";
  const data = new TextEncoder().encode(salt + plain + pepper);
  const hash = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(hash);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return salt + ":" + hex;
}

async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  const [salt] = stored.split(":");
  const computed = await hashPassword(plain, salt);
  return computed === stored;
}

function generateSalt(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

async function mintToken(payload: JWTPayload, secret: string): Promise<string> {
  const secretBytes = new TextEncoder().encode(secret);
  return new SignJWT({
    sub: payload.sub,
    tenant_id: payload.tenant_id,
    role: payload.role,
    email: payload.email,
    name: payload.name,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(secretBytes);
}

async function verifyToken(token: string, secret: string): Promise<JWTPayload> {
  const secretBytes = new TextEncoder().encode(secret);
  const { payload } = await jwtVerify(token, secretBytes, { clockTolerance: 60 });
  return payload as unknown as JWTPayload;
}

function getBearer(c: Context<{ Bindings: Env }>): string | null {
  const auth = c.req.header("Authorization");
  if (!auth || !auth.startsWith("Bearer ")) return null;
  return auth.slice(7);
}

/* ─── POST /api/auth/register ─── */

app.post("/api/auth/register", async (c) => {
  const body = await c.req.json<{
    email: string;
    password: string;
    name: string;
    workspace?: string;
  }>();
  const { email, password, name, workspace } = body;

  if (!email || !password || !name) {
    return c.json({ error: "email, password, and name are required" }, 400);
  }
  if (password.length < 8) {
    return c.json({ error: "Password must be at least 8 characters" }, 400);
  }

  const db = c.env.DB;
  const existing = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (existing) {
    return c.json({ error: "Email already registered" }, 409);
  }

  const userId = crypto.randomUUID();
  const tenantId = crypto.randomUUID();
  const roleId = crypto.randomUUID();
  const hashedPassword = await hashPassword(password, generateSalt());
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO tenants (id, name, slug, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(
      tenantId,
      workspace || name + "'s Workspace",
      (workspace || name).toLowerCase().replace(/\s+/g, "-"),
      userId,
      now,
      now
    )
    .run();

  await db
    .prepare(
      `INSERT INTO users (id, tenant_id, email, password_hash, name, avatar, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(userId, tenantId, email, hashedPassword, name, "", now, now)
    .run();

  await db
    .prepare(
      `INSERT INTO rbac_roles (role_id, tenant_id, name, capabilities, inherits, created_at) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(roleId, tenantId, "owner", JSON.stringify(["*"]), JSON.stringify([]), now)
    .run();

  await db
    .prepare(
      `INSERT INTO rbac_users (user_id, tenant_id, role_id, level, scope, created_at) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(userId, tenantId, roleId, "admin", "tenant", now)
    .run();

  await db
    .prepare(
      `INSERT INTO tenant_spine_config (tenant_id, industry, department, sub_role, user_type, company_size, enabled_entities, north_star_metric, schema_version, governance_posture, twin_greeting_id, onboarding_complete, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      tenantId,
      "saas",
      "sales",
      "AE",
      "business",
      "11-50",
      JSON.stringify(["deal", "contact", "account"]),
      "quota_attainment",
      "v2.0",
      JSON.stringify({ syncMode: "soft", confidenceThreshold: 0.85 }),
      "sales_ae_saas",
      1,
      now,
      now
    )
    .run();

  const token = await mintToken(
    { sub: userId, tenant_id: tenantId, role: "owner", email, name },
    c.env.JWT_SECRET
  );
  return c.json({ success: true, userId, tenantId, token, role: "owner" }, 201);
});

/* ─── POST /api/auth/login ─── */

app.post("/api/auth/login", async (c) => {
  const body = await c.req.json<{ email: string; password: string }>();
  const { email, password } = body;

  if (!email || !password) {
    return c.json({ error: "email and password are required" }, 400);
  }

  const db = c.env.DB;
  const user = await db
    .prepare("SELECT id, password_hash, name FROM users WHERE email = ?")
    .bind(email)
    .first<{ id: string; password_hash: string; name: string }>();
  if (!user) {
    return c.json({ error: "Invalid credentials" }, 401);
  }

  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) {
    return c.json({ error: "Invalid credentials" }, 401);
  }

  const rbac = await db
    .prepare("SELECT tenant_id, role_id FROM rbac_users WHERE user_id = ?")
    .bind(user.id)
    .first<{ tenant_id: string; role_id: string }>();
  const tenantId = rbac?.tenant_id || "";
  const roleRow = await db
    .prepare("SELECT name FROM rbac_roles WHERE role_id = ?")
    .bind(rbac?.role_id || "")
    .first<{ name: string }>();

  const token = await mintToken(
    { sub: user.id, tenant_id: tenantId, role: roleRow?.name || "member", email, name: user.name },
    c.env.JWT_SECRET
  );
  return c.json({
    success: true,
    userId: user.id,
    tenantId,
    token,
    role: roleRow?.name || "member",
  });
});

/* ─── POST /api/auth/refresh ─── */

app.post("/api/auth/refresh", async (c) => {
  const token = getBearer(c);
  if (!token) return c.json({ error: "Unauthorized" }, 401);
  try {
    const payload = await verifyToken(token, c.env.JWT_SECRET);
    const newToken = await mintToken(
      {
        sub: payload.sub,
        tenant_id: payload.tenant_id,
        role: payload.role,
        email: payload.email,
        name: payload.name,
      },
      c.env.JWT_SECRET
    );
    return c.json({ success: true, token: newToken });
  } catch {
    return c.json({ error: "Invalid or expired token" }, 401);
  }
});

/* ─── POST /api/auth/logout ─── */

app.post("/api/auth/logout", async (c) => {
  const token = getBearer(c);
  if (!token) return c.json({ error: "Unauthorized" }, 401);
  try {
    await verifyToken(token, c.env.JWT_SECRET);
    return c.json({ success: true, message: "Logged out successfully" });
  } catch {
    return c.json({ error: "Invalid or expired token" }, 401);
  }
});

/* ─── GET /api/auth/me ─── */

app.get("/api/auth/me", async (c) => {
  const token = getBearer(c);
  if (!token) return c.json({ error: "Unauthorized" }, 401);
  try {
    const payload = await verifyToken(token, c.env.JWT_SECRET);
    const db = c.env.DB;
    const user = await db
      .prepare("SELECT id, email, name, avatar FROM users WHERE id = ?")
      .bind(payload.sub)
      .first<{ id: string; email: string; name: string; avatar: string }>();
    const spine = await db
      .prepare(
        "SELECT industry, department, sub_role, company_size FROM tenant_spine_config WHERE tenant_id = ?"
      )
      .bind(payload.tenant_id)
      .first<{ industry: string; department: string; sub_role: string; company_size: string }>();

    return c.json({
      userId: payload.sub,
      email: payload.email,
      name: payload.name || user?.name,
      avatar: user?.avatar || "",
      tenantId: payload.tenant_id,
      role: payload.role,
      industry: spine?.industry || "saas",
      department: spine?.department || "sales",
      subRole: spine?.sub_role || "AE",
      companySize: spine?.company_size || "11-50",
    });
  } catch {
    return c.json({ error: "Invalid or expired token" }, 401);
  }
});

export default app;
export type { JWTPayload };
