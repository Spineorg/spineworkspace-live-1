import { Hono } from "hono";
import { cors } from "hono/cors";
import { Env, Entity, Metric, EntityType, OnboardingSession, TenantSpineConfig } from "./types";
import * as db from "./db";
import { processCommand, processWithClaude } from "./ai";
import personaMatrix from "../../config/persona-matrix.json";

// Persona matrix types
interface PersonaDepartment {
  id: string;
  name: string;
  ctx: string;
  subRoles: string[];
  defaultGreeting: string;
  entityVocabulary: string[];
  kpis: string[];
  suggestedConnectors: string[];
  northStarMetric: string;
  twinGrammar: string;
  governanceDefaults: Record<string, unknown>;
}

interface PersonaIndustry {
  id: string;
  name: string;
  fields: string[];
  compliance: string[];
  verticalConnectors: string[];
}

interface PersonaMatrix {
  departments: PersonaDepartment[];
  industries: PersonaIndustry[];
  governancePostures: Record<string, Record<string, unknown>>;
  greetingLines: Record<string, { overnight: string; critical: string; invite: string; chips: string[] }>;
}

const matrix = personaMatrix as PersonaMatrix;

import authRoutes from "./auth";
import billingRoutes from "./billing";
import webhookRoutes from "./webhooks";
import insightsRoutes from "./insights";
import spendRoutes from "./spend";
import csRoutes from "./cs";
import goalsRoutes from "./goals";
import syncRoutes from "./sync";
import analyticsRoutes from "./analytics";
// import mcpRoutes from "./mcp";
// import adkRoutes from "./adk-routes";
// import capabilityRoutes from "./capability-routes";

const app = new Hono<{ Bindings: Env }>();

// Mount sub-routers
app.route("/", authRoutes);
app.route("/", billingRoutes);
app.route("/", webhookRoutes);
app.route("/", insightsRoutes);
app.route("/", spendRoutes);
app.route("/", csRoutes);
app.route("/", goalsRoutes);
app.route("/", syncRoutes);
app.route("/", analyticsRoutes);
// app.route("/", mcpRoutes);
// app.route("/", adkRoutes);
// app.route("/", capabilityRoutes);

