import manifest from "./generated/worker-manifests.json";
import { deploymentRunners, serviceBlueprints, workloadRunners } from "../../../contracts/service-management";
import type {
  ControlPlaneService,
  DeploymentRunner,
  ServiceDependency,
  ServiceLayer,
  ServiceObservation,
  TopologyEdge,
  TopologyNode,
  WorkloadRunner,
} from "./types";

type ServiceManifest = { name: string; owner: string; contract: string; version: string; entry: string; health?: string; readiness?: string };
type WorkerManifest = {
  id: string;
  workerName: string | null;
  main: string | null;
  d1Count: number;
  bindings: { binding: string | null; service: string | null }[];
  packageName: string | null;
  version: string | null;
  description: string | null;
  health: string | null;
  readiness: string | null;
};

const serviceManifests = manifest.serviceManifests as Record<string, ServiceManifest>;
const workers = manifest.workers as WorkerManifest[];

const applicationManifests: Record<string, ServiceManifest> = {
  platform: { name: "platform", owner: "Platform Experience", contract: "platform-api.v1", version: "workspace", entry: "apps/platform/api/boot.ts", health: "/health", readiness: "/health/ready" },
  marketing: { name: "marketing", owner: "Product Experience", contract: "static-web.v1", version: "workspace", entry: "apps/marketing", health: "/", readiness: "/" },
  workbench: { name: "workbench", owner: "Product Experience", contract: "workbench-projection.v1", version: "workspace", entry: "apps/workbench", health: "/", readiness: "/" },
  database: { name: "database", owner: "Data Platform", contract: "mysql.v8.4", version: "8.4", entry: "infra/docker/docker-compose.prod.yml" },
  "service-management": { name: "service-management", owner: "Platform Operations", contract: "static-web.v1", version: "workspace", entry: "apps/service-management", health: "/", readiness: "/" },
  "service-management-api": { name: "service-management-api", owner: "Platform Operations", contract: "service-management-api.v1", version: "workspace", entry: "services/service-management-api/src/index.ts", health: "/health", readiness: "/health/ready" },
};

/** Declared order of hand-written blueprints; Worker services derived from Wrangler files follow alphabetically. */
const declaredOrder = ["platform", "marketing", "workbench", "gateway", "one-auth", "marketplace", "mcp-pool", "spine-fabric", "execution", "mcp-connector", "payment-gateway", "database", "service-management", "service-management-api"];

const workerLayers: Record<string, ServiceLayer> = {
  pipeline: "Context", knowledge: "Context", continuity: "Context", normalizer: "Context",
  intelligence: "Capability", loader: "Capability", connector: "Capability",
  govern: "Execution", hermes: "Execution",
};

const WORKER_PREFIX = "spineworkspace-";

function emptyObservation(serviceId: string, probeable: boolean): ServiceObservation {
  return { serviceId, state: probeable ? "not_configured" : "unsupported", configured: false, observedAt: null, health: null, readiness: null };
}

