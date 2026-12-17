import type { ControlPlaneInventory, InfraRegistriesSummary, McpControlPlaneRegistry, Runners, ServiceProbeResult, Topology } from "@spineworkspace/service-management/inventory";
import type { SecretsView } from "@spineworkspace/service-management/views";
import type { CloudflareActionPlanResult, CloudflareInventory } from "@contracts/cloudflare";
import type { ModelDelegationCatalog, ModelDelegationRecord, ModelDelegationResult } from "@contracts/model-delegation";
import type { CloudflareExecuteResult, Executions, Gate, Outcome, Readiness, Session, ServiceManagementClient } from "./client";

type Answer = { status: number; body: Record<string, unknown> | null };

/**
 * Reads the control-plane API. A missing principal becomes the sign-in gate; an API that does not answer,
 * refuses this origin, or reports unbound storage becomes "API unavailable". Nothing is substituted.
 */
export function createHttpClient(
  baseUrl: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  getToken?: () => Promise<string | null>,
): ServiceManagementClient {
  const base = baseUrl.replace(/\/+$/, "");
  const unavailable = (reason: string): Outcome<never> => ({ ok: false, gate: { state: "api_unavailable", reason } });

  async function request(path: string, init?: { method: "POST"; body: unknown }): Promise<Answer | Outcome<never>> {
    const headers = new Headers({ accept: "application/json" });
    if (init) headers.set("content-type", "application/json");
    const publicRead = !init && ["/health/ready", "/api/services", "/api/topology", "/api/runners", "/api/mcp/registry", "/api/infra/registries", "/api/models/catalog"].includes(path.split("?")[0]);
    if (getToken && !publicRead) {
      try {
        const target = new URL(base + path, globalThis.location?.origin);
        if (target.username || target.password || (target.protocol !== "https:" &&
            !(target.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)))) {
          return unavailable("insecure_api_url");
        }
        const token = await getToken();
        if (!token) return { ok: false, gate: { state: "authorization_required", reason: "session_token_unavailable" } };
        headers.set("authorization", "Bearer " + token);
      } catch {
        return { ok: false, gate: { state: "authorization_required", reason: "session_token_unavailable" } };
      }
    }
    let response: Response;
    try {
      response = await fetchImpl(base + path, {
        headers, redirect: "error", cache: "no-store", credentials: "omit",
        ...(init ? { method: init.method, body: JSON.stringify(init.body) } : {}),
      });
    } catch {
      return unavailable("request_failed");
    }
    let body: Record<string, unknown> | null = null;
    try { body = await response.json() as Record<string, unknown>; } catch { /* not JSON */ }
    if ((response.status === 401 || response.status === 403) && body?.state === "authorization_required") {
      const gate: Gate = { state: "authorization_required", reason: typeof body.reason === "string" ? body.reason : "sign_in_required" };
      return { ok: false, gate };
    }
    if (response.status === 503 && body?.state === "storage_not_configured") return unavailable("storage_not_configured");
    return { status: response.status, body };
  }

  const isOutcome = (value: Answer | Outcome<never>): value is Outcome<never> => "ok" in value;

  async function read<T>(path: string, init?: { method: "POST"; body: unknown }, accept: (answer: Answer) => T | undefined = (answer) => (answer.status < 300 && answer.body ? answer.body as T : undefined)): Promise<Outcome<T>> {
    const answer = await request(path, init);
    if (isOutcome(answer)) return answer;
    const data = accept(answer);
    return data === undefined ? unavailable(`http_${answer.status}`) : { ok: true, data };
  }

  return {
    mode: "api",
    baseUrl: base,
    readiness: () => read<Readiness>("/health/ready", undefined, ({ status, body }) => {
      if (body?.service !== "service-management-api" || body.schemaVersion !== "service-management-api.v1") return;
      if (!(status === 200 && body.status === "ready") && !(status === 503 && body.status === "not_ready")) return;
      const checks = body.checks as Record<string, unknown> | undefined;
      if (typeof checks?.database !== "string" || typeof checks.secrets !== "string") return;
      return { status: body.status, checks: {
        database: checks.database, secrets: checks.secrets,
        identity: typeof checks.identity === "string" ? checks.identity : "not_reported",
      } };
    }),
    session: () => read<Session>("/api/session", undefined, ({ status, body }) => {
      if (status !== 200 || body?.schemaVersion !== "service-management-api.v1" || typeof body.canProbe !== "boolean") return;
      if (body.state !== "verified" && body.state !== "development" && body.state !== "signed_out") return;
      if (body.state === "signed_out" && body.canProbe) return;
      return { state: body.state, canProbe: body.canProbe };
    }),
    services: () => read<ControlPlaneInventory>("/api/services"),
    probe: (serviceId) => read<ServiceProbeResult>("/api/services/probe", { method: "POST", body: serviceId ? { serviceId } : {} }),
    runners: () => read<Runners>("/api/runners"),
    topology: () => read<Topology>("/api/topology"),
    mcpRegistry: () => read<McpControlPlaneRegistry>("/api/mcp/registry"),
    infraRegistries: () => read<InfraRegistriesSummary>("/api/infra/registries"),
    cloudflareInventory: () => read<CloudflareInventory>("/api/cloudflare/inventory"),
    planCloudflare: (input) => read<CloudflareActionPlanResult>("/api/cloudflare/plan", { method: "POST", body: input }),
    executeCloudflare: (planHash, auditReason) => read<CloudflareExecuteResult>("/api/cloudflare/execute", { method: "POST", body: { planHash, auditReason } }, (answer) => {
      if (answer.status === 409 && answer.body?.state === "cloudflare_control_disabled") return { state: "cloudflare_control_disabled", reason: String(answer.body.reason ?? "") };
      return answer.status < 300 && answer.body ? answer.body as CloudflareExecuteResult : undefined;
    }),
    modelCatalog: (profile) => read<ModelDelegationCatalog>(`/api/models/catalog${profile ? `?profile=${encodeURIComponent(profile)}` : ""}`),
    delegate: (input) => read<ModelDelegationResult>("/api/models/delegate", { method: "POST", body: input }),
    runs: (limit) => read<ModelDelegationRecord[]>(`/api/models/runs${limit ? `?limit=${limit}` : ""}`, undefined, (answer) => (answer.status < 300 && Array.isArray(answer.body?.runs) ? answer.body.runs as ModelDelegationRecord[] : undefined)),
    run: (id) => read<ModelDelegationRecord | null>(`/api/models/runs/${encodeURIComponent(id)}`, undefined, (answer) => {
      if (answer.status === 404) return null;
      return answer.status < 300 && answer.body?.run ? answer.body.run as ModelDelegationRecord : undefined;
    }),
    executions: () => read<Executions>("/api/executions"),
    secrets: () => read<SecretsView>("/api/secrets"),
  };
}

/** How the top bar names the API: its host for an absolute URL, otherwise the URL as written. Never throws. */
export function apiLabel(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}