// JWT helpers
function encodeBase64Url(data: string): string {
  const bytes = new TextEncoder().encode(data);
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(str: string): string {
  const padding = "=".repeat((4 - (str.length % 4)) % 4);
  const base64 = str.replace(/-/g, "+").replace(/_/g, "/") + padding;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function signJWT(payload: object, secret: string): Promise<string> {
  const header = encodeBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = encodeBase64Url(JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000) }));
  const data = new TextEncoder().encode(`${header}.${body}`);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, data);
  let binary = "";
  const sigBytes = new Uint8Array(signature);
  for (const b of sigBytes) {
    binary += String.fromCharCode(b);
  }
  const sig = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${header}.${body}.${sig}`;
}

async function verifyJWT(token: string, secret: string): Promise<Record<string, unknown> | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const data = new TextEncoder().encode(`${header}.${body}`);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  let binary = "";
  for (let i = 0; i < sig.length; i++) {
    const c = sig[i];
    if (c === "-") binary += "+";
    else if (c === "_") binary += "/";
    else binary += c;
  }
  const padding = "=".repeat((4 - (binary.length % 4)) % 4);
  const sigBytes = Uint8Array.from(atob(binary + padding), (c) => c.charCodeAt(0));
  const valid = await crypto.subtle.verify("HMAC", key, sigBytes, data);
  if (!valid) return null;
  try {
    return JSON.parse(decodeBase64Url(body));
  } catch {
    return null;
  }
}

// Persona derivation helpers
function derivePersona(department: string, subRole: string, industry: string) {
  const dept = matrix.departments.find(
    (d) => d.id === department || d.name.toLowerCase() === department.toLowerCase()
  );
  const ind = matrix.industries.find(
    (i) => i.id === industry || i.name.toLowerCase() === industry.toLowerCase()
  );

  const enabled_entities = dept ? [...dept.entityVocabulary] : [];
  const north_star_metric = dept?.northStarMetric || "engagement";

  // Derive greeting id
  const subRoleSlug = subRole.toLowerCase().replace(/\s+/g, "_").replace(/-/g, "_");
  const industryId = ind?.id || industry.toLowerCase().replace(/\s+/g, "-").replace(/\//g, "-");
  const deptId = dept?.id || department.toLowerCase().replace(/\s+/g, "-");

  let twin_greeting_id = `${deptId}_${subRoleSlug}_${industryId}`;
  // Check if exact combo exists in greetingLines
  if (!matrix.greetingLines[twin_greeting_id]) {
    // Fall back to department default
    twin_greeting_id = dept?.defaultGreeting || "sales_ae_saas";
  }

  // Governance posture
  const governanceDefaults = dept?.governanceDefaults || {};
  const postureOverride = matrix.governancePostures[deptId] || matrix.governancePostures.default || { syncMode: "soft", confidenceThreshold: 0.7, autoApprove: false };
  const governance_posture = { ...governanceDefaults, ...postureOverride };

  return { enabled_entities, north_star_metric, twin_greeting_id, governance_posture };
}
// CORS for frontend
app.use(
  "*",
  cors({
    origin: [
      "http://localhost:3000",
      "https://hub-controller.pages.dev",
      "https://1d15f5c7.hub-controller.pages.dev",
      "https://spineworkspace-platform.pages.dev",
    ],
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
  })
);

// Health check
app.get("/", (c) => c.json({ status: "ok", service: "hub-controller-api" }));
app.get("/api", (c) => c.json({ status: "ok", version: "1.0.0" }));

// ============ AI Command Endpoint ============
app.post("/api/command", async (c) => {
  const { input, useAdvanced } = await c.req.json();
  if (!input) {
    return c.json({ error: "Input required" }, 400);
  }

  const result = useAdvanced
    ? await processWithClaude(c.env, input)
    : await processCommand(c.env, input);

  // Log the command (with tenant context if available)
  await c.env.DB.prepare(
    `
    INSERT INTO ai_commands (id, input, intent, entities_affected, response, success, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `
  )
    .bind(
      crypto.randomUUID(),
      input,
      result.intent,
      result.entities ? JSON.stringify(result.entities.map((e) => e.id)) : null,
      result.message,
      1,
      new Date().toISOString()
    )
    .run();

  return c.json(result);
});

// ============ Entities CRUD ============
app.get("/api/entities", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  const type = c.req.query("type") as EntityType | undefined;
  const status = c.req.query("status") as
    | "active"
    | "completed"
    | "archived"
    | "blocked"
    | "pending"
    | undefined;
  const category = c.req.query("category");
  const owner = c.req.query("owner");
  const source = c.req.query("source");
  const limit = parseInt(c.req.query("limit") || "100");
  const offset = parseInt(c.req.query("offset") || "0");

  const entities = await db.listEntities(c.env.DB, tenantId, {
    type,
    status,
    category: category || undefined,
    owner: owner || undefined,
    source: source || undefined,
    limit,
    offset,
  });

  return c.json(entities);
});

app.get("/api/entities/search", async (c) => {
  const q = c.req.query("q");
  if (!q) {
    return c.json({ error: "Query required" }, 400);
  }
  const entities = await db.searchEntities(c.env.DB, q);
  return c.json(entities);
});

app.get("/api/entities/:id", async (c) => {
  const entity = await db.getEntity(c.env.DB, c.req.param("id"));
  if (!entity) {
    return c.json({ error: "Not found" }, 404);
  }
  return c.json(entity);
});

app.post("/api/entities", async (c) => {
  try {
    const tenantId = await getTenantIdFromAuth(c);
    if (!tenantId) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const data = await c.req.json();
    const entity = await db.createEntity(c.env.DB, tenantId, data);
    await db.logActivity(c.env.DB, {
      entity_id: entity.id,
      action: "created",
    });
    return c.json(entity, 201);
  } catch (err: any) {
    console.error("Create entity error:", err);
    return c.json({ error: err.message || "Create failed", stack: err.stack }, 500);
  }
});

app.put("/api/entities/:id", async (c) => {
  const data = await c.req.json();
  const entity = await db.updateEntity(c.env.DB, c.req.param("id"), data);
  if (!entity) {
    return c.json({ error: "Not found" }, 404);
  }
  await db.logActivity(c.env.DB, {
    entity_id: entity.id,
    action: "updated",
    details: { changes: data },
  });
  return c.json(entity);
});

app.delete("/api/entities/:id", async (c) => {
  const deleted = await db.deleteEntity(c.env.DB, c.req.param("id"));
  if (!deleted) {
    return c.json({ error: "Not found" }, 404);
  }
  return c.json({ success: true });
});

// ============ Type-specific aliases ============
// Projects
app.get("/api/projects", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  const entities = await db.listEntities(c.env.DB, tenantId, { type: "project" });
  return c.json(entities);
});

app.post("/api/projects", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  const data = await c.req.json();
  const entity = await db.createEntity(c.env.DB, tenantId, { ...data, type: "project" });
  return c.json(entity, 201);
});

// Tasks
app.get("/api/tasks", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  const entities = await db.listEntities(c.env.DB, tenantId, { type: "task" });
  return c.json(entities);
});

// Customers
app.get("/api/customers", async (c) => {
  const entities = await db.listEntities(c.env.DB, { type: "customer" });
  // Transform to expected format
  const customers = entities.map((e) => ({
    id: e.id,
    name: e.title,
    status: e.status,
    mrr: (e.metadata as Record<string, number>)?.mrr || 0,
    healthScore: (e.metadata as Record<string, number>)?.healthScore || 0,
    lastActivity: e.updated_at,
  }));
  return c.json(customers);
});

// Opportunities (Salesforce)
app.get("/api/integrations/salesforce/opportunities", async (c) => {
  const entities = await db.listEntities(c.env.DB, { type: "opportunity" });
  const opportunities = entities.map((e) => ({
    id: e.id,
    name: e.title,
    account: (e.metadata as Record<string, string>)?.account || "",
    stage: e.status,
    amount: (e.metadata as Record<string, number>)?.amount || 0,
    closeDate: e.due_date,
  }));
  return c.json(opportunities);
});

// ============ Metrics ============
app.get("/api/metrics/kpis", async (c) => {
  const category = c.req.query("category");
  const period = c.req.query("period");
  const metrics = await db.getMetrics(c.env.DB, category || undefined, period || undefined);
  return c.json(metrics);
});

app.get("/api/metrics/latest", async (c) => {
  const category = c.req.query("category");
  const metrics = await db.getLatestMetrics(c.env.DB, category || undefined);
  return c.json(metrics);
});

app.post("/api/metrics", async (c) => {
  const data = await c.req.json();
  const metric = await db.createMetric(c.env.DB, data);
  return c.json(metric, 201);
});

// ============ Finance ============
app.get("/api/finance/summary", async (c) => {
  const metrics = await db.getLatestMetrics(c.env.DB, "finance");
  return c.json({
    budget: metrics.budget || 1000000,
    actual: metrics.actual || 800000,
    burn: metrics.burn || 80000,
    runwayMonths: metrics.runway || 9,
  });
});

// ============ Marketing ============
app.get("/api/marketing/metrics", async (c) => {
  const metrics = await db.getLatestMetrics(c.env.DB, "marketing");
  return c.json({
    leads: metrics.leads || 0,
    mqls: metrics.mqls || 0,
    cac: metrics.cac || 0,
    roi: metrics.roi || 0,
  });
});

// ============ Team ============
app.get("/api/team/utilization", async (c) => {
  const metrics = await db.getLatestMetrics(c.env.DB, "team");
  return c.json({ overall: metrics.utilization || 72 });
});

app.get("/api/team/members", async (c) => {
  const entities = await db.listEntities(c.env.DB, { type: "team_member" });
  const members = entities.map((e) => ({
    name: e.title,
    role: e.category,
    utilization: (e.metadata as Record<string, number>)?.utilization || 0,
    status: e.status === "active" ? "Active" : "Inactive",
  }));
  return c.json(members);
});

// ============ Digital/IT ============
app.get("/api/digital/systems", async (c) => {
  const entities = await db.listEntities(c.env.DB, { type: "document", category: "system" });
  const systems = entities.map((e) => ({
    name: e.title,
    type: (e.metadata as Record<string, string>)?.type || "Infrastructure",
    status: e.status === "active" ? "Operational" : "Degraded",
    uptime: (e.metadata as Record<string, string>)?.uptime || "99.9%",
  }));
  return c.json(systems);
});

// ============ Ops/Compliance ============
app.get("/api/ops/compliance", async (c) => {
  const entities = await db.listEntities(c.env.DB, { type: "compliance" });
  const items = entities.map((e) => ({
    item: e.title,
    status: e.status === "completed" ? "Complete" : "Pending",
    dueDate: e.due_date || "",
    owner: e.owner || "",
  }));
  return c.json(items);
});

// ============ R&D ============
app.get("/api/rnd/projects", async (c) => {
  const entities = await db.listEntities(c.env.DB, { type: "rnd" });
  const projects = entities.map((e) => ({
    name: e.title,
    category: e.category || "General",
    status: e.status === "active" ? "Active" : e.status === "pending" ? "Planning" : "Completed",
    progress: (e.metadata as Record<string, number>)?.progress || 0,
  }));
  return c.json(projects);
});

// ============ Investors ============
app.get("/api/investors/reports", async (c) => {
  const entities = await db.listEntities(c.env.DB, { type: "document", category: "investor" });
  const reports = entities.map((e) => ({
    title: e.title,
    type: (e.metadata as Record<string, string>)?.type || "Report",
    date: e.created_at,
    status: e.status === "completed" ? "Sent" : "Draft",
  }));
  return c.json(reports);
});

// ============ Docs Hub ============
app.get("/api/integrations/index/docs", async (c) => {
  const entities = await db.listEntities(c.env.DB, { type: "document" });
  const docs = entities.map((e) => ({
    source: e.source || "manual",
    title: e.title,
    url: (e.metadata as Record<string, string>)?.url || "#",
    tags: e.tags || [],
  }));
  return c.json(docs);
});

// ============ Activities ============
app.get("/api/activities", async (c) => {
  const entityId = c.req.query("entity_id");
  const limit = parseInt(c.req.query("limit") || "50");
  const activities = await db.getActivities(c.env.DB, entityId || undefined, limit);
  return c.json(activities);
});

// ============ Dashboard ============
app.get("/api/dashboard", async (c) => {
  try {
    const tenantId = await getTenantIdFromAuth(c);
    if (!tenantId) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const stats = await db.getDashboardStats(c.env.DB, tenantId);
    return c.json(stats);
  } catch (err: any) {
    console.error("Dashboard error:", err);
    return c.json({ error: err.message || "Dashboard failed", stack: err.stack }, 500);
  }
});

// ============ Integrations ============
app.get("/api/integrations", async (c) => {
  const result = await c.env.DB.prepare("SELECT * FROM integrations ORDER BY name").all();
  return c.json(result.results || []);
});

app.post("/api/integrations", async (c) => {
  const { name, type, config } = await c.req.json();
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `
    INSERT INTO integrations (id, name, type, config, status, created_at)
    VALUES (?, ?, ?, ?, 'active', ?)
  `
  )
    .bind(id, name, type, JSON.stringify(config), new Date().toISOString())
    .run();
  return c.json({ id, name, type, status: "active" }, 201);
});

// ============ Webhooks ============

// HubSpot Webhook - CRM contacts, deals, forms
app.post("/webhooks/hubspot", async (c) => {
  const signature = c.req.header("X-HubSpot-Signature") || "";
  const body = await c.req.text();

  // Verify signature (HubSpot uses clientSecret + body for v1 signatures)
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
    await db.createEntity(c.env.DB, {
      type: "event",
      title: `HubSpot: ${event.subscriptionType || event.eventType || "webhook"}`,
      source: "hubspot",
      source_id: `hubspot_${event.objectId || event.eventId || Date.now()}`,
      status: "pending",
      priority: "medium",
      category: "crm",
      metadata: { hubspot_event: event, received_at: new Date().toISOString() },
    });
    processed++;
  }

  await db.logActivity(c.env.DB, {
    action: "webhook_received",
    details: { provider: "hubspot", count: processed },
  });
  return c.json({ success: true, provider: "hubspot", processed });
});

// LinkedIn Webhook - Lead Gen forms, ads
app.post("/webhooks/linkedin", async (c) => {
  const body = await c.req.json();

  await db.createEntity(c.env.DB, {
    type: "lead",
    title: `LinkedIn: ${body.eventType || body.type || "lead"}`,
    source: "linkedin",
    source_id: `linkedin_${body.id || body.leadId || Date.now()}`,
    status: "pending",
    priority: "high",
    category: "marketing",
    metadata: { linkedin_event: body, received_at: new Date().toISOString() },
  });

  await db.logActivity(c.env.DB, { action: "webhook_received", details: { provider: "linkedin" } });
  return c.json({ success: true, provider: "linkedin" });
});

// Canva Webhook - Design exports, brand kit
app.post("/webhooks/canva", async (c) => {
  const body = await c.req.json();

  await db.createEntity(c.env.DB, {
    type: "document",
    title: `Canva: ${body.design?.name || body.resource?.name || "Design Export"}`,
    source: "canva",
    source_id: `canva_${body.design?.id || body.resource?.id || Date.now()}`,
    status: "active",
    priority: "low",
    category: "design",
    metadata: { canva_event: body, received_at: new Date().toISOString() },
  });

  await db.logActivity(c.env.DB, { action: "webhook_received", details: { provider: "canva" } });
  return c.json({ success: true, provider: "canva" });
});

// Salesforce Webhook - Leads, Opportunities, Accounts
app.post("/webhooks/salesforce", async (c) => {
  const body = await c.req.json();

  const stageMap: Record<string, string> = {
    "Closed Won": "completed",
    "Closed Lost": "archived",
    Negotiation: "active",
    Proposal: "active",
    Qualification: "pending",
  };

  await db.createEntity(c.env.DB, {
    type: "opportunity",
    title: body.Name || `Salesforce: ${body.attributes?.type || "record"}`,
    source: "salesforce",
    source_id: body.Id || `sf_${Date.now()}`,
    status: (stageMap[body.StageName] || "active") as
      | "active"
      | "completed"
      | "archived"
      | "blocked"
      | "pending",
    priority: "high",
    category: "sales",
    metadata: {
      amount: body.Amount,
      account: body.Account?.Name,
      close_date: body.CloseDate,
      stage: body.StageName,
      salesforce_data: body,
      received_at: new Date().toISOString(),
    },
  });

  await db.logActivity(c.env.DB, {
    action: "webhook_received",
    details: { provider: "salesforce", type: body.attributes?.type },
  });
  return c.json({ success: true, provider: "salesforce" });
});

// Pipedrive Webhook - Deals, Contacts, Organizations
app.post("/webhooks/pipedrive", async (c) => {
  const body = await c.req.json();
  const current = body.current || body.data || body;

  await db.createEntity(c.env.DB, {
    type: "opportunity",
    title: current.title || current.name || `Pipedrive: ${body.event || "deal"}`,
    source: "pipedrive",
    source_id: `pipedrive_${current.id || Date.now()}`,
    status:
      current.status === "won" ? "completed" : current.status === "lost" ? "archived" : "active",
    priority: "high",
    category: "sales",
    metadata: {
      value: current.value,
      currency: current.currency,
      stage_id: current.stage_id,
      person_id: current.person_id,
      org_id: current.org_id,
      pipedrive_data: body,
      received_at: new Date().toISOString(),
    },
  });

  await db.logActivity(c.env.DB, {
    action: "webhook_received",
    details: { provider: "pipedrive", event: body.event },
  });
  return c.json({ success: true, provider: "pipedrive" });
});

// Google Ads Webhook - Conversions, leads
app.post("/webhooks/google-ads", async (c) => {
  const body = await c.req.json();

  await db.createEntity(c.env.DB, {
    type: "event",
    title: `Google Ads: ${body.event_type || body.conversion_action || "conversion"}`,
    source: "google_ads",
    source_id: body.conversion_id || body.gclid || `gads_${Date.now()}`,
    status: "active",
    priority: "medium",
    category: "marketing",
    metadata: { google_ads_data: body, received_at: new Date().toISOString() },
  });

  await db.logActivity(c.env.DB, {
    action: "webhook_received",
    details: { provider: "google_ads" },
  });
  return c.json({ success: true, provider: "google_ads" });
});

// Facebook/Meta Webhook - Lead ads, conversions
app.get("/webhooks/meta", async (c) => {
  // Verification challenge for Meta webhooks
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
    const changes = entry.changes || [entry];
    for (const change of changes) {
      await db.createEntity(c.env.DB, {
        type: "event",
        title: `Meta: ${change.field || entry.messaging?.[0]?.message ? "message" : "event"}`,
        source: "meta",
        source_id: entry.id || `meta_${Date.now()}`,
        status: "pending",
        priority: "medium",
        category: "marketing",
        metadata: { meta_event: entry, change, received_at: new Date().toISOString() },
      });
    }
  }

  await db.logActivity(c.env.DB, { action: "webhook_received", details: { provider: "meta" } });
  return c.json({ success: true, provider: "meta" });
});

// ============ Search ============
app.get("/api/search", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  const q = c.req.query("q");
  const type = c.req.query("type") || "all";
  const limit = parseInt(c.req.query("limit") || "20");

  if (!q) {
    return c.json({ error: "Query required" }, 400);
  }

  try {
    const searchPattern = `%${q}%`;
    const results: Record<string, unknown[]> = {
      entities: [],
      activities: [],
    };

    // Search entities
    if (type === "all" || type === "entities") {
      const entityResults = await c.env.DB.prepare(
        `SELECT * FROM entities WHERE tenant_id = ? AND (title LIKE ? OR description LIKE ? OR category LIKE ?)
         ORDER BY updated_at DESC LIMIT ?`
      ).bind(tenantId, searchPattern, searchPattern, searchPattern, limit).all();
      results.entities = entityResults.results || [];
    }

    // Search activities
    if (type === "all" || type === "activities") {
      const activityResults = await c.env.DB.prepare(
        `SELECT * FROM activities WHERE action LIKE ? OR details LIKE ?
         ORDER BY created_at DESC LIMIT ?`
      ).bind(searchPattern, searchPattern, limit).all();
      results.activities = activityResults.results || [];
    }

    return c.json(results);
  } catch (err: any) {
    console.error("Search error:", err);
    return c.json({ error: "Search failed" }, 500);
  }
});

// ============ Support ============
app.post("/api/support/contact", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const { subject, message, priority } = await c.req.json();
  if (!subject || !message) {
    return c.json({ error: "Subject and message required" }, 400);
  }

  try {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, description, status, priority, category, metadata, created_at, updated_at)
       VALUES (?, ?, 'task', ?, 'task', ?, ?, 'pending', ?, 'support', ?, ?, ?)`
    ).bind(
      id, tenantId, `support_${id}`, subject, message, priority || "medium",
      JSON.stringify({ subject, message, priority: priority || "medium" }),
      now, now
    ).run();

    return c.json({ success: true, ticketId: id });
  } catch (err: any) {
    console.error("Support contact error:", err);
    return c.json({ error: "Failed to create support ticket" }, 500);
  }
});

