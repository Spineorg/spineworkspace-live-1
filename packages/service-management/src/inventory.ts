import { catalog } from "./catalog";
import type { ControlPlaneInventory, EndpointProbe, ProbeEnv, Runners, ServiceObservation, ServiceProbeResult } from "./types";

export { getTopology } from "./topology";
export { getInfraRegistriesSummary, getMcpControlPlaneRegistry } from "./ecosystem";
export type * from "./ecosystem";
export type * from "./types";

const PROBE_TIMEOUT_MS = 4_000;

/** Declared services, runners and workloads. Observations start unprobed; nothing here is inferred. */
export function getServiceInventory(): ControlPlaneInventory {
  return {
    schemaVersion: "service-management.v1",
    services: catalog.services.map((service) => structuredClone(service)),
    runners: catalog.runners.map((runner) => ({ ...runner, serviceIds: [...runner.serviceIds] })),
    workloads: catalog.workloads.map((runner) => ({ ...runner })),
    observationPolicy: {
      mode: "on_demand",
      history: "not_persisted",
      control: "read_only",
      note: "Declarations come from repository manifests and Wrangler files. Health is observed only through explicit on-demand probes of operator-configured service URLs. Probe history is not persisted and no runner control is inferred.",
    },
  };
}

export function getRunners(): Runners {
  const inventory = getServiceInventory();
  return { deployment: inventory.runners, workload: inventory.workloads };
}

function endpointUrl(raw: string, path: string, production: boolean): URL {
  const url = new URL(raw);
  if (url.username || url.password || url.search || url.hash) throw new Error("unsafe_observation_url");
  if (production && url.protocol !== "https:") throw new Error("https_required");
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("unsupported_protocol");
  url.pathname = url.pathname.replace(/\/health(?:\/ready)?\/?$/, "").replace(/\/$/, "") + (path.startsWith("/") ? path : `/${path}`);
  return url;
}

/** Runs the request and reads its body, failing after `ms` even when the fetch ignores its abort signal. */
async function requestWithTimeout(fetchImpl: typeof fetch, url: URL, ms: number): Promise<{ response: Response; text: string }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error("probe_timeout")); }, ms);
  });
  const request = (async () => {
    const response = await fetchImpl(url, { headers: { accept: "application/json, text/html;q=0.8" }, redirect: "manual", signal: controller.signal });
    return { response, text: (await response.text()).slice(0, 16_384) };
  })();
  try {
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function probeEndpoint(fetchImpl: typeof fetch, url: URL, endpoint: "health" | "readiness", path: string): Promise<EndpointProbe> {
  const started = Date.now();
  try {
    const { response, text } = await requestWithTimeout(fetchImpl, url, PROBE_TIMEOUT_MS);
    let payload: { service?: unknown; status?: unknown; state?: unknown } = {};
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed as typeof payload;
    } catch {
      // Static application responses are reachable but carry no service health declaration.
    }
    return {
      endpoint,
      path,
      ok: response.ok,
      httpStatus: response.status,
      latencyMs: Date.now() - started,
      reportedService: typeof payload.service === "string" ? payload.service : null,
      reportedStatus: typeof payload.status === "string" ? payload.status : typeof payload.state === "string" ? payload.state : null,
      evidence: "http_observed",
      reason: response.ok ? undefined : "http_error",
    };
  } catch {
    return { endpoint, path, ok: false, httpStatus: null, latencyMs: Date.now() - started, reportedService: null, reportedStatus: null, evidence: "not_observed", reason: "request_failed" };
  }
}

async function probeService(env: ProbeEnv, serviceId: string, fetchImpl: typeof fetch): Promise<ServiceObservation> {
  const service = catalog.services.find((candidate) => candidate.id === serviceId);
  if (!service) throw new Error("service_not_found");
  const empty: ServiceObservation = { serviceId, state: "not_configured", configured: false, observedAt: null, health: null, readiness: null };
  if (!service.health && !service.readiness) return { ...empty, state: "unsupported" };
  const raw = env.serviceUrl(serviceId)?.trim() || null;
  if (!raw) return empty;

  const paths = [...new Set([service.health, service.readiness].filter((path): path is string => Boolean(path)))];
  let urls: URL[];
  try {
    urls = paths.map((path) => endpointUrl(raw, path, env.production));
  } catch {
    return { ...empty, state: "configuration_invalid", configured: true };
  }

  const probes = await Promise.all(paths.map((path, index) =>
    probeEndpoint(fetchImpl, urls[index], path === service.health && service.health !== service.readiness ? "health" : "readiness", path)));
  const health = probes.find((probe) => probe.endpoint === "health") ?? null;
  const readiness = probes.find((probe) => probe.endpoint === "readiness") ?? null;
  const mismatch = probes.some((probe) => probe.reportedService && probe.reportedService !== serviceId);
  const successful = probes.filter((probe) => probe.ok);
  const reportedHealthy = successful.length === probes.length && probes.some((probe) => ["healthy", "ok"].includes(probe.reportedStatus?.toLowerCase() ?? ""));
  const state = mismatch
    ? "mismatch"
    : reportedHealthy
      ? "healthy"
      : successful.length === probes.length
        ? "reachable"
        : successful.length > 0
          ? "degraded"
          : "unavailable";
  return { serviceId, state, configured: true, observedAt: new Date().toISOString(), health, readiness };
}

/** Probes one service, or every declared service, at its operator-configured URL. */
export async function probeServices(env: ProbeEnv, serviceId?: string, fetchImpl: typeof fetch = fetch): Promise<ServiceProbeResult> {
  if (serviceId && !catalog.services.some((service) => service.id === serviceId)) throw new Error("service_not_found");
  const ids = serviceId ? [serviceId] : catalog.services.map((service) => service.id);
  const observations = await Promise.all(ids.map((id) => probeService(env, id, fetchImpl)));
  return { observations, configuredCount: observations.filter((observation) => observation.configured).length, probedAt: new Date().toISOString() };
}
