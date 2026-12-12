// Service Management control-plane API Worker. Declared data comes from the repository catalog; observations,
// Cloudflare and model runs are read live; governed plans, receipts and runs persist on the Spine Fabric SQL
// plane (Neon through Hyperdrive); secrets resolve from Infisical. No route starts, stops or restarts anything.
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import postgres from "postgres";
import {
  CLOUDFLARE_API_BASE,
  apiSecrets,
  checkSecretRefs,
  createPostgresGovernedExecutionStore,
  createPostgresModelDelegationStore,
  delegateModelTask,
  executeCloudflareAction,
  getCloudflareInventory,
  getModelCatalog,
  getModelRun,
  getRunners,
  getSecretStatus,
  getServiceInventory,
  getTopology,
  listModelRuns,
  planCloudflareAction,
  probeServices,
  type CloudflareActionInput,
  type CloudflareConfig,
  type RuntimePrincipal,
  type RuntimeProfile,
  type SqlClient,
} from "@spineworkspace/service-management";
import type { Env } from "./env";
import { resolvePrincipal } from "./principal";
import { createRuntimeSecrets, infisicalAccess } from "./runtime-secrets";

export type Dependencies = {
  /** Database client for a request; null when no database is bound. Defaults to postgres.js over Hyperdrive. */
  sql?: (env: Env) => SqlClient | null;
  fetch?: typeof fetch;
  /** How long resolved secrets are reused within an isolate. */
  secretCacheMs?: number;
};

const SCHEMA = "service-management-api.v1";
const SERVICE = "service-management-api";
const tables = ["tenant_connector_bindings", "governed_action_plans", "execution_receipts", "sync_journal_events", "agent_runs"];
const profiles: RuntimeProfile[] = ["development", "customer_zero", "external"];

type AppContext = Context<{ Bindings: Env }>;

class RequestError extends Error {
  constructor(readonly status: 400 | 401 | 404 | 409 | 503, readonly state: string, readonly reason?: string) {
    super(state);
  }
}

function hyperdriveClient(env: Env, context: AppContext): SqlClient | null {
  if (!env.HYPERDRIVE?.connectionString) return null;
  const sql = postgres(env.HYPERDRIVE.connectionString, { max: 5, fetch_types: false });
  try { context.executionCtx.waitUntil(sql.end()); } catch { /* no execution context outside the Workers runtime */ }
  return { query: (text, params = []) => sql.unsafe(text, params as never[]) as unknown as Promise<never[]> };
}

function cloudflareActionInput(body: unknown): CloudflareActionInput {
  const value = (body ?? {}) as Record<string, unknown>;
  const text = (candidate: unknown) => typeof candidate === "string" && candidate.trim().length > 0 && candidate.length <= 200 ? candidate.trim() : null;
  if (value.operation === "cloudflare.worker.subdomain.set" && text(value.scriptName) && typeof value.enabled === "boolean") {
    return { operation: value.operation, scriptName: text(value.scriptName)!, enabled: value.enabled };
  }
  if ((value.operation === "cloudflare.pages.deployment.retry" || value.operation === "cloudflare.pages.deployment.rollback") && text(value.projectName) && text(value.deploymentId)) {
    return { operation: value.operation, projectName: text(value.projectName)!, deploymentId: text(value.deploymentId)! };
  }
  throw new RequestError(400, "invalid_request", "unsupported_cloudflare_action");
}

async function body(context: AppContext): Promise<unknown> {
  try { return await context.req.json(); } catch { throw new RequestError(400, "invalid_request", "json_body_required"); }
}