// ============ Templates ============
app.get("/api/templates/download", async (c) => {
  const type = c.req.query("type");
  const templates = [
    {
      key: "welcome_email",
      name: "Welcome Email",
      type: "email",
      body: "Welcome to {{company}}!",
    },
    {
      key: "meeting_notes",
      name: "Meeting Notes",
      type: "doc",
      body: "# Meeting Notes\n\n## Attendees\n\n## Agenda\n\n## Action Items",
    },
    {
      key: "ai_summary",
      name: "AI Summary Prompt",
      type: "prompt",
      body: "Summarize the following content in 3 bullet points:",
    },
  ];

  if (type) {
    return c.json({ success: true, data: templates.filter((t) => t.type === type) });
  }
  return c.json({ success: true, data: templates });
});

// ============ Workspace Bootstrap ============
app.post("/api/workspace/bootstrap", async (c) => {
  const tenantId = await getTenantIdFromAuth(c);
  if (!tenantId) return c.json({ error: "Unauthorized" }, 401);

  const { orgName, workspaceName } = await c.req.json();
  const now = new Date().toISOString();

  try {
    // Check if tenant already has entities (bootstrapped)
    const existing = await c.env.DB.prepare(
      "SELECT COUNT(*) as count FROM entities WHERE tenant_id = ?"
    ).bind(tenantId).first();

    const count = (existing?.count as number) || 0;
    const created = count === 0;

    if (created) {
      // Seed default templates as entities
      const templates = [
        { title: "Welcome Email", type: "document", body: "Welcome to {{company}}!" },
        { title: "Meeting Notes", type: "document", body: "# Meeting Notes\n\n## Attendees\n\n## Agenda\n\n## Action Items" },
        { title: "AI Summary Prompt", type: "document", body: "Summarize the following content in 3 bullet points:" },
      ];

      for (const tmpl of templates) {
        const id = crypto.randomUUID();
        await c.env.DB.prepare(
          `INSERT INTO entities (id, tenant_id, entity_type, entity_key, type, title, description, status, priority, category, metadata, created_at, updated_at)
           VALUES (?, ?, 'document', ?, 'document', ?, ?, 'active', 'low', 'template', ?, ?, ?)`
        ).bind(
          id, tenantId, `template_${tmpl.title}`, tmpl.title, tmpl.body,
          JSON.stringify({ template_key: tmpl.title.toLowerCase().replace(/\s+/g, "_"), body: tmpl.body }),
          now, now
        ).run();
      }
    }

    return c.json({ ok: true, tenantId, created });
  } catch (err: any) {
    console.error("Workspace bootstrap error:", err);
    return c.json({ ok: false, error: "Failed to bootstrap workspace" }, 500);
  }
});

