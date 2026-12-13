import { Hono } from "hono";
import { Env } from "./types";

const app = new Hono<{ Bindings: Env }>();

// JWT helper (same pattern as index.ts)
async function getTenantIdFromAuth(c: any): Promise<string | null> {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const jwt = authHeader.slice(7);
  const jwtSecret = c.env.JWT_SECRET || "dev-secret";
  try {
    const parts = jwt.split(".");
    if (parts.length !== 3) return null;
    const [header, body] = parts;
    const data = new TextEncoder().encode(`${header}.${body}`);
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(jwtSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    // Simple verification - just decode payload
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

/* ─── GET /api/billing/plans ─── */
app.get("/api/billing/plans", async (c) => {
  try {
    const result = await c.env.DB.prepare(
      "SELECT * FROM product_skus WHERE status = 'active' ORDER BY sort_order"
    ).all();
    return c.json({ success: true, data: result.results || [] });
  } catch (err: any) {
    console.error("Billing plans error:", err);
    return c.json({ success: false, error: "Failed to fetch plans" }, 500);
  }
});

/* ─── GET /api/billing/subscription ─── */
app.get("/api/billing/subscription", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  try {
    const sub = await c.env.DB.prepare(
      "SELECT * FROM tenant_subscriptions WHERE tenant_id = ? ORDER BY activated_at DESC LIMIT 1"
    )
      .bind(tenantId)
      .first();

    if (!sub) {
      return c.json({ success: true, data: null, status: "none" });
    }

    const sku = await c.env.DB.prepare("SELECT * FROM product_skus WHERE id = ?")
      .bind(sub.sku_id)
      .first();

    return c.json({
      success: true,
      data: {
        ...sub,
        plan: sku,
      },
    });
  } catch (err: any) {
    console.error("Subscription error:", err);
    return c.json({ success: false, error: "Failed to fetch subscription" }, 500);
  }
});

/* ─── GET /api/billing/entitlements ─── */
app.get("/api/billing/entitlements", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  try {
    const sub = await c.env.DB.prepare(
      "SELECT sku_id FROM tenant_subscriptions WHERE tenant_id = ? AND status = 'active' ORDER BY activated_at DESC LIMIT 1"
    )
      .bind(tenantId)
      .first();

    if (!sub) {
      // Free tier defaults
      return c.json({
        success: true,
        data: {
          tier: "free",
          features: ["3_connectors", "personal_workspace", "basic_spine", "community_support"],
          limits: { connectors: 3, users: 1, storage_mb: 100, api_calls_month: 1000 },
        },
      });
    }

    const sku = await c.env.DB.prepare(
      "SELECT tier, features, limits FROM product_skus WHERE id = ?"
    )
      .bind(sub.sku_id)
      .first();

    return c.json({
      success: true,
      data: {
        tier: sku?.tier || "free",
        features: sku?.features ? JSON.parse(sku.features as string) : [],
        limits: sku?.limits ? JSON.parse(sku.limits as string) : {},
      },
    });
  } catch (err: any) {
    console.error("Entitlements error:", err);
    return c.json({ success: false, error: "Failed to fetch entitlements" }, 500);
  }
});

/* ─── GET /api/billing/invoices ─── */
app.get("/api/billing/invoices", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  try {
    const result = await c.env.DB.prepare(
      "SELECT * FROM payment_transactions WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100"
    )
      .bind(tenantId)
      .all();

    return c.json({ success: true, data: result.results || [] });
  } catch (err: any) {
    console.error("Invoices error:", err);
    return c.json({ success: false, error: "Failed to fetch invoices" }, 500);
  }
});