export function createApp(dependencies: Dependencies = {}) {
  const fetchImpl = dependencies.fetch ?? ((input, init) => fetch(input, init));
  const runtimeSecrets = createRuntimeSecrets(fetchImpl, dependencies.secretCacheMs ?? 300_000);
  const readinessCacheMs = Math.min(dependencies.secretCacheMs ?? 60_000, 60_000);
  let secretReadiness: { at: number; key: string; state: string } | null = null;
  /** Whether Infisical accepts the token: one declared name read with its value hidden, reused for a minute. */
  const infisicalReadiness = async (env: Env) => {
    const access = infisicalAccess(env);
    if (!access.token || !access.projectId) return "not_configured";
    const key = `${access.projectId}/${access.environment}`;
    if (secretReadiness && secretReadiness.key === key && Date.now() - secretReadiness.at < readinessCacheMs) return secretReadiness.state;
    const check = await checkSecretRefs(access, [apiSecrets[0].name], fetchImpl);
    secretReadiness = { at: Date.now(), key, state: check.connection };
    return check.connection;
  };
  const app = new Hono<{ Bindings: Env }>();

  const sqlFor = (context: AppContext) => (dependencies.sql ? dependencies.sql(context.env) : hyperdriveClient(context.env, context));
  const storage = (context: AppContext) => {
    const sql = sqlFor(context);
    if (!sql) throw new RequestError(503, "storage_not_configured", "hyperdrive_binding_missing");
    return { governed: createPostgresGovernedExecutionStore(sql), runs: createPostgresModelDelegationStore(sql) };
  };
  const principalOf = (context: AppContext) => resolvePrincipal(context.req.raw, context.env);
  const requirePrincipal = (context: AppContext): RuntimePrincipal => {
    const { principal, reason } = principalOf(context);
    if (!principal) throw new RequestError(401, "authorization_required", reason ?? "sign_in_not_configured");
    return principal;
  };
  const cloudflareConfig = async (context: AppContext): Promise<CloudflareConfig> => {
    const secrets = await runtimeSecrets(context.env);
    return {
      token: secrets.CLOUDFLARE_API_TOKEN ?? null,
      accountId: context.env.CLOUDFLARE_ACCOUNT_ID?.trim() || null,
      controlEnabled: context.env.CLOUDFLARE_CONTROL_ENABLED === "1",
      apiBase: context.env.CLOUDFLARE_API_BASE_URL?.trim() || CLOUDFLARE_API_BASE,
      zoneId: context.env.CLOUDFLARE_ZONE_ID?.trim() || null,
    };
  };

  app.use("*", (context, next) => {
    const origins = (context.env.UI_ORIGINS ?? "").split(",").map((origin) => origin.trim()).filter(Boolean);
    return cors({ origin: (origin) => (origins.includes(origin) ? origin : null), allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["content-type", "authorization"], maxAge: 600 })(context, next);
  });

  app.get("/health", (context) => context.json({ schemaVersion: SCHEMA, service: SERVICE, status: "ok" }));

  app.get("/health/ready", async (context) => {
    let database = "not_configured";
    const sql = sqlFor(context);
    if (sql) {
      try {
        const rows = await sql.query<{ present: boolean | string }>(`select to_regclass('public.' || t) is not null as present from unnest($1::text[]) as t`, [tables]);
        database = rows.length === tables.length && rows.every((row) => row.present === true || row.present === "t") ? "ready" : "tables_missing";
      } catch {
        database = "unreachable";
      }
    }
    const secrets = await infisicalReadiness(context.env);
    const status = database === "ready" ? "ready" : "not_ready";
    return context.json({ schemaVersion: SCHEMA, service: SERVICE, status, checks: { database, secrets } }, status === "ready" ? 200 : 503);
  });

  app.get("/api/services", (context) => context.json(getServiceInventory()));

  app.post("/api/services/probe", async (context) => {
    const input = (await body(context)) as { serviceId?: unknown };
    const serviceId = typeof input?.serviceId === "string" ? input.serviceId : undefined;
    try {
      const result = await probeServices({
        serviceUrl: (id) => context.env[`SERVICE_MANAGEMENT_${id.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_URL`]?.trim() || null,
        production: context.env.ENVIRONMENT !== "development",
      }, serviceId, fetchImpl);
      return context.json({ schemaVersion: SCHEMA, ...result });
    } catch (error) {
      if (error instanceof Error && error.message === "service_not_found") throw new RequestError(404, "service_not_found");
      throw error;
    }
  });

  app.get("/api/runners", (context) => context.json({ schemaVersion: SCHEMA, ...getRunners() }));
  app.get("/api/topology", (context) => context.json({ schemaVersion: SCHEMA, ...getTopology() }));

  app.get("/api/cloudflare/inventory", async (context) => {
    const { principal } = principalOf(context);
    const sql = principal ? sqlFor(context) : null;
    const store = sql ? createPostgresGovernedExecutionStore(sql) : null;
    const inventory = await getCloudflareInventory(await cloudflareConfig(context), principal, store ?? emptyPlans, fetchImpl);
    return context.json({ schemaVersion: SCHEMA, ...inventory });
  });

  app.post("/api/cloudflare/plan", async (context) => {
    const principal = requirePrincipal(context);
    const input = cloudflareActionInput(await body(context));
    const result = await planCloudflareAction(await cloudflareConfig(context), principal, input, storage(context).governed, fetchImpl);
    return context.json({ schemaVersion: SCHEMA, ...result });
  });

  app.post("/api/cloudflare/execute", async (context) => {
    const principal = requirePrincipal(context);
    const input = (await body(context)) as { planHash?: unknown; auditReason?: unknown };
    if (typeof input.planHash !== "string" || typeof input.auditReason !== "string" || !input.auditReason.trim()) throw new RequestError(400, "invalid_request", "plan_hash_and_audit_reason_required");
    const config = await cloudflareConfig(context);
    if (!config.controlEnabled) throw new RequestError(409, "cloudflare_control_disabled", "set CLOUDFLARE_CONTROL_ENABLED only after sign-in is configured");
    const result = await executeCloudflareAction(config, principal, input.planHash, input.auditReason, storage(context).governed, fetchImpl);
    return context.json({ schemaVersion: SCHEMA, ...result });
  });

  app.get("/api/models/catalog", async (context) => {
    const requested = context.req.query("profile") as RuntimeProfile | undefined;
    const profile = requested && profiles.includes(requested) ? requested : "development";
    await runtimeSecrets(context.env);
    return context.json({ schemaVersion: SCHEMA, ...getModelCatalog(profile) });
  });

  app.post("/api/models/delegate", async (context) => {
    const principal = requirePrincipal(context);
    const input = (await body(context)) as { agentId?: unknown; prompt?: unknown; preferredModel?: unknown; contextRevision?: unknown };
    if (typeof input.agentId !== "string" || typeof input.prompt !== "string" || !input.prompt.trim() || input.prompt.length > 20_000) throw new RequestError(400, "invalid_request", "agent_and_prompt_required");
    await runtimeSecrets(context.env);
    try {
      const result = await delegateModelTask(principal, {
        agentId: input.agentId,
        prompt: input.prompt.trim(),
        preferredModel: typeof input.preferredModel === "string" && input.preferredModel ? input.preferredModel : undefined,
        contextRevision: typeof input.contextRevision === "number" && Number.isInteger(input.contextRevision) && input.contextRevision > 0 ? input.contextRevision : undefined,
      }, storage(context).runs);
      return context.json({ schemaVersion: SCHEMA, ...result });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Unknown agent")) throw new RequestError(400, "invalid_request", "agent_not_found");
      throw error;
    }
  });

  app.get("/api/models/runs", async (context) => {
    const principal = requirePrincipal(context);
    const limit = Number(context.req.query("limit") ?? 30);
    return context.json({ schemaVersion: SCHEMA, runs: await listModelRuns(principal, storage(context).runs, Number.isFinite(limit) ? limit : 30) });
  });

  app.get("/api/models/runs/:id", async (context) => {
    const principal = requirePrincipal(context);
    const run = await getModelRun(principal, storage(context).runs, context.req.param("id"));
    if (!run) throw new RequestError(404, "run_not_found");
    return context.json({ schemaVersion: SCHEMA, run });
  });

  app.get("/api/executions", async (context) => {
    const principal = requirePrincipal(context);
    const { governed, runs } = storage(context);
    const [plans, receipts, modelRuns] = await Promise.all([
      governed.listPlans(principal.tenantId!, principal.workspaceId!),
      governed.listReceipts(principal.tenantId!, principal.workspaceId!),
      listModelRuns(principal, runs, 30),
    ]);
    return context.json({ schemaVersion: SCHEMA, plans, receipts, runs: modelRuns });
  });

  app.get("/api/secrets", async (context) => {
    requirePrincipal(context);
    return context.json(await getSecretStatus(infisicalAccess(context.env), fetchImpl));
  });

  app.notFound((context) => context.json({ schemaVersion: SCHEMA, state: "not_found" }, 404));

  app.onError((error, context) => {
    if (error instanceof RequestError) return context.json({ schemaVersion: SCHEMA, state: error.state, ...(error.reason ? { reason: error.reason } : {}) }, error.status);
    const message = error instanceof Error ? error.message : "";
    if (message === "plan_not_found") return context.json({ schemaVersion: SCHEMA, state: "plan_not_found" }, 404);
    if (message === "plan_not_approvable" || message === "plan_hash_conflict") return context.json({ schemaVersion: SCHEMA, state: message }, 409);
    if (message === "cloudflare_control_disabled") return context.json({ schemaVersion: SCHEMA, state: message }, 409);
    if (message.startsWith("cloudflare_")) return context.json({ schemaVersion: SCHEMA, state: "cloudflare_unavailable", reason: message }, 503);
    console.error("Service Management API request failed", { reason: "internal_error" });
    return context.json({ schemaVersion: SCHEMA, state: "error", reason: "internal_error" }, 500);
  });

  return app;
}

/** Without a principal the inventory never reads plans; this keeps that path free of a database. */
const emptyPlans = { listPlans: async () => [] } as unknown as Parameters<typeof getCloudflareInventory>[2];

export default createApp();