// ============ Enhanced Health Check ============
app.get("/api/health", async (c) => {
  try {
    const dbOk = await c.env.DB.prepare("SELECT 1 as ok").first();
    const aiOk = c.env.AI ? true : false;
    return c.json({
      status: "ok",
      service: "hub-controller-api",
      d1: dbOk ? "connected" : "disconnected",
      ai: aiOk ? "connected" : "disconnected",
      env: c.env.ENVIRONMENT || "unknown",
      version: "1.1.0",
    });
  } catch (err: any) {
    return c.json({ status: "error", error: err.message }, 500);
  }
});

// ============ Webhooks ============
app.route("/", webhookRoutes);

// ============ Onboarding ============
app.post("/api/onboarding/start", async (c) => {
  const { email, name, picture, oauthProvider, oauthSub } = await c.req.json();
  if (!email) {
    return c.json({ error: "Email required" }, 400);
  }

  const userId = crypto.randomUUID();
  const tenantId = crypto.randomUUID();
  const onboardingToken = crypto.randomUUID();

  // Create onboarding session
  await db.createOnboardingSession(c.env.DB, {
    id: onboardingToken,
    user_id: userId,
    tenant_id: tenantId,
    status: "in_progress",
    current_step: 0,
    completed_steps: [],
    payload: {
      email,
      name,
      picture,
      oauthProvider,
      oauthSub,
    },
  });

  // Create initial tenant_spine_config (empty)
  await db.createTenantSpineConfig(c.env.DB, {
    tenant_id: tenantId,
    schema_version: "v2.0",
    onboarding_complete: 0,
  });

  // Issue JWT
  const jwtSecret = c.env.JWT_SECRET || "dev-secret";
  const token = await signJWT({ userId, tenantId, email }, jwtSecret);

  return c.json({
    userId,
    tenantId,
    onboardingToken,
    status: "in_progress",
    token,
  });
});

