/**
 * Spine Dev MCP — free-model development connector (internal Worker).
 *
 * No public route and no workers.dev URL. It is reached only through
 * Cloudflare service bindings:
 *   POST /invoke  — MCP Pool capability invocations (identity in `context`,
 *                   supplied by the Pool's trusted ingress).
 *   POST /mcp     — MCP JSON-RPC (Streamable HTTP, JSON responses) for an
 *                   authenticated ingress that forwards identity headers and
 *                   proves itself with DEV_MCP_INGRESS_SECRET.
 *   GET  /health
 *
 * Identity and permissions come from One Auth and One Access at the ingress;
 * this Worker enforces tenant, tier, repository, path and branch policy, and
 * records every call.
 */
import { z } from "zod";
import { PolicyError, allowedTools, authorize, policyFrom, scrub, type Caller } from "./policy";
import { audit, type Env } from "./runtime";
import { TOOLS, describeError, toolByName, toolsForCapability } from "./tools";

export type { Env };

const VERSION = "1.0.0";
const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const NO_STORE = { "cache-control": "no-store", "content-type": "application/json" };

type Identity = Partial<Caller>;

export interface CallOutcome {
  ok: boolean;
  tool: string;
  result?: unknown;
  error?: { code: string; message: string };
  auditId: string;
}

export async function callTool(
  env: Env,
  name: string,
  rawArgs: unknown,
  identity: Identity,
  fetchImpl: typeof fetch = (...args) => fetch(...args)
): Promise<CallOutcome> {
  const started = Date.now();
  const tool = toolByName(name);
  const base = {
    correlationId: identity.correlationId || crypto.randomUUID(),
    tenantId: identity.tenantId || "unknown",
    userId: identity.userId || "unknown",
    tool: name,
    args: rawArgs,
  };
  if (!tool) {
    const auditId = await audit(env, {
      ...base,
      tier: "none",
      outcome: "denied",
      durationMs: 0,
      detail: "unknown_tool",
    });
    return {
      ok: false,
      tool: name,
      error: { code: "unknown_tool", message: `No tool named ${name}` },
      auditId,
    };
  }
  const policy = policyFrom(env);
  let caller: Caller;
  try {
    caller = authorize(policy, { ...identity, correlationId: base.correlationId }, tool.tier);
  } catch (error) {
    const described = describeError(error);
    const auditId = await audit(env, {
      ...base,
      tier: tool.tier,
      outcome: "denied",
      durationMs: Date.now() - started,
      detail: described.code,
    });
    return { ok: false, tool: name, error: described, auditId };
  }
  try {
    const args = tool.input.parse(rawArgs ?? {});
    const result = scrub(await tool.run(args, { env, policy, caller, fetchImpl }));
    const auditId = await audit(env, {
      ...base,
      tier: tool.tier,
      outcome: "allowed",
      durationMs: Date.now() - started,
    });
    return { ok: true, tool: name, result, auditId };
  } catch (error) {
    const described = describeError(error);
    const auditId = await audit(env, {
      ...base,
      tier: tool.tier,
      outcome: error instanceof PolicyError ? "denied" : "failed",
      durationMs: Date.now() - started,
      detail: described.code,
    });
    return { ok: false, tool: name, error: described, auditId };
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i += 1)
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

const invocation = z.object({
  capability: z.string(),
  version: z.string().optional(),
  args: z
    .object({ tool: z.string().optional(), arguments: z.unknown().optional() })
    .passthrough()
    .default({}),
  context: z
    .object({
      tenantId: z.string(),
      userId: z.string(),
      correlationId: z.string().optional(),
      permissions: z.array(z.string()).optional(),
      devPermissions: z.array(z.string()).optional(),
    })
    .passthrough(),
});

async function authorizeInvokeRequest(
  request: Request,
  env: Env
): Promise<{ ok: true } | { ok: false; status: 401 | 403 | 503; error: string }> {
  const poolKey = env.MCP_POOL_API_KEY?.trim();
  const serviceSecret = env.SERVICE_SECRET?.trim();
  const ingressSecret = env.DEV_MCP_INGRESS_SECRET?.trim();
  const isStrictEnv = env.ENVIRONMENT === "production" || env.ENVIRONMENT === "test";

  if (!poolKey && !serviceSecret) {
    if (isStrictEnv && !ingressSecret) {
      return { ok: false, status: 503, error: "dev_mcp_auth_unconfigured" };
    }
    if (!isStrictEnv) return { ok: true };
  }

  const authHeader = request.headers.get("Authorization") ?? request.headers.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const bearer = match?.[1]?.trim() ?? "";
  const suppliedService = request.headers.get("x-service-secret")?.trim() ?? "";
  const suppliedIngress = request.headers.get("x-dev-mcp-ingress")?.trim() ?? "";

  if (poolKey && bearer && timingSafeEqual(bearer, poolKey)) return { ok: true };
  if (serviceSecret && suppliedService && timingSafeEqual(suppliedService, serviceSecret)) {
    return { ok: true };
  }
  if (ingressSecret && suppliedIngress && timingSafeEqual(suppliedIngress, ingressSecret)) {
    return { ok: true };
  }

  if (!bearer && !suppliedService && !suppliedIngress) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  return { ok: false, status: 403, error: "forbidden" };
}

async function handleInvoke(request: Request, env: Env): Promise<Response> {
  const auth = await authorizeInvokeRequest(request, env);
  if (!auth.ok) {
    return Response.json({ error: auth.error }, { status: auth.status, headers: NO_STORE });
  }
  const parsed = invocation.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return Response.json({ error: "invalid_invocation" }, { status: 400, headers: NO_STORE });
  const { capability, args, context } = parsed.data;
  const candidates = toolsForCapability(capability);
  if (candidates.length === 0)
    return Response.json({ error: "capability_not_found" }, { status: 404, headers: NO_STORE });
  const primaryCandidates = candidates.filter((tool) => !tool.isAlias);
  const toolName =
    args.tool ??
    (candidates.length === 1
      ? candidates[0].name
      : primaryCandidates.length === 1
        ? primaryCandidates[0].name
        : undefined);
  if (!toolName || !candidates.some((tool) => tool.name === toolName))
    return Response.json(
      { error: "tool_required", tools: candidates.map((tool) => tool.name) },
      { status: 400, headers: NO_STORE }
    );
  const outcome = await callTool(env, toolName, args.arguments ?? {}, {
    tenantId: context.tenantId,
    userId: context.userId,
    correlationId: context.correlationId || request.headers.get("x-correlation-id") || undefined,
    permissions: context.devPermissions ?? context.permissions ?? [],
  });
  return Response.json(outcome, { status: outcome.ok ? 200 : 422, headers: NO_STORE });
}

function rpc(id: unknown, result: unknown) {
  return Response.json({ jsonrpc: "2.0", id, result }, { headers: NO_STORE });
}
function rpcError(id: unknown, code: number, message: string, status = 200) {
  return Response.json(
    { jsonrpc: "2.0", id: id ?? null, error: { code, message } },
    { status, headers: NO_STORE }
  );
}

export function toolList(identity: Identity) {
  const tiers = allowedTools(identity);
  return TOOLS.filter((tool) => tiers.includes(tool.tier)).map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: z.toJSONSchema(tool.input, { io: "input" }),
    annotations: {
      readOnlyHint: tool.tier === "read",
      destructiveHint: false,
      openWorldHint: true,
    },
    _meta: { capability: tool.capability, tier: tool.tier },
  }));
}

