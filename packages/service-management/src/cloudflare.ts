// Ported from the Console's Cloudflare service (apps/platform/api/services/cloudflare.ts). Configuration,
// principal and store are passed in rather than read from process.env, One Auth or MySQL, so the same
// code runs in the API Worker; hashing uses Web Crypto.
import type { GovernedExecutionStore } from "../../database/src/governed-execution";
import type { RuntimePrincipal } from "../../../contracts/marketplace-bindings/runtime-binding.mjs";
import type { CloudflareActionExecutionResult, CloudflareActionInput, CloudflareActionPlanResult, CloudflareConnectionState, CloudflareInventory, CloudflareResource, CloudflareResourceGroup, CloudflareResourceKind } from "../../../contracts/cloudflare";
import type { GovernedActionPlan, GovernedExecutionReceipt, GovernedOperation } from "../../../contracts/governed-execution";
import type { Topology, TopologyNode } from "./types";

export type CloudflareConfig = {
  /** API token; a Worker secret, never a variable. */
  token: string | null;
  accountId: string | null;
  /** Changes stay off unless this is explicitly true. */
  controlEnabled: boolean;
  apiBase: string;
  zoneId: string | null;
};

export const CLOUDFLARE_API_BASE = "https://api.cloudflare.com/client/v4";

type FetchImplementation = typeof fetch;
type ApiResult = { result: unknown; resultInfo?: Record<string, unknown> };
type Scope = { tenantId: string; workspaceId: string };
type ErrorCategory = "authentication" | "permission" | "entitlement" | "rate_limit" | "schema" | "network";

class CloudflareApiError extends Error {
  constructor(readonly category: ErrorCategory, readonly httpStatus: number | null, readonly retryAfter: string | null = null) {
    super(`cloudflare_${category}`);
  }
}

function errorForStatus(status: number, retryAfter: string | null) {
  if (status === 401) return new CloudflareApiError("authentication", status);
  if (status === 403) return new CloudflareApiError("permission", status);
  if (status === 429) return new CloudflareApiError("rate_limit", status, retryAfter);
  if (status === 402 || status === 409 || status === 422) return new CloudflareApiError("entitlement", status);
  return new CloudflareApiError("schema", status);
}

async function requestCloudflare(config: CloudflareConfig, fetchImpl: FetchImplementation, path: string, init: RequestInit = {}): Promise<ApiResult> {
  if (!config.token) throw new CloudflareApiError("authentication", null);
  const scopedPath = path.startsWith("/user/") || path.startsWith("/zones") ? path : `/accounts/${config.accountId ?? ""}${path}`;
  const url = new URL(`${config.apiBase.replace(/\/$/, "")}${scopedPath}`);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      ...init,
      headers: { authorization: `Bearer ${config.token}`, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new CloudflareApiError("network", null);
  }
  const retryAfter = response.headers.get("retry-after");
  const text = (await response.text()).slice(0, 2_000_000);
  let payload: { success?: boolean; result?: unknown; result_info?: Record<string, unknown> } = {};
  try { payload = JSON.parse(text) as typeof payload; } catch { /* handled as a schema failure below */ }
  if (!response.ok || payload.success === false) throw errorForStatus(response.status, retryAfter);
  if (!Object.keys(payload).length) throw new CloudflareApiError("schema", response.status);
  return { result: payload.result, resultInfo: payload.result_info };
}

function connectionState(error: unknown): CloudflareConnectionState {
  if (error instanceof CloudflareApiError) {
    if (error.category === "authentication") return "authentication_failed";
    if (error.category === "permission" || error.category === "entitlement") return "permission_denied";
    if (error.category === "rate_limit") return "rate_limited";
  }
  return "unavailable";
}