app.post("/api/onboarding/step/:step", async (c) => {
  const step = parseInt(c.req.param("step"));
  if (isNaN(step) || step < 0 || step > 6) {
    return c.json({ error: "Invalid step" }, 400);
  }

  const body = await c.req.json();
  const { onboardingToken } = body;
  if (!onboardingToken) {
    return c.json({ error: "onboardingToken required" }, 400);
  }

  const session = await db.getOnboardingSession(c.env.DB, onboardingToken);
  if (!session) {
    return c.json({ error: "Invalid onboarding token" }, 404);
  }

  const payload: Record<string, unknown> = {};
  const spineUpdates: Partial<TenantSpineConfig> = {};

  switch (step) {
    case 0: {
      const { usageType } = body;
      if (!usageType) return c.json({ error: "usageType required" }, 400);
      payload.usageType = usageType;
      spineUpdates.user_type = usageType;
      break;
    }
    case 1: {
      const { industry } = body;
      if (!industry) return c.json({ error: "industry required" }, 400);
      payload.industry = industry;
      spineUpdates.industry = industry;
      // Derive enabled_entities from persona matrix
      const deptId = (session.payload.department as string) || undefined;
      const dept = deptId ? matrix.departments.find((d) => d.id === deptId) : undefined;
      if (dept) {
        spineUpdates.enabled_entities = [...dept.entityVocabulary];
      }
      break;
    }
    case 2: {
      const { department, subRole } = body;
      if (!department || !subRole) return c.json({ error: "department and subRole required" }, 400);
      payload.department = department;
      payload.subRole = subRole;

      const persona = derivePersona(department, subRole, (session.payload.industry as string) || "saas");
      spineUpdates.department = department;
      spineUpdates.sub_role = subRole;
      spineUpdates.enabled_entities = persona.enabled_entities;
      spineUpdates.north_star_metric = persona.north_star_metric;
      spineUpdates.twin_greeting_id = persona.twin_greeting_id;
      spineUpdates.governance_posture = persona.governance_posture;
      break;
    }
    case 3: {
      const { companySize } = body;
      if (!companySize) return c.json({ error: "companySize required" }, 400);
      payload.companySize = companySize;
      spineUpdates.company_size = companySize;
      break;
    }
    case 4: {
      const { connectors } = body;
      if (!connectors || !Array.isArray(connectors)) return c.json({ error: "connectors array required" }, 400);
      payload.connectors = connectors;
      break;
    }
    case 5: {
      const { primaryGoal } = body;
      if (!primaryGoal) return c.json({ error: "primaryGoal required" }, 400);
      payload.primaryGoal = primaryGoal;
      break;
    }
    case 6: {
      const { workspaceName } = body;
      if (!workspaceName) return c.json({ error: "workspaceName required" }, 400);
      payload.workspaceName = workspaceName;

      // Finalize tenant_spine_config with all known fields
      const fullPayload = { ...session.payload, ...payload };
      const persona = derivePersona(
        fullPayload.department as string,
        fullPayload.subRole as string,
        (fullPayload.industry as string) || "saas"
      );

      spineUpdates.user_type = fullPayload.usageType as string;
      spineUpdates.industry = fullPayload.industry as string;
      spineUpdates.department = fullPayload.department as string;
      spineUpdates.sub_role = fullPayload.subRole as string;
      spineUpdates.company_size = fullPayload.companySize as string;
      spineUpdates.enabled_entities = persona.enabled_entities;
      spineUpdates.north_star_metric = persona.north_star_metric;
      spineUpdates.twin_greeting_id = persona.twin_greeting_id;
      spineUpdates.governance_posture = persona.governance_posture;
      spineUpdates.onboarding_complete = 1;

      // Create RBAC role "owner" with all capabilities for the department
      const roleId = crypto.randomUUID();
      const ownerCapabilities = persona.enabled_entities.length
        ? [
            ...persona.enabled_entities.map((e) => `${e}:read`),
            ...persona.enabled_entities.map((e) => `${e}:write`),
            ...persona.enabled_entities.map((e) => `${e}:delete`),
            "admin:manage",
            "settings:read",
            "settings:write",
          ]
        : ["admin:manage", "settings:read", "settings:write"];

      await db.createRBACRole(c.env.DB, {
        role_id: roleId,
        tenant_id: session.tenant_id,
        name: "owner",
        capabilities: ownerCapabilities,
        inherits: [],
      });

      // Create RBAC user linking to owner role
      await db.createRBACUser(c.env.DB, {
        user_id: session.user_id,
        tenant_id: session.tenant_id,
        role_id: roleId,
        level: "owner",
        scope: "tenant",
      });

      break;
    }
  }

  // Update session
  const updatedSession = await db.updateOnboardingSession(c.env.DB, onboardingToken, step, payload);
  if (!updatedSession) {
    return c.json({ error: "Failed to update session" }, 500);
  }

  // Update tenant_spine_config if there are spine changes
  if (Object.keys(spineUpdates).length > 0) {
    const existing = await db.getTenantSpineConfig(c.env.DB, session.tenant_id);
    if (existing) {
      await db.updateTenantSpineConfig(c.env.DB, session.tenant_id, spineUpdates);
    } else {
      await db.createTenantSpineConfig(c.env.DB, {
        tenant_id: session.tenant_id,
        schema_version: "v2.0",
        onboarding_complete: 0,
        ...spineUpdates,
      });
    }
  }
  await db.logActivity(c.env.DB, { action: "webhook_received", details: { provider: "meta" } });
  return c.json({ success: true, provider: "meta" });
});

