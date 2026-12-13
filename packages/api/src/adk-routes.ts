// Backend_adk_API
// Standalone ADK route module for the SpineWorkspace unified Hono API
// Wires capability registry, agent registry, resolution engine, and spine cache
// into the existing Hono+D1 stack without editing any existing files.
//
// ═══════════════════════════════════════════════════════════════════════════════
// ⚠️  UNMOUNTED — GOVERNANCE REVIEW REQUIRED BEFORE REMOUNT
// ═══════════════════════════════════════════════════════════════════════════════
//
// This module is NOT mounted (see packages/api/src/index.ts). It is retained as
// a capability-registry reference. It must NOT be re-mounted until the following
// constitutional violations are fixed, per the frozen chain:
//
//     Gateway → Capability Fabric → Governance → Hermes → providers
//
//  1. PARALLEL IDENTITY — `adk_users` + own bcrypt/JWT auth bypasses the
//     platform identity provider (Descope OIDC). Any remount must consume
//     platform-issued identity, never its own credential store.
//  2. RUNTIME DDL — `initSchema()` executes CREATE TABLE on every request via
//     `use("*")`. Schema belongs in sql-migrations, not the request path.
//  3. UNGOVERNED TENANT MUTATIONS — PUT /tenant/:tenantId/context and
//     PUT /cache/entity/... are unauthenticated and unscoped. A caller can
//     rewrite a tenant's tier, domains and allowed entity types.
//  4. CAPABILITIES LACK GOVERNANCE METADATA — registered capabilities carry
//     tier + routing but no `requires_approval`, authority scope, or evidence
//     requirements. `/resolve` returns raw routing targets with no governance
//     gate; resolution is not authorization.
//  5. RESOLUTION ≠ EXECUTION — `/resolve` must never be the last step before a
//     mutation. Mutations go: capability → governance decision → approval
//     token → Hermes execution → Pipeline promotion. No direct-provider path.
//
// Confidence in a resolved route is not authority. See ARCHITECTURE_LOCK_v2.md
// Frozen Law 4 (Authority Law) and Section IX (Capability Fabric).

import { Hono } from "hono";
import { jwtVerify } from "jose";

// ═══════════════════════════════════════════════════════════════════════════════
// TYPES & INTERFACES
// ═══════════════════════════════════════════════════════════════════════════════

interface AdkBindings {
  DB: D1Database;
  KV?: KVNamespace;
  JWT_SECRET: string;
  ENVIRONMENT: string;
}

interface AdkCapability {
  id: string;
  name: string;
  description: string;
  min_tier: "free" | "starter" | "pro" | "enterprise";
  scopes: string;
  requires_connector: number;
  routing_primary_type: string;
  routing_primary_target: string;
  routing_primary_strategy: string;
  routing_fallback_type?: string | null;
  routing_fallback_target?: string | null;
  routing_fallback_strategy?: string | null;
  created_at: string;
  updated_at: string;
}

interface AdkAgent {
  id: string;
  name: string;
  description: string;
  endpoint: string;
  auth: "service_binding" | "bearer_token" | "cf_access" | "none";
  status: "active" | "inactive" | "degraded";
  last_seen?: string | null;
  version?: string | null;
  created_at: string;
  updated_at: string;
}

interface AdkAgentCapability {
  agent_id: string;
  capability_name: string;
  created_at: string;
}

interface AdkCacheEntry {
  id: string;
  tenant_id: string;
  cache_type: "entity" | "signals" | "connector" | "tenant_config";
  cache_key: string;
  data: string;
  cached_at: string;
  ttl_seconds: number;
  source: string;
  created_at: string;
}

interface AdkTenantContext {
  tenant_id: string;
  tier: string;
  domains: string;
  industry: string;
  allowed_entity_types: string;
  connected_connectors: string;
  schema_version: string;
  cached_at: string;
  created_at: string;
}

interface AdkUser {
  id: string;
  email: string;
  password_hash: string;
  role: string;
  created_at: string;
}

interface CapabilityResponse {
  resolved: boolean;
  target?: {
    type: string;
    target: string;
    strategy: string;
  };
  fallback?: {
    type: string;
    target: string;
    strategy: string;
  };
  error?:
    | "CAPABILITY_NOT_FOUND"
    | "PLAN_INSUFFICIENT"
    | "CONNECTOR_NOT_AVAILABLE"
    | "CONNECTOR_SYNCING"
    | "RESOLVER_DEGRADED";
  message?: string;
  connect_url?: string;
  upgrade_url?: string;
  sync_progress?: number;
}

// ═══════════════════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════════════════

const TIER_ORDER = ["free", "starter", "pro", "enterprise"];

