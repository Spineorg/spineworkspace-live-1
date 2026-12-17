import { Hono } from "hono";
import { Env } from "./types";

const app = new Hono<{ Bindings: Env }>();

async function getTenantIdFromAuth(c: any): Promise<string | null> {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const jwt = authHeader.slice(7);
  const jwtSecret = c.env.JWT_SECRET || "dev-secret";
  try {
    const parts = jwt.split(".");
    if (parts.length !== 3) return null;
    const [header, body] = parts;
    const decodeBase64Url = (str: string) => {
      const padding = "=".repeat((4 - (str.length % 4)) % 4);
      const base64 = str.replace(/-/g, "+").replace(/_/g, "/") + padding;
      return new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
    };
    const payload = JSON.parse(decodeBase64Url(body));
    return payload.tenantId || payload.tenant_id || null;
  } catch {
    return null;
  }
}

/* ─── GET /api/sync/schedule ─── */
app.get("/api/sync/schedule", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  try {
    const result = await c.env.DB.prepare(
      `SELECT * FROM integrations WHERE tenant_id = ? ORDER BY name`
    )
      .bind(tenantId)
      .all();

    return c.json({ success: true, data: result.results || [] });
  } catch (err: any) {
    console.error("Sync schedule error:", err);
    return c.json({ success: false, error: "Failed to fetch sync schedule" }, 500);
  }
});

/* ─── POST /api/sync/schedule ─── */
app.post("/api/sync/schedule", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const { name, type, config, schedule } = await c.req.json();
  if (!name || !type) return c.json({ error: "name and type required" }, 400);

  try {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `INSERT INTO integrations (id, tenant_id, name, type, config, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
    )
      .bind(id, tenantId, name, type, JSON.stringify({ ...config, schedule }), now, now)
      .run();

    return c.json({ success: true, data: { id, name, type, status: "active" } }, 201);
  } catch (err: any) {
    console.error("Sync schedule create error:", err);
    return c.json({ success: false, error: "Failed to create sync schedule" }, 500);
  }
});

/* ─── GET /api/data-sync ─── */
app.get("/api/data-sync", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  try {
    const result = await c.env.DB.prepare(
      `SELECT * FROM integrations WHERE tenant_id = ? ORDER BY updated_at DESC`
    )
      .bind(tenantId)
      .all();

    return c.json({ success: true, data: result.results || [] });
  } catch (err: any) {
    console.error("Data sync error:", err);
    return c.json({ success: false, error: "Failed to fetch data sync status" }, 500);
  }
});

/* ─── POST /api/data-sync ─── */
app.post("/api/data-sync", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const { integrationId, source } = await c.req.json();
  if (!integrationId && !source) return c.json({ error: "integrationId or source required" }, 400);

  try {
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `UPDATE integrations SET status = 'syncing', last_sync = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`
    )
      .bind(now, now, integrationId || source, tenantId)
      .run();

    // Log sync activity
    await c.env.DB.prepare(
      `INSERT INTO activities (id, action, details, created_at) VALUES (?, 'sync_triggered', ?, ?)`
    )
      .bind(crypto.randomUUID(), JSON.stringify({ integrationId, source, tenantId }), now)
      .run();

    return c.json({ success: true, message: "Sync triggered" });
  } catch (err: any) {
    console.error("Data sync trigger error:", err);
    return c.json({ success: false, error: "Failed to trigger sync" }, 500);
  }
});

export default app;