// WhatsApp Business Webhook - Messages, status updates
app.get("/webhooks/whatsapp", async (c) => {
  // Verification challenge for WhatsApp webhooks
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

      // Process messages
      for (const msg of value.messages || []) {
        await db.createEntity(c.env.DB, {
          type: "event",
          title: `WhatsApp: ${msg.type} from ${msg.from}`,
          source: "whatsapp",
          source_id: msg.id,
          status: "pending",
          priority: "high",
          category: "communication",
          metadata: {
            message: msg,
            contact: value.contacts?.[0],
            phone_number_id: value.metadata?.phone_number_id,
            received_at: new Date().toISOString(),
          },
        });
        processed++;
      }

      // Process status updates
      for (const status of value.statuses || []) {
        await db.createEntity(c.env.DB, {
          type: "event",
          title: `WhatsApp Status: ${status.status} for ${status.recipient_id}`,
          source: "whatsapp",
          source_id: status.id,
          status: "active",
          priority: "low",
          category: "communication",
          metadata: { status_update: status, received_at: new Date().toISOString() },
        });
        processed++;
      }
    }
  }

  await db.logActivity(c.env.DB, {
    action: "webhook_received",
    details: { provider: "whatsapp", processed },
  });
  return c.json({ success: true, provider: "whatsapp", processed });
});

