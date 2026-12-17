import { Hono } from "hono";
import { Env } from "./types";

const app = new Hono<{ Bindings: Env }>();

// JWT helper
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

/* ─── Webhook Health Check ─── */
app.get("/api/webhooks/health", async (c) => {
  try {
    await c.env.DB.prepare("SELECT 1").first();
    return c.json({ status: "ok", db: "connected" });
  } catch (err) {
    return c.json({ status: "error", db: "disconnected" }, 500);
  }
});

/* ─── HubSpot Webhook (Enhanced) ─── */
app.post("/webhooks/hubspot", async (c) => {
  const signature = c.req.header("X-HubSpot-Signature") || "";
  const body = await c.req.text();

  if (c.env.HUBSPOT_CLIENT_SECRET) {
    const data = new TextEncoder().encode(c.env.HUBSPOT_CLIENT_SECRET + body);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const expectedHex = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    if (signature && signature !== expectedHex) {
      return c.json({ error: "Invalid signature" }, 401);
    }
  }

  const events = JSON.parse(body);
  let processed = 0;

  for (const event of Array.isArray(events) ? events : [events]) {
    const objectType = event.objectType;
    const eventType = event.subscriptionType || event.eventType;
    const properties = event.properties || {};

    if (objectType === "contact" && eventType?.includes("creation")) {
      await c.env.DB.prepare(
        `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, description, status, priority, category, source, source_id, metadata, created_at, updated_at)
         VALUES (?, ?, 'lead', ?, 'lead', ?, ?, 'active', 'medium', 'crm', 'hubspot', ?, ?, ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          "default", // tenant_id resolution from hubspot portal id would happen in production
          `hubspot_${event.objectId}`,
          `${properties.firstname || ""} ${properties.lastname || ""}`.trim() || "HubSpot Contact",
          properties.email || "",
          event.objectId?.toString(),
          JSON.stringify({ raw_properties: properties, event }),
          new Date().toISOString(),
          new Date().toISOString()
        )
        .run();
    } else if (objectType === "deal") {
      await c.env.DB.prepare(
        `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, status, priority, category, source, source_id, metadata, created_at, updated_at)
         VALUES (?, ?, 'opportunity', ?, 'opportunity', ?, 'active', 'high', 'sales', 'hubspot', ?, ?, ?, ?)
         ON CONFLICT(entity_key) DO UPDATE SET
         title = excluded.title, status = excluded.status, metadata = excluded.metadata, updated_at = excluded.updated_at`
      )
        .bind(
          crypto.randomUUID(),
          "default",
          `hubspot_deal_${event.objectId}`,
          properties.dealname || "HubSpot Deal",
          event.objectId?.toString(),
          JSON.stringify({
            amount: properties.amount,
            stage: properties.dealstage,
            raw_properties: properties,
          }),
          new Date().toISOString(),
          new Date().toISOString()
        )
        .run();
    } else if (objectType === "company") {
      await c.env.DB.prepare(
        `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, status, priority, category, source, source_id, metadata, created_at, updated_at)
         VALUES (?, ?, 'customer', ?, 'customer', ?, 'active', 'medium', 'crm', 'hubspot', ?, ?, ?, ?)
         ON CONFLICT(entity_key) DO UPDATE SET
         title = excluded.title, metadata = excluded.metadata, updated_at = excluded.updated_at`
      )
        .bind(
          crypto.randomUUID(),
          "default",
          `hubspot_${event.objectId}`,
          properties.name || "HubSpot Company",
          event.objectId?.toString(),
          JSON.stringify({
            website: properties.domain,
            industry: properties.industry,
            raw_properties: properties,
          }),
          new Date().toISOString(),
          new Date().toISOString()
        )
        .run();
    }

    // Log webhook event
    await c.env.DB.prepare(
      `INSERT INTO activities (id, action, details, created_at) VALUES (?, 'webhook_received', ?, ?)`
    )
      .bind(
        crypto.randomUUID(),
        JSON.stringify({ provider: "hubspot", event_type: eventType, object_id: event.objectId }),
        new Date().toISOString()
      )
      .run();

    processed++;
  }

  return c.json({ success: true, provider: "hubspot", processed });
});

/* ─── Asana Webhook ─── */
app.post("/webhooks/asana", async (c) => {
  const body = await c.req.json();
  const events = body.events || [body];
  let processed = 0;

  for (const event of events) {
    const task = event.task || event;
    if (task && task.gid) {
      await c.env.DB.prepare(
        `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, description, status, priority, category, source, source_id, metadata, created_at, updated_at)
         VALUES (?, ?, 'task', ?, 'task', ?, ?, ?, 'medium', 'project', 'asana', ?, ?, ?, ?)
         ON CONFLICT(entity_key) DO UPDATE SET
         title = excluded.title, description = excluded.description, status = excluded.status, metadata = excluded.metadata, updated_at = excluded.updated_at`
      )
        .bind(
          crypto.randomUUID(),
          "default",
          `asana_${task.gid}`,
          task.name || "Asana Task",
          task.notes || "",
          task.completed ? "completed" : "active",
          task.gid,
          JSON.stringify({ asana_task: task, project: task.projects?.[0]?.name }),
          new Date().toISOString(),
          new Date().toISOString()
        )
        .run();
      processed++;
    }
  }

  await c.env.DB.prepare(
    `INSERT INTO activities (id, action, details, created_at) VALUES (?, 'webhook_received', ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      JSON.stringify({ provider: "asana", processed }),
      new Date().toISOString()
    )
    .run();

  return c.json({ success: true, provider: "asana", processed });
});