async function handleMcp(request: Request, env: Env): Promise<Response> {
  const secret = env.DEV_MCP_INGRESS_SECRET?.trim();
  if (!secret) return rpcError(null, -32001, "Dev MCP ingress is not configured", 503);
  if (!timingSafeEqual(request.headers.get("x-dev-mcp-ingress") ?? "", secret))
    return rpcError(null, -32001, "Unauthorized", 401);
  const identity: Identity = {
    tenantId: request.headers.get("x-spine-tenant-id") ?? undefined,
    userId: request.headers.get("x-spine-user-id") ?? undefined,
    correlationId: request.headers.get("x-correlation-id") ?? undefined,
    permissions: (request.headers.get("x-spine-dev-permissions") ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  };
  const message: any = await request.json().catch(() => null);
  if (
    !message ||
    Array.isArray(message) ||
    message.jsonrpc !== "2.0" ||
    typeof message.method !== "string"
  )
    return rpcError(message?.id, -32600, "Invalid request", 400);
  const { id, method, params } = message;
  if (id === undefined || method.startsWith("notifications/"))
    return new Response(null, { status: 202 });
  switch (method) {
    case "initialize": {
      const requested = params?.protocolVersion;
      return rpc(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "spine-dev-mcp", title: "Spine Dev MCP", version: VERSION },
        instructions:
          "Development tools for allowlisted repositories. Reads are free; writes go only to dev branches in a sandbox; pull requests need human review; nothing merges or deploys. Model inference uses free models only.",
      });
    }
    case "ping":
      return rpc(id, {});
    case "tools/list":
      return rpc(id, { tools: toolList(identity) });
    case "tools/call": {
      if (typeof params?.name !== "string") return rpcError(id, -32602, "A tool name is required");
      const outcome = await callTool(env, params.name, params.arguments ?? {}, identity);
      const payload = outcome.ok
        ? { result: outcome.result, auditId: outcome.auditId }
        : { error: outcome.error, auditId: outcome.auditId };
      return rpc(id, {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload,
        isError: !outcome.ok,
      });
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/health" && request.method === "GET")
      return Response.json(
        { status: "ok", service: "spine-dev-mcp", version: VERSION, tools: TOOLS.length },
        { headers: NO_STORE }
      );
    if (pathname === "/invoke" && request.method === "POST") return handleInvoke(request, env);
    if (pathname === "/mcp") {
      if (request.method === "POST") return handleMcp(request, env);
      return new Response(null, { status: 405, headers: { allow: "POST" } });
    }
    return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  },
};