export async function verifyCloudflareConnection(config: CloudflareConfig, fetchImpl: FetchImplementation = fetch): Promise<{ state: CloudflareConnectionState; observedAt: string | null; retryAfter: string | null }> {
  if (!config.token || !config.accountId) return { state: "not_configured", observedAt: null, retryAfter: null };
  try {
    await requestCloudflare(config, fetchImpl, "/user/tokens/verify");
    return { state: "verified", observedAt: new Date().toISOString(), retryAfter: null };
  } catch (error) {
    return { state: connectionState(error), observedAt: new Date().toISOString(), retryAfter: error instanceof CloudflareApiError ? error.retryAfter : null };
  }
}

function resourcesFromResult(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result.filter((item) => item && typeof item === "object") as Record<string, unknown>[];
  if (result && typeof result === "object" && Array.isArray((result as { items?: unknown }).items)) return (result as { items: unknown[] }).items.filter((item) => item && typeof item === "object") as Record<string, unknown>[];
  return [];
}

function resource(kind: CloudflareResourceKind, value: Record<string, unknown>): CloudflareResource {
  const text = (candidate: unknown, fallback = "not_declared") => (typeof candidate === "string" && candidate ? candidate : fallback);
  if (kind === "workers") return { id: text(value.id, text(value.name)), name: text(value.name, text(value.id)), state: "listed", summary: `Worker script, ${text(value.usage_model, "usage model not declared")}` };
  if (kind === "pages") {
    const deployment = value.latest_deployment && typeof value.latest_deployment === "object" ? value.latest_deployment as Record<string, unknown> : null;
    const stage = deployment?.latest_stage && typeof deployment.latest_stage === "object" ? deployment.latest_stage as Record<string, unknown> : null;
    return { id: text(value.name, text(value.id)), name: text(value.name, text(value.id)), state: text(stage?.name, "project"), summary: `Pages project, production branch ${text(value.production_branch)}` };
  }
  if (kind === "d1") return { id: text(value.uuid, text(value.id, text(value.name))), name: text(value.name, text(value.id)), state: "listed", summary: `D1 database, ${text(value.version, "version not declared")}` };
  if (kind === "kv") return { id: text(value.id), name: text(value.title, text(value.id)), state: "listed", summary: "Workers KV namespace" };
  if (kind === "r2") return { id: text(value.name), name: text(value.name), state: "listed", summary: `R2 bucket, ${text(value.location, "location not declared")}` };
  if (kind === "queues") return { id: text(value.queue_id, text(value.id, text(value.name))), name: text(value.name, text(value.queue_name, text(value.id))), state: "listed", summary: "Cloudflare Queue" };
  if (kind === "vectorize") return { id: text(value.name), name: text(value.name), state: "listed", summary: `Vectorize index, ${text(String(value.dimension ?? ""), "?")} dimensions, ${text(value.metric, "metric not declared")}` };
  const plan = value.plan && typeof value.plan === "object" ? value.plan as Record<string, unknown> : null;
  if (kind === "zones") return { id: text(value.id, text(value.name)), name: text(value.name, text(value.id)), state: text(value.status, "listed"), summary: `Zone, ${text(plan?.name, "plan not declared")}` };
  const id = text(value.id ?? value.uid ?? value.name ?? value.bucket_name ?? value.queue_id);
  const name = text(value.name ?? value.title ?? value.filename ?? value.uid ?? value.bucket_name, id);
  const latestStage = value.latest_stage && typeof value.latest_stage === "object" ? value.latest_stage as Record<string, unknown> : null;
  const state = text(value.status ?? value.state ?? value.stage ?? latestStage?.name, "listed");
  return { id, name, state, summary: `${groupDefinitions[kind].label}${kind === "secrets-store" || kind === "turn-server" ? " (metadata only)" : ""}` };
}

type GroupDefinition = { label: string; path: string | null; reason?: string; zonePath?: (zoneId: string) => string };