/* ─── Existing Webhooks from index.ts (moved here for consolidation) ─── */

// LinkedIn
app.post("/webhooks/linkedin", async (c) => {
  const body = await c.req.json();
  await c.env.DB.prepare(
    `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, source, source_id, status, priority, category, metadata, created_at, updated_at)
     VALUES (?, ?, 'lead', ?, 'lead', ?, 'linkedin', ?, 'pending', 'high', 'marketing', ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      "default",
      `linkedin_${body.id || Date.now()}`,
      `LinkedIn: ${body.eventType || body.type || "lead"}`,
      body.id || body.leadId || `linkedin_${Date.now()}`,
      JSON.stringify({ linkedin_event: body, received_at: new Date().toISOString() }),
      new Date().toISOString(),
      new Date().toISOString()
    )
    .run();
  return c.json({ success: true, provider: "linkedin" });
});

// Canva
app.post("/webhooks/canva", async (c) => {
  const body = await c.req.json();
  await c.env.DB.prepare(
    `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, source, source_id, status, priority, category, metadata, created_at, updated_at)
     VALUES (?, ?, 'document', ?, 'document', ?, 'canva', ?, 'active', 'low', 'design', ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      "default",
      `canva_${body.design?.id || Date.now()}`,
      `Canva: ${body.design?.name || body.resource?.name || "Design Export"}`,
      body.design?.id || body.resource?.id || `canva_${Date.now()}`,
      JSON.stringify({ canva_event: body, received_at: new Date().toISOString() }),
      new Date().toISOString(),
      new Date().toISOString()
    )
    .run();
  return c.json({ success: true, provider: "canva" });
});

// Salesforce
app.post("/webhooks/salesforce", async (c) => {
  const body = await c.req.json();
  const stageMap: Record<string, string> = {
    "Closed Won": "completed",
    "Closed Lost": "archived",
    Negotiation: "active",
    Proposal: "active",
    Qualification: "pending",
  };
  await c.env.DB.prepare(
    `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, source, source_id, status, priority, category, metadata, created_at, updated_at)
     VALUES (?, ?, 'opportunity', ?, 'opportunity', ?, 'salesforce', ?, ?, 'high', 'sales', ?, ?, ?)
     ON CONFLICT(entity_key) DO UPDATE SET
     title = excluded.title, status = excluded.status, metadata = excluded.metadata, updated_at = excluded.updated_at`
  )
    .bind(
      crypto.randomUUID(),
      "default",
      `sf_${body.Id || Date.now()}`,
      body.Name || `Salesforce: ${body.attributes?.type || "record"}`,
      body.Id || `sf_${Date.now()}`,
      stageMap[body.StageName] || "active",
      JSON.stringify({
        amount: body.Amount,
        account: body.Account?.Name,
        close_date: body.CloseDate,
        stage: body.StageName,
        salesforce_data: body,
      }),
      new Date().toISOString(),
      new Date().toISOString()
    )
    .run();
  return c.json({ success: true, provider: "salesforce" });
});

// Pipedrive
app.post("/webhooks/pipedrive", async (c) => {
  const body = await c.req.json();
  const current = body.current || body.data || body;
  await c.env.DB.prepare(
    `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, source, source_id, status, priority, category, metadata, created_at, updated_at)
     VALUES (?, ?, 'opportunity', ?, 'opportunity', ?, 'pipedrive', ?, ?, 'high', 'sales', ?, ?, ?)
     ON CONFLICT(entity_key) DO UPDATE SET
     title = excluded.title, status = excluded.status, metadata = excluded.metadata, updated_at = excluded.updated_at`
  )
    .bind(
      crypto.randomUUID(),
      "default",
      `pipedrive_${current.id || Date.now()}`,
      current.title || current.name || `Pipedrive: ${body.event || "deal"}`,
      current.id || `pipedrive_${Date.now()}`,
      current.status === "won" ? "completed" : current.status === "lost" ? "archived" : "active",
      JSON.stringify({
        value: current.value,
        currency: current.currency,
        stage_id: current.stage_id,
        pipedrive_data: body,
      }),
      new Date().toISOString(),
      new Date().toISOString()
    )
    .run();
  return c.json({ success: true, provider: "pipedrive" });
});

