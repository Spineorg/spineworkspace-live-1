/**
 * Hermes — governed execution worker.
 *
 * Hermes Law: Hermes executes already-authorized execution commands. It is not
 * a general arbitrary-HTTP escape hatch around Governance, and it never writes
 * canonical Spine truth — reconciled outcomes are promoted through the Pipeline.
 *
 * POST /execute accepts one thing: an AuthorizedExecutionCommand. Before any
 * provider is contacted, Hermes verifies against Governance:
 *   tenant, workspace and actor match · execution plan immutability ·
 *   governance decision validity and expiry · capability, tool-capability and
 *   connection match · the approval token when one is required ·
 *   replay and idempotency state.
 * Any failure means no execution.
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";

import {
  AuthorityError,
  ProviderAdapterRegistry,
  executeGoverned,
  isPresentableAsComplete,
  type AuthorizedExecutionCommand,
  type GovernedExecutionResult,
} from "@spineworkspace/capability";
import {
  formatTraceLog,
  resolveMultiTenantTraceContext,
  createTraceparent,
} from "@spineworkspace/context-contracts";

import {
  GovernApprovalReplayStore,
  GovernAuthorityStore,
  GovernIdempotencyStore,
  GovernUnavailableError,
} from "./authority";
import { agentExecutionDecision } from "./agent-execution-gate";
import { governExecutionPreflight } from "./execution-preflight";
import { ConnectorCapabilityAdapter } from "./connector-adapter";
import { MCPPoolCapabilityAdapter } from "./mcp-pool-adapter";
import { createSSEResponse, StreamHubDO } from "./stream";
import { ExecutionEngineDO } from "./execution-engine";
import {
  promoteOutcome,
  processPromotionQueueMessage,
  type PromotionQueueMessage,
} from "./promotion";

export { StreamHubDO, ExecutionEngineDO };

// ============================================================================
// Environment
// ============================================================================

interface Env {
  GOVERN?: Fetcher;
  CONNECTOR?: Fetcher;
  MCP_POOL?: Fetcher;
  MCP_POOL_API_KEY?: string;
  PIPELINE?: Fetcher;
  SPINE?: Fetcher;
  KNOWLEDGE?: Fetcher;
  WORKFLOW?: Fetcher;
  CONTINUITY?: Fetcher;
  PROJECTION_CACHE?: KVNamespace;
  EXECUTION_META?: KVNamespace;
  RATE_LIMIT?: KVNamespace;
  OUTCOMES_QUEUE?: Queue;
  STREAM_HUB: DurableObjectNamespace;
  SERVICE_SECRET?: string;
  APPROVAL_SIGNING_SECRET?: string;
  N8N_BASE_URL?: string;
  N8N_API_KEY?: string;
}

const app = new Hono<{ Bindings: Env; Variables: { requestId: string } }>();
app.use("*", cors());

app.use("*", async (c, next) => {
  const requestId =
    c.req.header("x-correlation-id") || c.req.header("x-request-id") || crypto.randomUUID();
  c.set("requestId", requestId);
  await next();
  c.res.headers.set("x-correlation-id", requestId);
});

// ── Service-to-service authentication ──────────────────────────────────────
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

function isTrustedService(headers: Headers, env: Env): boolean {
  const secret = typeof env.SERVICE_SECRET === "string" ? env.SERVICE_SECRET.trim() : "";
  if (!secret) return false;
  const presented = (headers.get("x-service-secret") || "").trim();
  return constantTimeEqual(presented, secret);
}

// ============================================================================
// Service info & health
// ============================================================================

app.get("/", (c) =>
  c.json({
    service: "hermes",
    version: "2.0.0",
    description: "Governed execution worker — executes authorized execution commands only",
    endpoints: [
      { method: "GET", path: "/health", description: "Health check" },
      {
        method: "POST",
        path: "/execute",
        description: "Execute an authorized execution command issued by Governance",
      },
      { method: "GET", path: "/stream/:executionId", description: "SSE execution status stream" },
      { method: "POST", path: "/orchestrate", description: "Orchestrate a workflow" },
      { method: "GET", path: "/executions/:executionId", description: "Look up an execution" },
    ],
    timestamp: new Date().toISOString(),
  })
);

app.get("/health", (c) => {
  const missing = [
    !c.env.GOVERN && "GOVERN",
    !c.env.CONNECTOR && "CONNECTOR",
    !c.env.SERVICE_SECRET && "SERVICE_SECRET",
    !c.env.APPROVAL_SIGNING_SECRET && "APPROVAL_SIGNING_SECRET",
  ].filter((entry): entry is string => typeof entry === "string");

  // Hermes cannot verify authority without Governance, so it reports the truth
  // rather than an unconditional "ok".
  return c.json({
    service: "hermes",
    version: "2.0.0",
    status: missing.length === 0 ? "healthy" : "degraded",
    missing_bindings: missing,
    timestamp: new Date().toISOString(),
  });
});

// ============================================================================
// POST /execute — authorized execution commands only
// ============================================================================

const AuthorizedExecutionCommandSchema = z
  .object({
    execution_plan_id: z.string().min(1).max(240),
    tenant_id: z.string().min(1).max(240),
    workspace_id: z.string().min(1).max(240),
    actor_id: z.string().min(1).max(240),
    governance_decision_id: z.string().min(1).max(240),
    approval_token: z.string().min(1).max(8_192).optional(),
    capability_id: z.string().min(1).max(160),
    actor_type: z.enum(["human", "agent", "system"]).optional(),
    agent_contract: z.unknown().optional(),
    tool_capability_id: z.string().min(1).max(200),
    connection_id: z.string().min(1).max(240),
    idempotency_key: z.string().min(1).max(240),
    normalized_input: z.record(z.string(), z.unknown()),
  })
  .strict();

app.post("/execute", async (c) => {
  const requestId = c.get("requestId");

  if (!c.env.GOVERN || !c.env.SERVICE_SECRET || !c.env.APPROVAL_SIGNING_SECRET) {
    // No authority source means no authority. Refusing is the only safe answer.
    return c.json(
      {
        state: "failed",
        error: {
          code: "governance_unavailable",
          message: "Hermes cannot verify execution authority and will not execute",
          retryable: true,
        },
        correlation_id: requestId,
      },
      503
    );
  }
  if (!c.env.CONNECTOR) {
    return c.json(
      {
        state: "failed",
        error: {
          code: "connector_unavailable",
          message: "No connector binding is available to reach the provider",
          retryable: true,
        },
        correlation_id: requestId,
      },
      503
    );
  }

  const parsed = AuthorizedExecutionCommandSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json(
      {
        state: "failed",
        error: {
          code: "invalid_authorized_command",
          message:
            "POST /execute accepts only an authorized execution command issued by Governance",
          retryable: false,
          detail: parsed.error.flatten(),
        },
        correlation_id: requestId,
      },
      400
    );
  }

  const headerTenant = c.req.header("x-tenant-id");
  if (headerTenant && headerTenant !== parsed.data.tenant_id) {
    return c.json(
      {
        state: "failed",
        error: {
          code: "tenant_mismatch",
          message: "Request tenant header does not match the command tenant",
          retryable: false,
        },
        correlation_id: requestId,
      },
      403
    );
  }

  const agentGate = agentExecutionDecision({
    actorType: parsed.data.actor_type,
    actorId: parsed.data.actor_id,
    tenantId: parsed.data.tenant_id,
    capabilityId: parsed.data.capability_id,
    agentContract: parsed.data.agent_contract,
  });
  if (!agentGate.ok) {
    return c.json(
      {
        state: "failed",
        error: {
          code: agentGate.reason,
          message: "Spine Agent contract does not allow this dispatch",
          retryable: false,
        },
        correlation_id: requestId,
      },
      403
    );
  }

  const command: AuthorizedExecutionCommand = {
    executionPlanId: parsed.data.execution_plan_id,
    tenantId: parsed.data.tenant_id,
    workspaceId: parsed.data.workspace_id,
    actorId: parsed.data.actor_id,
    governanceDecisionId: parsed.data.governance_decision_id,
    approvalToken: parsed.data.approval_token,
    capabilityId: parsed.data.capability_id,
    toolCapabilityId: parsed.data.tool_capability_id,
    connectionId: parsed.data.connection_id,
    idempotencyKey: parsed.data.idempotency_key,
    normalizedInput: parsed.data.normalized_input,
  };

  const traceCtx = resolveMultiTenantTraceContext({
    headers: c.req.raw.headers,
    traceId: requestId,
    tenantId: command.tenantId,
    workspaceId: command.workspaceId,
    principalId: command.actorId,
    connectorId: command.connectionId || command.toolCapabilityId,
    accountId:
      ((command.normalizedInput as Record<string, unknown>)?.accountId as string) ||
      ((command.normalizedInput as Record<string, unknown>)?.account_id as string) ||
      ((command.normalizedInput as Record<string, unknown>)?.entityId as string) ||
      undefined,
  });

  console.log(
    formatTraceLog(
      traceCtx,
      `Hermes executing capability ${command.capabilityId} on tool ${command.toolCapabilityId}`
    )
  );

  const store = new GovernAuthorityStore(c.env.GOVERN, c.env.SERVICE_SECRET);

  // Route selection reads the APPROVED plan: the route is stamped into the
  // immutable plan at prepare time and covered by its planHash, so the
  // approved human decision binds the transport. Fail closed when a route's
  // infrastructure is absent — never fall back to another transport.
  let approvedRoute: "connector" | "mcp_pool" = "connector";
  try {
    const approvedPlan = await store.getExecutionPlan(command.tenantId, command.executionPlanId);
    if (approvedPlan?.route === "spine_plane") {
      // Spine-plane reads are served by the canonical read surface, never
      // dispatched through Hermes — refuse explicitly rather than coercing
      // into a provider adapter.
      return c.json(
        {
          error: "spine_plane_route_not_executable",
          detail:
            "The approved plan routes through the Spine data plane, which is served by the canonical read surface — Hermes only executes connector and mcp_pool routes.",
          retryable: false,
        },
        400
      );
    }
    if (approvedPlan) approvedRoute = approvedPlan.route ?? "connector";
  } catch {
    // Authority store unreachable — executeGoverned will fail closed on
    // verification anyway; keep the default and let it refuse.
  }

  const adapters = new ProviderAdapterRegistry();
  if (approvedRoute === "mcp_pool") {
    if (!c.env.MCP_POOL || !c.env.MCP_POOL_API_KEY) {
      return c.json(
        {
          error: "mcp_pool_route_unconfigured",
          detail:
            "The approved plan routes through the MCP Pool, but the MCP_POOL binding or API key is not configured for this environment.",
          retryable: false,
        },
        503
      );
    }
    adapters.register(
      new MCPPoolCapabilityAdapter(command.toolCapabilityId, c.env.MCP_POOL, c.env.MCP_POOL_API_KEY)
    );
  } else {
    adapters.register(
      new ConnectorCapabilityAdapter(
        command.toolCapabilityId,
        c.env.CONNECTOR,
        c.env.SERVICE_SECRET
      )
    );
  }

  let result: GovernedExecutionResult;
  try {
    result = await executeGoverned({
      command,
      store,
      replayStore: new GovernApprovalReplayStore(c.env.GOVERN, c.env.SERVICE_SECRET),
      idempotencyStore: new GovernIdempotencyStore(c.env.GOVERN, c.env.SERVICE_SECRET),
      approvalSecret: c.env.APPROVAL_SIGNING_SECRET,
      adapters,
      recordRefusal: (refusal) => store.recordRefusal(refusal),
      s5Preflight: governExecutionPreflight(c.env.GOVERN, c.env.SERVICE_SECRET),
    });
  } catch (error) {
    if (error instanceof AuthorityError) {
      console.error(
        formatTraceLog(
          traceCtx,
          `Hermes authority error code=${error.code} message=${error.message}`
        )
      );
      c.header(
        "traceparent",
        createTraceparent(traceCtx.traceId, traceCtx.spanId, traceCtx.sampled !== false)
      );
      c.header("x-correlation-id", traceCtx.traceId);
      return c.json(
        {
          state: "failed",
          error: {
            code: error.code,
            message: error.message,
            retryable: false,
            detail: error.detail,
          },
          correlation_id: requestId,
        },
        authorityStatus(error)
      );
    }
    if (error instanceof GovernUnavailableError) {
      console.error(
        formatTraceLog(traceCtx, `Hermes governance unavailable message=${error.message}`)
      );
      c.header(
        "traceparent",
        createTraceparent(traceCtx.traceId, traceCtx.spanId, traceCtx.sampled !== false)
      );
      c.header("x-correlation-id", traceCtx.traceId);
      return c.json(
        {
          state: "failed",
          error: { code: "governance_unavailable", message: error.message, retryable: true },
          correlation_id: requestId,
        },
        503
      );
    }
    throw error;
  }

  c.header(
    "traceparent",
    createTraceparent(traceCtx.traceId, traceCtx.spanId, traceCtx.sampled !== false)
  );
  c.header("x-correlation-id", traceCtx.traceId);

  // Record the reconciliation as evidence, then hand the outcome to the
  // Pipeline. Hermes performs no canonical Spine write of its own.
  let independentlyVerified: boolean;
  try {
    const recorded = await store.recordReconciliation(result.reconciliation);
    independentlyVerified = recorded.independentlyVerified;
    result = { ...result, reconciliation: { ...result.reconciliation, state: recorded.state }, complete: result.complete && independentlyVerified };
  } catch {
    return c.json({ state: "degraded", execution_id: result.executionId, execution_plan_id: result.plan.id,
      complete: false, promotable: false, error: { code: "reconciliation_persistence_unavailable",
        message: "Execution may have occurred. Read the durable outcome before taking another action.", retryable: false } }, 503);
  }
  console.log(formatTraceLog(traceCtx,
    `Hermes recorded capability ${command.capabilityId} state=${result.reconciliation.state} complete=${result.complete}`));
  if (independentlyVerified) c.executionCtx.waitUntil(promoteOutcome(result, c.env));
  c.executionCtx.waitUntil(cacheExecution({ ...result, complete: result.complete && independentlyVerified }, c.env));

  const state = result.reconciliation.state === "provider_acknowledged" ? "partial" : runtimeStateFor(result);

  return c.json(
    {
      state,
      execution_id: result.executionId,
      execution_plan_id: result.plan.id,
      governance_decision_id: result.decision.id,
      reconciliation: {
        id: result.reconciliation.id,
        state: result.reconciliation.state,
        matches: result.reconciliation.matches,
        unexpected_effects: result.reconciliation.unexpectedEffects,
      },
      // An execution is never reported complete before provider reality is
      // reconciled against the plan's expected effects.
      complete: result.complete && independentlyVerified,
      promotable: result.promotion.promotable && independentlyVerified,
      independently_verified: independentlyVerified,
      provider_error: result.dispatch.error,
      evidence_chain: result.promotion.chain,
      correlation_id: requestId,
    },
    state === "failed" ? 502 : 200
  );
});

function authorityStatus(error: AuthorityError): 400 | 403 | 404 | 409 | 503 {
  switch (error.code) {
    case "execution_authority_unavailable":
      return 503;
    case "plan_not_found":
    case "decision_not_found":
      return 404;
    case "execution_authority_revoked":
    case "decision_blocked":
    case "approval_token_required":
    case "approval_token_rejected":
      return 403;
    case "duplicate_execution":
      return 409;
    default:
      return 400;
  }
}

function runtimeStateFor(result: GovernedExecutionResult): "healthy" | "partial" | "failed" {
  if (isPresentableAsComplete(result.reconciliation.state)) return "healthy";
  if (result.reconciliation.state === "partially_reconciled") return "partial";
  return "failed";
}

async function cacheExecution(result: GovernedExecutionResult, env: Env): Promise<void> {
  if (!env.EXECUTION_META) return;
  await env.EXECUTION_META.put(
    `execution:${encodeURIComponent(result.plan.tenantId)}:${encodeURIComponent(result.executionId)}`,
    JSON.stringify({
      execution_id: result.executionId,
      execution_plan_id: result.plan.id,
      governance_decision_id: result.decision.id,
      reconciliation_state: result.reconciliation.state,
      complete: result.complete,
      cached_at: new Date().toISOString(),
    }),
    { expirationTtl: 86_400 }
  );
}

// ============================================================================
// GET /executions/:executionId — cached execution status
// ============================================================================

app.get("/executions/:executionId", async (c) => {
  if (!isTrustedService(c.req.raw.headers, c.env)) {
    return c.json({ error: "forbidden", code: "SERVICE_AUTH_REQUIRED" }, 403);
  }
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);
  if (!c.env.EXECUTION_META) {
    return c.json({ state: "degraded", reason: "execution_cache_unavailable" }, 503);
  }

  const raw = await c.env.EXECUTION_META.get(
    `execution:${encodeURIComponent(tenantId)}:${encodeURIComponent(c.req.param("executionId"))}`
  );
  if (!raw) return c.json({ error: "execution_not_found" }, 404);

  const cached = JSON.parse(raw) as { cached_at: string };
  // Cache reads always disclose their provenance; KV is never canonical truth.
  return c.json({
    state: "stale",
    source: "hot_cache",
    store: "kv",
    cached_at: cached.cached_at,
    canonical_available: Boolean(c.env.GOVERN),
    data: cached,
  });
});

// ============================================================================
// GET /stream/:executionId — SSE execution status
// ============================================================================

app.get("/stream/:executionId", async (c) => {
  if (!isTrustedService(c.req.raw.headers, c.env)) {
    return c.json({ error: "forbidden", code: "SERVICE_AUTH_REQUIRED" }, 403);
  }
  // Identity headers are accepted only after the private service assertion.
  // Gateway replaces client-authored headers with current membership context.
  const tenantId = c.req.header("x-tenant-id")?.trim();
  const workspaceId = c.req.header("x-workspace-id")?.trim();
  const actorId = c.req.header("x-user-id")?.trim();
  const executionId = c.req.param("executionId");
  if (!tenantId || !workspaceId || !actorId) {
    return c.json({ error: "verified_execution_scope_required" }, 400);
  }
  if (!c.env.EXECUTION_META || !c.env.GOVERN || !c.env.STREAM_HUB) {
    return c.json({ error: "execution_stream_authority_unavailable" }, 503);
  }

  try {
    // The cache is only a lookup pointer. Govern's persisted plan owns scope.
    // A caller knowing an execution ID cannot select another owner's stream.
    const raw = await c.env.EXECUTION_META.get(
      `execution:${encodeURIComponent(tenantId)}:${encodeURIComponent(executionId)}`
    );
    if (!raw) return c.json({ error: "execution_not_found" }, 404);
    const cached = JSON.parse(raw) as {
      execution_id?: unknown;
      execution_plan_id?: unknown;
    } | null;
    if (
      !cached ||
      cached.execution_id !== executionId ||
      typeof cached.execution_plan_id !== "string" ||
      !cached.execution_plan_id
    ) {
      return c.json({ error: "execution_stream_authority_unavailable" }, 503);
    }
    const authority = new GovernAuthorityStore(c.env.GOVERN, c.env.SERVICE_SECRET!.trim());
    const plan = await authority.getExecutionPlan(tenantId, cached.execution_plan_id);
    if (
      !plan ||
      plan.id !== cached.execution_plan_id ||
      plan.tenantId !== tenantId ||
      plan.workspaceId !== workspaceId ||
      plan.actorId !== actorId
    ) {
      return c.json({ error: "execution_not_found" }, 404);
    }
    return await createSSEResponse({ tenantId, workspaceId, executionId }, c.env);
  } catch {
    return c.json({ error: "execution_stream_authority_unavailable" }, 503);
  }
});

// ============================================================================
// POST /orchestrate — workflow orchestration
// ============================================================================

const OrchestrateSchema = z.object({
  workflow_id: z.string().optional(),
  workflow_name: z.string().optional(),
  nodes: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      name: z.string(),
      parameters: z.record(z.string(), z.unknown()).default({}),
      position: z.tuple([z.number(), z.number()]).optional(),
    })
  ),
  edges: z.array(z.object({ from: z.string(), to: z.string(), condition: z.string().optional() })),
  trigger: z.object({
    type: z.enum(["webhook", "schedule", "manual", "approval"]),
    payload: z.record(z.string(), z.unknown()).optional(),
  }),
  credentials: z.record(z.string(), z.string()).optional(),
});

app.post("/orchestrate", async (c) => {
  if (!isTrustedService(c.req.raw.headers, c.env)) {
    return c.json({ error: "forbidden", code: "SERVICE_AUTH_REQUIRED" }, 403);
  }
  const tenantId = c.req.header("x-tenant-id");
  if (!tenantId) return c.json({ error: "x-tenant-id required" }, 400);
  const parsed = OrchestrateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "Invalid orchestration payload", details: parsed.error.flatten() }, 400);
  }
  return c.json(workflowAuthorityUnavailable(), 503);
});

// ============================================================================
// Workflow management — unavailable until governed ownership is implemented
// ============================================================================

// No canonical workflow owner or scheduled activation authority exists here.
// Tenantless KV flags must never be treated as deployment or activation proof.
function workflowAuthorityUnavailable() {
  return {
    error: "workflow_authority_unavailable",
    code: "WORKFLOW_AUTHORITY_UNAVAILABLE",
    message:
      "Workflow ownership and activation authority are not configured. Use governed execution for authorized actions.",
  };
}

app.post("/workflows", async (c) => {
  if (!isTrustedService(c.req.raw.headers, c.env)) {
    return c.json({ error: "forbidden", code: "SERVICE_AUTH_REQUIRED" }, 403);
  }
  return c.json(workflowAuthorityUnavailable(), 503);
});

app.patch("/workflows/:id/active", async (c) => {
  if (!isTrustedService(c.req.raw.headers, c.env)) {
    return c.json({ error: "forbidden", code: "SERVICE_AUTH_REQUIRED" }, 403);
  }
  return c.json(workflowAuthorityUnavailable(), 503);
});

app.notFound((c) =>
  c.json(
    { error: "Not found", message: `No route matches ${c.req.path}`, code: "ROUTE_NOT_FOUND" },
    404
  )
);

export { app };

export default {
  fetch: app.fetch,

  async queue(batch: MessageBatch<PromotionQueueMessage>, env: Env): Promise<void> {
    for (const message of batch.messages) {
      if (message.body?.kind !== "execution_outcome_promotion") {
        message.ack();
        continue;
      }

      const disposition = await processPromotionQueueMessage(message.body, env);
      if (disposition === "requeued") {
        message.ack();
        continue;
      }
      message.ack();
    }
  },
};