const groupDefinitions: Record<CloudflareResourceKind, GroupDefinition> = {
  workers: { label: "Workers scripts", path: "/workers/scripts" },
  pages: { label: "Pages projects", path: "/pages/projects" },
  observability: { label: "Workers observability issues", path: "/workers/observability/issues" },
  "workers-for-platforms": { label: "Workers for Platforms dispatch namespaces", path: "/workers/dispatch/namespaces" },
  containers: { label: "Container applications", path: "/containers/applications" },
  "durable-objects": { label: "Durable Object namespaces", path: "/workers/durable_objects/namespaces" },
  workflows: { label: "Workflows", path: "/workflows" },
  "browser-rendering": { label: "Browser Rendering sessions and crawls", path: null, reason: "resource_id_required" },
  vpc: { label: "VPC and private networking", path: null, reason: "not_enumerated" },
  "email-service": { label: "Email Routing rules", path: null, reason: "zone_required", zonePath: (zoneId) => `/zones/${encodeURIComponent(zoneId)}/email/routing/rules` },
  "workers-plans": { label: "Workers plans and subscriptions", path: null, reason: "zone_required", zonePath: (zoneId) => `/zones/${encodeURIComponent(zoneId)}/available_plans` },
  flagship: { label: "Flagship solution packaging", path: null, reason: "not_api_resource" },
  models: { label: "Workers AI model catalog", path: "/ai/models/search" },
  "workers-ai": { label: "Workers AI inference runtime", path: null, reason: "not_enumerated" },
  "ai-gateway": { label: "AI Gateways", path: "/ai-gateway/gateways" },
  "mcp-portals": { label: "MCP portals", path: "/access/ai-controls/mcp/portals" },
  vectorize: { label: "Vectorize indexes", path: "/vectorize/v2/indexes" },
  "ai-search": { label: "AI Search instances", path: "/ai-search/instances" },
  agents: { label: "Agent traces", path: "/workers/observability/agents/traces" },
  r2: { label: "R2 buckets", path: "/r2/buckets" },
  hyperdrive: { label: "Hyperdrive configurations", path: "/hyperdrive/configs" },
  kv: { label: "KV namespaces", path: "/storage/kv/namespaces" },
  d1: { label: "D1 databases", path: "/d1/database" },
  artifacts: { label: "Artifacts namespaces", path: "/artifacts/namespaces" },
  "analytics-engine": { label: "Workers Analytics Engine", path: null, reason: "query_required" },
  "basin-catalog": { label: "Basin catalogs", path: "/basin-catalog" },
  "basin-pipelines": { label: "Basin pipelines and streams", path: "/pipelines/v1/streams" },
  "k2-streams": { label: "K2 streams", path: "/k2/streams" },
  "secrets-store": { label: "Secrets Store metadata", path: "/secrets_store/stores" },
  images: { label: "Cloudflare Images", path: "/images/v1" },
  "stream-videos": { label: "Stream videos", path: "/stream" },
  "stream-live-inputs": { label: "Stream live inputs", path: "/stream/live_inputs" },
  "stream-analytics": { label: "Stream usage analytics", path: null, reason: "zone_required", zonePath: (zoneId) => `/zones/${encodeURIComponent(zoneId)}/stream/usage` },
  "stream-plans": { label: "Stream plans", path: null, reason: "zone_required", zonePath: (zoneId) => `/zones/${encodeURIComponent(zoneId)}/available_plans` },
  "realtime-kit": { label: "RealtimeKit applications", path: "/realtime/kit/apps" },
  "turn-server": { label: "TURN keys and metadata", path: "/calls/turn_keys" },
  "serverless-sfu": { label: "Calls and serverless SFU applications", path: "/calls/apps" },
  "moq-relay": { label: "MoQ relays", path: "/moq/relays" },
  queues: { label: "Queues", path: "/queues" },
  zones: { label: "Zones", path: "/zones" },
};