const BUILTIN_CAPABILITIES: Omit<AdkCapability, "id" | "created_at" | "updated_at">[] = [
  {
    name: "spine.entity.read",
    description: "Query normalized entities from the shared business context layer.",
    min_tier: "free",
    scopes: JSON.stringify(["read:spine"]),
    requires_connector: 0,
    routing_primary_type: "ENCRYPTED_VAULT",
    routing_primary_target: "spine_vault",
    routing_primary_strategy: "index_lookup",
    routing_fallback_type: "LOCAL_D1",
    routing_fallback_target: "entity_cache",
    routing_fallback_strategy: "full_scan",
  },
  {
    name: "spine.entity.get",
    description: "Get full state of a specific entity by source + source_id.",
    min_tier: "free",
    scopes: JSON.stringify(["read:spine"]),
    requires_connector: 1,
    routing_primary_type: "ENCRYPTED_VAULT",
    routing_primary_target: "spine_vault",
    routing_primary_strategy: "index_lookup",
  },
  {
    name: "spine.entity.search",
    description: "Search entities by name or attributes across all connected sources.",
    min_tier: "starter",
    scopes: JSON.stringify(["read:spine"]),
    requires_connector: 0,
    routing_primary_type: "ENCRYPTED_VAULT",
    routing_primary_target: "spine_vault",
    routing_primary_strategy: "full_scan",
  },
  {
    name: "spine.signals.list",
    description: "List active intelligence signals for the tenant.",
    min_tier: "starter",
    scopes: JSON.stringify(["read:spine"]),
    requires_connector: 0,
    routing_primary_type: "LOCAL_D1",
    routing_primary_target: "signals",
    routing_primary_strategy: "index_lookup",
  },
  {
    name: "spine.summary",
    description: "Get high-level summary: entity counts, connected sources, system state.",
    min_tier: "free",
    scopes: JSON.stringify(["read:spine"]),
    requires_connector: 0,
    routing_primary_type: "LOCAL_D1",
    routing_primary_target: "tenant_spine_config",
    routing_primary_strategy: "index_lookup",
  },
  {
    name: "memory.search",
    description: "Semantic search across institutional memory.",
    min_tier: "pro",
    scopes: JSON.stringify(["read:memory"]),
    requires_connector: 0,
    routing_primary_type: "VECTOR_INDEX",
    routing_primary_target: "spineworkspace-knowledge",
    routing_primary_strategy: "semantic_query",
  },
  {
    name: "memory.read_org",
    description: "Read governed organizational memory entries.",
    min_tier: "starter",
    scopes: JSON.stringify(["read:memory"]),
    requires_connector: 0,
    routing_primary_type: "LOCAL_D1",
    routing_primary_target: "org_memory",
    routing_primary_strategy: "index_lookup",
  },
  {
    name: "memory.read_conversational",
    description: "Read conversational memory.",
    min_tier: "starter",
    scopes: JSON.stringify(["read:memory"]),
    requires_connector: 0,
    routing_primary_type: "LOCAL_D1",
    routing_primary_target: "conversational_memory",
    routing_primary_strategy: "index_lookup",
  },
  {
    name: "memory.propose",
    description: "Propose new knowledge for governance review.",
    min_tier: "starter",
    scopes: JSON.stringify(["write:memory"]),
    requires_connector: 0,
    routing_primary_type: "LOCAL_D1",
    routing_primary_target: "proposals",
    routing_primary_strategy: "service_call",
  },
  {
    name: "governance.proposals.list",
    description: "List pending proposals waiting for human review.",
    min_tier: "starter",
    scopes: JSON.stringify(["read:governance"]),
    requires_connector: 0,
    routing_primary_type: "LOCAL_D1",
    routing_primary_target: "proposals",
    routing_primary_strategy: "index_lookup",
  },
  {
    name: "governance.proposals.approve",
    description: "Approve a proposal. Requires human authority.",
    min_tier: "starter",
    scopes: JSON.stringify(["write:governance"]),
    requires_connector: 0,
    routing_primary_type: "SERVICE_BINDING",
    routing_primary_target: "intelligence",
    routing_primary_strategy: "service_call",
  },
  {
    name: "governance.proposals.reject",
    description: "Reject a proposal with reason.",
    min_tier: "starter",
    scopes: JSON.stringify(["write:governance"]),
    requires_connector: 0,
    routing_primary_type: "SERVICE_BINDING",
    routing_primary_target: "intelligence",
    routing_primary_strategy: "service_call",
  },
  {
    name: "governance.tasks.list",
    description: "List shared tasks between Real Twin and Digital Twin.",
    min_tier: "starter",
    scopes: JSON.stringify(["read:governance"]),
    requires_connector: 0,
    routing_primary_type: "LOCAL_D1",
    routing_primary_target: "tasks",
    routing_primary_strategy: "index_lookup",
  },
  {
    name: "governance.decisions.list",
    description: "List recorded decisions with lineage.",
    min_tier: "starter",
    scopes: JSON.stringify(["read:governance"]),
    requires_connector: 0,
    routing_primary_type: "LOCAL_D1",
    routing_primary_target: "decisions",
    routing_primary_strategy: "index_lookup",
  },
  {
    name: "connector.list",
    description: "List connected data sources and their sync status.",
    min_tier: "free",
    scopes: JSON.stringify(["read:connector"]),
    requires_connector: 0,
    routing_primary_type: "KV_CACHE",
    routing_primary_target: "CONNECTOR_STATUS",
    routing_primary_strategy: "kv_get",
  },
  {
    name: "connector.sync",
    description: "Trigger a sync for a specific connected source.",
    min_tier: "starter",
    scopes: JSON.stringify(["write:connector"]),
    requires_connector: 1,
    routing_primary_type: "SERVICE_BINDING",
    routing_primary_target: "connector-sync",
    routing_primary_strategy: "service_call",
  },
  {
    name: "assembly.morning_context",
    description: "Assemble the morning briefing.",
    min_tier: "free",
    scopes: JSON.stringify(["read:spine", "read:memory"]),
    requires_connector: 0,
    routing_primary_type: "SERVICE_BINDING",
    routing_primary_target: "gateway",
    routing_primary_strategy: "service_call",
  },
  {
    name: "assembly.entity360",
    description: "Assemble full Entity 360: Spine + Memory + Signals for one entity.",
    min_tier: "starter",
    scopes: JSON.stringify(["read:spine", "read:memory"]),
    requires_connector: 0,
    routing_primary_type: "SERVICE_BINDING",
    routing_primary_target: "pipeline",
    routing_primary_strategy: "service_call",
  },
];