// Webhook providers list endpoint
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
  ];
  return c.json(providers);
});

// ============ Onboarding ============

app.post("/api/onboarding/complete", async (c) => {
  const { onboardingToken } = await c.req.json();
  if (!onboardingToken) {
    return c.json({ error: "onboardingToken required" }, 400);
  }

  const session = await db.getOnboardingSession(c.env.DB, onboardingToken);
  if (!session) {
    return c.json({ error: "Invalid onboarding token" }, 404);
  }

  const tenantId = session.tenant_id;
  const userId = session.user_id;

  // Ensure tenant_spine_config has onboarding_complete=1
  const spineConfig = await db.getTenantSpineConfig(c.env.DB, tenantId);
  if (!spineConfig) {
    return c.json({ error: "Tenant spine config not found" }, 404);
  }

  if (!spineConfig.onboarding_complete) {
    await db.updateTenantSpineConfig(c.env.DB, tenantId, { onboarding_complete: 1 });
  }

  // Ensure RBAC role exists (idempotent)
  const existingRoleResult = await c.env.DB.prepare(
    "SELECT role_id FROM rbac_roles WHERE tenant_id = ? AND name = ?"
  )
    .bind(tenantId, "owner")
    .first<{ role_id: string }>();
  let roleId: string;

  if (!existingRoleResult) {
    roleId = crypto.randomUUID();
    const dept = matrix.departments.find(
      (d) => d.id === spineConfig.department || d.name === spineConfig.department
    );
    const ownerCapabilities = dept
      ? [
          ...dept.entityVocabulary.map((e) => `${e}:read`),
          ...dept.entityVocabulary.map((e) => `${e}:write`),
          ...dept.entityVocabulary.map((e) => `${e}:delete`),
          "admin:manage",
          "settings:read",
          "settings:write",
        ]
      : ["admin:manage", "settings:read", "settings:write"];

    await db.createRBACRole(c.env.DB, {
      role_id: roleId,
      tenant_id: tenantId,
      name: "owner",
      capabilities: ownerCapabilities,
      inherits: [],
    });
  } else {
    roleId = existingRoleResult.role_id;
  }

  // Ensure RBAC user exists (idempotent)
  const existingUser = await c.env.DB.prepare("SELECT * FROM rbac_users WHERE user_id = ?")
    .bind(userId)
    .first();
  if (!existingUser) {
    await db.createRBACUser(c.env.DB, {
      user_id: userId,
      tenant_id: tenantId,
      role_id: roleId,
      level: "owner",
      scope: "tenant",
    });
  }

  // Mark session as completed
  await c.env.DB.prepare("UPDATE onboarding_sessions SET status = ? WHERE id = ?")
    .bind("completed", onboardingToken)
    .run();

  // Generate JWT
  const jwtSecret = c.env.JWT_SECRET || "dev-secret";
  const jwt = await signJWT(
    { userId, tenantId, email: session.payload.email as string },
    jwtSecret
  );

  const dashboardUrl = `https://spineworkspace-platform.pages.dev/dashboard?tenant=${tenantId}`;

  return c.json({
    success: true,
    redirectUrl: dashboardUrl,
    dashboardUrl,
    token: jwt,
  });
});