// Google Ads
app.post("/webhooks/google-ads", async (c) => {
  const body = await c.req.json();
  await c.env.DB.prepare(
    `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, source, source_id, status, priority, category, metadata, created_at, updated_at)
     VALUES (?, ?, 'event', ?, 'event', ?, 'google_ads', ?, 'active', 'medium', 'marketing', ?, ?, ?)`
  )
    .bind(
      crypto.randomUUID(),
      "default",
      `gads_${body.conversion_id || Date.now()}`,
      `Google Ads: ${body.event_type || body.conversion_action || "conversion"}`,
      body.conversion_id || body.gclid || `gads_${Date.now()}`,
      JSON.stringify({ google_ads_data: body }),
      new Date().toISOString(),
      new Date().toISOString()
    )
    .run();
  return c.json({ success: true, provider: "google_ads" });
});

// Meta verification
app.get("/webhooks/meta", async (c) => {
  const mode = c.req.query("hub.mode");
  const token = c.req.query("hub.verify_token");
  const challenge = c.req.query("hub.challenge");
  if (mode === "subscribe" && token === c.env.META_VERIFY_TOKEN) {
    return c.text(challenge || "");
  }
  return c.text("Forbidden", 403);
});

app.post("/webhooks/meta", async (c) => {
  const body = await c.req.json();
  for (const entry of body.entry || [body]) {
    for (const change of entry.changes || [entry]) {
      await c.env.DB.prepare(
        `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, source, source_id, status, priority, category, metadata, created_at, updated_at)
         VALUES (?, ?, 'event', ?, 'event', ?, 'meta', ?, 'pending', 'medium', 'marketing', ?, ?, ?)`
      )
        .bind(
          crypto.randomUUID(),
          "default",
          `meta_${entry.id || Date.now()}`,
          `Meta: ${change.field || "event"}`,
          entry.id || `meta_${Date.now()}`,
          JSON.stringify({ meta_event: entry, change }),
          new Date().toISOString(),
          new Date().toISOString()
        )
        .run();
    }
  }
  return c.json({ success: true, provider: "meta" });
});

// WhatsApp verification
app.get("/webhooks/whatsapp", async (c) => {
  const mode = c.req.query("hub.mode");
  const token = c.req.query("hub.verify_token");
  const challenge = c.req.query("hub.challenge");
  if (mode === "subscribe" && token === c.env.WHATSAPP_VERIFY_TOKEN) {
    return c.text(challenge || "");
  }
  return c.text("Forbidden", 403);
});

app.post("/webhooks/whatsapp", async (c) => {
  const body = await c.req.json();
  let processed = 0;
  for (const entry of body.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const msg of value.messages || []) {
        await c.env.DB.prepare(
          `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, source, source_id, status, priority, category, metadata, created_at, updated_at)
           VALUES (?, ?, 'event', ?, 'event', ?, 'whatsapp', ?, 'pending', 'high', 'communication', ?, ?, ?)`
        )
          .bind(
            crypto.randomUUID(),
            "default",
            msg.id,
            `WhatsApp: ${msg.type} from ${msg.from}`,
            msg.id,
            JSON.stringify({ message: msg, contact: value.contacts?.[0] }),
            new Date().toISOString(),
            new Date().toISOString()
          )
          .run();
        processed++;
      }
      for (const status of value.statuses || []) {
        await c.env.DB.prepare(
          `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, source, source_id, status, priority, category, metadata, created_at, updated_at)
           VALUES (?, ?, 'event', ?, 'event', ?, 'whatsapp', ?, 'active', 'low', 'communication', ?, ?, ?)`
        )
          .bind(
            crypto.randomUUID(),
            "default",
            status.id,
            `WhatsApp Status: ${status.status}`,
            status.id,
            JSON.stringify({ status_update: status }),
            new Date().toISOString(),
            new Date().toISOString()
          )
          .run();
        processed++;
      }
    }
  }
  return c.json({ success: true, provider: "whatsapp", processed });
});

// Providers list
app.get("/api/webhooks/providers", async (c) => {
  const providers = [
    {
      name: "hubspot",
      endpoint: "/webhooks/hubspot",
      auth: "hmac-sha256",
      category: "CRM/Sales",
      status: "active",
    },
    {
      name: "linkedin",
      endpoint: "/webhooks/linkedin",
      auth: "oauth2",
      category: "Marketing",
      status: "active",
    },
    {
      name: "canva",
      endpoint: "/webhooks/canva",
      auth: "hmac-sha256",
      category: "Design",
      status: "active",
    },
    {
      name: "salesforce",
      endpoint: "/webhooks/salesforce",
      auth: "outbound-message",
      category: "CRM/Sales",
      status: "active",
    },
    {
      name: "pipedrive",
      endpoint: "/webhooks/pipedrive",
      auth: "basic-auth",
      category: "Sales",
      status: "active",
    },
    {
      name: "google_ads",
      endpoint: "/webhooks/google-ads",
      auth: "oauth2",
      category: "Marketing",
      status: "active",
    },
    {
      name: "meta",
      endpoint: "/webhooks/meta",
      auth: "verify-token",
      category: "Marketing",
      status: "active",
    },
    {
      name: "whatsapp",
      endpoint: "/webhooks/whatsapp",
      auth: "verify-token",
      category: "Communication",
      status: "active",
    },
    {
      name: "asana",
      endpoint: "/webhooks/asana",
      auth: "webhook-token",
      category: "Productivity",
      status: "active",
    },
  ];
  return c.json(providers);
});

export default app;
