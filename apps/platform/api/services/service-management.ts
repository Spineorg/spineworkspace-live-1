import gatewayManifest from "../../../../services/gateway/service.json";
import oneAuthManifest from "../../../../services/one-auth/service.json";
import marketplaceManifest from "../../../../services/marketplace/service.json";
import mcpPoolManifest from "../../../../services/mcp-pool/service.json";
import fabricManifest from "../../../../services/spine-fabric/service.json";
import executionManifest from "../../../../services/execution/service.json";
import mcpConnectorManifest from "../../../../services/mcp-connector/service.json";
import paymentGatewayManifest from "../../../../services/payment-gateway/service.json";
import spineGuideManifest from "../../../../services/spine-guide/service.json";
import estate from "../../../../config/infrastructure/estate.json";
import {
  deploymentRunners,
  serviceBlueprints,
  workloadRunners,
  type DeploymentRunner,
  type EndpointProbe,
  type ServiceBlueprint,
  type ServiceManagementInventory,
  type ServiceObservation,
  type ServiceProbeResult,
} from "../../../../contracts/service-management";

type ServiceManifest = {
  name: string;
  owner: string;
  contract: string;
  version: string;
  entry: string;
  health?: string;
  readiness?: string;
};

const manifests: Record<string, ServiceManifest> = {
  gateway: gatewayManifest,
  "one-auth": oneAuthManifest,
  marketplace: marketplaceManifest,
  "mcp-pool": mcpPoolManifest,
  "spine-fabric": fabricManifest,
  execution: executionManifest,
  "mcp-connector": mcpConnectorManifest,
  "payment-gateway": paymentGatewayManifest,
  "spine-guide": spineGuideManifest,
};

const applicationManifests: Record<string, ServiceManifest> = {
  platform: { name: "platform", owner: "Platform Experience", contract: "platform-api.v1", version: "workspace", entry: "apps/platform/api/boot.ts", health: "/health", readiness: "/health/ready" },
  marketing: { name: "marketing", owner: "Product Experience", contract: "static-web.v1", version: "workspace", entry: "apps/marketing", health: "/", readiness: "/" },
  workbench: { name: "workbench", owner: "Product Experience", contract: "workbench-projection.v1", version: "workspace", entry: "packages/workbench-ui", health: "/", readiness: "/" },
  "service-management": { name: "service-management", owner: "Platform Operations", contract: "service-management-control-plane.v1", version: "workspace", entry: "apps/service-management/api/boot.ts", health: "/health", readiness: "/health/ready" },
  database: { name: "database", owner: "Data Platform", contract: "mysql.v8.4", version: "8.4", entry: "infra/docker/docker-compose.prod.yml" },
};

const estateServices = new Map(estate.services.map((service) => [service.path.slice("services/".length), service]));
const serviceOrder = [...new Set([...Object.keys(serviceBlueprints), "docs", ...estateServices.keys()])];
const workerRunner: DeploymentRunner = {
  id: "cloudflare-workers",
  label: "Cloudflare Workers",
  kind: "cloud_runtime",
  environment: "Cloudflare",
  serviceIds: [...estateServices].filter(([, service]) => service.workerConfig).map(([id]) => id),
  coverage: "partial",
  evidence: "declared",
  note: "Services with a declared Worker configuration. Deployments and health are not inferred.",
};
const runners = [...deploymentRunners, workerRunner];

function getBlueprint(id: string): ServiceBlueprint {
  if (Object.hasOwn(serviceBlueprints, id)) return serviceBlueprints[id];
  const service = estateServices.get(id);
  return {
    kind: id === "docs" ? "application" : service?.runtime === "cloudflare-worker" ? "microservice" : "infrastructure",
    layer: id === "docs" ? "Experience" : "Infrastructure",
    description: service
      ? `Declared estate entry · ${service.runtime} · ${service.portability}.`
      : "Supporting documentation site. Hosting targets are declared in the infrastructure estate.",
    packageName: "Not declared",
    port: null,
    contract: "Not declared",
    version: "Not declared",
    health: null,
    readiness: null,
    source: "deployment_manifest",
    dependencies: [],
  };
}

function emptyObservation(serviceId: string): ServiceObservation {
  const blueprint = getBlueprint(serviceId);
  const unsupported = !blueprint.health && !blueprint.readiness;
  return {
    serviceId,
    state: unsupported ? "unsupported" : "not_configured",
    configured: false,
    observedAt: null,
    health: null,
    readiness: null,
  };
}

