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

/* ─── GET /api/spend/summary ─── */
app.get("/api/spend/summary", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  try {
    const result = await c.env.DB.prepare(
      `SELECT 
        COALESCE(SUM(CASE WHEN status = 'completed' THEN amount_cents ELSE 0 END), 0) as total_spend_cents,
        COALESCE(SUM(CASE WHEN status = 'pending' THEN amount_cents ELSE 0 END), 0) as pending_spend_cents,
        COUNT(*) as transaction_count,
        gateway
       FROM payment_transactions
       WHERE tenant_id = ?
       GROUP BY gateway`
    )
      .bind(tenantId)
      .all();

    return c.json({
      success: true,
      data: result.results || [],
    });
  } catch (err: any) {
    console.error("Spend summary error:", err);
    return c.json({ success: false, error: "Failed to fetch spend summary" }, 500);
  }
});

/* ─── GET /api/spend/trend ─── */
app.get("/api/spend/trend", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const period = c.req.query("period") || "30d";
  const days = period === "7d" ? 7 : period === "90d" ? 90 : 30;

  try {
    const result = await c.env.DB.prepare(
      `SELECT 
        date(created_at) as date,
        SUM(amount_cents) as daily_spend_cents,
        COUNT(*) as transaction_count
       FROM payment_transactions
       WHERE tenant_id = ? AND created_at > datetime('now', '-${days} days')
       GROUP BY date(created_at)
       ORDER BY date ASC`
    )
      .bind(tenantId)
      .all();

    return c.json({
      success: true,
      data: result.results || [],
      period,
    });
  } catch (err: any) {
    console.error("Spend trend error:", err);
    return c.json({ success: false, error: "Failed to fetch spend trend" }, 500);
  }
});

export default app;
