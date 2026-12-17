import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { clearNeonAuthJwksCache } from "@spineworkspace/types";
import type { ApiKeyIssueResult } from "@spineworkspace/contracts";
import { handleApiKeyManagement, handleApiKeyRead } from "../../tenants/src/api-keys";
import gateway from "./index";

const databases: DatabaseSync[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  clearNeonAuthJwksCache();
  vi.unstubAllGlobals();
});
async function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  for (const migration of ["0001_init_tenants", "0012_workspace_activations", "0022_api_keys"])
    raw.exec(
      readFileSync(
        new NodeURL(`../../tenants/migrations/${migration}.sql`, import.meta.url),
        "utf8"
      )
    );
  raw.exec(`ALTER TABLE tenant_users ADD COLUMN principal_id TEXT;
    INSERT INTO tenants(id,name,slug) VALUES('tenant-a','Fixture organization','a');
    INSERT INTO workspaces(id,tenant_id,name) VALUES('workspace-a','tenant-a','Fixture workspace');
    INSERT INTO tenant_users(id,tenant_id,principal_id,email,role) VALUES('membership-a','tenant-a','person-a','person-a@example.test','owner');`);
  function statement(sql: string, values: SQLInputValue[] = []) {
    return {
      bind: (...args: SQLInputValue[]) => statement(sql, args),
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
  }
  const db = {
    prepare: statement,
    async batch(statements: ReturnType<typeof statement>[]) {
      raw.exec("BEGIN");
      try {
        const results = [];
        for (const stmt of statements) results.push(await stmt.run());
        raw.exec("COMMIT");
        return results;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  const issuer = "https://key-issuer.fixture.test/auth",
    secret = "fixture-api-key-gateway-assertion-secret";
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = {
    ...(await crypto.subtle.exportKey("jwk", keys.publicKey)),
    kid: "api-key-fixture",
    alg: "EdDSA",
    use: "sig",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url !== `${issuer}/.well-known/jwks.json`) throw new Error("Unexpected fixture network");
      return Response.json({ keys: [jwk] });
    })
  );
  const header = Buffer.from(JSON.stringify({ alg: "EdDSA", kid: "api-key-fixture" })).toString(
      "base64url"
    ),
    payload = Buffer.from(
      JSON.stringify({
        iss: issuer,
        aud: issuer,
        sub: "person-a",
        email: "person-a@example.test",
        exp: Math.floor(Date.now() / 1000) + 600,
      })
    ).toString("base64url");
  const sig = await crypto.subtle.sign(
      "Ed25519",
      keys.privateKey,
      new TextEncoder().encode(`${header}.${payload}`)
    ),
    token = `${header}.${payload}.${Buffer.from(sig).toString("base64url")}`;
  const owner = vi.fn((request: Request) =>
    new URL(request.url).pathname.startsWith("/internal/key-access/")
      ? handleApiKeyRead(request, { DB: db })
      : handleApiKeyManagement(request, { DB: db, CONTEXT_GATEWAY_ASSERTION_SECRET: secret })
  );
  const limiter = vi.fn(async () => ({ success: true }));
  const env = {
    ENVIRONMENT: "test",
    NEON_AUTH_URL: issuer,
    DB: db,
    TENANTS: { fetch: owner },
    TENANTS_GATEWAY_ASSERTION_SECRET: secret,
    ALLOWED_ORIGINS: "https://platform.fixture.test",
    TENANT_RATE_LIMITER: { limit: limiter },
    RATE_LIMITS: { get: async () => "0", put: async () => undefined },
  };
  async function send(
    path: string,
    bearer = token,
    method = "GET",
    body?: unknown,
    extra: Record<string, string> = {}
  ) {
    return gateway.fetch(
      new Request(`https://gateway.fixture.test${path}`, {
        method,
        headers: {
          origin: "https://platform.fixture.test",
          "content-type": "application/json",
          authorization: `Bearer ${bearer}`,
          "x-tenant-id": "tenant-a",
          "x-expected-workspace-id": "workspace-a",
          ...extra,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      env as never,
      { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as never
    );
  }
  return { raw, send, owner, limiter, env, token };
}
it("mounted Gateway issues through verified human identity, reads actual owner data with the new key, then revokes and denies", async () => {
  const f = await fixture();
  expect(
    (
      await f.send("/api/v1/keys", f.token, "GET", undefined, {
        "x-expected-workspace-id": "other-workspace",
      })
    ).status
  ).toBe(409);
  expect(f.owner).not.toHaveBeenCalled();
  const response = await f.send("/api/v1/keys", f.token, "POST", {
    name: "Mounted fixture",
    permissions: ["workspace:read"],
    expiresInDays: 7,
    requestKey: "mounted-fixture-issue",
  });
  if (response.status !== 201)
    throw new Error(`Issuance failed ${response.status}: ${await response.text()}`);
  const issued = (await response.json()) as ApiKeyIssueResult;
  expect(issued.secret).toBeTruthy();
  const read = await f.send("/api/v1/key-access/workspace", issued.secret!);
  expect(read.status).toBe(200);
  expect(await read.json()).toMatchObject({
    workspace: { name: "Fixture workspace" },
    operation: "workspace:read",
  });
  expect((await f.send("/api/v1/keys", issued.secret!, "POST", { name: "escalate" })).status).toBe(
    403
  );
  expect((await f.send("/api/v1/workbench/actor", issued.secret!)).status).toBe(403);
  expect((await f.send("/api/v1/auth/me", issued.secret!)).status).toBe(403);
  expect((await f.send("/api/v1/key-access/activation", issued.secret!)).status).toBe(403);
  expect(
    (
      await f.send("/api/v1/key-access/workspace", issued.secret!, "GET", undefined, {
        "x-tenant-id": "tenant-other",
      })
    ).status
  ).toBe(401);
  expect(
    (
      await f.send(`/api/v1/keys/${issued.record.id}`, f.token, "DELETE", {
        requestKey: "mounted-fixture-revoke",
        expectedRevision: 1,
      })
    ).status
  ).toBe(200);
  expect((await f.send("/api/v1/key-access/workspace", issued.secret!)).status).toBe(401);
});
it("machine ingress fails closed for absent/error limiter and returns429 on exhausted budget", async () => {
  const f = await fixture(),
    key = `spk_${"a".repeat(64)}.${"b".repeat(64)}`;
  f.limiter.mockResolvedValue({ success: false });
  expect((await f.send("/api/v1/key-access/workspace", key)).status).toBe(429);
  expect(f.owner).not.toHaveBeenCalled();
  f.limiter.mockRejectedValue(new Error("fixture unavailable"));
  expect((await f.send("/api/v1/key-access/workspace", key)).status).toBe(503);
  Object.assign(f.env, { TENANT_RATE_LIMITER: undefined });
  expect((await f.send("/api/v1/key-access/workspace", key)).status).toBe(503);
});
it("a current member cannot issue credentials even with forged owner headers", async () => {
  const f = await fixture();
  f.raw.exec("UPDATE tenant_users SET role='member'");
  expect(
    (
      await f.send(
        "/api/v1/keys",
        f.token,
        "POST",
        {
          name: "Forbidden",
          permissions: ["workspace:read"],
          expiresInDays: 7,
          requestKey: "forbidden-issue-001",
        },
        { "x-user-role": "owner", "x-actor-role": "owner" }
      )
    ).status
  ).toBe(403);
  expect(f.owner).not.toHaveBeenCalled();
});