export function getServiceManagementInventory(): ServiceManagementInventory {
  return {
    schemaVersion: "service-management.v1",
    services: serviceOrder.map((id) => {
      const blueprint = getBlueprint(id);
      const manifest = manifests[id] ?? applicationManifests[id];
      const estateService = estateServices.get(id);
      return {
        ...blueprint,
        id,
        owner: manifest?.owner ?? "Not declared",
        contract: manifest?.contract ?? blueprint.contract,
        version: manifest?.version ?? blueprint.version,
        entry: manifest?.entry ?? estateService?.workerConfig ?? estateService?.path ?? "apps/docs",
        health: manifest?.health ?? blueprint.health,
        readiness: manifest?.readiness ?? blueprint.readiness,
        runnerIds: runners.filter((runner) => runner.serviceIds.includes(id)).map((runner) => runner.id),
        observation: emptyObservation(id),
      };
    }),
    runners: runners.map((runner) => ({ ...runner, serviceIds: [...runner.serviceIds] })),
    workloads: workloadRunners.map((runner) => ({ ...runner })),
    observationPolicy: {
      mode: "on_demand",
      history: "not_persisted",
      control: "read_only",
      note: "Declarations come from repository manifests and the infrastructure estate. Health is observed only through explicit on-demand probes with declared paths and operator-configured URLs. Probe history is not persisted and no runner control is inferred.",
    },
  };
}

function configuredBaseUrl(serviceId: string): string | null {
  const key = `SERVICE_MANAGEMENT_${serviceId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_URL`;
  return process.env[key]?.trim() || null;
}

function endpointUrl(raw: string, path: string): URL {
  const url = new URL(raw);
  const production = process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT === "1";
  if (url.username || url.password || url.search || url.hash) throw new Error("unsafe_observation_url");
  if (production && url.protocol !== "https:") throw new Error("https_required");
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("unsupported_protocol");
  url.pathname = url.pathname.replace(/\/health(?:\/ready)?\/?$/, "").replace(/\/$/, "") + (path.startsWith("/") ? path : `/${path}`);
  return url;
}

async function probeEndpoint(raw: string, endpoint: "health" | "readiness", path: string): Promise<EndpointProbe> {
  const started = Date.now();
  try {
    const response = await fetch(endpointUrl(raw, path), {
      headers: { accept: "application/json, text/html;q=0.8" },
      redirect: "error",
      signal: AbortSignal.timeout(4_000),
    });
    const text = (await response.text()).slice(0, 16_384);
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
    return {
      endpoint,
      path,
      ok: false,
      httpStatus: null,
      latencyMs: Date.now() - started,
      reportedService: null,
      reportedStatus: null,
      evidence: "not_observed",
      reason: "request_failed",
    };
  }
}

export async function probeService(serviceId: string): Promise<ServiceObservation> {
  if (!serviceOrder.includes(serviceId)) throw new Error("service_not_found");
  const blueprint = getBlueprint(serviceId);
  if (!blueprint.health && !blueprint.readiness) return { ...emptyObservation(serviceId), state: "unsupported" };
  const raw = configuredBaseUrl(serviceId);
  if (!raw) return emptyObservation(serviceId);

  const paths = [...new Set([blueprint.health, blueprint.readiness].filter((path): path is string => Boolean(path)))];
  try {
    paths.forEach((path) => endpointUrl(raw, path));
  } catch {
    return { ...emptyObservation(serviceId), state: "configuration_invalid", configured: true };
  }

  const probes = await Promise.all(paths.map(async (path): Promise<EndpointProbe> => ({
    ...(await probeEndpoint(raw, path === blueprint.health && blueprint.health !== blueprint.readiness ? "health" : "readiness", path)),
  })));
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

  return {
    serviceId,
    state,
    configured: true,
    observedAt: new Date().toISOString(),
    health,
    readiness,
  };
}

export async function probeServices(serviceId?: string): Promise<ServiceProbeResult> {
  const ids = serviceId ? [serviceId] : serviceOrder;
  const observations = await Promise.all(ids.map((id) => probeService(id)));
  return {
    observations,
    configuredCount: observations.filter((observation) => observation.configured).length,
    probedAt: new Date().toISOString(),
  };
}
