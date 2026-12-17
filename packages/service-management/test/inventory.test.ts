import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { fileURLToPath } from "node:url";
import { getRunners, getServiceInventory, getTopology, probeServices, type ProbeEnv } from "../src/inventory";
import generated from "../src/generated/worker-manifests.json";
// @ts-expect-error — plain ESM tool without type declarations
import { buildServiceMap } from "../../../tools/service-map.mjs";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const workerServices = ["pipeline", "intelligence", "knowledge", "loader", "connector", "govern", "hermes", "continuity", "normalizer", "tenants", "integration-management-mcp"];
const servers = new Set<Server>();

afterEach(async () => {
  vi.useRealTimers();
  for (const server of servers) await new Promise<void>((resolve) => server.close(() => resolve()));
  servers.clear();
});

function env(urls: Record<string, string> = {}, production = false): ProbeEnv {
  return { serviceUrl: (id) => urls[id] ?? null, production };
}

async function observationServer(handler: (path: string) => { status?: number; body?: string; contentType?: string }) {
  const server = createServer((request, response) => {
    const result = handler(request.url ?? "/");
    response.writeHead(result.status ?? 200, { "content-type": result.contentType ?? "application/json" });
    response.end(result.body ?? "{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  servers.add(server);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test_server_address_missing");
  return `http://127.0.0.1:${address.port}`;
}

describe("service inventory", () => {
  it("includes the declared services, the eleven Worker services, the recovered Workers and the control plane itself", () => {
    const inventory = getServiceInventory();
    const ids = inventory.services.map((service) => service.id);
    for (const id of ["gateway", "one-auth", "marketplace", "mcp-pool", "spine-fabric", "execution", "mcp-connector", "payment-gateway", "platform", "marketing", "workbench", "database"]) expect(ids).toContain(id);
    for (const id of workerServices) expect(ids).toContain(id);
    expect(ids).toContain("service-management");
    expect(ids).toContain("service-management-api");
    for (const id of ["workflow", "store", "schema-ai"]) expect(ids).toContain(id);
    expect(inventory.services).toHaveLength(50);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("uses the real Cloudflare Worker names from the Wrangler files", () => {
    const byId = new Map(getServiceInventory().services.map((service) => [service.id, service]));
    expect(byId.get("pipeline")?.workerName).toBe("spineworkspace-pipeline");
    expect(byId.get("hermes")?.workerName).toBe("spineworkspace-hermes");
    expect(byId.get("normalizer")?.workerName).toBe("spineworkspace-normalizer-worker");
    expect(byId.get("pipeline")?.source).toBe("wrangler_manifest");
    expect(byId.get("pipeline")?.health).toBe("/health");
    expect(byId.get("pipeline")?.readiness).toBeNull();
    expect(byId.get("gateway")?.workerName).toBe("spineworkspace-gateway");
  });

  it("keeps dependencies inside the inventory and binds every service to a runner", () => {
    const inventory = getServiceInventory();
    const ids = new Set(inventory.services.map((service) => service.id));
    for (const service of inventory.services) {
      for (const dependency of service.dependencies) expect(ids.has(dependency.serviceId)).toBe(true);
      expect(service.runnerIds.length, service.id).toBeGreaterThan(0);
    }
    const aws = inventory.runners.find((runner) => runner.id === "aws-ecs-fargate")!;
    expect(aws.serviceIds).not.toContain("platform");
    expect(aws.coverage).toBe("partial");
  });

  it("starts with declarations rather than invented health observations", () => {
    const inventory = getServiceInventory();
    expect(inventory.observationPolicy.control).toBe("read_only");
    expect(inventory.observationPolicy.history).toBe("not_persisted");
    expect(inventory.services.find((service) => service.id === "gateway")?.observation.state).toBe("not_configured");
    expect(inventory.services.find((service) => service.id === "database")?.observation.state).toBe("unsupported");
  });

  it("lists deployment and workload runners, including the Cloudflare runners", () => {
    const runners = getRunners();
    expect(runners.deployment.map((runner) => runner.id)).toEqual(expect.arrayContaining(["docker-compose-prod", "cloudflare-workers", "cloudflare-pages"]));
    expect(runners.deployment.find((runner) => runner.id === "cloudflare-workers")?.serviceIds).toEqual(expect.arrayContaining([...workerServices, "service-management-api"]));
    expect(runners.workload.map((runner) => runner.id)).toContain("agent-runner");
  });
});

describe("topology", () => {
  it("draws edges only from declared dependencies and Cloudflare service bindings", () => {
    const { nodes, edges } = getTopology();
    const nodeIds = new Set(nodes.map((node) => node.id));
    for (const edge of edges) {
      expect(["blueprint", "service_binding"]).toContain(edge.source);
      expect(nodeIds.has(edge.from)).toBe(true);
      expect(nodeIds.has(edge.to)).toBe(true);
      expect(edge.from).not.toBe(edge.to);
    }
    const blueprintEdges = getServiceInventory().services
      .filter((service) => service.source !== "wrangler_manifest")
      .flatMap((service) => service.dependencies.map((dependency) => `${service.id}->${dependency.serviceId}`));
    for (const key of blueprintEdges) expect(edges.some((edge) => edge.source === "blueprint" && `${edge.from}->${edge.to}` === key)).toBe(true);
    expect(edges.some((edge) => edge.source === "service_binding" && edge.from === "hermes" && edge.to === "govern")).toBe(true);
    expect(edges.some((edge) => edge.source === "service_binding" && edge.from === "pipeline" && edge.to === "mcp-connector")).toBe(true);
  });

  it("marks binding targets that are not in this repository as external", () => {
    const { nodes } = getTopology();
    for (const worker of ["spineworkspace-spine", "spineworkspace-admin", "hub-controller-api"]) {
      const node = nodes.find((candidate) => candidate.id === worker);
      expect(node, worker).toBeDefined();
      expect(node?.inRepository).toBe(false);
      expect(node?.workerName).toBe(worker);
    }
    expect(nodes.find((node) => node.id === "pipeline")?.inRepository).toBe(true);
    expect(nodes.find((node) => node.id === "mcp-pool")?.inRepository).toBe(true);
    expect(nodes.find((node) => node.id === "tenants")?.inRepository).toBe(true);
    expect(nodes.find((node) => node.id === "integration-management-mcp")?.inRepository).toBe(true);
    // Recovered from source on 13 Dec 2026: no longer external binding targets.
    for (const [id, worker] of [["workflow", "spineworkspace-workflow"], ["store", "spineworkspace-store"]]) {
      const node = nodes.find((candidate) => candidate.id === id);
      expect(node?.inRepository, id).toBe(true);
      expect(node?.workerName).toBe(worker);
      expect(nodes.some((candidate) => candidate.id === worker)).toBe(false);
    }
  });

  it("keeps the generated Worker manifest in step with the Wrangler files", () => {
    expect(buildServiceMap(repoRoot)).toEqual(generated);
  });
});

describe("service probes", () => {
  it("returns not_configured when no operator URL exists", async () => {
    const result = await probeServices(env(), "gateway");
    expect(result.observations[0].state).toBe("not_configured");
    expect(result.observations[0].configured).toBe(false);
    expect(result.observations[0].observedAt).toBeNull();
  });

  it("observes real health and readiness responses with latency and reported status", async () => {
    const base = await observationServer((path) => ({ body: JSON.stringify({ service: "gateway", status: path === "/health/ready" ? "healthy" : "declared" }) }));
    const result = (await probeServices(env({ gateway: base }), "gateway")).observations[0];
    expect(result.state).toBe("healthy");
    expect(result.health?.httpStatus).toBe(200);
    expect(result.readiness?.reportedStatus).toBe("healthy");
    expect(result.readiness?.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.observedAt).not.toBeNull();
  });

  it("probes a Worker service on /health only", async () => {
    const base = await observationServer(() => ({ body: JSON.stringify({ service: "pipeline", status: "ok" }) }));
    const result = (await probeServices(env({ pipeline: base }), "pipeline")).observations[0];
    expect(result.state).toBe("healthy");
    expect(result.health?.path).toBe("/health");
    expect(result.readiness).toBeNull();
  });

  it("distinguishes a reachable static application from a service reporting healthy", async () => {
    const base = await observationServer(() => ({ body: "<html>ok</html>", contentType: "text/html" }));
    const result = (await probeServices(env({ platform: base }), "platform")).observations[0];
    expect(result.state).toBe("reachable");
    expect(result.readiness?.reportedStatus).toBeNull();
  });

  it("fails closed for a mismatched service identity", async () => {
    const base = await observationServer(() => ({ body: JSON.stringify({ service: "another-service", status: "healthy" }) }));
    expect((await probeServices(env({ gateway: base }), "gateway")).observations[0].state).toBe("mismatch");
  });

  it("rejects credential-bearing observation URLs without exposing them", async () => {
    const result = (await probeServices(env({ gateway: "https://user:secret@example.com/health/ready" }), "gateway")).observations[0];
    expect(result.state).toBe("configuration_invalid");
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("requires HTTPS for observation URLs in production", async () => {
    const result = (await probeServices(env({ gateway: "http://gateway.example.com" }, true), "gateway")).observations[0];
    expect(result.state).toBe("configuration_invalid");
  });

  it("reports an unavailable endpoint and never converts failure to healthy", async () => {
    const base = await observationServer(() => ({ status: 503, body: JSON.stringify({ service: "gateway", status: "unavailable" }) }));
    const result = (await probeServices(env({ gateway: base }), "gateway")).observations[0];
    expect(result.state).toBe("unavailable");
    expect(result.readiness?.httpStatus).toBe(503);
    expect(result.readiness?.ok).toBe(false);
  });

  it("reports a target that never answers as unavailable after four seconds", async () => {
    vi.useFakeTimers();
    const neverAnswers = (() => new Promise<Response>(() => undefined)) as typeof fetch;
    const pending = probeServices(env({ gateway: "https://gateway.example.com" }), "gateway", neverAnswers);
    await vi.advanceTimersByTimeAsync(4_000);
    const result = (await pending).observations[0];
    expect(result.state).toBe("unavailable");
    expect(result.health?.reason).toBe("request_failed");
  });

  it("rejects unknown services and counts only configured probes", async () => {
    await expect(probeServices(env(), "not-a-service")).rejects.toThrow("service_not_found");
    const result = await probeServices(env(), "gateway");
    expect(result.configuredCount).toBe(0);
    expect(result.observations).toHaveLength(1);
  });
});

describe("probe redirects (review fix)", () => {
  it("asks fetch not to follow redirects, and treats a redirect as a failed probe", async () => {
    const inits: RequestInit[] = [];
    const result = await probeServices({ serviceUrl: (id) => (id === "gateway" ? "https://gateway.example" : null), production: true }, "gateway", async (_input, init) => {
      inits.push(init ?? {});
      return new Response(null, { status: 302, headers: { location: "https://elsewhere.example/health" } });
    });
    expect(inits.every((init) => init.redirect === "manual")).toBe(true);
    expect(result.observations[0].state).toBe("unavailable");
  });
});

