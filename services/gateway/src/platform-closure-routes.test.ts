import { describe, expect, it } from "vitest";
import { handlePlatformClosureRoute } from "./platform-closure-routes";

const okAuth = async () => ({
  ok: true as const,
  authority: {
    tenantId: "tenant-demo",
    userId: "user-demo-verification",
    workspaceId: "workspace-demo",
    role: "admin",
  },
});

const denyAuth = async () => ({
  ok: false as const,
  response: new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
});

describe("Gateway Pure Platform closure routes", () => {
  it("fails closed with 401 when unauthenticated on all closure routes", async () => {
    for (const [method, path] of [
      ["GET", "/api/v1/capabilities/assets"],
      ["GET", "/api/v1/network/publications"],
      ["GET", "/api/v1/frontends/registry"],
      ["POST", "/api/v1/frontends/pairings"],
      ["GET", "/api/v1/frontends/pairing/manifest"],
    ]) {
      const res = await handlePlatformClosureRoute({
        request: new Request(`https://gateway.fixture${path}`, { method }),
        pathname: path,
        env: {},
        corsOrigin: "*",
        resolveAuthority: denyAuth,
      });
      expect(res?.status).toBe(401);
    }
  });

  it("serves capability-fabric.assets and network.publications under verified tenant authority", async () => {
    const assetsRes = await handlePlatformClosureRoute({
      request: new Request("https://gateway.fixture/api/v1/capabilities/assets"),
      pathname: "/api/v1/capabilities/assets",
      env: {},
      corsOrigin: "https://platform.spineworkspace.com",
      resolveAuthority: okAuth,
    });
    expect(assetsRes?.status).toBe(200);
    const assets = (await assetsRes!.json()) as Record<string, any>;
    expect(assets.contract).toBe("capability-fabric.assets");
    expect(assets.catalogSummary.domainSkills).toBe(42);
    expect(assets.provenance.bindings).toBe("unverified");

    const pubRes = await handlePlatformClosureRoute({
      request: new Request("https://gateway.fixture/api/v1/network/publications"),
      pathname: "/api/v1/network/publications",
      env: {},
      corsOrigin: "https://platform.spineworkspace.com",
      resolveAuthority: okAuth,
    });
    expect(pubRes?.status).toBe(200);
    const pubs = (await pubRes!.json()) as Record<string, any>;
    expect(pubs.contract).toBe("network.publications");
    expect(pubs.publications[0].id).toBe("com.spineworkspace/spine-network");
  });

  it("serves frontends registry, validates pairing origins, and returns atomic pairing manifest", async () => {
    const badPair = await handlePlatformClosureRoute({
      request: new Request("https://gateway.fixture/api/v1/frontends/pairings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ frontendId: "bad", origin: "javascript:alert(1)" }),
      }),
      pathname: "/api/v1/frontends/pairings",
      env: {},
      corsOrigin: "*",
      resolveAuthority: okAuth,
    });
    expect(badPair?.status).toBe(400);

    const goodPair = await handlePlatformClosureRoute({
      request: new Request("https://gateway.fixture/api/v1/frontends/pairings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          frontendId: "apps-agentic-home",
          origin: "https://ai.spineworkspace.com",
        }),
      }),
      pathname: "/api/v1/frontends/pairings",
      env: {},
      corsOrigin: "*",
      resolveAuthority: okAuth,
    });
    expect(goodPair?.status).toBe(201);
    const pairBody = (await goodPair!.json()) as Record<string, any>;
    expect(pairBody.grantsAccess).toBe(false);

    const manifestRes = await handlePlatformClosureRoute({
      request: new Request("https://gateway.fixture/api/v1/frontends/pairing/manifest"),
      pathname: "/api/v1/frontends/pairing/manifest",
      env: {},
      corsOrigin: "*",
      resolveAuthority: okAuth,
    });
    expect(manifestRes?.status).toBe(200);
    const manifest = (await manifestRes!.json()) as Record<string, any>;
    expect(manifest.runtimeProjectionContract).toBe("2026-11-28.platform-runtime.v1");
    expect(manifest.frontends.map((f: any) => f.surface)).toEqual(
      expect.arrayContaining(["platform", "admin", "monitor", "agentic-home"])
    );
  });
});
