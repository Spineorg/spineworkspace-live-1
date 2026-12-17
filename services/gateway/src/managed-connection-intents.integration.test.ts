import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearNeonAuthJwksCache } from "@spineworkspace/types";
import { MANAGED_CONNECTION_INTENT_PATH as BASE } from "@spineworkspace/contracts";
import { contentHash } from "@spineworkspace/capability";
import gateway from "./index";
import { signJWT } from "./lib/jwt";

const ISSUER = "https://managed-connections-auth.example.test/neondb/auth";
const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  clearNeonAuthJwksCache();
  vi.unstubAllGlobals();
});

function encode(value: Uint8Array | string): string {
  return Buffer.from(value).toString("base64url");
}

async function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec(`
    CREATE TABLE tenants(id TEXT PRIMARY KEY,status TEXT NOT NULL);
    INSERT INTO tenants VALUES ('tenant-a','active'),('tenant-b','active');
    CREATE TABLE tenant_users (id TEXT PRIMARY KEY, principal_id TEXT, tenant_id TEXT, role TEXT, status TEXT, email TEXT);
    CREATE TABLE workspaces (id TEXT PRIMARY KEY, tenant_id TEXT, type TEXT, created_at TEXT);
    INSERT INTO tenant_users VALUES ('member-a','person-a','tenant-a','member','active','alice@a.example'),
      ('member-b','person-b','tenant-a','member','active','alice@b.example'),
      ('member-c','person-c','tenant-b','member','active','c@example.test'),
      ('member-h','person-h','tenant-a','host','active','h@example.test');
    INSERT INTO workspaces VALUES ('workspace-a','tenant-a','production','2026-01-01'),
      ('workspace-b','tenant-b','production','2026-01-01');
  `);
  raw.exec(
    readFileSync(
      new NodeURL("../../../sql-migrations/d1/031_managed_connection_intents.sql", import.meta.url),
      "utf8"
    )
  );
  raw.exec(
    readFileSync(
      new NodeURL(
        "../../../sql-migrations/d1/038_managed_connection_authorizations.sql",
        import.meta.url
      ),
      "utf8"
    )
  );
  raw.exec(
    readFileSync(
      new NodeURL("../../../sql-migrations/d1/044_managed_connection_revocations.sql", import.meta.url),
      "utf8"
    )
  );
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: Array<string | number | null>) {
          return {
            async first() {
              return raw.prepare(sql).get(...args) ?? null;
            },
            async all() {
              return { success: true, results: raw.prepare(sql).all(...args) };
            },
            async run() {
              return {
                success: true,
                meta: { changes: Number(raw.prepare(sql).run(...args).changes) },
              };
            },
          };
        },
      };
    },
  };
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = {
    ...(await crypto.subtle.exportKey("jwk", keys.publicKey)),
    kid: "managed-test",
    alg: "EdDSA",
    use: "sig",
  };
  const jwks = new Map<string, unknown>([[`${ISSUER}/.well-known/jwks.json`, { keys: [jwk] }]]);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (!jwks.has(url)) throw new Error("Unexpected network request");
      return Response.json(jwks.get(url));
    })
  );
  async function token(subject = "person-a") {
    const header = encode(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: "managed-test" }));
    const payload = encode(
      JSON.stringify({
        iss: ISSUER,
        aud: ISSUER,
        sub: subject,
        email: `${subject}@example.test`,
        exp: Math.floor(Date.now() / 1000) + 600,
      })
    );
    const signature = await crypto.subtle.sign(
      { name: "Ed25519" },
      keys.privateKey,
      new TextEncoder().encode(`${header}.${payload}`)
    );
    return `${header}.${payload}.${encode(new Uint8Array(signature))}`;
  }
  const env = {
    ENVIRONMENT: "test",
    NEON_AUTH_URL: ISSUER,
    DB: db,
    CF_ACCESS_TEAM_DOMAIN: "spine-test.cloudflareaccess.com",
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: { get: async () => "0", put: async () => undefined },
    ALLOWED_ORIGINS: "https://app.example.test",
  };
  async function send(
    path: string,
    bearer: string | null,
    options: {
      endpoint?: string;
      method?: string;
      body?: unknown;
      tenant?: string;
      headers?: Record<string, string>;
      environmentOverrides?: Record<string, unknown>;
    } = {}
  ) {
    const request = new Request(`https://gateway.example.test${options.endpoint ?? BASE}${path}`, {
      method: options.method ?? "GET",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": options.tenant ?? "tenant-a",
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    return gateway.fetch(
      request,
      { ...env, ...options.environmentOverrides } as never,
      { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as never
    );
  }
  async function cloudflareTokens() {
    const pair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        hash: "SHA-256",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
      },
      true,
      ["sign", "verify"]
    )) as CryptoKeyPair;
    jwks.set("https://spine-test.cloudflareaccess.com/cdn-cgi/access/certs", {
      keys: [
        { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "cf-test", alg: "RS256" },
      ],
    });
    return Promise.all(
      ["alice@a.example", "alice@b.example"].map(async (email) => {
        const header = encode(JSON.stringify({ kid: "cf-test", alg: "RS256" }));
        const payload = encode(
          JSON.stringify({ email, sub: email, exp: Math.floor(Date.now() / 1000) + 600 })
        );
        const signature = await crypto.subtle.sign(
          "RSASSA-PKCS1-v1_5",
          pair.privateKey,
          new TextEncoder().encode(`${header}.${payload}`)
        );
        return `${header}.${payload}.${encode(new Uint8Array(signature))}`;
      })
    );
  }
  return { raw, token, send, cloudflareTokens };
}