// ============ Tenant Spine Config ============
app.get("/api/tenant-spine-config", async (c) => {
  const authHeader = c.req.header("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const jwt = authHeader.slice(7);
  const jwtSecret = c.env.JWT_SECRET || "dev-secret";
  const claims = await verifyJWT(jwt, jwtSecret);
  if (!claims) {
    return c.json({ error: "Invalid token" }, 401);
  }

  const tenantId = claims.tenantId as string;
  if (!tenantId) {
    return c.json({ error: "Invalid token claims" }, 401);
  }

  const spineConfig = await db.getTenantSpineConfig(c.env.DB, tenantId);
  if (!spineConfig) {
    return c.json({ error: "Tenant spine config not found" }, 404);
  }

  // Look up greeting
  let greeting = null;
  if (spineConfig.twin_greeting_id && matrix.greetingLines[spineConfig.twin_greeting_id]) {
    greeting = matrix.greetingLines[spineConfig.twin_greeting_id];
  } else {
    // Fallback to department default
    const dept = matrix.departments.find(
      (d) => d.id === spineConfig.department || d.name === spineConfig.department
    );
    if (dept?.defaultGreeting && matrix.greetingLines[dept.defaultGreeting]) {
      greeting = matrix.greetingLines[dept.defaultGreeting];
    }
  }

  return c.json({
    ...spineConfig,
    greetingLines: greeting,
  });
});

export default app;