// ═══════════════════════════════════════════════════════════════════════════════
// SCHEMA INITIALIZATION
// ═══════════════════════════════════════════════════════════════════════════════

async function initSchema(db: D1Database): Promise<void> {
  // Capabilities table
  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS adk_capabilities (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      min_tier TEXT NOT NULL,
      scopes TEXT NOT NULL,
      requires_connector INTEGER NOT NULL DEFAULT 0,
      routing_primary_type TEXT NOT NULL,
      routing_primary_target TEXT NOT NULL,
      routing_primary_strategy TEXT NOT NULL,
      routing_fallback_type TEXT,
      routing_fallback_target TEXT,
      routing_fallback_strategy TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `
    )
    .run();

  // Agents table
  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS adk_agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      auth TEXT NOT NULL DEFAULT 'none',
      status TEXT NOT NULL DEFAULT 'active',
      last_seen TEXT,
      version TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `
    )
    .run();

  // Agent capability junction
  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS adk_agent_capabilities (
      agent_id TEXT NOT NULL,
      capability_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (agent_id, capability_name)
    )
  `
    )
    .run();

  // Cache entries table
  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS adk_cache_entries (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      cache_type TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      data TEXT NOT NULL,
      cached_at TEXT NOT NULL,
      ttl_seconds INTEGER NOT NULL DEFAULT 300,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `
    )
    .run();

  await db
    .prepare(
      `
    CREATE INDEX IF NOT EXISTS idx_adk_cache_tenant_key ON adk_cache_entries(tenant_id, cache_type, cache_key)
  `
    )
    .run();

  // Tenant context cache
  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS adk_tenant_contexts (
      tenant_id TEXT PRIMARY KEY,
      tier TEXT NOT NULL DEFAULT 'free',
      domains TEXT NOT NULL DEFAULT '[]',
      industry TEXT NOT NULL DEFAULT '',
      allowed_entity_types TEXT NOT NULL DEFAULT '[]',
      connected_connectors TEXT NOT NULL DEFAULT '[]',
      schema_version TEXT NOT NULL DEFAULT 'v2.0',
      cached_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `
    )
    .run();

  // Resolution audit log
  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS adk_resolution_logs (
      id TEXT PRIMARY KEY,
      capability_name TEXT NOT NULL,
      tenant_id TEXT NOT NULL,
      user_id TEXT,
      resolved INTEGER NOT NULL DEFAULT 0,
      error_code TEXT,
      message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `
    )
    .run();

  // Admin users
  await db
    .prepare(
      `
    CREATE TABLE IF NOT EXISTS adk_users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `
    )
    .run();

  // Seed built-in capabilities if table is empty
  const count = await db
    .prepare("SELECT COUNT(*) as c FROM adk_capabilities")
    .first<{ c: number }>();
  if (count && count.c === 0) {
    for (const cap of BUILTIN_CAPABILITIES) {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      await db
        .prepare(
          `
          INSERT INTO adk_capabilities (
            id, name, description, min_tier, scopes, requires_connector,
            routing_primary_type, routing_primary_target, routing_primary_strategy,
            routing_fallback_type, routing_fallback_target, routing_fallback_strategy,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
        )
        .bind(
          id,
          cap.name,
          cap.description,
          cap.min_tier,
          cap.scopes,
          cap.requires_connector,
          cap.routing_primary_type,
          cap.routing_primary_target,
          cap.routing_primary_strategy,
          cap.routing_fallback_type || null,
          cap.routing_fallback_target || null,
          cap.routing_fallback_strategy || null,
          now,
          now
        )
        .run();
    }
  }

  // Seed default agents if table is empty
  const agentCount = await db
    .prepare("SELECT COUNT(*) as c FROM adk_agents")
    .first<{ c: number }>();
  if (agentCount && agentCount.c === 0) {
    const now = new Date().toISOString();
    const defaultAgents: Omit<AdkAgent, "id" | "created_at" | "updated_at">[] = [
      {
        name: "IW Twin",
        description: "The only agent. Model-agnostic. Reads Spine + Memory. Proposes actions.",
        endpoint: "https://twin.spineworkspace.com",
        auth: "cf_access",
        status: "active",
        last_seen: now,
        version: "1.0.0",
      },
      {
        name: "Triage Bot",
        description:
          "CF Workflow. Scores proposals. Proposes org_memory entries via the proposals table; never writes memory directly.",
        endpoint: "service:intelligence",
        auth: "service_binding",
        status: "active",
        last_seen: now,
        version: "1.0.0",
      },
      {
        name: "Pipeline",
        description: "8-stage Normalizer. SOLE canonical Spine writer via CanonicalSpineWriter.",
        endpoint: "service:pipeline",
        auth: "service_binding",
        status: "active",
        last_seen: now,
        version: "1.0.0",
      },
      {
        name: "Continuity",
        description: "Session memory edge caching. Conversational memory management.",
        endpoint: "service:continuity",
        auth: "service_binding",
        status: "active",
        last_seen: now,
        version: "1.0.0",
      },
    ];

    const defaultCapabilities: Record<string, string[]> = {
      "IW Twin": [
        "spine.entity.read",
        "spine.entity.get",
        "memory.search",
        "memory.propose",
        "assembly.entity360",
      ],
      "Triage Bot": ["governance.proposals.list", "memory.propose"],
      Pipeline: ["connector.sync"],
      Continuity: ["memory.read_conversational", "memory.read_org"],
    };

    for (const agent of defaultAgents) {
      const id = crypto.randomUUID();
      await db
        .prepare(
          `
          INSERT INTO adk_agents (id, name, description, endpoint, auth, status, last_seen, version, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
        )
        .bind(
          id,
          agent.name,
          agent.description,
          agent.endpoint,
          agent.auth,
          agent.status,
          agent.last_seen,
          agent.version,
          now,
          now
        )
        .run();

      for (const cap of defaultCapabilities[agent.name] || []) {
        await db
          .prepare(
            "INSERT OR IGNORE INTO adk_agent_capabilities (agent_id, capability_name, created_at) VALUES (?, ?, ?)"
          )
          .bind(id, cap, now)
          .run();
      }
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// AUTH HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

async function comparePassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

async function createToken(payload: Record<string, unknown>, secret: string): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(new TextEncoder().encode(secret));
}

async function verifyToken(token: string, secret: string): Promise<Record<string, unknown> | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      clockTolerance: 60,
    });
    return payload as Record<string, unknown>;
  } catch {
    return null;
  }
}

