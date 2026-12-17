import { Hono } from "hono";
import { cors } from "hono/cors";
import { getAgentByName } from "agents";
import type { Env } from "./types";
import { TwinAgent } from "./twin-agent";
import { DiscoveryAgent } from "./agents/discovery-agent";
import { SchemaAgent } from "./agents/schema-agent";
import { TriageAgent } from "./agents/triage-agent";
import { CollaborationLogAgent } from "./agents/collaboration-log-agent";
import { AdaptiveAutotunerAgent } from "./agents/adaptive-autotuner-agent";
import { ConfigurationAgent } from "./agents/configuration-agent";
import { TenantBrainDO } from "./tenant-brain-do";
import { AISDKRuntime } from "./runtime";

console.log("[Runtime Worker] Loading index.ts...");

// Export Durable Object / Agent classes for Cloudflare registration.
export { TwinAgent, TenantBrainDO };
export {
  DiscoveryAgent,
  SchemaAgent,
  TriageAgent,
  CollaborationLogAgent,
  AdaptiveAutotunerAgent,
  ConfigurationAgent,
};
export { AISDKRuntime } from "./runtime";
export type {
  RuntimeInvocationRequest,
  RuntimeInvocationResult,
  RuntimeInvocationContext,
} from "./runtime";

const app = new Hono<{ Bindings: Env; Variables: { tenantId: string; userId?: string } }>();

/** Modern Agents SDK helper to retrieve a typed TwinAgent instance. */
async function getTwin(env: Env, tenantId: string, userId: string) {
  const twin = await getAgentByName<Env, TwinAgent>(
    env.TWIN_AGENT as DurableObjectNamespace<TwinAgent>,
    `${tenantId}_${userId}`
  );
  await twin.initTwin(userId, tenantId);
  return twin;
}

app.use("*", cors());

// ============================================================================
// Authentication & Verification Middleware (Tenant Isolation)
// ============================================================================

app.use("*", async (c, next) => {
  const path = c.req.path;
  console.log("[Runtime Middleware] Path:", path, "method:", c.req.method);
  if (path === "/health" || path === "/") {
    return await next();
  }

  // The Gateway resolves current membership and overwrites actor headers.
  // Public JWTs/headers and direct Agents SDK instance names are not authority.
  const secret = c.env.GATEWAY_CONNECTOR_AUTH_SECRET;
  if (!secret) return c.json({ error: "Runtime authentication unavailable" }, 503);
  if (!c.req.header("cf-worker") || c.req.header("x-iw-gateway-auth") !== secret) {
    return c.json({ error: "Gateway authentication required" }, 401);
  }
  const tenantId = c.req.header("x-tenant-id")?.trim();
  const userId = c.req.header("x-user-id")?.trim();
  if (!tenantId || !userId) return c.json({ error: "Verified actor required" }, 403);
  c.set("tenantId", tenantId);
  c.set("userId", userId);
  const twinRoute = /^\/v1\/twin\/([^/]+)(?:\/|$)/.exec(path);
  if (twinRoute) {
    let requestedUser: string;
    try { requestedUser = decodeURIComponent(twinRoute[1]!); }
    catch { return c.json({ error: "Invalid Twin route" }, 400); }
    if (requestedUser !== userId) return c.json({ error: "Twin actor mismatch" }, 403);
  }
  // Generic SDK/RPC can call initialization and address arbitrary namespaces.
  // Until a verified RPC grant contract exists, use the scoped REST surface.
  if (path.startsWith("/agents/")) return c.json({ error: "Direct agent routing unavailable" }, 403);
  await next();
});

// ============================================================================
// HEALTH CHECK (Startup Connectivity Verification)
// ============================================================================

app.get("/health", async (c) => {
  const status: Record<string, string> = {
    service: "iw-agent-runtime",
    status: "ok",
    environment: c.env.ENVIRONMENT || "development",
    note:
      "Legacy Cloudflare Twin fallback. Canonical Twin runtime is Hermes Agent per ADR-2026-09-19-01; keep this path only during verified cutover.",
  };

  const services = [
    { name: "INTELLIGENCE", binding: c.env.INTELLIGENCE },
    { name: "PIPELINE", binding: c.env.PIPELINE },
    { name: "CONTINUITY", binding: c.env.CONTINUITY },
    { name: "CONNECTOR", binding: c.env.CONNECTOR },
    { name: "KNOWLEDGE", binding: c.env.KNOWLEDGE },
  ];

  const checkPromises = services.map(async (s) => {
    if (!s.binding) {
      status[s.name] = "missing_binding";
      return;
    }
    try {
      const res = await s.binding.fetch(new Request("http://internal/health")).catch(() => null);
      status[s.name] = res && res.ok ? "connected" : "degraded";
    } catch {
      status[s.name] = "unreachable";
    }
  });

  await Promise.all(checkPromises);

  // Check database connections
  status["D1"] = c.env.D1 ? "available" : "missing";
  status["CACHE"] = c.env.CACHE ? "available" : "missing";

  const isDegraded = Object.values(status).some(
    (v) => v === "degraded" || v === "unreachable" || v === "missing_binding"
  );

  return c.json(status, isDegraded ? 503 : 200);
});