async function listResourceGroup(config: CloudflareConfig, fetchImpl: FetchImplementation, kind: CloudflareResourceKind): Promise<CloudflareResourceGroup> {
  const definition = groupDefinitions[kind];
  const path = definition.path ?? (definition.zonePath && config.zoneId ? definition.zonePath(config.zoneId) : null);
  if (!path) return { kind, label: definition.label, state: "declared", count: null, truncated: false, resources: [], reason: definition.reason };
  try {
    const resources: CloudflareResource[] = [];
    let truncated = false;
    for (let page = 1; page <= 10; page += 1) {
      const separator = path.includes("?") ? "&" : "?";
      const { result, resultInfo } = await requestCloudflare(config, fetchImpl, `${path}${separator}per_page=50&page=${page}`);
      const values = resourcesFromResult(result);
      resources.push(...values.map((value) => resource(kind, value)));
      const totalPages = Number(resultInfo?.total_pages ?? page);
      if (values.length === 0 || page >= totalPages) {
        truncated = totalPages > 10;
        break;
      }
      if (page === 10) truncated = totalPages > 10;
    }
    return { kind, label: definition.label, state: "observed", count: resources.length, truncated, resources };
  } catch (error) {
    const state = connectionState(error);
    return { kind, label: definition.label, state: state === "permission_denied" ? "permission_denied" : state === "rate_limited" ? "rate_limited" : "unavailable", count: null, truncated: false, resources: [], reason: state };
  }
}

export async function listCloudflareResources(config: CloudflareConfig, fetchImpl: FetchImplementation = fetch): Promise<CloudflareResourceGroup[]> {
  return Promise.all((Object.keys(groupDefinitions) as CloudflareResourceKind[]).map((kind) => listResourceGroup(config, fetchImpl, kind)));
}

function scopeOf(principal: RuntimePrincipal | null): Scope | null {
  return principal?.tenantId && principal.workspaceId ? { tenantId: principal.tenantId, workspaceId: principal.workspaceId } : null;
}

/** The token is verified first; resources and plan counts are returned only to a tenant/workspace principal. */
export async function getCloudflareInventory(config: CloudflareConfig, principal: RuntimePrincipal | null, store: GovernedExecutionStore, fetchImpl: FetchImplementation = fetch): Promise<CloudflareInventory> {
  const verification = await verifyCloudflareConnection(config, fetchImpl);
  const base = {
    connection: {
      tokenState: verification.state,
      accountConfigured: Boolean(config.accountId),
      controlEnabled: config.controlEnabled,
      observedAt: verification.observedAt,
      retryAfter: verification.retryAfter,
    },
    groups: [] as CloudflareResourceGroup[],
    planCount: 0,
  };
  if (verification.state === "not_configured") return { ...base, state: "not_configured", note: "No Cloudflare API token or account ID is configured on the API. Nothing was requested from Cloudflare." };
  if (verification.state !== "verified") return { ...base, state: verification.state, note: "Cloudflare token verification did not succeed. No resource or control claim is available." };
  const scope = scopeOf(principal);
  if (!scope) return { ...base, state: "authorization_required", note: "The Cloudflare token is verified, but resources are returned only to a signed-in tenant and workspace." };
  const [groups, plans] = await Promise.all([listCloudflareResources(config, fetchImpl), store.listPlans(scope.tenantId, scope.workspaceId)]);
  const degraded = groups.some((group) => group.state !== "observed" && group.state !== "declared");
  return {
    ...base,
    state: degraded ? "unavailable" : "verified",
    groups,
    planCount: plans.filter((plan) => plan.bindingId.startsWith("conn_cloudflare_")).length,
    note: degraded ? "The Cloudflare inventory is partly available. Each resource group keeps its own evidence state." : "The Cloudflare inventory was read through the authenticated API. Read access does not imply authority to change anything.",
  };
}

/** Marks each Worker on the map as observed when a script with its name is listed in the account. */
export function correlateWorkers(topology: Topology, observedScripts: string[]): (TopologyNode & { deployment?: "observed" | "not_observed" })[] {
  const listed = new Set(observedScripts);
  return topology.nodes.map((node) => (node.workerName ? { ...node, deployment: listed.has(node.workerName) ? "observed" : "not_observed" } : { ...node }));
}

