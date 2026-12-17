/**
 * Dev MCP runtime adapters: the sandboxed runner, free-model routing and the
 * audit record. The Worker itself never runs a shell command.
 */
import { FreeModelRouter, type FreeEndpoint } from "@spineworkspace/model-gateway/src/free-models";
import { scrub, type Caller } from "./policy";

export interface Env {
  ENVIRONMENT?: string;
  DEV_REPO_ALLOWLIST?: string;
  DEV_BRANCH_PREFIX?: string;
  DEV_ALLOWED_TENANTS?: string;
  /** Required on /mcp: proves the request came through the trusted ingress. */
  DEV_MCP_INGRESS_SECRET?: string;
  /** Internal MCP Pool / Gateway shared secrets for /invoke calls. */
  MCP_POOL_API_KEY?: string;
  SERVICE_SECRET?: string;
  /** Sandboxed runner (container) that holds checkouts and runs allowlisted checks. */
  DEV_RUNNER_URL?: string;
  DEV_RUNNER_SECRET?: string;
  DEV_RUNNER?: Fetcher;
  /** Free-model endpoints (ADR-2026-11-16-05). */
  OPENROUTER_API_KEY?: string;
  OPENROUTER_BASE_URL?: string;
  OLLAMA_BASE_URL?: string;
  /** JSON list of declared-free OpenAI-compatible endpoints (FreeEndpoint without apiKey). */
  FREE_MODEL_ENDPOINTS?: string;
  /** Read-only deployment inspection. */
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_API_TOKEN?: string;
  VERCEL_TOKEN?: string;
  VERCEL_TEAM_ID?: string;
  FIGMA_ACCESS_TOKEN?: string;
  AUDIT_DB?: D1Database;
}

export class RunnerError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = "RunnerError";
  }
}

/** Long-running operations (dependency install, tests, builds) get a longer budget. */
const SLOW_OPS = new Set(["checks", "commit_push", "branch_create"]);

export async function runner<T = Record<string, unknown>>(
  env: Env,
  op: string,
  body: Record<string, unknown>,
  caller: Caller
): Promise<T> {
  const secret = env.DEV_RUNNER_SECRET?.trim();
  if (!secret || (!env.DEV_RUNNER && !env.DEV_RUNNER_URL))
    throw new RunnerError("runner_unavailable", "No sandboxed runner is configured");
  const url = `${(env.DEV_RUNNER_URL ?? "https://runner").replace(/\/+$/, "")}/v1/${op}`;
  const request = new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${secret}`,
      "x-correlation-id": caller.correlationId,
      "x-spine-tenant-id": caller.tenantId,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(SLOW_OPS.has(op) ? 900_000 : 60_000),
  });
  let response: Response;
  try {
    response = env.DEV_RUNNER ? await env.DEV_RUNNER.fetch(request) : await fetch(request);
  } catch {
    throw new RunnerError("runner_unreachable", "The sandboxed runner did not answer");
  }
  const reply = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok)
    throw new RunnerError(
      typeof reply.error === "string" ? reply.error : "runner_failed",
      typeof reply.message === "string" ? reply.message : `Runner answered ${response.status}`,
      response.status
    );
  return scrub(reply) as T;
}

export function freeModels(env: Env, fetchImpl?: typeof fetch): FreeModelRouter {
  const endpoints: FreeEndpoint[] = [];
  if (env.OPENROUTER_API_KEY?.trim())
    endpoints.push({
      id: "openrouter",
      kind: "openrouter",
      baseUrl: env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1",
      apiKey: env.OPENROUTER_API_KEY.trim(),
    });
  if (env.OLLAMA_BASE_URL?.trim())
    endpoints.push({ id: "ollama", kind: "ollama", baseUrl: env.OLLAMA_BASE_URL.trim() });
  if (env.FREE_MODEL_ENDPOINTS?.trim()) {
    const declared = JSON.parse(env.FREE_MODEL_ENDPOINTS) as FreeEndpoint[];
    for (const endpoint of declared)
      endpoints.push({ ...endpoint, kind: "openai-compatible", apiKey: undefined });
  }
  return new FreeModelRouter(endpoints, fetchImpl);
}

export interface AuditEntry {
  correlationId: string;
  tenantId: string;
  userId: string;
  tool: string;
  tier: string;
  outcome: "allowed" | "denied" | "failed";
  durationMs: number;
  detail?: string;
  args: unknown;
}

async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value ?? null))
  );
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Every tool call is recorded: who, what, outcome and a digest of the arguments (not the arguments). */
export async function audit(env: Env, entry: AuditEntry): Promise<string> {
  const id = crypto.randomUUID();
  const record = {
    id,
    at: new Date().toISOString(),
    correlationId: entry.correlationId,
    tenantId: entry.tenantId,
    userId: entry.userId,
    tool: entry.tool,
    tier: entry.tier,
    outcome: entry.outcome,
    durationMs: entry.durationMs,
    detail: entry.detail?.slice(0, 500),
    argsSha256: await digest(entry.args),
  };
  console.log(JSON.stringify({ event: "dev_mcp.tool", ...record }));
  if (env.AUDIT_DB) {
    try {
      await env.AUDIT_DB.prepare(
        `CREATE TABLE IF NOT EXISTS dev_mcp_audit (id TEXT PRIMARY KEY, at TEXT NOT NULL,
          correlation_id TEXT, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, tool TEXT NOT NULL,
          tier TEXT NOT NULL, outcome TEXT NOT NULL, duration_ms INTEGER, detail TEXT, args_sha256 TEXT)`
      ).run();
      await env.AUDIT_DB.prepare(`INSERT INTO dev_mcp_audit VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(
          id,
          record.at,
          record.correlationId,
          record.tenantId,
          record.userId,
          record.tool,
          record.tier,
          record.outcome,
          record.durationMs,
          record.detail ?? null,
          record.argsSha256
        )
        .run();
    } catch {
      console.log(JSON.stringify({ event: "dev_mcp.audit_store_failed", id }));
    }
  }
  return id;
}