// Middleware factory
function requireAuth(minRole?: string) {
  return async (c: any, next: any) => {
    const authHeader = c.req.header("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) {
      return c.json({ error: "Unauthorized", message: "Missing bearer token" }, 401);
    }
    const secret = c.env.JWT_SECRET || "dev-secret";
    const payload = await verifyToken(token, secret);
    if (!payload) {
      return c.json({ error: "Unauthorized", message: "Invalid or expired token" }, 401);
    }
    if (minRole && payload.role !== minRole) {
      return c.json({ error: "Forbidden", message: `Requires role: ${minRole}` }, 403);
    }
    c.set("jwtPayload", payload);
    await next();
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
// CAPABILITY RESOLUTION ENGINE
// ═══════════════════════════════════════════════════════════════════════════════

async function resolveCapability(
  db: D1Database,
  capabilityName: string,
  context: {
    tenant_id: string;
    user_id: string;
    role: string;
    tier: string;
    connected_sources: string[];
  }
): Promise<CapabilityResponse> {
  const cap = await db
    .prepare("SELECT * FROM adk_capabilities WHERE name = ?")
    .bind(capabilityName)
    .first<AdkCapability>();

  if (!cap) {
    return {
      resolved: false,
      error: "CAPABILITY_NOT_FOUND",
      message: `Capability '${capabilityName}' is not supported.`,
    };
  }

  const requiredTierIdx = TIER_ORDER.indexOf(cap.min_tier);
  const actualTierIdx = TIER_ORDER.indexOf(context.tier);
  if (actualTierIdx < requiredTierIdx) {
    return {
      resolved: false,
      error: "PLAN_INSUFFICIENT",
      message: `Upgrade to ${cap.min_tier} plan to access ${capabilityName}.`,
      upgrade_url: `https://app.spineworkspace.com/billing/upgrade?tier=${cap.min_tier}`,
    };
  }

  if (cap.requires_connector === 1) {
    // Connector gate: assume source is passed via caller; if not connected, reject
    // For generic resolution we treat this as a soft check unless the caller provides a source
  }

  const result: CapabilityResponse = {
    resolved: true,
    target: {
      type: cap.routing_primary_type,
      target: cap.routing_primary_target,
      strategy: cap.routing_primary_strategy,
    },
    message: `Resolved ${capabilityName} to ${cap.routing_primary_type}:${cap.routing_primary_target}`,
  };

  if (cap.routing_fallback_type) {
    result.fallback = {
      type: cap.routing_fallback_type,
      target: cap.routing_fallback_target || "",
      strategy: cap.routing_fallback_strategy || "",
    };
  }

  return result;
}

// ═══════════════════════════════════════════════════════════════════════════════
// ROUTER
// ═══════════════════════════════════════════════════════════════════════════════

const adkRoutes = new Hono<{ Bindings: AdkBindings }>();

// Ensure schema on every request (safe, idempotent)
adkRoutes.use("*", async (c, next) => {
  await initSchema(c.env.DB);
  await next();
});

// ─── Health ──────────────────────────────────────────────────────────────────

adkRoutes.get("/health", (c) =>
  c.json({
    status: "ok",
    service: "adk-api",
    version: "1.0.0",
    environment: c.env.ENVIRONMENT || "development",
  })
);

// ═══════════════════════════════════════════════════════════════════════════════
// AUTH ENDPOINTS
// ═══════════════════════════════════════════════════════════════════════════════

adkRoutes.post("/auth/register", async (c) => {
  const { email, password, role = "admin" } = await c.req.json();
  if (!email || !password) {
    return c.json({ error: "email and password are required" }, 400);
  }
  if (password.length < 8) {
    return c.json({ error: "password must be at least 8 characters" }, 400);
  }

  try {
    const existing = await c.env.DB.prepare("SELECT id FROM adk_users WHERE email = ?")
      .bind(email)
      .first();
    if (existing) {
      return c.json({ error: "Email already registered" }, 409);
    }

    const id = crypto.randomUUID();
    const hash = await hashPassword(password);
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      "INSERT INTO adk_users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)"
    )
      .bind(id, email, hash, role, now)
      .run();

    const token = await createToken({ sub: id, email, role }, c.env.JWT_SECRET || "dev-secret");
    return c.json({ id, email, role, token }, 201);
  } catch (err: any) {
    return c.json({ error: "Registration failed", message: err.message }, 500);
  }
});

adkRoutes.post("/auth/login", async (c) => {
  const { email, password } = await c.req.json();
  if (!email || !password) {
    return c.json({ error: "email and password are required" }, 400);
  }

  try {
    const user = await c.env.DB.prepare("SELECT * FROM adk_users WHERE email = ?")
      .bind(email)
      .first<AdkUser>();

    if (!user) {
      return c.json({ error: "Invalid credentials" }, 401);
    }

    const valid = await comparePassword(password, user.password_hash);
    if (!valid) {
      return c.json({ error: "Invalid credentials" }, 401);
    }

    const token = await createToken(
      { sub: user.id, email: user.email, role: user.role },
      c.env.JWT_SECRET || "dev-secret"
    );

    return c.json({ id: user.id, email: user.email, role: user.role, token });
  } catch (err: any) {
    return c.json({ error: "Login failed", message: err.message }, 500);
  }
});

adkRoutes.get("/auth/me", requireAuth(), async (c) => {
  const payload = c.get("jwtPayload") as Record<string, unknown>;
  return c.json({ user: payload });
});

// ═══════════════════════════════════════════════════════════════════════════════
// CAPABILITIES
// ═══════════════════════════════════════════════════════════════════════════════

adkRoutes.get("/capabilities", async (c) => {
  const maxTier = c.req.query("max_tier") || undefined;
  const limit = parseInt(c.req.query("limit") || "100");
  const offset = parseInt(c.req.query("offset") || "0");

  try {
    let sql = "SELECT * FROM adk_capabilities WHERE 1=1";
    const params: (string | number)[] = [];

    if (maxTier) {
      const maxIdx = TIER_ORDER.indexOf(maxTier);
      const allowed = TIER_ORDER.filter((_, i) => i <= maxIdx).join("','");
      sql += ` AND min_tier IN ('${allowed}')`;
    }

    sql += " ORDER BY name LIMIT ? OFFSET ?";
    params.push(limit, offset);

    const result = await c.env.DB.prepare(sql)
      .bind(...params)
      .all();
    const rows = (result.results || []).map((r) => ({
      ...(r as Record<string, unknown>),
      requires_connector: (r as Record<string, unknown>).requires_connector === 1,
    }));
    return c.json({ capabilities: rows, pagination: { limit, offset } });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.get("/capabilities/:name", async (c) => {
  const name = c.req.param("name");
  try {
    const cap = await c.env.DB.prepare("SELECT * FROM adk_capabilities WHERE name = ?")
      .bind(name)
      .first();
    if (!cap) return c.json({ error: "Capability not found" }, 404);
    return c.json({
      ...(cap as Record<string, unknown>),
      requires_connector: (cap as Record<string, unknown>).requires_connector === 1,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.post("/capabilities", requireAuth("admin"), async (c) => {
  const body = await c.req.json();
  const {
    name,
    description,
    min_tier = "free",
    scopes = [],
    requires_connector = false,
    routing_primary,
    routing_fallback,
  } = body;

  if (!name || !description || !routing_primary) {
    return c.json({ error: "name, description, and routing_primary are required" }, 400);
  }

  try {
    const existing = await c.env.DB.prepare("SELECT id FROM adk_capabilities WHERE name = ?")
      .bind(name)
      .first();
    if (existing) return c.json({ error: "Capability already exists" }, 409);

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      `
      INSERT INTO adk_capabilities (
        id, name, description, min_tier, scopes, requires_connector,
        routing_primary_type, routing_primary_target, routing_primary_strategy,
        routing_fallback_type, routing_fallback_target, routing_fallback_strategy,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
    )
      .bind(
        id,
        name,
        description,
        min_tier,
        JSON.stringify(scopes),
        requires_connector ? 1 : 0,
        routing_primary.type,
        routing_primary.target,
        routing_primary.strategy,
        routing_fallback?.type || null,
        routing_fallback?.target || null,
        routing_fallback?.strategy || null,
        now,
        now
      )
      .run();

    return c.json({ id, name, created_at: now }, 201);
  } catch (err: any) {
    return c.json({ error: "Failed to create capability", message: err.message }, 500);
  }
});

adkRoutes.delete("/capabilities/:name", requireAuth("admin"), async (c) => {
  const name = c.req.param("name");
  try {
    const result = await c.env.DB.prepare("DELETE FROM adk_capabilities WHERE name = ?")
      .bind(name)
      .run();
    if (result.meta?.changes === 0) return c.json({ error: "Capability not found" }, 404);
    return c.json({ success: true });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// AGENTS
// ═══════════════════════════════════════════════════════════════════════════════

adkRoutes.get("/agents", async (c) => {
  const status = c.req.query("status");
  const limit = parseInt(c.req.query("limit") || "100");
  const offset = parseInt(c.req.query("offset") || "0");

  try {
    let sql = "SELECT * FROM adk_agents WHERE 1=1";
    const params: (string | number)[] = [];

    if (status) {
      sql += " AND status = ?";
      params.push(status);
    }

    sql += " ORDER BY updated_at DESC LIMIT ? OFFSET ?";
    params.push(limit, offset);

    const result = await c.env.DB.prepare(sql)
      .bind(...params)
      .all();
    return c.json({ agents: result.results || [], pagination: { limit, offset } });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.get("/agents/:id", async (c) => {
  const id = c.req.param("id");
  try {
    const agent = await c.env.DB.prepare("SELECT * FROM adk_agents WHERE id = ?").bind(id).first();
    if (!agent) return c.json({ error: "Agent not found" }, 404);

    const caps = await c.env.DB.prepare(
      "SELECT capability_name FROM adk_agent_capabilities WHERE agent_id = ?"
    )
      .bind(id)
      .all();

    return c.json({
      ...(agent as Record<string, unknown>),
      capabilities: (caps.results || []).map((r) => (r as Record<string, string>).capability_name),
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.post("/agents", requireAuth("admin"), async (c) => {
  const body = await c.req.json();
  const { name, description, endpoint, auth = "none", capabilities = [] } = body;

  if (!name || !description || !endpoint) {
    return c.json({ error: "name, description, and endpoint are required" }, 400);
  }

  try {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      `
      INSERT INTO adk_agents (id, name, description, endpoint, auth, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
    `
    )
      .bind(id, name, description, endpoint, auth, now, now)
      .run();

    for (const cap of capabilities) {
      await c.env.DB.prepare(
        "INSERT OR IGNORE INTO adk_agent_capabilities (agent_id, capability_name, created_at) VALUES (?, ?, ?)"
      )
        .bind(id, cap, now)
        .run();
    }

    return c.json({ id, name, status: "active", created_at: now }, 201);
  } catch (err: any) {
    return c.json({ error: "Failed to create agent", message: err.message }, 500);
  }
});

adkRoutes.put("/agents/:id", requireAuth("admin"), async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const { name, description, endpoint, auth, status, version, capabilities } = body;

  try {
    const agent = await c.env.DB.prepare("SELECT id FROM adk_agents WHERE id = ?").bind(id).first();
    if (!agent) return c.json({ error: "Agent not found" }, 404);

    const now = new Date().toISOString();
    const updates: string[] = [];
    const values: unknown[] = [];

    if (name !== undefined) {
      updates.push("name = ?");
      values.push(name);
    }
    if (description !== undefined) {
      updates.push("description = ?");
      values.push(description);
    }
    if (endpoint !== undefined) {
      updates.push("endpoint = ?");
      values.push(endpoint);
    }
    if (auth !== undefined) {
      updates.push("auth = ?");
      values.push(auth);
    }
    if (status !== undefined) {
      updates.push("status = ?");
      values.push(status);
    }
    if (version !== undefined) {
      updates.push("version = ?");
      values.push(version);
    }
    updates.push("updated_at = ?");
    values.push(now);
    values.push(id);

    await c.env.DB.prepare(`UPDATE adk_agents SET ${updates.join(", ")} WHERE id = ?`)
      .bind(...values)
      .run();

    if (capabilities !== undefined) {
      await c.env.DB.prepare("DELETE FROM adk_agent_capabilities WHERE agent_id = ?")
        .bind(id)
        .run();
      for (const cap of capabilities) {
        await c.env.DB.prepare(
          "INSERT OR IGNORE INTO adk_agent_capabilities (agent_id, capability_name, created_at) VALUES (?, ?, ?)"
        )
          .bind(id, cap, now)
          .run();
      }
    }

    return c.json({ id, success: true, updated_at: now });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.delete("/agents/:id", requireAuth("admin"), async (c) => {
  const id = c.req.param("id");
  try {
    await c.env.DB.prepare("DELETE FROM adk_agent_capabilities WHERE agent_id = ?").bind(id).run();
    const result = await c.env.DB.prepare("DELETE FROM adk_agents WHERE id = ?").bind(id).run();
    if (result.meta?.changes === 0) return c.json({ error: "Agent not found" }, 404);
    return c.json({ success: true });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.get("/agents/resolve/:capability", async (c) => {
  const capability = c.req.param("capability");
  try {
    const row = await c.env.DB.prepare(
      `
      SELECT a.id, a.name, a.endpoint, a.auth, a.status
      FROM adk_agents a
      JOIN adk_agent_capabilities ac ON a.id = ac.agent_id
      WHERE ac.capability_name = ? AND a.status = 'active'
      LIMIT 1
    `
    )
      .bind(capability)
      .first();

    if (!row) {
      return c.json({ error: "No active agent handles this capability" }, 404);
    }

    return c.json({ agent: row });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.post("/agents/:id/heartbeat", async (c) => {
  const id = c.req.param("id");
  const now = new Date().toISOString();
  try {
    const result = await c.env.DB.prepare(
      "UPDATE adk_agents SET last_seen = ?, status = 'active' WHERE id = ?"
    )
      .bind(now, id)
      .run();
    if (result.meta?.changes === 0) return c.json({ error: "Agent not found" }, 404);
    return c.json({ id, last_seen: now, status: "active" });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// RESOLUTION
// ═══════════════════════════════════════════════════════════════════════════════

adkRoutes.post("/resolve", async (c) => {
  const body = await c.req.json();
  const { capability, context } = body;

  if (!capability || !context) {
    return c.json({ error: "capability and context are required" }, 400);
  }

  const { tenant_id, user_id, role, tier, connected_sources = [] } = context;
  if (!tenant_id || !tier) {
    return c.json({ error: "context.tenant_id and context.tier are required" }, 400);
  }

  try {
    const result = await resolveCapability(c.env.DB, capability, {
      tenant_id,
      user_id: user_id || "anonymous",
      role: role || "user",
      tier,
      connected_sources,
    });

    // Audit log
    await c.env.DB.prepare(
      `
      INSERT INTO adk_resolution_logs (id, capability_name, tenant_id, user_id, resolved, error_code, message, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
    )
      .bind(
        crypto.randomUUID(),
        capability,
        tenant_id,
        user_id || null,
        result.resolved ? 1 : 0,
        result.error || null,
        result.message || null,
        new Date().toISOString()
      )
      .run();

    return c.json(result);
  } catch (err: any) {
    return c.json({ error: "Resolution failed", message: err.message }, 500);
  }
});

adkRoutes.post("/resolve-with-fallback", async (c) => {
  const body = await c.req.json();
  const { capability, context } = body;

  if (!capability || !context) {
    return c.json({ error: "capability and context are required" }, 400);
  }

  const { tenant_id, user_id, role, tier, connected_sources = [] } = context;
  if (!tenant_id || !tier) {
    return c.json({ error: "context.tenant_id and context.tier are required" }, 400);
  }

  try {
    const result = await resolveCapability(c.env.DB, capability, {
      tenant_id,
      user_id: user_id || "anonymous",
      role: role || "user",
      tier,
      connected_sources,
    });

    if (!result.resolved) {
      return c.json(result);
    }

    const cap = await c.env.DB.prepare("SELECT * FROM adk_capabilities WHERE name = ?")
      .bind(capability)
      .first<AdkCapability>();

    if (cap?.routing_fallback_type) {
      result.fallback = {
        type: cap.routing_fallback_type,
        target: cap.routing_fallback_target || "",
        strategy: cap.routing_fallback_strategy || "",
      };
    }

    return c.json(result);
  } catch (err: any) {
    return c.json({ error: "Resolution failed", message: err.message }, 500);
  }
});

adkRoutes.get("/resolution-logs", requireAuth("admin"), async (c) => {
  const tenantId = c.req.query("tenant_id");
  const limit = parseInt(c.req.query("limit") || "100");
  const offset = parseInt(c.req.query("offset") || "0");

  try {
    let sql = "SELECT * FROM adk_resolution_logs WHERE 1=1";
    const params: (string | number)[] = [];

    if (tenantId) {
      sql += " AND tenant_id = ?";
      params.push(tenantId);
    }

    sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
    params.push(limit, offset);

    const result = await c.env.DB.prepare(sql)
      .bind(...params)
      .all();
    return c.json({ logs: result.results || [], pagination: { limit, offset } });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// SPINE CACHE
// ═══════════════════════════════════════════════════════════════════════════════

adkRoutes.get("/cache/entity/:tenantId/:entityId", async (c) => {
  const tenantId = c.req.param("tenantId");
  const entityId = c.req.param("entityId");

  try {
    const entry = await c.env.DB.prepare(
      "SELECT * FROM adk_cache_entries WHERE tenant_id = ? AND cache_type = 'entity' AND cache_key = ?"
    )
      .bind(tenantId, entityId)
      .first<AdkCacheEntry>();

    if (!entry) return c.json({ error: "Cache miss" }, 404);

    const expired = new Date(entry.cached_at).getTime() + entry.ttl_seconds * 1000 < Date.now();

    if (expired) {
      await c.env.DB.prepare(
        "DELETE FROM adk_cache_entries WHERE tenant_id = ? AND cache_type = 'entity' AND cache_key = ?"
      )
        .bind(tenantId, entityId)
        .run();
      return c.json({ error: "Cache expired" }, 404);
    }

    return c.json({
      tenant_id: entry.tenant_id,
      cache_key: entry.cache_key,
      data: JSON.parse(entry.data),
      cached_at: entry.cached_at,
      ttl_seconds: entry.ttl_seconds,
      source: entry.source,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.put("/cache/entity/:tenantId/:entityId", async (c) => {
  const tenantId = c.req.param("tenantId");
  const entityId = c.req.param("entityId");
  const body = await c.req.json();
  const { data, ttl_seconds = 120, source = "d1" } = body;

  try {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      `
      INSERT INTO adk_cache_entries (id, tenant_id, cache_type, cache_key, data, cached_at, ttl_seconds, source, created_at)
      VALUES (?, ?, 'entity', ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        data = excluded.data,
        cached_at = excluded.cached_at,
        ttl_seconds = excluded.ttl_seconds,
        source = excluded.source
    `
    )
      .bind(id, tenantId, entityId, JSON.stringify(data), now, ttl_seconds, source, now)
      .run();

    return c.json({ id, tenant_id: tenantId, cache_key: entityId, cached_at: now });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.delete("/cache/entity/:tenantId/:entityId", async (c) => {
  const tenantId = c.req.param("tenantId");
  const entityId = c.req.param("entityId");

  try {
    await c.env.DB.prepare(
      "DELETE FROM adk_cache_entries WHERE tenant_id = ? AND cache_type = 'entity' AND cache_key = ?"
    )
      .bind(tenantId, entityId)
      .run();

    return c.json({ success: true });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.get("/cache/signals/:tenantId", async (c) => {
  const tenantId = c.req.param("tenantId");

  try {
    const entry = await c.env.DB.prepare(
      "SELECT * FROM adk_cache_entries WHERE tenant_id = ? AND cache_type = 'signals' AND cache_key = 'default'"
    )
      .bind(tenantId)
      .first<AdkCacheEntry>();

    if (!entry) return c.json({ error: "Cache miss" }, 404);

    const expired = new Date(entry.cached_at).getTime() + entry.ttl_seconds * 1000 < Date.now();

    if (expired) {
      await c.env.DB.prepare(
        "DELETE FROM adk_cache_entries WHERE tenant_id = ? AND cache_type = 'signals' AND cache_key = 'default'"
      )
        .bind(tenantId)
        .run();
      return c.json({ error: "Cache expired" }, 404);
    }

    return c.json({
      tenant_id: entry.tenant_id,
      signals: JSON.parse(entry.data),
      cached_at: entry.cached_at,
      ttl_seconds: entry.ttl_seconds,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.put("/cache/signals/:tenantId", async (c) => {
  const tenantId = c.req.param("tenantId");
  const body = await c.req.json();
  const { signals, ttl_seconds = 30 } = body;

  try {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      `
      INSERT INTO adk_cache_entries (id, tenant_id, cache_type, cache_key, data, cached_at, ttl_seconds, source, created_at)
      VALUES (?, ?, 'signals', 'default', ?, ?, ?, 'd1', ?)
      ON CONFLICT(id) DO UPDATE SET
        data = excluded.data,
        cached_at = excluded.cached_at,
        ttl_seconds = excluded.ttl_seconds
    `
    )
      .bind(id, tenantId, JSON.stringify(signals), now, ttl_seconds, now)
      .run();

    return c.json({ id, tenant_id: tenantId, cached_at: now });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.delete("/cache/tenant/:tenantId", async (c) => {
  const tenantId = c.req.param("tenantId");

  try {
    await c.env.DB.prepare("DELETE FROM adk_cache_entries WHERE tenant_id = ?")
      .bind(tenantId)
      .run();

    return c.json({ success: true });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.get("/cache/stats", async (c) => {
  try {
    const total = await c.env.DB.prepare("SELECT COUNT(*) as count FROM adk_cache_entries").first<{
      count: number;
    }>();

    const byType = await c.env.DB.prepare(
      "SELECT cache_type, COUNT(*) as count FROM adk_cache_entries GROUP BY cache_type"
    ).all();

    return c.json({
      total: total?.count || 0,
      by_type: Object.fromEntries(
        (byType.results || []).map((r) => [
          (r as Record<string, string>).cache_type,
          (r as Record<string, number>).count,
        ])
      ),
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// TENANT CONTEXT
// ═══════════════════════════════════════════════════════════════════════════════

adkRoutes.get("/tenant/:tenantId/context", async (c) => {
  const tenantId = c.req.param("tenantId");

  try {
    const ctx = await c.env.DB.prepare("SELECT * FROM adk_tenant_contexts WHERE tenant_id = ?")
      .bind(tenantId)
      .first<AdkTenantContext>();

    if (!ctx) return c.json({ error: "Tenant context not found" }, 404);

    return c.json({
      tenant_id: ctx.tenant_id,
      tier: ctx.tier,
      domains: JSON.parse(ctx.domains || "[]"),
      industry: ctx.industry,
      allowed_entity_types: JSON.parse(ctx.allowed_entity_types || "[]"),
      connected_connectors: JSON.parse(ctx.connected_connectors || "[]"),
      schema_version: ctx.schema_version,
      cached_at: ctx.cached_at,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.put("/tenant/:tenantId/context", async (c) => {
  const tenantId = c.req.param("tenantId");
  const body = await c.req.json();
  const {
    tier = "free",
    domains = [],
    industry = "",
    allowed_entity_types = [],
    connected_connectors = [],
    schema_version = "v2.0",
  } = body;

  try {
    const now = new Date().toISOString();

    await c.env.DB.prepare(
      `
      INSERT INTO adk_tenant_contexts (
        tenant_id, tier, domains, industry, allowed_entity_types, connected_connectors, schema_version, cached_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(tenant_id) DO UPDATE SET
        tier = excluded.tier,
        domains = excluded.domains,
        industry = excluded.industry,
        allowed_entity_types = excluded.allowed_entity_types,
        connected_connectors = excluded.connected_connectors,
        schema_version = excluded.schema_version,
        cached_at = excluded.cached_at
    `
    )
      .bind(
        tenantId,
        tier,
        JSON.stringify(domains),
        industry,
        JSON.stringify(allowed_entity_types),
        JSON.stringify(connected_connectors),
        schema_version,
        now,
        now
      )
      .run();

    return c.json({ tenant_id: tenantId, cached_at: now });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

adkRoutes.delete("/tenant/:tenantId/context", requireAuth("admin"), async (c) => {
  const tenantId = c.req.param("tenantId");

  try {
    await c.env.DB.prepare("DELETE FROM adk_tenant_contexts WHERE tenant_id = ?")
      .bind(tenantId)
      .run();

    return c.json({ success: true });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════════════════════════════════════════════

export default adkRoutes;