app.get("/", (c) => {
  return c.json({
    service: "iw-agent-runtime",
    role: "user-facing-twin-agent-runtime",
    version: "1.0.0",
    docs: "/health",
  });
});

// ============================================================================
// Agent Runtime Smoke-Test Route (/v1/agent/invoke)
// ============================================================================

app.post("/v1/agent/invoke", async (c) => {
  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const providerKey = String(body.provider || "openai").toLowerCase();
  const model = String(body.model || c.env.DEFAULT_CHAT_MODEL || "gpt-4o");
  const input = typeof body.input === "string" ? body.input : "";

  const provider = createStubProvider(providerKey, model);
  const registry = createStubRegistry();

  const runtime = new AISDKRuntime(c.env, {
    registry,
    provider,
    defaultModelId: model,
  });

  const result = await runtime.invoke({
    agentId: body.agentId || "smoke-test",
    messages: [{ role: "user", content: input || "ping" }],
    modelId: model,
  });

  return c.json(result);
});

// ============================================================================
// TenantBrainDO Routes (/do/brain/:tenant_id/*)
// ============================================================================

const createStubProvider = (providerKey: string, modelId: string) => {
  return () => ({
    generateText: async () => ({ text: `[stub/${providerKey}] no provider wired for ${modelId}` }),
    streamText: async () => ({ textStream: async function* () {} }),
  });
};

const createStubRegistry = () => ({
  resolve: (_query: any) => null,
});

app.all("/do/brain/:tenant_id/*", async (c) => {
  const jwtTenant = c.get("tenantId");
  const pathTenant = c.req.param("tenant_id");

  if (jwtTenant !== pathTenant) {
    return c.json({ error: "Tenant mismatch" }, 403);
  }

  const id = c.env.TENANT_BRAIN.idFromName(pathTenant);
  const brain = c.env.TENANT_BRAIN.get(id);

  // Rewrite request URL to strip the prefix for DO local routing if needed,
  // or pass directly so the DO can parse it
  return await brain.fetch(c.req.raw);
});

// ============================================================================
// TwinAgent Dynamic Routes (/v1/twin/:userId/*)
// ============================================================================

// 1. Post Chat (Streams SSE by calling DO stub 'chat' method)
app.post("/v1/twin/:userId/chat", async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("userId");
  console.log("[Runtime Chat Router] Invoked for user:", userId, "tenant:", tenantId);
  let params: any;
  try {
    params = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const twin = await getTwin(c.env, tenantId, userId);

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: any) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      };

      try {
        send({ type: "status", message: "Connecting to Twin..." });
        send({ type: "status", message: "Retrieving context..." });

        const targetEntityId = params.entity_id || params.account_id || params.entity?.id;
        const result: any = await twin.chat({
          message: params.message,
          session_id: params.session_id,
          use_knowledge: params.use_knowledge,
          entity_id: targetEntityId,
          account_id: targetEntityId,
          entity: params.entity,
        });

        if (result.hasContext) {
          send({
            type: "context",
            entity: {
              name: params.entity?.name || targetEntityId || "Customer Zero",
              type: params.entity?.type || "Account",
            },
          });
        }

        // Stream the text reply in chunks to frontend for smooth visual typing effect
        const reply = result.reply;
        const chunkSize = 15;
        for (let i = 0; i < reply.length; i += chunkSize) {
          send({
            type: "twin_chunk",
            content: reply.slice(i, i + chunkSize),
          });
          await new Promise((resolve) => setTimeout(resolve, 8));
        }

        send({
          type: "twin_complete",
          entity: { name: params.entity_id || "Customer Zero", type: "Account" },
        });

        send({ type: "done" });
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      } catch (err: any) {
        console.error("[Twin HTTP Chat Stream Error]:", err.message);
        send({ type: "error", message: err.message || "Twin processing error" });
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
});