export interface DelegatedTaskRecord {
  taskId: string;
  tenantId: string;
  userId: string;
  correlationId: string;
  agentId: string;
  repo: string;
  ref: string;
  branch: string;
  status: string;
  targetPaths: string[];
  checks: string[];
  result?: unknown;
  updatedAt: string;
}

export async function saveDelegatedTask(env: Env, task: DelegatedTaskRecord): Promise<void> {
  if (!env.AUDIT_DB) return;
  try {
    await env.AUDIT_DB.prepare(
      `CREATE TABLE IF NOT EXISTS dev_mcp_delegations (
        task_id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        correlation_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        repo TEXT NOT NULL,
        ref TEXT NOT NULL,
        branch TEXT NOT NULL,
        status TEXT NOT NULL,
        target_paths_json TEXT NOT NULL,
        checks_json TEXT NOT NULL,
        result_json TEXT,
        updated_at TEXT NOT NULL
      )`
    ).run();
    await env.AUDIT_DB.prepare(
      `INSERT INTO dev_mcp_delegations
        (task_id, tenant_id, user_id, correlation_id, agent_id, repo, ref, branch, status, target_paths_json, checks_json, result_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(task_id) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        updated_at = excluded.updated_at`
    )
      .bind(
        task.taskId,
        task.tenantId,
        task.userId,
        task.correlationId,
        task.agentId,
        task.repo,
        task.ref,
        task.branch,
        task.status,
        JSON.stringify(task.targetPaths),
        JSON.stringify(task.checks),
        task.result === undefined ? null : JSON.stringify(scrub(task.result)),
        task.updatedAt
      )
      .run();
  } catch {
    console.log(JSON.stringify({ event: "dev_mcp.delegation_store_failed", taskId: task.taskId }));
  }
}

export async function loadDelegatedTask(
  env: Env,
  taskId: string,
  tenantId: string
): Promise<DelegatedTaskRecord | null> {
  if (!env.AUDIT_DB) return null;
  try {
    const stmt = env.AUDIT_DB.prepare(
      `SELECT task_id, tenant_id, user_id, correlation_id, agent_id, repo, ref, branch, status, target_paths_json, checks_json, result_json, updated_at
       FROM dev_mcp_delegations WHERE task_id = ? AND tenant_id = ?`
    ).bind(taskId, tenantId) as { first?: <T>() => Promise<T | null> };
    if (typeof stmt.first !== "function") return null;
    const row = await stmt.first<Record<string, unknown>>();
    if (!row) return null;
    return {
      taskId: String(row.task_id),
      tenantId: String(row.tenant_id),
      userId: String(row.user_id),
      correlationId: String(row.correlation_id),
      agentId: String(row.agent_id),
      repo: String(row.repo),
      ref: String(row.ref),
      branch: String(row.branch),
      status: String(row.status),
      targetPaths: JSON.parse(String(row.target_paths_json || "[]")),
      checks: JSON.parse(String(row.checks_json || "[]")),
      result: row.result_json ? JSON.parse(String(row.result_json)) : undefined,
      updatedAt: String(row.updated_at),
    };
  } catch {
    return null;
  }
}