async function requireControl(config: CloudflareConfig, fetchImpl: FetchImplementation) {
  const verification = await verifyCloudflareConnection(config, fetchImpl);
  if (verification.state !== "verified") throw new Error(`cloudflare_${verification.state}`);
  if (!config.controlEnabled) throw new Error("cloudflare_control_disabled");
}

function requireScope(principal: RuntimePrincipal): Scope {
  const scope = scopeOf(principal);
  if (!scope) throw new Error("authorization_required");
  return scope;
}

/** Binding IDs are a global key in the canonical table, so each tenant and workspace gets its own. */
async function bindingIdFor(operation: GovernedOperation, scope: Scope) {
  const base = operation === "cloudflare.worker.subdomain.set" ? "conn_cloudflare_worker_subdomain" : operation === "cloudflare.pages.deployment.retry" ? "conn_cloudflare_pages_retry" : "conn_cloudflare_pages_rollback";
  return `${base}_${(await sha256(`${scope.tenantId}/${scope.workspaceId}`)).slice(0, 16)}`;
}

async function ensureCloudflareBinding(store: GovernedExecutionStore, scope: Scope, principal: RuntimePrincipal, operation: GovernedOperation) {
  const id = await bindingIdFor(operation, scope);
  const existing = await store.getBinding(scope.tenantId, scope.workspaceId, id);
  if (existing) return existing;
  return store.putBinding({
    id,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    providerId: "cloudflare",
    subjectType: principal.subjectType ?? "organization",
    subjectId: principal.subjectId ?? scope.tenantId,
    transport: "direct_adapter",
    capabilityId: operation,
    lifecycleStage: "verified",
    oauthCustody: "platform-secret-manager",
    credentialRef: "secret-manager://cloudflare/api-token",
    // Nothing has been read back yet. Only an independent readback after execution records an observation.
    readbackState: "not_observed",
  });
}

/** Records what an independent readback observed on the binding; an unavailable readback changes nothing. */
async function recordBindingReadback(store: GovernedExecutionStore, scope: Scope, bindingId: string, readbackState: "matched" | "mismatch") {
  const binding = await store.getBinding(scope.tenantId, scope.workspaceId, bindingId);
  if (binding && binding.readbackState !== readbackState) await store.putBinding({ ...binding, readbackState });
}

const workerName = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const pagesProjectName = /^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/;
const deploymentId = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

/** Names go into API paths, so only valid Cloudflare names pass; "..", slashes and spaces never do. */
function validateActionInput(input: CloudflareActionInput) {
  const valid = input.operation === "cloudflare.worker.subdomain.set"
    ? workerName.test(input.scriptName) && typeof input.enabled === "boolean"
    : pagesProjectName.test(input.projectName) && deploymentId.test(input.deploymentId);
  if (!valid) throw new Error("invalid_cloudflare_action");
}

