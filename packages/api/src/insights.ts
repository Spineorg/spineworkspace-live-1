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

/* ─── GET /api/insights/patterns ─── */
app.get("/api/insights/patterns", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const entityType = c.req.query("type") || "all";
  const period = c.req.query("period") || "30d";
  const limit = parseInt(c.req.query("limit") || "20");

  try {
    // Pattern detection: find entities with status changes, repeated sources, etc.
    let query = `
      SELECT 
        type,
        source,
        status,
        COUNT(*) as count,
        MAX(updated_at) as last_updated
      FROM entities
      WHERE tenant_id = ?
    `;
    const values: any[] = [tenantId];

    if (entityType !== "all") {
      query += " AND type = ?";
      values.push(entityType);
    }

    query += " GROUP BY type, source, status ORDER BY count DESC LIMIT ?";
    values.push(limit);

    const result = await c.env.DB.prepare(query)
      .bind(...values)
      .all();

    // Find hot entities (most active in period)
    const hotEntities = await c.env.DB.prepare(
      `SELECT e.*, COUNT(a.id) as activity_count
       FROM entities e
       LEFT JOIN activities a ON e.id = a.entity_id
       WHERE e.tenant_id = ? AND a.created_at > datetime('now', '-${period === "7d" ? "7" : period === "90d" ? "90" : "30"} days')
       GROUP BY e.id
       ORDER BY activity_count DESC
       LIMIT 10`
    )
      .bind(tenantId)
      .all();

    return c.json({
      success: true,
      data: {
        patterns: result.results || [],
        hotEntities: hotEntities.results || [],
        period,
      },
    });
  } catch (err: any) {
    console.error("Insights patterns error:", err);
    return c.json({ success: false, error: "Failed to analyze patterns" }, 500);
  }
});

export default app;