// 2. GET Proactive suggestions (Forward to Intelligence service)
app.get("/v1/twin/:userId/proactive", async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("userId");
  const url = new URL(c.req.url);

  const forwardUrl = new URL(`/v1/twin/proactive${url.search}`, "http://internal");
  const forwardReq = new Request(forwardUrl.toString(), {
    method: "GET",
    headers: {
      ...c.req.header(),
      "x-tenant-id": tenantId,
      "x-user-id": userId,
    },
  });

  return await c.env.INTELLIGENCE.fetch(forwardReq);
});

// 3. GET Memories (Forward to Intelligence service)
app.get("/v1/twin/:userId/memories", async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("userId");
  const url = new URL(c.req.url);

  const forwardUrl = new URL(`/v1/twin/memories${url.search}`, "http://internal");
  const forwardReq = new Request(forwardUrl.toString(), {
    method: "GET",
    headers: {
      ...c.req.header(),
      "x-tenant-id": tenantId,
      "x-user-id": userId,
    },
  });

  return await c.env.INTELLIGENCE.fetch(forwardReq);
});

// 4. POST Act (Forward to Intelligence service)
app.post("/v1/twin/:userId/act", async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("userId");

  const forwardUrl = new URL("/v1/twin/act", "http://internal");
  const forwardReq = new Request(forwardUrl.toString(), {
    method: "POST",
    headers: {
      ...c.req.header(),
      "x-tenant-id": tenantId,
      "x-user-id": userId,
      "Content-Type": "application/json",
    },
    body: await c.req.blob(),
  });

  return await c.env.INTELLIGENCE.fetch(forwardReq);
});

// 5. GET Config (Forward to Intelligence service)
app.get("/v1/twin/:userId/config", async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("userId");
  const url = new URL(c.req.url);

  const forwardUrl = new URL(`/v1/twin/config${url.search}`, "http://internal");
  const forwardReq = new Request(forwardUrl.toString(), {
    method: "GET",
    headers: {
      ...c.req.header(),
      "x-tenant-id": tenantId,
      "x-user-id": userId,
    },
  });

  return await c.env.INTELLIGENCE.fetch(forwardReq);
});

// 6. POST Config (Forward to Intelligence service)
app.post("/v1/twin/:userId/config", async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("userId");

  const forwardUrl = new URL("/v1/twin/config", "http://internal");
  const forwardReq = new Request(forwardUrl.toString(), {
    method: "POST",
    headers: {
      ...c.req.header(),
      "x-tenant-id": tenantId,
      "x-user-id": userId,
      "Content-Type": "application/json",
    },
    body: await c.req.blob(),
  });

  return await c.env.INTELLIGENCE.fetch(forwardReq);
});

// 7. GET State (Direct DO stub call)
app.get("/v1/twin/:userId/state", async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("userId");

  const twin = await getTwin(c.env, tenantId, userId);
  const state = await twin.getState();

  return c.json(state);
});

// 8. GET Learned Profile (Direct DO stub call)
app.get("/v1/twin/:userId/profile", async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("userId");

  const twin = await getTwin(c.env, tenantId, userId);
  const profile = await twin.getLearnedProfile();

  return c.json(profile);
});

// Handoff / Execution Package endpoints (first-class artifact)
app.post("/v1/twin/:userId/handoff/generate", async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("userId");
  const body = await c.req.json().catch(() => ({}));

  const twin = await getTwin(c.env, tenantId, userId);
  const pkg = await twin.generateExecutionHandoff(body);

  return c.json(pkg);
});

app.get("/v1/twin/:userId/handoffs", async (c) => {
  const tenantId = c.get("tenantId");
  const userId = c.req.param("userId");

  const twin = await getTwin(c.env, tenantId, userId);
  const handoffs = await twin.listHandoffs();

  return c.json({ handoffs });
});

// Execution Packages list (for L5/L6 CZ pickup from D1)
app.get("/v1/execution-packages", async (c) => {
  const tenantId = c.get("tenantId") || c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "Missing tenant" }, 400);
  if (!c.env.D1) return c.json({ packages: [] });
  const rows = await c.env.D1.prepare(
    `SELECT * FROM execution_packages WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 20`
  )
    .bind(tenantId)
    .all();
  return c.json({ packages: rows.results || [] });
});

// Legacy handoff artifacts have no immutable linkage to a verified governed
// execution receipt. A caller assertion must not create an outcome or memory.
app.post("/v1/execution-packages/:id/complete", (c) => c.json({
  success: false,
  error: "governed_completion_receipt_required",
  message: "Complete the approved capability action and verify its outcome before recording completion.",
}, 409));

// Do not forward unrecognized paths into generic callable RPC methods.
app.all("/v1/twin/:userId/*", (c) => c.json({ error: "Unknown Twin operation" }, 404));

export default {
  fetch(req: Request, env: Env) {
    return app.fetch(req, env);
  },
};
