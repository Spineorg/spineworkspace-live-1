import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, expect, it, vi } from "vitest";
import { clearNeonAuthJwksCache } from "@spineworkspace/types";
import { verifyContextGatewayAssertion } from "@spineworkspace/context-contracts";
import gateway from "./index";

const issuer = "https://entry-auth.fixture.test/auth";
const origin = "https://platform.fixture.test";
const databases: DatabaseSync[] = [];
afterEach(() => {
  databases.splice(0).forEach((database) => database.close());
  clearNeonAuthJwksCache();
  vi.unstubAllGlobals();
});

async function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE tenant_users(id TEXT PRIMARY KEY,principal_id TEXT,tenant_id TEXT,role TEXT,status TEXT,email TEXT);
    CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT,type TEXT,created_at TEXT);
    INSERT INTO tenants VALUES('tenant-a','active');
    INSERT INTO tenant_users VALUES('membership-a','person-a','tenant-a','member','active','person-a@example.test');
    INSERT INTO workspaces VALUES('workspace-a','tenant-a','production','2026-01-01');`);
  const db = {
    prepare(sql: string) {
      let values: SQLInputValue[] = [];
      const statement = {
        bind(...next: SQLInputValue[]) {
          values = next;
          return statement;
        },
        async first() {
          return raw.prepare(sql).get(...values) ?? null;
        },
        async all() {
          return { success: true, results: raw.prepare(sql).all(...values) };
        },
        async run() {
          return {
            success: true,
            meta: { changes: Number(raw.prepare(sql).run(...values).changes) },
          };
        },
      };
      return statement;
    },
  };
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = {
    ...(await crypto.subtle.exportKey("jwk", keys.publicKey)),
    kid: "entry-fixture",
    alg: "EdDSA",
    use: "sig",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url !== `${issuer}/.well-known/jwks.json`) throw new Error("Unexpected network request");
      return Response.json({ keys: [jwk] });
    })
  );
  async function token(subject = "person-a", verified = true) {
    const header = Buffer.from(JSON.stringify({ alg: "EdDSA", kid: "entry-fixture" })).toString(
      "base64url"
    );
    const payload = Buffer.from(
      JSON.stringify({
        iss: issuer,
        aud: issuer,
        sub: subject,
        email: `${subject}@example.test`,
        email_verified: verified,
        exp: Math.floor(Date.now() / 1000) + 600,
      })
    ).toString("base64url");
    const signature = await crypto.subtle.sign(
      "Ed25519",
      keys.privateKey,
      new TextEncoder().encode(`${header}.${payload}`)
    );
    return `${header}.${payload}.${Buffer.from(signature).toString("base64url")}`;
  }
  const owner = vi.fn(
    async (_request: Request): Promise<Response> =>
      Response.json({ error: "fixture_not_configured" }, { status: 503 })
  );
  const env = {
    ENVIRONMENT: "test",
    NEON_AUTH_URL: issuer,
    DB: db,
    TENANTS: { fetch: owner },
    TENANTS_GATEWAY_ASSERTION_SECRET: "fixture-entry-assertion",
    ALLOWED_ORIGINS: origin,
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: { get: async () => "0", put: async () => undefined },
  };
  async function send(
    path: string,
    bearer: string | null,
    body?: unknown,
    headers: Record<string, string> = {},
    method?: string
  ) {
    return gateway.fetch(
      new Request(`https://gateway.fixture.test${path}`, {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers: {
          origin,
          "content-type": "application/json",
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env as never,
      { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as never
    );
  }
  return { raw, token, owner, send };
}

it("routes verified invitation entry before membership without forwarding caller authority", async () => {
  const f = await fixture();
  f.owner.mockImplementation(async (request) => {
    expect(new URL(request.url).pathname).toBe("/v1/invitations/preview");
    expect([...request.headers.keys()].sort()).toEqual(["authorization", "content-type"]);
    return Response.json({
      ok: true,
      principalId: "invitee",
      invitation: {
        id: "invitation-a",
        tenantId: "tenant-a",
        tenantName: "Fixture organization",
        email: "invitee@example.test",
        role: "member",
        accepted: false,
        reviewHash: "a".repeat(64),
      },
    });
  });
  const response = await f.send(
    "/api/v1/invitations/preview",
    await f.token("invitee"),
    { token: "fixture-invitation" },
    { "x-user-id": "forged", "x-tenant-id": "other", "x-iw-gateway-assertion": "forged" }
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("access-control-allow-origin")).toBe(origin);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(f.raw.prepare("SELECT COUNT(*) AS count FROM tenant_users").get()).toMatchObject({
    count: 1,
  });
  expect(f.owner).toHaveBeenCalledOnce();
});

it("rejects unauthenticated and unverified-email invitations at the mounted route", async () => {
  const f = await fixture();
  expect(
    (
      await f.send(
        "/api/v1/invitations/accept",
        null,
        { token: "fixture" },
        { "x-user-id": "forged" }
      )
    ).status
  ).toBe(401);
  expect(
    (
      await f.send("/api/v1/invitations/accept", await f.token("invitee", false), {
        token: "fixture",
      })
    ).status
  ).toBe(403);
  expect(f.owner).not.toHaveBeenCalled();
});

it("handles invitation preflight without calling the owner", async () => {
  const f = await fixture();
  const response = await f.send(
    "/api/v1/invitations/preview",
    null,
    undefined,
    {
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization,content-type",
    },
    "OPTIONS"
  );
  expect([200, 204]).toContain(response.status);
  expect(response.headers.get("access-control-allow-origin")).toBe(origin);
  expect(f.owner).not.toHaveBeenCalled();
});

it("derives current human scope for grants and signs only that authority", async () => {
  const f = await fixture();
  f.owner.mockImplementation(async (request) => {
    expect(new URL(request.url).pathname).toBe("/internal/access-grants");
    expect(
      await verifyContextGatewayAssertion(
        "fixture-entry-assertion",
        request.headers.get("x-iw-gateway-assertion") || ""
      )
    ).toMatchObject({
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      principalId: "person-a",
      method: "GET",
    });
    expect(request.headers.has("authorization")).toBe(false);
    return Response.json({
      version: "access-grants.v1",
      kind: "continuity_consent",
      appliesTo: "organization",
      scope: { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "person-a" },
      observedAt: new Date().toISOString(),
      records: [],
      truncated: false,
    });
  });
  const response = await f.send("/api/v1/access/grants", await f.token(), undefined, {
    "x-tenant-id": "tenant-a",
    "x-expected-workspace-id": "workspace-a",
    "x-actor-id": "forged",
    "x-iw-gateway-assertion": "forged",
  });
  expect(response.status).toBe(200);
  expect(f.owner).toHaveBeenCalledOnce();
});

it("denies stale workspace and inactive membership before grant owner access", async () => {
  const f = await fixture(),
    bearer = await f.token();
  expect(
    (
      await f.send("/api/v1/access/grants", bearer, undefined, {
        "x-tenant-id": "tenant-a",
        "x-expected-workspace-id": "workspace-other",
      })
    ).status
  ).toBe(409);
  f.raw.exec("UPDATE tenant_users SET status='revoked'");
  expect(
    (
      await f.send("/api/v1/access/grants", bearer, undefined, {
        "x-tenant-id": "tenant-a",
        "x-expected-workspace-id": "workspace-a",
      })
    ).status
  ).toBe(403);
  expect(f.owner).not.toHaveBeenCalled();
});