function buildCatalog() {
  for (const id of declaredOrder) if (!serviceBlueprints[id]) throw new Error(`service_declaration_missing:${id}`);
  const workerById = new Map(workers.map((worker) => [worker.id, worker]));
  const derived = workers.filter((worker) => !serviceBlueprints[worker.id]).map((worker) => worker.id).sort();
  const ids = [...declaredOrder, ...derived];
  const idSet = new Set(ids);
  const idByWorkerName = new Map(workers.filter((worker) => worker.workerName).map((worker) => [worker.workerName as string, worker.id]));

  const resolveWorker = (workerName: string): string | null => {
    const direct = idByWorkerName.get(workerName);
    if (direct && idSet.has(direct)) return direct;
    if (workerName.startsWith(WORKER_PREFIX) && idSet.has(workerName.slice(WORKER_PREFIX.length))) return workerName.slice(WORKER_PREFIX.length);
    return null;
  };

  const edges: TopologyEdge[] = [];
  const externalWorkers = new Set<string>();
  const addEdge = (edge: TopologyEdge) => {
    if (edge.from === edge.to) return;
    if (!edges.some((existing) => existing.from === edge.from && existing.to === edge.to && existing.source === edge.source)) edges.push(edge);
  };

  const bindingDependencies = (worker: WorkerManifest): ServiceDependency[] => {
    const byTarget = new Map<string, string[]>();
    for (const binding of worker.bindings) {
      if (!binding.service) continue;
      const target = resolveWorker(binding.service) ?? binding.service;
      if (target === worker.id) continue;
      byTarget.set(target, [...(byTarget.get(target) ?? []), binding.binding ?? binding.service]);
    }
    return [...byTarget.entries()]
      .filter(([target]) => idSet.has(target))
      .map(([target, bindings]) => ({ serviceId: target, relationship: "runtime" as const, detail: `Cloudflare service binding ${bindings.join(", ")}` }));
  };

  const cloudflareWorkerIds = ids.filter((id) => workerById.has(id) || serviceBlueprints[id]?.source === "wrangler_manifest");
  const baseRunners: DeploymentRunner[] = deploymentRunners.map((runner) => ({
    ...runner,
    serviceIds: runner.id === "cloudflare-workers" ? cloudflareWorkerIds : [...runner.serviceIds],
  }));
  const runners: DeploymentRunner[] = [
    ...baseRunners,
    ...(baseRunners.some((r) => r.id === "cloudflare-workers") ? [] : [{
      id: "cloudflare-workers",
      label: "Cloudflare Workers",
      kind: "cloud_runtime" as const,
      environment: "Cloudflare",
      serviceIds: cloudflareWorkerIds,
      coverage: "partial" as const,
      evidence: "declared" as const,
      note: "Services with a declared Wrangler configuration. Deployments and health are observed separately.",
    }]),
    ...(baseRunners.some((r) => r.id === "cloudflare-pages") ? [] : [{
      id: "cloudflare-pages",
      label: "Cloudflare Pages",
      kind: "cloud_runtime" as const,
      environment: "Cloudflare",
      serviceIds: ["marketing", "workbench", "service-management"],
      coverage: "partial" as const,
      evidence: "declared" as const,
      note: "Static web applications targeting Cloudflare Pages.",
    }]),
  ];
  const runnerIdsFor = (id: string) => runners.filter((runner) => runner.serviceIds.includes(id)).map((runner) => runner.id);

  const services: ControlPlaneService[] = ids.map((id) => {
    const blueprint = serviceBlueprints[id];
    const worker = workerById.get(id) ?? null;
    if (blueprint) {
      const declared = serviceManifests[id] ?? applicationManifests[id];
      if (!declared) throw new Error(`service_declaration_missing:${id}`);
      const health = declared.health ?? blueprint.health;
      const readiness = declared.readiness ?? blueprint.readiness;
      for (const dependency of blueprint.dependencies) addEdge({ from: id, to: dependency.serviceId, relationship: dependency.relationship, source: "blueprint" });
      return {
        ...blueprint,
        id,
        owner: declared.owner,
        contract: declared.contract,
        version: declared.version,
        entry: declared.entry,
        health,
        readiness,
        dependencies: blueprint.dependencies.map((dependency) => ({ ...dependency })),
        runnerIds: runnerIdsFor(id),
        observation: emptyObservation(id, Boolean(health || readiness)),
        workerName: worker?.workerName ?? null,
      };
    }
    const derivedWorker = worker as WorkerManifest;
    return {
      kind: "microservice",
      layer: workerLayers[id] ?? "Capability",
      description: derivedWorker.description ?? `Cloudflare Worker ${derivedWorker.workerName}`,
      packageName: derivedWorker.packageName ?? id,
      port: null,
      contract: "not_declared",
      version: derivedWorker.version ?? "not_declared",
      health: derivedWorker.health,
      readiness: derivedWorker.readiness,
      source: "wrangler_manifest",
      dependencies: bindingDependencies(derivedWorker),
      id,
      owner: "not_declared",
      entry: `services/${id}/${derivedWorker.main ?? "src/index.ts"}`,
      runnerIds: runnerIdsFor(id),
      observation: emptyObservation(id, Boolean(derivedWorker.health || derivedWorker.readiness)),
      workerName: derivedWorker.workerName,
    };
  });

  for (const worker of workers) {
    if (!idSet.has(worker.id)) continue;
    for (const binding of worker.bindings) {
      if (!binding.service) continue;
      const target = resolveWorker(binding.service);
      if (target) addEdge({ from: worker.id, to: target, relationship: "runtime", source: "service_binding" });
      else {
        externalWorkers.add(binding.service);
        addEdge({ from: worker.id, to: binding.service, relationship: "runtime", source: "service_binding" });
      }
    }
  }

  const nodes: TopologyNode[] = [
    ...services.map((service) => ({ id: service.id, layer: service.layer, kind: service.kind, workerName: service.workerName, inRepository: true })),
    ...[...externalWorkers].sort().map((workerName) => ({ id: workerName, layer: null, kind: "external" as const, workerName, inRepository: false })),
  ];

  return { services, runners, workloads: workloadRunners.map((runner): WorkloadRunner => ({ ...runner })), nodes, edges };
}

export const catalog = buildCatalog();
