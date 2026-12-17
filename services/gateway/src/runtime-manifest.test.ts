import { describe, expect, it } from "vitest";

import {
  AVAILABILITY_LADDER,
  RUNTIME_MANIFEST_CONTRACT,
  buildRuntimeManifest,
  handleRuntimeManifestGateway,
} from "./runtime-manifest";

const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "actor-a",
  membershipRole: "admin",
  productSessionVerified: true,
};

const request = (init: { headers?: Record<string, string>; method?: string; url?: string } = {}) =>
  new Request(init.url ?? "https://gateway/api/v1/operations/runtime-manifest", {
    method: init.method ?? "GET",
    headers: { "x-expected-workspace-id": scope.workspaceId, ...init.headers },
  });

describe("runtime manifest", () => {
  it("reports only the rungs it can evidence, and names what it cannot", () => {
    const manifest = buildRuntimeManifest(scope);
    expect(manifest.contract).toBe(RUNTIME_MANIFEST_CONTRACT);
    expect(manifest.availabilityLadder).toEqual(AVAILABILITY_LADDER);
    expect(manifest.counts.declared).toBe(manifest.services.length);
    // Nothing above "declared": no provider read has been made.
    for (const rung of ["discovered", "deployed", "bound", "authenticated", "executable", "verified"]) {
      expect(manifest.counts[rung]).toBe(0);
    }
    expect(manifest.notObserved).toEqual(
      expect.arrayContaining(["deployment", "health", "version", "bindings", "authentication", "execution"]),
    );
    for (const service of manifest.services) {
      expect(service.availability).toBe("declared");
      expect(service.nextEvidence).toContain("deployment");
      expect(service).not.toHaveProperty("health");
      expect(service).not.toHaveProperty("version");
      expect(service).not.toHaveProperty("status");
    }
  });

  it("carries the MCP registry state where the repository declares one", () => {
    const { services } = buildRuntimeManifest(scope);
    const devMcp = services.find((service) => service.id === "dev-mcp");
    expect(devMcp?.mcpRegistryState).toBe("registered");
    expect(services.filter((service) => service.mcpRegistryState).length).toBeGreaterThan(0);
  });

  it("serves admins and refuses everyone else", async () => {
    const ok = await handleRuntimeManifestGateway(request(), scope);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toContain("no-store");

    expect((await handleRuntimeManifestGateway(request(), { ...scope, productSessionVerified: false })).status).toBe(401);
    for (const role of ["member", "guest", "operator", "integrator"]) {
      expect((await handleRuntimeManifestGateway(request(), { ...scope, membershipRole: role })).status, role).toBe(403);
    }
    expect((await handleRuntimeManifestGateway(request({ headers: { "x-expected-workspace-id": "other" } }), scope)).status).toBe(409);
    expect((await handleRuntimeManifestGateway(request({ url: "https://gateway/api/v1/operations/runtime-manifest?x=1" }), scope)).status).toBe(404);
    expect((await handleRuntimeManifestGateway(request({ method: "POST" }), scope)).status).toBe(405);
  });

  it("answers identically on repeat — no clock, no per-call state", async () => {
    const first = await (await handleRuntimeManifestGateway(request(), scope)).json();
    const second = await (await handleRuntimeManifestGateway(request(), scope)).json();
    expect(second).toEqual(first);
  });
});