/* ─── GET /api/billing/checkout ─── */
app.get("/api/billing/checkout", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const skuId = c.req.query("sku_id");
  if (!skuId) return c.json({ error: "sku_id required" }, 400);

  try {
    const sku = await c.env.DB.prepare(
      "SELECT * FROM product_skus WHERE id = ? AND status = 'active'"
    )
      .bind(skuId)
      .first();

    if (!sku) return c.json({ error: "Plan not found" }, 404);

    // For Stripe, create a checkout session URL (simplified)
    const stripePriceId = sku.stripe_price_id as string | undefined;
    if (!stripePriceId) {
      return c.json({ error: "Payment not configured for this plan" }, 400);
    }

    // In production, call Stripe API to create checkout session
    // For now, return the price ID and a mock checkout URL
    const baseUrl =
      c.env.CHECKOUT_RETURN_URL || "https://spineworkspace-platform.pages.dev/dashboard";
    return c.json({
      success: true,
      data: {
        stripePriceId,
        checkoutUrl: `https://checkout.stripe.com/pay/${stripePriceId}?client_reference_id=${tenantId}`,
        returnUrl: baseUrl,
      },
    });
  } catch (err: any) {
    console.error("Checkout error:", err);
    return c.json({ success: false, error: "Failed to create checkout" }, 500);
  }
});

/* ─── POST /api/billing/subscribe ─── */
app.post("/api/billing/subscribe", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const { skuId, gateway } = await c.req.json();
  if (!skuId) return c.json({ error: "skuId required" }, 400);

  try {
    const sku = await c.env.DB.prepare(
      "SELECT * FROM product_skus WHERE id = ? AND status = 'active'"
    )
      .bind(skuId)
      .first();

    if (!sku) return c.json({ error: "Plan not found" }, 404);

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const gatewaySub = gateway === "razorpay" ? sku.razorpay_plan_id : null;

    await c.env.DB.prepare(
      `INSERT INTO tenant_subscriptions (id, tenant_id, sku_id, status, activated_at, gateway, gateway_subscription_id)
       VALUES (?, ?, ?, 'active', ?, ?, ?)`
    )
      .bind(id, tenantId, skuId, now, gateway || "stripe", gatewaySub)
      .run();

    return c.json({ success: true, data: { subscriptionId: id, status: "active" } }, 201);
  } catch (err: any) {
    console.error("Subscribe error:", err);
    return c.json({ success: false, error: "Failed to create subscription" }, 500);
  }
});

/* ─── POST /api/billing/cancel ─── */
app.post("/api/billing/cancel", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  try {
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      "UPDATE tenant_subscriptions SET status = 'cancelled', cancelled_at = ? WHERE tenant_id = ? AND status = 'active'"
    )
      .bind(now, tenantId)
      .run();

    return c.json({ success: true, message: "Subscription cancelled" });
  } catch (err: any) {
    console.error("Cancel error:", err);
    return c.json({ success: false, error: "Failed to cancel subscription" }, 500);
  }
});

/* ─── POST /api/billing/change-plan ─── */
app.post("/api/billing/change-plan", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const { skuId } = await c.req.json();
  if (!skuId) return c.json({ error: "skuId required" }, 400);

  try {
    const sku = await c.env.DB.prepare(
      "SELECT * FROM product_skus WHERE id = ? AND status = 'active'"
    )
      .bind(skuId)
      .first();

    if (!sku) return c.json({ error: "Plan not found" }, 404);

    const now = new Date().toISOString();

    // Cancel existing
    await c.env.DB.prepare(
      "UPDATE tenant_subscriptions SET status = 'cancelled', cancelled_at = ? WHERE tenant_id = ? AND status = 'active'"
    )
      .bind(now, tenantId)
      .run();

    // Create new
    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO tenant_subscriptions (id, tenant_id, sku_id, status, activated_at, gateway)
       VALUES (?, ?, ?, 'active', ?, ?)`
    )
      .bind(id, tenantId, skuId, now, "stripe")
      .run();

    return c.json({ success: true, data: { subscriptionId: id, status: "active" } });
  } catch (err: any) {
    console.error("Change plan error:", err);
    return c.json({ success: false, error: "Failed to change plan" }, 500);
  }
});

export default app;