function actionPayload(input: CloudflareActionInput) {
  if (input.operation === "cloudflare.worker.subdomain.set") return { scriptName: input.scriptName };
  return { projectName: input.projectName, deploymentId: input.deploymentId };
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Reads the current state, then freezes a plan for approval. Nothing is changed in Cloudflare. */
export async function planCloudflareAction(config: CloudflareConfig, principal: RuntimePrincipal, input: CloudflareActionInput, store: GovernedExecutionStore, fetchImpl: FetchImplementation = fetch): Promise<CloudflareActionPlanResult> {
  const scope = requireScope(principal);
  validateActionInput(input);
  await requireControl(config, fetchImpl);
  const binding = await ensureCloudflareBinding(store, scope, principal, input.operation);
  const expectedState: Record<string, unknown> = input.operation === "cloudflare.worker.subdomain.set"
    ? { enabled: input.enabled }
    : { projectName: input.projectName, sourceDeploymentId: input.deploymentId, action: input.operation === "cloudflare.pages.deployment.retry" ? "retry" : "rollback" };

  if (input.operation === "cloudflare.worker.subdomain.set") {
    const { result } = await requestCloudflare(config, fetchImpl, `/workers/scripts/${encodeURIComponent(input.scriptName)}/subdomain`);
    const current = result && typeof result === "object" ? result as Record<string, unknown> : {};
    if (current.enabled === input.enabled) return { state: "no_change_required", dispatched: false, readback: "not_observed" };
  } else {
    await requestCloudflare(config, fetchImpl, `/pages/projects/${encodeURIComponent(input.projectName)}/deployments/${encodeURIComponent(input.deploymentId)}`);
  }

  const timestamp = new Date().toISOString();
  const payload = actionPayload(input);
  // The nonce makes every plan hash unguessable, so a plan can only be executed by someone who was given its hash.
  const planHash = `sha256:${await sha256(JSON.stringify({ version: "cloudflare-action.v1", scope, bindingId: binding.id, operation: input.operation, payload, expectedState, createdBy: principal.subjectId, createdAt: timestamp, nonce: crypto.randomUUID() }))}`;
  const plan: GovernedActionPlan = {
    planHash,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    bindingId: binding.id,
    capabilityId: input.operation,
    operation: input.operation,
    payload,
    expectedState,
    state: "proposal",
    correlationId: `corr_${crypto.randomUUID()}`,
    createdBy: principal.subjectId ?? scope.tenantId,
    approvedBy: null,
    auditReason: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await store.putPlan(plan);
  await store.appendSync({ originEventId: planHash, tenantId: scope.tenantId, workspaceId: scope.workspaceId, providerId: "cloudflare", connectionId: binding.id, direction: "outbound", state: "proposal_created", planHash });
  return { state: "approval_required", plan, dispatched: false, readback: "not_observed" };
}

const asRecord = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null);

/**
 * Independent readback after Cloudflare accepted a change. Subdomain: the setting reads back as planned.
 * Retry: the receipt names a new deployment, and that deployment reads back without a failed stage.
 * Rollback: the receipt names a deployment, and the project's production deployment is now that one.
 */
async function readBack(config: CloudflareConfig, fetchImpl: FetchImplementation, plan: GovernedActionPlan, providerReceipt: unknown): Promise<{ matched: boolean; independentReadback: unknown }> {
  if (plan.operation === "cloudflare.worker.subdomain.set") {
    const scriptName = String(plan.payload.scriptName);
    const independentReadback = (await requestCloudflare(config, fetchImpl, `/workers/scripts/${encodeURIComponent(scriptName)}/subdomain`)).result;
    return { matched: asRecord(independentReadback)?.enabled === plan.expectedState.enabled, independentReadback };
  }
  const projectName = String(plan.payload.projectName);
  const sourceDeploymentId = String(plan.payload.deploymentId);
  const receiptId = asRecord(providerReceipt)?.id;
  if (typeof receiptId !== "string" || !deploymentId.test(receiptId)) return { matched: false, independentReadback: null };
  if (plan.operation === "cloudflare.pages.deployment.retry") {
    if (receiptId === sourceDeploymentId) return { matched: false, independentReadback: null };
    const independentReadback = (await requestCloudflare(config, fetchImpl, `/pages/projects/${encodeURIComponent(projectName)}/deployments/${encodeURIComponent(receiptId)}`)).result;
    const deployment = asRecord(independentReadback);
    const stage = String(asRecord(deployment?.latest_stage)?.status ?? "");
    return { matched: deployment?.id === receiptId && !["failure", "canceled"].includes(stage), independentReadback };
  }
  const independentReadback = (await requestCloudflare(config, fetchImpl, `/pages/projects/${encodeURIComponent(projectName)}`)).result;
  return { matched: asRecord(asRecord(independentReadback)?.canonical_deployment)?.id === receiptId, independentReadback };
}

/**
 * Approves the frozen plan with the audit reason, executes it once, and reconciles only on a matching readback.
 * Only a plan still in its proposal can be approved, and approval is claimed atomically by the store, so a plan
 * is sent to Cloudflare at most once; asking again after it reconciled returns the existing receipt.
 */
export async function executeCloudflareAction(config: CloudflareConfig, principal: RuntimePrincipal, planHash: string, auditReason: string, store: GovernedExecutionStore, fetchImpl: FetchImplementation = fetch): Promise<CloudflareActionExecutionResult> {
  const scope = requireScope(principal);
  if (!auditReason.trim()) throw new Error("audit_reason_required");
  await requireControl(config, fetchImpl);
  const plan = await store.getPlan(planHash);
  if (!plan || plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId) throw new Error("plan_not_found");
  const existing = await store.getReceipt(scope, planHash);
  if (existing?.stage === "reconciled") return { state: "reconciled", planHash, receipt: existing, readback: "matched" };
  if (plan.state !== "proposal") throw new Error("plan_not_approvable");
  await store.markApproved(planHash, principal.subjectId ?? scope.tenantId, auditReason.trim());
  const timestamp = new Date().toISOString();
  const executing: GovernedExecutionReceipt = {
    id: `exe_${crypto.randomUUID()}`, planHash, provider: "cloudflare", idempotencyKey: planHash, stage: "executing", evidence: "observed", providerReceipt: null, independentReadback: null, canonicalVersion: null, createdAt: timestamp, updatedAt: timestamp,
  };
  await store.putReceipt(scope, executing);
  const journal = (state: string, suffix: string) => store.appendSync({ originEventId: `${planHash}:${suffix}`, tenantId: scope.tenantId, workspaceId: scope.workspaceId, providerId: "cloudflare", connectionId: plan.bindingId, direction: "inbound", state, planHash });

  let providerReceipt: unknown;
  try {
    if (plan.operation === "cloudflare.worker.subdomain.set") {
      providerReceipt = (await requestCloudflare(config, fetchImpl, `/workers/scripts/${encodeURIComponent(String(plan.payload.scriptName))}/subdomain`, { method: "POST", body: JSON.stringify({ enabled: plan.expectedState.enabled }) })).result;
    } else {
      const action = plan.operation === "cloudflare.pages.deployment.retry" ? "retry" : "rollback";
      providerReceipt = (await requestCloudflare(config, fetchImpl, `/pages/projects/${encodeURIComponent(String(plan.payload.projectName))}/deployments/${encodeURIComponent(String(plan.payload.deploymentId))}/${action}`, { method: "POST" })).result;
    }
  } catch {
    const receipt: GovernedExecutionReceipt = { ...executing, stage: "execution_failed", updatedAt: new Date().toISOString() };
    await store.putReceipt(scope, receipt);
    await journal("execution_failed", "execution_failed");
    return { state: "execution_failed", planHash, receipt, readback: "not_observed" };
  }

  // Cloudflare accepted the change. From here a failure is a missing readback, never a failed execution,
  // and the provider receipt is kept.
  let observed: { matched: boolean; independentReadback: unknown } | null = null;
  try {
    observed = await readBack(config, fetchImpl, plan, providerReceipt);
  } catch {
    observed = null;
  }
  const matched = observed?.matched === true;
  const receipt: GovernedExecutionReceipt = { ...executing, stage: matched ? "reconciled" : "readback_failed", providerReceipt, independentReadback: observed?.independentReadback ?? null, updatedAt: new Date().toISOString() };
  await store.putReceipt(scope, receipt);
  await journal(matched ? "provider_readback_matched" : observed ? "provider_readback_mismatch" : "provider_readback_unavailable", "readback");
  if (observed) await recordBindingReadback(store, scope, plan.bindingId, matched ? "matched" : "mismatch");
  return { state: matched ? "reconciled" : "readback_failed", planHash, receipt, readback: matched ? "matched" : observed ? "mismatch" : "not_observed" };
}
