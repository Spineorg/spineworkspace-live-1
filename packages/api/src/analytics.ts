import { Hono } from "hono";
import { Env } from "./types";

const app = new Hono<{ Bindings: Env }>();

/* ─── POST /api/website/track ─── */
app.post("/api/website/track", async (c) => {
  const { event, pageUrl, referrer, sessionId, visitorId, metadata } = await c.req.json();

  try {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      `INSERT INTO activities (id, action, details, created_at)
       VALUES (?, ?, ?, ?)`
    )
      .bind(
        id,
        event || "page_view",
        JSON.stringify({
          pageUrl,
          referrer,
          sessionId,
          visitorId,
          metadata: metadata || {},
          userAgent: c.req.header("User-Agent"),
          ip: c.req.header("CF-Connecting-IP") || c.req.header("X-Forwarded-For") || "unknown",
        }),
        now
      )
      .run();

    return c.json({ success: true, tracked: true });
  } catch (err: any) {
    console.error("Website track error:", err);
    return c.json({ success: false, error: "Tracking failed" }, 500);
  }
});

export default app;
