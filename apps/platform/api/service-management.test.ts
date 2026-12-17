import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import estate from "../../../config/infrastructure/estate.json";
import { getServiceManagementInventory, probeService, probeServices } from "./services/service-management";

const servers = new Set<Server>();
const environmentKeys = [
  "SERVICE_MANAGEMENT_GATEWAY_URL",
  "SERVICE_MANAGEMENT_PLATFORM_URL",
  "NODE_ENV",
  "REPLIT_DEPLOYMENT",
];
const originalEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]));

afterEach(async () => {
  for (const server of servers) await new Promise<void>((resolve) => server.close(() => resolve()));
  servers.clear();
  for (const key of environmentKeys) {
    const value = originalEnvironment[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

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

describe("service management inventory", () => {
  it("includes every microservice, application, infrastructure resource, and runner", () => {
    const inventory = getServiceManagementInventory();
    const expectedIds = [
      ...estate.services.map((service) => service.path.slice("services/".length)),
      ...estate.applications.map((application) => application.surface),
      ...estate.portableSurfaces.map((surface) => surface.surface),
      "database",
    ];
    expect(inventory.services.map((service) => service.id).sort()).toEqual(expectedIds.sort());
    expect(inventory.runners.map((runner) => runner.id)).toContain("docker-compose-prod");
    expect(inventory.workloads.map((runner) => runner.id)).toContain("agent-runner");
  });

  it("keeps dependencies inside the declared inventory and binds runners to services", () => {
    const inventory = getServiceManagementInventory();
    const ids = new Set(inventory.services.map((service) => service.id));
    for (const service of inventory.services) {
      for (const dependency of service.dependencies) expect(ids.has(dependency.serviceId)).toBe(true);
      for (const runnerId of service.runnerIds) {
        expect(inventory.runners.find((runner) => runner.id === runnerId)?.serviceIds).toContain(service.id);
      }
    }
    const workerRunner = inventory.runners.find((runner) => runner.id === "cloudflare-workers");
    expect(workerRunner?.serviceIds).toEqual(estate.services.filter((service) => service.workerConfig).map((service) => service.path.slice("services/".length)));
    expect(workerRunner?.evidence).toBe("declared");
    const aws = inventory.runners.find((runner) => runner.id === "aws-ecs-fargate")!;
    expect(aws.serviceIds).not.toContain("platform");
    expect(aws.coverage).toBe("partial");
  });

  it("starts with declarations rather than invented health observations", () => {
    const inventory = getServiceManagementInventory();
    expect(inventory.observationPolicy.control).toBe("read_only");
    expect(inventory.observationPolicy.history).toBe("not_persisted");
    expect(inventory.services.find((service) => service.id === "gateway")?.observation.state).toBe("not_configured");
    expect(inventory.services.find((service) => service.id === "database")?.observation.state).toBe("unsupported");
    expect(inventory.services.find((service) => service.id === "spine-guide")?.observation.state).toBe("unsupported");
    expect(inventory.services.find((service) => service.id === "spine-guide")?.runnerIds).toContain("buildx-cloud");
  });
});

describe("service observations", () => {
  it("returns not_configured when no operator URL exists", async () => {
    delete process.env.SERVICE_MANAGEMENT_GATEWAY_URL;
    const result = await probeService("gateway");
    expect(result.state).toBe("not_configured");
    expect(result.configured).toBe(false);
    expect(result.observedAt).toBeNull();
  });

  it("lists recovered Workers without inventing a health contract", async () => {
    const service = getServiceManagementInventory().services.find((item) => item.id === "schema-ai");
    expect(service?.runnerIds).toContain("cloudflare-workers");
    expect(service?.health).toBeNull();
    expect(await probeService("schema-ai")).toMatchObject({ state: "unsupported", configured: false, observedAt: null });
  });

  it("observes real health and readiness responses with latency and reported status", async () => {
    const base = await observationServer((path) => ({
      body: JSON.stringify({ service: "gateway", status: path === "/health/ready" ? "healthy" : "declared" }),
    }));
    process.env.SERVICE_MANAGEMENT_GATEWAY_URL = base;
    delete process.env.NODE_ENV;
    const result = await probeService("gateway");
    expect(result.state).toBe("healthy");
    expect(result.health?.httpStatus).toBe(200);
    expect(result.readiness?.reportedStatus).toBe("healthy");
    expect(result.readiness?.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.observedAt).not.toBeNull();
  });

  it("distinguishes a reachable static application from a service reporting healthy", async () => {
    const base = await observationServer(() => ({ body: "<html>ok</html>", contentType: "text/html" }));
    process.env.SERVICE_MANAGEMENT_PLATFORM_URL = base;
    const result = await probeService("platform");
    expect(result.state).toBe("reachable");
    expect(result.readiness?.reportedStatus).toBeNull();
  });

  it("fails closed for a mismatched service identity", async () => {
    const base = await observationServer(() => ({ body: JSON.stringify({ service: "another-service", status: "healthy" }) }));
    process.env.SERVICE_MANAGEMENT_GATEWAY_URL = base;
    const result = await probeService("gateway");
    expect(result.state).toBe("mismatch");
  });

  it("rejects credential-bearing observation URLs without exposing them", async () => {
    process.env.SERVICE_MANAGEMENT_GATEWAY_URL = "https://user:secret@example.com/health/ready";
    const result = await probeService("gateway");
    expect(result.state).toBe("configuration_invalid");
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("reports an unavailable endpoint and never converts failure to healthy", async () => {
    const base = await observationServer(() => ({ status: 503, body: JSON.stringify({ service: "gateway", status: "unavailable" }) }));
    process.env.SERVICE_MANAGEMENT_GATEWAY_URL = base;
    const result = await probeService("gateway");
    expect(result.state).toBe("unavailable");
    expect(result.readiness?.httpStatus).toBe(503);
    expect(result.readiness?.ok).toBe(false);
  });

  it("rejects unknown services and returns only configured probe counts", async () => {
    await expect(probeServices("not-a-service")).rejects.toThrow("service_not_found");
    delete process.env.SERVICE_MANAGEMENT_GATEWAY_URL;
    const result = await probeServices("gateway");
    expect(result.configuredCount).toBe(0);
    expect(result.observations).toHaveLength(1);
  });
});
