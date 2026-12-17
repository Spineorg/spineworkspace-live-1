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

/* ─── GET /api/cs/health-score ─── */
app.get("/api/cs/health-score", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const entityId = c.req.query("entity_id");
  if (!entityId) return c.json({ error: "entity_id required" }, 400);

  try {
    const entity = await c.env.DB.prepare("SELECT * FROM entities WHERE id = ? AND tenant_id = ?")
      .bind(entityId, tenantId)
      .first();

    if (!entity) return c.json({ error: "Entity not found" }, 404);

    const metadata = entity.metadata ? JSON.parse(entity.metadata as string) : {};
    const activities = await c.env.DB.prepare(
      "SELECT COUNT(*) as activity_count FROM activities WHERE entity_id = ? AND created_at > datetime('now', '-30 days')"
    )
      .bind(entityId)
      .first();

    const activityCount = (activities?.activity_count as number) || 0;
    const lastUpdated = entity.updated_at as string;
    const daysSinceUpdate = Math.floor(
      (Date.now() - new Date(lastUpdated).getTime()) / (1000 * 60 * 60 * 24)
    );

    // Simple health score algorithm: 100 - (days since update * 2) + (activity count * 5)
    let score = 100 - daysSinceUpdate * 2 + activityCount * 5;
    score = Math.max(0, Math.min(100, score));

    let status = "healthy";
    if (score < 40) status = "at_risk";
    else if (score < 70) status = "needs_attention";

    return c.json({
      success: true,
      data: {
        entityId,
        score,
        status,
        factors: {
          daysSinceUpdate,
          activityCount30d: activityCount,
        },
        metadata,
      },
    });
  } catch (err: any) {
    console.error("Health score error:", err);
    return c.json({ success: false, error: "Failed to calculate health score" }, 500);
  }
});

/* ─── POST /api/cs/health-score ─── */
app.post("/api/cs/health-score", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const { entityId, customScore, notes } = await c.req.json();
  if (!entityId) return c.json({ error: "entity_id required" }, 400);

  try {
    await c.env.DB.prepare(
      `UPDATE entities SET metadata = json_patch(COALESCE(metadata, '{}'), json_object('health_score', ?, 'health_score_notes', ?, 'health_score_updated_at', ?)) WHERE id = ? AND tenant_id = ?`
    )
      .bind(customScore, notes || "", new Date().toISOString(), entityId, tenantId)
      .run();

    return c.json({ success: true, data: { entityId, customScore, notes } });
  } catch (err: any) {
    console.error("Health score update error:", err);
    return c.json({ success: false, error: "Failed to update health score" }, 500);
  }
});

export default app;
