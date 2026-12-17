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

/* ─── GET /api/goals/progress ─── */
app.get("/api/goals/progress", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  try {
    // Use entities with type 'goal' or 'metric' for goal tracking
    const goals = await c.env.DB.prepare(
      `SELECT * FROM entities WHERE tenant_id = ? AND (type = 'goal' OR category = 'goal') ORDER BY updated_at DESC`
    )
      .bind(tenantId)
      .all();

    const results = (goals.results || []).map((g: any) => {
      const metadata = g.metadata ? JSON.parse(g.metadata) : {};
      const target = metadata.target || 100;
      const current = metadata.current || 0;
      const progress = target > 0 ? Math.round((current / target) * 100) : 0;
      return {
        id: g.id,
        title: g.title,
        status: g.status,
        target,
        current,
        progress,
        dueDate: g.due_date,
        metadata,
      };
    });

    return c.json({ success: true, data: results });
  } catch (err: any) {
    console.error("Goals progress error:", err);
    return c.json({ success: false, error: "Failed to fetch goals" }, 500);
  }
});

/* ─── POST /api/goals/progress ─── */
app.post("/api/goals/progress", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const { goalId, current, notes } = await c.req.json();
  if (!goalId) return c.json({ error: "goalId required" }, 400);

  try {
    const goal = await c.env.DB.prepare("SELECT * FROM entities WHERE id = ? AND tenant_id = ?")
      .bind(goalId, tenantId)
      .first();

    if (!goal) return c.json({ error: "Goal not found" }, 404);

    const metadata = goal.metadata ? JSON.parse(goal.metadata as string) : {};
    metadata.current = current;
    if (notes) metadata.notes = notes;
    metadata.lastUpdated = new Date().toISOString();

    await c.env.DB.prepare(
      `UPDATE entities SET metadata = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`
    )
      .bind(JSON.stringify(metadata), new Date().toISOString(), goalId, tenantId)
      .run();

    return c.json({ success: true, data: { goalId, current, metadata } });
  } catch (err: any) {
    console.error("Goals progress update error:", err);
    return c.json({ success: false, error: "Failed to update goal progress" }, 500);
  }
});

export default app;
