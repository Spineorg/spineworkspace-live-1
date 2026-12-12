import { afterEach, expect, it, vi } from "vitest";
import { clearNeonAuthJwksCache } from "@spineworkspace/types";
import { registryOwnerFixture } from "../../tenants/src/registry-review.fixtures";
import { resetEffectiveConfigBootForTests } from "./effective-config-boot";
import gateway from "./index";
import type { RegistryConsoleEvidence } from "@spineworkspace/contracts";
const fixtures: ReturnType<typeof registryOwnerFixture>[] = [];
afterEach(() => {
  fixtures.splice(0).forEach((f) => f.raw.close());
  vi.unstubAllGlobals();
  clearNeonAuthJwksCache();
  resetEffectiveConfigBootForTests();
});
it("mounted worker authenticates product principal, saves via exact assertion and independently reads the same immutable receipt", async () => {
  const f = registryOwnerFixture();
  fixtures.push(f);
  resetEffectiveConfigBootForTests();
  const issuer = "https://registry-issuer.fixture.test/auth";
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = {
    ...(await crypto.subtle.exportKey("jwk", keys.publicKey)),
    kid: "fixture-registry",
    alg: "EdDSA",
    use: "sig",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url !== issuer + "/.well-known/jwks.json") throw new Error("Unexpected fixture network");
      return Response.json({ keys: [jwk] });
    })
  );
  const header = Buffer.from(JSON.stringify({ alg: "EdDSA", kid: "fixture-registry" })).toString(
      "base64url"
    ),
    payload = Buffer.from(
      JSON.stringify({
        iss: issuer,
        aud: issuer,
        sub: "operator",
        email: "operator@example.test",
        exp: Math.floor(Date.now() / 1000) + 600,
      })
    ).toString("base64url");
  const signature = await crypto.subtle.sign(
    "Ed25519",
    keys.privateKey,
    new TextEncoder().encode(`${header}.${payload}`)
  );
  const token = `${header}.${payload}.${Buffer.from(signature).toString("base64url")}`;
  const owner = vi.fn(f.fetch),
    integration = vi.fn(async (request: Request) => {
      const resource = new URL(request.url).pathname.split("/").pop()!;
      expect(request.headers.get("x-service-secret")).toBe("fixture-service");
      expect(request.headers.get("x-workspace-id")).toBe("ws");
      if (resource === "authority")
        return Response.json({
          owner: "integration-management",
          version: "registry-authority.v1",
          declarationHash: "c".repeat(64),
          capabilityVersion: "fixture",
          integrationVersion: "fixture",
          runtimeAuthorization: "tenant_binding_and_governance",
          snapshotReviewsAuthorizeExecution: false,
        });
      return Response.json({
        [resource === "host-inventory" ? "assets" : resource]: [],
      });
    });
  const env = {
    ENVIRONMENT: "test",
    NEON_AUTH_URL: issuer,
    DB: f.env.DB,
    TENANTS: { fetch: owner },
    TENANTS_GATEWAY_ASSERTION_SECRET: f.secret,
    INTEGRATION_MANAGEMENT_MCP: { fetch: integration },
    SERVICE_SECRET: "fixture-service",
    ALLOWED_ORIGINS: "https://platform.fixture.test",
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: { get: async () => "0", put: async () => undefined },
    EFFECTIVE_CONFIG_AUTHORITY: "compiled",
    EFFECTIVE_CONFIG_JSON: JSON.stringify({
      effective: { agents: [{ id: "fixture-agent" }] },
      deploymentVars: {},
      layers: ["config/base.yaml"],
      provenance: {
        envConfigSha: "a".repeat(64),
        effectiveConfigSha: "b".repeat(64),
        hostDiscoverySha: "c".repeat(64),
        compilerVersion: "fixture",
        environment: "test",
      },
    }),
  };
  async function send(path = "", body?: unknown, credential = token) {
    return gateway.fetch(
      new Request(`https://gateway.fixture.test/api/v1/control-registries${path}`, {
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
        headers: {
          authorization: `Bearer ${credential}`,
          origin: "https://platform.fixture.test",
          "content-type": "application/json",
          "x-tenant-id": "ops",
          "x-expected-workspace-id": "ws",
          "x-actor-id": "forged",
        },
      }),
      env as never,
      { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as never
    );
  }
  const response = await send();
  if (response.status !== 200)
    throw new Error(`Mounted registry read ${response.status}: ${await response.text()}`);
  const data = (await response.json()) as RegistryConsoleEvidence;
  const command = {
    requestKey: crypto.randomUUID(),
    snapshotHash: data.snapshotHash,
    verdict: "reviewed",
    reason: "Mounted operator inspection",
  };
  const mutation = await send("", command);
  if (mutation.status !== 200)
    throw new Error(`Mounted registry write ${mutation.status}: ${await mutation.text()}`);
  const ack = (await mutation.json()) as { reviewId: string };
  expect(await (await send(`/reviews/${command.requestKey}`)).json()).toMatchObject({
    records: [
      {
        id: ack.reviewId,
        actorId: "operator",
        snapshotHash: data.snapshotHash,
      },
    ],
  });
  expect(f.raw.prepare("SELECT count(*) AS n FROM platform_registry_reviews").get()?.n).toBe(1);
  expect((await send("", undefined, "forged")).status).toBe(401);
  f.raw.exec("UPDATE platform_operators SET status='revoked'");
  expect((await send()).status).toBe(403);
});