describe("workspace approval queue HTTP authority", () => {
  it("forwards only verified human admin workspace authority and never accepts queue mutations", async () => {
    const f = await fixture();
    const endpoint = "/api/v1/govern/approvals";
    const fetch = vi.fn(async (request: Request) => {
      expect(new URL(request.url).pathname).toBe("/v1/approvals/workspace-queue");
      expect(request.method).toBe("GET");
      expect(request.headers.get("x-service-secret")).toBe("govern-fixture");
      expect(request.headers.get("x-actor-id")).toBe("person-a");
      expect(request.headers.get("x-actor-roles")).toBe("admin");
      expect(request.headers.get("x-actor-type")).toBe("human");
      expect(request.headers.get("x-tenant-id")).toBe("tenant-a");
      expect(request.headers.get("x-workspace-id")).toBe("workspace-a");
      expect(request.headers.has("authorization")).toBe(false);
      return Response.json({
        scope: { tenantId: "tenant-a", workspaceId: "workspace-a" },
        approvals: [],
        truncated: false,
      });
    });
    const options = {
      endpoint,
      environmentOverrides: { GOVERN: { fetch }, SERVICE_SECRET: "govern-fixture" },
      headers: {
        "x-actor-id": "person-b",
        "x-actor-roles": "owner",
        "x-workspace-id": "workspace-b",
        "x-service-secret": "forged",
      },
    };
    const bearer = await f.token();
    expect((await f.send("", bearer, options)).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    f.raw.exec("UPDATE tenant_users SET role='admin' WHERE principal_id='person-a'");
    const response = await f.send("", bearer, options);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({
      scope: { tenantId: "tenant-a", workspaceId: "workspace-a" },
    });
    expect((await f.send("?tenantId=tenant-b", bearer, options)).status).toBe(400);
    expect((await f.send("", bearer, { ...options, method: "POST", body: {} })).status).toBe(405);
    expect((await f.send("", bearer, { ...options, environmentOverrides: {} })).status).toBe(503);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("workspace approval summary HTTP authority", () => {
  const endpoint = "/api/v1/govern/approvals/xpl_review";
  const options = (fetch: (request: Request) => Promise<Response>) => ({
    endpoint,
    environmentOverrides: { GOVERN: { fetch }, SERVICE_SECRET: "review-fixture" },
  });

  it("reads only under current verified admin membership and ignores forged authority headers", async () => {
    const f = await fixture();
    const contents = {
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      actorId: "person-b",
      capabilityId: "ticket.create",
      toolCapabilityId: "jira.ticket.create",
      riskClass: "medium",
      reversibility: "reversible",
      createdAt: "2026-11-10T00:00:00Z",
      expectedEffects: [
        { operation: "create", targetType: "ticket", description: "A reviewed ticket" },
      ],
    };
    const plan = { id: "xpl_review", ...contents, planHash: await contentHash(contents) };
    const fetch = vi.fn(async (request: Request) => {
      expect(new URL(request.url).pathname).toBe("/v1/capability/plans/xpl_review");
      expect(request.method).toBe("GET");
      expect(request.headers.get("x-service-secret")).toBe("review-fixture");
      expect(request.headers.get("x-actor-id")).toBe("person-a");
      expect(request.headers.get("x-actor-roles")).toBe("admin");
      expect(request.headers.get("x-workspace-id")).toBe("workspace-a");
      expect(request.headers.get("x-tenant-id")).toBe("tenant-a");
      return Response.json({ found: true, plan });
    });
    const bearer = await f.token();
    const requestOptions = {
      ...options(fetch),
      headers: {
        "x-actor-id": "person-b",
        "x-actor-roles": "owner",
        "x-workspace-id": "workspace-b",
      },
    };
    expect((await f.send("", bearer, requestOptions)).status).toBe(403);
    f.raw.exec("UPDATE tenant_users SET role='admin' WHERE principal_id='person-a'");
    const response = await f.send("", bearer, requestOptions);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toMatchObject({
      mode: "review_only",
      scope: { tenantId: "tenant-a", workspaceId: "workspace-a" },
      review: { planId: "xpl_review" },
    });
    f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='person-a'");
    expect((await f.send("", bearer, requestOptions)).status).toBe(403);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("refuses unverified, host and non-product sessions before consulting the owner", async () => {
    const f = await fixture();
    f.raw.exec("UPDATE tenant_users SET role='admin' WHERE principal_id='person-a'");
    const fetch = vi.fn(async () => Response.json({ found: false }));
    for (const bearer of [null, "invalid-session"]) {
      expect((await f.send("", bearer, options(fetch))).status).toBe(401);
    }
    expect((await f.send("", await f.token("person-h"), options(fetch))).status).toBe(403);
    const secret = "local-review-fixture-secret-".repeat(3);
    const bearer = await signJWT(
      {
        iss: "https://auth.test.spineworkspace.com",
        aud: "https://app.test.spineworkspace.com",
        sub: "person-a",
        email: "alice@a.example",
        scope: "full",
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      undefined,
      secret
    );
    expect(
      (
        await f.send("", bearer, {
          ...options(fetch),
          environmentOverrides: {
            ...options(fetch).environmentOverrides,
            NEON_AUTH_URL: undefined,
            OAUTH_HS256_SECRET: secret,
          },
        })
      ).status
    ).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects stale workspace selection, foreign membership, mutation and malformed paths", async () => {
    const f = await fixture();
    f.raw.exec("UPDATE tenant_users SET role='admin' WHERE principal_id='person-a'");
    const bearer = await f.token();
    const fetch = vi.fn(async () => Response.json({ found: false }));
    expect(
      (
        await f.send("", bearer, {
          ...options(fetch),
          headers: { "x-expected-workspace-id": "workspace-b" },
        })
      ).status
    ).toBe(409);
    expect((await f.send("", bearer, { ...options(fetch), tenant: "tenant-b" })).status).toBe(403);
    expect(
      (
        await f.send("", bearer, {
          ...options(fetch),
          method: "POST",
          body: { decision: "approve" },
        })
      ).status
    ).toBe(405);
    expect((await f.send("?workspaceId=workspace-b", bearer, options(fetch))).status).toBe(400);
    expect(
      (
        await f.send("", bearer, {
          ...options(fetch),
          endpoint: "/api/v1/govern/approvals/wcp_review",
        })
      ).status
    ).toBe(400);
    expect(
      (await f.send("", bearer, { ...options(fetch), endpoint: `${endpoint}/decide` })).status
    ).toBe(405);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("managed connection intent HTTP authority", () => {
  it("requires verified workspace owner approval and never accepts browser broker references for adoption", async () => {
    const f = await fixture();
    const bearer = await f.token();
    const source = {
      reference: "approved-source",
      revision: "1",
      label: "Approved fixture",
      portalId: "42",
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      actorId: "person-a",
      integrationId: "hubspot",
      connectionId: "private-broker-id",
    };
    const publicSource = {
      reference: source.reference,
      revision: source.revision,
      label: source.label,
      portalId: source.portalId,
    };
    const fetch = vi.fn(async (request: Request) => {
      expect(new URL(request.url).pathname).toBe("/internal/personal-hubspot/adoptions/adopt");
      expect(request.headers.get("x-actor-id")).toBe("person-a");
      expect(request.headers.get("x-actor-roles")).toBe("Owner");
      expect(request.headers.get("x-workspace-id")).toBe("workspace-a");
      expect(await request.json()).toEqual({
        id: expect.any(String),
        version: 1,
        reference: source.reference,
        revision: source.revision,
      });
      return Response.json({ adopted: { ...publicSource, state: "authorized" } }, { status: 201 });
    });
    const options = {
      headers: {
        "x-expected-workspace-id": "workspace-a",
        "x-actor-id": "forged-owner",
        "x-user-role": "Owner",
      },
      environmentOverrides: {
        CONNECTOR: { fetch },
        SERVICE_SECRET: "fixture-service",
        HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT: "development",
        HUBSPOT_APPROVED_CONNECTIONS: JSON.stringify([source]),
      },
    };
    const body = { reference: source.reference, revision: source.revision };
    expect(
      (await f.send("/hubspot/adoption", bearer, { ...options, method: "POST", body })).status
    ).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    f.raw.prepare("UPDATE tenant_users SET role='Owner' WHERE principal_id=?").run("person-a");
    const list = await f.send("/hubspot/adoption", bearer, options);
    expect(await list.json()).toEqual({ available: [publicSource], adopted: null });
    expect(
      (
        await f.send("/hubspot/adoption", bearer, {
          ...options,
          method: "POST",
          body: { ...body, connectionId: source.connectionId },
        })
      ).status
    ).toBe(400);
    const response = await f.send("/hubspot/adoption", bearer, {
      ...options,
      method: "POST",
      body,
    });
    expect(response.status, await response.clone().text()).toBe(201);
    expect(await response.json()).toEqual({
      available: [publicSource],
      adopted: { ...publicSource, state: "authorized" },
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("rejects authorization and company operations when the verified workspace changes after Console rendered", async () => {
    const f = await fixture();
    const bearer = await f.token();
    const fetch = vi.fn(async () => Response.json({ state: "not_connected" }));
    const options = {
      headers: { "x-expected-workspace-id": "workspace-a" },
      environmentOverrides: {
        CONNECTOR: { fetch },
        GATEWAY_CONNECTOR_AUTH_SECRET: "gateway-fixture",
        HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT: "development",
        SERVICE_SECRET: "service-fixture",
      },
    };
    expect((await f.send("/hubspot/authorization", bearer, options)).status).toBe(200);
    fetch.mockClear();
    f.raw.exec("UPDATE workspaces SET id='workspace-new' WHERE id='workspace-a'");
    const grant = "/hubspot/company-grants/11111111-1111-4111-8111-111111111111";
    for (const [method, path] of [
      ["GET", "/hubspot/authorization"],
      ["POST", "/hubspot/authorization"],
      ["GET", "/hubspot/adoption"],
      ["POST", "/hubspot/adoption"],
      ["GET", "/hubspot/company-grants"],
      ["POST", "/hubspot/company-grants"],
      ["POST", `${grant}/intake`],
      ["POST", `${grant}/revoke`],
      ["POST", `${grant}/prepare`],
      ["POST", `${grant}/approve`],
      ["GET", `${grant}/resume?workId=work-a&planId=xpl_a`],
    ]) {
      const response = await f.send(path, bearer, {
        ...options,
        method,
        ...(method === "POST" ? { body: {} } : {}),
      });
      expect(response.status, path).toBe(409);
      expect(await response.json()).toEqual({ error: "integration_workspace_changed" });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM managed_connection_intents").get()).toEqual({
      n: 0,
    });
  });

  it("does not create a generic provider session for a stale expected workspace", async () => {
    const f = await fixture();
    const bearer = await f.token();
    const fetch = vi.fn(async (request: Request) => {
      expect(new URL(request.url).pathname).toBe("/internal/nango/session");
      expect(await request.json()).toEqual({ integration_id: "slack" });
      return Response.json({ session_token: "fixture-session" });
    });
    const options = {
      endpoint: "/api/v1/workspace/connectors/nango-session",
      method: "POST",
      body: { connector_id: "slack" },
      headers: { "x-expected-workspace-id": "workspace-a" },
      environmentOverrides: {
        CONNECTOR: { fetch },
        GATEWAY_CONNECTOR_AUTH_SECRET: "gateway-fixture",
      },
    };
    expect((await f.send("", bearer, options)).status).toBe(200);
    fetch.mockClear();
    f.raw.exec("UPDATE workspaces SET id='workspace-new' WHERE id='workspace-a'");
    const response = await f.send("", bearer, options);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "integration_workspace_changed" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses the connection registry and organization installations for a stale expected workspace", async () => {
    const f = await fixture();
    const bearer = await f.token();
    f.raw.exec(
      readFileSync(
        new NodeURL("../../../sql-migrations/d1/041_organization_installations.sql", import.meta.url),
        "utf8"
      )
    );
    const headers = { "x-expected-workspace-id": "workspace-a" };
    const registry = await f.send("", bearer, { endpoint: "/api/v1/connections", headers });
    expect(registry.status).toBe(200);
    expect(((await registry.json()) as { sources: Record<string, string> }).sources).toMatchObject({
      organization_installation: "available",
      managed_intent: "available",
    });
    const installations = await f.send("", bearer, {
      endpoint: "/api/v1/organization-installations",
      headers,
    });
    expect(installations.status).toBe(200);
    expect(await installations.json()).toEqual({ installations: [] });

    f.raw.exec("UPDATE workspaces SET id='workspace-new' WHERE id='workspace-a'");
    for (const endpoint of ["/api/v1/connections", "/api/v1/organization-installations"]) {
      const response = await f.send("", bearer, { endpoint, headers });
      expect(response.status, endpoint).toBe(409);
      expect(await response.json()).toEqual({ error: "integration_workspace_changed" });
    }
  });

  it("authorizes a different broker subject for each verified person in one workspace", async () => {
    const f = await fixture();
    const requests: { subject: string; version: number }[] = [];
    let disableDuringRead = false;
    const connector = {
      async fetch(request: Request) {
        const path = new URL(request.url).pathname;
        expect(request.headers.get("x-iw-gateway-auth")).toBe("gateway-fixture");
        const input = (await request.json()) as { subject?: string; version?: number };
        if (path === "/internal/nango/personal/status") {
          if (disableDuringRead) {
            f.raw
              .prepare(
                "UPDATE managed_connection_intents SET enabled = 0, version = version + 1 WHERE id = ?"
              )
              .run(input.subject ?? "");
          }
          return Response.json({
            state:
              input.subject === requests[0]?.subject && input.subject
                ? "authorized"
                : "not_connected",
          });
        }
        expect(path).toBe("/internal/nango/personal/authorize");
        expect(input).toMatchObject({ subject: expect.any(String), version: 1 });
        requests.push(input as { subject: string; version: number });
        return Response.json({
          token: "session-for-" + input.subject,
          expiresAt: "2099-01-01T00:00:00Z",
        });
      },
    };
    const environmentOverrides = {
      CONNECTOR: connector,
      GATEWAY_CONNECTOR_AUTH_SECRET: "gateway-fixture",
      HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT: "development",
    };
    const path = "/hubspot/authorization";
    expect(
      (
        await f.send(path, await f.token("person-a"), {
          method: "POST",
          body: { ownerActorId: "person-b" },
          environmentOverrides,
        })
      ).status
    ).toBe(400);
    for (const person of ["person-a", "person-b"]) {
      const response = await f.send(path, await f.token(person), {
        method: "POST",
        body: {},
        environmentOverrides,
        headers: { "x-workspace-id": "workspace-b" },
      });
      expect(response.status, await response.clone().text()).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    const rows = f.raw
      .prepare(
        "SELECT id, workspace_id, owner_actor_id FROM managed_connection_intents WHERE provider_key = 'hubspot' ORDER BY owner_actor_id"
      )
      .all();
    expect(rows).toEqual([
      { id: requests[0].subject, workspace_id: "workspace-a", owner_actor_id: "person-a" },
      { id: requests[1].subject, workspace_id: "workspace-a", owner_actor_id: "person-b" },
    ]);
    expect(requests[0].subject).not.toBe(requests[1].subject);
    const first = await f.send(path, await f.token("person-a"), { environmentOverrides });
    const second = await f.send(path, await f.token("person-b"), { environmentOverrides });
    expect(await first.json()).toEqual({ state: "authorized" });
    expect(await second.json()).toEqual({ state: "not_connected" });
    disableDuringRead = true;
    const invalidated = await f.send(path, await f.token("person-a"), { environmentOverrides });
    expect(invalidated.status).toBe(409);
    expect(await invalidated.json()).toEqual({ error: "connection_intent_changed" });
    expect(
      await f.send(path, await f.token("person-h"), {
        method: "POST",
        body: {},
        environmentOverrides,
      })
    ).toHaveProperty("status", 403);
  });

  it("keeps the per-user HubSpot flow closed without a configured deployment", async () => {
    const f = await fixture();
    const response = await f.send("/hubspot/authorization", await f.token(), {
      method: "POST",
      body: {},
    });
    expect(response.status).toBe(503);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM managed_connection_intents").get()).toEqual({
      n: 0,
    });
  });

  it("forwards company consent using the verified personal owner, never browser identity", async () => {
    const f = await fixture();
    const intentId = "11111111-1111-4111-8111-111111111111";
    f.raw
      .prepare(
        `INSERT INTO managed_connection_intents VALUES (
      ?, 'tenant-a', 'workspace-a', 'person-a', 'hubspot', 'hubspot-nango-personal-v1',
      'development', 1, 1, '2026-01-01', '2026-01-01')`
      )
      .run(intentId);
    const fetch = vi.fn(async (request: Request) => {
      expect(new URL(request.url).pathname).toBe("/internal/personal-hubspot/grants");
      expect(request.headers.get("x-service-secret")).toBe("service-fixture");
      expect(request.headers.get("x-actor-id")).toBe("person-a");
      expect(request.headers.get("x-workspace-id")).toBe("workspace-a");
      expect(await request.json()).toEqual({
        companyId: "71021",
        allowUpdate: false,
        id: intentId,
        version: 1,
      });
      return Response.json({ grantId: "fixture-grant" }, { status: 201 });
    });
    const path = "/hubspot/company-grants";
    const options = {
      method: "POST",
      body: { companyId: "71021" },
      headers: { "x-workspace-id": "workspace-b", "x-actor-id": "person-b" },
      environmentOverrides: {
        CONNECTOR: { fetch },
        HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT: "development",
        SERVICE_SECRET: "service-fixture",
      },
    };
    expect((await f.send(path, await f.token("person-b"), options)).status).toBe(403);
    expect((await f.send(path, await f.token("person-a"), options)).status).toBe(201);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("uses verified Neon membership and workspace instead of spoofed identity headers", async () => {
    const f = await fixture();
    const bearer = await f.token();
    const spoofed = await f.send("", bearer, {
      method: "POST",
      body: { providerKey: "notion", environment: "production" },
      headers: { "x-user-id": "person-c" },
    });
    expect(spoofed.status).toBe(403);
    const response = await f.send("", bearer, {
      method: "POST",
      body: { providerKey: "notion", environment: "production" },
      headers: {
        "x-workspace-id": "workspace-b",
        "x-actor-id": "person-c",
        "x-actor-roles": "owner",
      },
    });
    expect(response.status, await response.clone().text()).toBe(201);
    expect(await response.json()).toMatchObject({
      intent: { tenantId: "tenant-a", workspaceId: "workspace-a", ownerActorId: "person-a" },
    });
  });

  it("carries the authorized request body through Gateway flow creation and consumption", async () => {
    const f = await fixture(),
      bearer = await f.token();
    const created = await f.send("", bearer, {
      method: "POST",
      body: { providerKey: "notion", environment: "production" },
    });
    const { intent } = (await created.json()) as { intent: { id: string } };
    const started = await f.send(`/${intent.id}/flows`, bearer, { method: "POST", body: {} });
    expect(started.status).toBe(201);
    const { flow } = (await started.json()) as { flow: { id: string; nonce: string } };
    const consumed = await f.send(`/${intent.id}/flows/${flow.id}/consume`, bearer, {
      method: "POST",
      body: { nonce: flow.nonce },
    });
    expect(consumed.status).toBe(200);
  });

  it("does not use colliding Cloudflare email-derived principals as personal connection owners", async () => {
    const f = await fixture();
    for (const assertion of await f.cloudflareTokens()) {
      const response = await f.send("", null, {
        method: "POST",
        body: { providerKey: "notion", environment: "production" },
        headers: { "cf-access-jwt-assertion": assertion },
      });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "product_session_required" });
    }
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM managed_connection_intents").get()).toEqual({
      n: 0,
    });
  });

  it.each(["full", "context:read"])(
    "keeps legacy/native %s credentials outside this product-session-only API",
    async (scope) => {
      const f = await fixture(),
        secret = "local-fixture-secret-".repeat(3);
      const bearer = await signJWT(
        {
          iss: "https://auth.test.spineworkspace.com",
          aud: "https://app.test.spineworkspace.com",
          sub: "person-a",
          email: "alice@a.example",
          scope,
          exp: Math.floor(Date.now() / 1000) + 600,
        },
        undefined,
        secret
      );
      const response = await f.send("", bearer, {
        method: "POST",
        body: { providerKey: "notion", environment: "production" },
        environmentOverrides: { NEON_AUTH_URL: undefined, OAUTH_HS256_SECRET: secret },
      });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "product_session_required" });
      expect(f.raw.prepare("SELECT COUNT(*) AS n FROM managed_connection_intents").get()).toEqual({
        n: 0,
      });
    }
  );

  it("returns no other user's intent even with active membership in the same tenant", async () => {
    const f = await fixture();
    const created = await f.send("", await f.token(), {
      method: "POST",
      body: { providerKey: "notion", environment: "production" },
    });
    expect(created.status).toBe(201);
    const { intent } = (await created.json()) as { intent: { id: string } };
    const other = await f.token("person-b");
    expect(await (await f.send("?environment=production", other)).json()).toEqual({ intents: [] });
    expect(
      (await f.send(`/${intent.id}/disable`, other, { method: "POST", body: {} })).status
    ).toBe(404);
  });

  it("keeps missing or invalid sessions and host principals outside the intent store", async () => {
    const f = await fixture();
    for (const bearer of [null, "invalid-session"]) {
      expect((await f.send("?environment=production", bearer)).status).toBe(401);
    }
    expect((await f.send("?environment=production", await f.token("person-h"))).status).toBe(403);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM managed_connection_intents").get()).toEqual({
      n: 0,
    });
  });

  it("denies a foreign requested tenant and a revoked member without provisioning", async () => {
    const f = await fixture(),
      bearer = await f.token();
    expect((await f.send("?environment=production", bearer, { tenant: "tenant-b" })).status).toBe(
      403
    );
    f.raw.prepare("UPDATE tenant_users SET status='revoked' WHERE principal_id='person-a'").run();
    expect((await f.send("?environment=production", bearer)).status).toBe(403);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM managed_connection_intents").get()).toEqual({
      n: 0,
    });
    expect(
      f.raw.prepare("SELECT status FROM tenant_users WHERE principal_id='person-a'").get()
    ).toEqual({ status: "revoked" });
  });

  it("requires a resolved workspace before creating an intent", async () => {
    const f = await fixture();
    f.raw.prepare("DELETE FROM workspaces WHERE tenant_id='tenant-a'").run();
    const response = await f.send("", await f.token(), {
      method: "POST",
      body: { providerKey: "notion", environment: "production" },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "WORKSPACE_UNRESOLVED" });
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM managed_connection_intents").get()).toEqual({
      n: 0,
    });
  });
});

describe("generic personal provider HTTP ingress", () => {
  it("keeps configured marketplace readiness behind a verified session", async () => {
    const f = await fixture();
    const connector = { fetch: vi.fn() };
    const response = await f.send("", null, {
      endpoint: "/api/v1/connectors/catalog?view=marketplace",
      environmentOverrides: { CONNECTOR: connector },
    });
    expect(response.status).toBe(401);
    expect(connector.fetch).not.toHaveBeenCalled();
  });
  it("uses the verified principal/workspace and rejects a stale workspace before broker calls", async () => {
    const f = await fixture();
    const revision = `nango-personal-v1:${"a".repeat(64)}`;
    const broker = vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      const body = (await request.json()) as Record<string, unknown>;
      expect(request.headers.get("x-iw-gateway-auth")).toBe("gateway-test");
      if (path.endsWith("/catalog"))
        return Response.json({ providers: [{ id: "github", configurationVersion: revision }] });
      expect(body).toMatchObject({
        providerId: "github",
        environment: "development",
        configurationVersion: revision,
        version: 1,
      });
      expect(body).not.toHaveProperty("actorId");
      return Response.json({
        token: "transient-session",
        expiresAt: "2099-01-01T00:00:00Z",
        configurationVersion: revision,
      });
    });
    const overrides = {
      MANAGED_CONNECTION_ENVIRONMENT: "development",
      GATEWAY_CONNECTOR_AUTH_SECRET: "gateway-test",
      CONNECTOR: { fetch: broker },
    };
    const token = await f.token();
    expect(
      (
        await f.send("/providers/github/authorize", token, {
          method: "POST",
          body: {},
          headers: { "x-expected-workspace-id": "workspace-b" },
          environmentOverrides: overrides,
        })
      ).status
    ).toBe(409);
    expect(broker).not.toHaveBeenCalled();
    const response = await f.send("/providers/github/authorize", token, {
      method: "POST",
      body: {},
      environmentOverrides: overrides,
    });
    expect(response.status).toBe(200);
    expect(
      f.raw
        .prepare(
          "SELECT owner_actor_id,tenant_id,workspace_id FROM managed_connection_intents WHERE provider_key='nango:github'"
        )
        .get()
    ).toEqual({ owner_actor_id: "person-a", tenant_id: "tenant-a", workspace_id: "workspace-a" });
    const intent = f.raw
      .prepare("SELECT id FROM managed_connection_intents WHERE provider_key='nango:github'")
      .get() as { id: string };
    f.raw.prepare("UPDATE managed_connection_intents SET version=2 WHERE id=?").run(intent.id);
    for (const action of ["disable", "enable", "flows"]) {
      expect(
        (
          await f.send(`/${intent.id}/${action}`, token, {
            method: "POST",
            body: {},
            environmentOverrides: overrides,
          })
        ).status
      ).toBe(409);
    }
    expect(
      f.raw
        .prepare("SELECT version,enabled FROM managed_connection_intents WHERE id=?")
        .get(intent.id)
    ).toEqual({ version: 2, enabled: 1 });
    expect(
      await (
        await f.send("/providers", await f.token("person-b"), { environmentOverrides: overrides })
      ).json()
    ).toEqual({ accounts: [] });
  });
});
