import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { clearNeonAuthJwksCache, tenantMembershipRowId } from "@spineworkspace/types";
import { parseDomainRoles } from "@spineworkspace/contracts";
import { handleDomainRoles } from "../../tenants/src/domain-roles";
import gateway from "./index";

const membershipId = tenantMembershipRowId("tenant-a", "person-a");
const memberPath = `/api/v1/access/domain-roles/${encodeURIComponent(membershipId)}`;
const databases: DatabaseSync[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  clearNeonAuthJwksCache();
  vi.unstubAllGlobals();
});
async function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  for (const migration of [
    "0001_init_tenants",
    "0012_workspace_activations",
    "0013_membership_audit",
  ])
    raw.exec(
      readFileSync(
        new NodeURL(`../../tenants/migrations/${migration}.sql`, import.meta.url),
        "utf8"
      )
    );
  raw.exec(`ALTER TABLE tenant_users ADD COLUMN principal_id TEXT;
    INSERT INTO tenants(id,name,slug) VALUES('tenant-a','Fixture organization','a');
    INSERT INTO workspaces(id,tenant_id,name) VALUES('workspace-a','tenant-a','Fixture workspace');
    INSERT INTO tenant_users(id,tenant_id,principal_id,email,role) VALUES('${membershipId}','tenant-a','person-a','person-a@example.test','owner');`);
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
  const issuer = "https://domain-issuer.fixture.test/auth",
    secret = "fixture-domain-role-gateway-assertion-secret";
  const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = {
    ...(await crypto.subtle.exportKey("jwk", keys.publicKey)),
    kid: "domain-role-fixture",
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
  const header = Buffer.from(JSON.stringify({ alg: "EdDSA", kid: "domain-role-fixture" })).toString(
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
    handleDomainRoles(request, { DB: db, CONTEXT_GATEWAY_ASSERTION_SECRET: secret })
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

it("mounted domain owner verifies JWT, persists exact revocation and immediately enforces relogin/profile/projection denial", async () => {
  const f = await fixture();
  expect(
    (
      await f.send("/api/v1/access/domain-roles", f.token, "GET", undefined, {
        "x-expected-workspace-id": "other",
      })
    ).status
  ).toBe(409);
  expect(f.owner).not.toHaveBeenCalled();
  const expected = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "person-a" };
  const initial = parseDomainRoles(
    await (await f.send("/api/v1/access/domain-roles")).json(),
    expected
  );
  expect(initial?.target.id).toBe(membershipId);
  const command = {
    requestKey: crypto.randomUUID(),
    expectedRevision: initial!.target.revision,
    domainId: "sales",
    role: "revoked",
  };
  expect(
    (await f.send(memberPath, f.token, "PUT", command)).status
  ).toBe(200);
  const read = parseDomainRoles(
    await (await f.send(memberPath)).json(),
    expected
  );
  expect(read?.domains.find((domain) => domain.id === "sales")).toMatchObject({
    role: "revoked",
    source: "explicit",
  });
  expect((await f.send("/api/v1/projections/profile?projection=sales")).status).toBe(403);
  expect((await f.send("/api/v1/spine/kpis?domain=Sales")).status).toBe(403);
  expect(
    (await f.send("/api/v1/auth/update", f.token, "PATCH", { work_profile: { role: "sales-rep" } }))
      .status
  ).toBe(403);
  const me = (await (await f.send("/api/v1/auth/me")).json()) as { allowed_domains: string[] };
  expect(me.allowed_domains).not.toContain("sales");
  f.raw.exec("UPDATE tenant_users SET status='revoked'");
  expect(
    (await f.send(memberPath, f.token, "PUT", command)).status
  ).toBe(403);
  expect(
    f.raw
      .prepare("SELECT count(*) n FROM membership_audit WHERE action='domain_role.changed'")
      .get()
  ).toEqual({ n: 1 });
});
